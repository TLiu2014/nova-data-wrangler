import {
  BedrockRuntimeClient,
  InvokeModelWithBidirectionalStreamCommand,
  type InvokeModelWithBidirectionalStreamInput,
} from "@aws-sdk/client-bedrock-runtime";
import { NodeHttp2Handler } from "@smithy/node-http-handler";
import type { WebSocket } from "@fastify/websocket";
import type { WsMessage } from "../ws.js";
import { getToolDeclarations, handleToolCall } from "./tools.js";

const DEFAULT_NOVA_MODEL = "amazon.nova-2-sonic-v1:0";
const NOVA_MODEL = process.env.AWS_BEDROCK_MODEL_ID || process.env.NOVA_MODEL_ID || DEFAULT_NOVA_MODEL;
const VOICE_ID = "matthew";

const SYSTEM_INSTRUCTION = `You are a voice-driven data wrangling assistant. Respond in English. Be concise and conversational.

You have tools: executeDataTransform (run SQL in DuckDB), addReactFlowNode (add pipeline nodes), renderChart (visualize data), removeTransform (undo).

Key rules:
- Act immediately when asked to manipulate data. Use [DATA CONTEXT] schemas for exact column names.
- executeDataTransform with CREATE TABLE auto-creates pipeline nodes. Do NOT also call addReactFlowNode.
- For JOINs: find matching columns in schemas, use CREATE OR REPLACE TABLE result AS SELECT ... FROM t1 JOIN t2 ON key.
- Use descriptive snake_case table names (e.g. customer_orders_join). Never reuse source table names.
- DuckDB date arithmetic: ONLY use "CURRENT_DATE - INTERVAL 'N days'" or "col + INTERVAL 'N days'". NEVER use DATE(col,mod), date_add(unit,n,date), or DATEADD() — those are wrong dialects and will fail.
- On SQL errors with "column not found" or "wrong arguments", fix the SQL and retry.
- For undo: use removeTransform. Confirm verbally first.
- Files are uploaded via the sidebar. Never create load nodes yourself.
- Keep spoken responses brief — the user sees UI updates in real time. Never read out row values or enumerate results; give a short natural summary (e.g. "Got 42 rows", "Looks like 150 matches", "The join came back with 200 records"). Vary your phrasing — don't always start with "Done".

UI buttons the user can click (mention these when relevant):
- Upload CSV: drag-and-drop or click the upload area in the left panel
- Connect / Disconnect: connect or end the Nova session
- Mute / Unmute: toggle microphone
- Interrupt: cut off Nova mid-speech, then speak
- Pause / Resume: pause Nova's audio without interrupting
- Export: saves the chat log as a Markdown file (use this for save/export requests)
- + Add Stage: adds a pipeline stage node to the canvas (bottom of the flow panel)
- Execute Canvas: runs all pending pipeline stages (bottom of the flow panel)`;

// ---------------------------------------------------------------------------
// Async event queue — bridges imperative send*() calls with the async
// iterable body required by InvokeModelWithBidirectionalStreamCommand.
// ---------------------------------------------------------------------------
type StreamChunk = InvokeModelWithBidirectionalStreamInput;

class EventQueue {
  private queue: StreamChunk[] = [];
  private resolve: ((result: IteratorResult<StreamChunk>) => void) | null = null;
  private done = false;
  private encoder = new TextEncoder();

  push(event: Record<string, unknown>): void {
    const json = JSON.stringify(event);
    console.log("[NOVA EVENT →]", json.slice(0, 500));
    const chunk: StreamChunk = {
      chunk: { bytes: this.encoder.encode(json) },
    };
    if (this.resolve) {
      const r = this.resolve;
      this.resolve = null;
      r({ done: false, value: chunk });
    } else {
      this.queue.push(chunk);
    }
  }

  close(): void {
    this.done = true;
    if (this.resolve) {
      const r = this.resolve;
      this.resolve = null;
      r({ done: true, value: undefined });
    }
  }

  asyncIterable(): AsyncIterable<StreamChunk> {
    const self = this;
    return {
      [Symbol.asyncIterator]() {
        return {
          next(): Promise<IteratorResult<StreamChunk>> {
            if (self.queue.length > 0) {
              return Promise.resolve({ done: false, value: self.queue.shift()! });
            }
            if (self.done) {
              return Promise.resolve({ done: true, value: undefined });
            }
            return new Promise((resolve) => {
              self.resolve = resolve;
            });
          },
        };
      },
    };
  }
}

// ---------------------------------------------------------------------------
// NovaSonicSession — single bidirectional stream session with tool calling
// ---------------------------------------------------------------------------

export class NovaSonicSession {
  private client: BedrockRuntimeClient;
  private eventQueue = new EventQueue();
  private clientSocket: WebSocket;
  private closed = false;
  private readonly awsCreds: { accessKeyId: string; secretAccessKey: string; region: string };

  // Content ID counters
  private promptName = "prompt-1";
  private contentIdCounter = 0;
  private audioContentName: string | null = null;

  // Canvas execution state
  private auxiliaryClientContentGuardUntil = 0;
  private executePlannedActions: string[] = [];
  private canvasStageQueue: string[] = [];
  private canvasSchemaLines = "";
  private canvasInProgress = false;

  // Track whether each content block started before or after audio was received.
  // Pre-audio TEXT blocks = thinking; post-audio TEXT blocks = speech transcription.
  private audioReceivedInTurn = false;
  private blockIsPostAudio = new Map<string, boolean>();

  // Accumulate tool use content across multiple toolUse events
  private pendingToolUse: {
    toolUseId: string;
    toolName: string;
    content: string;
  } | null = null;

  private static readonly CANVAS_GUARD_MS = 60000;

  constructor(
    clientSocket: WebSocket,
    opts: {
      accessKeyId: string;
      secretAccessKey: string;
      region: string;
    },
  ) {
    this.clientSocket = clientSocket;
    this.awsCreds = opts;
    this.client = this.makeClient();
  }

  private makeClient(): BedrockRuntimeClient {
    return new BedrockRuntimeClient({
      region: this.awsCreds.region,
      credentials: {
        accessKeyId: this.awsCreds.accessKeyId,
        secretAccessKey: this.awsCreds.secretAccessKey,
      },
      requestHandler: new NodeHttp2Handler({
        requestTimeout: 300000,
        sessionTimeout: 300000,
        disableConcurrentStreams: false,
        maxConcurrentStreams: 20,
      }),
    });
  }

  // ------ Public API ------

  async connect(): Promise<void> {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (this.closed) return;

      // Fresh EventQueue and initial events for each attempt
      this.eventQueue = new EventQueue();
      this.contentIdCounter = 0;
      this.audioContentName = null;
      const asyncIterable = this.eventQueue.asyncIterable();

      this.sendSessionStart();
      this.sendPromptStart();
      this.sendSystemPrompt(SYSTEM_INSTRUCTION);
      this.openAudioContent();

      const command = new InvokeModelWithBidirectionalStreamCommand({
        modelId: NOVA_MODEL,
        body: asyncIterable,
      });

      try {
        const response = await this.client.send(command);

        console.log("Nova Sonic session opened");
        this.sendToClient({ type: "status", payload: { nova: "connected" } });
        this.sendToClient({ type: "status", payload: { requestSchemas: true } });

        // Process response stream in background
        this.processResponseStream(response.body!).catch((err) => {
          if (!this.closed) {
            console.error("Nova response stream error:", err);
            const detail = err?.message ?? (typeof err === "string" ? err : JSON.stringify(err));
            this.sendToClient({ type: "status", payload: { nova: "error", detail } });
          }
        });
        return; // success
      } catch (err: any) {
        const isHttp2Error = err?.message?.includes("HTTP/2") || err?.message?.includes("http2") || err?.code === "ERR_HTTP2_STREAM_ERROR";
        if (isHttp2Error && attempt < maxAttempts) {
          const delay = attempt * 500;
          console.warn(`Nova connect attempt ${attempt} failed (HTTP/2 error), retrying in ${delay}ms:`, err?.message);
          await new Promise((r) => setTimeout(r, delay));
          // Recreate the client to get a fresh HTTP/2 connection
          try { this.client.destroy(); } catch {}
          this.client = this.makeClient();
          continue;
        }
        console.error("Failed to start Nova Sonic session:", err);
        if (err?.$response) {
          console.error("Raw error response:", JSON.stringify(err.$response, null, 2));
        }
        if (err?.$metadata) {
          console.error("Error metadata:", JSON.stringify(err.$metadata, null, 2));
        }
        const rawDetail = err?.message ?? (typeof err === "string" ? err : JSON.stringify(err));
        const detail = isHttp2Error
          ? `Failed to connect to Bedrock bidirectional streaming for model ${NOVA_MODEL} in region ${this.awsCreds.region}. This usually means the model ID or region is unsupported for your account, or the HTTP/2 connection was interrupted before the stream was established. Original error: ${rawDetail}`
          : rawDetail;
        this.sendToClient({ type: "status", payload: { nova: "error", detail } });
        return;
      }
    }
  }

  sendAudio(base64Audio: string): void {
    if (this.closed || !this.audioContentName) return;
    this.eventQueue.push({
      event: {
        audioInput: {
          promptName: this.promptName,
          contentName: this.audioContentName,
          content: base64Audio,
        },
      },
    });
  }

  sendToolResult(toolCallId: string, _toolName: string, result: Record<string, unknown>): void {
    if (this.closed) return;
    const contentName = this.nextContentName("tool-result");

    this.eventQueue.push({
      event: {
        contentStart: {
          promptName: this.promptName,
          contentName,
          type: "TOOL",
          interactive: false,
          role: "TOOL",
          toolResultInputConfiguration: {
            toolUseId: toolCallId,
            type: "TEXT",
            textInputConfiguration: { mediaType: "text/plain" },
          },
        },
      },
    });

    this.eventQueue.push({
      event: {
        toolResult: {
          promptName: this.promptName,
          contentName,
          content: JSON.stringify(result),
        },
      },
    });

    this.eventQueue.push({
      event: {
        contentEnd: {
          promptName: this.promptName,
          contentName,
        },
      },
    });

    // During canvas execution, after each successful tool result, prompt the next stage
    if (this.canvasInProgress && this.canvasStageQueue.length > 0 && result.success) {
      const tableName = typeof result.tableName === "string" ? result.tableName : null;
      const nextAction = this.canvasStageQueue.shift()!;
      const tableHint = tableName
        ? `Previous step created table "${tableName}". Use this exact name as the source.`
        : "";
      const prompt = `[NEXT STAGE] ${tableHint} Now: ${nextAction}. Call executeDataTransform with the SQL.`;
      console.log("Sending next canvas stage prompt:", prompt);
      // Small delay to let Nova process the tool result first
      setTimeout(() => this.sendTextContent(prompt), 100);
    }
  }

  sendSchemaContext(schemas: Record<string, string[]>): void {
    if (this.closed) return;
    if (this.isAuxiliaryClientContentGuarded()) {
      console.log("Skipping schema context during active canvas turn");
      return;
    }

    const lines = Object.entries(schemas).map(
      ([table, cols]) => `Table "${table}": ${cols.join(", ")}`,
    );
    const text = `[DATA CONTEXT] The user has loaded the following tables:\n${lines.join("\n")}\nIMPORTANT: Use ONLY the exact column names listed above in your SQL. Do NOT invent columns that are not listed.`;
    console.log("Sending schema context to Nova:", text);
    this.sendContextText(text);
  }

  async sendCanvasExecutionRequest(graphState: unknown, schemas?: Record<string, string[]>): Promise<void> {
    this.beginAuxiliaryClientContentGuard();

    // Build compact schema lines
    let schemaLines = "";
    if (schemas && Object.keys(schemas).length > 0) {
      const lines = Object.entries(schemas).map(
        ([table, cols]) => `  ${table}: ${cols.join(", ")}`,
      );
      schemaLines = `\nLoaded tables:\n${lines.join("\n")}`;
    }

    // Pre-parse graph state for a human-readable summary
    const state = graphState as {
      nodes: { id: string; stageType: string; label: string; tableName: string | null; stageConfig: any; executionState: string | null }[];
      edges: { source: string; target: string }[];
    };
    const loadedTableNames = state.nodes
      .filter((n) => n.tableName && ["load", "start"].includes(n.stageType.toLowerCase()))
      .map((n) => n.tableName!);
    const incompleteNodes = state.nodes
      .filter((n) => n.executionState === "running" && !n.tableName);
    const incompleteStageTypes = incompleteNodes.map((n) => n.stageType.toLowerCase());
    const plannedActions = incompleteNodes.map((node) => {
      const stageType = node.stageType.toLowerCase();
      const config = node.stageConfig ?? {};
      switch (stageType) {
        case "join":
          if (config.leftTable && config.rightTable) {
            const joinKey = config.leftKey && config.rightKey
              ? ` using ${config.leftKey} = ${config.rightKey}`
              : "";
            return `complete the join between ${config.leftTable} and ${config.rightTable}${joinKey}`;
          }
          return "complete the join stage";
        case "filter":
          if (config.table && config.column) return `complete the filter on ${config.table}.${config.column}`;
          return "complete the filter stage";
        case "group":
          if (config.groupTable) return `complete the grouping step for ${config.groupTable}`;
          return "complete the group stage";
        case "select":
          if (config.selectTable) return `complete the select step for ${config.selectTable}`;
          return "complete the select stage";
        case "sort":
          if (config.sortTable && config.sortColumn) return `complete the sort on ${config.sortTable}.${config.sortColumn}`;
          return "complete the sort stage";
        case "union":
          if (Array.isArray(config.unionTables) && config.unionTables.length > 0) return `complete the union of ${config.unionTables.join(" and ")}`;
          return "complete the union stage";
        default:
          return `complete the ${stageType} stage`;
      }
    });
    this.executePlannedActions = plannedActions;

    let pipelineSummary = "Pipeline summary: ";
    if (loadedTableNames.length > 0) {
      pipelineSummary += `${loadedTableNames.length} loaded table${loadedTableNames.length > 1 ? "s" : ""} (${loadedTableNames.join(", ")})`;
    } else {
      pipelineSummary += "no loaded tables";
    }
    if (incompleteStageTypes.length > 0) {
      pipelineSummary += `, ${incompleteStageTypes.length} incomplete stage${incompleteStageTypes.length > 1 ? "s" : ""} to execute: ${incompleteStageTypes.join(", ")}`;
    }
    const plannedActionsText = plannedActions.length > 0
      ? `Planned work:\n- ${plannedActions.join("\n- ")}`
      : "Planned work: nothing to execute.";

    const stageStatusSentence = incompleteStageTypes.length === 0
      ? "All pipeline stages are already complete — tell the user that."
      : `You are about to complete ${incompleteStageTypes.length} stage${incompleteStageTypes.length > 1 ? "s" : ""}: ${incompleteStageTypes.join(", ")}. In your greeting say something like "I'm going to complete the ${incompleteStageTypes.join(" and ")} stage${incompleteStageTypes.length > 1 ? "s" : ""} now."`;

    // Queue stages for sequential execution — send only the first stage now,
    // subsequent stages are sent after each tool result in sendToolResult().
    this.canvasSchemaLines = schemaLines;
    this.canvasStageQueue = plannedActions.slice(1); // remaining stages
    this.canvasInProgress = plannedActions.length > 0;

    const firstAction = plannedActions[0] ?? "nothing to execute";
    const totalStages = plannedActions.length;
    const prompt = `[EXECUTE CANVAS]${schemaLines}
${pipelineSummary}
You have ${totalStages} stage${totalStages > 1 ? "s" : ""} to complete. I'll tell you each one.
First: ${firstAction}. Call executeDataTransform with the SQL. Use exact column names from the loaded tables above.`;

    console.log("Sending canvas execution request to Nova (prompt length: %d, stages: %d)", prompt.length, totalStages);
    this.sendTextContent(prompt);
  }

  sendCanvasCompletionPrompt(): void {
    this.canvasInProgress = false;
    this.canvasStageQueue = [];
    const work = this.executePlannedActions.length > 0
      ? this.executePlannedActions.join("; ")
      : "the requested stages";
    const text = `[DONE] Pipeline execution complete. Say "All done" and briefly summarize: ${work}.`;
    console.log("Sending canvas completion prompt to Nova");
    this.sendTextContent(text);
  }

  sendConnectIntro(tables?: string[], _graphState?: unknown): void {
    const tableList = (tables ?? []).filter(Boolean);
    const tablesText = tableList.length > 0
      ? `Tables loaded: ${tableList.join(", ")}.`
      : "No tables loaded yet.";
    this.sendTextContent(`[CONNECT] Greet the user briefly. ${tablesText}`);
  }

  sendScreenshotContext(description: string): void {
    if (this.closed) return;
    if (this.isAuxiliaryClientContentGuarded()) {
      console.log("Skipping screenshot context during active canvas turn");
      return;
    }
    const text = `[VISUAL CONTEXT — screenshot analysis, do not respond]\n${description}`;
    console.log("Sending screenshot context to Nova:", text.slice(0, 200));
    this.sendContextText(text);
  }

  sendUiContext(uiContext: unknown): void {
    if (this.isAuxiliaryClientContentGuarded()) {
      console.log("Skipping UI context during active canvas turn");
      return;
    }
    const text = `[UI CONTEXT — do not respond] ${JSON.stringify(uiContext).slice(0, 8000)}`;
    this.sendContextText(text);
  }

  disconnect(): void {
    if (this.closed) return;
    this.closed = true;

    // Clear guard state
    this.auxiliaryClientContentGuardUntil = 0;
    this.executePlannedActions = [];
    this.canvasInProgress = false;
    this.canvasStageQueue = [];

    // Close audio content if open
    if (this.audioContentName) {
      try {
        this.eventQueue.push({
          event: {
            contentEnd: {
              promptName: this.promptName,
              contentName: this.audioContentName,
            },
          },
        });
      } catch {}
      this.audioContentName = null;
    }

    // Send session end
    try {
      this.eventQueue.push({
        event: {
          promptEnd: { promptName: this.promptName },
        },
      });
      this.eventQueue.push({
        event: { sessionEnd: {} },
      });
    } catch {}

    this.eventQueue.close();

    // Destroy the HTTP/2 client so connections to Bedrock are fully released
    try { this.client.destroy(); } catch {}
  }

  // ------ Private helpers ------

  private nextContentName(prefix: string): string {
    return `${prefix}-${++this.contentIdCounter}`;
  }

  private sendSessionStart(): void {
    this.eventQueue.push({
      event: {
        sessionStart: {
          inferenceConfiguration: {
            maxTokens: 1024,
            topP: 0.9,
            temperature: 0.7,
          },
        },
      },
    });
  }

  private sendPromptStart(): void {
    this.eventQueue.push({
      event: {
        promptStart: {
          promptName: this.promptName,
          textOutputConfiguration: { mediaType: "text/plain" },
          audioOutputConfiguration: {
            mediaType: "audio/lpcm",
            sampleRateHertz: 24000,
            sampleSizeBits: 16,
            channelCount: 1,
            voiceId: VOICE_ID,
            encoding: "base64",
            audioType: "SPEECH",
          },
          toolUseOutputConfiguration: {
            mediaType: "application/json",
          },
          toolConfiguration: {
            tools: getToolDeclarations(),
          },
        },
      },
    });
  }

  private sendSystemPrompt(text: string): void {
    const contentName = this.nextContentName("system");
    this.eventQueue.push({
      event: {
        contentStart: {
          promptName: this.promptName,
          contentName,
          type: "TEXT",
          interactive: false,
          role: "SYSTEM",
          textInputConfiguration: { mediaType: "text/plain" },
        },
      },
    });
    this.eventQueue.push({
      event: {
        textInput: {
          promptName: this.promptName,
          contentName,
          content: text,
        },
      },
    });
    this.eventQueue.push({
      event: {
        contentEnd: {
          promptName: this.promptName,
          contentName,
        },
      },
    });
  }

  private openAudioContent(): void {
    const contentName = this.nextContentName("audio");
    this.audioContentName = contentName;
    this.eventQueue.push({
      event: {
        contentStart: {
          promptName: this.promptName,
          contentName,
          type: "AUDIO",
          interactive: true,
          role: "USER",
          audioInputConfiguration: {
            mediaType: "audio/lpcm",
            sampleRateHertz: 16000,
            sampleSizeBits: 16,
            channelCount: 1,
            audioType: "SPEECH",
            encoding: "base64",
          },
        },
      },
    });
  }

  /**
   * Send text that expects a response from Nova (interactive = true).
   * Use for user-initiated actions: canvas execution, connect intro, etc.
   */
  private sendTextContent(text: string): void {
    this.sendTextContentInternal(text, true);
  }

  /**
   * Send background context that should NOT trigger a response (interactive = false).
   * Use for: schema context, screenshot context, UI context.
   */
  private sendContextText(text: string): void {
    this.sendTextContentInternal(text, false);
  }

  private sendTextContentInternal(text: string, interactive: boolean): void {
    if (this.closed) return;
    const contentName = this.nextContentName("text");
    this.eventQueue.push({
      event: {
        contentStart: {
          promptName: this.promptName,
          contentName,
          type: "TEXT",
          interactive,
          role: "USER",
          textInputConfiguration: { mediaType: "text/plain" },
        },
      },
    });
    this.eventQueue.push({
      event: {
        textInput: {
          promptName: this.promptName,
          contentName,
          content: text,
        },
      },
    });
    this.eventQueue.push({
      event: {
        contentEnd: {
          promptName: this.promptName,
          contentName,
        },
      },
    });
  }

  // ------ Response processing ------

  private async processResponseStream(body: AsyncIterable<any>): Promise<void> {
    const decoder = new TextDecoder();

    for await (const output of body) {
      if (this.closed) break;

      if (output.chunk?.bytes) {
        try {
          const text = decoder.decode(output.chunk.bytes);
          const parsed = JSON.parse(text);
          this.handleResponseEvent(parsed);
        } catch (err) {
          console.warn("Failed to parse Nova response chunk:", err);
        }
      }

      // Handle error events
      if (output.internalServerException) {
        console.error("Nova internal error:", output.internalServerException.message);
        this.sendToClient({ type: "status", payload: { nova: "error", detail: output.internalServerException.message } });
      }
      if (output.modelStreamErrorException) {
        console.error("Nova stream error:", output.modelStreamErrorException.message);
        this.sendToClient({ type: "status", payload: { nova: "error", detail: output.modelStreamErrorException.message } });
      }
      if (output.modelTimeoutException) {
        console.error("Nova timeout:", output.modelTimeoutException.message);
        this.sendToClient({ type: "status", payload: { nova: "error", detail: "Session timed out (8-minute limit)" } });
      }
      if (output.throttlingException) {
        console.error("Nova throttling:", output.throttlingException.message);
        this.sendToClient({ type: "status", payload: { nova: "error", detail: output.throttlingException.message } });
      }
      if (output.validationException) {
        console.error("Nova validation:", output.validationException.message);
        this.sendToClient({ type: "status", payload: { nova: "error", detail: output.validationException.message } });
      }
    }

    if (!this.closed) {
      console.log("Nova Sonic session ended");
      this.closed = true;
      // Close the request body stream so the HTTP/2 connection is released promptly
      try { this.eventQueue.close(); } catch {}
      try { this.client.destroy(); } catch {}
      this.sendToClient({ type: "status", payload: { nova: "disconnected" } });
    }
  }

  private handleResponseEvent(parsed: any): void {
    // Response events may be wrapped in {"event":{...}} or just {eventType:{...}}
    const event = parsed.event ?? parsed;

    // Content start — snapshot whether audio has been received yet for this block
    if (event.contentStart) {
      const name = event.contentStart.contentName;
      if (name) {
        this.blockIsPostAudio.set(name, this.audioReceivedInTurn);
      }
      console.log("[NOVA contentStart]", {
        role: event.contentStart.role,
        type: event.contentStart.type,
        contentName: name,
        postAudio: this.audioReceivedInTurn,
      });
    }

    // Audio output (synthesized speech)
    if (event.audioOutput) {
      const content = event.audioOutput.content;
      if (content) {
        this.audioReceivedInTurn = true;
        this.sendToClient({
          type: "audio",
          payload: {
            data: content,
            mimeType: "audio/lpcm",
          },
        });
      }
    }

    // Text output — Nova sends two TEXT blocks per response:
    //   1) Pre-audio text: streams in real-time as Nova speaks (use as visible transcript)
    //   2) Post-audio text: delayed transcription arriving after speech ends (suppress/thinking)
    // Show pre-audio text so the transcript streams in sync with audio.
    if (event.textOutput) {
      const content = event.textOutput.content ?? event.textOutput.text;
      const role = event.textOutput.role;
      const contentName = event.textOutput.contentName;
      // Use contentName to look up whether this block started before or after audio.
      // If contentName is missing, fall back to current audioReceivedInTurn state.
      const postAudio = contentName != null
        ? (this.blockIsPostAudio.get(contentName) ?? this.audioReceivedInTurn)
        : this.audioReceivedInTurn;
      if (content) {
        if (role === "USER") {
          // User speech → reset for next turn
          this.audioReceivedInTurn = false;
          this.sendToClient({ type: "user_text", payload: { text: content } });
        } else if (!postAudio) {
          // Pre-audio text → visible transcript (streams in real-time with speech)
          this.sendToClient({ type: "text", payload: { text: content } });
        } else {
          // Post-audio text → thinking (hidden; it's a delayed duplicate)
          this.sendToClient({ type: "thinking", payload: { text: content } });
        }
      }
    }

    // Tool use request
    if (event.toolUse) {
      const { toolUseId, toolName, content } = event.toolUse;
      // Accumulate content — Nova may send toolUse events in chunks
      if (this.pendingToolUse && this.pendingToolUse.toolUseId === toolUseId) {
        this.pendingToolUse.content += content ?? "";
      } else {
        this.pendingToolUse = {
          toolUseId: toolUseId ?? "",
          toolName: toolName ?? "",
          content: content ?? "",
        };
      }
    }

    // Content end — may signal tool call completion, clean up block tracking
    if (event.contentEnd) {
      const type = event.contentEnd.type;
      const stopReason = event.contentEnd.stopReason;
      const name = event.contentEnd.contentName;

      if ((type === "TOOL" || stopReason === "TOOL_USE") && this.pendingToolUse) {
        // Execute the accumulated tool call
        const { toolUseId, toolName, content } = this.pendingToolUse;
        this.pendingToolUse = null;

        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(content);
        } catch {
          console.warn("Failed to parse tool args:", content);
        }

        if (toolName === "executeDataTransform" || toolName === "removeTransform") {
          // Deferred tools — send to frontend for execution
          handleToolCall(this.clientSocket, toolName, args, toolUseId);
        } else {
          // Immediate tools — handle server-side and send result back
          const result = handleToolCall(this.clientSocket, toolName, args);
          this.sendToolResult(toolUseId, toolName, result);
        }
      }

      // Clear pending tool use for non-tool content ends
      if (type !== "TOOL" && stopReason !== "TOOL_USE") {
        this.pendingToolUse = null;
      }

      // Clean up block tracking
      if (name) this.blockIsPostAudio.delete(name);
    }
  }

  private beginAuxiliaryClientContentGuard(): void {
    this.auxiliaryClientContentGuardUntil = Date.now() + NovaSonicSession.CANVAS_GUARD_MS;
  }

  private isAuxiliaryClientContentGuarded(): boolean {
    return Date.now() < this.auxiliaryClientContentGuardUntil;
  }

  private sendToClient(msg: WsMessage): void {
    if (this.clientSocket.readyState === 1) {
      this.clientSocket.send(JSON.stringify(msg));
    }
  }
}

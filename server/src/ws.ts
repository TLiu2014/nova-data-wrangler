import type { FastifyInstance } from "fastify";
import type { WebSocket } from "@fastify/websocket";
import { NovaSonicSession } from "./agent/nova-sonic.js";
import { NovaVision } from "./agent/nova-vision.js";
import { resolveAwsCredentials, validateAwsCredentials } from "./credentialStore.js";

export interface WsMessage {
  type:
    | "init"
    | "audio"
    | "action"
    | "sql"
    | "status"
    | "text"
    | "user_text"
    | "thinking"
    | "interrupted"
    | "schema"
    | "tool_result"
    | "canvas_execute"
    | "canvas_complete"
    | "connect_intro"
    | "screenshot";
  payload: unknown;
}

export function registerWebSocketRoutes(app: FastifyInstance) {
  app.register(async (fastify) => {
    fastify.get("/ws", { websocket: true }, async (socket: WebSocket) => {
      console.log("Client connected");

      let nova: NovaSonicSession | null = null;
      let vision: NovaVision | null = null;

      // Helper to start the Nova session with the resolved AWS credentials.
      // Called from the "init" message handler below.
      async function startNovaSession(clientCreds: {
        accessKeyId: string;
        secretAccessKey: string;
        region: string;
      }) {
        // Client credentials take precedence; fall back to server env vars (localhost dev).
        const envCreds = resolveAwsCredentials();
        const accessKeyId = clientCreds.accessKeyId || envCreds.accessKeyId;
        const secretAccessKey = clientCreds.secretAccessKey || envCreds.secretAccessKey;
        const region = clientCreds.region || envCreds.region || "us-east-1";

        if (!accessKeyId || !secretAccessKey) {
          socket.send(JSON.stringify({
            type: "status",
            payload: { nova: "error", detail: "No AWS credentials provided. Enter your Access Key ID and Secret Access Key in Settings." },
          } satisfies WsMessage));
          return;
        }
        try {
          nova = new NovaSonicSession(socket, { accessKeyId, secretAccessKey, region });
          vision = new NovaVision({ accessKeyId, secretAccessKey, region });
          await nova.connect();
        } catch (err) {
          console.error("Failed to start Nova session:", err);
          socket.send(JSON.stringify({
            type: "status",
            payload: { nova: "error", detail: String(err) },
          } satisfies WsMessage));
        }
      }

      socket.on("message", async (raw: Buffer | ArrayBuffer | Buffer[]) => {
        try {
          const msg: WsMessage = JSON.parse(raw.toString());

          switch (msg.type) {
            case "init": {
              // First message from client — carries the user's AWS credentials for this session.
              const payload = msg.payload as {
                accessKeyId?: string;
                secretAccessKey?: string;
                region?: string;
              };
              const clientCreds = {
                accessKeyId: typeof payload?.accessKeyId === "string" ? payload.accessKeyId.trim() : "",
                secretAccessKey: typeof payload?.secretAccessKey === "string" ? payload.secretAccessKey.trim() : "",
                region: typeof payload?.region === "string" ? payload.region.trim() : "",
              };
              // Validate only if the client sent credentials
              if (clientCreds.accessKeyId && !validateAwsCredentials(clientCreds.accessKeyId, clientCreds.secretAccessKey, clientCreds.region)) {
                socket.send(JSON.stringify({
                  type: "status",
                  payload: { nova: "error", detail: "Invalid AWS credentials format. Check your credentials in Settings." },
                } satisfies WsMessage));
                return;
              }
              // Clean up any existing Nova session before starting a new one
              if (nova) {
                nova.disconnect();
                nova = null;
                // Brief pause to let the HTTP/2 connection close cleanly
                await new Promise((r) => setTimeout(r, 300));
              }
              await startNovaSession(clientCreds);
              break;
            }
            case "audio": {
              const payload = msg.payload as { data: string };
              nova?.sendAudio(payload.data);
              break;
            }

            case "schema": {
              const payload = msg.payload as { schemas: Record<string, string[]> };
              nova?.sendSchemaContext(payload.schemas);
              break;
            }

            case "tool_result": {
              const payload = msg.payload as {
                toolCallId: string;
                toolName: string;
                result: Record<string, unknown>;
              };
              nova?.sendToolResult(payload.toolCallId, payload.toolName, payload.result);
              break;
            }

            case "canvas_execute": {
              const payload = msg.payload as { graphState: unknown; schemas?: Record<string, string[]> };
              await nova?.sendCanvasExecutionRequest(payload.graphState, payload.schemas);
              break;
            }

            case "canvas_complete": {
              nova?.sendCanvasCompletionPrompt();
              break;
            }

            case "connect_intro": {
              const payload = msg.payload as {
                tables?: string[];
                graphState?: unknown;
              };
              nova?.sendConnectIntro(payload.tables, payload.graphState);
              break;
            }

            case "screenshot": {
              // Multimodal Understanding: analyze screenshot with Nova 2 Lite,
              // then feed the description into the Nova Sonic voice session.
              const payload = msg.payload as { image: string; mediaType?: string };
              if (payload?.image && vision && nova) {
                vision
                  .describeScreenshot(payload.image, payload.mediaType)
                  .then((description) => {
                    if (description) {
                      nova?.sendScreenshotContext(description);
                    }
                  })
                  .catch((err) => console.error("Screenshot analysis error:", err));
              }
              break;
            }

            case "status": {
              const payload = msg.payload as { uiContext?: unknown };
              if (payload?.uiContext) {
                nova?.sendUiContext(payload.uiContext);
              }
              break;
            }

            default:
              console.log("Unhandled message type:", msg.type);
          }
        } catch (err) {
          console.error("Bad WS message:", err);
        }
      });

      socket.on("close", () => {
        console.log("Client disconnected");
        nova?.disconnect();
        nova = null;
      });

      const welcome: WsMessage = {
        type: "status",
        payload: { connected: true },
      };
      socket.send(JSON.stringify(welcome));
    });
  });
}

# Amazon Nova AI Hackathon — Submission

**Category:** Voice AI

**Hackathon:** [Amazon Nova AI Hackathon](https://amazon-nova.devpost.com/)

---

## 1. Project Description

### What it does

Nova Data Wrangler is a voice-driven data wrangling tool powered by Amazon Nova 2 Sonic. Users talk to an AI agent to explore, join, filter, group, sort, and visualize CSV data through a visual pipeline editor — no code, no text box required.

Upload CSVs, speak naturally ("join these two tables on customer_id", "filter by active status", "show me a bar chart"), and watch the pipeline build itself in real time. The agent understands your data schemas, writes SQL behind the scenes, and updates the UI instantly.

**Execute Canvas mode** extends this further: click "Execute Canvas" and Nova analyzes the entire pipeline, identifies incomplete stages, fills them in automatically, narrates what it's doing, and remains available for follow-up questions — all within the same bidirectional stream.

### How it leverages Amazon Nova

- **Amazon Nova 2 Sonic** (`amazon.nova-2-sonic-v1:0`) provides the voice AI backbone. The model handles real-time bidirectional audio streaming, speech-to-text, text-to-speech, and tool calling in a single session.
- **Amazon Nova 2 Lite** (`amazon.nova-2-lite-v1:0`) provides multimodal screenshot understanding. Periodic canvas screenshots are sent to Nova 2 Lite via `InvokeModelCommand`, and the resulting description is fed into the Sonic session as visual context — giving the voice agent awareness of the pipeline UI.
- **`InvokeModelWithBidirectionalStreamCommand`** from `@aws-sdk/client-bedrock-runtime` opens a persistent bidirectional stream. User audio flows in, model audio and tool calls flow out — all over one connection.
- **Reliable tool calling** — Nova 2 Sonic handles function calling natively within the voice session, enabling a single-session architecture. No dual-model workaround needed.
- **PCM audio** — mic capture at 16kHz, model playback at 24kHz (Nova 2 Sonic's native output rate).

### Feature Highlights

- **Real-time voice interaction** — Speak naturally, Nova responds and acts simultaneously.
- **Execute Canvas mode** — One-click pipeline execution. Nova receives the full graph state, announces loaded tables, executes each incomplete stage in dependency order with SQL, narrates results, and announces completion.
- **Visual pipeline editor** — React Flow graph with color-coded stage nodes (LOAD, JOIN, FILTER, GROUP, SELECT, SORT, UNION). Gradient edges show data lineage. Double-click any node to reconfigure.
- **In-browser SQL engine** — DuckDB-WASM runs all queries locally. No data ever leaves the browser.
- **Schema-aware agent** — Table schemas injected into Nova on connect and after each upload. Strict column-name rules in the system instruction prevent hallucination. SQL error recovery uses DuckDB's candidate bindings.
- **Pause / Resume / Interrupt** — Full voice playback control without dropping the session.
- **Undo transformations** — Ask Nova to remove a transformation; it confirms verbally, drops the table, removes the pipeline node.
- **Chart rendering** — Bar, line, and pie charts rendered inline via Recharts.
- **Multi-table support** — Tab bar for switching between loaded CSV tables and computed result tables.
- **Per-user credentials** — Users enter their own AWS credentials in the Settings panel. No server-side secrets required for deployment.

---

## 2. Architecture

```mermaid
graph TB
    subgraph browser["Browser"]
        mic["Mic capture<br/>16kHz PCM"]
        speaker["Audio playback<br/>24kHz PCM"]
        ui["React UI<br/>React Flow · Recharts · DataTable"]
        duck["DuckDB-WASM<br/>in-browser SQL engine"]
    end

    subgraph server["Server  (Node.js + Fastify)"]
        ws["WebSocket handler"]
        session["NovaSonicSession<br/>per-client stream manager"]
        vision["NovaVision<br/>screenshot analyzer"]
    end

    subgraph bedrock["AWS Bedrock"]
        sonic["Amazon Nova 2 Sonic<br/>audio · text · tool calls"]
        lite["Amazon Nova 2 Lite<br/>multimodal vision"]
    end

    mic -- "audio chunks<br/>(base64 PCM)" --> ws
    ws --> session
    session <-- "InvokeModelWithBidirectionalStreamCommand<br/>HTTP/2 persistent stream" --> sonic

    sonic -- "tool call: executeDataTransform<br/>(SQL query)" --> session
    session -- "sql message" --> duck
    duck -- "tool_result<br/>(rows, schema, table name)" --> session

    sonic -- "audio output<br/>(24kHz PCM)" --> session
    session -- "audio chunks" --> speaker

    sonic -- "text output<br/>(transcript + thinking)" --> session
    session -- "transcript + pipeline actions" --> ui

    ui -- "canvas screenshot<br/>(JPEG, periodic)" --> vision
    vision <-- "InvokeModelCommand" --> lite
    lite -- "canvas description" --> vision
    vision -- "visual context injection" --> session
```

---

```
┌──────────────────────────────────────────────────────┐
│              Server (Fastify + WebSocket)              │
│                                                        │
│  NovaSonicSession (per client)                        │
│  ├── Bidirectional stream to Bedrock                  │
│  ├── Tool calling (SQL, charts, pipeline ops)         │
│  └── Audio + text I/O over single session             │
│                                                        │
│       InvokeModelWithBidirectionalStreamCommand        │
│                         │                              │
│                         ▼                              │
│              Amazon Bedrock Runtime                    │
│              Nova 2 Sonic (amazon.nova-2-sonic-v1:0)  │
└──────────────────────────────────────────────────────┘
         ▲ HTTPS + WSS
         │
┌────────┴──────────────────────────────────────────────┐
│                       Browser                          │
│                                                        │
│  ┌──────────────────┐  ┌───────────────────────────┐  │
│  │  React UI        │  │  DuckDB-WASM              │  │
│  │  • React Flow    │  │  • In-browser SQL engine   │  │
│  │  • Recharts      │  │  • CSV import / query      │  │
│  │  • Audio I/O     │  │  • No data leaves browser  │  │
│  │  • 16kHz PCM     │  └───────────────────────────┘  │
│  └──────────────────┘                                  │
│                                                        │
│  Voice <-> WebSocket <-> Nova 2 Sonic                  │
└────────────────────────────────────────────────────────┘
```

---

## 3. Tech Stack

| Layer | Technology |
|---|---|
| Voice AI | Amazon Nova 2 Sonic `amazon.nova-2-sonic-v1:0` |
| Vision AI | Amazon Nova 2 Lite `amazon.nova-2-lite-v1:0` — multimodal screenshot understanding |
| AWS SDK | `@aws-sdk/client-bedrock-runtime` — bidirectional streaming + tool calling + multimodal inference |
| Backend | Node.js 22 + Fastify 5 + `@fastify/websocket` |
| Frontend | React 19 + Vite 6 + TypeScript 5 |
| Flow Editor | @xyflow/react (React Flow) |
| SQL Engine | DuckDB-WASM (in-browser, no server-side data) |
| Charts | Recharts |
| Containerization | Docker (multi-stage build, Node 22 slim) |

---

## 4. Setup Instructions

### AWS credentials

1. Create an AWS account at <https://aws.amazon.com/> (free tier works)
2. In the [IAM Console](https://console.aws.amazon.com/iam/), create a user and attach the **`AmazonBedrockFullAccess`** policy
3. Under the user's **Security credentials** tab, create an access key (select "Application running outside AWS")
4. Copy the **Access Key ID** and **Secret Access Key**

Amazon Nova models are enabled by default — no model access request is needed.

### Run the app

```bash
git clone https://github.com/TLiu2014/nova-data-wrangler.git
cd nova-data-wrangler
npm install
```

Set AWS credentials via `.env`:

```
AWS_ACCESS_KEY_ID=AKIA...your-access-key-id
AWS_SECRET_ACCESS_KEY=your-secret-access-key
AWS_REGION=us-east-1
```

Or enter credentials in the Settings panel in the UI (stored in browser session only).

```bash
npm run dev
# Opens at http://localhost:5173
```

See [DEPLOY.md](./DEPLOY.md) for Docker and cloud deployment.

---

## 5. About the Project

## Inspiration

Data wrangling is one of the most time-consuming parts of any data project. Most tools require you to know SQL, click through menus, or write code just to do basic joins and filters. I wanted to see what it felt like to *talk* to a data pipeline — to say "join these two tables on customer ID, then filter for active users, then group by category" and watch it happen in real time, as if you had a data engineer sitting next to you.

Amazon Nova 2 Sonic made that vision feel achievable. Its bidirectional streaming API and native tool calling meant I could build a single, persistent voice session that both listens and acts simultaneously — no modal dialogs, no round-trip latency, no context switching.

## What it does

Nova Data Wrangler is a voice-driven data pipeline builder. You upload CSVs, speak naturally to an AI agent, and watch a visual pipeline graph assemble itself in real time.

- **Talk to your data** — say "filter orders from the last 30 days" or "join customers on customer_id" and Nova writes the SQL, runs it in DuckDB, and adds a node to the pipeline graph.
- **Execute Canvas mode** — add stages visually (JOIN, FILTER, GROUP, etc.), then click "Execute Canvas." Nova analyzes the entire graph, fills in each incomplete stage with correct SQL, and narrates what it's doing — one stage at a time, chaining results sequentially.
- **In-browser SQL engine** — DuckDB-WASM runs all queries entirely in the browser. Your data never leaves your machine.
- **Visual pipeline** — React Flow renders a live graph of every transformation. Gradient edges show data lineage. Every node is inspectable and reconfigurable.
- **Charts on demand** — ask for a bar, line, or pie chart and Recharts renders it inline from the active result table.
- **Full voice controls** — pause, resume, interrupt mid-sentence, mute mic, and undo transformations by voice.

## How we built it

The stack is deliberately minimal: every layer does exactly one job.

**Backend** — Node.js + Fastify + `@fastify/websocket`. A single `NovaSonicSession` class per client opens a persistent bidirectional stream to Amazon Bedrock using `InvokeModelWithBidirectionalStreamCommand`. An `EventQueue` (an async iterable backed by a promise queue) bridges the imperative `send*()` API with the streaming body the SDK requires. Tool calls from Nova are dispatched either immediately on the server (chart rendering, node addition) or forwarded to the browser for DuckDB execution, with results sent back as `tool_result` events.

**Frontend** — React 19 + Vite + TypeScript. `useAudioCapture` captures 16kHz mono PCM from the mic and streams it as base64 chunks. `useAudioPlayback` decodes 24kHz PCM output from Nova and plays it seamlessly via the Web Audio API. `FlowPane` (React Flow) exposes an imperative handle for adding, updating, and connecting nodes. `useDuckDB` wraps DuckDB-WASM for in-browser query execution.

**Multimodal understanding** — Periodic screenshots of the canvas are sent to Amazon Nova 2 Lite via `InvokeModelCommand`. The description is injected into the Sonic voice session as background context, giving the agent visual awareness of the pipeline without requiring image input in the streaming session.

**Sequential canvas execution** — One of the trickier architectural pieces. Nova's tool calling is parallel by default: given a multi-stage pipeline, it would plan all the SQL at once using assumed table names — then fail when those tables didn't exist yet. The fix was sequential prompting: send one stage, wait for the `tool_result` with the actual table name, then inject that name into the next stage's prompt before sending it.

## Challenges we ran into

**HTTP/2 stream stability** — `InvokeModelWithBidirectionalStreamCommand` runs over a persistent HTTP/2 stream. We hit RST_STREAM errors (result code 2 / GOAWAY) that would silently kill the session. Fixed with retry logic on connect, explicit `NodeHttp2Handler` configuration, and `client.destroy()` on disconnect to release connections promptly.

**Parallel tool calling breaks sequential pipelines** — Nova would pre-plan all SQL transformations before receiving any results, using assumed intermediate table names like `filtered_orders`. When those tables didn't exist in DuckDB, every subsequent stage failed. Solving this required redesigning canvas execution as a sequential prompt chain — each stage is a separate turn, with the previous stage's actual table name injected before the next prompt.

**SQL dialect mismatch** — DuckDB uses its own date arithmetic syntax (`CURRENT_DATE - INTERVAL 'N days'`). Nova would sometimes generate SQLite-style `DATE(col, modifier)` or MySQL-style `date_add()` calls that would error. Added explicit dialect rules to the system prompt with examples of correct and banned syntax.

**Stage type misclassification** — The pipeline canvas matches incoming SQL to the correct "pending" node (JOIN, FILTER, GROUP, etc.) by inspecting the query with regexes. A bug in the regex ordering meant any GROUP BY query that also had a WHERE clause was classified as "filter" — and when the filter node was already complete, Nova would create a spurious new node instead of updating the group node. Fixed by checking GROUP BY before WHERE.

**Interrupt lifecycle** — After the user hits "Interrupt," Nova's audio suppression needed to clear on the next user speech event. The server-side `interrupted` confirmation event proved unreliable for timing this. We reset suppression directly on `user_text` (the user's own speech being transcribed), which fires reliably as soon as the user starts talking.

## Accomplishments that we're proud of

- **True single-session architecture** — one bidirectional stream handles voice conversation, tool calling, and pipeline execution end-to-end. No dual-model workaround, no context switching mid-conversation.
- **Sequential canvas execution that actually works** — chaining multi-stage pipelines with correct table name propagation, through a model that wants to parallelize everything.
- **Zero server-side data** — DuckDB-WASM keeps all data in the browser. The server is stateless with respect to user data.
- **Natural voice UX** — pause, resume, interrupt, mute, and undo all feel like first-class controls, not afterthoughts.

## What we learned

- **Streaming APIs reward explicit state machines** — bidirectional streaming with interleaved tool calls requires careful tracking of which content blocks are open, which tool calls are in-flight, and which audio playback states are active. Refs and explicit guards work better than React state for sub-render-cycle timing.
- **System prompts are architecture** — the difference between Nova writing correct DuckDB SQL vs. broken dialect SQL was entirely in the system prompt. Treating the system instruction as a spec (with explicit bans, examples, and error-recovery rules) was as important as any code change.
- **Sequential > parallel for dependent pipelines** — when stages have data dependencies, parallelism is the wrong default. Enforcing sequential execution by design, rather than hoping the model respects ordering, produced reliable results.
- **HTTP/2 connection lifecycle matters** — persistent streaming connections need explicit teardown. Forgetting to `destroy()` the client left zombie HTTP/2 sessions that caused confusing errors on reconnect.

## What's next for Nova Data Wrangler

- **Larger file support** — chunked CSV loading and streaming ingestion for files too large to load in one shot.
- **Pipeline persistence** — save and reload pipelines as JSON; share pipeline specs as URLs.
- **Nova-assisted stage configuration** — when adding a stage manually (via the + button), have Nova suggest join keys, filter conditions, and group-by columns based on the loaded schemas.
- **Export to code** — generate a Python/pandas or SQL script from the visual pipeline, so users can take their wrangling logic into a production environment.
- **Collaborative mode** — multiple users editing the same pipeline graph with voice, with Nova mediating conflicts.

---

## 6. Public Code Repository

**URL:** <https://github.com/TLiu2014/nova-data-wrangler>

---

## 6. Demo Video Checklist

- [ ] Show the app loading and UI layout
- [ ] Upload one or two CSV files — show LOAD nodes appearing in the pipeline
- [ ] Voice interaction: ask Nova to join, filter, or transform data — show pipeline updating in real time
- [ ] Show the data table updating with query results
- [ ] Use Execute Canvas mode — show Nova analyzing and completing the pipeline automatically
- [ ] Ask for a chart — show Recharts rendering inline
- [ ] Demonstrate pause, resume, and interrupt controls
- [ ] Ask Nova to undo a transformation
- [ ] Show the Settings panel with AWS credential entry
- [ ] Highlight that DuckDB-WASM runs in-browser (no data leaves the client)

---

## 7. Judging Criteria

| Criterion | Weight |
|---|---|
| Technical Implementation | 60% |
| Enterprise/Community Impact | 20% |
| Creativity & Innovation | 20% |

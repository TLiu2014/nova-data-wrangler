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
- **16kHz PCM audio** both directions — mic capture at 16kHz, model playback at 16kHz.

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

## 5. Public Code Repository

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

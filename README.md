# Nova Data Wrangler

Real-time voice AI agent for collaborative data wrangling. Built for the [Amazon Nova AI Hackathon](https://amazon-nova.devpost.com/).

Talk to the AI agent via live voice, and watch it manipulate your data pipeline in real time — no text chat box, no typing required.

**GitHub:** <https://github.com/TLiu2014/nova-data-wrangler>

## Prerequisites

- Node.js >= 20
- npm >= 10
- An AWS account with Amazon Bedrock access (see below)

## AWS Credential Setup

Nova Data Wrangler calls Amazon Bedrock APIs directly, so you need AWS credentials with Bedrock permissions. Amazon Nova models are **enabled by default** — no model access request is needed.

### Step 1: Create an AWS account

If you don't have one, sign up at <https://aws.amazon.com/>. A free-tier account works.

### Step 2: Create an IAM user with Bedrock access

1. Open the **IAM Console**: <https://console.aws.amazon.com/iam/>
2. Go to **Users** → **Create user**
3. Enter a username (e.g. `nova-data-wrangler`)
4. On the **Set permissions** page, choose **Attach policies directly**
5. Search for and attach the **`AmazonBedrockFullAccess`** managed policy
6. Click **Create user**

### Step 3: Create an access key

1. In the IAM Console, click on the user you just created
2. Go to the **Security credentials** tab
3. Under **Access keys**, click **Create access key**
4. Select **Application running outside AWS** as the use case
5. Click **Create access key**
6. **Copy both values** — you won't be able to see the Secret Access Key again:
   - **Access Key ID** (starts with `AKIA...`)
   - **Secret Access Key**

### Step 4: Choose a region

Nova 2 Sonic and Nova 2 Lite are available in **us-east-1** (N. Virginia). Use `us-east-1` unless you have a specific reason to choose another region.

## Quickstart

```bash
git clone https://github.com/TLiu2014/nova-data-wrangler.git
cd nova-data-wrangler
npm install
```

### Option A: Set credentials in `.env`

```bash
cp .env.example .env
```

Edit `.env`:

```
AWS_ACCESS_KEY_ID=AKIA...your-access-key-id
AWS_SECRET_ACCESS_KEY=your-secret-access-key
AWS_REGION=us-east-1
```

### Option B: Enter credentials in the UI

Open the app and click the Settings gear icon in the top bar. Enter your Access Key ID, Secret Access Key, and Region. Credentials are stored in your browser session only — never sent to our server.

### Run

```bash
npm run dev
```

Starts both the backend (http://localhost:3001) and frontend (http://localhost:5173) concurrently.

Open http://localhost:5173, upload a CSV, and start talking.

## Features

- **Real-time voice interaction** — Bidirectional audio streaming via Amazon Nova 2 Sonic. You speak, Nova speaks back and acts simultaneously.
- **Execute Canvas mode** — Click "Execute Canvas" to hand Nova the whole pipeline. It analyzes incomplete stages, fills them in with SQL, narrates what it's doing, and stays on the same session for follow-up conversation.
- **Visual pipeline editor** — React Flow graph that auto-builds as transformations are applied. Nodes represent stages (load, join, filter, group, sort, select, union). Gradient edges show data lineage.
- **In-browser SQL engine** — DuckDB-WASM runs all queries locally. No data leaves the browser.
- **Multimodal understanding** — Periodic screenshots are analyzed by Nova 2 Lite, giving the voice agent visual awareness of the pipeline canvas without requiring image input in the streaming session.
- **Schema-aware agent** — Table schemas are injected into Nova on connect and after each upload. Strict column-name rules prevent hallucination; SQL error recovery uses DuckDB's candidate bindings.
- **Pause / Resume** — Freeze Nova's audio mid-response without interrupting the session.
- **Interrupt** — Stop Nova's current response immediately with one click.
- **Undo transformations** — Ask Nova to remove a transformation; it confirms verbally, then drops the table and removes the pipeline node.
- **Chart rendering** — Ask for bar, line, or pie charts; Recharts renders them inline from the active table.
- **Unified chat log** — Full conversation transcript with collapsible "thinking" sections.

## Tech Stack

| Layer | Technology |
|---|---|
| Voice AI | Amazon Nova 2 Sonic (`amazon.nova-2-sonic-v1:0`) |
| Vision AI | Amazon Nova 2 Lite (`amazon.nova-2-lite-v1:0`) — multimodal screenshot understanding |
| SDK | `@aws-sdk/client-bedrock-runtime` — `InvokeModelWithBidirectionalStreamCommand` + `InvokeModelCommand` |
| Backend | Node.js + Fastify + `@fastify/websocket` |
| Frontend | React 19 + Vite + TypeScript |
| Flow Editor | @xyflow/react (React Flow) |
| SQL Engine | DuckDB-WASM (runs entirely in the browser) |
| Charts | Recharts |
| Audio | 16kHz PCM input, 24kHz PCM output |

## Architecture

Single session architecture — Nova 2 Sonic handles both voice conversation and tool calling in one bidirectional stream. No dual-model workaround needed.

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
│              Nova 2 Sonic                              │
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

## Project Structure

```
server/
  src/
    index.ts              Server entry point (Fastify, static files, health check)
    ws.ts                 WebSocket route — message routing, session lifecycle
    credentialStore.ts    AWS credential resolution and validation
    agent/
      nova-sonic.ts       NovaSonicSession — bidirectional streaming with tool calling
      tools.ts            Tool declarations & handlers (executeDataTransform, etc.)

ui/
  src/
    App.tsx               Main component — layout, state, message handling
    sampleData.ts         Sample CSV datasets for demo mode
    components/
      TopBar.tsx          Header with settings (AWS credentials, layout, toggles)
      Sidebar.tsx         Voice controls, file upload, chat log, audio visualizers
      FlowPane.tsx        React Flow pipeline canvas
      DataTable.tsx       DuckDB query results table
      ChartView.tsx       Recharts visualization
      AudioVisualizer.tsx Waveform bars (mic & Nova output)
      FileUpload.tsx      Drag-and-drop CSV upload
      TableTabs.tsx       Tab bar for multiple loaded tables
      StageConfigDialog.tsx  Modal for editing stage parameters
    hooks/
      useWebSocket.ts     WebSocket client + message dispatch
      useAudioCapture.ts  Mic input — 16kHz PCM via getUserMedia
      useAudioPlayback.ts Nova audio output — 16kHz PCM via AudioContext
      useDuckDB.ts        DuckDB-WASM database hook
      useMicPermission.ts Browser mic permission management
```

## License

[MIT](LICENSE)

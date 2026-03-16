# Dev Log

Development log for Nova Data Wrangler — built with Amazon Nova 2 Sonic and Nova 2 Lite.

## Phase 1: Project Setup

- Monorepo with npm workspaces (`ui`, `server`)
- Backend: Fastify 5 + `@fastify/websocket` on port 3001
- Frontend: React 19 + Vite 6 + TypeScript
- WebSocket message protocol (`WsMessage` type) shared between frontend and backend
- UI layout: 3-pane dark/orange theme — sidebar (audio controls + chat), canvas (React Flow), data table
- `npm run dev` runs both frontend and backend via `concurrently`
- Dockerfile with multi-stage build (Node 22 slim)

## Phase 2: Data Engine

- `useDuckDB` hook — initializes DuckDB-WASM from CDN bundles, manages DB lifecycle
  - `loadCSV(file)` — registers CSV buffer, creates table, returns first 100 rows
  - `executeQuery(sql)` — runs arbitrary SQL, parses Arrow results into `{columns, rows}`
- `FileUpload` component — drag-and-drop or browse for CSV files
- `DataTable` component — displays query results with row/column count, sticky headers, error state
- `TableTabs` — tab bar for switching between all loaded and computed tables
- Multi-table support: each CSV load or query result becomes a tab
- BigInt serialization handled by coercing to Number in the result parser

## Phase 3: Pipeline Editor

- React Flow initialized with a START node
- Stage node types: LOAD, JOIN, UNION, FILTER, GROUP, SELECT, SORT, CUSTOM SQL
- Color-coded nodes by stage type with gradient edges showing data lineage
- `FlowPane` exposes `addNode()`, `updateNodeData()`, `connectNode()`, `removeNodeByTableName()`, `resetGraph()`, `getGraphState()` via `useImperativeHandle`
- `StageConfigDialog` — modal for configuring stage parameters (join keys, filter conditions, group-by columns, sort order, custom SQL)
- Stage configs generate SQL via `sqlGenerator.ts`
- Nodes are expandable to show config details (join keys, filter expression, etc.)
- Gradient bezier edges with gradient connection line while dragging
- Double-click a node to open its config dialog
- Delete key removes selected nodes (with confirmation)
- Edge reconnection and double-click-to-delete

## Phase 4: Nova Sonic Integration

- `NovaSonicSession` class — connects to `amazon.nova-2-sonic-v1:0` via `@aws-sdk/client-bedrock-runtime`
- Single session architecture: one bidirectional stream handles voice conversation and tool calling (no dual-model split needed)
- `InvokeModelWithBidirectionalStreamCommand` with async iterable body (`EventQueue` class)
- Session setup: sessionStart -> promptStart (with tool config, audio config, text config) -> system prompt -> audio content open
- Audio: 16kHz PCM, 16-bit, mono, base64-encoded both directions
- Voice ID: "matthew"
- Tool declarations in `toolSpec` format: `addReactFlowNode`, `executeDataTransform`, `removeTransform`, `renderChart`
- Tool calls accumulated across multiple `toolUse` events, executed on `contentEnd`
- Deferred tool results: `executeDataTransform` and `removeTransform` are sent to the frontend for DuckDB execution; frontend sends `tool_result` back via WebSocket; Nova resumes after result arrives
- Immediate tools (`addReactFlowNode`, `renderChart`) handled server-side with result sent back inline
- Schema context injection: `[DATA CONTEXT]` messages with exact table names and column names sent on connect and after each upload
- System instruction emphasizes exact column names, SQL error recovery, and concise spoken responses

## Phase 5: Execute Canvas Mode

- "Execute Canvas" button in the canvas toolbar
- `sendCanvasExecutionRequest` — builds a prompt containing:
  - Loaded table names and schemas
  - Incomplete stages (executionState "running", no tableName)
  - Pre-computed planned actions with human-readable descriptions per stage type
  - Full graph state JSON
- Execution rules injected into prompt: one greeting, process in dependency order, narrate after each tool result, use exact column names, error recovery, final summary
- `sendCanvasCompletionPrompt` — server-side signal after all stages done; tells Nova to summarize
- Auxiliary content guard (60s) — prevents schema/context messages from corrupting the execute session's tool-call turn
- Dynamic placeholder in transcript: "Analyzing pipeline..." updates as stages complete

## Phase 6: Voice UX

- `useAudioCapture` — mic access via `getUserMedia`, captures 16kHz mono PCM, converts float32 to int16, base64-encodes, sends via WebSocket
- `useAudioPlayback` — decodes 16kHz PCM from Nova, queues seamless playback via AudioContext
- `AudioVisualizer` — canvas frequency bar chart driven by AnalyserNode (Amazon orange gradient)
- Pause/Resume: suspends/resumes AudioContext; buffered text flushes on resume; synchronous ref avoids React async delay race condition
- Interrupt: closes AudioContext immediately, sets indefinite suppression; clears only on server-confirmed `interrupted` event
- Suppress text on interrupt: `suppressTextRef` mirrors audio suppression for transcript
- Connect/Disconnect: manual mode (button) or auto-connect on page load
- Mute/Unmute toggle for mic
- Export chat log as markdown file download
- Unified chat log with collapsible "Show thinking" sections
- Connect intro: sends workspace state summary when user clicks Connect manually

## Phase 7: Theme and Polish

- Amazon orange/dark theme
  - Primary accent: `#ff9900` (Amazon orange)
  - Background: dark (`#1a1a2e` / `#16213e`)
  - Audio visualizer gradients: orange to amber
- Top bar: "Nova Data Wrangler" title, settings gear icon
- Settings panel: AWS credential entry (Access Key ID, Secret Access Key, Region dropdown), auto-connect toggle, start-mic-muted toggle, sample data/flow toggles, layout toggle (top-bottom / left-right)
- Per-user credentials model: credentials stored in browser sessionStorage, sent per-session over WebSocket, never persisted server-side
- AWS credential validation: format check on access key ID and secret length
- Health endpoint reports `hasCredentials` based on server-side env vars (for local dev)
- Graceful shutdown on SIGINT/SIGTERM with 2s force-exit timeout
- Sample data: customers + orders CSV datasets for demo mode
- Sample flow: pre-built pipeline with 2 LOAD nodes + 1 JOIN stage

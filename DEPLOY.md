# Deployment

## Prerequisites

- Node.js >= 20
- Docker (for containerized deployment)
- AWS credentials with Bedrock access (see setup below)

## AWS Credential Setup

1. Create an AWS account at <https://aws.amazon.com/> (free tier works)
2. Open the [IAM Console](https://console.aws.amazon.com/iam/) → **Users** → **Create user**
3. Attach the **`AmazonBedrockFullAccess`** managed policy
4. Under the user's **Security credentials** tab → **Create access key** → select "Application running outside AWS"
5. Copy the **Access Key ID** (`AKIA...`) and **Secret Access Key**

Amazon Nova models are enabled by default — no model access request needed.

## Local Development

Create a `.env` file in the project root:

```
AWS_ACCESS_KEY_ID=AKIA...your-access-key-id
AWS_SECRET_ACCESS_KEY=your-secret-access-key
AWS_REGION=us-east-1
```

```bash
npm install
npm run dev
# Backend: http://localhost:3001
# Frontend: http://localhost:5173 (proxies /ws to backend)
```

The server uses `.env` credentials as a fallback when the browser sends no credentials. For production, users enter their own credentials in the Settings panel.

## Per-User Credentials Model

No server-side AWS credentials are needed for deployment. Each user provides their own AWS credentials via the Settings panel in the UI:

1. User opens the app and clicks the Settings gear icon
2. Enters their AWS Access Key ID, Secret Access Key, and Region
3. Credentials are stored in the browser's `sessionStorage`
4. On WebSocket connect, credentials are sent to the server and used exclusively for that user's Bedrock session
5. Credentials are never persisted server-side

For local development, `.env` credentials serve as a convenience fallback so you don't need to enter them in the UI every time.

## Docker

### Build

```bash
docker build -t nova-data-wrangler .
```

### Run

```bash
# Without server-side credentials (users enter their own in the UI):
docker run -p 8080:8080 nova-data-wrangler

# With server-side fallback credentials (for local testing):
docker run -p 8080:8080 \
  -e AWS_ACCESS_KEY_ID="your-key-id" \
  -e AWS_SECRET_ACCESS_KEY="your-secret" \
  -e AWS_REGION="us-east-1" \
  nova-data-wrangler
```

Open http://localhost:8080 — the container serves both the UI and WebSocket backend.

### What the Dockerfile does

- Multi-stage build: build stage compiles TypeScript and bundles the UI; production stage copies only built artifacts and production dependencies
- Base image: `node:22-slim`
- Exposes port 8080 (configurable via `PORT` env var)
- Entry point: `node server/dist/index.js`

## EC2 Deployment

1. Launch an EC2 instance (Amazon Linux 2023 or Ubuntu)
2. Install Node.js 22 and npm
3. Clone the repo and build:

```bash
git clone https://github.com/TLiu2014/nova-data-wrangler.git
cd nova-data-wrangler
npm install
npm run build
```

4. Set environment variables (optional — for server-side fallback):

```bash
export PORT=8080
export AWS_ACCESS_KEY_ID=your-key-id
export AWS_SECRET_ACCESS_KEY=your-secret
export AWS_REGION=us-east-1
```

5. Start the production server:

```bash
node server/dist/index.js
```

6. Configure the security group to allow inbound traffic on port 8080 (or use a load balancer/reverse proxy for port 80/443)

**WebSocket support:** Ensure any load balancer or reverse proxy in front of the instance supports WebSocket connections and has an appropriate idle timeout (at least 10 minutes for voice sessions).

## ECS Deployment

1. Push the Docker image to Amazon ECR:

```bash
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin <account-id>.dkr.ecr.us-east-1.amazonaws.com

docker tag nova-data-wrangler:latest <account-id>.dkr.ecr.us-east-1.amazonaws.com/nova-data-wrangler:latest
docker push <account-id>.dkr.ecr.us-east-1.amazonaws.com/nova-data-wrangler:latest
```

2. Create an ECS service with:
   - Fargate launch type
   - Container port: 8080
   - Health check path: `/health`
   - Application Load Balancer with WebSocket support (stickiness enabled)

3. No environment variables needed if using the per-user credentials model. Optionally set `AWS_REGION` if you want a default.

## Port Configuration

The server listens on port 8080 by default (configurable via the `PORT` environment variable). In development mode (`npm run dev`), the backend runs on port 3001 and the Vite dev server proxies `/ws` requests to it.

## Architecture

```
┌──────────────────────────────────────────────┐
│              Host (EC2 / ECS / Docker)        │
│  ┌──────────────────────────────────────────┐ │
│  │          Node.js (Fastify)               │ │
│  │  ├── /ws         -> WebSocket            │ │
│  │  ├── /health     -> Health check         │ │
│  │  └── /*          -> Static UI (SPA)      │ │
│  │                                          │ │
│  │  NovaSonicSession (per WebSocket client)  │ │
│  │  └── Bidirectional stream to Bedrock     │ │
│  │      (Nova 2 Sonic)                      │ │
│  └───────────────────┬──────────────────────┘ │
│                      │ Bedrock Runtime API     │
│                      ▼                         │
│              Amazon Bedrock                   │
│              Nova 2 Sonic                     │
└──────────────────────────────────────────────┘
         ▲
         │ HTTPS + WSS
         │
┌────────┴────────────────┐
│    Browser               │
│  ├── React UI            │
│  │   (React Flow, etc.)  │
│  └── DuckDB-WASM         │
│      (all SQL in-browser) │
└──────────────────────────┘
```

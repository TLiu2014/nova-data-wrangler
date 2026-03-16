# Voice-Controlled Data Wrangling with Amazon Nova 2 Sonic

*How I built a voice-driven data pipeline tool with Amazon Nova 2 Sonic — single-session architecture, parallel tool calling pitfalls, and voice UX lessons.*

**Tags:** Amazon-Nova

---

If you've ever spent an afternoon wrestling with a JOIN query, second-guessing column names, or hunting down why a filter returned zero rows — this one's for you.

I wanted to answer a simple question: *what if you could just talk to your data?*

Not type at it. Not click through menus. Actually speak naturally — "join the customers and orders tables on customer_id, then filter for anyone who purchased in the last 30 days, then group by product category" — and watch it happen in front of you, live, while an AI narrates what it's doing.

That idea became **Nova Data Wrangler**, a voice-driven data pipeline builder powered by Amazon Nova 2 Sonic. Here's the story of building it.

**See it in action:** [https://youtu.be/Dr5K_V8uNWo](https://youtu.be/Dr5K_V8uNWo)

---

## The Problem with Data Wrangling Today

Data wrangling is one of those tasks that sounds simple until you're in it. You have two CSVs. You want insights. Between you and those insights: column names you can't quite remember, SQL syntax you have to look up, a pipeline that breaks when table names drift across steps, and a feedback loop that involves switching between a query editor, a data viewer, and your notes.

Most tools treat this as a UI problem — give people enough buttons and menus and they'll figure it out. But the real bottleneck isn't the interface. It's the cognitive load of translating what you *want* into what the computer *understands*.

Voice is the most natural way humans communicate intent. So why not use it?

---

## Enter Amazon Nova 2 Sonic

Amazon Nova 2 Sonic isn't a voice assistant you bolt onto an existing app. It's a genuinely new kind of model: bidirectional audio streaming with native tool calling, all in one persistent session.

What that means in practice: your voice goes in, the model speaks back *and* takes actions *at the same time*, without any round-trips, without switching contexts, without losing the thread of the conversation. It handles speech recognition, reasoning, function calling, and speech synthesis in a single stream.

For a data wrangling use case, this was the unlock. I didn't need to stitch together a transcription service, a reasoning model, a TTS system, and a function-calling layer. One API, one connection, one session.

---

## What It Does

![Nova Data Wrangler main view](./main-view.png)

The app has three panels: a sidebar with voice controls and a chat transcript, a React Flow canvas where the data pipeline lives, and a data table showing the latest query results.

You upload a CSV — or two — and start talking.

*"Join customers and orders on customer_id."* Nova writes the SQL, runs it in DuckDB (entirely in your browser — your data never leaves your machine), and a JOIN node appears on the canvas connected to both source tables.

*"Now filter for orders in the last 30 days."* A FILTER node appears. The table updates.

*"Show me a bar chart of total revenue by product category."* A chart renders inline.

The pipeline builds itself as you talk. Every node is inspectable, reconfigurable, and connected with gradient edges that show how data flows between stages.

There's also **Execute Canvas mode**: sketch out a pipeline manually by adding JOIN, FILTER, GROUP nodes with rough configurations, then click "Execute Canvas." Nova picks up the graph, identifies every incomplete stage, and fills them in one by one — narrating as it goes, staying on the session for follow-up questions when it's done.

---

## The Architecture (the short version)

![Nova Data Wrangler architecture](./architecture.png)

The backend is a Node.js + Fastify server that opens one bidirectional stream per client using `InvokeModelWithBidirectionalStreamCommand` from the AWS SDK. Each user's voice flows in as 16kHz PCM audio. Nova's responses come back as 24kHz PCM audio plus text plus tool calls — all interleaved on the same stream.

When Nova calls a tool (like "run this SQL query"), the server forwards it to the browser, where DuckDB-WASM executes it locally. The result — row count, column names, sample data, the actual table name — goes back to Nova as a tool result, and Nova continues.

The browser also periodically sends screenshots of the canvas to Amazon Nova 2 Lite, a multimodal model, which describes what it sees. That description gets injected into the Sonic session as background context — giving the voice agent a kind of peripheral vision for the pipeline UI without image input in the streaming session itself.

---

## The Bugs That Taught Me the Most

Every good project has bugs that end up being the most educational part. Here are the two that stuck with me.

### Nova wanted to plan everything at once

When I first implemented Execute Canvas mode, I sent Nova the full pipeline state and said "execute all these stages." Nova, being an efficient model, would immediately plan all the SQL for all stages in one go — using assumed table names like `filtered_orders` for intermediate results that didn't exist yet.

Then the first SQL would run. The table it actually created was named something like `customer_orders_filter`. The second SQL would try to query `filtered_orders`. DuckDB would throw a Catalog Error. Everything downstream would fail.

The fix was architectural: instead of asking Nova to plan everything up front, I send only the first stage. When the tool result comes back — with the *actual* table name — I inject that name into a new prompt and send the second stage. One stage at a time, chained, with real names propagating forward.

It's a small change in prompting strategy that made the whole thing work reliably.

### The regex that checked WHERE before GROUP BY

The canvas needs to match incoming SQL to the correct pipeline node. A JOIN query matches the JOIN node. A GROUP BY query matches the GROUP node. And so on.

The matching worked by scanning the SQL for keywords in order: JOIN, UNION, WHERE, GROUP BY...

The problem: a GROUP BY query almost always has a WHERE clause too. The regex hit WHERE first, decided this was a filter stage, looked for a pending FILTER node, didn't find one (it was already completed), and created a spurious new node instead of updating the pending GROUP node.

The fix was embarrassingly simple: check GROUP BY before WHERE. But finding it required tracing through exactly which node was being matched, why the wrong one was being picked, and realizing the ordering of a chain of ternary conditions was load-bearing in a non-obvious way.

---

## What I Learned About Building with Streaming AI

**Streaming APIs reward explicit state machines.** When audio, text, and tool calls are all interleaved on one stream, you can't rely on clean request/response boundaries. I needed careful tracking of which content blocks were open, which tool calls were in-flight, and where in the playback lifecycle the audio was. React refs (not state) were often the right tool, because the timing was sub-render-cycle.

**The system prompt is architecture.** The difference between Nova writing correct DuckDB SQL and broken MySQL-dialect SQL was entirely in the system prompt. Once I added explicit rules ("use `CURRENT_DATE - INTERVAL 'N days'`, never `DATE(col, modifier)`"), the errors disappeared. Treating the system instruction as a specification — with concrete bans, examples, and error-recovery rules — turned out to be as important as any code change.

**Voice UX is different from chat UX.** In a chat interface, you can be verbose. In a voice interface, verbose is painful. The agent needed to be briefer, more varied in phrasing, and calibrated to a listener rather than a reader. "Got 42 rows" is better than a paragraph summarizing each one. This took more iteration than I expected.

---

## Try It

Nova Data Wrangler is open source: **[github.com/TLiu2014/nova-data-wrangler](https://github.com/TLiu2014/nova-data-wrangler)**

You'll need an AWS account with Bedrock access (free tier works; Nova models are enabled by default — no model access request required). Clone the repo, add your credentials, run `npm run dev`, and start talking to your data.

The experience of watching a pipeline build itself in real time while a voice narrates what it's doing — it's one of those things that's hard to describe but immediately clicks when you see it.

---

*Built for the Amazon Nova AI Hackathon. Powered by Amazon Nova 2 Sonic and Amazon Nova 2 Lite on AWS Bedrock.*

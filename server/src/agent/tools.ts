import type { WebSocket } from "@fastify/websocket";
import type { WsMessage } from "../ws.js";

// ---------------------------------------------------------------------------
// Agent actions sent to the frontend
// ---------------------------------------------------------------------------

export interface AddNodeAction {
  action: "ADD_NODE";
  nodeType: string;
  label?: string;
}

export interface ExecuteSqlAction {
  action: "EXECUTE_SQL";
  sql: string;
  description: string;
}

export interface RenderChartAction {
  action: "RENDER_CHART";
  chartType: string;
  xKey: string;
  yKey: string;
}

export interface RemoveNodeAction {
  action: "REMOVE_NODE";
  tableName: string;
}

export type AgentAction = AddNodeAction | ExecuteSqlAction | RenderChartAction | RemoveNodeAction;

// ---------------------------------------------------------------------------
// Tool declarations for Nova Sonic (toolSpec format)
// ---------------------------------------------------------------------------

export function getToolDeclarations(): any[] {
  // Nova Sonic expects inputSchema.json to be a JSON *string*, not an object.
  return [
    {
      toolSpec: {
        name: "addReactFlowNode",
        description:
          "Add a new node to the data pipeline graph. Use this when the user wants to add a step like importing CSV, filtering, transforming, or outputting data.",
        inputSchema: {
          json: JSON.stringify({
            type: "object",
            properties: {
              nodeType: {
                type: "string",
                enum: ["csv-import", "filter", "transform", "output"],
                description: "The type of pipeline node to add",
              },
              label: {
                type: "string",
                description: "Display label for the node",
              },
            },
            required: ["nodeType"],
          }),
        },
      },
    },
    {
      toolSpec: {
        name: "executeDataTransform",
        description:
          "Generate and execute a SQL query against the user's data in DuckDB. Use this for filtering, cleaning, aggregating, or any data manipulation the user requests.",
        inputSchema: {
          json: JSON.stringify({
            type: "object",
            properties: {
              sql: {
                type: "string",
                description: "The SQL query to execute (DuckDB dialect)",
              },
              description: {
                type: "string",
                description: "Human-readable description of what this query does",
              },
            },
            required: ["sql", "description"],
          }),
        },
      },
    },
    {
      toolSpec: {
        name: "removeTransform",
        description:
          "Remove a previously created transformation table and its node from the pipeline. Use this when the user asks to undo, remove, or redo a transformation. IMPORTANT: Always confirm with the user verbally BEFORE calling this tool.",
        inputSchema: {
          json: JSON.stringify({
            type: "object",
            properties: {
              tableName: {
                type: "string",
                description: "The name of the result table to remove (e.g. 'customer_orders')",
              },
            },
            required: ["tableName"],
          }),
        },
      },
    },
    {
      toolSpec: {
        name: "renderChart",
        description:
          "Render a chart visualization from the current data. Use when the user asks to graph, plot, or visualize data.",
        inputSchema: {
          json: JSON.stringify({
            type: "object",
            properties: {
              chartType: {
                type: "string",
                enum: ["bar", "line", "pie"],
                description: "Type of chart to render",
              },
              xKey: {
                type: "string",
                description: "Column name for the x-axis",
              },
              yKey: {
                type: "string",
                description: "Column name for the y-axis / values",
              },
            },
            required: ["chartType", "xKey", "yKey"],
          }),
        },
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// Handle tool calls from Nova and dispatch actions to the frontend
// ---------------------------------------------------------------------------

export function handleToolCall(
  socket: WebSocket,
  name: string,
  args: Record<string, unknown>,
  toolCallId?: string,
): Record<string, unknown> {
  switch (name) {
    case "addReactFlowNode": {
      const action: AddNodeAction = {
        action: "ADD_NODE",
        nodeType: args.nodeType as string,
        label: args.label as string | undefined,
      };
      sendActionToClient(socket, action);
      return { success: true, nodeType: action.nodeType };
    }

    case "executeDataTransform": {
      const msg: WsMessage = {
        type: "sql",
        payload: {
          action: "EXECUTE_SQL",
          sql: args.sql as string,
          description: args.description as string,
          toolCallId: toolCallId ?? undefined,
        },
      };
      socket.send(JSON.stringify(msg));
      // Response is deferred — frontend will send tool_result back
      return { success: true, sql: args.sql };
    }

    case "removeTransform": {
      const msg: WsMessage = {
        type: "action",
        payload: {
          action: "REMOVE_NODE",
          tableName: args.tableName as string,
          toolCallId: toolCallId ?? undefined,
        },
      };
      socket.send(JSON.stringify(msg));
      // Response is deferred — frontend will confirm with user and send tool_result back
      return { success: true, tableName: args.tableName };
    }

    case "renderChart": {
      const action: RenderChartAction = {
        action: "RENDER_CHART",
        chartType: args.chartType as string,
        xKey: args.xKey as string,
        yKey: args.yKey as string,
      };
      sendActionToClient(socket, action);
      return { success: true, chartType: action.chartType };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}

function sendActionToClient(socket: WebSocket, action: AgentAction): void {
  const msg: WsMessage = { type: "action", payload: action };
  socket.send(JSON.stringify(msg));
}

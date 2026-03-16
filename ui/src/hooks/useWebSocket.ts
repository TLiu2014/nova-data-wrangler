import { useRef, useState, useCallback } from "react";

export interface WsMessage {
  type: "init" | "audio" | "action" | "sql" | "status" | "text" | "user_text" | "thinking" | "interrupted" | "schema" | "tool_result" | "canvas_execute" | "canvas_complete" | "connect_intro" | "screenshot";
  payload: unknown;
}

export type ActionPayload = {
  action: "ADD_NODE" | "EXECUTE_SQL" | "RENDER_CHART" | "REMOVE_NODE";
  [key: string]: unknown;
};

type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

interface UseWebSocketOptions {
  accessKeyId?: string;
  secretAccessKey?: string;
  region?: string;
  onAudio?: (payload: { data: string; mimeType: string }) => void;
  onAction?: (payload: ActionPayload) => void;
  onSql?: (payload: { sql: string; description: string }) => void;
  onText?: (payload: { text: string }) => void;
  onUserText?: (payload: { text: string }) => void;
  onThinking?: (payload: { text: string }) => void;
  onInterrupted?: () => void;
  onRequestSchemas?: () => void;
}

export function useWebSocket(opts: UseWebSocketOptions = {}) {
  const wsRef = useRef<WebSocket | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [novaError, setNovaError] = useState<string | null>(null);

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    setStatus("connecting");
    setNovaError(null);
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

    // WS open just means the transport is up; keep "connecting" until the
    // Nova Sonic session is confirmed via a status message from the server.
    // Send the AWS credentials immediately so the server can start the session.
    ws.onopen = () => {
      ws.send(JSON.stringify({
        type: "init",
        payload: {
          accessKeyId: optsRef.current.accessKeyId ?? "",
          secretAccessKey: optsRef.current.secretAccessKey ?? "",
          region: optsRef.current.region ?? "",
        },
      }));
    };

    ws.onmessage = (event) => {
      try {
        const msg: WsMessage = JSON.parse(event.data);

        switch (msg.type) {
          case "audio":
            optsRef.current.onAudio?.(msg.payload as { data: string; mimeType: string });
            break;
          case "action":
            optsRef.current.onAction?.(msg.payload as ActionPayload);
            break;
          case "sql":
            optsRef.current.onSql?.(msg.payload as { sql: string; description: string });
            break;
          case "text":
            optsRef.current.onText?.(msg.payload as { text: string });
            break;
          case "user_text":
            optsRef.current.onUserText?.(msg.payload as { text: string });
            break;
          case "thinking":
            optsRef.current.onThinking?.(msg.payload as { text: string });
            break;
          case "interrupted":
            optsRef.current.onInterrupted?.();
            break;
          case "status": {
            const p = msg.payload as Record<string, unknown>;
            if (p.nova === "connected") {
              setStatus("connected");
              setNovaError(null);
            } else if (p.nova === "error") {
              setStatus("error");
              const detail = p.detail;
              setNovaError(
                typeof detail === "string" ? detail
                : detail && typeof detail === "object" ? (detail as any).message ?? JSON.stringify(detail)
                : "Nova session failed"
              );
            } else if (p.nova === "disconnected") {
              setStatus("disconnected");
            }
            if (p.requestSchemas) {
              optsRef.current.onRequestSchemas?.();
            }
            console.log("Status:", msg.payload);
            break;
          }
        }
      } catch {
        console.error("Failed to parse WS message");
      }
    };

    ws.onclose = () => setStatus("disconnected");
    ws.onerror = (err) => {
      console.error("WebSocket error:", err);
      setStatus("disconnected");
    };

    wsRef.current = ws;
  }, []);

  const disconnect = useCallback(() => {
    wsRef.current?.close();
    wsRef.current = null;
    setStatus("disconnected");
  }, []);

  const send = useCallback((msg: WsMessage) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  return { status, novaError, connect, disconnect, send };
}

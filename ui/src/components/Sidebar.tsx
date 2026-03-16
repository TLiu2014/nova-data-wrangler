import { useRef, useEffect, useState, useCallback } from "react";
import AudioVisualizer from "./AudioVisualizer.js";
import FileUpload from "./FileUpload.js";
import type { MicPermissionState } from "../hooks/useMicPermission.js";

interface ChatMessage {
  role: "user" | "nova";
  text: string;
  thinking?: string;
  ts: number;
  placeholder?: boolean;
}

function ChatBubble({ msg }: { msg: ChatMessage }) {
  const [showThinking, setShowThinking] = useState(false);
  const hasThinking = !!msg.thinking?.trim();
  const hasText = !!msg.text.trim();

  if (!hasText && !msg.placeholder) return null;

  return (
    <div className={`chat-bubble ${msg.role}`}>
      <span className="chat-role">{msg.role === "user" ? "You" : "Nova"}</span>
      {hasText
        ? <span className={`chat-text${msg.placeholder ? " chat-text-pending" : ""}`}>{msg.text}</span>
        : !hasThinking && <span className="chat-text chat-text-pending">...</span>
      }
      {hasThinking && (
        <button
          className="thinking-toggle"
          onClick={() => setShowThinking((v) => !v)}
        >
          {showThinking ? "Hide thinking" : "Show thinking"}
        </button>
      )}
      {showThinking && hasThinking && (
        <div className="thinking-content">{msg.thinking}</div>
      )}
    </div>
  );
}

interface SidebarProps {
  micActive: boolean;
  micPermission: MicPermissionState;
  onToggleMic: () => void;
  onFileUpload: (files: File[]) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onInterrupt: () => void;
  onPause: () => void;
  onResume: () => void;
  audioPaused: boolean;
  novaSpeaking: boolean;
  autoConnect: boolean;
  status: string;
  novaError: string | null;
  hasCredentials: boolean;
  dbReady?: boolean;
  dbInitError?: string | null;
  dbLoading?: boolean;
  dbError?: string | null;
  micAnalyser: React.RefObject<AnalyserNode | null>;
  novaAnalyser: React.RefObject<AnalyserNode | null>;
  chatLog: ChatMessage[];
}

function deriveAgentStatus(status: string, hasCredentials: boolean, novaError: string | null): { text: string; level: "ok" | "warn" | "error" | "off" } {
  if (!hasCredentials) return { text: "AWS credentials missing — set in Settings", level: "warn" };
  if (status === "error") return { text: novaError ?? "Nova session failed", level: "error" };
  if (status === "connected") return { text: "Agent connected", level: "ok" };
  if (status === "connecting") return { text: "Connecting to Nova...", level: "warn" };
  return { text: "AWS credentials set — ready to connect", level: "ok" };
}

function exportChatLog(chatLog: ChatMessage[]) {
  const lines = chatLog.map((msg) => {
    const role = msg.role === "user" ? "You" : "Nova";
    let line = `**${role}:** ${msg.text}`;
    if (msg.thinking?.trim()) {
      line += `\n> _Thinking: ${msg.thinking.trim()}_`;
    }
    return line;
  });
  const content = `# Chat Export\n\n${lines.join("\n\n")}`;
  const blob = new Blob([content], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `chat-export-${new Date().toISOString().slice(0, 16).replace(":", "-")}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Sidebar({
  micActive,
  micPermission,
  onToggleMic,
  onFileUpload,
  onConnect,
  onDisconnect,
  onInterrupt,
  onPause,
  onResume,
  audioPaused,
  novaSpeaking,
  autoConnect,
  status,
  novaError,
  hasCredentials,
  dbReady = true,
  dbInitError = null,
  dbLoading = false,
  dbError = null,
  micAnalyser,
  novaAnalyser,
  chatLog,
}: SidebarProps) {
  const agentInfo = deriveAgentStatus(status, hasCredentials, novaError);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const isConnected = status === "connected";

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatLog]);

  const handleExport = useCallback(() => exportChatLog(chatLog), [chatLog]);

  return (
    <>
      {/* File upload */}
      <div className="sidebar-section">
        <h3>Data Source</h3>
        {dbInitError && (
          <div className="loading-bar error" role="alert">
            Engine failed: {dbInitError}
          </div>
        )}
        {!dbInitError && !dbReady && (
          <div className="loading-bar">Initializing engine...</div>
        )}
        <FileUpload onFiles={onFileUpload} disabled={!!dbInitError} />
        {dbLoading && <div className="loading-bar">Loading data...</div>}
        {dbError && (
          <div className="loading-bar error" role="alert">
            {dbError}
          </div>
        )}
      </div>

      {/* Agent status */}
      <div className="status-indicator">
        <span className={`status-dot ${agentInfo.level === "ok" ? "on" : agentInfo.level === "warn" ? "warn" : agentInfo.level === "error" ? "error" : ""}`} />
        <span className="status-text">{agentInfo.text}</span>
      </div>

      {/* Audio visualizers */}
      <div className="visualizer-row">
        <div className="visualizer-item">
          <span className="visualizer-label">You {micActive && <span className="voice-live">Live</span>}</span>
          <AudioVisualizer
            analyser={micAnalyser.current}
            color={[255, 153, 0]}
            colorEnd={[236, 114, 17]}
            label=""
            active={micActive}
          />
        </div>
        <div className="visualizer-item">
          <span className="visualizer-label">Nova {isConnected && <span className="voice-live nova">Active</span>}</span>
          <AudioVisualizer
            analyser={novaAnalyser.current}
            color={[236, 114, 17]}
            colorEnd={[255, 153, 0]}
            label=""
            active={isConnected}
          />
        </div>
      </div>

      {/* Control bar — row 1: connection + mic */}
      <div className="control-bar">
        {!autoConnect && (
          isConnected ? (
            <button className="ctrl-btn disconnect" onClick={onDisconnect} title="Disconnect">
              Disconnect
            </button>
          ) : (
            <button
              className="ctrl-btn connect"
              onClick={onConnect}
              disabled={status === "connecting" || !hasCredentials}
              title={!hasCredentials ? "Set your AWS credentials in Settings first" : "Connect to Nova"}
            >
              {status === "connecting" ? "Connecting..." : "Connect"}
            </button>
          )
        )}
        <button
          className={`ctrl-btn ${micActive ? "mic-on" : "mic-off"}`}
          onClick={onToggleMic}
          disabled={micPermission === "denied"}
          title={micPermission === "denied" ? "Mic blocked" : micActive ? "Mute mic" : "Unmute mic"}
        >
          {micPermission === "denied" ? "Mic Blocked" : micActive ? "Mute" : "Unmute"}
        </button>
      </div>

      {/* Control bar — row 2: playback controls + export */}
      <div className="control-bar">
        <button
          className="ctrl-btn interrupt"
          onClick={onInterrupt}
          disabled={!novaSpeaking}
          title={novaSpeaking ? "Cut off Nova and take your turn" : "Available when Nova is talking"}
        >
          <span className="ctrl-btn-label">Interrupt</span>
          <span className="ctrl-btn-hint">then speak</span>
        </button>
        <button
          className={`ctrl-btn ${audioPaused ? "resume" : "pause"}`}
          onClick={audioPaused ? onResume : onPause}
          disabled={audioPaused ? false : !novaSpeaking}
          title={audioPaused ? "Resume — continue listening" : novaSpeaking ? "Pause — hold without interrupting" : "Available when Nova is talking"}
        >
          {audioPaused ? (
            <>
              <span className="ctrl-btn-label">Resume</span>
              <span className="ctrl-btn-hint">keep listening</span>
            </>
          ) : (
            <>
              <span className="ctrl-btn-label">Pause</span>
              <span className="ctrl-btn-hint">hold on</span>
            </>
          )}
        </button>
        <button
          className="ctrl-btn export"
          onClick={handleExport}
          disabled={chatLog.length === 0}
          title="Export chat as markdown"
        >
          <span className="ctrl-btn-label">Export</span>
          <span className="ctrl-btn-hint">save chat</span>
        </button>
      </div>

      {/* Unified chat log */}
      <div className="chat-log">
        {chatLog.length === 0 && (
          <span className="voice-placeholder">
            Conversation will appear here...
          </span>
        )}
        {chatLog.map((msg, i) => (
          <ChatBubble key={i} msg={msg} />
        ))}
        <div ref={chatEndRef} />
      </div>
    </>
  );
}

import { useEffect, useRef } from "react";
import type { Message } from "../../data/conversations";
import type { ReferenceIndex, ReferenceRouteTarget } from "../../data/referenceRoutes";
import { formatAssistantText } from "./formatAssistantText";
import MessageActions from "./MessageActions";
import PlanCard from "./PlanCard";
import type { PendingApproval } from "./types";

interface Props {
  messages: Message[];
  routeKey: string;
  failedMessages: Record<string, string>;
  toolStepsByMessage: Record<string, string>;
  approvals: PendingApproval[];
  composing: boolean;
  localMode?: boolean;
  onStop?: () => void;
  waitSeconds?: number | null;
  streamingText?: string;
  referenceIndex?: ReferenceIndex | null;
  activeWorkspaceId?: string;
  onOpenReference?: (target: ReferenceRouteTarget) => void | Promise<void>;
  onRetryMessage: (message: Message) => void;
  onEditFailedMessage: (message: Message) => void;
  onRegenerateFromMessage: (message: Message) => void;
  onPickSuggestion: (prompt: string) => void;
  onApproveIds: (ids: string[]) => Promise<void> | void;
  onDismissIds: (ids: string[]) => void;
  onEditApprovalTitle?: (id: string, nextTitle: string) => void;
}

function getContextualSuggestions(routeKey: string): string[] {
  if (routeKey.includes("tab=Notes")) {
    return [
      "Summarize my recent notes",
      "Create a new note from my thoughts",
      "Find action items across my notes",
      "Organize notes into folders",
    ];
  }
  if (
    routeKey.includes("tab=Reminders") ||
    routeKey.includes("view=reminders") ||
    routeKey.includes("view=today") ||
    routeKey.includes("view=overdue")
  ) {
    return [
      "Show my upcoming reminders",
      "Set a reminder for tomorrow at 9am",
      "Check overdue tasks and reminders",
      "Turn a thought into a task",
    ];
  }
  if (routeKey.includes("tab=Links")) {
    return [
      "Search my saved links",
      "Group links into folders",
      "Save a link with notes",
      "Summarize recent thoughts",
    ];
  }
  if (routeKey.includes("tab=Clipboard")) {
    return [
      "Turn my latest clip into a note",
      "Turn my latest clip into a task",
      "Summarize my saved clips",
      "Review my task lists",
    ];
  }
  if (routeKey.startsWith("/settings")) {
    return [
      "Review my workspace summary",
      "Open TaskFlow",
      "Show my upcoming reminders",
      "Search across Panga",
    ];
  }
  return [
    "Plan my top tasks for today",
    "Turn my thoughts into tasks",
    "Summarize my recent notes",
    "Show upcoming reminders",
  ];
}

export default function MessageList({
  messages,
  routeKey,
  failedMessages,
  toolStepsByMessage,
  approvals,
  composing,
  localMode,
  onStop,
  waitSeconds,
  streamingText,
  referenceIndex,
  activeWorkspaceId,
  onOpenReference,
  onRetryMessage,
  onEditFailedMessage,
  onRegenerateFromMessage,
  onPickSuggestion,
  onApproveIds,
  onDismissIds,
  onEditApprovalTitle,
}: Props) {
  const suggestions = getContextualSuggestions(routeKey);
  const logRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);

  // Show the newest message after sending or replying.
  useEffect(() => {
    followRef.current = true;
  }, [messages.length]);

  // While a reply streams in, follow it unless the user has scrolled up to read.
  useEffect(() => {
    const el = logRef.current;
    if (el && followRef.current && messages.length > 0) el.scrollTop = el.scrollHeight;
  }, [messages.length, composing, streamingText, approvals.length]);

  return (
    <div
      ref={logRef}
      className="assistant-log"
      role="log"
      aria-live="polite"
      onScroll={(e) => {
        const el = e.currentTarget;
        followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
    >
      {messages.length === 0 ? (
        <div className="assistant-empty-state">
          <p className="empty-state" style={{ margin: 0, textAlign: "center" }}>
            Ask me to search, write, edit, organize folders, set reminders, or navigate Panga.
          </p>
          <span className="text-tiny" style={{ color: "var(--color-text-muted)" }}>
            Every change supports Undo and follows your approval setting.
          </span>
          <div className="assistant-suggestion-chips" role="group" aria-label="Suggested prompts">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                className="chip clickable assistant-suggestion-chip"
                disabled={composing}
                onClick={() => onPickSuggestion(s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      ) : (
        messages.map((m, idx) => {
          const failureReason = m.role === "user" ? failedMessages[m.id] : undefined;
          const toolStepSummary = m.role === "assistant" ? toolStepsByMessage[m.id] : undefined;
          const hasPriorUser =
            m.role === "assistant" && messages.slice(0, idx).some((prev) => prev.role === "user");

          return (
            <div
              key={m.id}
              className={`assistant-message ${
                m.role === "user" ? "assistant-message-user" : "assistant-message-assistant"
              }${failureReason ? " assistant-message-failed" : ""}`}
            >
              {toolStepSummary && (
                <details className="assistant-tool-chip">
                  <summary>{toolStepSummary}</summary>
                  <div className="assistant-tool-detail">Tools completed before drafting reply.</div>
                </details>
              )}

              <div className="assistant-message-body">
                {m.role === "assistant"
                  ? formatAssistantText(
                      m.text,
                      onOpenReference
                        ? { referenceIndex, activeWorkspaceId, onOpenReference }
                        : undefined
                    )
                  : m.text}
              </div>

              {m.role === "assistant" && (
                <MessageActions
                  text={m.text}
                  canRegenerate={hasPriorUser && !composing}
                  onRegenerate={() => onRegenerateFromMessage(m)}
                />
              )}

              {failureReason && (
                <div className="assistant-message-fail-bar" role="status" title={failureReason}>
                  <span>Failed</span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="assistant-inline-action clickable"
                    disabled={composing}
                    onClick={() => onRetryMessage(m)}
                  >
                    Retry
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="assistant-inline-action clickable"
                    disabled={composing}
                    onClick={() => onEditFailedMessage(m)}
                  >
                    Edit
                  </button>
                </div>
              )}
            </div>
          );
        })
      )}

      {composing && (
        streamingText ? (
          <div
            className="assistant-message assistant-message-assistant assistant-message-streaming"
            aria-live="polite"
            data-testid="assistant-streaming-reply"
          >
            <div className="assistant-message-body">{streamingText}</div>
          </div>
        ) : (
          <div className="assistant-thinking-row" role="status" aria-live="polite">
            <span>
              {waitSeconds !== null && waitSeconds !== undefined
                ? `Rate limit — retrying in ${waitSeconds}s…`
                : localMode
                  ? "Starting the assistant…"
                  : "Thinking…"}
            </span>
            {localMode && onStop && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={onStop}
                style={{ marginLeft: 8 }}
              >
                Stop
              </button>
            )}
          </div>
        )
      )}

      <PlanCard
        approvals={approvals}
        busy={composing}
        onApproveIds={onApproveIds}
        onDismissIds={onDismissIds}
        onEditApprovalTitle={onEditApprovalTitle}
      />
    </div>
  );
}

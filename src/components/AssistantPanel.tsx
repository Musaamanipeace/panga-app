import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  listConversations,
  createConversation,
  listMessages,
  addMessage,
  deleteConversation,
  pruneExpiredConversations,
  type Message,
} from "../data/conversations";
import { type ChatMessage } from "../ai/chat";
import {
  executeAgentAction,
  isDestructiveAction,
  notifyWorkspaceUpdated,
  runAgentTurn,
  type AgentAction,
} from "../ai/agent";
import { newId } from "../data/utils";
import { CopyButton, showToast, useAsync } from "../components/ui";

export const UNDO_EXPIRY_MS = 24 * 60 * 60 * 1000;
export const UNDO_SNACKBAR_MS = 8000;

interface PendingApproval {
  id: string;
  action: AgentAction;
  destructive: boolean;
}

interface UndoEntry {
  id: string;
  summary: string;
  createdAt: number;
  undo: () => Promise<void>;
}

function pruneExpiredUndo(entries: UndoEntry[], nowMs = Date.now()): UndoEntry[] {
  return entries.filter((e) => nowMs - e.createdAt < UNDO_EXPIRY_MS);
}

export default function AssistantPanel() {
  const [open, setOpen] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [historyTab, setHistoryTab] = useState<"conversations" | "activity">("conversations");
  const [text, setText] = useState("");
  const [composing, setComposing] = useState(false);
  const [clarifying, setClarifying] = useState<{ question: string; options: string[] } | null>(null);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [undoEntries, setUndoEntries] = useState<UndoEntry[]>([]);
  const [activeSnackbar, setActiveSnackbar] = useState<UndoEntry | null>(null);
  const [failedMessages, setFailedMessages] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const composerInputRef = useRef<HTMLInputElement>(null);
  const snackbarSwipeStartX = useRef<number | null>(null);

  const navigate = useNavigate();
  const location = useLocation();

  const conversations = useAsync(listConversations, []);
  const messages = useAsync(
    () => (conversationId ? listMessages(conversationId) : Promise.resolve([] as Message[])),
    [conversationId]
  );

  useEffect(() => {
    pruneExpiredConversations();
  }, []);

  useEffect(() => {
    if (!activeSnackbar) return;
    const timer = window.setTimeout(() => {
      setActiveSnackbar((cur) => (cur?.id === activeSnackbar.id ? null : cur));
    }, UNDO_SNACKBAR_MS);
    return () => window.clearTimeout(timer);
  }, [activeSnackbar]);

  useEffect(() => {
    if (!open) return;
    setUndoEntries((prev) => pruneExpiredUndo(prev));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function startNew() {
    const c = await createConversation("New conversation");
    setConversationId(c.id);
    setHistoryTab("conversations");
    setApprovals([]);
    setClarifying(null);
    setError(null);
    setOpen(true);
    conversations.reload();
  }

  function recordUndoEntry(entry: UndoEntry) {
    setUndoEntries((prev) => [entry, ...pruneExpiredUndo(prev)]);
    setActiveSnackbar(entry);
  }

  async function runUndo(entry: UndoEntry) {
    if (Date.now() - entry.createdAt >= UNDO_EXPIRY_MS) {
      setUndoEntries((prev) => prev.filter((u) => u.id !== entry.id));
      setActiveSnackbar((cur) => (cur?.id === entry.id ? null : cur));
      showToast("That undo entry expired after 24 hours.", "info");
      return;
    }
    try {
      await entry.undo();
      notifyWorkspaceUpdated();
      setUndoEntries((prev) => prev.filter((u) => u.id !== entry.id));
      setActiveSnackbar((cur) => (cur?.id === entry.id ? null : cur));
      if (conversationId) {
        await addMessage(conversationId, "assistant", `Undid: ${entry.summary}`);
        messages.reload();
      }
      showToast(`Undid: ${entry.summary}`, "info");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not undo that action.");
    }
  }

  async function sendMessage(rawText: string, retryMessageId?: string) {
    const userText = rawText.trim();
    if (!userText || composing) return;

    setError(null);
    setClarifying(null);
    setComposing(true);

    let convId = conversationId;
    let userMessageId = retryMessageId;

    try {
      if (!convId) {
        const c = await createConversation(userText.slice(0, 30));
        convId = c.id;
        setConversationId(c.id);
        conversations.reload();
      }

      if (!userMessageId) {
        const saved = await addMessage(convId, "user", userText);
        userMessageId = saved.id;
        // Input is cleared only after the message is safely persisted in IndexedDB.
        setText("");
        messages.reload();
      } else {
        setFailedMessages((prev) => {
          const next = { ...prev };
          delete next[userMessageId!];
          return next;
        });
      }

      const allMsgs = await listMessages(convId);
      const currentRoute = `${location.pathname}${location.search}`;
      const workingMessages: ChatMessage[] = allMsgs.map((m) => ({
        role: m.role === "user" ? "user" : "assistant",
        content: m.text,
      }));

      const turn = await runAgentTurn(workingMessages, currentRoute, navigate);

      if (turn.clarify) {
        setClarifying(turn.clarify);
        return;
      }

      const displayReply = [turn.cleanText, turn.uiSummaries.length ? `(${turn.uiSummaries.join(" · ")})` : ""]
        .filter(Boolean)
        .join("\n\n");

      if (displayReply) {
        await addMessage(convId, "assistant", displayReply);
        messages.reload();
      }

      if (turn.actions.length > 0) {
        const queued: PendingApproval[] = turn.actions.map((act) => ({
          id: newId(),
          action: act,
          destructive: isDestructiveAction(act.type),
        }));
        setApprovals((prev) => [...prev, ...queued]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Assistant error occurred.";
      if (userMessageId) {
        setFailedMessages((prev) => ({ ...prev, [userMessageId!]: msg }));
      } else {
        setError(msg);
      }
    } finally {
      setComposing(false);
    }
  }

  function editFailedMessage(m: Message) {
    setText(m.text);
    setFailedMessages((prev) => {
      const next = { ...prev };
      delete next[m.id];
      return next;
    });
    setTimeout(() => composerInputRef.current?.focus(), 0);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void sendMessage(text);
  }

  function resolveClarify(option: string) {
    setClarifying(null);
    void sendMessage(`[Selected: ${option}]`);
  }

  function dismissClarify() {
    setClarifying(null);
  }

  async function approveOne(id: string, opts?: { skipUndoRecord?: boolean }): Promise<{ ok: boolean; summary?: string; undo?: () => Promise<void> }> {
    const item = approvals.find((a) => a.id === id);
    if (!item) return { ok: false };
    try {
      const exec = await executeAgentAction(item.action);
      setApprovals((prev) => prev.filter((a) => a.id !== id));
      if (conversationId) {
        await addMessage(conversationId, "assistant", `Approved: ${exec.summary}`);
        messages.reload();
      }
      if (!opts?.skipUndoRecord) {
        if (exec.undo) {
          recordUndoEntry({
            id: newId(),
            summary: exec.summary,
            createdAt: Date.now(),
            undo: exec.undo,
          });
        } else {
          showToast(exec.summary, "success");
        }
      }
      return { ok: true, summary: exec.summary, undo: exec.undo };
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
      return { ok: false };
    }
  }

  async function approveAllNonDestructive() {
    const safe = approvals.filter((a) => !a.destructive);
    const completed: Array<{ summary: string; undo?: () => Promise<void> }> = [];
    for (const item of safe) {
      const res = await approveOne(item.id, { skipUndoRecord: true });
      if (!res.ok) break;
      completed.push({ summary: res.summary ?? item.action.description, undo: res.undo });
    }
    const undoables = completed.filter((c): c is { summary: string; undo: () => Promise<void> } => Boolean(c.undo));
    if (undoables.length === 1) {
      recordUndoEntry({
        id: newId(),
        summary: undoables[0].summary,
        createdAt: Date.now(),
        undo: undoables[0].undo,
      });
    } else if (undoables.length > 1) {
      recordUndoEntry({
        id: newId(),
        summary: `Applied ${undoables.length} changes`,
        createdAt: Date.now(),
        undo: async () => {
          for (let i = undoables.length - 1; i >= 0; i--) {
            await undoables[i].undo();
          }
        },
      });
    } else if (completed.length > 0) {
      showToast(`Approved ${completed.length} action${completed.length > 1 ? "s" : ""}.`, "success");
    }
  }

  function dismissApproval(id: string) {
    setApprovals((prev) => prev.filter((a) => a.id !== id));
  }

  const activeUndoEntries = pruneExpiredUndo(undoEntries);
  const safePendingCount = approvals.filter((a) => !a.destructive).length;
  const fabRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        ref={fabRef}
        type="button"
        className="assistant-fab clickable"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="assistant-panel"
        data-tip="Open the AI Assistant agent"
        data-tip-align="right"
      >
        ✨ AI
      </button>

      {open && (
        <div
          id="assistant-panel"
          className="drawer-backdrop drawer-backdrop-right"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Assistant"
        >
          <div className="drawer-panel assistant-panel" onClick={(e) => e.stopPropagation()}>
            <header className="drawer-header assistant-header">
              <h2 className="assistant-header-title">Assistant</h2>
              <div className="btn-row assistant-header-actions">
                <button
                  type="button"
                  className={`btn-secondary btn-small clickable${conversationId === null ? " tab-btn-active" : ""}`}
                  aria-pressed={conversationId === null}
                  onClick={() => {
                    setConversationId(null);
                    setError(null);
                  }}
                  data-tip="View conversation history & undo activity"
                  data-tip-pos="bottom"
                >
                  History
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={startNew}
                  data-tip="Start a new conversation"
                  data-tip-pos="bottom"
                  data-tip-align="right"
                >
                  New
                </button>
                <button
                  type="button"
                  className="modal-close-x clickable"
                  aria-label="Close assistant"
                  onClick={() => setOpen(false)}
                >
                  ×
                </button>
              </div>
            </header>

            <div className="drawer-body assistant-body">
              {conversationId === null ? (
                <div className="assistant-history-view">
                  <div className="assistant-history-tabs" role="tablist" aria-label="History sections">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={historyTab === "conversations"}
                      className={`tab-btn clickable ${historyTab === "conversations" ? "tab-btn-active" : ""}`}
                      onClick={() => setHistoryTab("conversations")}
                    >
                      Conversations
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={historyTab === "activity"}
                      className={`tab-btn clickable ${historyTab === "activity" ? "tab-btn-active" : ""}`}
                      onClick={() => {
                        setUndoEntries((prev) => pruneExpiredUndo(prev));
                        setHistoryTab("activity");
                      }}
                    >
                      Activity{activeUndoEntries.length > 0 ? ` (${activeUndoEntries.length})` : ""}
                    </button>
                  </div>
                  <div className="assistant-log">
                    {historyTab === "conversations" ? (
                      <ConversationList
                        conversations={conversations.data ?? []}
                        onSelect={(id) => {
                          setConversationId(id);
                          setError(null);
                        }}
                        onDelete={async (id) => {
                          await deleteConversation(id);
                          conversations.reload();
                        }}
                      />
                    ) : (
                      <ActivityList
                        entries={activeUndoEntries}
                        onUndo={(entry) => void runUndo(entry)}
                        onClear={() => {
                          setUndoEntries([]);
                          setActiveSnackbar(null);
                        }}
                      />
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {error && (
                    <div className="error-banner" style={{ margin: "8px 12px 0", padding: 8 }}>
                      <p style={{ margin: 0, fontSize: 13 }}>{error}</p>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        style={{ marginTop: 6 }}
                        onClick={() => setError(null)}
                        data-tip="Dismiss error"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}

                  <div className="assistant-log" role="log" aria-live="polite">
                    {(messages.data ?? []).length === 0 ? (
                      <p className="empty-state" style={{ margin: "auto", textAlign: "center" }}>
                        Ask me to search, write, edit, copy, paste, organize folders, set reminders, or navigate Panga.
                        <br />
                        <span className="text-tiny" style={{ color: "var(--color-text-muted)" }}>
                          Every write asks for your approval first and supports Undo.
                        </span>
                      </p>
                    ) : (
                      (messages.data ?? []).map((m) => {
                        const failureReason = m.role === "user" ? failedMessages[m.id] : undefined;
                        return (
                          <div
                            key={m.id}
                            className={`assistant-message ${
                              m.role === "user" ? "assistant-message-user" : "assistant-message-assistant"
                            }${failureReason ? " assistant-message-failed" : ""}`}
                          >
                            <div className="assistant-message-body">{m.text}</div>
                            {m.role === "assistant" && (
                              <div className="assistant-message-actions">
                                <CopyButton
                                  text={m.text}
                                  className="assistant-inline-action clickable"
                                  tooltip="Copy reply"
                                  title="Copy reply"
                                />
                              </div>
                            )}
                            {failureReason && (
                              <div className="assistant-message-fail-bar" role="status" title={failureReason}>
                                <span>Failed</span>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  className="assistant-inline-action clickable"
                                  disabled={composing}
                                  onClick={() => void sendMessage(m.text, m.id)}
                                >
                                  Retry
                                </button>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  className="assistant-inline-action clickable"
                                  disabled={composing}
                                  onClick={() => editFailedMessage(m)}
                                >
                                  Edit
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}

                    {approvals.length > 0 && (
                      <div className="approval-box" role="alertdialog" aria-label="Waiting for approval">
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                          <h3 style={{ margin: 0 }}>Confirm Action ({approvals.length})</h3>
                          {safePendingCount > 1 && (
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              onClick={() => void approveAllNonDestructive()}
                            >
                              Approve all ({safePendingCount})
                            </button>
                          )}
                        </div>
                        <div className="approval-list">
                          {approvals.map((a) => (
                            <div
                              key={a.id}
                              className="approval-item"
                              style={a.destructive ? { borderColor: "var(--color-accent-issue)" } : undefined}
                            >
                              <span>{a.action.description}</span>
                              <div className="btn-row">
                                <button
                                  type="button"
                                  className="btn-primary btn-small clickable"
                                  style={
                                    a.destructive
                                      ? { background: "var(--color-accent-issue)", borderColor: "var(--color-accent-issue)" }
                                      : undefined
                                  }
                                  onClick={() => void approveOne(a.id)}
                                  data-tip="Approve and execute this action"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  className="btn-secondary btn-small clickable"
                                  onClick={() => dismissApproval(a.id)}
                                  data-tip="Discard this action"
                                >
                                  Dismiss
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {activeSnackbar && (
                    <div
                      className="assistant-undo-snackbar"
                      role="status"
                      aria-live="polite"
                      onPointerDown={(e) => {
                        snackbarSwipeStartX.current = e.clientX;
                      }}
                      onPointerUp={(e) => {
                        if (snackbarSwipeStartX.current !== null && Math.abs(e.clientX - snackbarSwipeStartX.current) >= 40) {
                          setActiveSnackbar(null);
                        }
                        snackbarSwipeStartX.current = null;
                      }}
                    >
                      <span className="assistant-undo-snackbar-text">{activeSnackbar.summary}</span>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => void runUndo(activeSnackbar)}
                      >
                        Undo
                      </button>
                      <button
                        type="button"
                        className="modal-close-x clickable"
                        aria-label="Dismiss undo"
                        onClick={() => setActiveSnackbar(null)}
                      >
                        ×
                      </button>
                    </div>
                  )}

                  {clarifying && (
                    <div className="clarify-box" role="alertdialog" aria-label="Clarification needed">
                      <p className="clarify-prompt">{clarifying.question}</p>
                      <div className="clarify-options">
                        {clarifying.options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            className="btn-secondary btn-small clickable"
                            onClick={() => resolveClarify(opt)}
                            data-tip="Answer with this option"
                          >
                            {opt}
                          </button>
                        ))}
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          onClick={dismissClarify}
                          data-tip="Dismiss the question"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}

                  <form className="assistant-composer" onSubmit={handleSubmit}>
                    <div className="inline-form" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
                      <input
                        ref={composerInputRef}
                        type="text"
                        value={text}
                        onChange={(e) => setText(e.target.value)}
                        placeholder="Search, write, edit, copy, paste, navigate…"
                        disabled={composing}
                        aria-label="Your message"
                      />
                    </div>
                    <button type="submit" className="btn-primary clickable" disabled={composing || !text.trim()}>
                      {composing ? "Working…" : "Send"}
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function ConversationList({
  conversations,
  onSelect,
  onDelete,
}: {
  conversations: { id: string; title: string; updatedAt: number }[];
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  if (conversations.length === 0) {
    return (
      <div className="empty-state" style={{ textAlign: "center", padding: 24 }}>
        No conversations yet. Click New to start one.
      </div>
    );
  }
  return (
    <ul className="activity-list" style={{ flex: 1, overflow: "auto" }}>
      {conversations.map((c) => (
        <li key={c.id} className="activity-item" style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <button
            type="button"
            className="editable-view clickable"
            style={{ flex: 1, textAlign: "left", padding: 6, background: "none", border: "none" }}
            onClick={() => onSelect(c.id)}
          >
            <div className="activity-title" style={{ fontWeight: 600 }}>{c.title}</div>
            <div className="activity-time text-tiny">{new Date(c.updatedAt).toLocaleString()}</div>
          </button>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(c.id);
            }}
            data-tip="Delete this conversation"
            data-tip-edge="left"
          >
            Delete
          </button>
        </li>
      ))}
    </ul>
  );
}

function ActivityList({
  entries,
  onUndo,
  onClear,
}: {
  entries: UndoEntry[];
  onUndo: (entry: UndoEntry) => void;
  onClear: () => void;
}) {
  if (entries.length === 0) {
    return (
      <div className="empty-state" style={{ textAlign: "center", padding: 24 }}>
        No recent undoable actions (kept for 24h).
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="assistant-activity-head">
        <span className="text-tiny" style={{ color: "var(--color-text-muted)" }}>
          Undoable actions (kept for 24h)
        </span>
        <button type="button" className="btn-secondary btn-small clickable" onClick={onClear}>
          Clear
        </button>
      </div>
      <ul className="activity-list">
        {entries.map((entry) => (
          <li key={entry.id} className="activity-item" style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="activity-title" style={{ fontWeight: 600 }}>{entry.summary}</div>
              <div className="activity-time text-tiny">{new Date(entry.createdAt).toLocaleString()}</div>
            </div>
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => onUndo(entry)}>
              Undo
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

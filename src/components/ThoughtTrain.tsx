import { useState, useEffect, useCallback, useRef } from "react";
import { CopyButton, confirmAction, confirmDelete, showToast } from "./ui";
import ReadAloudButton from "./ReadAloudButton";
import { ProofreadTrigger } from "./Proofread";
import { listThoughts, addThought, deleteThought, updateThought, type ThoughtEntry } from "../data/thoughts";
import {
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listWorkspaces,
  type WorkspaceInfo,
} from "../data/workspaceState";
import { moveItemToWorkspace } from "../data/workspaceMove";

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function ThoughtTrain({ open, onClose }: Props) {
  const [thoughts, setThoughts] = useState<ThoughtEntry[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [allWorkspaces, setAllWorkspaces] = useState<WorkspaceInfo[]>(() => listWorkspaces());
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => getActiveWorkspaceId());
  const [movingThought, setMovingThought] = useState<ThoughtEntry | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [movedUndo, setMovedUndo] = useState<{
    thoughtId: string;
    sourceWorkspaceId: string;
    targetWorkspaceId: string;
    targetLabel: string;
  } | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  const refreshWorkspaces = useCallback(() => {
    setAllWorkspaces(listWorkspaces());
    setActiveWorkspaceId(getActiveWorkspaceId());
  }, []);

  const reload = useCallback(async () => {
    setThoughts(await listThoughts());
    refreshWorkspaces();
  }, [refreshWorkspaces]);

  useEffect(() => {
    if (open) void reload();
  }, [open, reload]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (movingThought) {
          setMovingThought(null);
          return;
        }
        if (editingId) {
          setEditingId(null);
          setEditDraft("");
          return;
        }
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, editingId, movingThought]);

  useEffect(() => {
    const h = () => void reload();
    window.addEventListener("panga-data-updated", h);
    window.addEventListener("panga-workspaces-updated", h);
    return () => {
      window.removeEventListener("panga-data-updated", h);
      window.removeEventListener("panga-workspaces-updated", h);
    };
  }, [reload]);

  async function submit() {
    const t = draft.trim();
    if (!t) return;
    setLoading(true);
    try {
      await addThought(t);
      setDraft("");
      await reload();
    } finally {
      setLoading(false);
    }
  }

  function startEdit(th: ThoughtEntry) {
    setEditingId(th.id);
    setEditDraft(th.text);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditDraft("");
  }

  async function saveEdit(th: ThoughtEntry) {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    if (trimmed !== th.text) {
      await updateThought(th.id, { text: trimmed });
      showToast("Thought updated", "success");
      await reload();
    }
    setEditingId(null);
    setEditDraft("");
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  }

  const otherWorkspaces = allWorkspaces.filter((w) => w.id !== activeWorkspaceId);

  function showMovedSnackbar(info: {
    thoughtId: string;
    sourceWorkspaceId: string;
    targetWorkspaceId: string;
    targetLabel: string;
  }) {
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    setMovedUndo(info);
    undoTimerRef.current = window.setTimeout(() => {
      setMovedUndo(null);
      undoTimerRef.current = null;
    }, 8000);
  }

  async function handleMoveToWorkspace(target: WorkspaceInfo) {
    if (!movingThought || moveBusy) return;
    const hasLink = Boolean(movingThought.taskId || movingThought.noteId);
    const targetLabel = formatWorkspaceLabel(target, allWorkspaces);
    if (hasLink) {
      const linkKind =
        movingThought.taskId && movingThought.noteId
          ? "task and note"
          : movingThought.taskId
            ? "task"
            : "note";
      const sourceWs = allWorkspaces.find((w) => w.id === activeWorkspaceId);
      const sourceLabel = sourceWs ? formatWorkspaceLabel(sourceWs, allWorkspaces) : "this workspace";
      const ok = await confirmAction({
        title: "Move linked thought?",
        message: `This thought was turned into a ${linkKind} in ${sourceLabel}. The link won't carry over.`,
        confirmLabel: "Move anyway",
        cancelLabel: "Cancel",
      });
      if (!ok) return;
    }

    setMoveBusy(true);
    try {
      const moved = await moveItemToWorkspace({
        kind: "thought",
        id: movingThought.id,
        targetWorkspaceId: target.id,
        sourceWorkspaceId: activeWorkspaceId,
        clearThoughtLinks: hasLink,
      });
      if (!moved) {
        showToast("Could not move thought.", "error");
        return;
      }
      const thoughtId = movingThought.id;
      const sourceId = activeWorkspaceId;
      setMovingThought(null);
      await reload();
      showMovedSnackbar({
        thoughtId,
        sourceWorkspaceId: sourceId,
        targetWorkspaceId: target.id,
        targetLabel,
      });
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Could not move thought.", "error");
    } finally {
      setMoveBusy(false);
    }
  }

  async function handleUndoMove() {
    if (!movedUndo || moveBusy) return;
    const pending = movedUndo;
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setMovedUndo(null);
    setMoveBusy(true);
    try {
      await moveItemToWorkspace({
        kind: "thought",
        id: pending.thoughtId,
        targetWorkspaceId: pending.sourceWorkspaceId,
        sourceWorkspaceId: pending.targetWorkspaceId,
      });
      await reload();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Could not undo move.", "error");
    } finally {
      setMoveBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div className="thought-panel-overlay" onClick={onClose} role="presentation">
      <aside
        className="thought-panel slide-enter"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Thought train"
      >
        <header className="thought-panel-header">
          <div>
            <h2>Thought train</h2>
            <p className="thought-panel-sub">
              Saved per workspace. Capture fleeting notes fast with typing or voice.
            </p>
          </div>
          <button type="button" className="modal-close-x clickable" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <div className="thought-input-row">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="What just crossed your mind?"
            rows={3}
            autoFocus
          />
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <button
              type="button"
              className="btn-primary btn-small"
              onClick={() => void submit()}
              disabled={!draft.trim() || loading}
            >
              Add
            </button>
            {draft.trim() && <ProofreadTrigger value={draft} onApply={setDraft} />}
          </div>
        </div>

        <ul className="thought-list">
          {thoughts.length === 0 && (
            <li style={{ color: "var(--color-text-muted)", border: "none" }}>
              No thoughts yet — add one above.
            </li>
          )}
          {thoughts.map((th) => {
            const editingThis = editingId === th.id;
            return (
              <li key={th.id}>
                {editingThis ? (
                  <div className="pg-capture-row" style={{ width: "100%", marginBottom: 0 }}>
                    <textarea
                      aria-label="Edit thought text"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void saveEdit(th);
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          cancelEdit();
                        }
                      }}
                      rows={2}
                    />
                    <button
                      type="button"
                      className="btn-primary btn-small clickable"
                      disabled={!editDraft.trim()}
                      onClick={() => void saveEdit(th)}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={cancelEdit}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    <span style={{ flex: "1 1 180px", minWidth: 0, overflowWrap: "anywhere" }}>{th.text}</span>
                    <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <time dateTime={new Date(th.createdAt).toISOString()}>
                        {new Date(th.createdAt).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        aria-label="Edit thought"
                        onClick={() => startEdit(th)}
                      >
                        Edit
                      </button>
                      {otherWorkspaces.length > 0 && (
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          aria-label="Move thought"
                          onClick={() => setMovingThought(th)}
                        >
                          Move
                        </button>
                      )}
                      <CopyButton text={th.text} />
                      <ReadAloudButton text={th.text} />
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        title="Delete"
                        onClick={async () => {
                          if (!(await confirmDelete({ kind: "thought" }))) return;
                          await deleteThought(th.id);
                          reload();
                        }}
                      >
                        Delete
                      </button>
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>

        {movingThought && (
          <div
            role="dialog"
            aria-label="Move thought to workspace"
            style={{
              border: "1px solid var(--color-border)",
              borderRadius: 12,
              padding: 12,
              marginTop: 8,
              background: "var(--color-surface, #fff)",
            }}
          >
            <div className="panel-head-row" style={{ marginBottom: 8 }}>
              <strong style={{ fontSize: 14 }}>Move to workspace</strong>
              <button
                type="button"
                className="modal-close-x clickable"
                aria-label="Cancel move"
                disabled={moveBusy}
                onClick={() => setMovingThought(null)}
              >
                ×
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {otherWorkspaces.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  className="btn-secondary clickable"
                  disabled={moveBusy}
                  style={{
                    minHeight: 44,
                    textAlign: "left",
                    justifyContent: "flex-start",
                    padding: "10px 12px",
                  }}
                  onClick={() => void handleMoveToWorkspace(w)}
                >
                  {formatWorkspaceLabel(w, allWorkspaces)}
                </button>
              ))}
            </div>
          </div>
        )}

        {movedUndo && (
          <div
            role="status"
            className="assistant-undo-snackbar"
            style={{ marginTop: 8 }}
          >
            <span>Moved to {movedUndo.targetLabel}</span>
            <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={moveBusy}
                onClick={() => void handleUndoMove()}
              >
                Undo
              </button>
              <button
                type="button"
                className="modal-close-x clickable"
                aria-label="Dismiss move notice"
                onClick={() => {
                  if (undoTimerRef.current !== null) {
                    window.clearTimeout(undoTimerRef.current);
                    undoTimerRef.current = null;
                  }
                  setMovedUndo(null);
                }}
              >
                ×
              </button>
            </span>
          </div>
        )}

        <div className="panel-foot-row">
          <button type="button" className="btn-secondary btn-small clickable" onClick={onClose}>
            Close
          </button>
        </div>
      </aside>
    </div>
  );
}

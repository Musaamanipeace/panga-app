import { useState, useEffect, useCallback, useRef } from "react";
import { CopyButton, confirmAction, showToast, confirmDelete } from "./ui";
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
import ThoughtReadingView from "./ThoughtReadingView";
import ThoughtEditorSheet from "./ThoughtEditorSheet";
import {
  clearComposeTarget,
  focusComposerSync,
  publishComposeTarget,
  setOverlayOpen,
} from "./orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../data/useSpellCheck";

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function ThoughtTrain({ open, onClose }: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [thoughts, setThoughts] = useState<ThoughtEntry[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [editingState, setEditingState] = useState<{
    thought: ThoughtEntry;
    initialCaretOffset: number;
  } | null>(null);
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
  const draftInputRef = useRef<HTMLTextAreaElement>(null);

  const refreshWorkspaces = useCallback(() => {
    setAllWorkspaces(listWorkspaces());
    setActiveWorkspaceId(getActiveWorkspaceId());
  }, []);

  const reload = useCallback(async () => {
    setThoughts(await listThoughts());
    refreshWorkspaces();
  }, [refreshWorkspaces]);

  useEffect(() => {
    setOverlayOpen("thoughtTrain", open);
    if (open) {
      void reload();
      const focusTimer = window.setTimeout(() => {
        if (!editingState && draftInputRef.current) {
          focusComposerSync(draftInputRef.current, { label: "Thought" });
        }
      }, 0);
      return () => {
        window.clearTimeout(focusTimer);
        setOverlayOpen("thoughtTrain", false);
      };
    }
    clearComposeTarget(draftInputRef.current);
    setEditingState(null);
    return () => setOverlayOpen("thoughtTrain", false);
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
        if (editingState) return;
        if (movingThought) {
          setMovingThought(null);
          return;
        }
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, editingState, movingThought]);

  useEffect(() => {
    const h = () => void reload();
    const onCloseOverlays = () => {
      if (open) onClose();
    };
    window.addEventListener("panga-data-updated", h);
    window.addEventListener("panga-workspaces-updated", h);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    return () => {
      window.removeEventListener("panga-data-updated", h);
      window.removeEventListener("panga-workspaces-updated", h);
      window.removeEventListener("panga-close-overlays", onCloseOverlays);
    };
  }, [reload, open, onClose]);

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (!open) return;
    if (action === "close") {
      onClose();
      return;
    }
    if (action === "write_thought") {
      setEditingState(null);
      window.setTimeout(() => {
        focusComposerSync(draftInputRef.current, { caretToEnd: true, label: "Thought" });
      }, 0);
      return;
    }
    if (action === "dictate_thought") {
      setEditingState(null);
      window.setTimeout(() => {
        const el = draftInputRef.current;
        if (el) {
          focusComposerSync(el, { caretToEnd: true, label: "Thought" });
          window.dispatchEvent(new CustomEvent("panga-voice-toggle", { detail: { target: el } }));
        }
      }, 0);
      return;
    }
    if (action === "proofread") {
      if (!draft.trim()) {
        showToast("Write a thought draft first to proofread.", "info");
        return;
      }
      const btn = document.querySelector<HTMLButtonElement>('.thought-panel .thought-input-row button[data-tip*="grammar"]');
      btn?.click();
    }
  };

  useEffect(() => {
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "thought_train" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-context-action", onContextAction);
    return () => window.removeEventListener("panga-context-action", onContextAction);
  }, []);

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

  function openEditorAt(th: ThoughtEntry, caretOffset: number) {
    setEditingState({ thought: th, initialCaretOffset: caretOffset });
  }

  async function saveEdit(thoughtId: string, nextText: string) {
    const target = thoughts.find((t) => t.id === thoughtId);
    const trimmed = nextText.trim();
    if (!trimmed) return;
    if (!target || trimmed !== target.text) {
      await updateThought(thoughtId, { text: trimmed });
      showToast("Thought updated", "success");
      await reload();
    }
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
              Saved per workspace. Tap any word to edit at that spot.
            </p>
          </div>
          <button type="button" className="modal-close-x clickable" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <div className="thought-input-row">
          <textarea
            ref={draftInputRef}
            value={draft}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Thought")}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="What just crossed your mind?"
            rows={3}
            autoFocus
            {...spellInput}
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
            const editingThis = editingState?.thought.id === th.id;
            return (
              <li key={th.id} className="thought-list-row">
                <ThoughtReadingView
                  thoughtId={th.id}
                  text={th.text}
                  isEditing={editingThis}
                  onOpenEditor={(offset) => openEditorAt(th, offset)}
                />
                <div className="thought-row-actions">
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
                    onClick={() => openEditorAt(th, th.text.length)}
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
                </div>
              </li>
            );
          })}
        </ul>

        <ThoughtEditorSheet
          open={Boolean(editingState)}
          thought={editingState?.thought ?? null}
          initialCaretOffset={editingState?.initialCaretOffset ?? 0}
          onSave={saveEdit}
          onClose={() => setEditingState(null)}
        />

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

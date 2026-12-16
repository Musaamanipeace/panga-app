import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { CopyButton, confirmAction, showToast } from "./ui";
import { withHistory } from "../data/history";
import ReadAloudButton from "./ReadAloudButton";
import { ProofreadTrigger } from "./ProofreadTrigger";
import { listThoughts, addThought, type ThoughtEntry } from "../data/thoughts";
import {
  collectGlobalThoughts,
  deleteThoughtInWorkspace,
  isGodWorkspaceMode,
  updateThoughtInWorkspace,
  type GlobalThoughtEntry,
} from "../data/globalWorkspace";
import {
  DEFAULT_WORKSPACE_ID,
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listActiveWorkspaces,
  listWorkspaces,
  type WorkspaceInfo,
} from "../data/workspaceState";
import { moveItemToWorkspace } from "../data/workspaceMove";
import ThoughtReadingView from "./ThoughtReadingView";
import ThoughtEditorSheet from "./ThoughtEditorSheet";
import ResourceLinkPickerModal from "./ResourceLinkPickerModal";
import {
  clearComposeTarget,
  focusComposerSync,
  publishComposeTarget,
  setOverlayOpen,
} from "./orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../data/useSpellCheck";
import { isOrbUiTarget } from "./orb/orbUi";
import { isScreenLinkExtractActive } from "../data/routeLinkExtractor";
import { openResourceQuickTask, suggestTaskTitleFromText } from "../data/resourceQuickTask";
import { registerOpenEditor } from "../sync/openEditorHold";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../sync/remoteEvents";

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function ThoughtTrain({ open, onClose }: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [entries, setEntries] = useState<GlobalThoughtEntry[]>([]);
  const [godMode, setGodMode] = useState(false);
  const [workspaceFilter, setWorkspaceFilter] = useState<string>("__all__");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [expandedCreate, setExpandedCreate] = useState(false);
  const [inlineLinkPickerOpen, setInlineLinkPickerOpen] = useState(false);
  const [inlineLinkSel, setInlineLinkSel] = useState<{
    start: number;
    end: number;
    selectedText: string;
  }>({ start: 0, end: 0, selectedText: "" });
  const [editingState, setEditingState] = useState<{
    thought: ThoughtEntry;
    workspaceId: string;
    initialCaretOffset: number;
  } | null>(null);
  const [allWorkspaces, setAllWorkspaces] = useState<WorkspaceInfo[]>(() => listActiveWorkspaces());
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => getActiveWorkspaceId());
  const [movingEntry, setMovingEntry] = useState<GlobalThoughtEntry | null>(null);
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
    setAllWorkspaces(listActiveWorkspaces());
    setActiveWorkspaceId(getActiveWorkspaceId());
  }, []);

  const reload = useCallback(async () => {
    refreshWorkspaces();
    if (isGodWorkspaceMode()) {
      const globalEntries = await collectGlobalThoughts(160);
      setGodMode(true);
      setEntries(globalEntries);
      return;
    }
    const activeId = getActiveWorkspaceId();
    const workspacesList = listWorkspaces();
    const activeWs = workspacesList.find((w) => w.id === activeId);
    const label = activeWs ? formatWorkspaceLabel(activeWs, workspacesList) : "Main";
    const rows = await listThoughts();
    setGodMode(false);
    setWorkspaceFilter("__all__");
    setEntries(
      rows.map((thought) => ({
        thought,
        workspaceId: activeId,
        workspaceLabel: label,
        isMain: activeId === DEFAULT_WORKSPACE_ID,
      }))
    );
  }, [refreshWorkspaces]);

  const submitRef = useRef<() => Promise<void>>(async () => {});

  const openDraftLinkPicker = useCallback(() => {
    const el = draftInputRef.current;
    const curVal = el?.value ?? "";
    const start = el?.selectionStart ?? curVal.length;
    const end = el?.selectionEnd ?? start;
    setInlineLinkSel({
      start,
      end,
      selectedText: curVal.slice(start, end),
    });
    setInlineLinkPickerOpen(true);
  }, []);

  useEffect(() => {
    setOverlayOpen("thoughtTrain", open);
    if (open) {
      void reload();
      const armTimer = window.setTimeout(() => {
        if (!editingState && draftInputRef.current) {
          publishComposeTarget(draftInputRef.current, "Thought", {
            onAddLink: openDraftLinkPicker,
            onSave: () => {
              if (draftInputRef.current?.value.trim()) {
                void submitRef.current();
              }
            },
          });
        }
      }, 0);
      return () => {
        window.clearTimeout(armTimer);
        setOverlayOpen("thoughtTrain", false);
      };
    }
    clearComposeTarget(draftInputRef.current);
    setEditingState(null);
    setExpandedCreate(false);
    setInlineLinkPickerOpen(false);
    return () => setOverlayOpen("thoughtTrain", false);
  }, [open, reload, openDraftLinkPicker]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (isScreenLinkExtractActive()) return;
      if (e.key === "Escape") {
        if (editingState || expandedCreate || inlineLinkPickerOpen) return;
        if (movingEntry) {
          setMovingEntry(null);
          return;
        }
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, editingState, expandedCreate, inlineLinkPickerOpen, movingEntry]);

  useEffect(() => {
    if (!editingState?.thought.id) return;
    return registerOpenEditor({
      scope: "workspace",
      workspaceId: editingState.workspaceId,
      store: "trainOfThought",
      id: editingState.thought.id,
    });
  }, [editingState?.thought.id, editingState?.workspaceId]);

  useEffect(() => {
    const h = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["trainOfThought"] })) {
        void reload();
      }
    };
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except === "thought" || except === "this_screen") return;
      if (open) onClose();
    };
    window.addEventListener("panga-data-updated", h);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-workspaces-updated", h);
    window.addEventListener("panga-workspace-switched", h);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    return () => {
      window.removeEventListener("panga-data-updated", h);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
      window.removeEventListener("panga-workspaces-updated", h);
      window.removeEventListener("panga-workspace-switched", h);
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
    const t = (draftInputRef.current?.value ?? draft).trim();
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
  submitRef.current = submit;

  function openEditorAt(entry: GlobalThoughtEntry, caretOffset: number) {
    setEditingState({
      thought: entry.thought,
      workspaceId: entry.workspaceId,
      initialCaretOffset: caretOffset,
    });
  }

  async function saveEdit(thoughtId: string, nextText: string) {
    const target = entries.find((e) => e.thought.id === thoughtId);
    const trimmed = nextText.trim();
    if (!trimmed) return;
    const ownerWorkspaceId = editingState?.workspaceId ?? target?.workspaceId ?? activeWorkspaceId;
    if (!target || trimmed !== target.thought.text) {
      await updateThoughtInWorkspace(ownerWorkspaceId, thoughtId, { text: trimmed });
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

  const visibleEntries = useMemo(() => {
    if (!godMode || workspaceFilter === "__all__") return entries;
    return entries.filter((e) => e.workspaceId === workspaceFilter);
  }, [entries, godMode, workspaceFilter]);

  const otherWorkspacesForActive = allWorkspaces.filter((w) => w.id !== activeWorkspaceId);
  const moveDestinations = movingEntry
    ? allWorkspaces.filter((w) => w.id !== movingEntry.workspaceId)
    : otherWorkspacesForActive;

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
    if (!movingEntry || moveBusy) return;
    const movingThought = movingEntry.thought;
    const sourceId = movingEntry.workspaceId;
    const hasLink = Boolean(movingThought.taskId || movingThought.noteId);
    const targetLabel = formatWorkspaceLabel(target, allWorkspaces);
    if (hasLink) {
      const linkKind =
        movingThought.taskId && movingThought.noteId
          ? "task and note"
          : movingThought.taskId
            ? "task"
            : "note";
      const sourceWs = allWorkspaces.find((w) => w.id === sourceId);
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
        sourceWorkspaceId: sourceId,
        clearThoughtLinks: hasLink,
      });
      if (!moved) {
        showToast("Could not move thought.", "error");
        return;
      }
      const thoughtId = movingThought.id;
      setMovingEntry(null);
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
    <div
      className="thought-panel-overlay"
      onClick={(e) => {
        if (isScreenLinkExtractActive()) return;
        if (isOrbUiTarget(e.target)) return;
        onClose();
      }}
      role="presentation"
    >
      <aside
        className="thought-panel slide-enter"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Thought train"
      >
        <header className="thought-panel-header">
          <div className="thought-panel-header-main">
            <div className="thought-panel-title-row">
              <h2>Thought train</h2>
              <button type="button" className="modal-close-x clickable" onClick={onClose} aria-label="Close">
                ×
              </button>
            </div>
            <p className="thought-panel-sub">
              {godMode
                ? "Showing thoughts across all workspaces. Tap any word to edit at that spot."
                : "Saved per workspace. Tap any word to edit at that spot."}
            </p>
          </div>
          {godMode && (
            <div className="thought-panel-header-filter">
              <select
                aria-label="Filter thoughts by workspace"
                value={workspaceFilter}
                onChange={(e) => setWorkspaceFilter(e.target.value)}
                style={{ fontSize: 12, minHeight: 30 }}
              >
                <option value="__all__">All workspaces</option>
                {allWorkspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {formatWorkspaceLabel(w, allWorkspaces)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </header>

        <div className="thought-input-row">
          <textarea
            ref={draftInputRef}
            value={draft}
            onFocus={(e) =>
              publishComposeTarget(e.currentTarget, "Thought", {
                onAddLink: openDraftLinkPicker,
                onSave: () => {
                  if (draftInputRef.current?.value.trim()) {
                    void submitRef.current();
                  }
                },
              })
            }
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="What just crossed your mind?"
            rows={3}
            {...spellInput}
          />
          <div className="thought-input-actions">
            <button
              type="button"
              className="btn-primary btn-small"
              onClick={() => void submit()}
              disabled={!draft.trim() || loading}
            >
              Add
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              aria-label="Expand thought editor"
              title="Open full-screen editor"
              onClick={() => setExpandedCreate(true)}
            >
              Expand
            </button>
            {draft.trim() && <ProofreadTrigger value={draft} onApply={setDraft} />}
          </div>
        </div>

        <ul className="thought-list">
          {visibleEntries.length === 0 && (
            <li style={{ color: "var(--color-text-muted)", border: "none" }}>
              No thoughts yet — add one above.
            </li>
          )}
          {visibleEntries.map((entry) => {
            const th = entry.thought;
            const editingThis = editingState?.thought.id === th.id;
            return (
              <li key={`${entry.workspaceId}:${th.id}`} className="thought-list-row">
                <ThoughtReadingView
                  thoughtId={th.id}
                  text={th.text}
                  isEditing={editingThis}
                  onOpenEditor={(offset) => openEditorAt(entry, offset)}
                  onNavigateClose={onClose}
                />
                <div className="thought-row-actions">
                  {godMode && (
                    <span className="thought-ws-label">{entry.workspaceLabel}</span>
                  )}
                  <time dateTime={new Date(th.createdAt).toISOString()}>
                    {new Date(th.createdAt).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                  {th.taskId && <span className="chip-small">In tasks</span>}
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    aria-label="Quick task"
                    title="Create a task from this thought"
                    onClick={() => {
                      const suggestedTitle = suggestTaskTitleFromText(th.text);
                      openResourceQuickTask({
                        title: suggestedTitle,
                        notes:
                          th.text.trim().length > suggestedTitle.length ? th.text.trim() : "",
                        workspaceId: entry.workspaceId,
                        sourceKind: "thought",
                        onCreated: async ({ id, workspaceId: targetWsId }) => {
                          if (targetWsId === entry.workspaceId) {
                            await updateThoughtInWorkspace(entry.workspaceId, th.id, {
                              taskId: id,
                            });
                          }
                        },
                      });
                    }}
                  >
                    Quick task
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    aria-label="Edit thought"
                    onClick={() => openEditorAt(entry, th.text.length)}
                  >
                    Edit
                  </button>
                  {allWorkspaces.length > 1 && (
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      aria-label="Move thought"
                      onClick={() => setMovingEntry(entry)}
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
                      await withHistory("delete thought", async () => {
                        await deleteThoughtInWorkspace(entry.workspaceId, th.id);
                      });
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
          open={expandedCreate || Boolean(editingState)}
          mode={expandedCreate ? "create" : "edit"}
          thought={expandedCreate ? null : editingState?.thought ?? null}
          initialDraftText={expandedCreate ? draft : ""}
          initialCaretOffset={expandedCreate ? draft.length : editingState?.initialCaretOffset ?? 0}
          onSave={saveEdit}
          onCreateDraftChange={(nextText) => setDraft(nextText)}
          onCreateSave={async (nextText) => {
            await addThought(nextText);
            setDraft("");
            await reload();
          }}
          onClose={() => {
            setExpandedCreate(false);
            setEditingState(null);
          }}
        />

        <ResourceLinkPickerModal
          open={inlineLinkPickerOpen}
          initialLabel={inlineLinkSel.selectedText}
          onClose={() => setInlineLinkPickerOpen(false)}
          onInsert={(tokenText) => {
            const { start, end } = inlineLinkSel;
            const before = draft.slice(0, start);
            const after = draft.slice(end);
            const padBefore = before && !/[\s(\n]$/.test(before) ? " " : "";
            const padAfter = after && !/^[\s.,;:!?\n)]/.test(after) ? " " : "";
            const insertion = `${padBefore}${tokenText}${padAfter}`;
            const nextValue = `${before}${insertion}${after}`;
            const nextCaret = before.length + insertion.length;
            setDraft(nextValue);
            setInlineLinkPickerOpen(false);
            window.setTimeout(() => {
              const el = draftInputRef.current;
              if (el) {
                el.focus();
                el.setSelectionRange(nextCaret, nextCaret);
              }
            }, 0);
          }}
        />

        {movingEntry && (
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
                onClick={() => setMovingEntry(null)}
              >
                ×
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {moveDestinations.map((w) => (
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

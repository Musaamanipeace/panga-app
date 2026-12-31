import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { confirmAction, showErrorToast, showToast } from "./ui";
import { withHistory } from "../data/history";
import ReadAloudButton from "./ReadAloudButton";
import CardActionsBar from "./CardActionsBar";
import { listAllThoughts, addThought, type ThoughtEntry } from "../data/thoughts";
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
import { switchWorkspace } from "../data/workspaces";
import { loadReferenceIndex, type ReferenceIndex } from "../data/referenceRoutes";
import ThoughtReadingView from "./ThoughtReadingView";
import ThoughtEditorSheet from "./ThoughtEditorSheet";
import { setOverlayOpen } from "./orb/orbCompose";
import { isOrbUiTarget } from "./orb/orbUi";
import { isScreenLinkExtractActive } from "../data/routeLinkExtractor";
import { registerOpenEditor } from "../sync/openEditorHold";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../sync/remoteEvents";
import { useModalScrollLock } from "../utils/modalScrollLock";

const INITIAL_VISIBLE_THOUGHTS = 25;
const EXPLICIT_MARKUP_RE = /\[\[ref:|\]\(https?:\/\//i;

interface Props {
  open: boolean;
  onClose: () => void;
  variant?: "drawer" | "tab";
  initialThoughtId?: string | null;
}

export default function ThoughtTrain({ open, onClose, variant = "drawer", initialThoughtId = null }: Props) {
  const isTab = variant === "tab";
  const [entries, setEntries] = useState<GlobalThoughtEntry[]>([]);
  const [godMode, setGodMode] = useState(false);
  const [workspaceFilter, setWorkspaceFilter] = useState<string>("__all__");
  const [starredOnly, setStarredOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_THOUGHTS);
  const [refIndex, setRefIndex] = useState<ReferenceIndex | null>(null);
  const [draft, setDraft] = useState("");
  const [expandedCreate, setExpandedCreate] = useState(false);
  const [editingState, setEditingState] = useState<{
    thought: ThoughtEntry;
    workspaceId: string;
    initialCaretOffset: number;
  } | null>(null);
  const [allWorkspaces, setAllWorkspaces] = useState<WorkspaceInfo[]>(() => listActiveWorkspaces());
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => getActiveWorkspaceId());
  const [movingEntry, setMovingEntry] = useState<GlobalThoughtEntry | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);

  useModalScrollLock(open && !isTab);

  const refreshWorkspaces = useCallback(() => {
    setAllWorkspaces(listActiveWorkspaces());
    setActiveWorkspaceId(getActiveWorkspaceId());
  }, []);

  const reload = useCallback(async () => {
    refreshWorkspaces();
    if (isGodWorkspaceMode()) {
      const globalEntries = await collectGlobalThoughts(500);
      setGodMode(true);
      setEntries(globalEntries);
      return;
    }
    const activeId = getActiveWorkspaceId();
    const workspacesList = listWorkspaces();
    const activeWs = workspacesList.find((w) => w.id === activeId);
    const label = activeWs ? formatWorkspaceLabel(activeWs, workspacesList) : "Main";
    const rows = await listAllThoughts();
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

  useEffect(() => {
    if (!isTab) setOverlayOpen("thoughtTrain", open);
    if (open) {
      void reload();
      return () => {
        if (!isTab) setOverlayOpen("thoughtTrain", false);
      };
    }
    setEditingState(null);
    setExpandedCreate(false);
    setMovingEntry(null);
    return () => {
      if (!isTab) setOverlayOpen("thoughtTrain", false);
    };
  }, [open, isTab, reload]);

  useEffect(() => {
    if (!open || isTab) return;
    function onKey(e: KeyboardEvent) {
      if (isScreenLinkExtractActive()) return;
      if (e.key === "Escape") {
        if (document.querySelector(".confirm-backdrop")) return;
        if (editingState || expandedCreate) return;
        if (movingEntry) {
          if (!moveBusy) setMovingEntry(null);
          return;
        }
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isTab, onClose, editingState, expandedCreate, movingEntry, moveBusy]);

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
      if (isTab) return;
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
  }, [reload, open, isTab, onClose]);

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (!open) return;
    if (action === "close") {
      onClose();
      return;
    }
    if (action === "write_thought" || action === "dictate_thought") {
      setEditingState(null);
      setExpandedCreate(true);
      return;
    }
    if (action === "proofread") {
      showToast("Tap Add or Edit to open the thought editor for Grammar & Spelling.", "info");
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

  const workspaceEntries = useMemo(() => {
    if (!godMode || workspaceFilter === "__all__") return entries;
    return entries.filter((e) => e.workspaceId === workspaceFilter);
  }, [entries, godMode, workspaceFilter]);

  const starredCount = useMemo(
    () => workspaceEntries.reduce((acc, e) => acc + (e.thought.starred ? 1 : 0), 0),
    [workspaceEntries]
  );

  const scopedEntries = useMemo(
    () => (starredOnly ? workspaceEntries.filter((e) => Boolean(e.thought.starred)) : workspaceEntries),
    [workspaceEntries, starredOnly]
  );

  const renderedEntries = useMemo(
    () => (isTab ? scopedEntries : scopedEntries.slice(0, visibleCount)),
    [isTab, scopedEntries, visibleCount]
  );

  const hiddenCount = isTab ? 0 : Math.max(0, scopedEntries.length - renderedEntries.length);

  const needsRefIndex = useMemo(
    () => renderedEntries.some((e) => EXPLICIT_MARKUP_RE.test(e.thought.text)),
    [renderedEntries]
  );

  useEffect(() => {
    if (!open || !needsRefIndex) return;
    let cancelled = false;
    void loadReferenceIndex().then((idx) => {
      if (!cancelled) setRefIndex(idx);
    });
    return () => {
      cancelled = true;
    };
  }, [open, needsRefIndex]);

  async function toggleStar(entry: GlobalThoughtEntry) {
    const next = !entry.thought.starred;
    await updateThoughtInWorkspace(entry.workspaceId, entry.thought.id, { starred: next });
    showToast(next ? "Starred thought" : "Removed star", "info");
    await reload();
  }

  const otherWorkspacesForActive = allWorkspaces.filter((w) => w.id !== activeWorkspaceId);
  const moveDestinations = movingEntry
    ? allWorkspaces.filter((w) => w.id !== movingEntry.workspaceId)
    : otherWorkspacesForActive;

  async function handleMoveToWorkspace(target: WorkspaceInfo) {
    if (!movingEntry || moveBusy) return;
    const movingThought = movingEntry.thought;
    const sourceId = movingEntry.workspaceId;
    const hasLink = Boolean(movingThought.taskId || movingThought.noteId);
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
      const moved = await withHistory("move thought to workspace", () =>
        moveItemToWorkspace({
          kind: "thought",
          id: movingThought.id,
          targetWorkspaceId: target.id,
          sourceWorkspaceId: sourceId,
          clearThoughtLinks: hasLink,
        })
      );
      if (!moved) {
        showToast("Could not move thought.", "error");
        return;
      }
      setMovingEntry(null);
      await reload();
    } catch (err: unknown) {
      showErrorToast(err, { action: "move that thought", area: "storage", scope: "ThoughtTrain.move" });
    } finally {
      setMoveBusy(false);
    }
  }

  if (!open) return null;

  const bodyContent = (
    <>
      <header className="thought-panel-header">
        <div className="thought-panel-header-main">
          <div className="thought-tab-title-row">
            <h2>Thoughts train</h2>
            <div className="thought-tab-title-actions">
              <button
                type="button"
                className="btn-primary btn-small clickable"
                data-tutorial-target="thought-add-btn"
                aria-label="Add thought"
                onClick={() => {
                  setEditingState(null);
                  setExpandedCreate(true);
                }}
              >
                Add
              </button>
              {!isTab && (
                <button type="button" className="modal-close-x clickable" onClick={onClose} aria-label="Close">
                  ×
                </button>
              )}
            </div>
          </div>
          <p className="thought-panel-sub">
            {godMode
              ? "Showing thoughts across all workspaces. Tap any word to edit at that spot."
              : "Saved per workspace. Tap any word to edit at that spot."}
          </p>
        </div>
        <div className="thought-filter-row">
          <div className="thought-filter-bar" role="group" aria-label="Filter thoughts">
            <button
              type="button"
              className={`btn-secondary btn-small clickable thought-filter-btn${!starredOnly ? " is-active" : ""}`}
              aria-pressed={!starredOnly}
              onClick={() => {
                setStarredOnly(false);
                setVisibleCount(INITIAL_VISIBLE_THOUGHTS);
              }}
            >
              All
            </button>
            <button
              type="button"
              className={`btn-secondary btn-small clickable thought-filter-btn thought-filter-starred${starredOnly ? " is-active" : ""}`}
              aria-pressed={starredOnly}
              aria-label="Starred thoughts"
              onClick={() => {
                setStarredOnly(true);
                setVisibleCount(INITIAL_VISIBLE_THOUGHTS);
              }}
            >
              {starredOnly ? "★" : "☆"} Starred{starredCount > 0 ? ` (${starredCount})` : ""}
            </button>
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
        </div>
      </header>

      <ul className="thought-list">
        {scopedEntries.length === 0 && (
          <li style={{ color: "var(--color-text-muted)", border: "none" }}>
            {starredOnly
              ? "No starred thoughts yet — tap ☆ on any thought to star it."
              : "No thoughts yet — tap Add to capture one."}
          </li>
        )}
        {renderedEntries.map((entry) => {
          const th = entry.thought;
          const editingThis = editingState?.thought.id === th.id;
          const isHighlighted = Boolean(initialThoughtId && initialThoughtId === th.id);
          return (
            <li
              key={`${entry.workspaceId}:${th.id}`}
              className={`thought-list-row${isHighlighted ? " sk-card-highlighted" : ""}`}
              data-thought-id={th.id}
            >
              <ThoughtReadingView
                thoughtId={th.id}
                text={th.text}
                isEditing={editingThis}
                refIndex={refIndex}
                onOpenEditor={(offset) => openEditorAt(entry, offset)}
                onNavigateClose={isTab ? undefined : onClose}
              />
              <div className="thought-row-actions">
                <div className="thought-row-meta">
                  {godMode && (
                    <button
                      type="button"
                      className="thought-ws-label sk-meta-ws-link clickable"
                      aria-label={`Open ${entry.workspaceLabel} workspace`}
                      onClick={() => void switchWorkspace(entry.workspaceId)}
                    >
                      {entry.workspaceLabel}
                    </button>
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
                    className={`btn-icon btn-small clickable thought-star-btn${th.starred ? " is-starred" : ""}`}
                    aria-pressed={Boolean(th.starred)}
                    aria-label={th.starred ? "Unstar thought" : "Star thought"}
                    title={th.starred ? "Remove star" : "Star thought"}
                    onClick={() => void toggleStar(entry)}
                  >
                    {th.starred ? "★" : "☆"}
                  </button>
                </div>
                  <CardActionsBar
                    text={th.text}
                    workspaceId={entry.workspaceId}
                    sourceKind="thought"
                    itemLabel="thought"
                    onEdit={() => openEditorAt(entry, th.text.length)}
                    onTaskCreated={async ({ id, workspaceId: targetWsId }) => {
                      if (targetWsId === entry.workspaceId) {
                        await updateThoughtInWorkspace(entry.workspaceId, th.id, {
                          taskId: id,
                        });
                      }
                    }}
                    extraActions={
                      <>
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
                      </>
                    }
                  />
                </div>
              </li>
            );
          })}
        </ul>

        {hiddenCount > 0 && (
          <div className="thought-show-more-row">
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => setVisibleCount((c) => c + INITIAL_VISIBLE_THOUGHTS)}
            >
              Show more ({hiddenCount} left)
            </button>
          </div>
        )}

        {(expandedCreate || Boolean(editingState)) && (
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
              setStarredOnly(false);
              await reload();
            }}
            onClose={() => {
              setExpandedCreate(false);
              setEditingState(null);
            }}
          />
        )}

        {!isTab && (
          <div className="panel-foot-row">
            <button type="button" className="btn-secondary btn-small clickable" onClick={onClose}>
              Close
            </button>
          </div>
        )}
    </>
  );

  const moveModal = movingEntry && (
    <div
      className="modal-backdrop move-workspace-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        if (isScreenLinkExtractActive()) return;
        if (isOrbUiTarget(e.target)) return;
        if (!moveBusy) setMovingEntry(null);
      }}
      role="presentation"
    >
      <div
        className="modal-card move-workspace-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Move thought to workspace"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-head-row" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>Move to workspace</h3>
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
        {movingEntry.thought.text.trim() && (
          <p className="move-workspace-sub">
            Choose destination for &ldquo;
            {movingEntry.thought.text.trim().slice(0, 48)}
            {movingEntry.thought.text.trim().length > 48 ? "…" : ""}&rdquo;
          </p>
        )}
        <div className="move-workspace-list">
          {moveDestinations.length === 0 ? (
            <p className="tl-empty">
              Create another workspace first to move thoughts across workspaces.
            </p>
          ) : (
            moveDestinations.map((w) => (
              <button
                key={w.id}
                type="button"
                className="btn-secondary clickable move-workspace-option"
                disabled={moveBusy}
                onClick={() => void handleMoveToWorkspace(w)}
              >
                {formatWorkspaceLabel(w, allWorkspaces)}
              </button>
            ))
          )}
        </div>
        <div className="panel-foot-row">
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            disabled={moveBusy}
            onClick={() => setMovingEntry(null)}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );

  if (isTab) {
    return (
      <section className="pg-card thoughts-tab-surface" aria-label="Thoughts">
        {bodyContent}
        {moveModal}
      </section>
    );
  }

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
        {bodyContent}
      </aside>
      {moveModal}
    </div>
  );
}

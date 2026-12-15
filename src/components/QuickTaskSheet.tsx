// src/components/QuickTaskSheet.tsx
// Lazy-loaded Quick task bottom sheet built on BottomPanel.
// Supports both "Ask me" (explicit workspace/list pickers + Apply to all + Confirm)
// and "Suggest & confirm" (destination chips + Approve / Review / Discard + Approve all confident).
// No second Mic button (dictation goes through the Orb only). Quiet saves with inline Undo result.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BottomPanel } from "./skeleton/AddFabAndPanel";
import QuickTaskDestinationChip from "./QuickTaskDestinationChip";
import {
  buildDraftsFromInput,
  commitQuickTasks,
  getQuickTaskDrafts,
  getQuickTaskPrefs,
  loadWorkspaceDestinations,
  saveQuickTaskDrafts,
  setQuickTaskPrefs,
  type QuickTaskCommitResult,
  type QuickTaskDraft,
  type QuickTaskMode,
  type WorkspaceDestinationInfo,
} from "../data/quickTasks";
import { applyDestinationSuggestions } from "../data/quickTaskDestination";
import { undo } from "../data/history";
import { DEFAULT_WORKSPACE_ID } from "../data/workspaceState";
import { newId } from "../data/utils";
import type { TaskPriority } from "../data/db";

const NEW_LIST_OPTION = "__new_list__";

function formatDateInputValue(ts: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function parseDateInputValue(val: string): number | null {
  if (!val.trim()) return null;
  const parsed = new Date(`${val.trim()}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

export interface QuickTaskSheetProps {
  open: boolean;
  onClose: () => void;
}

export default function QuickTaskSheet({ open, onClose }: QuickTaskSheetProps) {
  const [mode, setMode] = useState<QuickTaskMode>(() => getQuickTaskPrefs().mode);
  const [aiRankingEnabled, setAiRankingEnabled] = useState<boolean>(
    () => getQuickTaskPrefs().aiRankingEnabled
  );
  const [inputText, setInputText] = useState("");
  const [drafts, setDrafts] = useState<QuickTaskDraft[]>(() => getQuickTaskDrafts());
  const [destinations, setDestinations] = useState<WorkspaceDestinationInfo[]>([]);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [newSubtaskText, setNewSubtaskText] = useState("");
  const [applyAllWsId, setApplyAllWsId] = useState<string>(
    () => getQuickTaskPrefs().lastWorkspaceId || DEFAULT_WORKSPACE_ID
  );
  const [applyAllListId, setApplyAllListId] = useState<string>(
    () => getQuickTaskPrefs().lastListId ?? ""
  );
  const [applyAllNewListTitle, setApplyAllNewListTitle] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [lastCommit, setLastCommit] = useState<QuickTaskCommitResult | null>(null);
  const [undoneNotice, setUndoneNotice] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);

  const persistDrafts = useCallback((next: QuickTaskDraft[]) => {
    setDrafts(next);
    saveQuickTaskDrafts(next);
  }, []);

  // Refresh workspaces, lists, prefs, and persisted drafts whenever the sheet opens.
  useEffect(() => {
    if (!open) {
      aiAbortRef.current?.abort();
      aiAbortRef.current = null;
      return;
    }
    const prefs = getQuickTaskPrefs();
    setMode(prefs.mode);
    setAiRankingEnabled(prefs.aiRankingEnabled);
    setDrafts(getQuickTaskDrafts());
    setErrorText(null);

    let cancelled = false;
    void loadWorkspaceDestinations().then((dests) => {
      if (cancelled) return;
      setDestinations(dests);
      const validWs = dests.some((d) => d.workspace.id === prefs.lastWorkspaceId)
        ? prefs.lastWorkspaceId
        : DEFAULT_WORKSPACE_ID;
      const wsInfo = dests.find((d) => d.workspace.id === validWs);
      const validList =
        prefs.lastListId && wsInfo?.lists.some((l) => l.id === prefs.lastListId)
          ? prefs.lastListId
          : "";
      setApplyAllWsId(validWs);
      setApplyAllListId(validList);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const getDefaultDest = useCallback(
    (dests: WorkspaceDestinationInfo[]): { workspaceId: string; listId: string | null } => {
      const prefs = getQuickTaskPrefs();
      const ws = dests.find((d) => d.workspace.id === prefs.lastWorkspaceId);
      if (!ws) return { workspaceId: DEFAULT_WORKSPACE_ID, listId: null };
      const list =
        prefs.lastListId && ws.lists.some((l) => l.id === prefs.lastListId)
          ? prefs.lastListId
          : null;
      return { workspaceId: ws.workspace.id, listId: list };
    },
    []
  );

  const runSuggestionsForDrafts = useCallback(
    async (
      targetDrafts: QuickTaskDraft[],
      allDrafts: QuickTaskDraft[],
      dests: WorkspaceDestinationInfo[],
      useAi: boolean
    ) => {
      aiAbortRef.current?.abort();
      const controller = new AbortController();
      aiAbortRef.current = controller;
      setSuggesting(true);
      try {
        const updatedSubset = await applyDestinationSuggestions(targetDrafts, dests, {
          aiEnabled: useAi,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const byId = new Map(updatedSubset.map((d) => [d.id, d]));
        const merged = allDrafts.map((d) => byId.get(d.id) ?? d);
        persistDrafts(merged);
      } finally {
        if (aiAbortRef.current === controller) {
          aiAbortRef.current = null;
          setSuggesting(false);
        }
      }
    },
    [persistDrafts]
  );

  const handleModeChange = async (nextMode: QuickTaskMode) => {
    setMode(nextMode);
    setQuickTaskPrefs({ mode: nextMode });
    if (nextMode === "suggest" && drafts.length > 0) {
      const dests = destinations.length > 0 ? destinations : await loadWorkspaceDestinations();
      if (destinations.length === 0) setDestinations(dests);
      await runSuggestionsForDrafts(drafts, drafts, dests, aiRankingEnabled);
    }
  };

  const handleAddToTray = async () => {
    if (!inputText.trim()) return;
    setErrorText(null);
    setLastCommit(null);
    setUndoneNotice(false);

    const dests = destinations.length > 0 ? destinations : await loadWorkspaceDestinations();
    if (destinations.length === 0) setDestinations(dests);

    const defaults = getDefaultDest(dests);
    const created = buildDraftsFromInput(inputText, defaults);
    if (created.length === 0) return;

    setInputText("");
    const combined = [...drafts, ...created];
    persistDrafts(combined);

    if (mode === "suggest") {
      await runSuggestionsForDrafts(created, combined, dests, aiRankingEnabled);
    }
  };

  const updateDraft = useCallback(
    (id: string, patch: Partial<QuickTaskDraft>) => {
      const next = drafts.map((d) => (d.id === id ? { ...d, ...patch } : d));
      persistDrafts(next);
    },
    [drafts, persistDrafts]
  );

  const discardDraft = useCallback(
    (id: string) => {
      if (reviewingId === id) setReviewingId(null);
      persistDrafts(drafts.filter((d) => d.id !== id));
    },
    [drafts, persistDrafts, reviewingId]
  );

  const handleApplyToAll = () => {
    if (drafts.length === 0) return;
    const isNewList = applyAllListId === NEW_LIST_OPTION;
    const trimmedNewList = applyAllNewListTitle.trim() || null;
    const next = drafts.map((d) => ({
      ...d,
      workspaceId: applyAllWsId || DEFAULT_WORKSPACE_ID,
      listId: isNewList ? null : applyAllListId || null,
      newListTitle: isNewList ? trimmedNewList : null,
      confidence: "sure" as const,
      reason: "chosen by you",
    }));
    persistDrafts(next);
  };

  const runCommit = async (subset: QuickTaskDraft[]) => {
    if (subset.length === 0 || committing) return;
    setCommitting(true);
    setErrorText(null);
    setUndoneNotice(false);
    try {
      const res = await commitQuickTasks(subset);
      const remaining = getQuickTaskDrafts();
      setDrafts(remaining);
      if (reviewingId && !remaining.some((d) => d.id === reviewingId)) {
        setReviewingId(null);
      }
      setLastCommit(res);
      // Reload destinations in case a new task list was created during commit
      const updatedDests = await loadWorkspaceDestinations();
      setDestinations(updatedDests);
    } catch (err: unknown) {
      setErrorText(err instanceof Error ? err.message : "Could not save tasks.");
    } finally {
      setCommitting(false);
    }
  };

  const handleUndoLastCommit = async () => {
    const res = await undo();
    if (res.ok) {
      setUndoneNotice(true);
      const updatedDests = await loadWorkspaceDestinations();
      setDestinations(updatedDests);
    }
  };

  const confidentDrafts = useMemo(
    () => drafts.filter((d) => d.confidence === "sure" || d.confidence === "likely"),
    [drafts]
  );

  const applyAllDest = destinations.find((d) => d.workspace.id === applyAllWsId);

  return (
    <BottomPanel open={open} title="Quick task" ariaLabel="Quick task" onClose={onClose}>
      <div className="qt-sheet" data-testid="quick-task-sheet">
        {/* Mode segmented toggle */}
        <div className="qt-mode-row" role="tablist" aria-label="Quick task mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "ask"}
            className={`qt-mode-btn clickable${mode === "ask" ? " qt-mode-btn-active" : ""}`}
            onClick={() => void handleModeChange("ask")}
          >
            Ask me
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "suggest"}
            className={`qt-mode-btn clickable${mode === "suggest" ? " qt-mode-btn-active" : ""}`}
            onClick={() => void handleModeChange("suggest")}
          >
            Suggest &amp; confirm
          </button>
        </div>

        {/* Multi-line input box (dictation via Orb Mic only) */}
        <div className="qt-input-block">
          <textarea
            className="qt-textarea"
            rows={3}
            aria-label="Quick tasks input"
            placeholder={"Call plumber #Home !high\nDraft sprint notes\n  - add agenda"}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleAddToTray();
              }
            }}
          />
          <div className="qt-input-actions">
            <span className="qt-input-hint">
              One line per task · indent or <code>-</code> for subtasks · <code>#Workspace/List</code> · <code>!high</code>
            </span>
            <button
              type="button"
              className="btn-primary btn-small clickable qt-add-btn"
              data-orb-avoid="true"
              disabled={!inputText.trim() || committing}
              onClick={() => void handleAddToTray()}
            >
              {mode === "suggest" ? "Add to tray" : "Add"}
            </button>
          </div>
        </div>

        {/* Inline commit result (quiet save — no toast) */}
        {lastCommit && lastCommit.totalTasks > 0 && (
          <div className="qt-result-bar" role="status" aria-live="polite" data-testid="qt-commit-result">
            <span>
              {undoneNotice ? "Undone." : lastCommit.summaryText}
            </span>
            {!undoneNotice && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => void handleUndoLastCommit()}
              >
                Undo
              </button>
            )}
          </div>
        )}

        {errorText && (
          <div className="qt-error" role="alert">
            {errorText}
          </div>
        )}

        {suggesting && (
          <div className="qt-status-note" aria-live="polite">
            Checking suggestions…
          </div>
        )}

        {/* Ask me: Apply to all control for multi-task batches */}
        {mode === "ask" && drafts.length >= 2 && (
          <div className="qt-apply-all" data-testid="qt-apply-all">
            <span className="qt-apply-all-label">Apply to all ({drafts.length})</span>
            <div className="qt-dest-selects">
              <select
                aria-label="Workspace for all tasks"
                value={applyAllWsId}
                onChange={(e) => {
                  setApplyAllWsId(e.target.value);
                  setApplyAllListId("");
                  setApplyAllNewListTitle("");
                }}
              >
                {destinations.map((d) => (
                  <option key={d.workspace.id} value={d.workspace.id}>
                    {d.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="List for all tasks"
                value={applyAllListId}
                onChange={(e) => {
                  setApplyAllListId(e.target.value);
                  if (e.target.value !== NEW_LIST_OPTION) setApplyAllNewListTitle("");
                }}
              >
                <option value="">No list</option>
                {(applyAllDest?.lists ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.title}
                  </option>
                ))}
                <option value={NEW_LIST_OPTION}>New list…</option>
              </select>
            </div>
            {applyAllListId === NEW_LIST_OPTION && (
              <input
                type="text"
                className="qt-new-list-input"
                aria-label="New list name for all tasks"
                placeholder="New list name"
                value={applyAllNewListTitle}
                onChange={(e) => setApplyAllNewListTitle(e.target.value)}
              />
            )}
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={handleApplyToAll}
            >
              Apply to all
            </button>
          </div>
        )}

        {/* Drafts tray */}
        {drafts.length > 0 && (
          <div className="qt-tray" data-testid="qt-draft-tray">
            {drafts.map((draft) => {
              const destInfo = destinations.find((d) => d.workspace.id === draft.workspaceId);
              const lists = destInfo?.lists ?? [];
              const isNewListSelected = draft.newListTitle !== null;
              const listSelectValue = isNewListSelected ? NEW_LIST_OPTION : draft.listId ?? "";
              const isReviewing = reviewingId === draft.id;

              return (
                <article key={draft.id} className="qt-draft-card" data-testid="qt-draft-card">
                  {!isReviewing ? (
                    <>
                      <div className="qt-draft-head">
                        <span className="qt-draft-title">{draft.title}</span>
                        {draft.priority && (
                          <span className={`qt-priority-tag qt-prio-${draft.priority}`}>
                            {draft.priority}
                          </span>
                        )}
                      </div>

                      {draft.subtasks.length > 0 && (
                        <ul className="qt-subtask-preview">
                          {draft.subtasks.map((s) => (
                            <li key={s.id}>{s.title}</li>
                          ))}
                        </ul>
                      )}

                      {mode === "ask" ? (
                        <div className="qt-ask-controls">
                          <div className="qt-dest-selects">
                            <select
                              aria-label={`Workspace for ${draft.title}`}
                              value={draft.workspaceId}
                              onChange={(e) =>
                                updateDraft(draft.id, {
                                  workspaceId: e.target.value,
                                  listId: null,
                                  newListTitle: null,
                                  confidence: "sure",
                                  reason: "chosen by you",
                                })
                              }
                            >
                              {destinations.map((d) => (
                                <option key={d.workspace.id} value={d.workspace.id}>
                                  {d.label}
                                </option>
                              ))}
                            </select>
                            <select
                              aria-label={`List for ${draft.title}`}
                              value={listSelectValue}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === NEW_LIST_OPTION) {
                                  updateDraft(draft.id, {
                                    listId: null,
                                    newListTitle: "",
                                    confidence: "sure",
                                    reason: "chosen by you",
                                  });
                                } else {
                                  updateDraft(draft.id, {
                                    listId: val || null,
                                    newListTitle: null,
                                    confidence: "sure",
                                    reason: "chosen by you",
                                  });
                                }
                              }}
                            >
                              <option value="">No list</option>
                              {lists.map((l) => (
                                <option key={l.id} value={l.id}>
                                  {l.title}
                                </option>
                              ))}
                              <option value={NEW_LIST_OPTION}>New list…</option>
                            </select>
                          </div>
                          {isNewListSelected && (
                            <input
                              type="text"
                              className="qt-new-list-input"
                              aria-label={`New list name for ${draft.title}`}
                              placeholder="New list name"
                              value={draft.newListTitle ?? ""}
                              onChange={(e) =>
                                updateDraft(draft.id, { newListTitle: e.target.value })
                              }
                            />
                          )}
                          <div className="qt-card-actions">
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              onClick={() => {
                                setReviewingId(draft.id);
                                setNewSubtaskText("");
                              }}
                            >
                              Review
                            </button>
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              onClick={() => discardDraft(draft.id)}
                            >
                              Discard
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="qt-suggest-controls">
                          <QuickTaskDestinationChip
                            workspaceId={draft.workspaceId}
                            listId={draft.listId}
                            newListTitle={draft.newListTitle}
                            confidence={draft.confidence}
                            reason={draft.reason}
                            destinations={destinations}
                          />
                          <div className="qt-card-actions">
                            <button
                              type="button"
                              className="btn-primary btn-small clickable"
                              disabled={committing}
                              onClick={() => void runCommit([draft])}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              onClick={() => {
                                setReviewingId(draft.id);
                                setNewSubtaskText("");
                              }}
                            >
                              Review
                            </button>
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              onClick={() => discardDraft(draft.id)}
                            >
                              Discard
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    /* Inline Review editor (title, notes, due date, priority, subtasks, destination) */
                    <div className="qt-review-editor" data-testid="qt-review-editor">
                      <label className="qt-field">
                        <span>Title</span>
                        <input
                          type="text"
                          value={draft.title}
                          onChange={(e) => updateDraft(draft.id, { title: e.target.value })}
                        />
                      </label>
                      <label className="qt-field">
                        <span>Notes</span>
                        <textarea
                          rows={2}
                          value={draft.notes}
                          placeholder="Optional details"
                          onChange={(e) => updateDraft(draft.id, { notes: e.target.value })}
                        />
                      </label>
                      <div className="qt-review-row-2">
                        <label className="qt-field">
                          <span>Due date</span>
                          <input
                            type="date"
                            value={formatDateInputValue(draft.dueDate)}
                            onChange={(e) =>
                              updateDraft(draft.id, {
                                dueDate: parseDateInputValue(e.target.value),
                              })
                            }
                          />
                        </label>
                        <label className="qt-field">
                          <span>Priority</span>
                          <select
                            value={draft.priority ?? ""}
                            onChange={(e) =>
                              updateDraft(draft.id, {
                                priority: (e.target.value || null) as TaskPriority | null,
                              })
                            }
                          >
                            <option value="">None</option>
                            <option value="high">High</option>
                            <option value="medium">Medium</option>
                            <option value="low">Low</option>
                          </select>
                        </label>
                      </div>
                      <div className="qt-dest-selects">
                        <label className="qt-field">
                          <span>Workspace</span>
                          <select
                            value={draft.workspaceId}
                            onChange={(e) =>
                              updateDraft(draft.id, {
                                workspaceId: e.target.value,
                                listId: null,
                                newListTitle: null,
                              })
                            }
                          >
                            {destinations.map((d) => (
                              <option key={d.workspace.id} value={d.workspace.id}>
                                {d.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="qt-field">
                          <span>List</span>
                          <select
                            value={listSelectValue}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === NEW_LIST_OPTION) {
                                updateDraft(draft.id, { listId: null, newListTitle: "" });
                              } else {
                                updateDraft(draft.id, { listId: val || null, newListTitle: null });
                              }
                            }}
                          >
                            <option value="">No list</option>
                            {lists.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.title}
                              </option>
                            ))}
                            <option value={NEW_LIST_OPTION}>New list…</option>
                          </select>
                        </label>
                      </div>
                      {isNewListSelected && (
                        <input
                          type="text"
                          className="qt-new-list-input"
                          aria-label="New list name"
                          placeholder="New list name"
                          value={draft.newListTitle ?? ""}
                          onChange={(e) => updateDraft(draft.id, { newListTitle: e.target.value })}
                        />
                      )}

                      <div className="qt-subtasks-edit">
                        <span className="qt-field-label">Subtasks</span>
                        {draft.subtasks.map((sub) => (
                          <div key={sub.id} className="qt-subtask-edit-row">
                            <span>{sub.title}</span>
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              aria-label={`Remove subtask ${sub.title}`}
                              onClick={() =>
                                updateDraft(draft.id, {
                                  subtasks: draft.subtasks.filter((s) => s.id !== sub.id),
                                })
                              }
                            >
                              ×
                            </button>
                          </div>
                        ))}
                        <div className="qt-subtask-add-row">
                          <input
                            type="text"
                            placeholder="Add subtask"
                            value={newSubtaskText}
                            onChange={(e) => setNewSubtaskText(e.target.value)}
                          />
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable"
                            disabled={!newSubtaskText.trim()}
                            onClick={() => {
                              const t = newSubtaskText.trim();
                              if (!t) return;
                              updateDraft(draft.id, {
                                subtasks: [
                                  ...draft.subtasks,
                                  { id: newId(), title: t, priority: null },
                                ],
                              });
                              setNewSubtaskText("");
                            }}
                          >
                            Add
                          </button>
                        </div>
                      </div>

                      <div className="qt-card-actions">
                        <button
                          type="button"
                          className="btn-primary btn-small clickable"
                          disabled={committing || !draft.title.trim()}
                          onClick={() =>
                            void runCommit([
                              { ...draft, confidence: "sure", reason: "reviewed by you" },
                            ])
                          }
                        >
                          Save task
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          onClick={() => {
                            updateDraft(draft.id, {
                              confidence: "sure",
                              reason: "reviewed by you",
                            });
                            setReviewingId(null);
                          }}
                        >
                          Done
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          onClick={() => discardDraft(draft.id)}
                        >
                          Discard
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {/* Thumb-friendly bottom footer */}
        <div className="qt-footer" data-orb-avoid="true">
          {mode === "ask" ? (
            <button
              type="button"
              className="btn-primary clickable qt-footer-primary"
              disabled={drafts.length === 0 || committing}
              onClick={() => void runCommit(drafts)}
            >
              {committing ? "Saving…" : drafts.length > 0 ? `Confirm (${drafts.length})` : "Confirm"}
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary clickable qt-footer-primary"
              disabled={confidentDrafts.length === 0 || committing}
              onClick={() => void runCommit(confidentDrafts)}
            >
              {committing
                ? "Saving…"
                : `Approve all confident (${confidentDrafts.length})`}
            </button>
          )}
          <button
            type="button"
            className="btn-secondary clickable qt-footer-close"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </BottomPanel>
  );
}

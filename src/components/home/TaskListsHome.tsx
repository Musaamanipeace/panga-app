import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addSubtaskInWorkspace,
  collectGlobalWorkspaceSnapshot,
  createTaskInWorkspace,
  deleteTaskInWorkspace,
  deleteTaskListInWorkspace,
  getTaskTreeInWorkspace,
  isGodWorkspaceMode,
  renameTaskListInWorkspace,
  toggleTaskCompletionInWorkspace,
  updateTaskInWorkspace,
} from "../../data/globalWorkspace";
import {
  listAllTasks,
  toggleTaskCompleted,
  type Task,
  type TaskNode,
} from "../../data/tasks";
import {
  createTaskList,
  listTaskLists,
  type TaskList,
} from "../../data/taskLists";
import { switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, getActiveWorkspaceId } from "../../data/workspaceState";
import MoveToWorkspaceButton from "../MoveToWorkspaceButton";
import { ProofreadTrigger } from "../Proofread";
import { CopyButton, confirmDelete, copyToClipboard, showToast, useAsync } from "../ui";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";

interface WorkspaceTaskGroup {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  lists: TaskList[];
  tasks: Task[];
}

interface SelectedListRef {
  workspaceId: string;
  listId: string;
}

function formatTaskTreeLines(nodes: TaskNode[], depth = 0): string[] {
  const lines: string[] = [];
  const indent = "  ".repeat(depth);
  for (const node of nodes) {
    const box = node.task.completed ? "[x]" : "[ ]";
    lines.push(`${indent}- ${box} ${node.task.title}`);
    if (node.children.length > 0) {
      lines.push(...formatTaskTreeLines(node.children, depth + 1));
    }
  }
  return lines;
}

function formatTaskListForCopy(title: string, listTasks: Task[]): string {
  const byId = new Map<string, TaskNode>();
  const roots: TaskNode[] = [];
  for (const t of listTasks) byId.set(t.id, { task: t, children: [] });
  for (const t of listTasks) {
    const n = byId.get(t.id)!;
    if (t.parentId && byId.has(t.parentId)) byId.get(t.parentId)!.children.push(n);
    else roots.push(n);
  }
  const sortNodes = (nodes: TaskNode[]) => {
    nodes.sort((a, b) => a.task.order - b.task.order || a.task.createdAt - b.task.createdAt);
    for (const child of nodes) sortNodes(child.children);
  };
  sortNodes(roots);
  const lines = formatTaskTreeLines(roots);
  return lines.length > 0 ? `# ${title}\n${lines.join("\n")}` : title;
}

function formatTaskNodeForCopy(node: TaskNode): string {
  if (node.children.length === 0) return node.task.title;
  return [node.task.title, ...formatTaskTreeLines(node.children, 1)].join("\n");
}

/** Flat task lists with Main (Global) cross-workspace God view when other active workspaces exist. */
export default function TaskListsHome({
  initialListId,
  initialTaskId,
  initialView,
}: {
  /** Legacy search deep links may still pass a folder id; folders no longer exist here. */
  initialFolderId?: string | null;
  initialListId?: string | null;
  initialTaskId?: string | null;
  initialView?: string | null;
}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);

  const loader = useCallback(async () => {
    if (isGodWorkspaceMode()) {
      const snap = await collectGlobalWorkspaceSnapshot();
      const groups: WorkspaceTaskGroup[] = snap.groups.map((g) => ({
        workspaceId: g.workspace.id,
        workspaceName: g.label,
        isMain: g.isMain,
        lists: g.tables.taskLists,
        tasks: g.tables.tasks,
      }));
      return { godMode: true, groups };
    }
    const [lists, tasks] = await Promise.all([listTaskLists(), listAllTasks()]);
    return {
      godMode: false,
      groups: [
        {
          workspaceId: getActiveWorkspaceId(),
          workspaceName: "Main",
          isMain: true,
          lists,
          tasks,
        },
      ],
    };
  }, []);

  const { data, error, loading, reload } = useAsync(loader, [loader]);

  useEffect(() => {
    const onUpdate = () => void reload();
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-workspaces-updated", onUpdate);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("panga-workspaces-updated", onUpdate);
    };
  }, [reload]);

  const [sel, setSel] = useState<SelectedListRef | null>(null);
  const [viewAllTasks, setViewAllTasks] = useState<boolean>(() => initialView === "all");
  const [showCompletedInAll, setShowCompletedInAll] = useState(false);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newListTitle, setNewListTitle] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [editingAllTaskId, setEditingAllTaskId] = useState<string | null>(null);
  const [editingAllDraft, setEditingAllDraft] = useState("");

  const godMode = data?.godMode ?? false;
  const groups: WorkspaceTaskGroup[] = useMemo(() => data?.groups ?? [], [data]);
  const mainGroup = groups.find((g) => g.isMain) ?? groups[0] ?? null;

  useEffect(() => {
    if (initialView === "all") {
      setViewAllTasks(true);
      setSel(null);
      setHighlightedTaskId(null);
    }
  }, [initialView]);

  // Search results or reference links select a list / highlight a specific task directly.
  useEffect(() => {
    if (!data) return;
    if (initialTaskId) {
      for (const g of data.groups) {
        const targetTask = g.tasks.find((t) => t.id === initialTaskId);
        if (targetTask) {
          setViewAllTasks(false);
          if (targetTask.listId && g.lists.some((l) => l.id === targetTask.listId)) {
            setSel({ workspaceId: g.workspaceId, listId: targetTask.listId });
          } else if (initialListId && g.lists.some((l) => l.id === initialListId)) {
            setSel({ workspaceId: g.workspaceId, listId: initialListId });
          } else if (g.lists[0]) {
            setSel({ workspaceId: g.workspaceId, listId: g.lists[0].id });
          }
          setHighlightedTaskId(targetTask.id);
          return;
        }
      }
    }
    if (initialListId) {
      for (const g of data.groups) {
        if (g.lists.some((l) => l.id === initialListId)) {
          setViewAllTasks(false);
          setSel({ workspaceId: g.workspaceId, listId: initialListId });
          setHighlightedTaskId(null);
          return;
        }
      }
    }
  }, [data, initialListId, initialTaskId]);

  const countsByKey = useMemo(() => {
    const map: Record<string, { active: number; completed: number }> = {};
    for (const g of groups) {
      for (const t of g.tasks) {
        const key = `${g.workspaceId}:${t.listId ?? ""}`;
        if (!map[key]) map[key] = { active: 0, completed: 0 };
        map[key][t.completed ? "completed" : "active"]++;
      }
    }
    return map;
  }, [groups]);

  const totalOpenTasks = useMemo(
    () => groups.reduce((sum, g) => sum + g.tasks.filter((t) => !t.completed).length, 0),
    [groups]
  );

  const selectedGroup = sel ? groups.find((g) => g.workspaceId === sel.workspaceId) ?? null : null;
  const selectedList = sel && selectedGroup
    ? selectedGroup.lists.find((l) => l.id === sel.listId) ?? null
    : null;

  async function handleAddList(e: React.FormEvent) {
    e.preventDefault();
    const title = newListTitle.trim();
    if (!title) return;
    const created = await createTaskList({ title });
    setNewListTitle("");
    setAdding(false);
    await reload();
    if (created?.id) {
      setViewAllTasks(false);
      setSel({ workspaceId: getActiveWorkspaceId(), listId: created.id });
    }
  }

  async function commitRename(workspaceId: string, listId: string) {
    const next = renameDraft.trim();
    setRenaming(null);
    if (!next) return;
    await renameTaskListInWorkspace(workspaceId, listId, next);
    await reload();
  }

  async function handleDeleteList(workspaceId: string, list: TaskList) {
    if (!(await confirmDelete({ kind: "task list", name: list.title }))) return;
    await deleteTaskListInWorkspace(workspaceId, list.id);
    if (sel?.workspaceId === workspaceId && sel.listId === list.id) setSel(null);
    await reload();
  }

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_task") {
      if (selectedList) {
        const input = document.querySelector<HTMLInputElement>('input[aria-label="Add a task"]');
        if (input) {
          focusComposerSync(input, { caretToEnd: true, label: "Task" });
          return;
        }
      }
      setAdding(true);
      window.setTimeout(() => {
        const input = document.querySelector<HTMLInputElement>('input[aria-label="New task list name"]');
        focusComposerSync(input, { label: "Task list" });
      }, 20);
      return;
    }
    if (action === "new_list") {
      setAdding(true);
      window.setTimeout(() => {
        const input = document.querySelector<HTMLInputElement>('input[aria-label="New task list name"]');
        focusComposerSync(input, { label: "Task list" });
      }, 20);
      return;
    }
    if (action === "copy_list") {
      if (!selectedList || !selectedGroup) {
        showToast("Select a task list first to copy it.", "info");
        return;
      }
      const md = formatTaskListForCopy(
        selectedList.title,
        selectedGroup.tasks.filter((t) => t.listId === selectedList.id)
      );
      void copyToClipboard(md);
      return;
    }
    if (action === "back_to_lists") {
      if (selectedList || viewAllTasks) {
        setSel(null);
        setViewAllTasks(false);
      } else {
        showToast("Already viewing all task lists.", "info");
      }
      return;
    }
    if (action === "tick_next") {
      if (selectedList && selectedGroup) {
        const candidates = selectedGroup.tasks
          .filter((t) => t.listId === selectedList.id && !t.completed)
          .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
        const next = candidates[0];
        if (!next) {
          showToast("No active tasks to tick off.", "info");
          return;
        }
        void toggleTaskCompletionInWorkspace(selectedGroup.workspaceId, next.id).then(async () => {
          await reload();
          showToast(`Ticked off: ${next.title}`, "success");
        });
        return;
      }
      const fallbackTasks = (mainGroup?.tasks ?? []).filter((t) => !t.completed);
      fallbackTasks.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
      const next = fallbackTasks[0];
      if (!next) {
        showToast("No active tasks to tick off.", "info");
        return;
      }
      void toggleTaskCompleted(next.id).then(async () => {
        await reload();
        window.dispatchEvent(new CustomEvent("panga-data-updated"));
        showToast(`Ticked off: ${next.title}`, "success");
      });
    }
  };

  useEffect(() => {
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "tasks" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-context-action", onContextAction);
    return () => window.removeEventListener("panga-context-action", onContextAction);
  }, []);

  if (error) return <div className="error-banner" role="alert">{String(error)}</div>;
  if (loading && !data) return <div className="empty-state">Loading task lists…</div>;

  const totalLists = groups.reduce((s, g) => s + g.lists.length, 0);

  return (
    <div className="tl-home" data-view={selectedList || (godMode && viewAllTasks) ? "tasks" : "lists"}>
      <section className="tl-lists-pane" aria-label="Task lists">
        <header className="tl-pane-head">
          <h2>Task lists</h2>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => setAdding((a) => !a)}
            aria-expanded={adding}
          >
            {adding ? "Cancel" : "New"}
          </button>
        </header>

        {adding && (
          <form className="tl-add-form" onSubmit={handleAddList}>
            <input
              autoFocus
              value={newListTitle}
              onChange={(e) => setNewListTitle(e.target.value)}
              placeholder="New task list name"
              aria-label="New task list name"
              {...spellInput}
            />
            <button type="submit" className="btn-primary btn-small clickable" disabled={!newListTitle.trim()}>
              Add
            </button>
          </form>
        )}

        {godMode && (
          <ul className="tl-list" style={{ marginBottom: 10 }}>
            <li>
              <button
                type="button"
                className={`tl-row clickable${viewAllTasks && !sel ? " tl-row-active" : ""}`}
                aria-current={viewAllTasks && !sel ? "true" : undefined}
                onClick={() => {
                  setViewAllTasks(true);
                  setSel(null);
                  setHighlightedTaskId(null);
                }}
              >
                <span className="tl-box" aria-hidden="true" />
                <span className="tl-row-title">All tasks across workspaces</span>
                <span className="tl-row-meta">{totalOpenTasks} active</span>
              </button>
            </li>
          </ul>
        )}

        {totalLists === 0 ? (
          <p className="tl-empty">No task lists yet. Use New to create one.</p>
        ) : godMode ? (
          <div className="god-ws-sections">
            {groups.map((g) => (
              <section key={g.workspaceId} className="god-ws-group" aria-label={`Task lists in ${g.workspaceName}`}>
                <header className="god-ws-head">
                  <strong className="god-ws-title">{g.workspaceName}</strong>
                  <span className="god-ws-count">{g.lists.length}</span>
                  {!g.isMain && (
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => void switchWorkspace(g.workspaceId)}
                    >
                      Open workspace
                    </button>
                  )}
                </header>
                {g.lists.length === 0 ? (
                  <p className="tl-empty">No task lists in this workspace.</p>
                ) : (
                  <ul className="tl-list">
                    {g.lists.map((l) => {
                      const c = countsByKey[`${g.workspaceId}:${l.id}`] ?? { active: 0, completed: 0 };
                      const done = c.active === 0 && c.completed > 0;
                      const isActive = sel?.workspaceId === g.workspaceId && sel.listId === l.id;
                      return (
                        <li key={l.id}>
                          <button
                            type="button"
                            className={`tl-row clickable${isActive ? " tl-row-active" : ""}`}
                            aria-current={isActive ? "true" : undefined}
                            onClick={() => {
                              setViewAllTasks(false);
                              setSel({ workspaceId: g.workspaceId, listId: l.id });
                              setHighlightedTaskId(null);
                            }}
                          >
                            <span className={`tl-box${done ? " tl-box-done" : ""}`} aria-hidden="true" />
                            <span className="tl-row-title">{l.title}</span>
                            <span className="tl-row-meta">
                              {c.active} active{c.completed > 0 ? ` · ${c.completed} done` : ""}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ))}
          </div>
        ) : (
          <ul className="tl-list">
            {(mainGroup?.lists ?? []).map((l) => {
              const wsId = mainGroup?.workspaceId ?? getActiveWorkspaceId();
              const c = countsByKey[`${wsId}:${l.id}`] ?? { active: 0, completed: 0 };
              const done = c.active === 0 && c.completed > 0;
              const isActive = sel?.workspaceId === wsId && sel.listId === l.id;
              return (
                <li key={l.id}>
                  <button
                    type="button"
                    className={`tl-row clickable${isActive ? " tl-row-active" : ""}`}
                    aria-current={isActive ? "true" : undefined}
                    onClick={() => {
                      setViewAllTasks(false);
                      setSel({ workspaceId: wsId, listId: l.id });
                    }}
                  >
                    <span className={`tl-box${done ? " tl-box-done" : ""}`} aria-hidden="true" />
                    <span className="tl-row-title">{l.title}</span>
                    <span className="tl-row-meta">
                      {c.active} active{c.completed > 0 ? ` · ${c.completed} done` : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section
        className="tl-tasks-pane sweep-on-mount"
        key={selectedList ? `${selectedGroup?.workspaceId}:${selectedList.id}` : viewAllTasks ? "all" : "none"}
        aria-label="Tasks"
      >
        {godMode && viewAllTasks && !selectedList ? (
          <>
            <header className="tl-pane-head">
              <button
                type="button"
                className="btn-secondary btn-small clickable tl-back"
                onClick={() => setViewAllTasks(false)}
              >
                Back
              </button>
              <h2 className="tl-title">All tasks across workspaces</h2>
              <div className="tl-head-actions">
                <button
                  type="button"
                  className={`btn-secondary btn-small clickable${showCompletedInAll ? " chip-active" : ""}`}
                  aria-pressed={showCompletedInAll}
                  onClick={() => setShowCompletedInAll((v) => !v)}
                >
                  {showCompletedInAll ? "Hide completed" : "Show completed"}
                </button>
              </div>
            </header>

            <div className="god-ws-sections">
              {groups.map((g) => {
                const listTitleById = new Map(g.lists.map((l) => [l.id, l.title]));
                const visibleTasks = g.tasks
                  .filter((t) => showCompletedInAll || !t.completed)
                  .slice()
                  .sort((a, b) => Number(a.completed) - Number(b.completed) || (a.dueDate ?? Infinity) - (b.dueDate ?? Infinity) || b.updatedAt - a.updatedAt);

                return (
                  <section key={g.workspaceId} className="god-ws-group" aria-label={`Tasks in ${g.workspaceName}`}>
                    <header className="god-ws-head">
                      <strong className="god-ws-title">{g.workspaceName}</strong>
                      <span className="god-ws-count">{visibleTasks.length}</span>
                      {!g.isMain && (
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          onClick={() => void switchWorkspace(g.workspaceId)}
                        >
                          Open workspace
                        </button>
                      )}
                    </header>

                    {visibleTasks.length === 0 ? (
                      <p className="tl-empty">
                        {g.tasks.length === 0 ? "No tasks in this workspace." : "All tasks completed."}
                      </p>
                    ) : (
                      <ul className="tl-tasks">
                        {visibleTasks.map((t) => {
                          const listName = t.listId ? listTitleById.get(t.listId) : null;
                          const isEditingRow = editingAllTaskId === t.id;
                          return (
                            <li key={t.id} className="tl-task">
                              <div className="tl-task-row">
                                <input
                                  type="checkbox"
                                  className="tl-check"
                                  checked={t.completed}
                                  aria-label={`Tick off ${t.title}`}
                                  onChange={() => {
                                    void toggleTaskCompletionInWorkspace(g.workspaceId, t.id).then(() => reload());
                                  }}
                                />
                                {isEditingRow ? (
                                  <input
                                    autoFocus
                                    className="tl-task-edit"
                                    value={editingAllDraft}
                                    aria-label="Task title"
                                    onChange={(e) => setEditingAllDraft(e.target.value)}
                                    onBlur={() => {
                                      const next = editingAllDraft.trim();
                                      setEditingAllTaskId(null);
                                      if (next && next !== t.title) {
                                        void updateTaskInWorkspace(g.workspaceId, t.id, { title: next }).then(() => reload());
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        const next = editingAllDraft.trim();
                                        setEditingAllTaskId(null);
                                        if (next && next !== t.title) {
                                          void updateTaskInWorkspace(g.workspaceId, t.id, { title: next }).then(() => reload());
                                        }
                                      } else if (e.key === "Escape") {
                                        setEditingAllTaskId(null);
                                      }
                                    }}
                                    {...spellInput}
                                  />
                                ) : (
                                  <span
                                    className={`tl-task-title${t.completed ? " pg-done" : ""}`}
                                    onDoubleClick={() => {
                                      setEditingAllTaskId(t.id);
                                      setEditingAllDraft(t.title);
                                    }}
                                  >
                                    {t.title}
                                  </span>
                                )}
                                {listName && (
                                  <button
                                    type="button"
                                    className="god-ws-badge clickable"
                                    onClick={() => {
                                      setViewAllTasks(false);
                                      setSel({ workspaceId: g.workspaceId, listId: t.listId! });
                                      setHighlightedTaskId(t.id);
                                    }}
                                  >
                                    {listName}
                                  </button>
                                )}
                                {t.dueDate && (
                                  <span className="tl-task-due">{new Date(t.dueDate).toLocaleDateString()}</span>
                                )}
                                <span className="tl-task-actions">
                                  <MoveToWorkspaceButton
                                    kind="task"
                                    id={t.id}
                                    itemLabel={t.title}
                                    sourceWorkspaceId={g.workspaceId}
                                    onMoved={() => reload()}
                                  />
                                  <button
                                    type="button"
                                    className="btn-secondary btn-small clickable"
                                    onClick={() => {
                                      setEditingAllTaskId(t.id);
                                      setEditingAllDraft(t.title);
                                    }}
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-secondary btn-small clickable tl-danger"
                                    onClick={async () => {
                                      if (!(await confirmDelete({ kind: "task", name: t.title }))) return;
                                      await deleteTaskInWorkspace(g.workspaceId, t.id);
                                      await reload();
                                    }}
                                  >
                                    Delete
                                  </button>
                                </span>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          </>
        ) : !selectedList || !selectedGroup ? (
          <p className="tl-empty tl-empty-pane">Select a task list to see its tasks.</p>
        ) : (
          <>
            <header className="tl-pane-head">
              <button
                type="button"
                className="btn-secondary btn-small clickable tl-back"
                onClick={() => {
                  setSel(null);
                  setViewAllTasks(false);
                }}
              >
                Back
              </button>
              {renaming === selectedList.id ? (
                <input
                  autoFocus
                  className="tl-rename"
                  value={renameDraft}
                  aria-label="List name"
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={() => void commitRename(selectedGroup.workspaceId, selectedList.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void commitRename(selectedGroup.workspaceId, selectedList.id);
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  {...spellInput}
                />
              ) : (
                <h2 className="tl-title">{selectedList.title}</h2>
              )}
              {godMode && <span className="god-ws-badge">{selectedGroup.workspaceName}</span>}
              <div className="tl-head-actions">
                {godMode && !selectedGroup.isMain && selectedGroup.workspaceId !== DEFAULT_WORKSPACE_ID && (
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={() => void switchWorkspace(selectedGroup.workspaceId)}
                  >
                    Open workspace
                  </button>
                )}
                <CopyButton
                  text={() =>
                    formatTaskListForCopy(
                      selectedList.title,
                      selectedGroup.tasks.filter((t) => t.listId === selectedList.id)
                    )
                  }
                  tooltip="Copy task list"
                  title={`Copy ${selectedList.title}`}
                />
                <MoveToWorkspaceButton
                  kind="taskList"
                  id={selectedList.id}
                  itemLabel={selectedList.title}
                  sourceWorkspaceId={selectedGroup.workspaceId}
                  onMoved={async (targetWsId) => {
                    await reload();
                    if (godMode) {
                      setSel({ workspaceId: targetWsId, listId: selectedList.id });
                    } else {
                      setSel(null);
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => {
                    setRenameDraft(selectedList.title);
                    setRenaming(selectedList.id);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable tl-danger"
                  onClick={() => void handleDeleteList(selectedGroup.workspaceId, selectedList)}
                >
                  Delete
                </button>
              </div>
            </header>
            <TaskTree
              workspaceId={selectedGroup.workspaceId}
              listId={selectedList.id}
              highlightedTaskId={highlightedTaskId}
              onChanged={reload}
            />
          </>
        )}
      </section>
    </div>
  );
}

function TaskTree({
  workspaceId,
  listId,
  highlightedTaskId,
  onChanged,
}: {
  workspaceId: string;
  listId: string;
  highlightedTaskId?: string | null;
  onChanged: () => void | Promise<unknown>;
}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const { data, error, loading, reload } = useAsync(
    async () => getTaskTreeInWorkspace(workspaceId, listId),
    [workspaceId, listId]
  );
  const [subtask, setSubtask] = useState<{ parentId: string; title: string } | null>(null);
  const [rootTitle, setRootTitle] = useState("");

  useEffect(() => {
    const onUpdate = () => void reload();
    window.addEventListener("panga-data-updated", onUpdate);
    return () => window.removeEventListener("panga-data-updated", onUpdate);
  }, [reload]);

  async function refresh() {
    await Promise.all([reload(), onChanged()]);
  }

  if (error) return <div className="error-banner" role="alert">{String(error)}</div>;
  if (loading && !data) return <div className="empty-state">Loading tasks…</div>;

  const roots: TaskNode[] = data ?? [];

  async function addRoot(e: React.FormEvent) {
    e.preventDefault();
    const title = rootTitle.trim();
    if (!title) return;
    await createTaskInWorkspace(workspaceId, { listId, title });
    setRootTitle("");
    await refresh();
  }

  async function addSubtask(e: React.FormEvent) {
    e.preventDefault();
    if (!subtask || !subtask.title.trim()) return;
    await addSubtaskInWorkspace(workspaceId, subtask.parentId, subtask.title.trim());
    setSubtask(null);
    await refresh();
  }

  return (
    <div className="tl-tree">
      {subtask ? (
        <form className="tl-add-form" onSubmit={addSubtask}>
          <input
            autoFocus
            value={subtask.title}
            onChange={(e) => setSubtask({ ...subtask, title: e.target.value })}
            placeholder="Subtask title"
            aria-label="Subtask title"
            {...spellInput}
          />
          <button type="submit" className="btn-primary btn-small clickable" disabled={!subtask.title.trim()}>
            Add
          </button>
          <button type="button" className="btn-secondary btn-small clickable" onClick={() => setSubtask(null)}>
            Cancel
          </button>
        </form>
      ) : (
        <form className="tl-add-form" onSubmit={addRoot}>
          <input
            value={rootTitle}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Task")}
            onChange={(e) => setRootTitle(e.target.value)}
            placeholder="Add a task"
            aria-label="Add a task"
            {...spellInput}
          />
          {rootTitle.trim() && <ProofreadTrigger value={rootTitle} onApply={setRootTitle} />}
          <button type="submit" className="btn-primary btn-small clickable" disabled={!rootTitle.trim()}>
            Add
          </button>
        </form>
      )}

      {roots.length === 0 ? (
        <p className="tl-empty">No tasks yet. Add one above.</p>
      ) : (
        <ul className="tl-tasks">
          {roots.map((node) => (
            <TaskTreeNode
              key={node.task.id}
              workspaceId={workspaceId}
              node={node}
              highlightedTaskId={highlightedTaskId}
              onToggle={async (t) => {
                await toggleTaskCompletionInWorkspace(workspaceId, t.id);
                await refresh();
              }}
              onEdit={async (t, next) => {
                await updateTaskInWorkspace(workspaceId, t.id, { title: next.trim() });
                await refresh();
              }}
              onDelete={async (t) => {
                if (!(await confirmDelete({ kind: "task", name: t.title }))) return;
                await deleteTaskInWorkspace(workspaceId, t.id);
                await refresh();
              }}
              onAddSubtask={(parentId) => setSubtask({ parentId, title: "" })}
              onMoved={refresh}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function nodeContainsTask(node: TaskNode, targetId: string | null | undefined): boolean {
  if (!targetId) return false;
  if (node.task.id === targetId) return true;
  return node.children.some((c) => nodeContainsTask(c, targetId));
}

function TaskTreeNode({
  workspaceId,
  node,
  highlightedTaskId,
  onToggle,
  onEdit,
  onDelete,
  onAddSubtask,
  onMoved,
}: {
  workspaceId: string;
  node: TaskNode;
  highlightedTaskId?: string | null;
  onToggle: (task: Task) => void | Promise<void>;
  onEdit: (task: Task, next: string) => void | Promise<void>;
  onDelete: (task: Task) => void | Promise<void>;
  onAddSubtask: (parentId: string) => void;
  onMoved: () => void | Promise<unknown>;
}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const task = node.task;
  const isHighlighted = highlightedTaskId === task.id;
  const [open, setOpen] = useState(() => node.children.length > 0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.title);
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (highlightedTaskId && nodeContainsTask(node, highlightedTaskId) && node.children.length > 0) {
      setOpen(true);
    }
  }, [highlightedTaskId, node]);

  useEffect(() => {
    if (isHighlighted && rowRef.current && typeof rowRef.current.scrollIntoView === "function") {
      rowRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [isHighlighted]);

  function commitEdit() {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== task.title) void onEdit(task, next);
    else setDraft(task.title);
  }

  return (
    <li className="tl-task">
      <div ref={rowRef} className={`tl-task-row${isHighlighted ? " tl-task-row-highlight" : ""}`}>
        <input
          type="checkbox"
          className="tl-check"
          checked={task.completed}
          onChange={() => void onToggle(task)}
          aria-label={`Tick off ${task.title}`}
        />
        {editing ? (
          <input
            autoFocus
            className="tl-task-edit"
            value={draft}
            aria-label="Task title"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitEdit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitEdit();
              if (e.key === "Escape") {
                setDraft(task.title);
                setEditing(false);
              }
            }}
            {...spellInput}
          />
        ) : (
          <span
            className={`tl-task-title${task.completed ? " pg-done" : ""}`}
            onDoubleClick={() => setEditing(true)}
            title="Double-click to edit"
          >
            {task.title}
          </span>
        )}
        {task.dueDate && <span className="tl-task-due">{new Date(task.dueDate).toLocaleDateString()}</span>}
        <span className="tl-task-actions">
          {node.children.length > 0 && (
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setOpen((v) => !v)}>
              {open ? "Hide" : "Show"}
            </button>
          )}
          <CopyButton
            text={() => formatTaskNodeForCopy(node)}
            tooltip="Copy task"
            title={`Copy ${task.title}`}
          />
          {!task.parentId && (
            <MoveToWorkspaceButton
              kind="task"
              id={task.id}
              itemLabel={task.title}
              sourceWorkspaceId={workspaceId}
              onMoved={() => {
                void onMoved();
              }}
            />
          )}
          <button type="button" className="btn-secondary btn-small clickable" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button type="button" className="btn-secondary btn-small clickable" onClick={() => onAddSubtask(task.id)}>
            Subtask
          </button>
          <button type="button" className="btn-secondary btn-small clickable tl-danger" onClick={() => void onDelete(task)}>
            Delete
          </button>
        </span>
      </div>
      {open && node.children.length > 0 && (
        <ul className="tl-tasks tl-subtasks">
          {node.children.map((child) => (
            <TaskTreeNode
              key={child.task.id}
              workspaceId={workspaceId}
              node={child}
              highlightedTaskId={highlightedTaskId}
              onToggle={onToggle}
              onEdit={onEdit}
              onDelete={onDelete}
              onAddSubtask={onAddSubtask}
              onMoved={onMoved}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  createTask,
  deleteTask,
  getTaskTree,
  listAllTasks,
  toggleTaskCompleted,
  updateTask,
  addSubtask as dataAddSubtask,
  type Task,
  type TaskNode,
} from "../../data/tasks";
import {
  createTaskList,
  deleteTaskList,
  listTaskLists,
  renameTaskList,
  type TaskList,
} from "../../data/taskLists";
import { ProofreadTrigger } from "../Proofread";
import { CopyButton, confirmDelete, copyToClipboard, showToast, useAsync } from "../ui";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";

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

/** Flat task lists: lists and their checklist items, no folder tree. */
export default function TaskListsHome({
  initialListId,
  initialTaskId,
}: {
  /** Legacy search deep links may still pass a folder id; folders no longer exist here. */
  initialFolderId?: string | null;
  initialListId?: string | null;
  initialTaskId?: string | null;
}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const { data, error, loading, reload } = useAsync(async () => {
    const [lists, tasks] = await Promise.all([listTaskLists(), listAllTasks()]);
    return { lists, tasks };
  }, []);

  useEffect(() => {
    const onUpdate = () => void reload();
    window.addEventListener("panga-data-updated", onUpdate);
    return () => window.removeEventListener("panga-data-updated", onUpdate);
  }, [reload]);

  const [selId, setSelId] = useState<string | null>(null);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newListTitle, setNewListTitle] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // Search results or reference links select a list / highlight a specific task directly.
  useEffect(() => {
    if (!data) return;
    if (initialTaskId) {
      const targetTask = data.tasks.find((t) => t.id === initialTaskId);
      if (targetTask) {
        if (targetTask.listId && data.lists.some((l) => l.id === targetTask.listId)) {
          setSelId(targetTask.listId);
        } else if (initialListId && data.lists.some((l) => l.id === initialListId)) {
          setSelId(initialListId);
        } else if (data.lists[0]) {
          setSelId(data.lists[0].id);
        }
        setHighlightedTaskId(targetTask.id);
        return;
      }
    }
    if (initialListId && data.lists.some((l) => l.id === initialListId)) {
      setSelId(initialListId);
      setHighlightedTaskId(null);
    }
  }, [data, initialListId, initialTaskId]);

  const lists: TaskList[] = data?.lists ?? [];
  const allTasks: Task[] = data?.tasks ?? [];

  const counts = useMemo(() => {
    const map: Record<string, { active: number; completed: number }> = {};
    for (const t of allTasks) {
      const key = t.listId ?? "";
      if (!map[key]) map[key] = { active: 0, completed: 0 };
      map[key][t.completed ? "completed" : "active"]++;
    }
    return map;
  }, [allTasks]);

  const list = lists.find((l) => l.id === selId) ?? null;

  async function handleAddList(e: React.FormEvent) {
    e.preventDefault();
    const title = newListTitle.trim();
    if (!title) return;
    const created = await createTaskList({ title });
    setNewListTitle("");
    setAdding(false);
    await reload();
    if (created?.id) setSelId(created.id);
  }

  async function commitRename(id: string) {
    const next = renameDraft.trim();
    setRenaming(null);
    if (!next) return;
    await renameTaskList(id, next);
    await reload();
  }

  async function handleDeleteList(id: string) {
    const lst = lists.find((l) => l.id === id);
    if (!(await confirmDelete({ kind: "task list", name: lst?.title }))) return;
    await deleteTaskList(id);
    if (selId === id) setSelId(null);
    await reload();
  }

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_task") {
      if (list) {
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
      if (!list) {
        showToast("Select a task list first to copy it.", "info");
        return;
      }
      const md = formatTaskListForCopy(
        list.title,
        allTasks.filter((t) => t.listId === list.id)
      );
      void copyToClipboard(md);
      return;
    }
    if (action === "back_to_lists") {
      if (list) {
        setSelId(null);
      } else {
        showToast("Already viewing all task lists.", "info");
      }
      return;
    }
    if (action === "tick_next") {
      const candidates = list
        ? allTasks.filter((t) => t.listId === list.id && !t.completed)
        : allTasks.filter((t) => !t.completed);
      candidates.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
      const next = candidates[0];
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

  return (
    <div className="tl-home" data-view={list ? "tasks" : "lists"}>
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

        {lists.length === 0 ? (
          <p className="tl-empty">No task lists yet. Use New to create one.</p>
        ) : (
          <ul className="tl-list">
            {lists.map((l) => {
              const c = counts[l.id] ?? { active: 0, completed: 0 };
              const done = c.active === 0 && c.completed > 0;
              return (
                <li key={l.id}>
                  <button
                    type="button"
                    className={`tl-row clickable${l.id === selId ? " tl-row-active" : ""}`}
                    aria-current={l.id === selId ? "true" : undefined}
                    onClick={() => setSelId(l.id)}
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

      <section className="tl-tasks-pane sweep-on-mount" key={list?.id ?? "none"} aria-label="Tasks">
        {!list ? (
          <p className="tl-empty tl-empty-pane">Select a task list to see its tasks.</p>
        ) : (
          <>
            <header className="tl-pane-head">
              <button type="button" className="btn-secondary btn-small clickable tl-back" onClick={() => setSelId(null)}>
                Back
              </button>
              {renaming === list.id ? (
                <input
                  autoFocus
                  className="tl-rename"
                  value={renameDraft}
                  aria-label="List name"
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={() => void commitRename(list.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void commitRename(list.id);
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  {...spellInput}
                />
              ) : (
                <h2 className="tl-title">{list.title}</h2>
              )}
              <div className="tl-head-actions">
                <CopyButton
                  text={() =>
                    formatTaskListForCopy(
                      list.title,
                      allTasks.filter((t) => t.listId === list.id)
                    )
                  }
                  tooltip="Copy task list"
                  title={`Copy ${list.title}`}
                />
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => {
                    setRenameDraft(list.title);
                    setRenaming(list.id);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable tl-danger"
                  onClick={() => void handleDeleteList(list.id)}
                >
                  Delete
                </button>
              </div>
            </header>
            <TaskTree listId={list.id} highlightedTaskId={highlightedTaskId} onChanged={reload} />
          </>
        )}
      </section>
    </div>
  );
}

function TaskTree({
  listId,
  highlightedTaskId,
  onChanged,
}: {
  listId: string;
  highlightedTaskId?: string | null;
  onChanged: () => void | Promise<unknown>;
}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const { data, error, loading, reload } = useAsync(async () => getTaskTree(listId), [listId]);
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
    await createTask({ listId, title });
    setRootTitle("");
    await refresh();
  }

  async function addSubtask(e: React.FormEvent) {
    e.preventDefault();
    if (!subtask || !subtask.title.trim()) return;
    await dataAddSubtask(subtask.parentId, subtask.title.trim());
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
              node={node}
              highlightedTaskId={highlightedTaskId}
              onToggle={async (t) => {
                await toggleTaskCompleted(t.id);
                await refresh();
              }}
              onEdit={async (t, next) => {
                await updateTask(t.id, { title: next.trim() });
                await refresh();
              }}
              onDelete={async (t) => {
                if (!(await confirmDelete({ kind: "task", name: t.title }))) return;
                await deleteTask(t.id);
                await refresh();
              }}
              onAddSubtask={(parentId) => setSubtask({ parentId, title: "" })}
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
  node,
  highlightedTaskId,
  onToggle,
  onEdit,
  onDelete,
  onAddSubtask,
}: {
  node: TaskNode;
  highlightedTaskId?: string | null;
  onToggle: (task: Task) => void | Promise<void>;
  onEdit: (task: Task, next: string) => void | Promise<void>;
  onDelete: (task: Task) => void | Promise<void>;
  onAddSubtask: (parentId: string) => void;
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
              node={child}
              highlightedTaskId={highlightedTaskId}
              onToggle={onToggle}
              onEdit={onEdit}
              onDelete={onDelete}
              onAddSubtask={onAddSubtask}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

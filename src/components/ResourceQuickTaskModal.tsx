import { useEffect, useRef, useState } from "react";
import { BottomPanel } from "./skeleton";
import { showErrorToast, showToast } from "./ui";
import { publishComposeTarget } from "./orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../data/useSpellCheck";
import {
  DEFAULT_WORKSPACE_ID,
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listActiveWorkspaces,
  type WorkspaceInfo,
} from "../data/workspaceState";
import { isTaskListArchived, runInWorkspaceDb, type TaskList, type TaskPriority } from "../data/db";
import { newId, now } from "../data/utils";
import { createTaskInWorkspace } from "../data/globalWorkspace";
import { withHistory } from "../data/history";
import { withGlobalPromptSuppressed } from "../data/workspaceMove";
import type { ResourceQuickTaskRequest } from "../data/resourceQuickTask";
import { emitTutorialAction } from "../tutorial/tutorialState";

const NEW_LIST_VALUE = "__new_list__";

function epochToDateInput(ms?: number | null): string {
  if (!ms || !Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dateInputToEpoch(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const parts = trimmed.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0).getTime();
}

interface Props {
  request: ResourceQuickTaskRequest | null;
  onClose: () => void;
}

export default function ResourceQuickTaskModal({ request, onClose }: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);

  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>([]);
  const [workspaceId, setWorkspaceId] = useState<string>(DEFAULT_WORKSPACE_ID);
  const [taskLists, setTaskLists] = useState<TaskList[]>([]);
  const [listChoice, setListChoice] = useState<string>("");
  const [newListTitle, setNewListTitle] = useState("");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [dueDateStr, setDueDateStr] = useState("");
  const [priority, setPriority] = useState<"" | TaskPriority>("");
  const [saving, setSaving] = useState(false);

  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!request) return;
    const active = listActiveWorkspaces();
    setWorkspaces(active);
    const preferredWs =
      request.workspaceId && active.some((w) => w.id === request.workspaceId)
        ? request.workspaceId
        : getActiveWorkspaceId();
    setWorkspaceId(preferredWs);
    setListChoice("");
    setNewListTitle("");
    setTitle(request.title ?? "");
    setNotes(request.notes ?? "");
    setDueDateStr(epochToDateInput(request.dueDate));
    setPriority("");
    setSaving(false);

    const timer = window.setTimeout(() => {
      const el = titleInputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [request]);

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    void runInWorkspaceDb(workspaceId, async (conn) => {
      const rows = await conn.taskLists.toArray();
      return rows
        .filter((l) => !isTaskListArchived(l))
        .sort((a, b) => a.order - b.order);
    }).then((lists) => {
      if (cancelled) return;
      const safe = lists ?? [];
      setTaskLists(safe);
      setListChoice((prev) => {
        if (prev === "" || prev === NEW_LIST_VALUE) return prev;
        return safe.some((l) => l.id === prev) ? prev : "";
      });
    });
    return () => {
      cancelled = true;
    };
  }, [request, workspaceId]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!request || saving) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      titleInputRef.current?.focus();
      return;
    }
    if (listChoice === NEW_LIST_VALUE && !newListTitle.trim()) {
      showToast("Enter a name for the new task list.", "error");
      return;
    }

    setSaving(true);
    try {
      const targetWorkspaceId = workspaceId || getActiveWorkspaceId();
      const dueDate = dateInputToEpoch(dueDateStr);
      const chosenPriority: TaskPriority | null = priority || null;

      await withGlobalPromptSuppressed(async () => {
        await withHistory(`Add task "${cleanTitle}"`, async () => {
          let targetListId: string | null = listChoice && listChoice !== NEW_LIST_VALUE ? listChoice : null;

          if (listChoice === NEW_LIST_VALUE) {
            const cleanListName = newListTitle.trim();
            const createdList = await runInWorkspaceDb(
              targetWorkspaceId,
              async (conn) => {
                const t = now();
                const existing = await conn.taskLists.toArray();
                const order = existing.length ? Math.max(...existing.map((l) => l.order)) + 1 : 0;
                const list: TaskList = {
                  id: newId(),
                  folderId: null,
                  title: cleanListName,
                  description: "",
                  order,
                  createdAt: t,
                  updatedAt: t,
                  syncStatus: "pending",
                };
                await conn.taskLists.add(list);
                return list;
              },
              { mutate: true, ensureExists: true }
            );
            targetListId = createdList?.id ?? null;
          }

          const created = await createTaskInWorkspace(targetWorkspaceId, {
            listId: targetListId,
            title: cleanTitle,
            notes: notes.trim(),
            dueDate,
            priority: chosenPriority,
          });

          if (!created) {
            throw new Error("Could not create task.");
          }

          if (request.onCreated) {
            await request.onCreated({
              id: created.id,
              workspaceId: targetWorkspaceId,
              listId: targetListId,
            });
          }
        });
      });

      emitTutorialAction("task_made");
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      onClose();
    } catch (err: unknown) {
      showErrorToast(err, { action: "create that task", area: "storage", scope: "ResourceQuickTask.create" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomPanel
      open={Boolean(request)}
      title="Quick task"
      ariaLabel="Quick task"
      onClose={onClose}
    >
      {request && (
        <form className="rqt-form" onSubmit={(e) => void handleSubmit(e)}>
          <label className="rqt-field">
            <span>Task</span>
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              onFocus={(e) => publishComposeTarget(e.currentTarget, "Quick task")}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What needs to be done?"
              aria-label="Quick task title"
              required
              {...spellInput}
            />
          </label>

          <div className={workspaces.length > 1 ? "rqt-row-2" : undefined}>
            {workspaces.length > 1 && (
              <label className="rqt-field">
                <span>Workspace</span>
                <select
                  aria-label="Task workspace"
                  value={workspaceId}
                  onChange={(e) => {
                    setWorkspaceId(e.target.value);
                    setListChoice("");
                    setNewListTitle("");
                  }}
                >
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {formatWorkspaceLabel(ws, workspaces)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="rqt-field">
              <span>Task list</span>
              <select
                aria-label="Task list"
                value={listChoice}
                onChange={(e) => setListChoice(e.target.value)}
              >
                <option value="">Inbox (no list)</option>
                {taskLists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.title}
                  </option>
                ))}
                <option value={NEW_LIST_VALUE}>+ New list…</option>
              </select>
            </label>
          </div>

          {listChoice === NEW_LIST_VALUE && (
            <label className="rqt-field">
              <span>New list name</span>
              <input
                type="text"
                value={newListTitle}
                onChange={(e) => setNewListTitle(e.target.value)}
                placeholder="Name for the new task list"
                aria-label="New task list name"
                {...spellInput}
              />
            </label>
          )}

          <div className="rqt-row-2">
            <label className="rqt-field">
              <span>Due date (optional)</span>
              <input
                type="date"
                aria-label="Task due date"
                value={dueDateStr}
                onChange={(e) => setDueDateStr(e.target.value)}
              />
            </label>

            <label className="rqt-field">
              <span>Priority</span>
              <select
                aria-label="Task priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as "" | TaskPriority)}
              >
                <option value="">None</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>
          </div>

          <label className="rqt-field">
            <span>Notes (optional)</span>
            <textarea
              rows={3}
              value={notes}
              onFocus={(e) => publishComposeTarget(e.currentTarget, "Task notes")}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Extra details or link back to the source…"
              aria-label="Task notes"
              {...spellInput}
            />
          </label>

          <div className="rqt-actions">
            <button
              type="button"
              className="btn-secondary clickable"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary clickable"
              disabled={!title.trim() || saving}
            >
              {saving ? "Adding…" : "Add task"}
            </button>
          </div>
        </form>
      )}
    </BottomPanel>
  );
}

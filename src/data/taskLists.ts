// src/data/taskLists.ts
import { db, isTaskListArchived, notifyLocalDataMutated, type TaskList } from "./db";
import { emitGlobalItemPrompt } from "./workspaceMove";
import { newId, now } from "./utils";
import { logActivity } from "./activity";

export type { TaskList };

export async function listTaskLists(options?: { includeArchived?: boolean }): Promise<TaskList[]> {
  if (!db.isOpen()) await db.open();
  const rows = await db.taskLists.orderBy("order").toArray();
  return options?.includeArchived ? rows : rows.filter((l) => !isTaskListArchived(l));
}

export async function getTaskList(id: string): Promise<TaskList | undefined> {
  if (!db.isOpen()) await db.open();
  return db.taskLists.get(id);
}

export async function createTaskList(input: {
  title: string;
  description?: string;
  order?: number;
  folderId?: string | null;
  archivedAt?: number | null;
}): Promise<TaskList> {
  if (!db.isOpen()) await db.open();
  const t = now();
  const lists = await db.taskLists.toArray();
  const order = input.order ?? (lists.length ? Math.max(...lists.map((l) => l.order)) + 1 : 0);
  const list: TaskList = {
    id: newId(),
    folderId: input.folderId ?? null,
    title: input.title.trim(),
    description: input.description,
    ...(input.archivedAt ? { archivedAt: input.archivedAt } : {}),
    order,
    createdAt: t,
    updatedAt: t,
    syncStatus: "pending",
  };
  await db.taskLists.add(list);
  notifyLocalDataMutated();
  emitGlobalItemPrompt({ kind: "taskList", id: list.id, title: list.title });
  void logActivity({ entityType: "taskList", entityId: list.id, action: "created", description: `Created task list "${list.title}"` });
  return list;
}

export async function updateTaskList(
  id: string,
  changes: Partial<Pick<TaskList, "title" | "description" | "order" | "folderId" | "archivedAt">>
): Promise<void> {
  if (!db.isOpen()) await db.open();
  const updatedAt = now();
  await db.taskLists.update(id, { ...changes, updatedAt, syncStatus: "pending" });
  notifyLocalDataMutated();
}

export async function archiveTaskList(id: string, archived = true): Promise<void> {
  const archivedAt = archived ? now() : null;
  await updateTaskList(id, { archivedAt });
  void logActivity({
    entityType: "taskList",
    entityId: id,
    action: archived ? "archived" : "restored",
    description: `${archived ? "Archived" : "Restored"} task list`,
  });
}

export async function renameTaskList(id: string, title: string): Promise<void> {
  await updateTaskList(id, { title: title.trim() });
}

export async function reorderTaskLists(orderedIds: string[]): Promise<void> {
  if (!db.isOpen()) await db.open();
  await db.transaction("rw", db.taskLists, async () => {
    for (const [index, id] of orderedIds.entries()) {
      await db.taskLists.update(id, { order: index, updatedAt: now(), syncStatus: "pending" });
    }
  });
  notifyLocalDataMutated();
}

export async function deleteTaskList(id: string, options?: { moveTasksToListId?: string }): Promise<void> {
  if (!db.isOpen()) await db.open();
  const moveTo = options?.moveTasksToListId;
  const tasks = await db.tasks.where("listId").equals(id).toArray();
  await db.transaction("rw", [db.tasks, db.taskLists], async () => {
    for (const task of tasks) {
      if (moveTo) {
        await db.tasks.update(task.id, { listId: moveTo, parentId: null, updatedAt: now(), syncStatus: "pending" });
      } else {
        await db.tasks.delete(task.id);
      }
    }
    await db.taskLists.delete(id);
  });
  notifyLocalDataMutated();
  void logActivity({ entityType: "taskList", entityId: id, action: "deleted", description: "Task list deleted" });
}

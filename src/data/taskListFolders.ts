// src/data/taskListFolders.ts
import { db, notifyLocalDataMutated, type TaskListFolder } from "./db";
import { newId, now } from "./utils";
import { logActivity } from "./activity";

export type { TaskListFolder };

function emitDataUpdated() {
  notifyLocalDataMutated();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }
}

export async function listTaskListFolders(): Promise<TaskListFolder[]> {
  if (!db.isOpen()) await db.open();
  return db.taskListFolders.orderBy("order").toArray();
}

export async function getTaskListFolder(id: string): Promise<TaskListFolder | undefined> {
  if (!db.isOpen()) await db.open();
  return db.taskListFolders.get(id);
}

export async function createTaskListFolder(input: {
  title: string;
  order?: number;
  parentFolderId?: string | null;
}): Promise<TaskListFolder> {
  if (!db.isOpen()) await db.open();
  const t = now();
  const folders = await db.taskListFolders.toArray();
  const order = input.order ?? (folders.length ? Math.max(...folders.map((f) => f.order)) + 1 : 0);
  const folder: TaskListFolder = {
    id: newId(),
    parentFolderId: input.parentFolderId ?? null,
    title: input.title.trim(),
    order,
    createdAt: t,
    updatedAt: t,
    syncStatus: "pending",
  };
  await db.taskListFolders.add(folder);
  emitDataUpdated();
  void logActivity({ entityType: "taskListFolder", entityId: folder.id, action: "created", description: `Created task list folder "${folder.title}"` });
  return folder;
}

export async function updateTaskListFolder(
  id: string,
  changes: Partial<Pick<TaskListFolder, "title" | "order" | "parentFolderId">>
): Promise<void> {
  if (!db.isOpen()) await db.open();
  const updatedAt = now();
  const nextChanges =
    typeof changes.title === "string" ? { ...changes, title: changes.title.trim() } : changes;
  await db.taskListFolders.update(id, { ...nextChanges, updatedAt, syncStatus: "pending" });
  emitDataUpdated();
  if (typeof nextChanges.title === "string") {
    void logActivity({ entityType: "taskListFolder", entityId: id, action: "updated", description: `Renamed task list folder to "${nextChanges.title}"` });
  }
}

export async function renameTaskListFolder(id: string, title: string): Promise<void> {
  await updateTaskListFolder(id, { title: title.trim() });
}

export async function reorderTaskListFolders(orderedIds: string[]): Promise<void> {
  if (!db.isOpen()) await db.open();
  await db.transaction("rw", db.taskListFolders, async () => {
    for (const [index, id] of orderedIds.entries()) {
      await db.taskListFolders.update(id, { order: index, updatedAt: now(), syncStatus: "pending" });
    }
  });
  emitDataUpdated();
}

/** Delete a folder, reparenting subfolders and task lists to its parent (or root). */
export async function deleteTaskListFolder(id: string): Promise<void> {
  if (!db.isOpen()) await db.open();
  const folder = await db.taskListFolders.get(id);
  const parentId = folder?.parentFolderId ?? null;
  const subfolders = await db.taskListFolders.where("parentFolderId").equals(id).toArray();
  const lists = await db.taskLists.where("folderId").equals(id).toArray();
  await db.transaction("rw", [db.taskLists, db.taskListFolders], async () => {
    for (const sf of subfolders) {
      await db.taskListFolders.update(sf.id, { parentFolderId: parentId, updatedAt: now(), syncStatus: "pending" });
    }
    for (const list of lists) {
      await db.taskLists.update(list.id, { folderId: parentId, updatedAt: now(), syncStatus: "pending" });
    }
    await db.taskListFolders.delete(id);
  });
  emitDataUpdated();
  void logActivity({ entityType: "taskListFolder", entityId: id, action: "deleted", description: "Task list folder deleted" });
}

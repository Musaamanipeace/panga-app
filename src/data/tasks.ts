// src/data/tasks.ts
import {
  db,
  isTaskArchived,
  notifyLocalDataMutated,
  type ReminderRecurrence,
  type SyncStatus,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from "./db";
import { nextAfterComplete } from "./recurrence";
import { newId, now } from "./utils";
import { logActivity } from "./activity";
import { emitTutorialAction } from "../tutorial/tutorialState";

export type { ReminderRecurrence, Task, TaskPriority, TaskStatus };

export interface TaskNode {
  task: Task;
  children: TaskNode[];
}

export function normalizeTaskPriority(value: unknown): TaskPriority | null {
  if (typeof value !== "string") return null;
  const lower = value.trim().toLowerCase();
  if (lower === "high" || lower === "medium" || lower === "low") return lower;
  return null;
}

export async function listTasksForList(listId: string, options?: { includeArchived?: boolean }): Promise<Task[]> {
  if (!db.isOpen()) await db.open();
  const rows = await db.tasks.where("listId").equals(listId).toArray();
  return options?.includeArchived ? rows : rows.filter((t) => !isTaskArchived(t));
}

export async function listSubtasks(parentId: string, options?: { includeArchived?: boolean }): Promise<Task[]> {
  if (!db.isOpen()) await db.open();
  const rows = await db.tasks.where("parentId").equals(parentId).toArray();
  return options?.includeArchived ? rows : rows.filter((t) => !isTaskArchived(t));
}

export async function listRootTasks(): Promise<Task[]> {
  if (!db.isOpen()) await db.open();
  return db.tasks.filter((t) => t.parentId === null && !isTaskArchived(t)).toArray();
}

export async function getTask(id: string): Promise<Task | undefined> {
  if (!db.isOpen()) await db.open();
  return db.tasks.get(id);
}

export async function createTask(input: {
  listId?: string | null;
  parentId?: string | null;
  title: string;
  notes?: string;
  dueDate?: number | null;
  dueTime?: string | null;
  recurrence?: ReminderRecurrence | null;
  starred?: boolean;
  priority?: TaskPriority | null;
  archivedAt?: number | null;
  tags?: string[];
  order?: number;
}): Promise<Task> {
  if (!db.isOpen()) await db.open();
  const t = now();
  const siblings = input.parentId
    ? await db.tasks.where("parentId").equals(input.parentId).toArray()
    : input.listId
      ? await db.tasks.where("listId").equals(input.listId).and((task) => task.parentId === null).toArray()
      : await db.tasks.filter((task) => task.listId === null && task.parentId === null).toArray();
  const order = input.order ?? (siblings.length ? Math.max(...siblings.map((s) => s.order)) + 1 : 0);
  const priority = normalizeTaskPriority(input.priority);
  const task: Task = {
    id: newId(),
    listId: input.listId ?? null,
    parentId: input.parentId ?? null,
    title: input.title.trim(),
    notes: input.notes ?? "",
    status: "active",
    completed: false,
    dueDate: input.dueDate ?? null,
    ...(input.dueTime ? { dueTime: input.dueTime } : {}),
    ...(input.recurrence ? { recurrence: input.recurrence } : {}),
    ...(input.starred ? { starred: true } : {}),
    ...(priority ? { priority } : {}),
    ...(input.archivedAt ? { archivedAt: input.archivedAt } : {}),
    order,
    tags: input.tags ?? [],
    createdAt: t,
    updatedAt: t,
    syncStatus: "pending",
  };
  await db.tasks.add(task);
  notifyLocalDataMutated();
  void logActivity({ entityType: "task", entityId: task.id, action: "created", description: `Created task "${task.title}"` });
  return task;
}

export async function addSubtask(parentId: string, title: string): Promise<Task> {
  const parent = await getTask(parentId);
  if (!parent) throw new Error(`Parent task ${parentId} not found`);
  return createTask({ listId: parent.listId, parentId, title });
}

export async function updateTask(
  id: string,
  changes: Partial<Pick<Task, "listId" | "title" | "notes" | "status" | "completed" | "dueDate" | "dueTime" | "recurrence" | "starred" | "priority" | "priorityRank" | "archivedAt" | "tags" | "completedAt">>
): Promise<void> {
  if (!db.isOpen()) await db.open();
  const updatedAt = now();
  const next: Partial<Task> & { updatedAt: number; syncStatus: SyncStatus } = { ...changes, updatedAt, syncStatus: "pending" };
  if ("priority" in changes) {
    next.priority = normalizeTaskPriority(changes.priority);
  }
  if (changes.status !== undefined) next.completed = changes.status === "completed";
  if (changes.completed !== undefined) next.status = changes.completed ? "completed" : "active";
  if (next.completed === true && next.completedAt === undefined) {
    next.completedAt = updatedAt;
  } else if (next.completed === false && next.completedAt === undefined) {
    next.completedAt = null;
  }
  await db.tasks.update(id, next);
  if (next.completed === true) {
    emitTutorialAction("task_completed");
  }
  notifyLocalDataMutated();
}

export async function archiveTask(id: string, archived = true): Promise<void> {
  if (!db.isOpen()) await db.open();
  const updatedAt = now();
  const archivedAt = archived ? updatedAt : null;
  const toUpdate: string[] = [];
  const queue = [id];
  while (queue.length) {
    const current = queue.shift()!;
    toUpdate.push(current);
    const children = await db.tasks.where("parentId").equals(current).toArray();
    for (const child of children) queue.push(child.id);
  }
  await db.transaction("rw", db.tasks, async () => {
    for (const taskId of toUpdate) {
      await db.tasks.update(taskId, { archivedAt, updatedAt, syncStatus: "pending" });
    }
  });
  notifyLocalDataMutated();
  void logActivity({
    entityType: "task",
    entityId: id,
    action: archived ? "archived" : "restored",
    description: `${archived ? "Archived" : "Restored"} task`,
  });
}

export async function toggleTaskCompleted(id: string): Promise<void> {
  if (!db.isOpen()) await db.open();
  const task = await db.tasks.get(id);
  if (!task) return;
  const completed = !task.completed;
  const completedTime = now();
  await updateTask(id, {
    completed,
    status: completed ? "completed" : "active",
    completedAt: completed ? completedTime : null,
  });
  if (completed && task.recurrence && !task.parentId) {
    const nextDueRaw = nextAfterComplete(task.recurrence, completedTime, completedTime);
    if (nextDueRaw !== null) {
      const nextDay = new Date(nextDueRaw);
      nextDay.setHours(0, 0, 0, 0);
      const nextDueDate = nextDay.getTime();
      const dup = await db.tasks
        .filter(
          (t) =>
            !t.completed &&
            !t.archivedAt &&
            t.parentId === null &&
            t.title === task.title &&
            t.dueDate === nextDueDate &&
            t.recurrence?.freq === task.recurrence?.freq
        )
        .first();
      if (!dup) {
        await createTask({
          listId: task.listId,
          title: task.title,
          notes: task.notes,
          dueDate: nextDueDate,
          dueTime: task.dueTime ?? null,
          recurrence: task.recurrence,
          starred: task.starred,
          priority: task.priority ?? null,
          tags: [...task.tags],
          order: task.order,
        });
      }
    }
  }
  void logActivity({
    entityType: "task",
    entityId: id,
    action: "status_changed",
    description: `${completed ? "Completed" : "Reopened"} task "${task.title}"`,
  });
}

export async function deleteTask(id: string): Promise<void> {
  if (!db.isOpen()) await db.open();
  const toDelete: string[] = [];
  const queue = [id];
  while (queue.length) {
    const current = queue.shift()!;
    toDelete.push(current);
    const children = await db.tasks.where("parentId").equals(current).toArray();
    for (const child of children) queue.push(child.id);
  }
  await db.transaction("rw", db.tasks, async () => {
    for (const taskId of toDelete) await db.tasks.delete(taskId);
  });
  notifyLocalDataMutated();
  void logActivity({ entityType: "task", entityId: id, action: "deleted", description: "Task deleted" });
}

export async function moveTask(taskId: string, changes: { listId?: string | null; parentId?: string | null }): Promise<void> {
  if (!db.isOpen()) await db.open();
  const updates: Partial<Task> = { updatedAt: now(), syncStatus: "pending" };
  if (changes.listId !== undefined) updates.listId = changes.listId;
  if (changes.parentId !== undefined) updates.parentId = changes.parentId;
  await db.tasks.update(taskId, updates);
  notifyLocalDataMutated();
}

export async function reorderTasks(orderedIds: string[]): Promise<void> {
  if (!db.isOpen()) await db.open();
  await db.transaction("rw", db.tasks, async () => {
    for (const [index, id] of orderedIds.entries()) {
      await db.tasks.update(id, { order: index, updatedAt: now(), syncStatus: "pending" });
    }
  });
  notifyLocalDataMutated();
}

/** Build a nested task tree for a task list (roots = parentId === null). */
export async function getTaskTree(
  listId: string,
  options?: { includeArchived?: boolean }
): Promise<TaskNode[]> {
  if (!db.isOpen()) await db.open();
  const raw = await db.tasks.where("listId").equals(listId).toArray();
  const all = options?.includeArchived ? raw : raw.filter((t) => !isTaskArchived(t));
  const byId = new Map<string, TaskNode>();
  const roots: TaskNode[] = [];
  for (const task of all) {
    byId.set(task.id, { task, children: [] });
  }
  for (const task of all) {
    const node = byId.get(task.id)!;
    if (task.parentId && byId.has(task.parentId)) {
      byId.get(task.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const sort = (nodes: TaskNode[]) => {
    nodes.sort((a, b) => a.task.order - b.task.order || a.task.createdAt - b.task.createdAt);
    for (const n of nodes) sort(n.children);
  };
  sort(roots);
  return roots;
}

export async function listAllTasks(options?: { includeArchived?: boolean }): Promise<Task[]> {
  if (!db.isOpen()) await db.open();
  const rows = await db.tasks.toArray();
  return options?.includeArchived ? rows : rows.filter((t) => !isTaskArchived(t));
}

export async function listAllActiveTasks(): Promise<Task[]> {
  if (!db.isOpen()) await db.open();
  return db.tasks.filter((t) => !t.completed && !isTaskArchived(t)).toArray();
}

export async function restoreTask(task: Task): Promise<void> {
  if (!db.isOpen()) await db.open();
  await db.tasks.put({ ...task, updatedAt: now(), syncStatus: "pending" });
  notifyLocalDataMutated();
}

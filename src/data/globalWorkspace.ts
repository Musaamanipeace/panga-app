// src/data/globalWorkspace.ts
// Cross-workspace ("God workspace") aggregation and owning-workspace CRUD helpers
// used when Main (Global) is active and additional workspaces exist.

import {
  getMediaItem,
  loadMediaPreviewBlob,
  pruneMediaBlobCacheInDb,
  updateMediaItem,
  deleteMediaItem,
  uploadMediaItemToDrive,
} from "./media";
import { CLIPBOARD_CATEGORY, clipTitle, removeClip } from "./clips";
import { registerDeferredDriveDelete, withHistory } from "./historyCore";
import {
  isTaskArchived,
  isTaskListArchived,
  migrateLegacyAccountVocabToMain,
  readWorkspaceTablesForSearch,
  runInWorkspaceDb,
  toggleTaskCompletionInWorkspace,
  type ActivityLog,
  type Link,
  type LinkFolder,
  type MediaItem,
  type Note,
  type NoteFolder,
  type PangaDB,
  type Resource,
  type SavedList,
  type SavedListItem,
  type Task,
  type TaskPriority,
  type ThoughtEntry,
  type VocabEntry,
  type WorkspaceSearchTables,
} from "./db";
import {
  deleteVocabEntry,
  retryVocabDefinition,
  saveVocabWord,
  syncPendingVocabMeaningsWithState,
  updateVocabEntry,
} from "./pangaApps";
import { createLink, deleteLink, updateLink } from "./links";
import { createLinkFolder, updateLinkFolder } from "./linkFolders";
import {
  addSavedListItem,
  createSavedList,
  deleteSavedList,
  deleteSavedListItem,
  renameSavedList,
  updateSavedListItem,
} from "./lists";
import { createNote, deleteNote, updateNote } from "./notes";
import { createNoteFolder, updateNoteFolder } from "./noteFolders";
import {
  isReminderOpen,
  listReminders,
  listRemindersForTaskIds,
  viewOf,
} from "./reminders";
import { accountDb, ensureAccountDbReady } from "./accountDb";
import { archiveTaskList, deleteTaskList, renameTaskList } from "./taskLists";
import {
  addSubtask,
  archiveTask,
  createTask,
  deleteTask,
  getTaskTree,
  normalizeTaskPriority,
  updateTask,
  type TaskNode,
} from "./tasks";
import { addThought, deleteThought, updateThought } from "./thoughts";
import { newId, now } from "./utils";
import {
  DEFAULT_WORKSPACE_ID,
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  getWorkspaceById,
  listActiveWorkspaces,
  listDescendantWorkspaceIds,
  type WorkspaceInfo,
} from "./workspaceState";
import { getDriveAccessToken } from "../sync/googleAuth";
import {
  deleteMediaFileFromDrive,
  downloadMediaBlobFromDrive,
  migrateLegacyDriveMediaFilesToWorkspaceFolders,
  uploadMediaFileToDrive,
} from "../sync/googleDriveMedia";

export { toggleTaskCompletionInWorkspace };

export interface GlobalWorkspaceGroup {
  workspace: WorkspaceInfo;
  label: string;
  isMain: boolean;
  tables: WorkspaceSearchTables;
}

export interface GlobalWorkspaceTotals {
  workspaces: number;
  openTasks: number;
  completedTasks: number;
  taskLists: number;
  notes: number;
  links: number;
  clips: number;
  media: number;
  resources: number;
  thoughts: number;
  openReminders: number;
  dueTodayReminders: number;
  overdueReminders: number;
}

export interface GlobalWorkspaceSnapshot {
  groups: GlobalWorkspaceGroup[];
  totals: GlobalWorkspaceTotals;
}

/**
 * Returns the workspaces aggregated for the active view:
 * - In Global (`main`), returns all active workspaces.
 * - In a parent workspace with sub-workspaces, returns that parent + all descendants.
 * - In a leaf workspace, returns just that workspace.
 */
export function getScopedAggregateWorkspaces(): WorkspaceInfo[] {
  const activeId = getActiveWorkspaceId();
  const allActive = listActiveWorkspaces();
  if (activeId === DEFAULT_WORKSPACE_ID) return allActive;
  const descendants = new Set(listDescendantWorkspaceIds(activeId, true));
  if (descendants.size === 0) return allActive.filter((w) => w.id === activeId);
  return allActive.filter((w) => w.id === activeId || descendants.has(w.id));
}

/** True when Main (Global) is active with other workspaces, OR when the active workspace has sub-workspaces. */
export function isGodWorkspaceMode(): boolean {
  const activeId = getActiveWorkspaceId();
  if (activeId === DEFAULT_WORKSPACE_ID) return listActiveWorkspaces().length > 1;
  return listDescendantWorkspaceIds(activeId, true).length > 0;
}

export async function collectGlobalWorkspaceSnapshot(
  nowMs = Date.now(),
  options?: { allWorkspaces?: boolean }
): Promise<GlobalWorkspaceSnapshot> {
  const activeId = getActiveWorkspaceId();
  const allActive = listActiveWorkspaces();
  const isFullGlobal = Boolean(options?.allWorkspaces) || activeId === DEFAULT_WORKSPACE_ID;
  const targetWorkspaces = isFullGlobal ? allActive : getScopedAggregateWorkspaces();
  const targetIds = new Set(targetWorkspaces.map((w) => w.id));
  const [groupRows, openReminders] = await Promise.all([
    Promise.all(
      targetWorkspaces.map(async (workspace) => ({
        workspace,
        label: formatWorkspaceLabel(workspace, allActive),
        isMain: isFullGlobal ? workspace.id === DEFAULT_WORKSPACE_ID : workspace.id === activeId,
        tables: await readWorkspaceTablesForSearch(workspace.id),
      }))
    ),
    listReminders().then((rows) =>
      rows.filter((r) => {
        if (!isReminderOpen(r)) return false;
        if (isFullGlobal) return true;
        return targetIds.has(r.workspaceId || DEFAULT_WORKSPACE_ID);
      })
    ),
  ]);

  let openTasks = 0;
  let completedTasks = 0;
  let taskLists = 0;
  let notes = 0;
  let links = 0;
  let clips = 0;
  let media = 0;
  let thoughts = 0;

  for (const g of groupRows) {
    const archivedListIds = new Set(g.tables.taskLists.filter(isTaskListArchived).map((l) => l.id));
    const activeTasks = g.tables.tasks.filter((t) => !isTaskArchived(t, archivedListIds));
    openTasks += activeTasks.filter((t) => !t.completed).length;
    completedTasks += activeTasks.filter((t) => t.completed).length;
    taskLists += g.tables.taskLists.filter((l) => !isTaskListArchived(l)).length;
    notes += g.tables.notes.length;
    links += g.tables.links.length;
    clips += g.tables.clips.length;
    media += g.tables.mediaItems.length;
    thoughts += g.tables.thoughts.length;
  }

  const dueTodayReminders = openReminders.filter((r) => viewOf(r, nowMs) === "today").length;
  const overdueReminders = openReminders.filter((r) => viewOf(r, nowMs) === "overdue").length;

  return {
    groups: groupRows,
    totals: {
      workspaces: groupRows.length,
      openTasks,
      completedTasks,
      taskLists,
      notes,
      links,
      clips,
      media,
      resources: links + clips + media,
      thoughts,
      openReminders: openReminders.length,
      dueTodayReminders,
      overdueReminders,
    },
  };
}

function buildTaskTreeFromList(all: Task[]): TaskNode[] {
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

export async function getTaskTreeInWorkspace(
  workspaceId: string,
  listId: string,
  options?: { includeArchived?: boolean }
): Promise<TaskNode[]> {
  if (workspaceId === getActiveWorkspaceId()) {
    return getTaskTree(listId, options);
  }
  const rows = await runInWorkspaceDb(workspaceId, async (conn) =>
    conn.tasks.where("listId").equals(listId).toArray()
  );
  if (!rows) return [];
  const visible = options?.includeArchived ? rows : rows.filter((t) => !isTaskArchived(t));
  return buildTaskTreeFromList(visible);
}

export async function createTaskInWorkspace(
  workspaceId: string,
  input: {
    listId?: string | null;
    parentId?: string | null;
    title: string;
    notes?: string;
    dueDate?: number | null;
    dueTime?: string | null;
    recurrence?: Task["recurrence"];
    starred?: boolean;
    priority?: TaskPriority | null;
    archivedAt?: number | null;
    tags?: string[];
  }
): Promise<Task | null> {
  if (workspaceId === getActiveWorkspaceId()) {
    return createTask(input);
  }
  return runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const t = now();
      const siblings = input.parentId
        ? await conn.tasks.where("parentId").equals(input.parentId).toArray()
        : input.listId
          ? await conn.tasks
              .where("listId")
              .equals(input.listId)
              .and((task) => task.parentId === null)
              .toArray()
          : await conn.tasks
              .filter((task) => task.listId === null && task.parentId === null)
              .toArray();
      const order = siblings.length ? Math.max(...siblings.map((s) => s.order)) + 1 : 0;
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
      await conn.tasks.add(task);
      return task;
    },
    { mutate: true, ensureExists: true }
  );
}

export async function addSubtaskInWorkspace(
  workspaceId: string,
  parentId: string,
  title: string
): Promise<Task | null> {
  if (workspaceId === getActiveWorkspaceId()) {
    return addSubtask(parentId, title);
  }
  const parent = await runInWorkspaceDb(workspaceId, (conn) => conn.tasks.get(parentId));
  if (!parent) return null;
  return createTaskInWorkspace(workspaceId, { listId: parent.listId, parentId, title });
}

export async function updateTaskInWorkspace(
  workspaceId: string,
  taskId: string,
  changes: Partial<Pick<Task, "listId" | "title" | "notes" | "status" | "completed" | "dueDate" | "dueTime" | "recurrence" | "starred" | "priority" | "priorityRank" | "archivedAt" | "tags" | "completedAt">>
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await updateTask(taskId, changes);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const updatedAt = now();
      const next: Partial<Task> & { updatedAt: number; syncStatus: "pending" } = {
        ...changes,
        updatedAt,
        syncStatus: "pending",
      };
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
      await conn.tasks.update(taskId, next);
      if (next.completed === true) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("panga-tutorial-action", { detail: { action: "task_completed" } })
          );
        }
      }
    },
    { mutate: true }
  );
}

export async function archiveTaskInWorkspace(
  workspaceId: string,
  taskId: string,
  archived = true
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await archiveTask(taskId, archived);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const updatedAt = now();
      const archivedAt = archived ? updatedAt : null;
      const toUpdate: string[] = [];
      const queue = [taskId];
      while (queue.length) {
        const current = queue.shift()!;
        toUpdate.push(current);
        const children = await conn.tasks.where("parentId").equals(current).toArray();
        for (const child of children) queue.push(child.id);
      }
      await conn.transaction("rw", conn.tasks, async () => {
        for (const id of toUpdate) {
          await conn.tasks.update(id, { archivedAt, updatedAt, syncStatus: "pending" });
        }
      });
    },
    { mutate: true }
  );
}

export async function archiveTaskListInWorkspace(
  workspaceId: string,
  listId: string,
  archived = true
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await archiveTaskList(listId, archived);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.taskLists.update(listId, {
        archivedAt: archived ? now() : null,
        updatedAt: now(),
        syncStatus: "pending",
      });
    },
    { mutate: true }
  );
}

export async function deleteTaskInWorkspace(workspaceId: string, taskId: string): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await deleteTask(taskId);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const toDelete: string[] = [];
      const queue = [taskId];
      while (queue.length) {
        const current = queue.shift()!;
        toDelete.push(current);
        const children = await conn.tasks.where("parentId").equals(current).toArray();
        for (const child of children) queue.push(child.id);
      }
      await conn.transaction("rw", conn.tasks, async () => {
        for (const id of toDelete) await conn.tasks.delete(id);
      });
    },
    { mutate: true }
  );
}

/**
 * Deletes a task, all descendant subtasks in its owning workspace (active or non-active),
 * and any linked account-level reminders inside a single undoable history group.
 */
export async function deleteTaskWithRemindersInWorkspace(
  workspaceId: string,
  taskId: string,
  labelTitle?: string
): Promise<{ deletedSubtaskCount: number; deletedReminderCount: number }> {
  const collectedIds: string[] = [];
  await runInWorkspaceDb(workspaceId, async (conn) => {
    const queue = [taskId];
    const seen = new Set<string>();
    while (queue.length) {
      const current = queue.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);
      collectedIds.push(current);
      const children = await conn.tasks.where("parentId").equals(current).toArray();
      for (const child of children) queue.push(child.id);
    }
  });

  const targetIds = collectedIds.length > 0 ? collectedIds : [taskId];
  const deletedSubtaskCount = Math.max(0, targetIds.length - 1);
  const linkedReminders = await listRemindersForTaskIds(targetIds);
  const historyLabel = labelTitle ? `delete task "${labelTitle}"` : "delete task";

  await withHistory(historyLabel, async () => {
    await deleteTaskInWorkspace(workspaceId, taskId);
    if (linkedReminders.length > 0) {
      await ensureAccountDbReady();
      await accountDb.transaction("rw", accountDb.reminders, async () => {
        for (const r of linkedReminders) {
          await accountDb.reminders.delete(r.id);
        }
      });
    }
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-data-updated"));
  }

  return {
    deletedSubtaskCount,
    deletedReminderCount: linkedReminders.length,
  };
}

export async function renameTaskListInWorkspace(
  workspaceId: string,
  listId: string,
  title: string
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await renameTaskList(listId, title);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.taskLists.update(listId, {
        title: title.trim(),
        updatedAt: now(),
        syncStatus: "pending",
      });
    },
    { mutate: true }
  );
}

export async function deleteTaskListInWorkspace(workspaceId: string, listId: string): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await deleteTaskList(listId);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const tasks = await conn.tasks.where("listId").equals(listId).toArray();
      await conn.transaction("rw", [conn.tasks, conn.taskLists], async () => {
        for (const task of tasks) await conn.tasks.delete(task.id);
        await conn.taskLists.delete(listId);
      });
    },
    { mutate: true }
  );
}

export async function updateNoteInWorkspace(
  workspaceId: string,
  noteId: string,
  changes: Partial<Pick<Note, "title" | "body" | "tags" | "folderId">>
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await updateNote(noteId, changes);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.notes.update(noteId, {
        ...changes,
        updatedAt: now(),
        syncStatus: "pending",
      });
    },
    { mutate: true }
  );
}

export async function deleteNoteInWorkspace(workspaceId: string, noteId: string): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await deleteNote(noteId);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.notes.delete(noteId);
    },
    { mutate: true }
  );
}

export async function updateLinkInWorkspace(
  workspaceId: string,
  linkId: string,
  changes: Partial<Pick<Link, "title" | "url" | "notes" | "tags" | "folderId">>
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await updateLink(linkId, changes);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.links.update(linkId, {
        ...changes,
        updatedAt: now(),
        syncStatus: "pending",
      });
    },
    { mutate: true }
  );
}

export async function deleteLinkInWorkspace(workspaceId: string, linkId: string): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await deleteLink(linkId);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.links.delete(linkId);
    },
    { mutate: true }
  );
}

export async function createLinkInWorkspace(
  workspaceId: string,
  input: { folderId: string | null; title: string; url: string; notes?: string; tags?: string[] }
): Promise<Link | null> {
  if (workspaceId === getActiveWorkspaceId()) {
    return createLink(input);
  }
  return runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const t = now();
      const siblings = input.folderId
        ? await conn.links.where("folderId").equals(input.folderId).toArray()
        : await conn.links.filter((l) => l.folderId === null).toArray();
      const order = siblings.length ? Math.max(...siblings.map((l) => l.order)) + 1 : 0;
      const link: Link = {
        id: newId(),
        folderId: input.folderId ?? null,
        title: input.title.trim(),
        url: input.url.trim(),
        notes: input.notes ?? undefined,
        tags: input.tags ?? [],
        order,
        createdAt: t,
        updatedAt: t,
        syncStatus: "pending",
      };
      await conn.links.add(link);
      return link;
    },
    { mutate: true, ensureExists: true }
  );
}

export async function createNoteFolderInWorkspace(
  workspaceId: string,
  input: { title: string; parentFolderId?: string | null }
): Promise<NoteFolder | null> {
  if (workspaceId === getActiveWorkspaceId()) {
    return createNoteFolder(input);
  }
  return runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const t = now();
      const folders = await conn.noteFolders.toArray();
      const order = folders.length ? Math.max(...folders.map((f) => f.order)) + 1 : 0;
      const folder: NoteFolder = {
        id: newId(),
        parentFolderId: input.parentFolderId ?? null,
        title: input.title.trim(),
        order,
        createdAt: t,
        updatedAt: t,
        syncStatus: "pending",
      };
      await conn.noteFolders.add(folder);
      return folder;
    },
    { mutate: true, ensureExists: true }
  );
}

export async function updateNoteFolderInWorkspace(
  workspaceId: string,
  folderId: string,
  changes: Partial<Pick<NoteFolder, "title" | "order" | "parentFolderId">>
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await updateNoteFolder(folderId, changes);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const nextChanges =
        typeof changes.title === "string" ? { ...changes, title: changes.title.trim() } : changes;
      await conn.noteFolders.update(folderId, {
        ...nextChanges,
        updatedAt: now(),
        syncStatus: "pending",
      });
    },
    { mutate: true }
  );
}

export async function createLinkFolderInWorkspace(
  workspaceId: string,
  input: { title: string; parentFolderId?: string | null }
): Promise<LinkFolder | null> {
  if (workspaceId === getActiveWorkspaceId()) {
    return createLinkFolder(input);
  }
  return runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const t = now();
      const folders = await conn.linkFolders.toArray();
      const order = folders.length ? Math.max(...folders.map((f) => f.order)) + 1 : 0;
      const folder: LinkFolder = {
        id: newId(),
        parentFolderId: input.parentFolderId ?? null,
        title: input.title.trim(),
        order,
        createdAt: t,
        updatedAt: t,
        syncStatus: "pending",
      };
      await conn.linkFolders.add(folder);
      return folder;
    },
    { mutate: true, ensureExists: true }
  );
}

export async function updateLinkFolderInWorkspace(
  workspaceId: string,
  folderId: string,
  changes: Partial<Pick<LinkFolder, "title" | "order" | "parentFolderId">>
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await updateLinkFolder(folderId, changes);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const nextChanges =
        typeof changes.title === "string" ? { ...changes, title: changes.title.trim() } : changes;
      await conn.linkFolders.update(folderId, {
        ...nextChanges,
        updatedAt: now(),
        syncStatus: "pending",
      });
    },
    { mutate: true }
  );
}

export async function removeClipInWorkspace(workspaceId: string, clipId: string): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await removeClip(clipId);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.resources.delete(clipId);
    },
    { mutate: true, extraEvent: "panga-clips-updated" }
  );
}

export async function saveClipAsNoteInWorkspace(
  workspaceId: string,
  clip: Pick<Resource, "title" | "body">
): Promise<Note | null> {
  const title = clip.title || clipTitle(clip.body ?? "") || "Clip note";
  const body = clip.body ?? "";
  if (workspaceId === getActiveWorkspaceId()) {
    return createNote({ folderId: null, title, body });
  }
  return runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const t = now();
      const note: Note = {
        id: newId(),
        folderId: null,
        title: title.trim(),
        body,
        tags: [],
        createdAt: t,
        updatedAt: t,
        syncStatus: "pending",
      };
      await conn.notes.add(note);
      return note;
    },
    { mutate: true, ensureExists: true }
  );
}

export async function updateClipInWorkspace(
  workspaceId: string,
  clipId: string,
  changes: { title?: string; body?: string }
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    const { updateClip } = await import("./clips");
    await updateClip(clipId, changes);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const current = await conn.resources.get(clipId);
      if (!current) return;
      const nextBody = changes.body !== undefined ? changes.body.trim() : (current.body ?? "");
      if (!nextBody) return;
      const rawTitle = changes.title !== undefined ? changes.title.trim() : current.title;
      const hasCustom = Boolean(
        changes.title !== undefined
          ? rawTitle && rawTitle !== clipTitle(nextBody)
          : current.customFields?.customTitle === "1"
      );
      const nextTitle = rawTitle || clipTitle(nextBody);
      const nextCustomFields = { ...(current.customFields ?? {}) };
      if (hasCustom) nextCustomFields.customTitle = "1";
      else delete nextCustomFields.customTitle;

      await conn.resources.update(clipId, {
        title: nextTitle,
        body: nextBody,
        customFields: nextCustomFields,
        updatedAt: now(),
        syncStatus: "pending",
      });
    },
    { mutate: true, extraEvent: "panga-clips-updated" }
  );
}

export async function saveClipAsTaskInWorkspace(
  workspaceId: string,
  clip: Pick<Resource, "title" | "body">
): Promise<Task | null> {
  const title = clip.title?.trim() || clipTitle(clip.body ?? "") || "Clip task";
  if (workspaceId === getActiveWorkspaceId()) {
    return createTask({ listId: null, title });
  }
  return createTaskInWorkspace(workspaceId, { listId: null, title });
}

async function readBlobFromConn(conn: PangaDB, id: string): Promise<Blob | null> {
  const row = await conn.mediaBlobs.get(id);
  if (!row) return null;
  let blob: Blob | null = null;
  if (typeof Blob !== "undefined" && row.blob instanceof Blob) {
    blob = row.blob;
  } else if (row.bytes && typeof Blob !== "undefined") {
    blob = new Blob([new Uint8Array(row.bytes)], {
      type: row.mimeType || "application/octet-stream",
    });
  }
  if (blob) {
    void conn.mediaBlobs.update(id, { updatedAt: now() }).catch(() => {});
  }
  return blob;
}

async function cacheBlobInConn(conn: PangaDB, id: string, blob: Blob, mimeType?: string): Promise<void> {
  const resolvedMime = mimeType || blob.type || "application/octet-stream";
  const readBytes = async (): Promise<Uint8Array | undefined> => {
    try {
      if (typeof blob.arrayBuffer === "function") {
        return new Uint8Array(await blob.arrayBuffer());
      }
      if (typeof FileReader !== "undefined") {
        const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error ?? new Error("Could not read blob bytes."));
          reader.readAsArrayBuffer(blob);
        });
        return new Uint8Array(buf);
      }
    } catch {
      return undefined;
    }
    return undefined;
  };
  let initialBytes: Uint8Array | undefined;
  try {
    if (typeof structuredClone !== "function" || typeof Blob === "undefined") {
      initialBytes = await readBytes();
    } else {
      const cloned = structuredClone(new Blob(["ok"], { type: "text/plain" }));
      if (!(cloned instanceof Blob) || typeof cloned.slice !== "function") {
        initialBytes = await readBytes();
      }
    }
  } catch {
    initialBytes = await readBytes();
  }
  const timestamp = now();
  try {
    await conn.mediaBlobs.put({
      id,
      mimeType: resolvedMime,
      size: blob.size,
      blob,
      ...(initialBytes ? { bytes: initialBytes } : {}),
      updatedAt: timestamp,
    });
  } catch (err) {
    const fallbackBytes = initialBytes ?? (await readBytes());
    if (!fallbackBytes) throw err;
    await conn.mediaBlobs.put({
      id,
      mimeType: resolvedMime,
      size: fallbackBytes.byteLength || blob.size,
      bytes: fallbackBytes,
      updatedAt: timestamp,
    });
  }
  await pruneMediaBlobCacheInDb(conn);
}

export async function loadMediaPreviewBlobInWorkspace(
  workspaceId: string,
  item: MediaItem,
  explicitToken?: string | null
): Promise<{ blob: Blob; source: "cache" | "drive" } | null> {
  if (workspaceId === getActiveWorkspaceId()) {
    return loadMediaPreviewBlob(item, explicitToken);
  }
  const cached = await runInWorkspaceDb(workspaceId, (conn) => readBlobFromConn(conn, item.id));
  if (cached) return { blob: cached, source: "cache" };

  if (!item.driveFileId) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  const token = explicitToken ?? (await getDriveAccessToken());
  if (!token) return null;

  const blob = await downloadMediaBlobFromDrive(token, item.driveFileId);
  await runInWorkspaceDb(
    workspaceId,
    (conn) => cacheBlobInConn(conn, item.id, blob, item.mimeType),
    { ensureExists: true }
  );
  return { blob, source: "drive" };
}

export async function updateMediaItemInWorkspace(
  workspaceId: string,
  id: string,
  changes: Partial<Pick<MediaItem, "title" | "notes" | "tags">>
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await updateMediaItem(id, changes);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.mediaItems.update(id, {
        ...changes,
        updatedAt: now(),
        syncStatus: "pending",
      });
    },
    { mutate: true }
  );
}

export async function deleteMediaItemInWorkspace(
  workspaceId: string,
  id: string,
  opts?: { deleteFromDrive?: boolean; token?: string | null }
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await deleteMediaItem(id, opts);
    return;
  }
  await withHistory("delete media item", async () => {
    await runInWorkspaceDb(
      workspaceId,
      async (conn) => {
        const existing = await conn.mediaItems.get(id);
        await conn.mediaItems.delete(id);
        await conn.mediaBlobs.delete(id);
        if (opts?.deleteFromDrive && existing?.driveFileId) {
          const driveFileId = existing.driveFileId;
          const explicitToken = opts.token ?? null;
          registerDeferredDriveDelete(async () => {
            const token = explicitToken ?? (await getDriveAccessToken());
            if (token) {
              await deleteMediaFileFromDrive(token, driveFileId).catch(() => {});
            }
          });
        }
      },
      { mutate: true }
    );
  });
}

export async function uploadMediaItemToDriveInWorkspace(
  workspaceId: string,
  id: string,
  explicitToken?: string | null
): Promise<MediaItem | null> {
  if (workspaceId === getActiveWorkspaceId()) {
    return uploadMediaItemToDrive(id, explicitToken);
  }
  const item = await runInWorkspaceDb(workspaceId, (conn) => conn.mediaItems.get(id));
  if (!item) return null;
  const cachedBlob = await runInWorkspaceDb(workspaceId, (conn) => readBlobFromConn(conn, id));
  if (!cachedBlob) {
    await runInWorkspaceDb(
      workspaceId,
      async (conn) => {
        await conn.mediaItems.update(id, {
          uploadStatus: "error",
          uploadError: "Local file preview expired before uploading to Google Drive.",
          updatedAt: now(),
        });
      },
      { mutate: true }
    );
    return null;
  }
  const token = explicitToken ?? (await getDriveAccessToken());
  if (!token) return item;

  try {
    const workspaceName = getWorkspaceById(workspaceId)?.name ?? "Global";
    const uploaded = await uploadMediaFileToDrive(token, cachedBlob, item.fileName, item.mimeType, {
      resumeKey: item.id,
      workspaceId,
      workspaceName,
    });
    const updated = await runInWorkspaceDb(
      workspaceId,
      async (conn) => {
        await conn.mediaItems.update(id, {
          driveFileId: uploaded.driveFileId,
          driveUrl: uploaded.driveUrl,
          driveRoute: uploaded.driveRoute,
          mimeType: uploaded.mimeType,
          size: uploaded.size,
          uploadStatus: "uploaded",
          uploadError: null,
          updatedAt: now(),
          syncStatus: "pending",
        });
        return conn.mediaItems.get(id);
      },
      { mutate: true }
    );
    return updated ?? null;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Could not upload to Google Drive.";
    await runInWorkspaceDb(
      workspaceId,
      async (conn) => {
        await conn.mediaItems.update(id, {
          uploadStatus: "error",
          uploadError: msg,
          updatedAt: now(),
        });
      },
      { mutate: true }
    );
    throw err;
  }
}

const DRIVE_MEDIA_FOLDER_MIGRATION_KEY = "panga_media_ws_folders_migrated_v1";

/**
 * One-time idempotent migration that moves existing Drive media files from
 * panga/media into their owning workspace subfolders without deleting anything.
 */
export async function migrateExistingDriveMediaToWorkspaceFolders(
  explicitToken?: string | null
): Promise<number> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
  try {
    if (typeof window !== "undefined" && window.localStorage?.getItem(DRIVE_MEDIA_FOLDER_MIGRATION_KEY) === "1") {
      return 0;
    }
  } catch {
    // ignore storage errors
  }
  const token = explicitToken ?? (await getDriveAccessToken());
  if (!token) return 0;

  const snap = await collectGlobalWorkspaceSnapshot(Date.now(), { allWorkspaces: true });
  const payload = snap.groups.map((g) => ({
    workspaceId: g.workspace.id,
    workspaceName: g.workspace.name,
    items: g.tables.mediaItems
      .filter((m) => Boolean(m.driveFileId))
      .map((m) => ({ id: m.id, driveFileId: m.driveFileId, fileName: m.fileName })),
  }));

  const moved = await migrateLegacyDriveMediaFilesToWorkspaceFolders(token, payload);
  for (const m of moved) {
    await runInWorkspaceDb(
      m.workspaceId,
      async (conn) => {
        await conn.mediaItems.update(m.itemId, {
          driveRoute: m.driveRoute,
          updatedAt: now(),
          syncStatus: "pending",
        });
      },
      { mutate: true }
    );
  }
  try {
    if (typeof window !== "undefined") {
      window.localStorage?.setItem(DRIVE_MEDIA_FOLDER_MIGRATION_KEY, "1");
    }
  } catch {
    // ignore storage errors
  }
  return moved.length;
}

export async function uploadPendingMediaToDriveAcrossWorkspaces(
  explicitToken?: string | null
): Promise<{ uploaded: number; failed: number }> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { uploaded: 0, failed: 0 };
  }
  const token = explicitToken ?? (await getDriveAccessToken());
  if (!token) return { uploaded: 0, failed: 0 };

  let uploaded = 0;
  let failed = 0;
  for (const ws of listActiveWorkspaces()) {
    const pending = await runInWorkspaceDb(ws.id, async (conn) => {
      const items = await conn.mediaItems.filter((m) => m.uploadStatus !== "uploaded").toArray();
      const withCache: MediaItem[] = [];
      for (const it of items) {
        const blob = await conn.mediaBlobs.get(it.id);
        if (blob?.blob || blob?.bytes) withCache.push(it);
      }
      return withCache;
    });
    if (!pending) continue;
    for (const item of pending) {
      try {
        await uploadMediaItemToDriveInWorkspace(ws.id, item.id, token);
        uploaded++;
      } catch {
        failed++;
      }
    }
  }
  return { uploaded, failed };
}

export interface GlobalThoughtEntry {
  thought: ThoughtEntry;
  workspaceId: string;
  workspaceLabel: string;
  isMain: boolean;
}

export interface GlobalSavedListGroup {
  workspace: WorkspaceInfo;
  label: string;
  isMain: boolean;
  lists: SavedList[];
  items: SavedListItem[];
}

export interface GlobalActivityEntry {
  entry: ActivityLog;
  workspaceId: string;
  workspaceLabel: string;
  isMain: boolean;
}

export async function collectGlobalThoughts(limit = 160): Promise<GlobalThoughtEntry[]> {
  const activeId = getActiveWorkspaceId();
  const allActive = listActiveWorkspaces();
  const targetWorkspaces = getScopedAggregateWorkspaces();
  const perWorkspace = await Promise.all(
    targetWorkspaces.map(async (ws) => {
      const rows = await runInWorkspaceDb(ws.id, (conn) =>
        conn.trainOfThought.orderBy("createdAt").reverse().limit(limit).toArray()
      );
      const label = formatWorkspaceLabel(ws, allActive);
      return (rows ?? []).map((thought) => ({
        thought,
        workspaceId: ws.id,
        workspaceLabel: label,
        isMain: activeId === DEFAULT_WORKSPACE_ID ? ws.id === DEFAULT_WORKSPACE_ID : ws.id === activeId,
      }));
    })
  );
  return perWorkspace
    .flat()
    .sort((a, b) => b.thought.createdAt - a.thought.createdAt)
    .slice(0, limit);
}

export async function addThoughtInWorkspace(
  workspaceId: string,
  text: string,
  projectContext: string | null = null
): Promise<ThoughtEntry | null> {
  if (workspaceId === getActiveWorkspaceId()) {
    return addThought(text, projectContext);
  }
  const clean = text.trim();
  if (!clean) return null;
  return runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const t = Date.now();
      const entry: ThoughtEntry = {
        id: newId(),
        text: clean,
        projectContext,
        createdAt: t,
        updatedAt: t,
      };
      await conn.trainOfThought.add(entry);
      return entry;
    },
    { mutate: true, ensureExists: true }
  );
}

export async function updateThoughtInWorkspace(
  workspaceId: string,
  thoughtId: string,
  changes: Partial<Pick<ThoughtEntry, "text" | "taskId" | "noteId" | "starred">>
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await updateThought(thoughtId, changes);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const next: Partial<ThoughtEntry> & { updatedAt: number } = {
        ...changes,
        updatedAt: Date.now(),
      };
      if (changes.text !== undefined) {
        const trimmed = changes.text.trim();
        if (!trimmed) return;
        next.text = trimmed;
      }
      await conn.trainOfThought.update(thoughtId, next);
    },
    { mutate: true }
  );
}

export async function deleteThoughtInWorkspace(workspaceId: string, thoughtId: string): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await deleteThought(thoughtId);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.trainOfThought.delete(thoughtId);
    },
    { mutate: true }
  );
}

export async function collectGlobalSavedLists(): Promise<GlobalSavedListGroup[]> {
  const activeId = getActiveWorkspaceId();
  const allActive = listActiveWorkspaces();
  const targetWorkspaces = getScopedAggregateWorkspaces();
  const groups = await Promise.all(
    targetWorkspaces.map(async (ws) => {
      const tables = await readWorkspaceTablesForSearch(ws.id);
      const lists = [...tables.lists].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
      const items = [...tables.listItems].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
      return {
        workspace: ws,
        label: formatWorkspaceLabel(ws, allActive),
        isMain: activeId === DEFAULT_WORKSPACE_ID ? ws.id === DEFAULT_WORKSPACE_ID : ws.id === activeId,
        lists,
        items,
      };
    })
  );
  return groups;
}

export async function createSavedListInWorkspace(
  workspaceId: string,
  input: { title: string; order?: number }
): Promise<SavedList | null> {
  if (workspaceId === getActiveWorkspaceId()) {
    return createSavedList(input);
  }
  const clean = input.title.trim();
  if (!clean) throw new Error("List title cannot be empty.");
  return runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const t = now();
      const existing = await conn.lists.toArray();
      const order = input.order ?? (existing.length ? Math.max(...existing.map((l) => l.order)) + 1 : 0);
      const list: SavedList = {
        id: newId(),
        title: clean,
        order,
        createdAt: t,
        updatedAt: t,
        syncStatus: "pending",
      };
      await conn.lists.add(list);
      return list;
    },
    { mutate: true, ensureExists: true }
  );
}

export async function renameSavedListInWorkspace(
  workspaceId: string,
  listId: string,
  title: string
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await renameSavedList(listId, title);
    return;
  }
  const clean = title.trim();
  if (!clean) return;
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.lists.update(listId, { title: clean, updatedAt: now(), syncStatus: "pending" });
    },
    { mutate: true }
  );
}

export async function deleteSavedListInWorkspace(workspaceId: string, listId: string): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await deleteSavedList(listId);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const items = await conn.listItems.where("listId").equals(listId).toArray();
      await conn.transaction("rw", [conn.lists, conn.listItems], async () => {
        for (const item of items) await conn.listItems.delete(item.id);
        await conn.lists.delete(listId);
      });
    },
    { mutate: true }
  );
}

export async function addSavedListItemInWorkspace(
  workspaceId: string,
  input: { listId: string; text: string; title?: string; order?: number }
): Promise<SavedListItem | null> {
  if (workspaceId === getActiveWorkspaceId()) {
    return addSavedListItem(input);
  }
  const clean = input.text.trim();
  if (!clean) throw new Error("List item cannot be empty.");
  const cleanTitle = input.title?.trim();
  return runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const t = now();
      const siblings = await conn.listItems.where("listId").equals(input.listId).toArray();
      const order = input.order ?? (siblings.length ? Math.max(...siblings.map((i) => i.order)) + 1 : 0);
      const item: SavedListItem = {
        id: newId(),
        listId: input.listId,
        ...(cleanTitle ? { title: cleanTitle } : {}),
        text: clean,
        order,
        createdAt: t,
        updatedAt: t,
        syncStatus: "pending",
      };
      await conn.listItems.add(item);
      return item;
    },
    { mutate: true, ensureExists: true }
  );
}

export async function updateSavedListItemInWorkspace(
  workspaceId: string,
  itemId: string,
  changes: Partial<Pick<SavedListItem, "text" | "title" | "order">>
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await updateSavedListItem(itemId, changes);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const next: Partial<SavedListItem> = {
        ...(changes.order !== undefined ? { order: changes.order } : {}),
        updatedAt: now(),
        syncStatus: "pending",
      };
      if (changes.text !== undefined) {
        const cleanText = changes.text.trim();
        if (!cleanText) throw new Error("List item cannot be empty.");
        next.text = cleanText;
      }
      if (changes.title !== undefined) {
        const cleanTitle = changes.title.trim();
        next.title = cleanTitle || undefined;
      }
      await conn.listItems.update(itemId, next);
    },
    { mutate: true }
  );
}

export async function deleteSavedListItemInWorkspace(workspaceId: string, itemId: string): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    await deleteSavedListItem(itemId);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.listItems.delete(itemId);
    },
    { mutate: true }
  );
}

export async function collectGlobalActivityLog(
  limit = 100,
  workspaceFilterId?: string
): Promise<GlobalActivityEntry[]> {
  const allWorkspaces = listActiveWorkspaces();
  const targetWorkspaces =
    workspaceFilterId && workspaceFilterId !== "__all__"
      ? allWorkspaces.filter((w) => w.id === workspaceFilterId)
      : allWorkspaces;
  const rowsPerWs = await Promise.all(
    targetWorkspaces.map(async (ws) => {
      const logs = await runInWorkspaceDb(ws.id, (conn) =>
        conn.activityLog.orderBy("timestamp").reverse().limit(limit).toArray()
      );
      const label = formatWorkspaceLabel(ws, allWorkspaces);
      return (logs ?? []).map((entry) => ({
        entry,
        workspaceId: ws.id,
        workspaceLabel: label,
        isMain: ws.id === DEFAULT_WORKSPACE_ID,
      }));
    })
  );
  return rowsPerWs
    .flat()
    .sort((a, b) => b.entry.timestamp - a.entry.timestamp)
    .slice(0, limit);
}

export interface GlobalVocabGroup {
  workspace: WorkspaceInfo;
  label: string;
  isMain: boolean;
  entries: VocabEntry[];
}

export async function collectGlobalVocabGroups(): Promise<GlobalVocabGroup[]> {
  await migrateLegacyAccountVocabToMain();
  const activeId = getActiveWorkspaceId();
  const allActive = listActiveWorkspaces();
  const targetWorkspaces = getScopedAggregateWorkspaces();
  const groups = await Promise.all(
    targetWorkspaces.map(async (ws) => {
      const tables = await readWorkspaceTablesForSearch(ws.id);
      const entries = [...tables.vocabEntries].sort((a, b) => b.createdAt - a.createdAt);
      return {
        workspace: ws,
        label: formatWorkspaceLabel(ws, allActive),
        isMain: activeId === DEFAULT_WORKSPACE_ID ? ws.id === DEFAULT_WORKSPACE_ID : ws.id === activeId,
        entries,
      };
    })
  );
  return groups;
}

export async function saveVocabWordInWorkspace(
  workspaceId: string,
  input: Omit<Parameters<typeof saveVocabWord>[0], "workspaceId">
): Promise<VocabEntry> {
  return saveVocabWord({ ...input, workspaceId });
}

export async function updateVocabEntryInWorkspace(
  workspaceId: string,
  id: string,
  patch: Parameters<typeof updateVocabEntry>[1]
): Promise<VocabEntry | undefined> {
  return updateVocabEntry(id, patch, workspaceId);
}

export async function deleteVocabEntryInWorkspace(
  workspaceId: string,
  id: string
): Promise<VocabEntry | undefined> {
  return deleteVocabEntry(id, workspaceId);
}

export async function retryVocabDefinitionInWorkspace(
  workspaceId: string,
  id: string,
  options?: { forceAi?: boolean; context?: string }
): Promise<VocabEntry> {
  return retryVocabDefinition(id, { ...options, workspaceId });
}

export async function syncPendingVocabMeaningsAcrossWorkspaces(): Promise<number> {
  await migrateLegacyAccountVocabToMain();
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
  let total = 0;
  const failedWordKeys = new Set<string>();
  for (const ws of listActiveWorkspaces()) {
    const res = await syncPendingVocabMeaningsWithState(ws.id, failedWordKeys);
    total += res.updatedCount;
    if (res.stoppedOnFatal) break;
  }
  return total;
}

export { CLIPBOARD_CATEGORY, getMediaItem };

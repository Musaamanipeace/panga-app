// src/data/globalWorkspace.ts
// Cross-workspace ("God workspace") aggregation and owning-workspace CRUD helpers
// used when Main (Global) is active and additional workspaces exist.

import {
  MAX_CACHED_MEDIA_BLOBS,
  MAX_CACHED_MEDIA_BYTES,
  getMediaItem,
  loadMediaPreviewBlob,
  updateMediaItem,
  deleteMediaItem,
  uploadMediaItemToDrive,
} from "./media";
import { CLIPBOARD_CATEGORY, clipTitle, removeClip } from "./clips";
import {
  readWorkspaceTablesForSearch,
  runInWorkspaceDb,
  toggleTaskCompletionInWorkspace,
  type Link,
  type MediaItem,
  type Note,
  type PangaDB,
  type Resource,
  type Task,
  type WorkspaceSearchTables,
} from "./db";
import { createLink, deleteLink, updateLink } from "./links";
import { createNote, deleteNote, updateNote } from "./notes";
import { isReminderOpen, listReminders, viewOf } from "./reminders";
import { deleteTaskList, renameTaskList } from "./taskLists";
import {
  addSubtask,
  createTask,
  deleteTask,
  getTaskTree,
  updateTask,
  type TaskNode,
} from "./tasks";
import { newId, now } from "./utils";
import {
  DEFAULT_WORKSPACE_ID,
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listActiveWorkspaces,
  type WorkspaceInfo,
} from "./workspaceState";
import { getDriveAccessToken } from "../sync/googleAuth";
import {
  deleteMediaFileFromDrive,
  downloadMediaBlobFromDrive,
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

/** True when Main (Global) is active and at least one other active workspace exists. */
export function isGodWorkspaceMode(): boolean {
  return getActiveWorkspaceId() === DEFAULT_WORKSPACE_ID && listActiveWorkspaces().length > 1;
}

export async function collectGlobalWorkspaceSnapshot(
  nowMs = Date.now()
): Promise<GlobalWorkspaceSnapshot> {
  const allWorkspaces = listActiveWorkspaces();
  const [groupRows, openReminders] = await Promise.all([
    Promise.all(
      allWorkspaces.map(async (workspace) => ({
        workspace,
        label: formatWorkspaceLabel(workspace, allWorkspaces),
        isMain: workspace.id === DEFAULT_WORKSPACE_ID,
        tables: await readWorkspaceTablesForSearch(workspace.id),
      }))
    ),
    listReminders().then((rows) => rows.filter(isReminderOpen)),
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
    openTasks += g.tables.tasks.filter((t) => !t.completed).length;
    completedTasks += g.tables.tasks.filter((t) => t.completed).length;
    taskLists += g.tables.taskLists.length;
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
  listId: string
): Promise<TaskNode[]> {
  if (workspaceId === getActiveWorkspaceId()) {
    return getTaskTree(listId);
  }
  const rows = await runInWorkspaceDb(workspaceId, async (conn) =>
    conn.tasks.where("listId").equals(listId).toArray()
  );
  return rows ? buildTaskTreeFromList(rows) : [];
}

export async function createTaskInWorkspace(
  workspaceId: string,
  input: {
    listId?: string | null;
    parentId?: string | null;
    title: string;
    notes?: string;
    dueDate?: number | null;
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
      const task: Task = {
        id: newId(),
        listId: input.listId ?? null,
        parentId: input.parentId ?? null,
        title: input.title.trim(),
        notes: input.notes ?? "",
        status: "active",
        completed: false,
        dueDate: input.dueDate ?? null,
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
  changes: Partial<Pick<Task, "title" | "notes" | "status" | "completed" | "dueDate" | "tags" | "completedAt">>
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
      if (changes.status !== undefined) next.completed = changes.status === "completed";
      if (changes.completed !== undefined) next.status = changes.completed ? "completed" : "active";
      if (next.completed === true && next.completedAt === undefined) {
        next.completedAt = updatedAt;
      } else if (next.completed === false && next.completedAt === undefined) {
        next.completedAt = null;
      }
      await conn.tasks.update(taskId, next);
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

export async function saveClipAsTaskInWorkspace(
  workspaceId: string,
  clip: Pick<Resource, "body">
): Promise<Task | null> {
  const title = clipTitle(clip.body ?? "") || "Clip task";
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
  let bytes: Uint8Array | undefined;
  try {
    if (typeof structuredClone !== "function" || typeof Blob === "undefined") {
      bytes = new Uint8Array(await blob.arrayBuffer());
    } else {
      const cloned = structuredClone(new Blob(["ok"], { type: "text/plain" }));
      if (!(cloned instanceof Blob) || typeof cloned.slice !== "function") {
        bytes = new Uint8Array(await blob.arrayBuffer());
      }
    }
  } catch {
    try {
      bytes = new Uint8Array(await blob.arrayBuffer());
    } catch {
      bytes = undefined;
    }
  }
  await conn.mediaBlobs.put({
    id,
    mimeType: resolvedMime,
    size: blob.size,
    blob,
    ...(bytes ? { bytes } : {}),
    updatedAt: now(),
  });
  const entries = await conn.mediaBlobs.orderBy("updatedAt").toArray();
  let totalBytes = entries.reduce((sum, e) => sum + (e.size || e.blob?.size || 0), 0);
  let remaining = entries.length;
  const toDelete: string[] = [];
  for (const entry of entries) {
    if (remaining <= MAX_CACHED_MEDIA_BLOBS && totalBytes <= MAX_CACHED_MEDIA_BYTES) break;
    toDelete.push(entry.id);
    remaining -= 1;
    totalBytes -= entry.size || entry.blob?.size || 0;
  }
  if (toDelete.length > 0) {
    await conn.mediaBlobs.bulkDelete(toDelete);
  }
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
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const existing = await conn.mediaItems.get(id);
      if (opts?.deleteFromDrive && existing?.driveFileId) {
        const token = opts.token ?? (await getDriveAccessToken());
        if (token) {
          await deleteMediaFileFromDrive(token, existing.driveFileId).catch(() => {});
        }
      }
      await conn.mediaItems.delete(id);
      await conn.mediaBlobs.delete(id);
    },
    { mutate: true }
  );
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
    const uploaded = await uploadMediaFileToDrive(token, cachedBlob, item.fileName, item.mimeType);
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
        if (blob?.blob) withCache.push(it);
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

export { CLIPBOARD_CATEGORY, getMediaItem };

// src/data/workspaceMove.ts
// Helpers for the Main (Global) workspace prompt workflow: when items are created
// in Main, users can keep them general or move them straight into a target workspace.

import { accountDb, ensureAccountDbReady } from "./accountDb";
import { PangaDB, db, getWorkspaceDbName, notifyLocalDataMutated, type Task } from "./db";
import { PANGA_APPS_UPDATED_EVENT } from "./events";
import { newId, now } from "./utils";
import { getDriveAccessToken } from "../sync/googleAuth";
import {
  formatWorkspaceMediaRoute,
  moveDriveMediaFileToWorkspaceFolder,
} from "../sync/googleDriveMedia";
import {
  DEFAULT_WORKSPACE_ID,
  getActiveWorkspaceId,
  getWorkspaceById,
  listActiveWorkspaces,
  listWorkspaces,
} from "./workspaceState";

export type MovableItemKind =
  | "task"
  | "reminder"
  | "note"
  | "taskList"
  | "list"
  | "link"
  | "thought"
  | "clip"
  | "media"
  | "vocab";

export interface GlobalPromptPayload {
  kind: MovableItemKind;
  id: string;
  title: string;
}

let globalPromptSuppressionDepth = 0;

export async function withGlobalPromptSuppressed<T>(fn: () => Promise<T>): Promise<T> {
  globalPromptSuppressionDepth++;
  try {
    return await fn();
  } finally {
    globalPromptSuppressionDepth = Math.max(0, globalPromptSuppressionDepth - 1);
  }
}

export function emitGlobalItemPrompt(payload: GlobalPromptPayload): void {
  if (globalPromptSuppressionDepth > 0) return;
  if (typeof window === "undefined") return;
  if (getActiveWorkspaceId() !== DEFAULT_WORKSPACE_ID) return;
  if (listActiveWorkspaces().length <= 1) return;
  window.dispatchEvent(new CustomEvent<GlobalPromptPayload>("panga-global-prompt", { detail: payload }));
}

async function withWorkspaceDb<T>(workspaceId: string, fn: (conn: PangaDB) => Promise<T>): Promise<T> {
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    return fn(db);
  }
  const conn = new PangaDB(getWorkspaceDbName(workspaceId), workspaceId);
  try {
    await conn.open();
    return await fn(conn);
  } finally {
    conn.close();
  }
}

/**
 * Move an entity created in sourceWorkspaceId (typically Main) into targetWorkspaceId.
 * Writes to the target workspace and verifies the row exists before deleting the source copy,
 * so a target write failure never loses data.
 */
export async function moveItemToWorkspace(params: {
  kind: MovableItemKind;
  id: string;
  targetWorkspaceId: string;
  sourceWorkspaceId?: string;
  clearThoughtLinks?: boolean;
  targetListId?: string;
}): Promise<boolean> {
  const sourceId = params.sourceWorkspaceId ?? getActiveWorkspaceId();
  const targetId = params.targetWorkspaceId;
  if (!targetId) return false;
  if (!listWorkspaces().some((w) => w.id === targetId)) return false;

  if (params.kind === "reminder") {
    await ensureAccountDbReady();
    const existing = await accountDb.reminders.get(params.id);
    if (!existing) return false;
    if ((existing.workspaceId ?? DEFAULT_WORKSPACE_ID) === targetId) return false;
    const t = now();
    await accountDb.reminders.update(params.id, {
      workspaceId: targetId,
      folderId: null,
      updatedAt: t,
      syncStatus: "pending",
    });
    const verified = await accountDb.reminders.get(params.id);
    if (!verified || verified.workspaceId !== targetId) return false;
    if (typeof window !== "undefined") {
      notifyLocalDataMutated();
      window.dispatchEvent(new Event("panga-data-updated"));
    }
    return true;
  }

  if (targetId === sourceId) return false;

  let record: any = null;
  let childRows: any[] = [];
  let blobRow: any = null;
  let sourceListTitle = "";

  // Step 1: Read from source DB without deleting yet
  await withWorkspaceDb(sourceId, async (conn) => {
    switch (params.kind) {
      case "task": {
        const root = await conn.tasks.get(params.id);
        if (!root) break;
        record = root;
        if (root.listId) {
          const listRow = await conn.taskLists.get(root.listId);
          sourceListTitle = listRow?.title ?? "";
        }
        const allTasks = await conn.tasks.toArray();
        const descendants: Task[] = [];
        const queue = [root.id];
        while (queue.length > 0) {
          const curId = queue.shift()!;
          for (const candidate of allTasks) {
            if (candidate.parentId === curId) {
              descendants.push(candidate);
              queue.push(candidate.id);
            }
          }
        }
        childRows = descendants;
        break;
      }
      case "note":
        record = await conn.notes.get(params.id);
        break;
      case "link":
        record = await conn.links.get(params.id);
        break;
      case "thought":
        record = await conn.trainOfThought.get(params.id);
        break;
      case "clip":
        record = await conn.resources.get(params.id);
        break;
      case "media":
        record = await conn.mediaItems.get(params.id);
        blobRow = await conn.mediaBlobs.get(params.id);
        break;
      case "taskList":
        record = await conn.taskLists.get(params.id);
        if (record) {
          childRows = await conn.tasks.where("listId").equals(params.id).toArray();
        }
        break;
      case "list":
        record = await conn.lists.get(params.id);
        if (record) {
          childRows = await conn.listItems.where("listId").equals(params.id).toArray();
        }
        break;
      case "vocab":
        record = await conn.vocabEntries.get(params.id);
        break;
    }
  });

  if (!record) return false;

  // Step 2: Insert into target DB and verify the row exists there
  await withWorkspaceDb(targetId, async (conn) => {
    const t = Date.now();
    switch (params.kind) {
      case "task": {
        const targetLists = await conn.taskLists.orderBy("order").toArray();
        let destListId: string | null = null;
        if (params.targetListId && targetLists.some((l) => l.id === params.targetListId)) {
          destListId = params.targetListId;
        } else if (sourceListTitle) {
          const matching = targetLists.find(
            (l) => l.title.trim().toLowerCase() === sourceListTitle.trim().toLowerCase()
          );
          if (matching) destListId = matching.id;
        }
        if (!destListId && targetLists.length > 0) {
          destListId = targetLists[0].id;
        }
        if (!destListId) {
          const createdList = {
            id: newId(),
            folderId: null,
            title: sourceListTitle.trim() || "General",
            order: 0,
            createdAt: t,
            updatedAt: t,
            syncStatus: "pending" as const,
          };
          await conn.taskLists.add(createdList);
          destListId = createdList.id;
        }

        const siblingTasks = await conn.tasks
          .where("listId")
          .equals(destListId)
          .and((task) => task.parentId === null)
          .toArray();
        const nextOrder = siblingTasks.length
          ? Math.max(...siblingTasks.map((s) => s.order)) + 1
          : 0;

        await conn.tasks.put({
          ...record,
          listId: destListId,
          parentId: null,
          order: nextOrder,
          updatedAt: t,
          syncStatus: "pending",
        });
        if (childRows.length > 0) {
          await conn.tasks.bulkPut(
            childRows.map((c) => ({
              ...c,
              listId: destListId,
              updatedAt: t,
              syncStatus: "pending",
            }))
          );
        }
        if (!(await conn.tasks.get(params.id))) {
          throw new Error("Target task verification failed.");
        }
        break;
      }
      case "note":
        await conn.notes.put({ ...record, folderId: null, updatedAt: t, syncStatus: "pending" });
        if (!(await conn.notes.get(params.id))) throw new Error("Target note verification failed.");
        break;
      case "link":
        await conn.links.put({ ...record, folderId: null, updatedAt: t, syncStatus: "pending" });
        if (!(await conn.links.get(params.id))) throw new Error("Target link verification failed.");
        break;
      case "thought": {
        const nextThought = params.clearThoughtLinks
          ? { ...record, taskId: null, noteId: null, updatedAt: t }
          : { ...record, updatedAt: t };
        await conn.trainOfThought.put(nextThought);
        if (!(await conn.trainOfThought.get(params.id))) {
          throw new Error("Target thought verification failed.");
        }
        break;
      }
      case "clip":
        await conn.resources.put({ ...record, updatedAt: t, syncStatus: "pending" });
        if (!(await conn.resources.get(params.id))) throw new Error("Target clip verification failed.");
        break;
      case "media": {
        const targetWsName = getWorkspaceById(targetId)?.name ?? "Global";
        const nextRoute = formatWorkspaceMediaRoute(
          targetWsName,
          String(record.fileName || record.title || params.id)
        );
        await conn.mediaItems.put({
          ...record,
          driveRoute: nextRoute,
          updatedAt: t,
          syncStatus: "pending",
        });
        if (blobRow) await conn.mediaBlobs.put({ ...blobRow, updatedAt: t });
        if (!(await conn.mediaItems.get(params.id))) throw new Error("Target media verification failed.");
        break;
      }
      case "taskList":
        await conn.taskLists.put({ ...record, folderId: null, updatedAt: t, syncStatus: "pending" });
        if (childRows.length > 0) {
          await conn.tasks.bulkPut(
            childRows.map((c) => ({ ...c, updatedAt: t, syncStatus: "pending" }))
          );
        }
        if (!(await conn.taskLists.get(params.id))) throw new Error("Target task list verification failed.");
        break;
      case "list":
        await conn.lists.put({ ...record, updatedAt: t, syncStatus: "pending" });
        if (childRows.length > 0) {
          await conn.listItems.bulkPut(
            childRows.map((c) => ({ ...c, updatedAt: t, syncStatus: "pending" }))
          );
        }
        if (!(await conn.lists.get(params.id))) throw new Error("Target list verification failed.");
        break;
      case "vocab":
        await conn.vocabEntries.put({ ...record, updatedAt: t, syncStatus: "pending" });
        if (!(await conn.vocabEntries.get(params.id))) throw new Error("Target vocabulary verification failed.");
        break;
    }
  });

  // Step 3: Delete from source DB only after target write + verification succeeded
  await withWorkspaceDb(sourceId, async (conn) => {
    switch (params.kind) {
      case "task": {
        const idsToDelete = [params.id, ...childRows.map((c) => c.id)];
        await conn.transaction("rw", conn.tasks, async () => {
          for (const taskId of idsToDelete) {
            await conn.tasks.delete(taskId);
          }
        });
        break;
      }
      case "note":
        await conn.notes.delete(params.id);
        break;
      case "link":
        await conn.links.delete(params.id);
        break;
      case "thought":
        await conn.trainOfThought.delete(params.id);
        break;
      case "clip":
        await conn.resources.delete(params.id);
        break;
      case "media":
        await conn.mediaItems.delete(params.id);
        if (blobRow) await conn.mediaBlobs.delete(params.id);
        break;
      case "taskList":
        await conn.tasks.where("listId").equals(params.id).delete();
        await conn.taskLists.delete(params.id);
        break;
      case "list":
        await conn.listItems.where("listId").equals(params.id).delete();
        await conn.lists.delete(params.id);
        break;
      case "vocab":
        await conn.vocabEntries.delete(params.id);
        break;
    }
  });

  if (
    params.kind === "media" &&
    record.driveFileId &&
    (typeof navigator === "undefined" || navigator.onLine !== false)
  ) {
    const driveFileId = String(record.driveFileId);
    const targetWsName = getWorkspaceById(targetId)?.name ?? "Global";
    void getDriveAccessToken()
      .then((token) => {
        if (!token) return;
        return moveDriveMediaFileToWorkspaceFolder(token, driveFileId, targetId, targetWsName);
      })
      .catch(() => {
        // Best-effort Drive folder move; local item move already succeeded.
      });
  }

  if (typeof window !== "undefined") {
    notifyLocalDataMutated();
    window.dispatchEvent(new Event("panga-data-updated"));
    window.dispatchEvent(new Event("panga-clips-updated"));
    window.dispatchEvent(new Event(PANGA_APPS_UPDATED_EVENT));
  }
  return true;
}

export interface MoveBatchItem {
  id: string;
  sourceWorkspaceId: string;
}

export interface MoveBatchResult {
  moved: MoveBatchItem[];
  skipped: number;
  targetWorkspaceId: string;
}

export async function moveItemsToWorkspace(params: {
  kind: MovableItemKind;
  items: MoveBatchItem[];
  targetWorkspaceId: string;
  clearThoughtLinks?: boolean;
}): Promise<MoveBatchResult> {
  const moved: MoveBatchItem[] = [];
  let skipped = 0;

  for (const item of params.items) {
    if (!item.id) continue;
    if (params.kind !== "reminder" && item.sourceWorkspaceId === params.targetWorkspaceId) {
      skipped += 1;
      continue;
    }
    const ok = await moveItemToWorkspace({
      kind: params.kind,
      id: item.id,
      sourceWorkspaceId: item.sourceWorkspaceId,
      targetWorkspaceId: params.targetWorkspaceId,
      clearThoughtLinks: params.clearThoughtLinks,
    });
    if (ok) {
      moved.push(item);
    } else {
      skipped += 1;
    }
  }

  return {
    moved,
    skipped,
    targetWorkspaceId: params.targetWorkspaceId,
  };
}

// src/data/workspaceMove.ts
// Helpers for the Main (Global) workspace prompt workflow: when items are created
// in Main, users can keep them general or move them straight into a target workspace.

import { PangaDB, db, getWorkspaceDbName, notifyLocalDataMutated } from "./db";
import {
  DEFAULT_WORKSPACE_ID,
  getActiveWorkspaceId,
  listActiveWorkspaces,
  listWorkspaces,
} from "./workspaceState";

export type MovableItemKind = "note" | "taskList" | "list" | "link" | "thought" | "clip" | "media";

export interface GlobalPromptPayload {
  kind: MovableItemKind;
  id: string;
  title: string;
}

export function emitGlobalItemPrompt(payload: GlobalPromptPayload): void {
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
  const conn = new PangaDB(getWorkspaceDbName(workspaceId));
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
}): Promise<boolean> {
  const sourceId = params.sourceWorkspaceId ?? getActiveWorkspaceId();
  const targetId = params.targetWorkspaceId;
  if (!targetId || targetId === sourceId) return false;
  if (!listWorkspaces().some((w) => w.id === targetId)) return false;

  let record: any = null;
  let childRows: any[] = [];
  let blobRow: any = null;

  // Step 1: Read from source DB without deleting yet
  await withWorkspaceDb(sourceId, async (conn) => {
    switch (params.kind) {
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
    }
  });

  if (!record) return false;

  // Step 2: Insert into target DB and verify the row exists there
  await withWorkspaceDb(targetId, async (conn) => {
    const t = Date.now();
    switch (params.kind) {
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
      case "media":
        await conn.mediaItems.put({ ...record, updatedAt: t, syncStatus: "pending" });
        if (blobRow) await conn.mediaBlobs.put({ ...blobRow, updatedAt: t });
        if (!(await conn.mediaItems.get(params.id))) throw new Error("Target media verification failed.");
        break;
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
    }
  });

  // Step 3: Delete from source DB only after target write + verification succeeded
  await withWorkspaceDb(sourceId, async (conn) => {
    switch (params.kind) {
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
    }
  });

  if (typeof window !== "undefined") {
    notifyLocalDataMutated();
    window.dispatchEvent(new Event("panga-data-updated"));
    window.dispatchEvent(new Event("panga-clips-updated"));
  }
  return true;
}

// src/data/workspaceMove.ts
// Helpers for the Main (Global) workspace prompt workflow: when items are created
// in Main, users can keep them general or move them straight into a target workspace.

import { PangaDB, db, getWorkspaceDbName, notifyLocalDataMutated } from "./db";
import {
  DEFAULT_WORKSPACE_ID,
  getActiveWorkspaceId,
  listWorkspaces,
} from "./workspaceState";

export type MovableItemKind = "note" | "taskList" | "link" | "thought" | "clip" | "media";

export interface GlobalPromptPayload {
  kind: MovableItemKind;
  id: string;
  title: string;
}

export function emitGlobalItemPrompt(payload: GlobalPromptPayload): void {
  if (typeof window === "undefined") return;
  if (getActiveWorkspaceId() !== DEFAULT_WORKSPACE_ID) return;
  if (listWorkspaces().length <= 1) return;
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
 * Copies related rows (sub-tasks for taskList, cached preview blob for media) and deletes
 * the source copy cleanly without disturbing the active workspace DB connection.
 */
export async function moveItemToWorkspace(params: {
  kind: MovableItemKind;
  id: string;
  targetWorkspaceId: string;
  sourceWorkspaceId?: string;
}): Promise<boolean> {
  const sourceId = params.sourceWorkspaceId ?? getActiveWorkspaceId();
  const targetId = params.targetWorkspaceId;
  if (!targetId || targetId === sourceId) return false;
  if (!listWorkspaces().some((w) => w.id === targetId)) return false;

  let record: any = null;
  let childRows: any[] = [];
  let blobRow: any = null;

  // Step 1: Extract from source DB
  await withWorkspaceDb(sourceId, async (conn) => {
    switch (params.kind) {
      case "note":
        record = await conn.notes.get(params.id);
        if (record) await conn.notes.delete(params.id);
        break;
      case "link":
        record = await conn.links.get(params.id);
        if (record) await conn.links.delete(params.id);
        break;
      case "thought":
        record = await conn.trainOfThought.get(params.id);
        if (record) await conn.trainOfThought.delete(params.id);
        break;
      case "clip":
        record = await conn.resources.get(params.id);
        if (record) await conn.resources.delete(params.id);
        break;
      case "media":
        record = await conn.mediaItems.get(params.id);
        blobRow = await conn.mediaBlobs.get(params.id);
        if (record) await conn.mediaItems.delete(params.id);
        if (blobRow) await conn.mediaBlobs.delete(params.id);
        break;
      case "taskList":
        record = await conn.taskLists.get(params.id);
        if (record) {
          childRows = await conn.tasks.where("listId").equals(params.id).toArray();
          await conn.tasks.where("listId").equals(params.id).delete();
          await conn.taskLists.delete(params.id);
        }
        break;
    }
  });

  if (!record) return false;

  // Step 2: Insert into target DB cleanly
  await withWorkspaceDb(targetId, async (conn) => {
    const t = Date.now();
    switch (params.kind) {
      case "note":
        await conn.notes.put({ ...record, folderId: null, updatedAt: t, syncStatus: "pending" });
        break;
      case "link":
        await conn.links.put({ ...record, folderId: null, updatedAt: t, syncStatus: "pending" });
        break;
      case "thought":
        await conn.trainOfThought.put({ ...record, updatedAt: t });
        break;
      case "clip":
        await conn.resources.put({ ...record, updatedAt: t, syncStatus: "pending" });
        break;
      case "media":
        await conn.mediaItems.put({ ...record, updatedAt: t, syncStatus: "pending" });
        if (blobRow) await conn.mediaBlobs.put({ ...blobRow, updatedAt: t });
        break;
      case "taskList":
        await conn.taskLists.put({ ...record, folderId: null, updatedAt: t, syncStatus: "pending" });
        if (childRows.length > 0) {
          await conn.tasks.bulkPut(
            childRows.map((c) => ({ ...c, updatedAt: t, syncStatus: "pending" }))
          );
        }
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

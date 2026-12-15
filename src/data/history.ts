// src/data/history.ts
// Registers the concrete Dexie + workspace replayer and re-exports the history engine API.

import Dexie from "dexie";
import {
  getWorkspaceDbName,
  importWorkspaceDbState,
  runInWorkspaceDb,
  switchWorkspaceDb,
} from "./db";
import { accountDb } from "./accountDb";
import {
  DEFAULT_WORKSPACE_ID,
  listWorkspaces,
  replaceWorkspaceEntries,
  setActiveWorkspaceId,
  type WorkspaceInfo,
} from "./workspaceState";
import {
  registerHistoryReplayer,
  type DexieRowMutation,
  type WorkspaceDeleteMutation,
} from "./historyCore";

export {
  MAX_HISTORY_ENTRIES,
  TRACKED_WORKSPACE_TABLES,
  TRACKED_ACCOUNT_TABLES,
  EXCLUDED_HISTORY_TABLES,
  DEFAULT_DEFERRED_DRIVE_DELETE_MS,
  getHistoryState,
  subscribeHistory,
  clearHistory,
  withHistory,
  withoutHistory,
  flushPendingHistory,
  undo,
  redo,
  recordHistoryMutation,
  getTombstones,
  setTombstones,
  recordTombstone,
  removeTombstone,
  clearAllTombstones,
  tombstoneKey,
  registerDeferredDriveDelete,
  cancelDeferredDriveDelete,
  clearAllDeferredDriveDeletes,
  setDeferredDriveDeleteDelayForTest,
  type HistoryState,
  type HistoryEntry,
  type HistoryMutation,
  type DexieRowMutation,
  type WorkspaceDeleteMutation,
  type WorkspaceDeleteSnapshot,
} from "./historyCore";

async function applyRowMutation(
  mutation: DexieRowMutation,
  direction: "undo" | "redo"
): Promise<void> {
  const targetValue = direction === "undo" ? mutation.before : mutation.after;
  if (mutation.scope === "account") {
    const table = accountDb.table(mutation.table);
    if (targetValue === null) {
      await table.delete(mutation.primaryKey);
    } else {
      await table.put(targetValue);
    }
    return;
  }

  const wsId = mutation.workspaceId ?? DEFAULT_WORKSPACE_ID;
  await runInWorkspaceDb(wsId, async (conn) => {
    const table = conn.table(mutation.table);
    if (targetValue === null) {
      await table.delete(mutation.primaryKey);
    } else {
      await table.put(targetValue);
    }
  });
}

async function applyWorkspaceDelete(
  mutation: WorkspaceDeleteMutation,
  direction: "undo" | "redo"
): Promise<void> {
  if (direction === "undo") {
    const current = listWorkspaces();
    const existingIds = new Set(current.map((w) => w.id));
    const merged: WorkspaceInfo[] = [...current];
    for (const snap of mutation.workspaces) {
      if (!existingIds.has(snap.workspace.id)) {
        merged.push({ ...snap.workspace });
        existingIds.add(snap.workspace.id);
      }
    }
    replaceWorkspaceEntries(merged);
    for (const snap of mutation.workspaces) {
      await importWorkspaceDbState(snap.workspace.id, snap.data as Record<string, any[]>, {
        includeSecrets: true,
      });
    }
    if (mutation.previousActiveWorkspaceId) {
      setActiveWorkspaceId(mutation.previousActiveWorkspaceId);
      await switchWorkspaceDb();
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-workspace-switched"));
    }
    return;
  }

  // Redo whole-workspace delete
  const idsToRemove = new Set(mutation.workspaces.map((s) => s.workspace.id));
  const remaining = listWorkspaces().filter((w) => !idsToRemove.has(w.id));
  replaceWorkspaceEntries(remaining);
  for (const snap of mutation.workspaces) {
    await Dexie.delete(getWorkspaceDbName(snap.workspace.id));
  }
  const activeWasDeleted = mutation.workspaces.some((s) => s.wasActive);
  if (activeWasDeleted) {
    setActiveWorkspaceId(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-workspace-switched"));
    }
  }
}

registerHistoryReplayer({
  applyRowMutation,
  applyWorkspaceDelete,
});

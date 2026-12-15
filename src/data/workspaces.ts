// src/data/workspaces.ts
// Workspace switching. Each workspace is its own IndexedDB under the same account;
// BYOK credentials live in the account-level store, so they are untouched by switches.

import {
  db,
  exportWorkspaceDbState,
  notifyLocalDataMutated,
  switchWorkspaceDb,
} from "./db";
import {
  recordHistoryMutation,
  withHistory,
  withoutHistory,
  type WorkspaceDeleteSnapshot,
} from "./historyCore";
import {
  getAllAccountSettings,
  isAccountSettingKey,
  setAccountSetting,
} from "./accountSettings";
import {
  DEFAULT_WORKSPACE_ID,
  addWorkspaceEntry,
  getActiveWorkspaceId,
  isWorkspaceArchived,
  listWorkspaces,
  removeWorkspaceEntry,
  renameWorkspaceEntry,
  setActiveWorkspaceId,
  setWorkspaceParentEntry,
  setWorkspacesParentEntries,
  setWorkspacesArchivedEntries,
  workspaceDbSuffix,
  type WorkspaceInfo,
} from "./workspaceState";
import { getSessionUserId } from "../auth/sessionUserId";
import { clearPlaceHistory } from "../utils/placeHistory";
import Dexie from "dexie";

export type { WorkspaceInfo };
export {
  assertUniqueSiblingWorkspaceName,
  findDuplicateSiblingWorkspace,
  formatWorkspaceLabel,
  getActiveWorkspace,
  getActiveWorkspaceId,
  getWorkspaceDepth,
  getWorkspacePath,
  isWorkspaceArchived,
  listActiveWorkspaces,
  listArchivedWorkspaces,
  listWorkspaces,
} from "./workspaceState";

/**
 * Copy account-level settings (BYOK keys, provider/model) that still sit in the
 * open workspace database into the account store. Never overwrites a value that
 * the account store already has.
 */
export async function captureAccountSettings(): Promise<void> {
  try {
    if (!db.isOpen()) await db.open();
    const rows = await db.settings.toArray();
    const existing = getAllAccountSettings();
    for (const row of rows) {
      if (!isAccountSettingKey(row.key)) continue;
      if (existing[row.key] === undefined || existing[row.key] === null) {
        if (row.value !== undefined && row.value !== null) setAccountSetting(row.key, row.value);
      }
    }
  } catch (e) {
    console.warn("captureAccountSettings error:", e);
  }
}

export async function switchWorkspace(id: string): Promise<void> {
  if (id === getActiveWorkspaceId()) return;
  if (!listWorkspaces().some((w) => w.id === id)) return;
  await captureAccountSettings();
  setActiveWorkspaceId(id);
  clearPlaceHistory();
  await switchWorkspaceDb();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-workspace-switched", { detail: { workspaceId: id } }));
  }
}

export async function createWorkspace(
  name: string,
  options?: { parentWorkspaceId?: string | null }
): Promise<WorkspaceInfo> {
  const info = addWorkspaceEntry(name, {
    parentWorkspaceId: options?.parentWorkspaceId ?? null,
  });
  await switchWorkspace(info.id);
  return info;
}

export function renameWorkspace(id: string, name: string): void {
  renameWorkspaceEntry(id, name);
}

export function setWorkspaceParent(id: string, parentWorkspaceId: string | null): void {
  setWorkspaceParentEntry(id, parentWorkspaceId);
}

/** Moves one or more non-default workspaces under a parent workspace (or top-level if null). */
export function setWorkspacesParent(ids: string[], parentWorkspaceId: string | null): number {
  const moved = setWorkspacesParentEntries(ids, parentWorkspaceId);
  if (moved > 0) {
    notifyLocalDataMutated();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    }
  }
  return moved;
}

/** Deletes a workspace and its data. The default workspace cannot be deleted. */
export async function deleteWorkspace(id: string): Promise<void> {
  if (id === DEFAULT_WORKSPACE_ID) return;
  const info = listWorkspaces().find((w) => w.id === id);
  if (!info) return;
  const previousActiveWorkspaceId = getActiveWorkspaceId();
  const wasActive = previousActiveWorkspaceId === id;
  let snapData: Record<string, unknown[]> = {};
  try {
    snapData = await exportWorkspaceDbState(id, { includeSecrets: true });
  } catch {
    snapData = {};
  }

  await withHistory(`delete workspace "${info.name}"`, async () => {
    await withoutHistory(async () => {
      if (wasActive) await switchWorkspace(DEFAULT_WORKSPACE_ID);
      removeWorkspaceEntry(id);
      const userId = getSessionUserId();
      const base = userId ? `panga-db-${userId}` : "panga-db-guest";
      try {
        await Dexie.delete(`${base}${workspaceDbSuffix(id)}`);
      } catch (e) {
        console.warn("deleteWorkspace error:", e);
      }
    });
    recordHistoryMutation({
      kind: "workspace_delete",
      workspaces: [{ workspace: { ...info }, data: snapData, wasActive }],
      previousActiveWorkspaceId,
    });
  });
  notifyLocalDataMutated();
}

/** Deletes multiple non-default workspaces and their databases cleanly in one batch. */
export async function deleteWorkspaces(ids: string[]): Promise<number> {
  const uniqueIds = [...new Set(ids)].filter((id) => id !== DEFAULT_WORKSPACE_ID);
  if (uniqueIds.length === 0) return 0;

  const allWorkspaces = listWorkspaces();
  const targets = uniqueIds
    .map((id) => allWorkspaces.find((w) => w.id === id))
    .filter((w): w is WorkspaceInfo => Boolean(w));
  if (targets.length === 0) return 0;

  const previousActiveWorkspaceId = getActiveWorkspaceId();
  const snapshots: WorkspaceDeleteSnapshot[] = [];
  for (const w of targets) {
    let data: Record<string, unknown[]> = {};
    try {
      data = await exportWorkspaceDbState(w.id, { includeSecrets: true });
    } catch {
      data = {};
    }
    snapshots.push({
      workspace: { ...w },
      data,
      wasActive: w.id === previousActiveWorkspaceId,
    });
  }

  const label =
    targets.length === 1
      ? `delete workspace "${targets[0].name}"`
      : `delete ${targets.length} workspaces`;

  let deleted = 0;
  await withHistory(label, async () => {
    await withoutHistory(async () => {
      if (uniqueIds.includes(getActiveWorkspaceId())) {
        await switchWorkspace(DEFAULT_WORKSPACE_ID);
      }
      const userId = getSessionUserId();
      const base = userId ? `panga-db-${userId}` : "panga-db-guest";
      for (const w of targets) {
        removeWorkspaceEntry(w.id);
        try {
          await Dexie.delete(`${base}${workspaceDbSuffix(w.id)}`);
        } catch (e) {
          console.warn("deleteWorkspaces error:", e);
        }
        deleted++;
      }
    });
    if (deleted > 0) {
      recordHistoryMutation({
        kind: "workspace_delete",
        workspaces: snapshots,
        previousActiveWorkspaceId,
      });
    }
  });

  if (deleted > 0) {
    notifyLocalDataMutated();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    }
  }
  return deleted;
}

/** Archives non-default workspaces while preserving their local IndexedDB data. */
export async function archiveWorkspaces(ids: string[]): Promise<number> {
  const uniqueIds = [...new Set(ids)].filter((id) => id !== DEFAULT_WORKSPACE_ID);
  if (uniqueIds.length === 0) return 0;

  const validTargets = listWorkspaces().filter(
    (w) => uniqueIds.includes(w.id) && !isWorkspaceArchived(w)
  );
  if (validTargets.length === 0) return 0;

  if (validTargets.some((w) => w.id === getActiveWorkspaceId())) {
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
  }

  const archivedCount = setWorkspacesArchivedEntries(
    validTargets.map((w) => w.id),
    true
  );
  if (archivedCount > 0) {
    notifyLocalDataMutated();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    }
  }
  return archivedCount;
}

export async function archiveWorkspace(id: string): Promise<boolean> {
  return (await archiveWorkspaces([id])) > 0;
}

/** Restores archived workspaces back into the active workspace list. */
export function unarchiveWorkspaces(ids: string[]): number {
  const uniqueIds = [...new Set(ids)].filter((id) => id !== DEFAULT_WORKSPACE_ID);
  if (uniqueIds.length === 0) return 0;

  const restoredCount = setWorkspacesArchivedEntries(uniqueIds, false);
  if (restoredCount > 0) {
    notifyLocalDataMutated();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    }
  }
  return restoredCount;
}

export function unarchiveWorkspace(id: string): boolean {
  return unarchiveWorkspaces([id]) > 0;
}

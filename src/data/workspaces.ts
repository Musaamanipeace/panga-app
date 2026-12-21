// src/data/workspaces.ts
// Workspace switching, soft delete (Recently deleted for 30 days), restore,
// permanent delete, startup purge, and item counts. Each workspace is its own
// IndexedDB under the same account; BYOK credentials live in the account store.

import {
  db,
  exportWorkspaceDbState,
  isTaskArchived,
  isTaskListArchived,
  notifyLocalDataMutated,
  readWorkspaceTablesForSearch,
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
import { getDriveAccessToken } from "../sync/googleAuth";
import { renameDriveWorkspaceMediaFolder } from "../sync/googleDriveMedia";
import {
  DEFAULT_WORKSPACE_ID,
  DELETED_WORKSPACE_RETENTION_MS,
  addWorkspaceEntry,
  getActiveWorkspaceId,
  isWorkspaceArchived,
  isWorkspaceDeleted,
  listActiveWorkspaces,
  listAllWorkspaceEntries,
  listDeletedWorkspaces,
  listWorkspaces,
  removeWorkspaceEntry,
  renameWorkspaceEntry,
  restoreDeletedWorkspaceEntry,
  setActiveWorkspaceId,
  setWorkspaceParentEntry,
  setWorkspacesArchivedEntries,
  setWorkspacesParentEntries,
  softDeleteWorkspaceEntries,
  workspaceDbSuffix,
  type WorkspaceInfo,
} from "./workspaceState";
import { getSessionUserId } from "../auth/sessionUserId";
import { clearPlaceHistory } from "../utils/placeHistory";
import Dexie from "dexie";

export type { WorkspaceInfo };
export {
  DEFAULT_WORKSPACE_ID,
  DELETED_WORKSPACE_RETENTION_DAYS,
  DELETED_WORKSPACE_RETENTION_MS,
  MAX_WORKSPACE_NAME_LENGTH,
  assertUniqueSiblingWorkspaceName,
  findDuplicateSiblingWorkspace,
  formatWorkspaceLabel,
  getActiveWorkspace,
  getActiveWorkspaceId,
  getDeletedWorkspaceDaysLeft,
  getWorkspaceDepth,
  getWorkspacePath,
  isWorkspaceArchived,
  isWorkspaceDeleted,
  listActiveWorkspaces,
  listAllWorkspaceEntries,
  listArchivedWorkspaces,
  listDeletedWorkspaces,
  listWorkspaces,
} from "./workspaceState";

export interface WorkspaceItemCounts {
  tasks: number;
  notes: number;
  lists: number;
  links: number;
  clips: number;
  media: number;
  total: number;
}

function getWorkspaceDbBaseName(): string {
  const userId = getSessionUserId();
  return userId ? `panga-db-${userId}` : "panga-db-guest";
}

function emitWorkspacesChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
    window.dispatchEvent(new CustomEvent("panga-workspaces-updated"));
  }
}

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

/** Finds the nearest remaining active workspace relative to the current active one. */
export function findNearestActiveWorkspaceId(excludeIds: Set<string>): string {
  const activeList = listActiveWorkspaces();
  const currentId = getActiveWorkspaceId();
  const curIdx = activeList.findIndex((w) => w.id === currentId);

  if (curIdx >= 0) {
    for (let i = curIdx + 1; i < activeList.length; i++) {
      if (!excludeIds.has(activeList[i].id)) return activeList[i].id;
    }
    for (let i = curIdx - 1; i >= 0; i--) {
      if (!excludeIds.has(activeList[i].id)) return activeList[i].id;
    }
  }
  const fallback = activeList.find((w) => !excludeIds.has(w.id));
  return fallback?.id ?? DEFAULT_WORKSPACE_ID;
}

/** Counts saved items inside a workspace for delete confirmations and Recently deleted rows. */
export async function getWorkspaceItemCounts(id: string): Promise<WorkspaceItemCounts> {
  try {
    const tables = await readWorkspaceTablesForSearch(id);
    const archivedListIds = new Set(tables.taskLists.filter(isTaskListArchived).map((l) => l.id));
    const tasks = tables.tasks.filter((t) => !isTaskArchived(t, archivedListIds)).length;
    const notes = tables.notes.length;
    const lists = tables.lists.length;
    const links = tables.links.length;
    const clips = tables.clips.length;
    const media = tables.mediaItems.length;
    return {
      tasks,
      notes,
      lists,
      links,
      clips,
      media,
      total: tasks + notes + lists + links + clips + media,
    };
  } catch {
    return { tasks: 0, notes: 0, lists: 0, links: 0, clips: 0, media: 0, total: 0 };
  }
}

export function formatWorkspaceItemCounts(counts: WorkspaceItemCounts): string {
  const parts: string[] = [];
  const push = (n: number, singular: string, plural: string) => {
    if (n > 0) parts.push(`${n} ${n === 1 ? singular : plural}`);
  };
  push(counts.tasks, "task", "tasks");
  push(counts.notes, "note", "notes");
  push(counts.lists, "list", "lists");
  push(counts.links, "link", "links");
  push(counts.clips, "clip", "clips");
  push(counts.media, "file", "files");
  return parts.length > 0 ? parts.join(", ") : "No items";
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
  emitWorkspacesChanged();
  return info;
}

export function renameWorkspace(id: string, name: string): void {
  renameWorkspaceEntry(id, name);
  emitWorkspacesChanged();
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  void getDriveAccessToken()
    .then((token) => {
      if (!token) return;
      return renameDriveWorkspaceMediaFolder(token, id, name);
    })
    .catch(() => {
      // Best-effort Drive folder rename; local rename already succeeded.
    });
}

export function setWorkspaceParent(id: string, parentWorkspaceId: string | null): void {
  setWorkspaceParentEntry(id, parentWorkspaceId);
}

/** Moves one or more non-default workspaces under a parent workspace (or top-level if null). */
export function setWorkspacesParent(ids: string[], parentWorkspaceId: string | null): number {
  const moved = setWorkspacesParentEntries(ids, parentWorkspaceId);
  if (moved > 0) {
    notifyLocalDataMutated();
    emitWorkspacesChanged();
  }
  return moved;
}

/**
 * Soft-deletes a workspace (moves it to Recently deleted for 30 days while keeping
 * its IndexedDB data intact). Cannot delete the default or last remaining active workspace.
 */
export async function deleteWorkspace(id: string): Promise<void> {
  await deleteWorkspaces([id]);
}

/**
 * Soft-deletes one or more non-default workspaces (active or archived), keeping their
 * data intact in Recently deleted for 30 days. Never leaves zero active workspaces.
 */
export async function deleteWorkspaces(ids: string[]): Promise<number> {
  const uniqueIds = [...new Set(ids)].filter((id) => id !== DEFAULT_WORKSPACE_ID);
  if (uniqueIds.length === 0) return 0;

  const allWorkspaces = listWorkspaces();
  const activeCount = listActiveWorkspaces().length;
  const targets = uniqueIds
    .map((id) => allWorkspaces.find((w) => w.id === id))
    .filter((w): w is WorkspaceInfo => Boolean(w));
  if (targets.length === 0) return 0;

  const activeTargetsCount = targets.filter((w) => !isWorkspaceArchived(w)).length;
  if (activeTargetsCount >= activeCount) {
    throw new Error("You cannot delete the last remaining active workspace.");
  }

  const targetIdSet = new Set(targets.map((w) => w.id));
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
      if (targetIdSet.has(getActiveWorkspaceId())) {
        const nextId = findNearestActiveWorkspaceId(targetIdSet);
        await switchWorkspace(nextId);
      }
      deleted = softDeleteWorkspaceEntries(
        targets.map((w) => w.id),
        Date.now()
      );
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
    emitWorkspacesChanged();
  }
  return deleted;
}

/** Restores a soft-deleted workspace from Recently deleted back into the active row. */
export function restoreDeletedWorkspace(id: string): boolean {
  const restored = restoreDeletedWorkspaceEntry(id);
  if (restored) {
    notifyLocalDataMutated();
    emitWorkspacesChanged();
  }
  return restored;
}

/** Permanently deletes a workspace and removes its IndexedDB database forever. */
export async function deleteWorkspaceForever(id: string): Promise<boolean> {
  if (id === DEFAULT_WORKSPACE_ID) return false;
  const info = listAllWorkspaceEntries().find((w) => w.id === id);
  if (!info) return false;

  const isActive = getActiveWorkspaceId() === id;
  if (!isWorkspaceDeleted(info) && !isWorkspaceArchived(info) && listActiveWorkspaces().length <= 1) {
    throw new Error("You cannot delete the last remaining active workspace.");
  }

  if (isActive) {
    const nextId = findNearestActiveWorkspaceId(new Set([id]));
    await switchWorkspace(nextId);
  }

  removeWorkspaceEntry(id);
  try {
    await Dexie.delete(`${getWorkspaceDbBaseName()}${workspaceDbSuffix(id)}`);
  } catch (e) {
    console.warn("deleteWorkspaceForever error:", e);
  }

  notifyLocalDataMutated();
  emitWorkspacesChanged();
  return true;
}

/** Permanently removes soft-deleted workspaces whose 30-day retention has expired. */
export async function purgeExpiredDeletedWorkspaces(now: number = Date.now()): Promise<number> {
  const deleted = listDeletedWorkspaces();
  const expired = deleted.filter(
    (w) => typeof w.deletedAt === "number" && now - w.deletedAt >= DELETED_WORKSPACE_RETENTION_MS
  );
  if (expired.length === 0) return 0;

  const base = getWorkspaceDbBaseName();
  for (const w of expired) {
    removeWorkspaceEntry(w.id);
    try {
      await Dexie.delete(`${base}${workspaceDbSuffix(w.id)}`);
    } catch (e) {
      console.warn("purgeExpiredDeletedWorkspaces error:", e);
    }
  }

  notifyLocalDataMutated();
  emitWorkspacesChanged();
  return expired.length;
}

/** Archives non-default workspaces while preserving their local IndexedDB data. */
export async function archiveWorkspaces(ids: string[]): Promise<number> {
  const uniqueIds = [...new Set(ids)].filter((id) => id !== DEFAULT_WORKSPACE_ID);
  if (uniqueIds.length === 0) return 0;

  const activeList = listActiveWorkspaces();
  const validTargets = listWorkspaces().filter(
    (w) => uniqueIds.includes(w.id) && !isWorkspaceArchived(w)
  );
  if (validTargets.length === 0) return 0;

  if (validTargets.length >= activeList.length) {
    throw new Error("You cannot archive the last remaining active workspace.");
  }

  const targetIdSet = new Set(validTargets.map((w) => w.id));
  if (targetIdSet.has(getActiveWorkspaceId())) {
    const nextId = findNearestActiveWorkspaceId(targetIdSet);
    await switchWorkspace(nextId);
  }

  const archivedCount = setWorkspacesArchivedEntries(
    validTargets.map((w) => w.id),
    true
  );
  if (archivedCount > 0) {
    notifyLocalDataMutated();
    emitWorkspacesChanged();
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
    emitWorkspacesChanged();
  }
  return restoredCount;
}

export function unarchiveWorkspace(id: string): boolean {
  return unarchiveWorkspaces([id]) > 0;
}

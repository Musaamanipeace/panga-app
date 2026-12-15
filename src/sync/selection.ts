// src/sync/selection.ts
// Device-local selective sync preferences and safe read-modify-write helpers.
// Stored ONLY in localStorage ("panga_sync_selection") and NEVER written into
// JSON backup snapshots so each device chooses independently which workspaces
// and media previews to keep locally.

import Dexie from "dexie";
import { db } from "../data/db";
import { withoutHistory } from "../data/historyCore";
import {
  DEFAULT_WORKSPACE_ID,
  getActiveWorkspaceId,
  listWorkspaces,
  removeWorkspaceEntry,
  workspaceDbSuffix,
} from "../data/workspaceState";
import { switchWorkspace } from "../data/workspaces";
import { getSessionUserId } from "../auth/sessionUserId";
import type { Snapshot, SnapshotWorkspaces } from "./snapshot";

export const SYNC_SELECTION_STORAGE_KEY = "panga_sync_selection";

export interface SyncSelectionState {
  excludedWorkspaceIds: string[];
  driveOnlyMediaIds: string[];
}

export class DriveRemoteChangedError extends Error {
  constructor(
    message = "Google Drive backup changed on another device before upload completed. Review Drive sync and try again."
  ) {
    super(message);
    this.name = "DriveRemoteChangedError";
  }
}

function emptySelection(): SyncSelectionState {
  return { excludedWorkspaceIds: [], driveOnlyMediaIds: [] };
}

export function getSyncSelection(): SyncSelectionState {
  try {
    if (typeof window === "undefined" || !window.localStorage) return emptySelection();
    const raw = window.localStorage.getItem(SYNC_SELECTION_STORAGE_KEY);
    if (!raw) return emptySelection();
    const parsed = JSON.parse(raw) as Partial<SyncSelectionState>;
    const excludedWorkspaceIds = Array.isArray(parsed.excludedWorkspaceIds)
      ? [
          ...new Set(
            parsed.excludedWorkspaceIds.filter(
              (id): id is string => typeof id === "string" && id.trim().length > 0 && id !== DEFAULT_WORKSPACE_ID
            )
          ),
        ]
      : [];
    const driveOnlyMediaIds = Array.isArray(parsed.driveOnlyMediaIds)
      ? [
          ...new Set(
            parsed.driveOnlyMediaIds.filter(
              (id): id is string => typeof id === "string" && id.trim().length > 0
            )
          ),
        ]
      : [];
    return { excludedWorkspaceIds, driveOnlyMediaIds };
  } catch {
    return emptySelection();
  }
}

export function setSyncSelection(next: Partial<SyncSelectionState>): SyncSelectionState {
  const cur = getSyncSelection();
  const merged: SyncSelectionState = {
    excludedWorkspaceIds:
      next.excludedWorkspaceIds !== undefined
        ? [
            ...new Set(
              next.excludedWorkspaceIds.filter(
                (id) => typeof id === "string" && id.trim().length > 0 && id !== DEFAULT_WORKSPACE_ID
              )
            ),
          ]
        : cur.excludedWorkspaceIds,
    driveOnlyMediaIds:
      next.driveOnlyMediaIds !== undefined
        ? [...new Set(next.driveOnlyMediaIds.filter((id) => typeof id === "string" && id.trim().length > 0))]
        : cur.driveOnlyMediaIds,
  };
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      if (merged.excludedWorkspaceIds.length === 0 && merged.driveOnlyMediaIds.length === 0) {
        window.localStorage.removeItem(SYNC_SELECTION_STORAGE_KEY);
      } else {
        window.localStorage.setItem(SYNC_SELECTION_STORAGE_KEY, JSON.stringify(merged));
      }
      window.dispatchEvent(new CustomEvent("panga-sync-selection-updated"));
    }
  } catch {
    // Ignore storage quota errors
  }
  return merged;
}

export function clearSyncSelection(): void {
  setSyncSelection({ excludedWorkspaceIds: [], driveOnlyMediaIds: [] });
}

export function isWorkspaceExcluded(workspaceId: string): boolean {
  if (!workspaceId || workspaceId === DEFAULT_WORKSPACE_ID) return false;
  return getSyncSelection().excludedWorkspaceIds.includes(workspaceId);
}

export function setWorkspaceExcluded(workspaceId: string, excluded: boolean): SyncSelectionState {
  if (!workspaceId || workspaceId === DEFAULT_WORKSPACE_ID) return getSyncSelection();
  const cur = getSyncSelection();
  const nextIds = excluded
    ? [...cur.excludedWorkspaceIds, workspaceId]
    : cur.excludedWorkspaceIds.filter((id) => id !== workspaceId);
  return setSyncSelection({ excludedWorkspaceIds: nextIds });
}

export function isMediaDriveOnly(mediaId: string): boolean {
  if (!mediaId) return false;
  return getSyncSelection().driveOnlyMediaIds.includes(mediaId);
}

export function setMediaDriveOnlyFlag(mediaId: string, driveOnly: boolean): SyncSelectionState {
  if (!mediaId) return getSyncSelection();
  const cur = getSyncSelection();
  const nextIds = driveOnly
    ? [...cur.driveOnlyMediaIds, mediaId]
    : cur.driveOnlyMediaIds.filter((id) => id !== mediaId);
  return setSyncSelection({ driveOnlyMediaIds: nextIds });
}

function getNormalizedWorkspaceItems(snapshot: Snapshot): SnapshotWorkspaces["items"] {
  if (snapshot.workspaces?.items && snapshot.workspaces.items.length > 0) {
    return snapshot.workspaces.items;
  }
  return [
    {
      id: DEFAULT_WORKSPACE_ID,
      name: "Main",
      data: snapshot.data || {},
    },
  ];
}

function tombstoneBelongsToWorkspaces(key: string, workspaceIds: Set<string>): boolean {
  if (!key.startsWith("workspace:")) return false;
  const rest = key.slice("workspace:".length);
  const colonIdx = rest.indexOf(":");
  if (colonIdx <= 0) return false;
  const wsId = rest.slice(0, colonIdx);
  return workspaceIds.has(wsId);
}

/**
 * Pure read-modify-write combiner for selective push:
 * - Keeps all non-excluded workspaces from localSnapshot.
 * - Preserves every excluded workspace byte-for-byte unchanged from remoteSnapshot.
 * - Drops any local deletion tombstones for excluded workspaces while keeping remote tombstones
 *   for those workspaces untouched.
 */
export function buildSelectivePushSnapshot(
  localSnapshot: Snapshot,
  remoteSnapshot: Snapshot | null,
  excludedWorkspaceIds: string[]
): Snapshot {
  const excludedSet = new Set(excludedWorkspaceIds.filter((id) => id && id !== DEFAULT_WORKSPACE_ID));
  if (excludedSet.size === 0 || !remoteSnapshot) {
    return localSnapshot;
  }

  const localItems = getNormalizedWorkspaceItems(localSnapshot);
  const remoteItems = getNormalizedWorkspaceItems(remoteSnapshot);

  const combinedItems: SnapshotWorkspaces["items"] = [];
  const seenIds = new Set<string>();

  for (const item of localItems) {
    if (excludedSet.has(item.id)) continue;
    seenIds.add(item.id);
    combinedItems.push(item);
  }

  for (const remoteItem of remoteItems) {
    if (excludedSet.has(remoteItem.id) && !seenIds.has(remoteItem.id)) {
      seenIds.add(remoteItem.id);
      // Preserve excluded workspace byte-for-byte unchanged from remote
      combinedItems.push(remoteItem);
    }
  }

  // Merge tombstones: take local tombstones for non-excluded scopes, and remote tombstones for excluded workspaces
  const combinedTombstones: Record<string, number> = {};
  if (localSnapshot.tombstones) {
    for (const [k, v] of Object.entries(localSnapshot.tombstones)) {
      if (!tombstoneBelongsToWorkspaces(k, excludedSet)) {
        combinedTombstones[k] = v;
      }
    }
  }
  if (remoteSnapshot.tombstones) {
    for (const [k, v] of Object.entries(remoteSnapshot.tombstones)) {
      if (tombstoneBelongsToWorkspaces(k, excludedSet)) {
        combinedTombstones[k] = v;
      }
    }
  }

  const activeId =
    localSnapshot.workspaces?.activeId && !excludedSet.has(localSnapshot.workspaces.activeId)
      ? localSnapshot.workspaces.activeId
      : DEFAULT_WORKSPACE_ID;
  const activeItem = combinedItems.find((w) => w.id === activeId) ?? combinedItems[0];

  const hasTombstones = Object.keys(combinedTombstones).length > 0;
  return {
    ...localSnapshot,
    data: activeItem ? activeItem.data : localSnapshot.data,
    ...(combinedItems.length > 1
      ? {
          workspaces: {
            activeId: activeItem ? activeItem.id : DEFAULT_WORKSPACE_ID,
            items: combinedItems,
          },
        }
      : {}),
    ...(hasTombstones ? { tombstones: combinedTombstones } : { tombstones: undefined }),
  };
}

/**
 * Strips excluded workspaces from an incoming remote snapshot before importing
 * onto this device so left-out workspaces stay on Drive and off this device.
 */
export function filterSnapshotForDeviceSelection(
  remoteSnapshot: Snapshot,
  excludedWorkspaceIds: string[]
): Snapshot {
  const excludedSet = new Set(excludedWorkspaceIds.filter((id) => id && id !== DEFAULT_WORKSPACE_ID));
  if (excludedSet.size === 0 || !remoteSnapshot.workspaces?.items) {
    return remoteSnapshot;
  }
  const kept = remoteSnapshot.workspaces.items.filter((w) => !excludedSet.has(w.id));
  if (kept.length === 0) return remoteSnapshot;
  const activeId = kept.some((w) => w.id === remoteSnapshot.workspaces?.activeId)
    ? (remoteSnapshot.workspaces!.activeId as string)
    : DEFAULT_WORKSPACE_ID;
  const activeItem = kept.find((w) => w.id === activeId) ?? kept[0];
  return {
    ...remoteSnapshot,
    data: activeItem.data,
    ...(kept.length > 1
      ? {
          workspaces: {
            activeId: activeItem.id,
            items: kept,
          },
        }
      : { workspaces: undefined }),
  };
}

/**
 * Removes a non-default workspace from THIS device only ("Stays on Drive, not on this device").
 * Runs inside withoutHistory so NO undo entry and NO deletion tombstones are written,
 * and records the workspace ID in device-local excludedWorkspaceIds.
 */
export async function removeWorkspaceFromThisDeviceOnly(workspaceId: string): Promise<boolean> {
  if (!workspaceId || workspaceId === DEFAULT_WORKSPACE_ID) return false;
  const existsLocally = listWorkspaces().some((w) => w.id === workspaceId);

  setWorkspaceExcluded(workspaceId, true);

  if (!existsLocally) {
    return true;
  }

  await withoutHistory(async () => {
    if (getActiveWorkspaceId() === workspaceId) {
      await switchWorkspace(DEFAULT_WORKSPACE_ID);
    }
    removeWorkspaceEntry(workspaceId);
    const userId = getSessionUserId();
    const base = userId ? `panga-db-${userId}` : "panga-db-guest";
    try {
      await Dexie.delete(`${base}${workspaceDbSuffix(workspaceId)}`);
    } catch {
      // Ignore delete race if DB was never opened
    }
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-workspaces-updated"));
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }
  return true;
}

/**
 * Marks a media item as "Keep on Drive only" (or back to "Keep on this device").
 * When enabling Drive-only, deletes ONLY the cached local blob from mediaBlobs while
 * keeping the mediaItems route intact. Requires the file to already be uploaded to Drive.
 */
export async function setMediaKeepOnDriveOnly(
  mediaId: string,
  driveOnly: boolean
): Promise<{ ok: boolean; reason?: string }> {
  if (!db.isOpen()) await db.open();
  const item = await db.mediaItems.get(mediaId);
  if (!item) {
    return { ok: false, reason: "Media item not found on this device." };
  }
  if (driveOnly) {
    if (!item.driveFileId) {
      return {
        ok: false,
        reason: "Upload this file to Google Drive before removing its local copy.",
      };
    }
    await db.mediaBlobs.delete(mediaId);
    setMediaDriveOnlyFlag(mediaId, true);
  } else {
    setMediaDriveOnlyFlag(mediaId, false);
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }
  return { ok: true };
}

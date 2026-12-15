// src/sync/driveRevisions.ts
// Google Drive revision history & panga/exports browser (Phase 5a).
// Uses the existing drive.file OAuth scope to list, preview, pin, and selectively
// restore workspaces from older revisions of panga-backup.json, plus browse/download
// files stored in panga/exports.

import { invalidateDriveAccessToken } from "./googleAuth";
import {
  DriveAuthExpiredError,
  mergeSnapshots,
} from "./googleDriveSync";
import { findDriveExportsFolder } from "./googleDriveExport";
import {
  exportSnapshot,
  importSnapshot,
  validateSnapshot,
  type Snapshot,
  type SnapshotWorkspaces,
} from "./snapshot";
import {
  DEFAULT_WORKSPACE_ID,
  getActiveWorkspaceId,
  listWorkspaces,
  replaceWorkspaceEntries,
} from "../data/workspaceState";
import { importWorkspaceDbState } from "../data/db";
import {
  clearHistory,
  getTombstones,
  setTombstones,
  withoutHistory,
} from "../data/historyCore";
import { setWorkspaceExcluded } from "./selection";

const DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";

export interface DriveRevisionMeta {
  id: string;
  modifiedTime: string;
  size?: number;
  keepForever?: boolean;
}

export interface DriveExportFileMeta {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  size?: number;
}

export interface SnapshotWorkspaceSummary {
  id: string;
  name: string;
  parentWorkspaceId?: string | null;
  archived?: boolean;
  itemCount: number;
  tasks: number;
  notes: number;
  links: number;
  lists: number;
  media: number;
  thoughts: number;
  vocab: number;
}

async function driveRevisionFetch(
  url: string,
  token: string,
  init?: RequestInit
): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    invalidateDriveAccessToken();
    throw new DriveAuthExpiredError();
  }
  return res;
}

/**
 * Lists revisions Google Drive still keeps for panga-backup.json.
 * Exact Drive v3 fields: revisions(id,modifiedTime,size,keepForever).
 */
export async function listDriveBackupRevisions(
  token: string,
  fileId: string
): Promise<DriveRevisionMeta[]> {
  const params = new URLSearchParams({
    fields: "revisions(id,modifiedTime,size,keepForever)",
    pageSize: "50",
  });
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}/revisions?${params.toString()}`;
  const res = await driveRevisionFetch(url, token);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Could not list Drive versions (${res.status}): ${text || res.statusText}`
    );
  }
  const json = (await res.json()) as {
    revisions?: Array<{
      id: string;
      modifiedTime?: string;
      size?: string | number;
      keepForever?: boolean;
    }>;
  };
  const items: DriveRevisionMeta[] = (json.revisions ?? [])
    .filter((r) => r && typeof r.id === "string")
    .map((r) => ({
      id: r.id,
      modifiedTime: r.modifiedTime || "",
      ...(r.size !== undefined ? { size: Number(r.size) } : {}),
      keepForever: Boolean(r.keepForever),
    }));

  items.sort((a, b) => Date.parse(b.modifiedTime || "0") - Date.parse(a.modifiedTime || "0"));
  return items;
}

/**
 * Downloads and validates one revision's JSON snapshot from Google Drive.
 */
export async function downloadDriveRevision(
  token: string,
  fileId: string,
  revisionId: string
): Promise<Snapshot> {
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revisionId)}?alt=media`;
  const res = await driveRevisionFetch(url, token);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Could not download Drive version (${res.status}): ${text || res.statusText}`
    );
  }
  const raw = (await res.json()) as unknown;
  const snapshot = validateSnapshot(raw);
  if (!snapshot) {
    throw new Error("That Google Drive version is not a valid Panga backup.");
  }
  return snapshot;
}

/**
 * Pins or unpins a Google Drive revision (keepForever) so Drive does not auto-prune it.
 */
export async function pinDriveRevision(
  token: string,
  fileId: string,
  revisionId: string,
  keepForever: boolean
): Promise<DriveRevisionMeta> {
  const params = new URLSearchParams({
    fields: "id,modifiedTime,size,keepForever",
  });
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revisionId)}?${params.toString()}`;
  const res = await driveRevisionFetch(url, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({ keepForever }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Could not update Drive version pin (${res.status}): ${text || res.statusText}`
    );
  }
  const updated = (await res.json()) as {
    id?: string;
    modifiedTime?: string;
    size?: string | number;
    keepForever?: boolean;
  };
  return {
    id: updated.id || revisionId,
    modifiedTime: updated.modifiedTime || "",
    ...(updated.size !== undefined ? { size: Number(updated.size) } : {}),
    keepForever: Boolean(updated.keepForever ?? keepForever),
  };
}

/**
 * Lists exported files stored in "panga/exports" on Google Drive.
 */
export async function listDriveExports(token: string): Promise<DriveExportFileMeta[]> {
  const folderId = await findDriveExportsFolder(token);
  if (!folderId) return [];
  const params = new URLSearchParams({
    q: `'${folderId}' in parents and trashed = false`,
    spaces: "drive",
    orderBy: "modifiedTime desc",
    pageSize: "100",
    fields: "files(id,name,mimeType,modifiedTime,size)",
  });
  const res = await driveRevisionFetch(`${DRIVE_FILES_API}?${params.toString()}`, token);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Could not list Drive exports (${res.status}): ${text || res.statusText}`
    );
  }
  const json = (await res.json()) as {
    files?: Array<{
      id: string;
      name?: string;
      mimeType?: string;
      modifiedTime?: string;
      size?: string | number;
    }>;
  };
  return (json.files ?? [])
    .filter((f) => f && typeof f.id === "string")
    .map((f) => ({
      id: f.id,
      name: f.name || "export",
      mimeType: f.mimeType || "application/octet-stream",
      modifiedTime: f.modifiedTime || "",
      ...(f.size !== undefined ? { size: Number(f.size) } : {}),
    }));
}

/**
 * Downloads an exported file from Google Drive by fileId.
 */
export async function downloadDriveExportFile(token: string, fileId: string): Promise<Blob> {
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`;
  const res = await driveRevisionFetch(url, token);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Could not download export file (${res.status}): ${text || res.statusText}`
    );
  }
  return res.blob();
}

export function extractSnapshotWorkspaces(snapshot: Snapshot): SnapshotWorkspaces["items"] {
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

export function summarizeSnapshotWorkspaces(snapshot: Snapshot): SnapshotWorkspaceSummary[] {
  const items = extractSnapshotWorkspaces(snapshot);
  return items.map((w) => {
    const d = w.data || {};
    const tasks = Array.isArray(d.tasks) ? d.tasks.length : 0;
    const notes = Array.isArray(d.notes) ? d.notes.length : 0;
    const links = Array.isArray(d.links) ? d.links.length : 0;
    const lists = Array.isArray(d.lists) ? d.lists.length : 0;
    const media = Array.isArray(d.mediaItems) ? d.mediaItems.length : 0;
    const thoughts =
      (Array.isArray(d.thoughts) ? d.thoughts.length : 0) +
      (Array.isArray(d.trainOfThought) ? d.trainOfThought.length : 0);
    const vocab = Array.isArray(d.vocabEntries) ? d.vocabEntries.length : 0;
    const resources = Array.isArray(d.resources) ? d.resources.length : 0;
    return {
      id: w.id,
      name: w.name || (w.id === DEFAULT_WORKSPACE_ID ? "Main" : "Workspace"),
      ...(w.parentWorkspaceId !== undefined ? { parentWorkspaceId: w.parentWorkspaceId } : {}),
      ...(w.archived ? { archived: true } : {}),
      tasks,
      notes,
      links,
      lists,
      media,
      thoughts,
      vocab,
      itemCount: tasks + notes + links + lists + media + thoughts + vocab + resources,
    };
  });
}

/**
 * Removes all deletion tombstones scoped to any of the given workspace IDs
 * so a subsequent mergeSnapshots() never re-deletes restored items.
 */
export function clearTombstonesForWorkspaces(workspaceIds: string[]): void {
  const idSet = new Set(workspaceIds.filter(Boolean));
  if (idSet.size === 0) return;
  const current = getTombstones();
  const next: Record<string, number> = {};
  for (const [key, ts] of Object.entries(current)) {
    let belongs = false;
    if (key.startsWith("workspace:")) {
      const rest = key.slice("workspace:".length);
      const colonIdx = rest.indexOf(":");
      if (colonIdx > 0 && idSet.has(rest.slice(0, colonIdx))) {
        belongs = true;
      }
    }
    if (!belongs) {
      next[key] = ts;
    }
  }
  setTombstones(next);
}

/**
 * Selectively restores one or more workspaces from a Drive revision snapshot onto this device.
 * - "merge": merges only the selected workspaces (latest edit wins) while leaving unselected local workspaces untouched.
 * - "replace": replaces ONLY the selected workspaces with the revision's rows, clears all deletion tombstones
 *   for those workspaces so the next Drive merge keeps the restored rows, and leaves unselected workspaces untouched.
 */
export async function restoreWorkspacesFromRevision(
  revisionSnapshot: Snapshot,
  options: {
    workspaceIds: string[];
    mode: "merge" | "replace";
  }
): Promise<{ restoredCount: number }> {
  const selectedIds = [...new Set(options.workspaceIds.filter(Boolean))];
  if (selectedIds.length === 0) {
    return { restoredCount: 0 };
  }

  const revWorkspaces = extractSnapshotWorkspaces(revisionSnapshot);
  const selectedRevItems = revWorkspaces.filter((w) => selectedIds.includes(w.id));
  if (selectedRevItems.length === 0) {
    return { restoredCount: 0 };
  }

  // Re-include any restored workspace that had been left out on this device
  for (const w of selectedRevItems) {
    setWorkspaceExcluded(w.id, false);
  }

  if (options.mode === "merge") {
    const localSnap = await exportSnapshot();
    const localItems = extractSnapshotWorkspaces(localSnap);
    const localById = new Map(localItems.map((w) => [w.id, w]));

    // Build a scoped snapshot containing only the selected workspaces from the revision
    const scopedRevision: Snapshot = {
      ...revisionSnapshot,
      data: selectedRevItems[0].data,
      workspaces: {
        activeId: selectedRevItems[0].id,
        items: selectedRevItems,
      },
      accountData: localSnap.accountData,
      // Do not import revision tombstones for unselected workspaces
      tombstones: undefined,
    };

    const mergedAll = mergeSnapshots(localSnap, scopedRevision);
    const mergedById = new Map(extractSnapshotWorkspaces(mergedAll).map((w) => [w.id, w]));
    const selectedSet = new Set(selectedIds);

    // Keep unselected local workspaces completely untouched; take merged versions only for selected IDs
    const finalItems: SnapshotWorkspaces["items"] = [];
    const seen = new Set<string>();
    for (const localItem of localItems) {
      seen.add(localItem.id);
      if (selectedSet.has(localItem.id)) {
        finalItems.push(mergedById.get(localItem.id) ?? localItem);
      } else {
        finalItems.push(localItem);
      }
    }
    for (const revItem of selectedRevItems) {
      if (!seen.has(revItem.id)) {
        seen.add(revItem.id);
        finalItems.push(mergedById.get(revItem.id) ?? revItem);
      }
    }

    const activeId = localById.has(getActiveWorkspaceId())
      ? getActiveWorkspaceId()
      : DEFAULT_WORKSPACE_ID;
    const activeItem = finalItems.find((w) => w.id === activeId) ?? finalItems[0];
    const finalSnap: Snapshot = {
      ...localSnap,
      data: activeItem.data,
      ...(finalItems.length > 1 ? { workspaces: { activeId: activeItem.id, items: finalItems } } : {}),
    };

    await importSnapshot(finalSnap);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-workspaces-updated"));
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    }
    return { restoredCount: selectedRevItems.length };
  }

  // mode === "replace": replace ONLY the selected workspaces in local IndexedDB and clear their tombstones.
  clearHistory();
  await withoutHistory(async () => {
    const existingList = listWorkspaces();
    const byId = new Map(existingList.map((w) => [w.id, { ...w }]));

    for (const revWs of selectedRevItems) {
      const existingMeta = byId.get(revWs.id);
      byId.set(revWs.id, {
        id: revWs.id,
        name: revWs.name || existingMeta?.name || (revWs.id === DEFAULT_WORKSPACE_ID ? "Main" : "Workspace"),
        ...(revWs.parentWorkspaceId !== undefined ? { parentWorkspaceId: revWs.parentWorkspaceId } : {}),
        ...(revWs.archived === true ? { archived: true } : {}),
      });
    }

    replaceWorkspaceEntries([...byId.values()]);

    for (const revWs of selectedRevItems) {
      await importWorkspaceDbState(revWs.id, revWs.data, { includeSecrets: true });
    }

    // Clear all deletion tombstones for restored workspaces so the next merge keeps every restored item!
    clearTombstonesForWorkspaces(selectedRevItems.map((w) => w.id));
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-workspaces-updated"));
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }
  return { restoredCount: selectedRevItems.length };
}

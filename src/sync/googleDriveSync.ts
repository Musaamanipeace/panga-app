// src/sync/googleDriveSync.ts
// Google Drive backup & conflict-guarded sync for Panga JSON snapshots.
// All mutating Drive or local restore actions must be explicitly confirmed by the user.

import {
  exportSnapshot,
  importSnapshot,
  validateSnapshot,
  SNAPSHOT_VERSION,
  type Snapshot,
  type SnapshotWorkspaces,
} from "./snapshot";
import { invalidateDriveAccessToken, trySilentRefreshToken } from "./googleAuth";
import { DEFAULT_WORKSPACE_ID, DEFAULT_WORKSPACE_NAME } from "../data/workspaceState";
import { tombstoneKey, type HistoryScope } from "../data/historyCore";
import {
  buildSelectivePushSnapshot,
  DriveRemoteChangedError,
  filterSnapshotForDeviceSelection,
  getSyncSelection,
} from "./selection";
import { waitForIdleSlice } from "./idleWork";
import { isUserBusy } from "./userIdle";

export const DRIVE_BACKUP_FILENAME = "panga-backup.json";
/** Folder in the user's Drive that holds the backup. Created on first save. */
export const DRIVE_FOLDER_NAME = "panga";
const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";

const DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";
const BASELINE_STORAGE_KEY = "panga_drive_sync_baseline";
const LOCAL_MUTATION_STORAGE_KEY = "panga_drive_local_mutation_at";
const PENDING_CHANGES_STORAGE_KEY = "panga_drive_pending_changes";

export interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime: string | null;
  size: number | null;
  version?: string | null;
  md5Checksum?: string | null;
}

export interface SnapshotSummary {
  exportedAt: string | null;
  latestRecordAt: number;
  workspaces: number;
  tasks: number;
  taskLists: number;
  lists?: number;
  notes: number;
  links: number;
  reminders: number;
  clips: number;
  thoughts: number;
  media?: number;
  vocab?: number;
}

export type DriveSyncStatus =
  | "no_remote"
  | "in_sync"
  | "local_ahead"
  | "remote_ahead"
  | "conflict";

export interface DriveSyncBaseline {
  uid: string;
  fileId: string;
  fileName: string;
  remoteModifiedTime: string | null;
  remoteVersion?: string | null;
  remoteMd5Checksum?: string | null;
  lastSyncedAt: string;
  lastSyncedDigest: string;
}

export interface DriveSyncReport {
  status: DriveSyncStatus;
  localSnapshot: Snapshot;
  localSummary: SnapshotSummary;
  localDigest: string;
  remoteFile: DriveFileMeta | null;
  remoteSnapshot: Snapshot | null;
  remoteSummary: SnapshotSummary | null;
  remoteDigest: string | null;
  baseline: DriveSyncBaseline | null;
  checkedAt: string;
}

export class DriveAuthExpiredError extends Error {
  constructor(message = "Your Google Drive session expired. Please reconnect Google Drive.") {
    super(message);
    this.name = "DriveAuthExpiredError";
  }
}

function baselineKey(uid?: string | null): string {
  return `${BASELINE_STORAGE_KEY}_${uid || "default"}`;
}

export function getDriveSyncBaseline(uid?: string | null): DriveSyncBaseline | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw = localStorage.getItem(baselineKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DriveSyncBaseline;
    return parsed && typeof parsed.fileId === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function saveDriveSyncBaseline(baseline: DriveSyncBaseline): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  localStorage.setItem(baselineKey(baseline.uid), JSON.stringify(baseline));
  clearPendingLocalChanges();
}

export function clearDriveSyncBaseline(uid?: string | null): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  localStorage.removeItem(baselineKey(uid));
}

export function markLocalMutation(): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  localStorage.setItem(LOCAL_MUTATION_STORAGE_KEY, String(Date.now()));
  const next = getPendingLocalChangesCount() + 1;
  localStorage.setItem(PENDING_CHANGES_STORAGE_KEY, String(next));
}

export function getPendingLocalChangesCount(): number {
  if (typeof window === "undefined" || !window.localStorage) return 0;
  const raw = Number(localStorage.getItem(PENDING_CHANGES_STORAGE_KEY) || "0");
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

export function clearPendingLocalChanges(): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  localStorage.removeItem(PENDING_CHANGES_STORAGE_KEY);
}

export function getLastLocalMutationAt(): number {
  if (typeof window === "undefined" || !window.localStorage) return 0;
  const raw = Number(localStorage.getItem(LOCAL_MUTATION_STORAGE_KEY) || "0");
  return Number.isFinite(raw) ? raw : 0;
}

function collectWorkspaceData(snap: Snapshot): Array<Record<string, any[]>> {
  if (snap.workspaces?.items && snap.workspaces.items.length > 0) {
    return snap.workspaces.items.map((w) => w.data || {});
  }
  return [snap.data || {}];
}

export function summarizeSnapshot(snap: Snapshot): SnapshotSummary {
  const datasets = collectWorkspaceData(snap);
  let latestRecordAt = 0;
  let tasks = 0;
  let taskLists = 0;
  let lists = 0;
  let notes = 0;
  let links = 0;
  let reminders = 0;
  let clips = 0;
  let thoughts = 0;
  let media = 0;
  let vocab = 0;

  const scanTimestamps = (rows: any[]) => {
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const ts = Math.max(
        typeof row.updatedAt === "number" ? row.updatedAt : 0,
        typeof row.createdAt === "number" ? row.createdAt : 0
      );
      if (ts > latestRecordAt) latestRecordAt = ts;
    }
  };

  for (const data of datasets) {
    tasks += Array.isArray(data.tasks) ? data.tasks.length : 0;
    taskLists += Array.isArray(data.taskLists) ? data.taskLists.length : 0;
    lists += Array.isArray(data.lists) ? data.lists.length : 0;
    notes += Array.isArray(data.notes) ? data.notes.length : 0;
    links += Array.isArray(data.links) ? data.links.length : 0;
    if (!snap.accountData) {
      reminders += Array.isArray(data.reminders) ? data.reminders.length : 0;
    }
    clips += Array.isArray(data.clips) ? data.clips.length : 0;
    thoughts += Array.isArray(data.thoughts) ? data.thoughts.length : 0;
    media += Array.isArray(data.mediaItems) ? data.mediaItems.length : 0;
    vocab += Array.isArray(data.vocabEntries) ? data.vocabEntries.length : 0;

    for (const rows of Object.values(data)) {
      if (Array.isArray(rows)) scanTimestamps(rows);
    }
  }

  if (snap.accountData) {
    if (Array.isArray(snap.accountData.reminders)) {
      reminders = snap.accountData.reminders.length;
      scanTimestamps(snap.accountData.reminders);
    }
    if (Array.isArray(snap.accountData.reminderFolders)) {
      scanTimestamps(snap.accountData.reminderFolders);
    }
    if (Array.isArray(snap.accountData.dailyInsights)) {
      scanTimestamps(snap.accountData.dailyInsights);
    }
    if (Array.isArray(snap.accountData.greengoProblems)) {
      scanTimestamps(snap.accountData.greengoProblems);
    }
    if (Array.isArray(snap.accountData.susCases)) {
      scanTimestamps(snap.accountData.susCases);
    }
    if (Array.isArray(snap.accountData.vocabEntries)) {
      vocab += snap.accountData.vocabEntries.length;
      scanTimestamps(snap.accountData.vocabEntries);
    }
    if (Array.isArray(snap.accountData.dictionaryCache)) {
      scanTimestamps(snap.accountData.dictionaryCache);
    }
  }

  return {
    exportedAt: snap.metadata?.exportedAt ?? null,
    latestRecordAt,
    workspaces: datasets.length,
    tasks,
    taskLists,
    lists,
    notes,
    links,
    reminders,
    clips,
    thoughts,
    media,
    vocab,
  };
}

function hasMeaningfulContent(summary: SnapshotSummary): boolean {
  return (
    summary.tasks > 0 ||
    (summary.lists ?? 0) > 0 ||
    summary.notes > 0 ||
    summary.links > 0 ||
    summary.reminders > 0 ||
    summary.clips > 0 ||
    summary.thoughts > 0 ||
    (summary.media ?? 0) > 0 ||
    (summary.vocab ?? 0) > 0 ||
    summary.workspaces > 1
  );
}

/** Deterministic content digest ignoring volatile metadata timestamps so identical DBs match cleanly. */
export function computeSnapshotDigest(snap: Snapshot): string {
  const stable = {
    version: snap.metadata?.version ?? SNAPSHOT_VERSION,
    username: snap.identity?.username ?? "",
    accountData: snap.accountData
      ? sortTablesForDigest({
          reminders: snap.accountData.reminders || [],
          reminderFolders: snap.accountData.reminderFolders || [],
          ...(Array.isArray(snap.accountData.dailyInsights) && snap.accountData.dailyInsights.length > 0
            ? { dailyInsights: snap.accountData.dailyInsights }
            : {}),
          ...(Array.isArray(snap.accountData.greengoProblems) && snap.accountData.greengoProblems.length > 0
            ? { greengoProblems: snap.accountData.greengoProblems }
            : {}),
          ...(Array.isArray(snap.accountData.susCases) && snap.accountData.susCases.length > 0
            ? { susCases: snap.accountData.susCases }
            : {}),
          ...(Array.isArray(snap.accountData.vocabEntries) && snap.accountData.vocabEntries.length > 0
            ? { vocabEntries: snap.accountData.vocabEntries }
            : {}),
          ...(Array.isArray(snap.accountData.dictionaryCache) && snap.accountData.dictionaryCache.length > 0
            ? { dictionaryCache: snap.accountData.dictionaryCache }
            : {}),
        })
      : null,
    data: sortTablesForDigest(snap.data || {}),
    workspaces: snap.workspaces
      ? {
          activeId: snap.workspaces.activeId,
          items: [...snap.workspaces.items]
            .sort((a, b) => a.id.localeCompare(b.id))
            .map((w) => ({
              id: w.id,
              name: w.name,
              parentWorkspaceId: w.parentWorkspaceId ?? null,
              ...(w.archived === true ? { archived: true } : {}),
              data: sortTablesForDigest(w.data || {}),
            })),
        }
      : null,
    ...(snap.tombstones && Object.keys(snap.tombstones).length > 0
      ? {
          tombstones: Object.fromEntries(
            Object.entries(snap.tombstones).sort(([a], [b]) => a.localeCompare(b))
          ),
        }
      : {}),
  };
  const json = JSON.stringify(stable);
  // FNV-1a 32-bit hash encoded as base36 with byte length for fast collision-resistant comparison.
  let hash = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) {
    hash ^= json.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(36)}_${json.length}`;
}

function sortTablesForDigest(data: Record<string, any[]>): Record<string, any[]> {
  const out: Record<string, any[]> = {};
  for (const key of Object.keys(data).sort()) {
    const rows = Array.isArray(data[key]) ? data[key] : [];
    out[key] = [...rows].sort((a, b) => {
      const ka = String(a?.id ?? a?.key ?? "");
      const kb = String(b?.id ?? b?.key ?? "");
      return ka.localeCompare(kb);
    });
  }
  return out;
}

export function classifyDriveSync(params: {
  localSnapshot: Snapshot;
  remoteFile: DriveFileMeta | null;
  remoteSnapshot: Snapshot | null;
  baseline: DriveSyncBaseline | null;
}): {
  status: DriveSyncStatus;
  localDigest: string;
  remoteDigest: string | null;
  localSummary: SnapshotSummary;
  remoteSummary: SnapshotSummary | null;
} {
  const { localSnapshot, remoteFile, remoteSnapshot, baseline } = params;
  const localDigest = computeSnapshotDigest(localSnapshot);
  const localSummary = summarizeSnapshot(localSnapshot);

  if (!remoteFile || !remoteSnapshot) {
    return {
      status: "no_remote",
      localDigest,
      remoteDigest: null,
      localSummary,
      remoteSummary: null,
    };
  }

  const remoteDigest = computeSnapshotDigest(remoteSnapshot);
  const remoteSummary = summarizeSnapshot(remoteSnapshot);

  if (localDigest === remoteDigest) {
    return {
      status: "in_sync",
      localDigest,
      remoteDigest,
      localSummary,
      remoteSummary,
    };
  }

  if (baseline && baseline.fileId === remoteFile.id) {
    const localChanged = localDigest !== baseline.lastSyncedDigest;
    const remoteChanged =
      remoteDigest !== baseline.lastSyncedDigest ||
      (Boolean(remoteFile.modifiedTime) &&
        Boolean(baseline.remoteModifiedTime) &&
        remoteFile.modifiedTime !== baseline.remoteModifiedTime);

    if (localChanged && remoteChanged) {
      return { status: "conflict", localDigest, remoteDigest, localSummary, remoteSummary };
    }
    if (remoteChanged && !localChanged) {
      return { status: "remote_ahead", localDigest, remoteDigest, localSummary, remoteSummary };
    }
    if (localChanged && !remoteChanged) {
      return { status: "local_ahead", localDigest, remoteDigest, localSummary, remoteSummary };
    }
    return { status: "conflict", localDigest, remoteDigest, localSummary, remoteSummary };
  }

  const localHasData = hasMeaningfulContent(localSummary);
  const remoteHasData = hasMeaningfulContent(remoteSummary);

  if (!localHasData && remoteHasData) {
    return { status: "remote_ahead", localDigest, remoteDigest, localSummary, remoteSummary };
  }
  if (localHasData && !remoteHasData) {
    return { status: "local_ahead", localDigest, remoteDigest, localSummary, remoteSummary };
  }
  return { status: "conflict", localDigest, remoteDigest, localSummary, remoteSummary };
}

function rowTimestamp(row: any): number {
  if (!row || typeof row !== "object") return 0;
  return Math.max(
    typeof row.updatedAt === "number" ? row.updatedAt : 0,
    typeof row.createdAt === "number" ? row.createdAt : 0
  );
}

function mergeTableRows(
  tableName: string,
  localRows: any[],
  remoteRows: any[],
  remoteNewer: boolean,
  tombstoneCtx?: {
    tombstones: Record<string, number>;
    scope: HistoryScope;
    workspaceId: string | null;
  }
): any[] {
  if (tableName === "settings") {
    const map = new Map<string, any>();
    for (const row of localRows) {
      if (row && typeof row.key === "string") map.set(row.key, row);
    }
    for (const row of remoteRows) {
      if (!row || typeof row.key !== "string") continue;
      const existing = map.get(row.key);
      if (!existing || (remoteNewer && row.value !== undefined && row.value !== "")) {
        map.set(row.key, row);
      }
    }
    return [...map.values()];
  }

  const byId = new Map<string, any>();
  const extras: any[] = [];
  for (const row of localRows) {
    if (row && typeof row.id === "string") {
      byId.set(row.id, row);
    } else if (row) {
      extras.push(row);
    }
  }
  for (const row of remoteRows) {
    if (!row || typeof row.id !== "string") {
      if (row) extras.push(row);
      continue;
    }
    const existing = byId.get(row.id);
    if (!existing) {
      byId.set(row.id, row);
      continue;
    }
    const localTs = rowTimestamp(existing);
    const remoteTs = rowTimestamp(row);
    if (remoteTs > localTs) {
      byId.set(row.id, row);
    }
  }

  if (tombstoneCtx && Object.keys(tombstoneCtx.tombstones).length > 0) {
    for (const [id, row] of byId.entries()) {
      const tKey = tombstoneKey(tombstoneCtx.scope, tombstoneCtx.workspaceId, tableName, id);
      const deletedAt = tombstoneCtx.tombstones[tKey];
      if (typeof deletedAt === "number" && deletedAt > rowTimestamp(row)) {
        byId.delete(id);
      }
    }
  }

  return [...byId.values(), ...extras];
}

function mergeTableMaps(
  localData: Record<string, any[]>,
  remoteData: Record<string, any[]>,
  remoteNewer: boolean,
  tombstoneCtx?: {
    tombstones: Record<string, number>;
    scope: HistoryScope;
    workspaceId: string | null;
  }
): Record<string, any[]> {
  const keys = new Set([...Object.keys(localData || {}), ...Object.keys(remoteData || {})]);
  const merged: Record<string, any[]> = {};
  for (const key of keys) {
    const a = Array.isArray(localData?.[key]) ? localData[key] : [];
    const b = Array.isArray(remoteData?.[key]) ? remoteData[key] : [];
    merged[key] = mergeTableRows(key, a, b, remoteNewer, tombstoneCtx);
  }
  return merged;
}

/** Non-destructive record-level merge keeping unique items, newer edits, and deletion tombstones. */
export function mergeSnapshots(localSnap: Snapshot, remoteSnap: Snapshot): Snapshot {
  const localExported = Date.parse(localSnap.metadata?.exportedAt || "") || 0;
  const remoteExported = Date.parse(remoteSnap.metadata?.exportedAt || "") || 0;
  const remoteNewer = remoteExported > localExported;

  const mergedTombstones: Record<string, number> = {};
  for (const src of [localSnap.tombstones, remoteSnap.tombstones]) {
    if (!src || typeof src !== "object") continue;
    for (const [k, v] of Object.entries(src)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        mergedTombstones[k] = Math.max(mergedTombstones[k] ?? 0, v);
      }
    }
  }

  type WsEntry = SnapshotWorkspaces["items"][number];
  const toWorkspaceMap = (snap: Snapshot): Map<string, WsEntry> => {
    const map = new Map<string, WsEntry>();
    if (snap.workspaces?.items && snap.workspaces.items.length > 0) {
      for (const item of snap.workspaces.items) {
        map.set(item.id, {
          id: item.id,
          name: item.name || DEFAULT_WORKSPACE_NAME,
          ...(item.parentWorkspaceId !== undefined ? { parentWorkspaceId: item.parentWorkspaceId } : {}),
          ...(item.archived === true ? { archived: true } : {}),
          data: item.data || {},
        });
      }
    } else {
      map.set(DEFAULT_WORKSPACE_ID, {
        id: DEFAULT_WORKSPACE_ID,
        name: DEFAULT_WORKSPACE_NAME,
        data: snap.data || {},
      });
    }
    return map;
  };

  const localWs = toWorkspaceMap(localSnap);
  const remoteWs = toWorkspaceMap(remoteSnap);
  const allWsIds = new Set([...localWs.keys(), ...remoteWs.keys()]);
  const mergedItems: SnapshotWorkspaces["items"] = [];

  for (const id of allWsIds) {
    const a = localWs.get(id);
    const b = remoteWs.get(id);
    if (a && b) {
      const parentWorkspaceId = a.parentWorkspaceId ?? b.parentWorkspaceId;
      const archived =
        id === DEFAULT_WORKSPACE_ID
          ? false
          : remoteNewer
          ? (b.archived ?? a.archived ?? false)
          : (a.archived ?? b.archived ?? false);
      mergedItems.push({
        id,
        name: a.name || b.name || DEFAULT_WORKSPACE_NAME,
        ...(parentWorkspaceId !== undefined ? { parentWorkspaceId } : {}),
        ...(archived ? { archived: true } : {}),
        data: mergeTableMaps(a.data, b.data, remoteNewer, {
          tombstones: mergedTombstones,
          scope: "workspace",
          workspaceId: id,
        }),
      });
    } else if (a) {
      mergedItems.push({
        ...a,
        data: mergeTableMaps(a.data, {}, remoteNewer, {
          tombstones: mergedTombstones,
          scope: "workspace",
          workspaceId: id,
        }),
      });
    } else if (b) {
      mergedItems.push({
        ...b,
        data: mergeTableMaps({}, b.data, remoteNewer, {
          tombstones: mergedTombstones,
          scope: "workspace",
          workspaceId: id,
        }),
      });
    }
  }

  const activeId =
    localSnap.workspaces?.activeId && mergedItems.some((w) => w.id === localSnap.workspaces!.activeId)
      ? localSnap.workspaces.activeId
      : DEFAULT_WORKSPACE_ID;
  const activeData =
    mergedItems.find((w) => w.id === activeId)?.data ??
    mergedItems[0]?.data ??
    mergeTableMaps(localSnap.data || {}, remoteSnap.data || {}, remoteNewer, {
      tombstones: mergedTombstones,
      scope: "workspace",
      workspaceId: activeId,
    });

  const extractAccountMap = (snap: Snapshot): Record<string, any[]> => {
    if (snap.accountData) {
      return {
        reminders: Array.isArray(snap.accountData.reminders) ? snap.accountData.reminders : [],
        reminderFolders: Array.isArray(snap.accountData.reminderFolders) ? snap.accountData.reminderFolders : [],
        dailyInsights: Array.isArray(snap.accountData.dailyInsights) ? snap.accountData.dailyInsights : [],
        greengoProblems: Array.isArray(snap.accountData.greengoProblems) ? snap.accountData.greengoProblems : [],
        susCases: Array.isArray(snap.accountData.susCases) ? snap.accountData.susCases : [],
        dictionaryCache: Array.isArray(snap.accountData.dictionaryCache) ? snap.accountData.dictionaryCache : [],
      };
    }
    const sources: Array<{ id: string; data: Record<string, any[]> }> =
      snap.workspaces?.items && snap.workspaces.items.length > 0
        ? snap.workspaces.items.map((w) => ({ id: w.id, data: w.data || {} }))
        : [{ id: DEFAULT_WORKSPACE_ID, data: snap.data || {} }];
    const reminders: any[] = [];
    const reminderFolders: any[] = [];
    for (const s of sources) {
      if (Array.isArray(s.data.reminders)) {
        for (const r of s.data.reminders) {
          reminders.push(r && !r.workspaceId ? { ...r, workspaceId: s.id } : r);
        }
      }
      if (Array.isArray(s.data.reminderFolders)) {
        reminderFolders.push(...s.data.reminderFolders);
      }
    }
    return { reminders, reminderFolders };
  };

  const mergedAccountMap = mergeTableMaps(
    extractAccountMap(localSnap),
    extractAccountMap(remoteSnap),
    remoteNewer,
    { tombstones: mergedTombstones, scope: "account", workspaceId: null }
  );

  // Fold any legacy accountData.vocabEntries into the Main workspace's vocabEntries table.
  const legacyVocab = mergeTableRows(
    "vocabEntries",
    Array.isArray(localSnap.accountData?.vocabEntries) ? localSnap.accountData.vocabEntries : [],
    Array.isArray(remoteSnap.accountData?.vocabEntries) ? remoteSnap.accountData.vocabEntries : [],
    remoteNewer
  );
  if (legacyVocab.length > 0) {
    const mainIdx = mergedItems.findIndex((item) => item.id === DEFAULT_WORKSPACE_ID);
    if (mainIdx >= 0) {
      const existingMain = Array.isArray(mergedItems[mainIdx].data.vocabEntries)
        ? mergedItems[mainIdx].data.vocabEntries
        : [];
      mergedItems[mainIdx] = {
        ...mergedItems[mainIdx],
        data: {
          ...mergedItems[mainIdx].data,
          vocabEntries: mergeTableRows("vocabEntries", existingMain, legacyVocab, remoteNewer),
        },
      };
    } else {
      mergedItems.unshift({
        id: DEFAULT_WORKSPACE_ID,
        name: DEFAULT_WORKSPACE_NAME,
        data: { vocabEntries: legacyVocab },
      });
    }
  }

  const stripWorkspaceReminders = (data: Record<string, any[]>): Record<string, any[]> => {
    if (!("reminders" in data) && !("reminderFolders" in data)) return data;
    const { reminders: _r, reminderFolders: _rf, ...rest } = data;
    return rest;
  };

  const cleanedItems = mergedItems.map((item) => ({
    ...item,
    data: stripWorkspaceReminders(item.data),
  }));

  const localIdentity = localSnap.identity;
  const remoteIdentity = remoteSnap.identity;
  const identity = localIdentity?.loggedIn
    ? localIdentity
    : remoteIdentity?.loggedIn
      ? remoteIdentity
      : localIdentity ?? remoteIdentity;

  return {
    metadata: {
      version: SNAPSHOT_VERSION,
      exportedAt: new Date().toISOString(),
      appName: "Panga",
      dbVersion: Math.max(localSnap.metadata?.dbVersion ?? 1, remoteSnap.metadata?.dbVersion ?? 1),
    },
    ...(identity ? { identity } : {}),
    accountData: {
      reminders: mergedAccountMap.reminders || [],
      reminderFolders: mergedAccountMap.reminderFolders || [],
      ...(Array.isArray(mergedAccountMap.dailyInsights) && mergedAccountMap.dailyInsights.length > 0
        ? { dailyInsights: mergedAccountMap.dailyInsights }
        : {}),
      ...(Array.isArray(mergedAccountMap.greengoProblems) && mergedAccountMap.greengoProblems.length > 0
        ? { greengoProblems: mergedAccountMap.greengoProblems }
        : {}),
      ...(Array.isArray(mergedAccountMap.susCases) && mergedAccountMap.susCases.length > 0
        ? { susCases: mergedAccountMap.susCases }
        : {}),
      ...(Array.isArray(mergedAccountMap.dictionaryCache) && mergedAccountMap.dictionaryCache.length > 0
        ? { dictionaryCache: mergedAccountMap.dictionaryCache }
        : {}),
    },
    data: stripWorkspaceReminders(
      cleanedItems.find((w) => w.id === activeId)?.data ?? activeData
    ),
    ...(cleanedItems.length > 1 ? { workspaces: { activeId, items: cleanedItems } } : {}),
    ...(Object.keys(mergedTombstones).length > 0 ? { tombstones: mergedTombstones } : {}),
  };
}

async function driveFetch(
  url: string,
  token: string,
  init?: RequestInit,
  retryCount = 0
): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    if (retryCount === 0 && !isUserBusy()) {
      const renewed = await trySilentRefreshToken({ force: true }).catch(() => null);
      if (renewed) {
        return driveFetch(url, renewed, init, 1);
      }
    }
    invalidateDriveAccessToken();
    throw new DriveAuthExpiredError();
  }
  return res;
}

/** Finds the app's "panga" folder. With the drive.file scope only folders created by Panga are visible. */
export async function findDriveFolder(token: string): Promise<string | null> {
  const params = new URLSearchParams({
    q: `name = '${DRIVE_FOLDER_NAME}' and mimeType = '${DRIVE_FOLDER_MIME}' and trashed = false`,
    spaces: "drive",
    orderBy: "createdTime",
    pageSize: "1",
    fields: "files(id,name)",
  });
  const res = await driveFetch(`${DRIVE_FILES_API}?${params.toString()}`, token);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not check Google Drive (${res.status}): ${text || res.statusText}`);
  }
  const json = (await res.json()) as { files?: Array<{ id: string }> };
  return json.files?.[0]?.id ?? null;
}

/** Returns the "panga" folder id, creating the folder if it does not exist yet. */
export async function ensureDriveFolder(token: string): Promise<string> {
  const existing = await findDriveFolder(token);
  if (existing) return existing;
  const res = await driveFetch(`${DRIVE_FILES_API}?fields=id`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: DRIVE_FOLDER_MIME }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not create the "${DRIVE_FOLDER_NAME}" folder in Google Drive (${res.status}): ${text || res.statusText}`);
  }
  const created = (await res.json()) as { id: string };
  return created.id;
}

export function hasLocalMutationSinceBaseline(baseline: DriveSyncBaseline | null): boolean {
  if (!baseline || !baseline.lastSyncedDigest) return true;
  if (getPendingLocalChangesCount() > 0) return true;
  const baselineSyncedMs = Date.parse(baseline.lastSyncedAt) || 0;
  if (getLastLocalMutationAt() > baselineSyncedMs) return true;
  return false;
}

export function doesRemoteMetaMatchBaseline(
  meta: DriveFileMeta | null | undefined,
  baseline: DriveSyncBaseline | null | undefined
): boolean {
  if (!meta || !baseline) return false;
  if (meta.id !== baseline.fileId) return false;
  if (meta.md5Checksum && baseline.remoteMd5Checksum) {
    if (meta.md5Checksum !== baseline.remoteMd5Checksum) return false;
    if (meta.version && baseline.remoteVersion && meta.version !== baseline.remoteVersion) return false;
    if (meta.modifiedTime && baseline.remoteModifiedTime && meta.modifiedTime !== baseline.remoteModifiedTime) {
      return false;
    }
    return true;
  }
  if (meta.version && baseline.remoteVersion) {
    return meta.version === baseline.remoteVersion;
  }
  if (meta.modifiedTime && baseline.remoteModifiedTime) {
    return meta.modifiedTime === baseline.remoteModifiedTime;
  }
  return false;
}

function emptyReportSnapshot(): Snapshot {
  return {
    metadata: {
      version: SNAPSHOT_VERSION,
      exportedAt: new Date(0).toISOString(),
      appName: "Panga",
      dbVersion: 0,
    },
    data: {},
  };
}

export async function probeDriveBackupMeta(token: string, fileId: string): Promise<DriveFileMeta | null> {
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?fields=id,name,version,modifiedTime,md5Checksum,size`;
  const res = await driveFetch(url, token);
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not check Google Drive backup metadata (${res.status}): ${text || res.statusText}`);
  }
  const meta = (await res.json()) as {
    id?: string;
    name?: string;
    modifiedTime?: string;
    size?: string | number;
    version?: string;
    md5Checksum?: string;
  };
  if (!meta?.id) return null;
  return {
    id: meta.id,
    name: meta.name || DRIVE_BACKUP_FILENAME,
    modifiedTime: meta.modifiedTime ?? null,
    size: meta.size !== undefined && meta.size !== null ? Number(meta.size) : null,
    version: meta.version ?? null,
    md5Checksum: meta.md5Checksum ?? null,
  };
}

export async function findDriveBackupFile(token: string): Promise<DriveFileMeta | null> {
  const folderId = await findDriveFolder(token);
  if (!folderId) return null;
  const params = new URLSearchParams({
    q: `name = '${DRIVE_BACKUP_FILENAME}' and '${folderId}' in parents and trashed = false`,
    spaces: "drive",
    orderBy: "modifiedTime desc",
    pageSize: "5",
    fields: "files(id,name,modifiedTime,size,version,md5Checksum)",
  });
  const res = await driveFetch(`${DRIVE_FILES_API}?${params.toString()}`, token);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not check Google Drive (${res.status}): ${text || res.statusText}`);
  }
  const json = (await res.json()) as {
    files?: Array<{
      id: string;
      name: string;
      modifiedTime?: string;
      size?: string;
      version?: string;
      md5Checksum?: string;
    }>;
  };
  const first = json.files?.[0];
  if (!first) return null;
  return {
    id: first.id,
    name: first.name,
    modifiedTime: first.modifiedTime ?? null,
    size: first.size ? Number(first.size) : null,
    version: first.version ?? null,
    md5Checksum: first.md5Checksum ?? null,
  };
}

export async function downloadDriveBackup(token: string, fileId: string): Promise<Snapshot> {
  const res = await driveFetch(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`, token);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not download Google Drive backup (${res.status}): ${text || res.statusText}`);
  }
  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    throw new Error("The Google Drive backup file is not valid JSON.");
  }
  const snap = validateSnapshot(parsed);
  if (!snap) {
    throw new Error("The Google Drive backup file is missing required Panga snapshot fields.");
  }
  return snap;
}

export interface InspectDriveSyncOptions {
  /** Skip full export and download when baseline matches probe & no local edits exist. */
  quietFastPath?: boolean;
  /** True only on pagehide/visibility hidden/manual clicks. */
  bypassIdleWait?: boolean;
}

/** Read-only preflight check comparing local IndexedDB snapshot vs Google Drive backup. */
export async function inspectDriveSync(
  token: string,
  uid?: string | null,
  opts?: InspectDriveSyncOptions
): Promise<DriveSyncReport> {
  const baseline = getDriveSyncBaseline(uid);
  const quietFastPath = opts?.quietFastPath === true;
  const bypassIdleWait = opts?.bypassIdleWait ?? !quietFastPath;
  const localMutated = hasLocalMutationSinceBaseline(baseline);

  if (quietFastPath && baseline?.fileId && baseline.lastSyncedDigest && !localMutated) {
    const probed = await probeDriveBackupMeta(token, baseline.fileId);
    if (probed && doesRemoteMetaMatchBaseline(probed, baseline)) {
      const synced: DriveSyncBaseline = {
        ...baseline,
        remoteModifiedTime: probed.modifiedTime,
        ...(probed.version !== undefined ? { remoteVersion: probed.version } : {}),
        ...(probed.md5Checksum !== undefined ? { remoteMd5Checksum: probed.md5Checksum } : {}),
        lastSyncedAt: new Date().toISOString(),
      };
      saveDriveSyncBaseline(synced);
      const empty = emptyReportSnapshot();
      return {
        status: "in_sync",
        localSnapshot: empty,
        localSummary: summarizeSnapshot(empty),
        localDigest: baseline.lastSyncedDigest,
        remoteFile: probed,
        remoteSnapshot: null,
        remoteSummary: null,
        remoteDigest: baseline.lastSyncedDigest,
        baseline: synced,
        checkedAt: new Date().toISOString(),
      };
    }

    const remoteFile = probed ?? (await findDriveBackupFile(token));
    if (remoteFile) {
      const remoteSnapshot = await downloadDriveBackup(token, remoteFile.id);
      if (quietFastPath && !(await waitForIdleSlice({ bypassIdleWait }))) {
        throw new Error("Deferred while user is busy.");
      }
      const remoteDigest = computeSnapshotDigest(remoteSnapshot);
      const remoteSummary = summarizeSnapshot(remoteSnapshot);
      if (remoteDigest === baseline.lastSyncedDigest) {
        const synced: DriveSyncBaseline = {
          uid: uid || "default",
          fileId: remoteFile.id,
          fileName: remoteFile.name,
          remoteModifiedTime: remoteFile.modifiedTime,
          ...(remoteFile.version !== undefined ? { remoteVersion: remoteFile.version } : {}),
          ...(remoteFile.md5Checksum !== undefined ? { remoteMd5Checksum: remoteFile.md5Checksum } : {}),
          lastSyncedAt: new Date().toISOString(),
          lastSyncedDigest: baseline.lastSyncedDigest,
        };
        saveDriveSyncBaseline(synced);
        const empty = emptyReportSnapshot();
        return {
          status: "in_sync",
          localSnapshot: empty,
          localSummary: summarizeSnapshot(empty),
          localDigest: baseline.lastSyncedDigest,
          remoteFile,
          remoteSnapshot,
          remoteSummary,
          remoteDigest,
          baseline: synced,
          checkedAt: new Date().toISOString(),
        };
      }
      const empty = emptyReportSnapshot();
      return {
        status: "remote_ahead",
        localSnapshot: empty,
        localSummary: summarizeSnapshot(empty),
        localDigest: baseline.lastSyncedDigest,
        remoteFile,
        remoteSnapshot,
        remoteSummary,
        remoteDigest,
        baseline,
        checkedAt: new Date().toISOString(),
      };
    }
  }

  if (quietFastPath && !(await waitForIdleSlice({ bypassIdleWait }))) {
    throw new Error("Deferred while user is busy.");
  }
  const localSnapshot = await exportSnapshot();
  if (quietFastPath && !(await waitForIdleSlice({ bypassIdleWait }))) {
    throw new Error("Deferred while user is busy.");
  }

  const remoteFile =
    baseline?.fileId
      ? (await probeDriveBackupMeta(token, baseline.fileId)) ?? (await findDriveBackupFile(token))
      : await findDriveBackupFile(token);

  // If remote metadata still matches baseline, skip downloading panga-backup.json entirely.
  if (quietFastPath && remoteFile && baseline && doesRemoteMetaMatchBaseline(remoteFile, baseline)) {
    const localDigest = computeSnapshotDigest(localSnapshot);
    const localSummary = summarizeSnapshot(localSnapshot);
    const localChanged = localDigest !== baseline.lastSyncedDigest;
    const status: DriveSyncStatus = localChanged ? "local_ahead" : "in_sync";
    if (status === "in_sync") {
      const synced: DriveSyncBaseline = {
        ...baseline,
        remoteModifiedTime: remoteFile.modifiedTime,
        ...(remoteFile.version !== undefined ? { remoteVersion: remoteFile.version } : {}),
        ...(remoteFile.md5Checksum !== undefined ? { remoteMd5Checksum: remoteFile.md5Checksum } : {}),
        lastSyncedAt: new Date().toISOString(),
      };
      saveDriveSyncBaseline(synced);
    }
    return {
      status,
      localSnapshot,
      localSummary,
      localDigest,
      remoteFile,
      remoteSnapshot: null,
      remoteSummary: null,
      remoteDigest: baseline.lastSyncedDigest,
      baseline,
      checkedAt: new Date().toISOString(),
    };
  }

  const remoteSnapshot = remoteFile ? await downloadDriveBackup(token, remoteFile.id) : null;
  if (quietFastPath && !(await waitForIdleSlice({ bypassIdleWait }))) {
    throw new Error("Deferred while user is busy.");
  }

  const classified = classifyDriveSync({
    localSnapshot,
    remoteFile,
    remoteSnapshot,
    baseline,
  });

  if (classified.status === "in_sync" && remoteFile) {
    const synced: DriveSyncBaseline = {
      uid: uid || "default",
      fileId: remoteFile.id,
      fileName: remoteFile.name,
      remoteModifiedTime: remoteFile.modifiedTime,
      ...(remoteFile.version !== undefined ? { remoteVersion: remoteFile.version } : {}),
      ...(remoteFile.md5Checksum !== undefined ? { remoteMd5Checksum: remoteFile.md5Checksum } : {}),
      lastSyncedAt: new Date().toISOString(),
      lastSyncedDigest: classified.localDigest,
    };
    saveDriveSyncBaseline(synced);
  }

  return {
    ...classified,
    localSnapshot,
    remoteFile,
    remoteSnapshot,
    baseline,
    checkedAt: new Date().toISOString(),
  };
}

function buildMultipartBody(metadata: Record<string, unknown>, contentJson: string, boundary: string): string {
  return [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    contentJson,
    `--${boundary}--`,
  ].join("\r\n");
}

async function fetchDriveFileModifiedTime(
  token: string,
  fileId: string
): Promise<string | null> {
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?fields=id,name,modifiedTime`;
  const res = await driveFetch(url, token);
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not check Google Drive backup metadata (${res.status}): ${text || res.statusText}`);
  }
  const meta = (await res.json()) as { modifiedTime?: string };
  return meta.modifiedTime ?? null;
}

/** Uploads a snapshot to Google Drive (creating or updating panga/panga-backup.json). Call only after user confirmation. */
export async function pushSnapshotToDrive(
  token: string,
  options: {
    uid?: string | null;
    fileId?: string | null;
    snapshot?: Snapshot;
    expectedRemoteModifiedTime?: string | null;
    remoteSnapshot?: Snapshot | null;
    bypassIdleWait?: boolean;
  }
): Promise<DriveSyncBaseline> {
  const bypassIdleWait = options.bypassIdleWait ?? true;
  if (!bypassIdleWait && !(await waitForIdleSlice({ bypassIdleWait: false }))) {
    throw new Error("Deferred while user is busy.");
  }
  const localSnapshot = options.snapshot ?? (await exportSnapshot());
  const excludedWorkspaceIds = getSyncSelection().excludedWorkspaceIds;
  let uploadSnapshot = localSnapshot;

  if (excludedWorkspaceIds.length > 0 && options.fileId) {
    // Phase 5b read-modify-write: preserve excluded workspaces unchanged on Drive
    // and abort without uploading if Drive's modifiedTime changed between download and upload.
    const preDownloadModified =
      options.expectedRemoteModifiedTime !== undefined
        ? options.expectedRemoteModifiedTime
        : await fetchDriveFileModifiedTime(token, options.fileId);

    let remoteSnap = options.remoteSnapshot ?? null;
    if (!remoteSnap) {
      remoteSnap = await downloadDriveBackup(token, options.fileId);
    }

    const preUploadModified = await fetchDriveFileModifiedTime(token, options.fileId);
    if (
      preDownloadModified !== null &&
      preUploadModified !== null &&
      preUploadModified !== preDownloadModified
    ) {
      throw new DriveRemoteChangedError();
    }

    uploadSnapshot = buildSelectivePushSnapshot(localSnapshot, remoteSnap, excludedWorkspaceIds);
  }

  if (!bypassIdleWait && !(await waitForIdleSlice({ bypassIdleWait: false }))) {
    throw new Error("Deferred while user is busy.");
  }
  const contentJson = JSON.stringify(uploadSnapshot, null, 2);
  const boundary = `panga_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  // New files are created inside the "panga" folder; updates keep the file where it already lives.
  const metadata: Record<string, unknown> = { name: DRIVE_BACKUP_FILENAME, mimeType: "application/json" };
  if (!options.fileId) {
    metadata.parents = [await ensureDriveFolder(token)];
  }

  const url = options.fileId
    ? `${DRIVE_UPLOAD_API}/${encodeURIComponent(options.fileId)}?uploadType=multipart&fields=id,name,modifiedTime,version,md5Checksum`
    : `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,modifiedTime,version,md5Checksum`;

  const res = await driveFetch(url, token, {
    method: options.fileId ? "PATCH" : "POST",
    headers: {
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body: buildMultipartBody(metadata, contentJson, boundary),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not save backup to Google Drive (${res.status}): ${text || res.statusText}`);
  }

  const uploaded = (await res.json()) as {
    id: string;
    name: string;
    modifiedTime?: string;
    version?: string;
    md5Checksum?: string;
  };
  const baseline: DriveSyncBaseline = {
    uid: options.uid || "default",
    fileId: uploaded.id,
    fileName: uploaded.name || DRIVE_BACKUP_FILENAME,
    remoteModifiedTime: uploaded.modifiedTime ?? null,
    ...(uploaded.version !== undefined ? { remoteVersion: uploaded.version } : {}),
    ...(uploaded.md5Checksum !== undefined ? { remoteMd5Checksum: uploaded.md5Checksum } : {}),
    lastSyncedAt: new Date().toISOString(),
    lastSyncedDigest: computeSnapshotDigest(localSnapshot),
  };
  saveDriveSyncBaseline(baseline);
  return baseline;
}

/** Replaces local IndexedDB with the remote Drive snapshot. Call only after user confirmation. */
export async function pullSnapshotFromDrive(options: {
  uid?: string | null;
  remoteFile: DriveFileMeta;
  remoteSnapshot: Snapshot;
}): Promise<DriveSyncBaseline> {
  const excludedWorkspaceIds = getSyncSelection().excludedWorkspaceIds;
  const localTargetSnapshot =
    excludedWorkspaceIds.length > 0
      ? filterSnapshotForDeviceSelection(options.remoteSnapshot, excludedWorkspaceIds)
      : options.remoteSnapshot;

  await importSnapshot(localTargetSnapshot);
  const digest = computeSnapshotDigest(localTargetSnapshot);
  const baseline: DriveSyncBaseline = {
    uid: options.uid || "default",
    fileId: options.remoteFile.id,
    fileName: options.remoteFile.name,
    remoteModifiedTime: options.remoteFile.modifiedTime,
    ...(options.remoteFile.version !== undefined ? { remoteVersion: options.remoteFile.version } : {}),
    ...(options.remoteFile.md5Checksum !== undefined ? { remoteMd5Checksum: options.remoteFile.md5Checksum } : {}),
    lastSyncedAt: new Date().toISOString(),
    lastSyncedDigest: digest,
  };
  saveDriveSyncBaseline(baseline);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-data-updated"));
  }
  return baseline;
}

/** Merges local & Drive snapshots, updates local DB, and saves merged result to Drive. Call only after user confirmation. */
export async function mergeAndSyncDrive(
  token: string,
  options: { uid?: string | null; report: DriveSyncReport }
): Promise<DriveSyncBaseline> {
  const { report, uid } = options;
  if (!report.remoteSnapshot) {
    return pushSnapshotToDrive(token, {
      uid,
      fileId: report.remoteFile?.id ?? null,
      snapshot: report.localSnapshot,
    });
  }
  const excludedWorkspaceIds = getSyncSelection().excludedWorkspaceIds;
  const merged = mergeSnapshots(report.localSnapshot, report.remoteSnapshot);
  const localMerged =
    excludedWorkspaceIds.length > 0
      ? filterSnapshotForDeviceSelection(merged, excludedWorkspaceIds)
      : merged;
  await importSnapshot(localMerged);
  const baseline = await pushSnapshotToDrive(token, {
    uid,
    fileId: report.remoteFile?.id ?? null,
    snapshot: localMerged,
    expectedRemoteModifiedTime: report.remoteFile?.modifiedTime ?? null,
    remoteSnapshot: report.remoteSnapshot,
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-data-updated"));
  }
  return baseline;
}

/** Deletes the remote panga-backup.json file from Google Drive. Call only after user confirmation. */
export async function deleteDriveBackup(
  token: string,
  options: { uid?: string | null; fileId: string }
): Promise<void> {
  const res = await driveFetch(`${DRIVE_FILES_API}/${encodeURIComponent(options.fileId)}`, token, {
    method: "DELETE",
  });
  if (!res.ok && res.status !== 404) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not delete Google Drive backup (${res.status}): ${text || res.statusText}`);
  }
  clearDriveSyncBaseline(options.uid);
}

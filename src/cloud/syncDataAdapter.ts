// src/cloud/syncDataAdapter.ts
// Bridges Dexie (PangaDB + AccountDB), workspace metadata, and non-secret account settings
// with generic Supabase sync_records rows. Enforces secret exclusion and 256 KB row guard.

import {
  accountDb,
  ensureAccountDbReady,
} from "../data/accountDb";
import {
  clearAllLocalData,
  db,
  exportWorkspaceDbState,
  isSensitiveSettingKey,
  runInWorkspaceDb,
} from "../data/db";
import {
  deleteAccountSetting,
  getAllAccountSettings,
  setAccountSetting,
} from "../data/accountSettings";
import {
  TRACKED_CLOUD_ACCOUNT_TABLES,
  TRACKED_CLOUD_WORKSPACE_TABLES,
  withoutCloudSync,
  withoutHistory,
} from "../data/historyCore";
import {
  listAllWorkspaceEntries,
  replaceWorkspaceEntries,
  type WorkspaceInfo,
} from "../data/workspaceState";
import { getTheme, setTheme, type ThemeId } from "../theme/theme";
import { stableDeepEqual } from "../data/dbDeltaHelper";
import { dispatchRemoteApplied } from "../sync/remoteEvents";
import { resetGuestSession } from "../auth/session";
import {
  ACCOUNT_WORKSPACE_ID,
  isExcludedCloudSettingKey,
  isSyncableCloudSettingKey,
  MAX_SYNC_ROW_BYTES,
  SETTINGS_TABLE_NAME,
  WORKSPACES_RECORD_ID,
  WORKSPACES_TABLE_NAME,
} from "./syncTypes";

const utf8Encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

export interface LocalSyncRecordItem {
  workspaceId: string;
  tableName: string;
  recordId: string;
  data: Record<string, unknown>;
  updatedAt: string;
}

export function estimateJsonBytes(value: unknown): number {
  try {
    const serialized = JSON.stringify(value ?? null);
    if (utf8Encoder) return utf8Encoder.encode(serialized).byteLength;
    return serialized.length * 2;
  } catch {
    return MAX_SYNC_ROW_BYTES + 1;
  }
}

export function isRecordTooLargeForSync(data: unknown): boolean {
  return estimateJsonBytes(data) > MAX_SYNC_ROW_BYTES;
}

function isoFromRecord(data: Record<string, unknown> | null, fallbackIso = new Date().toISOString()): string {
  const updatedAt = data?.updatedAt;
  if (typeof updatedAt === "number" && Number.isFinite(updatedAt) && updatedAt > 0) {
    return new Date(updatedAt).toISOString();
  }
  const createdAt = data?.createdAt;
  if (typeof createdAt === "number" && Number.isFinite(createdAt) && createdAt > 0) {
    return new Date(createdAt).toISOString();
  }
  return fallbackIso;
}

function clonePlain<T>(value: T): T {
  try {
    if (typeof structuredClone === "function") return structuredClone(value);
  } catch {
    // Fallback below
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Defense-in-depth sanitizer removing any accidental secret fields before pushing. */
export function sanitizeSyncRecordData(
  tableName: string,
  recordId: string,
  raw: Record<string, unknown> | null,
): { allowed: boolean; data: Record<string, unknown> | null } {
  if (tableName === SETTINGS_TABLE_NAME) {
    if (isExcludedCloudSettingKey(recordId) || !isSyncableCloudSettingKey(recordId)) {
      return { allowed: false, data: null };
    }
    return { allowed: true, data: raw ? clonePlain(raw) : null };
  }
  if (tableName === "settings") {
    return { allowed: false, data: null };
  }
  if (!raw) return { allowed: true, data: null };
  const copy = clonePlain(raw);
  for (const key of Object.keys(copy)) {
    if (isSensitiveSettingKey(key)) {
      delete copy[key];
    }
  }
  return { allowed: true, data: copy };
}

export function readSyncableAccountSettingsRecords(): LocalSyncRecordItem[] {
  const nowIso = new Date().toISOString();
  const all = getAllAccountSettings();
  const out: LocalSyncRecordItem[] = [];

  for (const [key, value] of Object.entries(all)) {
    if (!isSyncableCloudSettingKey(key)) continue;
    const data: Record<string, unknown> = { key, value };
    const updatedAt =
      key === "userProfile" && value && typeof value === "object"
        ? isoFromRecord(value as Record<string, unknown>, nowIso)
        : nowIso;
    out.push({
      workspaceId: ACCOUNT_WORKSPACE_ID,
      tableName: SETTINGS_TABLE_NAME,
      recordId: key,
      data,
      updatedAt,
    });
  }

  out.push({
    workspaceId: ACCOUNT_WORKSPACE_ID,
    tableName: SETTINGS_TABLE_NAME,
    recordId: "theme",
    data: { key: "theme", value: getTheme() },
    updatedAt: nowIso,
  });

  return out;
}

export function readWorkspacesMetadataRecord(): LocalSyncRecordItem {
  return {
    workspaceId: ACCOUNT_WORKSPACE_ID,
    tableName: WORKSPACES_TABLE_NAME,
    recordId: WORKSPACES_RECORD_ID,
    data: { workspaces: listAllWorkspaceEntries() },
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Reads all syncable local records across every workspace, account DB table,
 * workspace metadata list, and non-secret account settings.
 */
export async function readAllLocalSyncRecords(): Promise<{
  records: LocalSyncRecordItem[];
  oversizedSkipped: number;
}> {
  const records: LocalSyncRecordItem[] = [];
  let oversizedSkipped = 0;
  const nowIso = new Date().toISOString();

  await ensureAccountDbReady();

  // 1. Account settings (strictly excluding AI keys & secrets)
  for (const item of readSyncableAccountSettingsRecords()) {
    if (isRecordTooLargeForSync(item.data)) {
      oversizedSkipped++;
    } else {
      records.push(item);
    }
  }

  // 2. Workspaces metadata (includes soft-deleted entries for Recently deleted sync)
  const wsMeta = readWorkspacesMetadataRecord();
  if (isRecordTooLargeForSync(wsMeta.data)) {
    oversizedSkipped++;
  } else {
    records.push(wsMeta);
  }

  // 3. Account-level Dexie tables
  for (const tableName of TRACKED_CLOUD_ACCOUNT_TABLES) {
    try {
      const rows = (await accountDb.table(tableName).toArray()) as Array<Record<string, unknown>>;
      for (const row of rows) {
        const recordId = typeof row?.id === "string" ? row.id : "";
        if (!recordId) continue;
        const sanitized = sanitizeSyncRecordData(tableName, recordId, row);
        if (!sanitized.allowed || !sanitized.data) continue;
        if (isRecordTooLargeForSync(sanitized.data)) {
          oversizedSkipped++;
          continue;
        }
        records.push({
          workspaceId: ACCOUNT_WORKSPACE_ID,
          tableName,
          recordId,
          data: sanitized.data,
          updatedAt: isoFromRecord(sanitized.data, nowIso),
        });
      }
    } catch {
      // Skip missing/unreadable tables safely
    }
  }

  // 4. Every workspace DB (including soft-deleted workspaces so restores work across devices)
  const workspaces = listAllWorkspaceEntries();
  for (const ws of workspaces) {
    try {
      const dump = await exportWorkspaceDbState(ws.id, { includeSecrets: false });
      for (const tableName of TRACKED_CLOUD_WORKSPACE_TABLES) {
        const rows = dump[tableName];
        if (!Array.isArray(rows)) continue;
        for (const row of rows as Array<Record<string, unknown>>) {
          const recordId = typeof row?.id === "string" ? row.id : "";
          if (!recordId) continue;
          const sanitized = sanitizeSyncRecordData(tableName, recordId, row);
          if (!sanitized.allowed || !sanitized.data) continue;
          if (isRecordTooLargeForSync(sanitized.data)) {
            oversizedSkipped++;
            continue;
          }
          records.push({
            workspaceId: ws.id,
            tableName,
            recordId,
            data: sanitized.data,
            updatedAt: isoFromRecord(sanitized.data, nowIso),
          });
        }
      }
    } catch {
      // Skip unreadable workspace DB safely
    }
  }

  return { records, oversizedSkipped };
}

export async function readLocalRecord(
  workspaceId: string,
  tableName: string,
  recordId: string,
): Promise<Record<string, unknown> | null> {
  if (tableName === WORKSPACES_TABLE_NAME) {
    return { workspaces: listAllWorkspaceEntries() };
  }
  if (tableName === SETTINGS_TABLE_NAME) {
    if (!isSyncableCloudSettingKey(recordId)) return null;
    if (recordId === "theme") return { key: "theme", value: getTheme() };
    const all = getAllAccountSettings();
    return recordId in all ? { key: recordId, value: all[recordId] } : null;
  }
  if (workspaceId === ACCOUNT_WORKSPACE_ID) {
    if (!TRACKED_CLOUD_ACCOUNT_TABLES.has(tableName)) return null;
    await ensureAccountDbReady();
    const row = await accountDb.table(tableName).get(recordId).catch(() => null);
    return (row as Record<string, unknown> | null) ?? null;
  }
  if (!TRACKED_CLOUD_WORKSPACE_TABLES.has(tableName)) return null;
  const row = await runInWorkspaceDb(workspaceId, async (conn) => {
    const tbl = (conn as unknown as Record<string, { get: (id: string) => Promise<unknown> }>)[tableName];
    if (!tbl) return null;
    return tbl.get(recordId);
  });
  return (row as Record<string, unknown> | null) ?? null;
}

export function recordsDataEqual(
  a: Record<string, unknown> | null,
  b: Record<string, unknown> | null,
): boolean {
  return stableDeepEqual(a, b);
}

export interface RemoteApplyInput {
  workspaceId: string;
  tableName: string;
  recordId: string;
  data: Record<string, unknown> | null;
  deleted: boolean;
}

/**
 * Applies a single remote record into local storage/Dexie with both cloud-sync echo
 * suppression and history suppression active.
 */
export async function applySingleRemoteCloudRecord(input: RemoteApplyInput): Promise<boolean> {
  const { workspaceId, tableName, recordId, data, deleted } = input;

  if (tableName === SETTINGS_TABLE_NAME) {
    if (isExcludedCloudSettingKey(recordId) || !isSyncableCloudSettingKey(recordId)) {
      return false;
    }
    return withoutCloudSync(() => {
      if (deleted || !data) {
        if (recordId !== "theme") deleteAccountSetting(recordId);
      } else if (recordId === "theme") {
        const nextTheme = data.value;
        if (nextTheme === "light" || nextTheme === "dark") {
          setTheme(nextTheme as ThemeId);
        }
      } else {
        setAccountSetting(recordId, data.value);
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("panga-settings-updated"));
        if (recordId === "userProfile") {
          window.dispatchEvent(new Event("panga-profile-updated"));
        }
        if (recordId === "theme") {
          window.dispatchEvent(new Event("panga-theme-updated"));
        }
      }
      return true;
    });
  }

  if (tableName === WORKSPACES_TABLE_NAME) {
    if (deleted || !data || !Array.isArray(data.workspaces)) return false;
    return withoutCloudSync(() => {
      replaceWorkspaceEntries(data.workspaces as WorkspaceInfo[]);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("panga-workspaces-updated"));
      }
      return true;
    });
  }

  if (workspaceId === ACCOUNT_WORKSPACE_ID) {
    if (!TRACKED_CLOUD_ACCOUNT_TABLES.has(tableName)) return false;
    await ensureAccountDbReady();
    let applied = false;
    await withoutCloudSync(async () => {
      await withoutHistory(async () => {
        const tbl = accountDb.table(tableName);
        if (deleted || !data) {
          await tbl.delete(recordId);
        } else {
          await tbl.put({ ...data, id: recordId, syncStatus: "synced" });
        }
        applied = true;
      });
    });
    if (applied) {
      dispatchRemoteApplied({ workspaceIds: [], stores: [tableName], ids: [recordId] });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("panga-data-updated"));
      }
    }
    return applied;
  }

  if (!TRACKED_CLOUD_WORKSPACE_TABLES.has(tableName)) return false;
  let applied = false;
  await withoutCloudSync(async () => {
    await withoutHistory(async () => {
      const res = await runInWorkspaceDb(
        workspaceId,
        async (conn) => {
          const tbl = (conn as unknown as Record<string, {
            put: (v: unknown) => Promise<unknown>;
            delete: (k: string) => Promise<unknown>;
          }>)[tableName];
          if (!tbl) return false;
          if (deleted || !data) {
            await tbl.delete(recordId);
          } else {
            await tbl.put({ ...data, id: recordId, syncStatus: "synced" });
          }
          return true;
        },
        { ensureExists: true },
      );
      applied = res === true;
    });
  });

  if (applied) {
    dispatchRemoteApplied({ workspaceIds: [workspaceId], stores: [tableName], ids: [recordId] });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("panga-data-updated"));
    }
  }
  return applied;
}

/** Clears local synced tables without wiping device-only AI keys or local blobs (for "Download cloud copy"). */
export async function clearSyncedLocalTablesForDownload(): Promise<void> {
  await withoutCloudSync(async () => {
    await withoutHistory(async () => {
      await ensureAccountDbReady();
      for (const tableName of TRACKED_CLOUD_ACCOUNT_TABLES) {
        try {
          await accountDb.table(tableName).clear();
        } catch {
          // ignore
        }
      }
      const workspaces = listAllWorkspaceEntries();
      for (const ws of workspaces) {
        try {
          await runInWorkspaceDb(ws.id, async (conn) => {
            for (const tableName of TRACKED_CLOUD_WORKSPACE_TABLES) {
              const tbl = (conn as unknown as Record<string, { clear?: () => Promise<void> }>)[tableName];
              if (tbl?.clear) {
                await tbl.clear().catch(() => {});
              }
            }
          });
        } catch {
          // ignore
        }
      }
    });
  });
}

/** Wipes previous user's local data completely on sign-out so nothing remains on the device. */
export async function wipeLocalUserDataOnSignOut(): Promise<void> {
  await withoutCloudSync(async () => {
    await clearAllLocalData();
    await resetGuestSession();
    if (!db.isOpen()) await db.open().catch(() => {});
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-data-updated"));
    window.dispatchEvent(new Event("panga-workspaces-updated"));
    window.dispatchEvent(new Event("panga-settings-updated"));
    window.dispatchEvent(new Event("panga-profile-updated"));
  }
}

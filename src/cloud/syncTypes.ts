// src/cloud/syncTypes.ts
// Shared constants, types, and secret-filtering rules for Stage E Supabase autosync.

export const ACCOUNT_WORKSPACE_ID = "__account__";
export const SETTINGS_TABLE_NAME = "__account_settings__";
export const WORKSPACES_TABLE_NAME = "__workspaces__";
export const WORKSPACES_RECORD_ID = "list";

/** Per-row JSON payload ceiling for Supabase sync_records (larger payloads stay in Drive). */
export const MAX_SYNC_ROW_BYTES = 256 * 1024;

/** Quiet push debounce after edits (~2 seconds per Stage E plan). */
export const SYNC_PUSH_DEBOUNCE_MS = 2_000;

/** Supabase table row shape matching supabase/sql/01-schema.sql. */
export interface CloudSyncRecordRow {
  user_id: string;
  workspace_id: string;
  table_name: string;
  record_id: string;
  data: Record<string, unknown> | null;
  deleted: boolean;
  updated_at: string;
  device_id: string | null;
}

export interface CloudSyncQueueEntry {
  workspaceId: string;
  tableName: string;
  recordId: string;
  data: Record<string, unknown> | null;
  deleted: boolean;
  updatedAt: string;
  baseUpdatedAt: string | null;
}

export interface CloudSyncBaseline {
  initialized: boolean;
  lastPulledAt: string | null;
  lastSyncedAt: string | null;
  recordUpdatedAt: Record<string, string>;
}

export interface CloudSyncConflict {
  id: string;
  workspaceId: string;
  tableName: string;
  recordId: string;
  label: string;
  localData: Record<string, unknown> | null;
  localDeleted: boolean;
  localUpdatedAt: string;
  remoteData: Record<string, unknown> | null;
  remoteDeleted: boolean;
  remoteUpdatedAt: string;
}

export interface CloudFirstSignInPrompt {
  hasLocal: boolean;
  localCount: number;
  hasRemote: boolean;
  remoteCount: number;
}

export type FirstSignInChoice = "upload" | "download" | "merge";
export type ConflictResolutionChoice = "local" | "remote" | "both";

export type CloudSyncPhase =
  | "local"
  | "idle"
  | "syncing"
  | "synced"
  | "pending"
  | "offline"
  | "conflict"
  | "error";

export interface CloudUserInfo {
  id: string;
  email: string | null;
  displayName: string | null;
}

export interface CloudSyncSnapshot {
  configured: boolean;
  user: CloudUserInfo | null;
  authReady: boolean;
  phase: CloudSyncPhase;
  label: string;
  detail: string;
  online: boolean;
  pendingCount: number;
  deferredCount: number;
  oversizedSkipped: number;
  lastSyncedAt: string | null;
  error: string | null;
  conflicts: CloudSyncConflict[];
  firstSignInPrompt: CloudFirstSignInPrompt | null;
  busy: boolean;
}

export const SYNCABLE_ACCOUNT_SETTING_EXACT_KEYS = new Set([
  "aiProvider",
  "spellCheckEnabled",
  "crossProviderFallbackEnabled",
  "customThemes",
  "userProfile",
  "osNotificationsEnabled",
  "reminderSoundEnabled",
  "assistantAutonomy",
  "driveAutoSyncEnabled",
  "savedPublicPosts",
  "theme",
]);

/**
 * Strictly excludes AI provider keys, OAuth tokens, passwords, secrets, and
 * device-only import state from ever leaving the device via Supabase sync.
 */
export function isExcludedCloudSettingKey(key: string): boolean {
  if (!key) return true;
  if (key === "geminiApiKey" || key === "importedDone" || key === "remindersMigrated_v1") {
    return true;
  }
  if (key.startsWith("aiApiKey_")) return true;
  const lower = key.toLowerCase();
  return (
    lower.includes("apikey") ||
    lower.includes("api_key") ||
    lower.includes("token") ||
    lower.includes("secret") ||
    lower.includes("password")
  );
}

export function isSyncableCloudSettingKey(key: string): boolean {
  if (isExcludedCloudSettingKey(key)) return false;
  return SYNCABLE_ACCOUNT_SETTING_EXACT_KEYS.has(key) || key.startsWith("aiModel_");
}

export function syncRecordKey(workspaceId: string, tableName: string, recordId: string): string {
  return `${workspaceId}\0${tableName}\0${recordId}`;
}

export function getRecordDisplayLabel(
  tableName: string,
  recordId: string,
  data: Record<string, unknown> | null,
): string {
  if (tableName === WORKSPACES_TABLE_NAME) return "Workspaces list";
  if (tableName === SETTINGS_TABLE_NAME) return `Setting: ${recordId}`;
  const candidate =
    (typeof data?.title === "string" && data.title.trim()) ||
    (typeof data?.name === "string" && data.name.trim()) ||
    (typeof data?.message === "string" && data.message.trim()) ||
    (typeof data?.word === "string" && data.word.trim()) ||
    (typeof data?.subject === "string" && data.subject.trim()) ||
    (typeof data?.statement === "string" && data.statement.trim()) ||
    (typeof data?.person === "string" && data.person.trim()) ||
    (typeof data?.text === "string" && data.text.trim().slice(0, 60)) ||
    recordId;
  return `${tableName}: ${candidate}`;
}

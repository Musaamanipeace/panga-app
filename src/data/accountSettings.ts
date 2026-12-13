// src/data/accountSettings.ts
// Account-level settings (BYOK keys and the AI provider/model choice). They live
// outside the per-workspace IndexedDB so switching workspaces never touches them.

import { getSessionUserId } from "../auth/sessionUserId";

const STORE_KEY = "panga_account_settings";

export function isAccountSettingKey(key: string): boolean {
  return (
    key === "geminiApiKey" ||
    key === "aiProvider" ||
    key === "spellCheckEnabled" ||
    key === "customThemes" ||
    key.startsWith("aiApiKey_") ||
    key.startsWith("aiModel_")
  );
}

function storeKey(): string {
  return `${STORE_KEY}_${getSessionUserId() ?? "guest"}`;
}

function readAll(): Record<string, unknown> {
  if (typeof window === "undefined" || !window.localStorage) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(storeKey()) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function getAccountSetting<T = unknown>(key: string): T | undefined {
  const v = readAll()[key];
  return v === undefined || v === null ? undefined : (v as T);
}

export function setAccountSetting(key: string, value: unknown): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  const all = readAll();
  all[key] = value;
  localStorage.setItem(storeKey(), JSON.stringify(all));
}

export function deleteAccountSetting(key: string): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  const all = readAll();
  if (!(key in all)) return;
  delete all[key];
  localStorage.setItem(storeKey(), JSON.stringify(all));
}

export function clearAccountSettings(): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  localStorage.removeItem(storeKey());
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(`${STORE_KEY}_`)) keysToRemove.push(k);
  }
  for (const k of keysToRemove) {
    localStorage.removeItem(k);
  }
}

export function getAllAccountSettings(): Record<string, unknown> {
  return readAll();
}

const IMPORTED_DONE_KEY = "importedDone";

export function importedDoneKey(externalUid: string, externalInstance?: string | null): string {
  return `${externalUid}|${externalInstance ?? ""}`;
}

export function listImportedDone(): string[] {
  const raw = getAccountSetting<unknown>(IMPORTED_DONE_KEY);
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
}

export function hasImportedDone(externalUid: string, externalInstance?: string | null): boolean {
  const key = importedDoneKey(externalUid, externalInstance);
  return listImportedDone().includes(key);
}

export function recordImportedDone(externalUid: string, externalInstance?: string | null): void {
  const key = importedDoneKey(externalUid, externalInstance);
  const current = listImportedDone();
  if (!current.includes(key)) {
    setAccountSetting(IMPORTED_DONE_KEY, [...current, key]);
  }
}

export function removeImportedDone(externalUid: string, externalInstance?: string | null): void {
  const key = importedDoneKey(externalUid, externalInstance);
  const current = listImportedDone();
  const next = current.filter((k) => k !== key);
  if (next.length !== current.length) {
    setAccountSetting(IMPORTED_DONE_KEY, next);
  }
}

const AUTO_SYNC_KEY = "driveAutoSyncEnabled";

export function getDriveAutoSyncEnabled(): boolean {
  return getAccountSetting<boolean>(AUTO_SYNC_KEY) !== false;
}

export function setDriveAutoSyncEnabled(enabled: boolean): void {
  setAccountSetting(AUTO_SYNC_KEY, enabled);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-settings-updated"));
  }
}

const OS_NOTIFICATIONS_KEY = "osNotificationsEnabled";
const REMINDER_SOUND_KEY = "reminderSoundEnabled";

export function getOsNotificationsEnabled(): boolean {
  return getAccountSetting<boolean>(OS_NOTIFICATIONS_KEY) !== false;
}

export function setOsNotificationsEnabled(enabled: boolean): void {
  setAccountSetting(OS_NOTIFICATIONS_KEY, enabled);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-settings-updated"));
  }
}

export function getReminderSoundEnabled(): boolean {
  return getAccountSetting<boolean>(REMINDER_SOUND_KEY) !== false;
}

export function setReminderSoundEnabled(enabled: boolean): void {
  setAccountSetting(REMINDER_SOUND_KEY, enabled);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-settings-updated"));
  }
}

export type AssistantAutonomyMode = "ask" | "auto_create" | "auto_all_safe";

const ASSISTANT_AUTONOMY_KEY = "assistantAutonomy";

export function getAssistantAutonomy(): AssistantAutonomyMode {
  const v = getAccountSetting<string>(ASSISTANT_AUTONOMY_KEY);
  if (v === "auto_create" || v === "auto_all_safe" || v === "ask") return v;
  return "ask";
}

export function setAssistantAutonomy(mode: AssistantAutonomyMode): void {
  setAccountSetting(ASSISTANT_AUTONOMY_KEY, mode);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-settings-updated"));
  }
}

const SPELLCHECK_ENABLED_KEY = "spellCheckEnabled";

/**
 * Inline browser spellcheck & autocorrect toggle across prose/capture inputs.
 * Defaults to false so multilingual notes (e.g. Swahili) and mobile IMEs stay stable.
 */
export function getSpellCheckEnabled(): boolean {
  return getAccountSetting<boolean>(SPELLCHECK_ENABLED_KEY) === true;
}

export function setSpellCheckEnabled(enabled: boolean): void {
  setAccountSetting(SPELLCHECK_ENABLED_KEY, enabled);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-settings-updated"));
  }
}

export function toggleSpellCheckEnabled(): boolean {
  const next = !getSpellCheckEnabled();
  setSpellCheckEnabled(next);
  return next;
}


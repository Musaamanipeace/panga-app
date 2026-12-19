// src/data/accountSettings.ts
// Account-level settings (BYOK keys and the AI provider/model choice). They live
// outside the per-workspace IndexedDB so switching workspaces never touches them.

import { getSessionUserId } from "../auth/sessionUserId";
import {
  clampGraphemes,
  isSafeAvatarDataUrl,
  MAX_BIO_GRAPHEMES,
  MAX_DISPLAY_NAME_GRAPHEMES,
} from "../utils/profileUtils";

const STORE_KEY = "panga_account_settings";

export function isAccountSettingKey(key: string): boolean {
  return (
    key === "geminiApiKey" ||
    key === "aiProvider" ||
    key === "spellCheckEnabled" ||
    key === "crossProviderFallbackEnabled" ||
    key === "customThemes" ||
    key === "userProfile" ||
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

const CROSS_PROVIDER_FALLBACK_KEY = "crossProviderFallbackEnabled";

export function getCrossProviderFallbackEnabled(): boolean {
  return getAccountSetting<boolean>(CROSS_PROVIDER_FALLBACK_KEY) === true;
}

export function setCrossProviderFallbackEnabled(enabled: boolean): void {
  setAccountSetting(CROSS_PROVIDER_FALLBACK_KEY, enabled);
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

export interface UserProfile {
  displayName: string;
  bio: string;
  avatarDataUrl: string | null;
  updatedAt: number;
}

const USER_PROFILE_KEY = "userProfile";

export function getUserProfile(): UserProfile {
  const raw = getAccountSetting<unknown>(USER_PROFILE_KEY);
  if (!raw || typeof raw !== "object") {
    return { displayName: "", bio: "", avatarDataUrl: null, updatedAt: 0 };
  }
  const obj = raw as Record<string, unknown>;
  const displayName =
    typeof obj.displayName === "string"
      ? clampGraphemes(obj.displayName.trim(), MAX_DISPLAY_NAME_GRAPHEMES)
      : "";
  const bio =
    typeof obj.bio === "string"
      ? clampGraphemes(obj.bio, MAX_BIO_GRAPHEMES)
      : "";
  const avatarDataUrl = isSafeAvatarDataUrl(obj.avatarDataUrl) ? obj.avatarDataUrl : null;
  const updatedAt = typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
  return { displayName, bio, avatarDataUrl, updatedAt };
}

export function setUserProfile(
  patch: Partial<Pick<UserProfile, "displayName" | "bio" | "avatarDataUrl">>
): UserProfile {
  const prev = getUserProfile();
  const next: UserProfile = {
    displayName:
      patch.displayName !== undefined
        ? clampGraphemes(patch.displayName.trim(), MAX_DISPLAY_NAME_GRAPHEMES)
        : prev.displayName,
    bio:
      patch.bio !== undefined
        ? clampGraphemes(patch.bio, MAX_BIO_GRAPHEMES)
        : prev.bio,
    avatarDataUrl:
      patch.avatarDataUrl !== undefined
        ? isSafeAvatarDataUrl(patch.avatarDataUrl)
          ? patch.avatarDataUrl
          : null
        : prev.avatarDataUrl,
    updatedAt: Date.now(),
  };
  setAccountSetting(USER_PROFILE_KEY, next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-profile-updated"));
    window.dispatchEvent(new Event("panga-settings-updated"));
  }
  return next;
}

const SAVED_PUBLIC_POSTS_KEY = "savedPublicPosts";

export function getSavedPublicPostIds(): string[] {
  const raw = getAccountSetting<unknown>(SAVED_PUBLIC_POSTS_KEY);
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string" && v.length > 0) : [];
}

export function isPublicPostSaved(postId: string): boolean {
  return getSavedPublicPostIds().includes(postId);
}

export function setPublicPostSaved(postId: string, saved: boolean): string[] {
  const current = getSavedPublicPostIds();
  const has = current.includes(postId);
  const next = saved ? (has ? current : [...current, postId]) : current.filter((id) => id !== postId);
  setAccountSetting(SAVED_PUBLIC_POSTS_KEY, next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-settings-updated"));
    window.dispatchEvent(new Event("panga-saved-posts-updated"));
  }
  return next;
}

export function toggleSavedPublicPost(postId: string): boolean {
  const nextSaved = !isPublicPostSaved(postId);
  setPublicPostSaved(postId, nextSaved);
  return nextSaved;
}

import { useEffect, useState } from "react";
import { formatPackSize, getManifestPack } from "../offline/manifest";

export type OfflineStorageChoice = "device" | "drive_media";

export interface OfflineSetupPrefs {
  /** Timestamp (ms) until which the reminder stays hidden after pressing "Later". */
  snoozeUntil: number | null;
  /** True when the user pressed "Stop reminding". Can be re-enabled in Settings -> Install & Offline. */
  muted: boolean;
  /** User's chosen storage preference for this device. */
  storageChoice: OfflineStorageChoice;
}

export const OFFLINE_SETUP_PREFS_KEY = "panga_offline_setup_prefs_v1";
export const OFFLINE_SETUP_EVENT = "panga-offline-setup-updated";
export const OFFLINE_SNOOZE_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_OFFLINE_SETUP_PREFS: OfflineSetupPrefs = {
  snoozeUntil: null,
  muted: false,
  storageChoice: "device",
};

export type OfflineNextKind = "assistant" | "voice" | "read" | "dictionary";

export interface OfflineNextItem {
  kind: OfflineNextKind;
  label: string;
  sizeLabel: string | null;
  buttonLabel: string;
  route: string;
}

export interface OfflineChecklistInput {
  assistantReady: boolean;
  voiceModelReady: boolean;
  readAloudReady: boolean;
  dictPacksReady: number;
  assistantDownloading?: boolean;
  voiceModelDownloading?: boolean;
  dictDownloading?: boolean;
  installed?: boolean;
  swReady?: boolean;
}

export interface OfflineChecklistSummary {
  assistantReady: boolean;
  voiceReady: boolean;
  readAloudReady: boolean;
  dictionariesReady: boolean;
  readyCount: number;
  totalCount: number;
  allReady: boolean;
  missingLabels: string[];
  nextItem: OfflineNextItem | null;
}

export function readOfflineSetupPrefs(): OfflineSetupPrefs {
  if (typeof window === "undefined" || !window.localStorage) {
    return { ...DEFAULT_OFFLINE_SETUP_PREFS };
  }
  try {
    const raw = window.localStorage.getItem(OFFLINE_SETUP_PREFS_KEY);
    if (!raw) return { ...DEFAULT_OFFLINE_SETUP_PREFS };
    const parsed = JSON.parse(raw) as Partial<OfflineSetupPrefs> | null;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_OFFLINE_SETUP_PREFS };
    }
    return {
      snoozeUntil:
        typeof parsed.snoozeUntil === "number" && Number.isFinite(parsed.snoozeUntil)
          ? parsed.snoozeUntil
          : null,
      muted: parsed.muted === true,
      storageChoice: parsed.storageChoice === "drive_media" ? "drive_media" : "device",
    };
  } catch {
    return { ...DEFAULT_OFFLINE_SETUP_PREFS };
  }
}

export function writeOfflineSetupPrefs(patch: Partial<OfflineSetupPrefs>): OfflineSetupPrefs {
  const next: OfflineSetupPrefs = {
    ...readOfflineSetupPrefs(),
    ...patch,
  };
  try {
    window.localStorage.setItem(OFFLINE_SETUP_PREFS_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked or full: still notify listeners in-memory.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFLINE_SETUP_EVENT, { detail: next }));
  }
  return next;
}

export function snoozeOfflineSetupReminder(nowMs = Date.now()): OfflineSetupPrefs {
  return writeOfflineSetupPrefs({ snoozeUntil: nowMs + OFFLINE_SNOOZE_MS, muted: false });
}

export function muteOfflineSetupReminder(): OfflineSetupPrefs {
  return writeOfflineSetupPrefs({ muted: true, snoozeUntil: null });
}

export function resetOfflineSetupReminders(): OfflineSetupPrefs {
  return writeOfflineSetupPrefs({ muted: false, snoozeUntil: null });
}

export function setOfflineStorageChoice(storageChoice: OfflineStorageChoice): OfflineSetupPrefs {
  return writeOfflineSetupPrefs({ storageChoice });
}

export function evaluateOfflineChecklist(input: OfflineChecklistInput): OfflineChecklistSummary {
  const assistantReady = input.assistantReady;
  const voiceReady = input.voiceModelReady;
  const readAloudReady = input.readAloudReady;
  const dictionariesReady = input.dictPacksReady > 0;

  const missingLabels: string[] = [];
  if (!assistantReady) missingLabels.push("assistant");
  if (!voiceReady) missingLabels.push("voice typing");
  if (!readAloudReady) missingLabels.push("read aloud");
  if (!dictionariesReady) missingLabels.push("dictionary");

  const assistantPack = getManifestPack("assistant-lfm");
  const voicePack = getManifestPack("voice-en");

  let nextItem: OfflineNextItem | null = null;
  if (!assistantReady && !input.assistantDownloading) {
    nextItem = {
      kind: "assistant",
      label: "Assistant",
      sizeLabel: assistantPack ? formatPackSize(assistantPack.totalBytes) : null,
      buttonLabel: "Get assistant",
      route: "/downloads?tab=files&focus=assistant",
    };
  } else if (!voiceReady && !input.voiceModelDownloading) {
    nextItem = {
      kind: "voice",
      label: "Voice typing",
      sizeLabel: voicePack ? formatPackSize(voicePack.totalBytes) : null,
      buttonLabel: "Get voice typing",
      route: "/downloads?tab=files&focus=voice",
    };
  } else if (!readAloudReady) {
    nextItem = {
      kind: "read",
      label: "Read aloud",
      sizeLabel: null,
      buttonLabel: "Get read aloud",
      route: "/downloads?tab=files&focus=read",
    };
  } else if (!dictionariesReady && !input.dictDownloading) {
    nextItem = {
      kind: "dictionary",
      label: "Dictionary",
      sizeLabel: null,
      buttonLabel: "Get dictionary",
      route: "/downloads?tab=files&focus=dictionary",
    };
  }

  const readyCount = [assistantReady, voiceReady, readAloudReady, dictionariesReady].filter(Boolean).length;
  const totalCount = 4;

  return {
    assistantReady,
    voiceReady,
    readAloudReady,
    dictionariesReady,
    readyCount,
    totalCount,
    allReady: readyCount === totalCount,
    missingLabels,
    nextItem,
  };
}

export function shouldShowOfflineSetupReminder(
  summary: OfflineChecklistSummary,
  prefs: OfflineSetupPrefs,
  nowMs = Date.now(),
): boolean {
  if (summary.allReady) return false;
  if (prefs.muted) return false;
  if (prefs.snoozeUntil !== null && nowMs < prefs.snoozeUntil) return false;
  return true;
}

export async function checkServiceWorkerReady(): Promise<boolean> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return false;
  if (navigator.serviceWorker.controller) return true;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return Boolean(reg?.active);
  } catch {
    return false;
  }
}

export function useOfflineSetupPrefs() {
  const [prefs, setPrefs] = useState<OfflineSetupPrefs>(() => readOfflineSetupPrefs());

  useEffect(() => {
    const sync = () => setPrefs(readOfflineSetupPrefs());
    window.addEventListener(OFFLINE_SETUP_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(OFFLINE_SETUP_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return {
    prefs,
    snooze: snoozeOfflineSetupReminder,
    mute: muteOfflineSetupReminder,
    resetReminders: resetOfflineSetupReminders,
    setStorageChoice: setOfflineStorageChoice,
  };
}

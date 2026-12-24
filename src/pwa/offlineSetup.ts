import { useEffect, useState } from "react";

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

export interface OfflineChecklistInput {
  installed: boolean;
  swReady: boolean;
  voiceModelReady: boolean;
  dictPacksReady: number;
  readAloudReady: boolean;
}

export interface OfflineChecklistSummary {
  appReady: boolean;
  voiceReady: boolean;
  dictionariesReady: boolean;
  readAloudReady: boolean;
  readyCount: number;
  totalCount: number;
  allReady: boolean;
  missingLabels: string[];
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
  const appReady = input.installed || input.swReady;
  const voiceReady = input.voiceModelReady;
  // Built-in offline lexicon ships with Panga; downloadable packs add extra coverage.
  const dictionariesReady = input.dictPacksReady > 0;
  const readAloudReady = input.readAloudReady;

  const missingLabels: string[] = [];
  if (!appReady) missingLabels.push("install app");
  if (!voiceReady) missingLabels.push("speech model");
  if (!dictionariesReady) missingLabels.push("dictionary packs");
  if (!readAloudReady) missingLabels.push("read-aloud voice");

  const readyCount = [appReady, voiceReady, dictionariesReady, readAloudReady].filter(Boolean).length;
  const totalCount = 4;

  return {
    appReady,
    voiceReady,
    dictionariesReady,
    readAloudReady,
    readyCount,
    totalCount,
    allReady: readyCount === totalCount,
    missingLabels,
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

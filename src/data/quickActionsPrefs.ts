// Device-local Quick Actions visibility preferences.
// Stored only in localStorage on this device and intentionally excluded from JSON/Drive backups.

import { useEffect, useState } from "react";

export const QUICK_ACTIONS_STORAGE_KEY = "panga_quick_actions_prefs";
const STORAGE_KEY = QUICK_ACTIONS_STORAGE_KEY;
const EVENT_NAME = "panga-quick-actions-updated";

export type QuickActionId = "undoRedo";

export interface QuickActionsPrefs {
  undoRedo: boolean;
}

export interface QuickActionDefinition {
  id: QuickActionId;
  label: string;
  description: string;
}

export const QUICK_ACTION_ITEMS: QuickActionDefinition[] = [
  {
    id: "undoRedo",
    label: "Show undo and redo",
    description: "Display Undo and Redo buttons beside the workspace switcher.",
  },
];

const DEFAULT_PREFS: QuickActionsPrefs = {
  undoRedo: false,
};

export function getQuickActionsPrefs(): QuickActionsPrefs {
  if (typeof window === "undefined" || !window.localStorage) {
    return { ...DEFAULT_PREFS };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<QuickActionsPrefs>;
    return {
      undoRedo: parsed.undoRedo === true,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function setQuickActionEnabled(id: QuickActionId, enabled: boolean): QuickActionsPrefs {
  const next: QuickActionsPrefs = {
    ...getQuickActionsPrefs(),
    [id]: enabled,
  };
  if (typeof window !== "undefined" && window.localStorage) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT_NAME));
  }
  return next;
}

export function useQuickActionsPrefs(): QuickActionsPrefs {
  const [prefs, setPrefs] = useState<QuickActionsPrefs>(() => getQuickActionsPrefs());
  useEffect(() => {
    const refresh = () => setPrefs(getQuickActionsPrefs());
    window.addEventListener(EVENT_NAME, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(EVENT_NAME, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return prefs;
}

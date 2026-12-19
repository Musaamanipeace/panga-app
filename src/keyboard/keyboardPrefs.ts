import { useEffect, useState } from "react";
import type { Language } from "../wheel/predict";
import { isTouchOnly } from "../wheel/device";

export type KeyboardMode = "panga" | "native";

export interface PangaKeyboardPrefs {
  /** Explicitly chosen mode; when unset, defaults to "panga" on touch-only devices and "native" on desktop. */
  mode: KeyboardMode | null;
  language: Language;
  /** Off by default per owner decision (Q6): swipe left on Backspace deletes the previous word. */
  backspaceSwipeDeleteWord: boolean;
  /** Short vibration on key press where navigator.vibrate is available. */
  haptics: boolean;
}

export const KEYBOARD_PREFS_STORAGE_KEY = "panga_keyboard_prefs_v1";
export const KEYBOARD_PREFS_EVENT = "panga-keyboard-prefs-updated";

export const DEFAULT_KEYBOARD_PREFS: PangaKeyboardPrefs = {
  mode: null,
  language: "en",
  backspaceSwipeDeleteWord: false,
  haptics: true,
};

export function readKeyboardPrefs(): PangaKeyboardPrefs {
  if (typeof window === "undefined" || !window.localStorage) {
    return { ...DEFAULT_KEYBOARD_PREFS };
  }
  try {
    const raw = window.localStorage.getItem(KEYBOARD_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KEYBOARD_PREFS };
    const parsed = JSON.parse(raw) as Partial<PangaKeyboardPrefs> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_KEYBOARD_PREFS };
    return {
      mode: parsed.mode === "panga" || parsed.mode === "native" ? parsed.mode : null,
      language: parsed.language === "sw" ? "sw" : "en",
      backspaceSwipeDeleteWord: Boolean(parsed.backspaceSwipeDeleteWord),
      haptics: parsed.haptics !== false,
    };
  } catch {
    return { ...DEFAULT_KEYBOARD_PREFS };
  }
}

export function resolveEffectiveKeyboardMode(prefs: PangaKeyboardPrefs = readKeyboardPrefs()): KeyboardMode {
  if (prefs.mode === "panga" || prefs.mode === "native") return prefs.mode;
  return isTouchOnly() ? "panga" : "native";
}

export function isPangaKeyboardEnabled(prefs: PangaKeyboardPrefs = readKeyboardPrefs()): boolean {
  return resolveEffectiveKeyboardMode(prefs) === "panga";
}

export function writeKeyboardPrefs(patch: Partial<PangaKeyboardPrefs>): PangaKeyboardPrefs {
  const next: PangaKeyboardPrefs = {
    ...readKeyboardPrefs(),
    ...patch,
  };
  try {
    window.localStorage.setItem(KEYBOARD_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked or full: still notify listeners in-memory.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(KEYBOARD_PREFS_EVENT, { detail: next }));
  }
  return next;
}

export function useKeyboardPrefs() {
  const [prefs, setPrefs] = useState<PangaKeyboardPrefs>(() => readKeyboardPrefs());

  useEffect(() => {
    const sync = () => setPrefs(readKeyboardPrefs());
    window.addEventListener(KEYBOARD_PREFS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(KEYBOARD_PREFS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const effectiveMode = resolveEffectiveKeyboardMode(prefs);
  return {
    prefs,
    effectiveMode,
    enabled: effectiveMode === "panga",
    updatePrefs: writeKeyboardPrefs,
  };
}

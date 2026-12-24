import { useEffect, useState } from "react";
import type { Language } from "../wheel/predict";
import { isTouchOnly } from "../wheel/device";

export type KeyboardMode = "panga" | "native";
export type KeyboardHeightScale = "compact" | "normal" | "tall";
export type KeyboardOrientation = "portrait" | "landscape";

export interface FloatingKeyboardLayout {
  floating: boolean;
  /** Left offset in px (may extend partially off-screen while keeping FLOATING_MIN_VISIBLE_PX reachable). */
  x: number;
  /** Top offset in px (keeps top drag handle reachable; bottom may slide partially off-screen). */
  y: number;
  /** Total keyboard width in px. */
  width: number;
  /** Key height in px (>= 44px floor for easy typing). */
  keyHeight: number;
}

export const KEY_HEIGHT_BY_SCALE: Readonly<Record<KeyboardHeightScale, number>> = {
  compact: 44,
  normal: 48,
  tall: 54,
};

/** Minimum total keyboard width so 10 keys stay around ~32px+ wide including gaps. */
export const MIN_FLOATING_WIDTH_PX = 336;
export const MAX_FLOATING_WIDTH_PX = 560;
export const MIN_FLOATING_KEY_HEIGHT_PX = 44;
export const MAX_FLOATING_KEY_HEIGHT_PX = 64;
export const FLOATING_EDGE_PAD_PX = 4;
/** Minimum edge strip kept inside the viewport so the floating keyboard can never disappear. */
export const FLOATING_MIN_VISIBLE_PX = 48;
export const FLOATING_DOCK_SNAP_PX = 40;

export interface PangaKeyboardPrefs {
  /** Explicitly chosen mode; when unset, defaults to "panga" on touch-only devices and "native" on desktop. */
  mode: KeyboardMode | null;
  language: Language;
  /** On by default per owner decision (2026-12-23): swipe left on Backspace deletes the previous word. */
  backspaceSwipeDeleteWord: boolean;
  /** On by default: swipe glide typing across QWERTY letters. */
  swipeTyping: boolean;
  /** Short vibration on key press where navigator.vibrate is available. */
  haptics: boolean;
  /** Show 1-0 number row above QWERTY (on by default matching Samsung reference). */
  numberRow: boolean;
  /** Show the 3-word suggestion bar above the keyboard. */
  showSuggestions: boolean;
  /** Preset key height scale for docked mode. */
  heightScale: KeyboardHeightScale;
  /** Remembered floating position & size per device orientation. */
  floatingLayouts: Partial<Record<KeyboardOrientation, FloatingKeyboardLayout>>;
}

export const KEYBOARD_PREFS_STORAGE_KEY = "panga_keyboard_prefs_v1";
export const KEYBOARD_PREFS_EVENT = "panga-keyboard-prefs-updated";

export const DEFAULT_KEYBOARD_PREFS: PangaKeyboardPrefs = {
  mode: null,
  language: "en",
  backspaceSwipeDeleteWord: true,
  swipeTyping: true,
  haptics: true,
  numberRow: true,
  showSuggestions: true,
  heightScale: "normal",
  floatingLayouts: {},
};

export function getKeyboardOrientation(): KeyboardOrientation {
  if (typeof window === "undefined") return "portrait";
  if (window.innerWidth > window.innerHeight) return "landscape";
  return "portrait";
}

export function clampFloatingLayout(
  layout: FloatingKeyboardLayout,
  viewportW: number,
  viewportH: number,
  estimatedKbHeight = 320,
  options?: { keepInside?: boolean },
): FloatingKeyboardLayout {
  const safeVw = Math.max(260, viewportW || 360);
  const safeVh = Math.max(320, viewportH || 740);
  const maxWidth = Math.max(252, Math.min(safeVw - FLOATING_EDGE_PAD_PX * 2, MAX_FLOATING_WIDTH_PX));
  const minWidth = Math.min(MIN_FLOATING_WIDTH_PX, maxWidth);
  const width = Math.round(Math.max(minWidth, Math.min(maxWidth, layout.width || maxWidth)));
  const keyHeight = Math.round(
    Math.max(MIN_FLOATING_KEY_HEIGHT_PX, Math.min(MAX_FLOATING_KEY_HEIGHT_PX, layout.keyHeight || 46)),
  );
  const kbH = Math.min(safeVh - FLOATING_EDGE_PAD_PX * 2, Math.max(180, estimatedKbHeight));
  const minVisible = Math.min(FLOATING_MIN_VISIBLE_PX, width, kbH);
  const minX = options?.keepInside ? FLOATING_EDGE_PAD_PX : -(width - minVisible);
  const maxX = options?.keepInside
    ? Math.max(FLOATING_EDGE_PAD_PX, safeVw - width - FLOATING_EDGE_PAD_PX)
    : safeVw - minVisible;
  const minY = FLOATING_EDGE_PAD_PX;
  const maxY = options?.keepInside
    ? Math.max(FLOATING_EDGE_PAD_PX, safeVh - kbH - FLOATING_EDGE_PAD_PX)
    : Math.max(FLOATING_EDGE_PAD_PX, safeVh - minVisible);
  const x = Math.round(Math.max(minX, Math.min(maxX, layout.x)));
  const y = Math.round(Math.max(minY, Math.min(maxY, layout.y)));
  return {
    floating: Boolean(layout.floating),
    x,
    y,
    width,
    keyHeight,
  };
}

export function createDefaultFloatingLayout(
  viewportW = typeof window !== "undefined" ? window.innerWidth : 360,
  viewportH = typeof window !== "undefined" ? window.innerHeight : 740,
  keyHeight = KEY_HEIGHT_BY_SCALE.normal,
): FloatingKeyboardLayout {
  const targetWidth = Math.min(
    MAX_FLOATING_WIDTH_PX,
    Math.max(MIN_FLOATING_WIDTH_PX, Math.round(viewportW - 16)),
  );
  const x = Math.round((viewportW - targetWidth) / 2);
  const y = Math.round(Math.max(64, viewportH - 360));
  return clampFloatingLayout(
    { floating: true, x, y, width: targetWidth, keyHeight },
    viewportW,
    viewportH,
    330,
    { keepInside: true },
  );
}

function sanitizeFloatingLayout(raw: unknown): FloatingKeyboardLayout | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Partial<FloatingKeyboardLayout>;
  if (typeof obj.floating !== "boolean") return undefined;
  const x = typeof obj.x === "number" && Number.isFinite(obj.x) ? obj.x : 8;
  const y = typeof obj.y === "number" && Number.isFinite(obj.y) ? obj.y : 200;
  const width = typeof obj.width === "number" && Number.isFinite(obj.width) ? obj.width : 344;
  const keyHeight =
    typeof obj.keyHeight === "number" && Number.isFinite(obj.keyHeight)
      ? Math.max(MIN_FLOATING_KEY_HEIGHT_PX, Math.min(MAX_FLOATING_KEY_HEIGHT_PX, obj.keyHeight))
      : KEY_HEIGHT_BY_SCALE.normal;
  return { floating: obj.floating, x, y, width, keyHeight };
}

export function readKeyboardPrefs(): PangaKeyboardPrefs {
  if (typeof window === "undefined" || !window.localStorage) {
    return { ...DEFAULT_KEYBOARD_PREFS, floatingLayouts: {} };
  }
  try {
    const raw = window.localStorage.getItem(KEYBOARD_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KEYBOARD_PREFS, floatingLayouts: {} };
    const parsed = JSON.parse(raw) as Partial<PangaKeyboardPrefs> | null;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_KEYBOARD_PREFS, floatingLayouts: {} };
    }
    const rawLayouts =
      parsed.floatingLayouts && typeof parsed.floatingLayouts === "object"
        ? (parsed.floatingLayouts as Record<string, unknown>)
        : {};
    const floatingLayouts: Partial<Record<KeyboardOrientation, FloatingKeyboardLayout>> = {};
    const portrait = sanitizeFloatingLayout(rawLayouts.portrait);
    const landscape = sanitizeFloatingLayout(rawLayouts.landscape);
    if (portrait) floatingLayouts.portrait = portrait;
    if (landscape) floatingLayouts.landscape = landscape;

    const heightScale: KeyboardHeightScale =
      parsed.heightScale === "compact" || parsed.heightScale === "tall" ? parsed.heightScale : "normal";

    return {
      mode: parsed.mode === "panga" || parsed.mode === "native" ? parsed.mode : null,
      language: parsed.language === "sw" ? "sw" : "en",
      backspaceSwipeDeleteWord:
        parsed.backspaceSwipeDeleteWord !== undefined
          ? Boolean(parsed.backspaceSwipeDeleteWord)
          : DEFAULT_KEYBOARD_PREFS.backspaceSwipeDeleteWord,
      swipeTyping:
        parsed.swipeTyping !== undefined ? Boolean(parsed.swipeTyping) : DEFAULT_KEYBOARD_PREFS.swipeTyping,
      haptics: parsed.haptics !== false,
      numberRow:
        parsed.numberRow !== undefined ? Boolean(parsed.numberRow) : DEFAULT_KEYBOARD_PREFS.numberRow,
      showSuggestions:
        parsed.showSuggestions !== undefined
          ? Boolean(parsed.showSuggestions)
          : DEFAULT_KEYBOARD_PREFS.showSuggestions,
      heightScale,
      floatingLayouts,
    };
  } catch {
    return { ...DEFAULT_KEYBOARD_PREFS, floatingLayouts: {} };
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
  const prev = readKeyboardPrefs();
  const next: PangaKeyboardPrefs = {
    ...prev,
    ...patch,
    floatingLayouts: patch.floatingLayouts ? { ...patch.floatingLayouts } : { ...prev.floatingLayouts },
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

export function saveFloatingLayoutForOrientation(
  orientation: KeyboardOrientation,
  layout: FloatingKeyboardLayout | null,
): PangaKeyboardPrefs {
  const prev = readKeyboardPrefs();
  const nextLayouts = { ...prev.floatingLayouts };
  if (layout === null) {
    delete nextLayouts[orientation];
  } else {
    nextLayouts[orientation] = layout;
  }
  return writeKeyboardPrefs({ floatingLayouts: nextLayouts });
}

export function resetAllFloatingLayouts(): PangaKeyboardPrefs {
  return writeKeyboardPrefs({ floatingLayouts: {} });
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

import { getSpellCheckEnabled } from "../data/accountSettings";
import {
  KEYBOARD_PREFS_EVENT,
  isPangaKeyboardEnabled,
} from "./keyboardPrefs";

export type EditableTextElement = HTMLInputElement | HTMLTextAreaElement;

export const KEYBOARD_STATE_EVENT = "panga-keyboard-state";
export const KEYBOARD_HEIGHT_VAR = "--panga-kb-height";
export const KEYBOARD_OPEN_ATTR = "data-panga-kb-open";

const SAVED_INPUTMODE_ATTR = "data-panga-orig-inputmode";
const SAVED_AUTOCORRECT_ATTR = "data-panga-orig-autocorrect";
const SAVED_AUTOCAPITALIZE_ATTR = "data-panga-orig-autocapitalize";
const MANAGED_ATTR = "data-panga-kb-managed";

const SUPPORTED_INPUT_TYPES = new Set(["", "text", "search", "url", "tel"]);

const AUTH_AUTOCOMPLETE_TOKENS = new Set([
  "email",
  "username",
  "current-password",
  "new-password",
  "one-time-code",
]);

export interface KeyboardDockState {
  open: boolean;
  height: number;
  target: EditableTextElement | null;
  toolsOpen: boolean;
}

let currentDockState: KeyboardDockState = {
  open: false,
  height: 0,
  target: null,
  toolsOpen: false,
};

let managerRefCount = 0;
let teardownManager: (() => void) | null = null;
let lastNativeOverrideEl: WeakSet<HTMLElement> = new WeakSet();

export function getKeyboardDockState(): KeyboardDockState {
  return currentDockState;
}

export function setKeyboardDockState(patch: Partial<KeyboardDockState>): void {
  const nextOpen = patch.open ?? currentDockState.open;
  const next: KeyboardDockState = {
    open: nextOpen,
    height: patch.height ?? currentDockState.height,
    target: patch.target !== undefined ? patch.target : currentDockState.target,
    toolsOpen: nextOpen ? (patch.toolsOpen ?? currentDockState.toolsOpen) : false,
  };
  const safeHeight = next.open && next.height > 0 ? Math.round(next.height) : 0;
  next.height = safeHeight;

  const changed =
    next.open !== currentDockState.open ||
    next.height !== currentDockState.height ||
    next.target !== currentDockState.target ||
    next.toolsOpen !== currentDockState.toolsOpen;
  currentDockState = next;

  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (next.open && safeHeight > 0) {
      root.style.setProperty(KEYBOARD_HEIGHT_VAR, `${safeHeight}px`);
      root.setAttribute(KEYBOARD_OPEN_ATTR, "true");
    } else {
      root.style.setProperty(KEYBOARD_HEIGHT_VAR, "0px");
      root.removeAttribute(KEYBOARD_OPEN_ATTR);
    }
  }

  if (changed && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(KEYBOARD_STATE_EVENT, { detail: { ...next } }));
  }
}

export function isAuthOrNativeField(el: Element): boolean {
  if (el.closest('[data-native-keyboard="true"], [data-native-keyboard]')) return true;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return true;
  if (el instanceof HTMLInputElement) {
    const type = (el.getAttribute("type") ?? el.type ?? "text").toLowerCase();
    if (type === "email" || type === "password") return true;
  }
  const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
  if (ac) {
    const tokens = ac.split(/\s+/);
    if (tokens.some((tok) => AUTH_AUTOCOMPLETE_TOKENS.has(tok))) return true;
  }
  return false;
}

/** True for editable text fields that should use Panga's in-app keyboard when enabled. */
export function isEligibleForPangaKeyboard(el: Element | null): el is EditableTextElement {
  if (!el) return false;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  if (el.disabled || el.readOnly) return false;
  if (isAuthOrNativeField(el)) return false;
  if (el.closest(".wt-zone")) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  const type = (el.getAttribute("type") ?? el.type ?? "text").toLowerCase();
  return SUPPORTED_INPUT_TYPES.has(type);
}

function applyFieldAttributes(el: EditableTextElement, active: boolean): void {
  if (active && !lastNativeOverrideEl.has(el)) {
    if (!el.hasAttribute(MANAGED_ATTR)) {
      el.setAttribute(SAVED_INPUTMODE_ATTR, el.getAttribute("inputmode") ?? "__NONE__");
      el.setAttribute(SAVED_AUTOCORRECT_ATTR, el.getAttribute("autocorrect") ?? "__NONE__");
      el.setAttribute(SAVED_AUTOCAPITALIZE_ATTR, el.getAttribute("autocapitalize") ?? "__NONE__");
      el.setAttribute(MANAGED_ATTR, "1");
    }
    el.setAttribute("inputmode", "none");
    el.setAttribute("autocorrect", "off");
    el.setAttribute("autocapitalize", "none");
    el.spellcheck = getSpellCheckEnabled();
    return;
  }
  restoreFieldAttributes(el);
}

export function restoreFieldAttributes(el: Element): void {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
  if (!el.hasAttribute(MANAGED_ATTR)) return;
  const origMode = el.getAttribute(SAVED_INPUTMODE_ATTR);
  const origCorrect = el.getAttribute(SAVED_AUTOCORRECT_ATTR);
  const origCap = el.getAttribute(SAVED_AUTOCAPITALIZE_ATTR);
  if (origMode === "__NONE__" || origMode === null) el.removeAttribute("inputmode");
  else el.setAttribute("inputmode", origMode);
  if (origCorrect === "__NONE__" || origCorrect === null) el.removeAttribute("autocorrect");
  else el.setAttribute("autocorrect", origCorrect);
  if (origCap === "__NONE__" || origCap === null) el.removeAttribute("autocapitalize");
  else el.setAttribute("autocapitalize", origCap);
  el.removeAttribute(SAVED_INPUTMODE_ATTR);
  el.removeAttribute(SAVED_AUTOCORRECT_ATTR);
  el.removeAttribute(SAVED_AUTOCAPITALIZE_ATTR);
  el.removeAttribute(MANAGED_ATTR);
}

/** Temporarily restore the native keyboard on a specific field (from the keyboard's switch key). */
export function allowNativeKeyboardForField(el: EditableTextElement): void {
  lastNativeOverrideEl.add(el);
  restoreFieldAttributes(el);
}

export function clearNativeKeyboardOverride(el: EditableTextElement): void {
  lastNativeOverrideEl.delete(el);
  if (isPangaKeyboardEnabled() && isEligibleForPangaKeyboard(el)) {
    applyFieldAttributes(el, true);
  }
}

export function hasNativeKeyboardOverride(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  return lastNativeOverrideEl.has(el);
}

export function syncAllKeyboardFields(root: ParentNode = document): void {
  if (typeof document === "undefined") return;
  const enabled = isPangaKeyboardEnabled();
  const fields = root.querySelectorAll("input, textarea");
  for (const node of fields) {
    if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) continue;
    if (enabled && isEligibleForPangaKeyboard(node)) {
      applyFieldAttributes(node, true);
    } else {
      restoreFieldAttributes(node);
    }
  }
}

function handleSubtreeAdded(node: Node, enabled: boolean): void {
  if (!(node instanceof Element)) return;
  if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
    if (enabled && isEligibleForPangaKeyboard(node)) {
      applyFieldAttributes(node, true);
    } else {
      restoreFieldAttributes(node);
    }
    return;
  }
  if (!node.querySelector("input, textarea")) return;
  const nested = node.querySelectorAll("input, textarea");
  for (const el of nested) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) continue;
    if (enabled && isEligibleForPangaKeyboard(el)) {
      applyFieldAttributes(el, true);
    } else {
      restoreFieldAttributes(el);
    }
  }
}

/**
 * Starts observing the DOM and preferences so every eligible input/textarea receives
 * inputmode="none" before the user taps it when Panga keyboard is active.
 */
export function startKeyboardInputModeManager(): () => void {
  managerRefCount += 1;
  if (managerRefCount > 1 && teardownManager) {
    return () => {
      managerRefCount = Math.max(0, managerRefCount - 1);
      if (managerRefCount === 0 && teardownManager) {
        teardownManager();
        teardownManager = null;
      }
    };
  }

  syncAllKeyboardFields();

  const observer =
    typeof MutationObserver !== "undefined"
      ? new MutationObserver((mutations) => {
          const enabled = isPangaKeyboardEnabled();
          for (const m of mutations) {
            if (m.type === "childList") {
              for (const added of m.addedNodes) {
                handleSubtreeAdded(added, enabled);
              }
            } else if (m.type === "attributes" && m.target instanceof Element) {
              if (m.target instanceof HTMLInputElement || m.target instanceof HTMLTextAreaElement) {
                if (enabled && isEligibleForPangaKeyboard(m.target)) {
                  applyFieldAttributes(m.target, true);
                } else {
                  restoreFieldAttributes(m.target);
                }
              }
            }
          }
        })
      : null;

  observer?.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["type", "autocomplete", "readonly", "disabled"],
  });

  const onFocusIn = (e: FocusEvent) => {
    const target = e.target as Element | null;
    if (!target || target.closest("[data-panga-kb]")) return;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      if (isPangaKeyboardEnabled() && isEligibleForPangaKeyboard(target)) {
        applyFieldAttributes(target, true);
      } else {
        restoreFieldAttributes(target);
      }
    }
  };

  const onPrefsChanged = () => {
    lastNativeOverrideEl = new WeakSet();
    syncAllKeyboardFields();
    if (!isPangaKeyboardEnabled()) {
      setKeyboardDockState({ open: false, height: 0, target: null });
    }
  };

  const onSettingsUpdated = () => {
    syncAllKeyboardFields();
  };

  document.addEventListener("focusin", onFocusIn, true);
  window.addEventListener(KEYBOARD_PREFS_EVENT, onPrefsChanged);
  window.addEventListener("panga-settings-updated", onSettingsUpdated);
  window.addEventListener("storage", onPrefsChanged);

  teardownManager = () => {
    observer?.disconnect();
    document.removeEventListener("focusin", onFocusIn, true);
    window.removeEventListener(KEYBOARD_PREFS_EVENT, onPrefsChanged);
    window.removeEventListener("panga-settings-updated", onSettingsUpdated);
    window.removeEventListener("storage", onPrefsChanged);
    setKeyboardDockState({ open: false, height: 0, target: null });
  };

  return () => {
    managerRefCount = Math.max(0, managerRefCount - 1);
    if (managerRefCount === 0 && teardownManager) {
      teardownManager();
      teardownManager = null;
    }
  };
}

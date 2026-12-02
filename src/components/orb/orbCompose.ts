export type OverlayKey = "thoughtEditor" | "thoughtTrain" | "assistantChat" | "globalSearch";

export interface OverlayState {
  thoughtEditor: boolean;
  thoughtTrain: boolean;
  assistantChat: boolean;
  globalSearch: boolean;
}

export interface ComposeTargetInfo {
  el: HTMLInputElement | HTMLTextAreaElement;
  label: string;
}

export const OVERLAY_STATE_EVENT = "panga-overlay-state";
export const COMPOSE_TARGET_EVENT = "panga-compose-target";

const overlayState: OverlayState = {
  thoughtEditor: false,
  thoughtTrain: false,
  assistantChat: false,
  globalSearch: false,
};

let activeCompose: ComposeTargetInfo | null = null;

export function setOverlayOpen(key: OverlayKey, isOpen: boolean): void {
  if (overlayState[key] === isOpen) return;
  overlayState[key] = isOpen;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OVERLAY_STATE_EVENT, { detail: { ...overlayState } }));
  }
}

export function getEffectiveOverlayState(): OverlayState {
  const domEditor =
    typeof document !== "undefined" && Boolean(document.querySelector(".thought-editor-sheet"));
  const domTrain =
    typeof document !== "undefined" && Boolean(document.querySelector(".thought-panel"));
  const domAssistant =
    typeof document !== "undefined" &&
    Boolean(document.querySelector('#assistant-panel, .assistant-sheet[aria-modal="true"]'));
  const domSearch =
    typeof document !== "undefined" &&
    Boolean(document.querySelector('.search-overlay, [aria-label="Global cross-workspace search"]'));

  return {
    thoughtEditor: overlayState.thoughtEditor || domEditor,
    thoughtTrain: overlayState.thoughtTrain || domTrain,
    assistantChat: overlayState.assistantChat || domAssistant,
    globalSearch: overlayState.globalSearch || domSearch,
  };
}

export function resetOverlayStateForTests(): void {
  overlayState.thoughtEditor = false;
  overlayState.thoughtTrain = false;
  overlayState.assistantChat = false;
  overlayState.globalSearch = false;
  activeCompose = null;
}

export function getComposeTarget(): ComposeTargetInfo | null {
  if (activeCompose && !activeCompose.el.isConnected) {
    activeCompose = null;
  }
  return activeCompose;
}

export function publishComposeTarget(
  el: HTMLInputElement | HTMLTextAreaElement | null,
  label = "Text"
): void {
  if (!el || !el.isConnected) {
    if (activeCompose !== null) {
      activeCompose = null;
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(COMPOSE_TARGET_EVENT, { detail: null }));
      }
    }
    return;
  }
  const next: ComposeTargetInfo = { el, label };
  if (activeCompose?.el === el && activeCompose.label === label) return;
  activeCompose = next;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(COMPOSE_TARGET_EVENT, { detail: next }));
  }
}

export function clearComposeTarget(el?: HTMLInputElement | HTMLTextAreaElement | null): void {
  if (el && activeCompose?.el !== el) return;
  if (activeCompose === null) return;
  activeCompose = null;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(COMPOSE_TARGET_EVENT, { detail: null }));
  }
}

export function focusComposerSync(
  el: HTMLInputElement | HTMLTextAreaElement | null | undefined,
  opts?: { caretToEnd?: boolean; label?: string }
): boolean {
  if (!el || !el.isConnected) return false;
  if (opts?.label) {
    publishComposeTarget(el, opts.label);
  }
  try {
    el.scrollIntoView?.({ block: "center", inline: "nearest" });
  } catch {
    /* ignore unsupported scrollIntoView options in synthetic DOM */
  }
  el.focus();
  if (opts?.caretToEnd) {
    try {
      const len = el.value.length;
      el.setSelectionRange?.(len, len);
    } catch {
      /* ignore inputs that don't support setSelectionRange */
    }
  }
  return document.activeElement === el;
}

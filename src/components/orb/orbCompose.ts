import { prevWordOffset, nextWordOffset, wordBoundsAt } from "../thoughtTokens";
import { showToast } from "../ui";

type SpellFixFn = typeof import("../../data/spellCorrector").correctWordAtCaretOffline;
let cachedSpellFix: SpellFixFn | null = null;
let spellLoader: Promise<SpellFixFn> | null = null;

function loadSpellCorrector(): Promise<SpellFixFn> {
  if (cachedSpellFix) return Promise.resolve(cachedSpellFix);
  if (!spellLoader) {
    spellLoader = import("../../data/spellCorrector").then((mod) => {
      cachedSpellFix = mod.correctWordAtCaretOffline;
      return cachedSpellFix;
    });
  }
  return spellLoader;
}

export type OverlayKey = "thoughtEditor" | "thoughtTrain" | "assistantChat" | "globalSearch";

export interface OverlayState {
  thoughtEditor: boolean;
  thoughtTrain: boolean;
  assistantChat: boolean;
  globalSearch: boolean;
}

export interface ComposeHandlers {
  onSave?: () => void | Promise<void>;
  onClose?: () => void | Promise<void>;
  onAddLink?: () => void;
  preferredCaret?: number;
}

export interface ComposeTargetInfo {
  el: HTMLInputElement | HTMLTextAreaElement;
  label: string;
}

export type ComposeActionId =
  | "word_back"
  | "word_forward"
  | "char_back"
  | "char_forward"
  | "to_start"
  | "to_end"
  | "select_word"
  | "undo"
  | "redo"
  | "spell_fix"
  | "add_link"
  | "save"
  | "close";

export const OVERLAY_STATE_EVENT = "panga-overlay-state";
export const COMPOSE_TARGET_EVENT = "panga-compose-target";
export const TYPING_ASSISTANT_EVENT = "panga-typing-assistant";
export const GLOBAL_LINK_PICKER_EVENT = "panga-open-global-link-picker";

const overlayState: OverlayState = {
  thoughtEditor: false,
  thoughtTrain: false,
  assistantChat: false,
  globalSearch: false,
};

let activeCompose: ComposeTargetInfo | null = null;
let typingAssistantOpen = false;

const composeHandlers = new WeakMap<HTMLElement, ComposeHandlers>();
const undoStacks = new WeakMap<HTMLElement, { entries: Array<{ text: string; caret: number }>; idx: number }>();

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
  typingAssistantOpen = false;
}

export function getComposeTarget(): ComposeTargetInfo | null {
  if (activeCompose && !activeCompose.el.isConnected) {
    activeCompose = null;
    setTypingAssistantOpen(false);
  }
  return activeCompose;
}

export function isTypingAssistantOpen(): boolean {
  return typingAssistantOpen;
}

export function setTypingAssistantOpen(open: boolean): void {
  if (open) void loadSpellCorrector();
  if (typingAssistantOpen === open) return;
  typingAssistantOpen = open;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TYPING_ASSISTANT_EVENT, { detail: { open } }));
  }
}

export function openTypingAssistant(): void {
  void loadSpellCorrector();
  setTypingAssistantOpen(true);
}

export function closeTypingAssistant(blurActive = true): void {
  setTypingAssistantOpen(false);
  if (blurActive && activeCompose?.el && typeof document !== "undefined") {
    if (document.activeElement === activeCompose.el) {
      activeCompose.el.blur();
    }
  }
}

export function registerComposeHandlers(
  el: HTMLInputElement | HTMLTextAreaElement | null,
  handlers: ComposeHandlers,
): void {
  if (!el) return;
  const existing = composeHandlers.get(el) ?? {};
  composeHandlers.set(el, { ...existing, ...handlers });
}

export function unregisterComposeHandlers(el: HTMLInputElement | HTMLTextAreaElement | null): void {
  if (!el) return;
  composeHandlers.delete(el);
}

export function recordComposeSnapshot(
  el: HTMLInputElement | HTMLTextAreaElement,
  text = el.value,
  caret = el.selectionEnd ?? text.length,
): void {
  let stack = undoStacks.get(el);
  if (!stack) {
    stack = { entries: [{ text, caret }], idx: 0 };
    undoStacks.set(el, stack);
    return;
  }
  const current = stack.entries[stack.idx];
  if (current && current.text === text) {
    current.caret = caret;
    return;
  }
  const sliced = stack.entries.slice(0, stack.idx + 1);
  sliced.push({ text, caret });
  if (sliced.length > 60) sliced.shift();
  stack.entries = sliced;
  stack.idx = sliced.length - 1;
}

export function publishComposeTarget(
  el: HTMLInputElement | HTMLTextAreaElement | null,
  label = "Text",
  handlers?: ComposeHandlers,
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
  if (handlers) {
    registerComposeHandlers(el, handlers);
  }
  if (!undoStacks.has(el)) {
    recordComposeSnapshot(el, el.value, el.selectionEnd ?? el.value.length);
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
  setTypingAssistantOpen(false);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(COMPOSE_TARGET_EVENT, { detail: null }));
  }
}

export function focusComposerSync(
  el: HTMLInputElement | HTMLTextAreaElement | null | undefined,
  opts?: {
    caretToEnd?: boolean;
    caretOffset?: number;
    label?: string;
    openTypingAssistant?: boolean;
  },
): boolean {
  if (!el || !el.isConnected) return false;
  const switchingTarget = activeCompose?.el !== el;
  if (opts?.label) {
    publishComposeTarget(el, opts.label);
  } else if (switchingTarget) {
    publishComposeTarget(el, inferComposeLabel(el));
  }
  if (opts?.openTypingAssistant) {
    openTypingAssistant();
  } else if (switchingTarget) {
    setTypingAssistantOpen(false);
  }
  try {
    if (!el.closest?.(".thought-editor-sheet")) {
      el.scrollIntoView?.({ block: "center", inline: "nearest" });
    }
  } catch {
    /* ignore unsupported scrollIntoView options in synthetic DOM */
  }
  el.focus();
  const preferred =
    typeof opts?.caretOffset === "number"
      ? opts.caretOffset
      : composeHandlers.get(el)?.preferredCaret;
  if (opts?.caretToEnd) {
    try {
      const len = el.value.length;
      el.setSelectionRange?.(len, len);
    } catch {
      /* ignore inputs that don't support setSelectionRange */
    }
  } else if (typeof preferred === "number") {
    try {
      const pos = Math.max(0, Math.min(preferred, el.value.length));
      el.setSelectionRange?.(pos, pos);
    } catch {
      /* ignore inputs that don't support setSelectionRange */
    }
  }
  return document.activeElement === el;
}

export function inferComposeLabel(el: HTMLInputElement | HTMLTextAreaElement): string {
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) return aria.slice(0, 28);
  const placeholder = el.getAttribute("placeholder")?.trim();
  if (placeholder) return placeholder.slice(0, 28);
  if (el.id && typeof document !== "undefined") {
    const lbl = document.querySelector(`label[for="${CSS?.escape ? CSS.escape(el.id) : el.id}"]`);
    const txt = lbl?.textContent?.trim();
    if (txt) return txt.slice(0, 28);
  }
  return el.tagName === "TEXTAREA" ? "Note text" : "Text";
}

export function setElementValueAndCaret(
  el: HTMLInputElement | HTMLTextAreaElement,
  nextValue: string,
  selStart = nextValue.length,
  selEnd = selStart,
): void {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  const prevValue = el.value;
  if (prevValue !== nextValue) {
    if (descriptor?.set) {
      descriptor.set.call(el, nextValue);
    } else {
      el.value = nextValue;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const s = Math.max(0, Math.min(selStart, nextValue.length));
  const e = Math.max(s, Math.min(selEnd, nextValue.length));
  try {
    el.focus();
    el.setSelectionRange?.(s, e);
    el.dispatchEvent(new Event("select", { bubbles: true }));
  } catch {
    /* ignore inputs like type="date" or "search" that disallow selection */
  }
}

function setSelectionSafely(
  el: HTMLInputElement | HTMLTextAreaElement,
  start: number,
  end = start,
): void {
  const len = el.value.length;
  const s = Math.max(0, Math.min(start, len));
  const e = Math.max(s, Math.min(end, len));
  try {
    if (document.activeElement !== el) el.focus();
    el.setSelectionRange?.(s, e);
    el.dispatchEvent(new Event("select", { bubbles: true }));
  } catch {
    /* ignore unsupported input types */
  }
}

export function triggerSaveForTarget(el: HTMLInputElement | HTMLTextAreaElement | null): boolean {
  if (!el) return false;
  const registered = composeHandlers.get(el);
  if (registered?.onSave) {
    void registered.onSave();
    return true;
  }
  const form = el.closest("form");
  if (form) {
    const submitBtn = form.querySelector<HTMLButtonElement>(
      'button[type="submit"]:not(:disabled), button.btn-primary:not(:disabled)',
    );
    if (submitBtn) {
      submitBtn.click();
      return true;
    }
    try {
      form.requestSubmit();
      return true;
    } catch {
      /* fallback below */
    }
  }
  const container = el.closest(
    ".thought-editor-sheet, .thought-input-row, .sk-bottom-panel, .modal, .assistant-sheet, .composer, .panel, .card, section, main",
  );
  if (container) {
    const btn = container.querySelector<HTMLButtonElement>(
      'button.notes-save:not(:disabled), button[type="submit"]:not(:disabled), button.btn-primary:not(:disabled)',
    );
    if (btn) {
      btn.click();
      return true;
    }
  }
  return false;
}

export function applyComposeAction(action: ComposeActionId): boolean {
  const target = getComposeTarget();
  const el = target?.el ?? (typeof document !== "undefined" ? (document.activeElement as HTMLInputElement | HTMLTextAreaElement | null) : null);

  if (action === "close") {
    closeTypingAssistant(true);
    return true;
  }

  if (!el || !el.isConnected || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
    return false;
  }

  recordComposeSnapshot(el, el.value, el.selectionEnd ?? el.value.length);

  if (action === "save") {
    return triggerSaveForTarget(el);
  }

  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;

  if (action === "char_back") {
    const next = Math.max(0, start - 1);
    setSelectionSafely(el, next, next);
    return true;
  }
  if (action === "char_forward") {
    const next = Math.min(el.value.length, end + 1);
    setSelectionSafely(el, next, next);
    return true;
  }
  if (action === "word_back") {
    const next = prevWordOffset(el.value, start);
    setSelectionSafely(el, next, next);
    return true;
  }
  if (action === "word_forward") {
    const next = nextWordOffset(el.value, end);
    setSelectionSafely(el, next, next);
    return true;
  }
  if (action === "to_start") {
    setSelectionSafely(el, 0, 0);
    return true;
  }
  if (action === "to_end") {
    const len = el.value.length;
    setSelectionSafely(el, len, len);
    return true;
  }
  if (action === "select_word") {
    const bounds = wordBoundsAt(el.value, start);
    setSelectionSafely(el, bounds.start, bounds.end);
    return true;
  }
  if (action === "undo") {
    const stack = undoStacks.get(el);
    if (!stack || stack.idx <= 0) {
      showToast("Nothing to undo", "info");
      return false;
    }
    stack.idx -= 1;
    const entry = stack.entries[stack.idx];
    setElementValueAndCaret(el, entry.text, entry.caret, entry.caret);
    return true;
  }
  if (action === "redo") {
    const stack = undoStacks.get(el);
    if (!stack || stack.idx >= stack.entries.length - 1) {
      showToast("Nothing to redo", "info");
      return false;
    }
    stack.idx += 1;
    const entry = stack.entries[stack.idx];
    setElementValueAndCaret(el, entry.text, entry.caret, entry.caret);
    return true;
  }
  if (action === "spell_fix") {
    const applyFix = (fixFn: SpellFixFn): boolean => {
      const fix = fixFn(el.value, start, end);
      if (fix.corrected.length > 0 && fix.nextText !== el.value) {
        recordComposeSnapshot(el, el.value, end);
        setElementValueAndCaret(el, fix.nextText, fix.nextStart, fix.nextEnd);
        recordComposeSnapshot(el, fix.nextText, fix.nextEnd);
        const first = fix.corrected[0];
        const msg =
          fix.corrected.length === 1
            ? `Fixed "${first.from}" → "${first.to}"`
            : `Fixed ${fix.corrected.length} words offline`;
        showToast(msg, "success");
        return true;
      }
      showToast("No offline spelling fixes needed", "info");
      return false;
    };
    if (cachedSpellFix) {
      return applyFix(cachedSpellFix);
    }
    void loadSpellCorrector().then((fixFn) => {
      if (!el.isConnected) return;
      applyFix(fixFn);
    });
    return true;
  }
  if (action === "add_link") {
    const registered = composeHandlers.get(el);
    if (registered?.onAddLink) {
      registered.onAddLink();
      return true;
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(GLOBAL_LINK_PICKER_EVENT, {
          detail: {
            el,
            start,
            end,
            selectedText: el.value.slice(start, end),
          },
        }),
      );
    }
    return true;
  }
  return false;
}

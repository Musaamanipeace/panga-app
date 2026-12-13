// Cross-site text field bridge for the Wheel Typer browser extension.
// Supports native <input>, <textarea>, and contenteditable editors without breaking React/Vue controlled inputs.

export const EXTENSION_HOST_ATTR = "data-panga-wheel-ext";

const TEXT_INPUT_TYPES = new Set(["", "text", "search", "email", "url", "tel"]);

export interface TargetSnapshot {
  text: string;
  cursor: number;
  isMultiline: boolean;
}

export function isExtensionOwnNode(node: EventTarget | null): boolean {
  if (!(node instanceof Node)) return false;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el) return false;
  if (el.closest(`[${EXTENSION_HOST_ATTR}]`)) return true;
  const root = el.getRootNode();
  if (root instanceof ShadowRoot && root.host.hasAttribute(EXTENSION_HOST_ATTR)) return true;
  return false;
}

export function isContentEditableTarget(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const attr = el.getAttribute("contenteditable");
  return attr !== null && attr.toLowerCase() !== "false";
}

export function isEditableTarget(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (isExtensionOwnNode(el)) return false;

  if (el instanceof HTMLTextAreaElement) {
    return !el.disabled && !el.readOnly;
  }
  if (el instanceof HTMLInputElement) {
    if (el.disabled || el.readOnly) return false;
    const type = (el.getAttribute("type") ?? el.type ?? "text").toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }
  if (isContentEditableTarget(el)) {
    return el.getAttribute("aria-readonly") !== "true";
  }
  return false;
}

export function resolveEditableTarget(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  if (isExtensionOwnNode(node)) return null;
  if (isEditableTarget(node)) return node;
  const editableAncestor = node.closest(
    'textarea, input, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
  );
  if (editableAncestor && isEditableTarget(editableAncestor)) {
    return editableAncestor;
  }
  return null;
}

export function describeTarget(el: HTMLElement): string {
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) return aria.slice(0, 32);
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const ph = el.placeholder?.trim();
    if (ph) return ph.slice(0, 32);
    const name = el.name?.trim();
    if (name) return name.slice(0, 32);
  }
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const labelText = document.getElementById(labelledBy)?.textContent?.trim();
    if (labelText) return labelText.slice(0, 32);
  }
  if (el.id) {
    const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent?.trim();
    if (label) return label.slice(0, 32);
  }
  if (el instanceof HTMLTextAreaElement || isContentEditableTarget(el)) return "Text area";
  return "Text field";
}

function getContentEditableCursorOffset(root: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return (root.textContent ?? "").length;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return (root.textContent ?? "").length;
  try {
    const pre = range.cloneRange();
    pre.selectNodeContents(root);
    pre.setEnd(range.startContainer, range.startOffset);
    return pre.toString().length;
  } catch {
    return (root.textContent ?? "").length;
  }
}

function setContentEditableCaretOffset(root: HTMLElement, targetOffset: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  let remaining = Math.max(0, targetOffset);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  let lastText: Text | null = null;

  while (node) {
    lastText = node;
    const len = node.data.length;
    if (remaining <= len) {
      const range = document.createRange();
      range.setStart(node, remaining);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    remaining -= len;
    node = walker.nextNode() as Text | null;
  }

  const range = document.createRange();
  if (lastText) {
    range.setStart(lastText, lastText.data.length);
  } else {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

export function readTargetSnapshot(el: HTMLElement): TargetSnapshot {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const text = el.value;
    let cursor = text.length;
    try {
      if (typeof el.selectionStart === "number") cursor = el.selectionStart;
    } catch {
      cursor = text.length;
    }
    return {
      text,
      cursor: Math.max(0, Math.min(cursor, text.length)),
      isMultiline: el instanceof HTMLTextAreaElement,
    };
  }
  const text = el.textContent ?? "";
  const cursor = Math.max(0, Math.min(getContentEditableCursorOffset(el), text.length));
  return { text, cursor, isMultiline: true };
}

function setNativeControlValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
}

export function applyTargetText(
  el: HTMLElement,
  nextText: string,
  nextCursor: number,
): boolean {
  if (!el.isConnected) return false;
  const clamped = Math.max(0, Math.min(nextCursor, nextText.length));

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const textChanged = el.value !== nextText;
    if (textChanged) {
      setNativeControlValue(el, nextText);
    }
    try {
      el.setSelectionRange(clamped, clamped);
    } catch {
      // Some input types (e.g. email) throw on setSelectionRange in certain browsers.
    }
    if (el instanceof HTMLTextAreaElement && clamped === nextText.length) {
      el.scrollTop = el.scrollHeight;
    }
    if (textChanged) {
      try {
        el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
      } catch {
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      el.dispatchEvent(new Event("select", { bubbles: true }));
    }
    return true;
  }

  if (isContentEditableTarget(el)) {
    const textChanged = (el.textContent ?? "") !== nextText;
    if (textChanged) {
      el.textContent = nextText;
    }
    setContentEditableCaretOffset(el, clamped);
    if (textChanged) {
      try {
        el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
      } catch {
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    return true;
  }

  return false;
}

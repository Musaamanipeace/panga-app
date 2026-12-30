/** Real (measured) caret position inside a textarea, and minimal scrolling to keep it visible. */

const MIRRORED_PROPS = [
  "font-family", "font-size", "font-style", "font-variant", "font-weight", "font-stretch",
  "line-height", "letter-spacing", "word-spacing", "text-transform", "text-indent", "text-align",
  "direction", "tab-size", "white-space", "word-break", "overflow-wrap",
  "padding-top", "padding-right", "padding-bottom", "padding-left",
];

export interface CaretLine {
  /** Offset of the caret's line from the top of the textarea's scrollable content, in px. */
  top: number;
  height: number;
}

/** Returns null when the textarea has no layout (hidden, detached or a test DOM). */
export function measureCaretLine(el: HTMLTextAreaElement, pos: number): CaretLine | null {
  if (!el.isConnected || el.clientWidth <= 0) return null;
  const style = window.getComputedStyle(el);
  const mirror = document.createElement("div");
  mirror.setAttribute("aria-hidden", "true");
  for (const prop of MIRRORED_PROPS) {
    mirror.style.setProperty(prop, style.getPropertyValue(prop));
  }
  Object.assign(mirror.style, {
    position: "absolute",
    top: "0",
    left: "-9999px",
    visibility: "hidden",
    boxSizing: "border-box",
    // clientWidth excludes borders and any scrollbar, so lines wrap where they do in the textarea.
    width: `${el.clientWidth}px`,
  });
  if (!mirror.style.whiteSpace) mirror.style.whiteSpace = "pre-wrap";

  const at = Math.max(0, Math.min(pos, el.value.length));
  const lineEnd = el.value.indexOf("\n", at);
  const marker = document.createElement("span");
  // The rest of the line goes in the marker so a word straddling the caret wraps correctly.
  marker.textContent = el.value.slice(at, lineEnd === -1 ? undefined : lineEnd) || "\u200b";
  mirror.append(el.value.slice(0, at), marker);
  document.body.appendChild(mirror);

  const padTop = Number.parseFloat(style.paddingTop) || 0;
  const rawLineHeight = Number.parseFloat(style.lineHeight);
  const height =
    rawLineHeight > 0 ? rawLineHeight : (Number.parseFloat(style.fontSize) || 15) * 1.2;
  // Snap to whole lines: an inline box sits a few px inside its line box.
  const line = Math.max(0, Math.round((marker.offsetTop - padTop) / height));
  mirror.remove();

  return { top: padTop + line * height, height };
}

/**
 * Scrolls the textarea only if the caret's line is cut off, and only as far as needed.
 * A visible caret never moves the text.
 */
export function revealCaret(el: HTMLTextAreaElement, pos: number): CaretLine | null {
  const caret = measureCaretLine(el, pos);
  if (!caret || el.clientHeight <= 0) return caret;
  const bottom = caret.top + caret.height;
  if (caret.top < el.scrollTop) {
    el.scrollTop = caret.top;
  } else if (bottom > el.scrollTop + el.clientHeight) {
    el.scrollTop = bottom - el.clientHeight;
  }
  return caret;
}

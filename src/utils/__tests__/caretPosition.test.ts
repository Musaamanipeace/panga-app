// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { measureCaretLine, revealCaret } from "../caretPosition";

function mountTextarea(opts: {
  value?: string;
  clientWidth?: number;
  clientHeight?: number;
  scrollTop?: number;
  fontSize?: string;
  lineHeight?: string;
  paddingTop?: string;
} = {}): HTMLTextAreaElement {
  const ta = document.createElement("textarea");
  ta.value = opts.value ?? "Hello world\nSecond line\nThird line";
  ta.style.fontSize = opts.fontSize ?? "16px";
  ta.style.lineHeight = opts.lineHeight ?? "24px";
  ta.style.paddingTop = opts.paddingTop ?? "14px";
  Object.defineProperty(ta, "clientWidth", { configurable: true, value: opts.clientWidth ?? 300 });
  Object.defineProperty(ta, "clientHeight", { configurable: true, value: opts.clientHeight ?? 100 });
  ta.scrollTop = opts.scrollTop ?? 0;
  document.body.appendChild(ta);
  return ta;
}

describe("caretPosition", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("returns null for detached or zero-width textareas", () => {
    const detached = document.createElement("textarea");
    detached.value = "hello";
    expect(measureCaretLine(detached, 2)).toBeNull();

    const hidden = mountTextarea({ clientWidth: 0 });
    expect(measureCaretLine(hidden, 2)).toBeNull();
  });

  it("measures caret line using a mirror element, snaps to whole lines, and cleans up the mirror", () => {
    const ta = mountTextarea({
      value: "First wordWrapHere end\nNext",
      paddingTop: "14px",
      lineHeight: "24px",
      clientWidth: 280,
    });
    let capturedBefore = "";
    let capturedMarker = "";
    let capturedWidth = "";
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      if (this.tagName === "SPAN") {
        capturedMarker = this.textContent ?? "";
        capturedBefore = this.parentElement?.firstChild?.textContent ?? "";
        capturedWidth = this.parentElement?.style.width ?? "";
        // Simulate marker sitting 3px inside visual line 2 (14 + 2*24 + 3 = 65).
        return 65;
      }
      return 0;
    });

    const caret = measureCaretLine(ta, 10);
    expect(caret).toEqual({ top: 62, height: 24 });
    expect(capturedBefore).toBe("First word");
    expect(capturedMarker).toBe("WrapHere end");
    expect(capturedWidth).toBe("280px");
    // Mirror must be removed from DOM.
    expect(document.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it("scrolls minimally only when caret is clipped, and never moves a visible caret", () => {
    const ta = mountTextarea({ clientHeight: 100, scrollTop: 50, paddingTop: "14px", lineHeight: "24px" });
    let mockOffsetTop = 14 + 3 * 24; // top = 86, bottom = 110 -> fully inside [50, 150]
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "SPAN" ? mockOffsetTop : 0;
    });

    // Visible caret: scrollTop unchanged.
    revealCaret(ta, 5);
    expect(ta.scrollTop).toBe(50);

    // Clipped above: scrolls up just to caret.top.
    mockOffsetTop = 14 + 1 * 24; // top = 38 < 50
    revealCaret(ta, 5);
    expect(ta.scrollTop).toBe(38);

    // Clipped below: scrolls down just to bottom - clientHeight.
    mockOffsetTop = 14 + 6 * 24; // top = 158, bottom = 182 > 38 + 100
    revealCaret(ta, 5);
    expect(ta.scrollTop).toBe(82);
  });
});

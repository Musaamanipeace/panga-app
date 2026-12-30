# Fix: text box scroll jumps on Backspace

## Cause
The problem was not the tabs or the text boxes themselves. Two pieces of code **guessed** which line the cursor was on by counting characters, then forced the box to scroll to that guess:

- `src/keyboard/PangaKeyboard.tsx`: runs for every multi-line box while the Panga keyboard is on.
- `src/components/ThoughtEditorSheet.tsx`: the Thought editor, with either keyboard.

Real text wraps at word boundaries and letters have different widths, so the guess drifts further the longer the text is. In a Chrome test copy of the keyboard's calculation, one Backspace moved a long text box by **331px and 485px**.

## Fix
- New `src/utils/caretPosition.ts` measures where the cursor really is.
- The box now scrolls only when the cursor's line is cut off, and only far enough to show it.
- Both editors use it. The old estimates are removed.
- `docs/agent/ERROR_REGISTRY.md` has a new `ERR-UI-002` entry.

One behaviour change: the Thought editor no longer keeps about 1.5 lines of spare space around the cursor. It waits until the line reaches the edge.

## Testing
- Passed: 312 Backspaces in Chrome (4 font and box sizes, both browser-style and keyboard-style deletion), with no movement over 1px. A cursor scrolled out of view was brought back correctly.
- Passed: type check of the new file, syntax check of the two edited files.
- **Not run:** `check:stack`, lint, build and `npm test`, because the project's packages could not be installed here.
- **Not tested:** the full app or a real phone.

## Before deploying
1. Apply on a branch: `git apply scroll-fix.patch`
2. Run `npm run check:stack && npm run lint && NODE_ENV=production npm run build && npm test`
3. On the Vercel preview, open a long note and a long thought, tap in the middle and hold Backspace. Try the Panga keyboard and your phone's keyboard.

## If it still jumps
Note which box, which keyboard and which phone browser. A jump in Notes with the **phone's own** keyboard would have a different cause, since neither changed calculation runs there.

## Full changes
````diff
diff --git a/docs/agent/ERROR_REGISTRY.md b/docs/agent/ERROR_REGISTRY.md
index 6333c49..8aecd85 100644
--- a/docs/agent/ERROR_REGISTRY.md
+++ b/docs/agent/ERROR_REGISTRY.md
@@ -68,6 +68,7 @@ Before implementing or modifying any feature that touches the same **files**, **
 | `ERR-RENDER-001` | `ERR-RENDER` | `src/pages/Downloads.tsx` | Resolved |
 | `ERR-RENDER-002` | `ERR-RENDER` | `src/ai/agent.ts`, `src/components/assistant/ChatSheet.tsx` | Confirmed in code |
 | `ERR-UI-001` | `ERR-UI` | `src/keyboard/keyboardInputMode.ts` | Resolved |
+| `ERR-UI-002` | `ERR-UI` | `src/utils/caretPosition.ts` | Likely — needs device confirmation |
 | `ERR-SYNC-001` | `ERR-SYNC` | `src/voice/engines/localWhisper.ts` | Resolved |
 | `ERR-SYNC-002` | `ERR-SYNC` | `src/data/referenceRoutes.ts` | Resolved |
 | `ERR-SYNC-003` | `ERR-SYNC` | `src/App.tsx` | Resolved |
@@ -257,6 +258,17 @@ Before implementing or modifying any feature that touches the same **files**, **
 - **Prevention rule**: Never run `scrollIntoView` from `visualViewport.scroll` unless the keyboard inset changed, and never mix `height: 100dvh` with `--active-kb-height` bottom offsets on the same overlay.
 - **Verification**: `keyboard.test.tsx`, `thoughtEditor.test.tsx`, Playwright `390×844` checks.
 
+### ERR-UI-002 — Text box scroll jumps on Backspace
+- **Date**: 2026-12-30
+- **Classification**: `ERR-UI`
+- **Status**: Likely — needs device confirmation
+- **Area / Files**: `src/keyboard/PangaKeyboard.tsx`, `src/components/ThoughtEditorSheet.tsx`, `src/utils/caretPosition.ts`
+- **Symptom**: Editing in the middle of a long text moved the text box's scroll position.
+- **Root cause**: Both editors estimated the caret line from a character count (`fontSize * 0.56` per character) and wrote `scrollTop` from that estimate. Word wrap and proportional fonts make the estimate drift further the longer the text is.
+- **Fix**: `revealCaret()` measures the real caret line with a mirror element and scrolls only when that line is cut off.
+- **Prevention rule**: Never derive a caret position from character counts. Use `src/utils/caretPosition.ts`.
+- **Verification**: Chrome harness, 312 backspaces with 0 box movements over 1px. CI suite and phone check not yet run.
+
 ---
 
 ## State, Cache Invalidation & Races (`ERR-SYNC`)
diff --git a/src/components/ThoughtEditorSheet.tsx b/src/components/ThoughtEditorSheet.tsx
index df26d7e..8cf8ed5 100644
--- a/src/components/ThoughtEditorSheet.tsx
+++ b/src/components/ThoughtEditorSheet.tsx
@@ -15,6 +15,7 @@ import { isScreenLinkExtractActive } from "../data/routeLinkExtractor";
 import ResourceLinkPickerModal from "./ResourceLinkPickerModal";
 import { ProofreadTrigger } from "./ProofreadTrigger";
 import { NoteRichEditor, type NoteEditorMode } from "./home/NoteRichEditor";
+import { revealCaret } from "../utils/caretPosition";
 import { useModalScrollLock } from "../utils/modalScrollLock";
 import { KEYBOARD_STATE_EVENT } from "../keyboard/keyboardInputMode";
 
@@ -91,52 +92,6 @@ export function clearThoughtDraft(thoughtId: string): void {
   }
 }
 
-function estimateLineTop(
-  value: string,
-  caretPos: number,
-  fontSize: number,
-  clientWidth: number,
-): number {
-  const before = value.slice(0, caretPos);
-  const lineHeightPx = fontSize * 1.6;
-  const paddingTop = 14;
-  const segments = before.split("\n");
-  const charsPerLine =
-    clientWidth > 48 ? Math.max(12, Math.floor((clientWidth - 32) / (fontSize * 0.56))) : Infinity;
-
-  let visualLine = 0;
-  for (let i = 0; i < segments.length; i++) {
-    const segLen = segments[i].length;
-    if (i > 0) visualLine += 1;
-    if (Number.isFinite(charsPerLine) && segLen > 0) {
-      visualLine += Math.floor(segLen / charsPerLine);
-    }
-  }
-  return paddingTop + visualLine * lineHeightPx;
-}
-
-function scrollCaretIntoView(
-  textarea: HTMLTextAreaElement,
-  caretPos: number,
-  fontSize: number,
-): number {
-  const lineHeightPx = fontSize * 1.6;
-  const lineTopPx = estimateLineTop(textarea.value, caretPos, fontSize, textarea.clientWidth);
-
-  const margin = Math.max(36, Math.round(lineHeightPx * 1.5));
-  if (textarea.clientHeight > 0 && textarea.scrollHeight > textarea.clientHeight + 2) {
-    const lineBottom = lineTopPx + lineHeightPx;
-    const maxScroll = Math.max(0, textarea.scrollHeight - textarea.clientHeight);
-    if (lineTopPx < textarea.scrollTop + margin) {
-      textarea.scrollTop = Math.max(0, Math.min(maxScroll, lineTopPx - margin));
-    } else if (lineBottom > textarea.scrollTop + textarea.clientHeight - margin) {
-      textarea.scrollTop = Math.max(0, Math.min(maxScroll, lineBottom - textarea.clientHeight + margin));
-    }
-  }
-
-  return lineTopPx;
-}
-
 export default function ThoughtEditorSheet({
   open,
   mode = "edit",
@@ -226,7 +181,7 @@ export default function ThoughtEditorSheet({
     setCaret(targetPos);
     registerComposeHandlers(el, { preferredCaret: targetPos });
     recordComposeSnapshot(el, expectedText, targetPos);
-    const lineTop = scrollCaretIntoView(el, targetPos, fontSize);
+    const lineTop = revealCaret(el, targetPos)?.top ?? null;
     setActiveLineTop((prev) => (prev === lineTop ? prev : lineTop));
     setScrollOffset((prev) => (prev === el.scrollTop ? prev : el.scrollTop));
   }, [hasTarget, draft, fontSize]);
@@ -294,7 +249,7 @@ export default function ThoughtEditorSheet({
       scrollRafRef.current = requestAnimationFrame(() => {
         scrollRafRef.current = null;
         if (!el.isConnected) return;
-        const lineTop = scrollCaretIntoView(el, pos, fontSize);
+        const lineTop = revealCaret(el, pos)?.top ?? null;
         const scrollTop = el.scrollTop;
         setActiveLineTop((prev) => (prev === lineTop ? prev : lineTop));
         setScrollOffset((prev) => (prev === scrollTop ? prev : scrollTop));
@@ -313,7 +268,7 @@ export default function ThoughtEditorSheet({
       el.focus();
       el.setSelectionRange(s, e);
       setCaret(e);
-      const lineTop = scrollCaretIntoView(el, e, fontSize);
+      const lineTop = revealCaret(el, e)?.top ?? null;
       setActiveLineTop((prev) => (prev === lineTop ? prev : lineTop));
       setScrollOffset((prev) => (prev === el.scrollTop ? prev : el.scrollTop));
     },
diff --git a/src/keyboard/PangaKeyboard.tsx b/src/keyboard/PangaKeyboard.tsx
index a414edf..f92a095 100644
--- a/src/keyboard/PangaKeyboard.tsx
+++ b/src/keyboard/PangaKeyboard.tsx
@@ -2,6 +2,7 @@ import { useCallback, useEffect, useMemo, useRef, useState } from "react";
 import { loadPack, predict, type Language, type Learned, type Pack } from "../wheel/predict";
 import { learnWord, loadLearned } from "../wheel/storage";
 import { prevWordOffset } from "../components/thoughtTokens";
+import { revealCaret } from "../utils/caretPosition";
 import { showToast } from "../components/ui";
 import {
   applyComposeAction,
@@ -366,34 +367,11 @@ export default function PangaKeyboard() {
 
         // Inside a textarea, keep the exact caret line visible inside the textarea AND the viewport.
         if (el instanceof HTMLTextAreaElement) {
-          const style = window.getComputedStyle(el);
-          const fontSize = Number.parseFloat(style.fontSize) || 15;
-          const rawLh = Number.parseFloat(style.lineHeight);
-          const lineHeight = Number.isFinite(rawLh) && rawLh > 0 ? rawLh : fontSize * 1.5;
-          const padTop = Number.parseFloat(style.paddingTop) || 0;
-          const padX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
-          const innerWidth = Math.max(80, el.clientWidth - padX);
-          const charsPerLine = Math.max(10, Math.floor(innerWidth / (fontSize * 0.56)));
-          const caretEnd = getCaretRange(el).end;
-          const lines = el.value.slice(0, caretEnd).split("\n");
-          let visualLine = 0;
-          for (let i = 0; i < lines.length; i += 1) {
-            if (i > 0) visualLine += 1;
-            const len = lines[i].length;
-            if (len > 0) visualLine += Math.floor(len / charsPerLine);
+          const caret = revealCaret(el, getCaretRange(el).end);
+          if (caret) {
+            targetTop = elRect.top + el.clientTop + caret.top - el.scrollTop;
+            targetBottom = targetTop + caret.height;
           }
-          const lineTopInEl = padTop + visualLine * lineHeight;
-          const lineBottomInEl = lineTopInEl + lineHeight;
-          const innerMargin = Math.min(lineHeight * 0.75, Math.max(0, (el.clientHeight - lineHeight) / 2));
-          if (el.clientHeight > 0) {
-            if (lineTopInEl < el.scrollTop + innerMargin) {
-              el.scrollTop = Math.max(0, lineTopInEl - innerMargin);
-            } else if (lineBottomInEl > el.scrollTop + el.clientHeight - innerMargin) {
-              el.scrollTop = Math.max(0, lineBottomInEl - el.clientHeight + innerMargin);
-            }
-          }
-          targetTop = elRect.top + (lineTopInEl - el.scrollTop);
-          targetBottom = elRect.top + (lineBottomInEl - el.scrollTop);
         }
 
         let delta = 0;
diff --git a/src/utils/caretPosition.ts b/src/utils/caretPosition.ts
new file mode 100644
index 0000000..eb477b9
--- /dev/null
+++ b/src/utils/caretPosition.ts
@@ -0,0 +1,69 @@
+/** Real (measured) caret position inside a textarea, and minimal scrolling to keep it visible. */
+
+const MIRRORED_PROPS = [
+  "font-family", "font-size", "font-style", "font-variant", "font-weight", "font-stretch",
+  "line-height", "letter-spacing", "word-spacing", "text-transform", "text-indent", "text-align",
+  "direction", "tab-size", "white-space", "word-break", "overflow-wrap",
+  "padding-top", "padding-right", "padding-bottom", "padding-left",
+];
+
+export interface CaretLine {
+  /** Offset of the caret's line from the top of the textarea's scrollable content, in px. */
+  top: number;
+  height: number;
+}
+
+/** Returns null when the textarea has no layout (hidden, detached or a test DOM). */
+export function measureCaretLine(el: HTMLTextAreaElement, pos: number): CaretLine | null {
+  if (!el.isConnected || el.clientWidth <= 0) return null;
+  const style = window.getComputedStyle(el);
+  const mirror = document.createElement("div");
+  mirror.setAttribute("aria-hidden", "true");
+  for (const prop of MIRRORED_PROPS) {
+    mirror.style.setProperty(prop, style.getPropertyValue(prop));
+  }
+  Object.assign(mirror.style, {
+    position: "absolute",
+    top: "0",
+    left: "-9999px",
+    visibility: "hidden",
+    boxSizing: "border-box",
+    // clientWidth excludes borders and any scrollbar, so lines wrap where they do in the textarea.
+    width: `${el.clientWidth}px`,
+  });
+  if (!mirror.style.whiteSpace) mirror.style.whiteSpace = "pre-wrap";
+
+  const at = Math.max(0, Math.min(pos, el.value.length));
+  const lineEnd = el.value.indexOf("\n", at);
+  const marker = document.createElement("span");
+  // The rest of the line goes in the marker so a word straddling the caret wraps correctly.
+  marker.textContent = el.value.slice(at, lineEnd === -1 ? undefined : lineEnd) || "\u200b";
+  mirror.append(el.value.slice(0, at), marker);
+  document.body.appendChild(mirror);
+
+  const padTop = Number.parseFloat(style.paddingTop) || 0;
+  const rawLineHeight = Number.parseFloat(style.lineHeight);
+  const height =
+    rawLineHeight > 0 ? rawLineHeight : (Number.parseFloat(style.fontSize) || 15) * 1.2;
+  // Snap to whole lines: an inline box sits a few px inside its line box.
+  const line = Math.max(0, Math.round((marker.offsetTop - padTop) / height));
+  mirror.remove();
+
+  return { top: padTop + line * height, height };
+}
+
+/**
+ * Scrolls the textarea only if the caret's line is cut off, and only as far as needed.
+ * A visible caret never moves the text.
+ */
+export function revealCaret(el: HTMLTextAreaElement, pos: number): CaretLine | null {
+  const caret = measureCaretLine(el, pos);
+  if (!caret || el.clientHeight <= 0) return caret;
+  const bottom = caret.top + caret.height;
+  if (caret.top < el.scrollTop) {
+    el.scrollTop = caret.top;
+  } else if (bottom > el.scrollTop + el.clientHeight) {
+    el.scrollTop = bottom - el.clientHeight;
+  }
+  return caret;
+}
````

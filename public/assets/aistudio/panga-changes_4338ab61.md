# Panga fixes, 28 December 2026

Apply these to the `panga-app-main` project: offline model "missing file" error, assistant chat box, keyboard and scrolling.

## How to apply

- **New files:** create each at the path shown and paste the whole block.
- **Changed files:** each block is a diff. Remove the lines starting with `-`, add the lines starting with `+`, and keep the unmarked lines, which show where the change goes. Don't copy the `+`, `-` or leading space.
- **Giving this to a coding agent:** say "Apply every change in this file exactly. Change nothing else."
- After applying, run `npm run check:stack && npm run lint && npm test && npm run build`. These have not been run on these changes.

## Files

| File | Type |
|---|---|
| `src/offline/pinnedModelFetch.ts` | New |
| `docs/UI_MAP.md` | New |
| `src/offline/__tests__/pinnedModelFetch.test.ts` | New |
| `src/ai/local/LocalAISettings.tsx` | Changed |
| `src/ai/local/LocalAITestTab.tsx` | Changed |
| `src/ai/local/llm.worker.ts` | Changed |
| `src/ai/local/llmClient.ts` | Changed |
| `src/ai/local/modelBenchmark.ts` | Changed |
| `src/components/assistant/ChatSheet.tsx` | Changed |
| `src/components/assistant/Composer.tsx` | Changed |
| `src/components/assistant/ConversationHistory.tsx` | Changed |
| `src/components/assistant/MessageList.tsx` | Changed |
| `src/keyboard/keyboardInputMode.ts` | Changed |
| `src/pages/Downloads.tsx` | Changed |
| `src/styles/panga-ui.css` | Changed |
| `src/voice/engines/whisper.worker.ts` | Changed |
| `docs/agent/PROGRESS.md` | Changed |
| `src/ai/local/__tests__/appSkills.test.tsx` | Changed |
| `src/ai/local/__tests__/localRuntime.test.tsx` | Changed |
| `src/components/__tests__/AssistantPanel.test.tsx` | Changed |
| `src/components/__tests__/chatSheet.test.tsx` | Changed |

## New files

### `src/offline/pinnedModelFetch.ts`

````ts
// src/offline/pinnedModelFetch.ts
// Shared by the two model workers so downloaded files are found offline.
//
// Transformers.js 4.x drops `revision` on some of its file checks and looks under
// /resolve/main/ (huggingface/transformers.js#1893). Our files are cached under the
// pinned commit, so the commit is written into the URL template itself.

export const MISSING_MODEL_MSG =
  "A model file is missing on this device. Delete this model in Downloads and download it again.";

interface TransformersEnvLike {
  remoteHost: string;
  remotePathTemplate: string;
}

export function pinModelRevision(env: unknown, revision: string | undefined): void {
  const target = env as TransformersEnvLike;
  if (!revision) {
    target.remotePathTemplate = "{model}/resolve/{revision}/";
    return;
  }
  // The downloader keys the cache with huggingface.co URLs even when a mirror is used.
  target.remoteHost = "https://huggingface.co/";
  target.remotePathTemplate = `{model}/resolve/${encodeURIComponent(revision)}/`;
}

/**
 * Never touches the network for model files. Anything not already cached answers
 * 404, so optional files are skipped instead of failing the whole load.
 */
export function createCacheOnlyFetch(nativeFetch: typeof fetch, origin: string) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const sameOrigin = url.startsWith(`${origin}/`) || (url.startsWith("/") && !url.startsWith("//"));
    if (sameOrigin) return nativeFetch(input, init);
    return new Response(null, { status: 404, statusText: "Not cached" });
  };
}
````

### `docs/UI_MAP.md`

````markdown
# Panga UI map and usability audit (28 Dec 2026)

Based on reading the code, not on using the running app.

## Map

| Area | What is there |
|---|---|
| Header | Logo, global search, main menu (account, sync, Drive, Undo/Redo, Orb show/hide, theme, Quick actions, undo/redo toggle, share, privacy, exit) |
| Home | Dashboard of destinations, "What each tab does" guide, offline setup reminder |
| Home tabs (12) | TaskFlow, Notes, Thoughts, Lists, Links, Clipboard, Media, Vocabulary, Wheel Typer, Daily insights, Track record, People |
| Assistant | Bottom sheet: history (Conversations, Activity), chat, plan approval cards, undo |
| Floating Orb | Go-to, quick links, tabs, context actions, typing tools |
| Keyboard | Built-in Panga keyboard, with a switch to the phone keyboard |
| Downloads | Assistant models, voice models, dictionaries, other files |
| Settings | AI assistant, Local AI, Orb, Appearance, Writing & Input, Keyboard, Offline dictionaries, Account/sync/backup, Notifications, Read aloud, Voice, Install & Offline, Tutorial |
| Other pages | Profile, Orb customise, Landing |

## Redundant or confusing

| # | Issue | Why it costs you | Suggested change |
|---|---|---|---|
| 1 | About 20 panels have a bottom Close/Done button as well as the × at the top (the assistant also has swipe-down and tap-outside) | The extra row takes space from content, most of all with the keyboard open | Keep ×; drop the footer button where it only closes |
| 2 | Settings > Offline dictionaries is one button to Downloads | An extra screen for one tap | Link straight to Downloads |
| 3 | Settings > Local AI is mostly a switch, a summary and a button to Downloads | Setup is split across two screens | Put the on/off switch in Downloads beside the models |
| 4 | Downloads, Install & Offline, and Local AI each report offline model status | Three places to check | Downloads owns status; the others link to it |
| 5 | Voice, Read aloud, Keyboard, Writing & Input are four settings groups about typing and speech | Hard to guess which holds a setting | Merge into "Typing & voice" |
| 6 | Undo/Redo is in the header menu and can also be shown as separate controls; the assistant has its own Activity undo | Unclear which undo covers what | Label the assistant list "Assistant changes" |
| 7 | Navigation through Home cards, the tab guide, Orb Go-to, Orb tabs and search | Many ways to the same place | Keep Home and Orb; fold the tab guide into Home card descriptions |
| 8 | Assistant: New, History and the new + button | New and + overlap | Drop "New" once you are used to + |
| 9 | Custom model support exists in code, but the local chat only runs the three listed models and Downloads has no way to add one | Unused path; a settings line promised it (wording now removed) | Remove the code, or build it properly |

Nothing in this table has been removed. Tell me which numbers to apply.
````

### `src/offline/__tests__/pinnedModelFetch.test.ts`

````ts
import { describe, expect, it, vi } from "vitest";
import { createCacheOnlyFetch, pinModelRevision } from "../pinnedModelFetch";

describe("offline model lookup", () => {
  it("writes the pinned commit into the URL template so main is never used", () => {
    const env = { remoteHost: "https://mirror.example/", remotePathTemplate: "" };
    pinModelRevision(env, "abc123");
    expect(env.remoteHost).toBe("https://huggingface.co/");
    expect(env.remotePathTemplate).toBe("{model}/resolve/abc123/");
    pinModelRevision(env, undefined);
    expect(env.remotePathTemplate).toBe("{model}/resolve/{revision}/");
  });

  it("answers 404 for uncached remote files and only fetches same-origin ones", async () => {
    const native = vi.fn(async () => new Response("ok"));
    const fetcher = createCacheOnlyFetch(native as unknown as typeof fetch, "https://app.example");
    expect((await fetcher("https://huggingface.co/a/b/resolve/x/config.json")).status).toBe(404);
    expect((await fetcher("https://app.example.evil.com/x")).status).toBe(404);
    expect(native).not.toHaveBeenCalled();
    await fetcher("/ort/a.wasm");
    await fetcher("https://app.example/ort/a.mjs");
    expect(native).toHaveBeenCalledTimes(2);
  });
});
````

## Changed files

### `src/ai/local/LocalAISettings.tsx`

````diff
--- a/src/ai/local/LocalAISettings.tsx
+++ b/src/ai/local/LocalAISettings.tsx
@@ -146,7 +146,7 @@
                 : "No local model downloaded yet."}
             </p>
             <p className="local-ai-muted">
-              Download, switch, add custom repos, check device storage, or delete models in Downloads.
+              Download, switch, check device storage, or delete models in Downloads.
             </p>
             <div className="local-ai-actions">
               <ManageModelsButton />
````

### `src/ai/local/LocalAITestTab.tsx`

````diff
--- a/src/ai/local/LocalAITestTab.tsx
+++ b/src/ai/local/LocalAITestTab.tsx
@@ -262,7 +262,7 @@
 
         {!isSelectedDownloaded && selectedModel ? (
           <p className="local-ai-muted">
-            Download <strong>{selectedModel.label}</strong> in the Models tab before running tests. Local mode never falls back to cloud providers.
+            Download <strong>{selectedModel.label}</strong> in Downloads before running tests. Local mode never falls back to cloud providers.
           </p>
         ) : null}
 
````

### `src/ai/local/llm.worker.ts`

````diff
--- a/src/ai/local/llm.worker.ts
+++ b/src/ai/local/llm.worker.ts
@@ -8,6 +8,7 @@
   pipeline,
   TextStreamer,
 } from "@huggingface/transformers";
+import { createCacheOnlyFetch, pinModelRevision } from "../../offline/pinnedModelFetch";
 
 type ChatMsg = { role: "system" | "user" | "assistant"; content: string };
 
@@ -55,15 +56,7 @@
   : 1;
 onnxEnv.wasm.proxy = false;
 
-const nativeFetch = globalThis.fetch.bind(globalThis);
-const MISSING_MODEL_MSG = "This model file is missing. Open Downloads and tap Repair.";
-env.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
-  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
-  if (url.startsWith(self.location.origin) || url.startsWith("/")) {
-    return nativeFetch(input, init);
-  }
-  throw new Error(MISSING_MODEL_MSG);
-};
+env.fetch = createCacheOnlyFetch(globalThis.fetch.bind(globalThis), self.location.origin);
 
 type GeneratorPipeline = {
   tokenizer?: unknown;
@@ -106,6 +99,7 @@
 
   // Strictly keep at most one model in memory at a time.
   await unloadCurrentModel();
+  pinModelRevision(env, revision);
 
   const gpu =
     typeof navigator !== "undefined"
````

### `src/ai/local/llmClient.ts`

````diff
--- a/src/ai/local/llmClient.ts
+++ b/src/ai/local/llmClient.ts
@@ -3,6 +3,7 @@
 
 import { getManifestPack, getPackIdForLocalModelId } from "../../offline/manifest";
 import { getPackStatus } from "../../offline/store";
+import { MISSING_MODEL_MSG } from "../../offline/pinnedModelFetch";
 import { getActiveLocalModel, type LocalModelSpec } from "./models";
 
 const FIRST_WORD_TIMEOUT_MS = 90_000;
@@ -69,6 +70,10 @@
     );
   }
 
+  if (lower.includes("could not locate file")) {
+    return new LocalModelError("load_failed", MISSING_MODEL_MSG);
+  }
+
   if (
     lower.includes("failed to fetch") ||
     lower.includes("networkerror") ||
````

### `src/ai/local/modelBenchmark.ts`

````diff
--- a/src/ai/local/modelBenchmark.ts
+++ b/src/ai/local/modelBenchmark.ts
@@ -391,7 +391,7 @@
   const cached = packId ? (await getPackStatus(packId)).ready : false;
   if (!cached) {
     throw new Error(
-      `${model.label} is not downloaded on this device. Download it in the Models tab first.`
+      `${model.label} is not downloaded on this device. Download it in Downloads first.`
     );
   }
 
@@ -519,7 +519,7 @@
       parsedSummary: "Not downloaded",
       cleanText: "",
       rawText: "",
-      error: `${model.label} is not downloaded on this device. Download it in the Models tab first.`,
+      error: `${model.label} is not downloaded on this device. Download it in Downloads first.`,
     };
   }
 
````

### `src/components/assistant/ChatSheet.tsx`

````diff
--- a/src/components/assistant/ChatSheet.tsx
+++ b/src/components/assistant/ChatSheet.tsx
@@ -1,4 +1,5 @@
 import { useCallback, useEffect, useRef, useState } from "react";
+import { flushSync } from "react-dom";
 import { useLocation, useNavigate } from "react-router-dom";
 import {
   listConversations,
@@ -63,6 +64,8 @@
 
 export default function ChatSheet({ open, onOpenChange, restoreFocusTo }: Props) {
   const [conversationId, setConversationId] = useState<string | null>(null);
+  // A blank chat opened with "+"; the conversation is saved on the first send.
+  const [draft, setDraft] = useState(false);
   const [historyTab, setHistoryTab] = useState<"conversations" | "activity">("conversations");
   const [text, setText] = useState("");
   const [composing, setComposing] = useState(false);
@@ -84,7 +87,7 @@
   const [activeWsId, setActiveWsId] = useState<string>(() => getActiveWorkspaceId());
 
   const sheetRef = useRef<HTMLDivElement>(null);
-  const composerInputRef = useRef<HTMLInputElement>(null);
+  const composerInputRef = useRef<HTMLTextAreaElement>(null);
   const abortControllerRef = useRef<AbortController | null>(null);
   const dragStartYRef = useRef<number | null>(null);
   const lastFocusedBeforeOpenRef = useRef<HTMLElement | null>(null);
@@ -298,6 +301,19 @@
     conversations.reload();
   }, [onOpenChange, conversations]);
 
+  const showHistory = conversationId === null && !draft;
+
+  function startTyping() {
+    // Render the text box inside the tap so phones allow the keyboard to open.
+    flushSync(() => {
+      setDraft(true);
+      setApprovals([]);
+      setClarifying(null);
+      setError(null);
+    });
+    focusComposerSync(composerInputRef.current, { label: "Assistant" });
+  }
+
   const contextActionRef = useRef<(action: string) => void>(() => {});
   contextActionRef.current = (action: string) => {
     if (!open) return;
@@ -712,9 +728,10 @@
           <div className="btn-row assistant-header-actions">
             <button
               type="button"
-              className={`btn-secondary btn-small clickable${conversationId === null ? " tab-btn-active" : ""}`}
-              aria-pressed={conversationId === null}
+              className={`btn-secondary btn-small clickable${showHistory ? " tab-btn-active" : ""}`}
+              aria-pressed={showHistory}
               onClick={() => {
+                setDraft(false);
                 setConversationId(null);
                 setError(null);
               }}
@@ -745,8 +762,9 @@
         </header>
 
         <div className="drawer-body assistant-body">
-          {conversationId === null ? (
+          {showHistory ? (
             <ConversationHistory
+              onStartTyping={startTyping}
               historyTab={historyTab}
               onChangeTab={(nextTab) => {
                 if (nextTab === "activity") {
````

### `src/components/assistant/Composer.tsx`

````diff
--- a/src/components/assistant/Composer.tsx
+++ b/src/components/assistant/Composer.tsx
@@ -1,4 +1,4 @@
-import { useEffect, useMemo, useState, type RefObject } from "react";
+import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from "react";
 import { filterSlashCommands, type SlashCommandMeta } from "../../ai/local/slashCommands";
 import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
 
@@ -12,7 +12,7 @@
   onSubmit: (e: React.FormEvent) => void;
   onRunCommand?: (command: string) => void;
   onStop: () => void;
-  inputRef: RefObject<HTMLInputElement | null>;
+  inputRef: RefObject<HTMLTextAreaElement | null>;
 }
 
 export default function Composer({
@@ -35,6 +35,27 @@
   const slashMatches = useMemo(() => filterSlashCommands(text), [text]);
   const slashMenuOpen = !composing && !slashDismissed && slashMatches.length > 0;
 
+  // Grow with the text; CSS max-height caps it, after which it scrolls inside.
+  useLayoutEffect(() => {
+    const el = inputRef.current;
+    if (!el) return;
+    el.style.height = "auto";
+    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
+  }, [text, inputRef]);
+
+  // Put the keyboard away after sending on phones; desktops keep the cursor.
+  function dismissKeyboard() {
+    if (window.matchMedia?.("(pointer: fine)").matches) return;
+    inputRef.current?.blur();
+  }
+
+  function handleSubmit(e: React.FormEvent) {
+    e.preventDefault();
+    if (!text.trim() || composing) return;
+    dismissKeyboard();
+    onSubmit(e);
+  }
+
   useEffect(() => {
     setSlashDismissed(false);
     setActiveIndex(0);
@@ -116,7 +137,50 @@
         </div>
       )}
 
-      <form className="assistant-composer" onSubmit={onSubmit}>
+      <form className="assistant-composer" onSubmit={handleSubmit}>
+        <textarea
+          ref={inputRef}
+          rows={1}
+          value={text}
+          onChange={(e) => onChangeText(e.target.value)}
+          onKeyDown={(e) => {
+            if (slashMenuOpen) {
+              if (e.key === "ArrowDown") {
+                e.preventDefault();
+                setActiveIndex((i) => (i + 1) % slashMatches.length);
+                return;
+              }
+              if (e.key === "ArrowUp") {
+                e.preventDefault();
+                setActiveIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
+                return;
+              }
+              if (e.key === "Tab" || (e.key === "Enter" && text.trim() === "/")) {
+                e.preventDefault();
+                pickSlashCommand(slashMatches[activeIndex]);
+                return;
+              }
+            }
+            // Physical keyboards: Enter sends, Shift+Enter is a new line.
+            // Touch keyboards: Enter is a new line and the Send button sends.
+            if (
+              e.key === "Enter" &&
+              !e.shiftKey &&
+              !e.nativeEvent.isComposing &&
+              window.matchMedia?.("(pointer: fine)").matches
+            ) {
+              e.preventDefault();
+              e.currentTarget.form?.requestSubmit();
+            }
+          }}
+          placeholder='Ask Panga or type "/" for commands…'
+          disabled={composing}
+          aria-label="Your message"
+          aria-expanded={slashMenuOpen}
+          aria-autocomplete="list"
+          {...spellInput}
+        />
+        <div className="assistant-composer-actions">
         <button
           type="button"
           className="btn-secondary btn-small clickable assistant-mic-btn"
@@ -132,50 +196,23 @@
             <line x1="8" y1="23" x2="16" y2="23" />
           </svg>
         </button>
-        <div className="inline-form" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
-          <input
-            ref={inputRef}
-            type="text"
-            value={text}
-            onChange={(e) => onChangeText(e.target.value)}
-            onKeyDown={(e) => {
-              if (!slashMenuOpen) return;
-              if (e.key === "ArrowDown") {
-                e.preventDefault();
-                setActiveIndex((i) => (i + 1) % slashMatches.length);
-              } else if (e.key === "ArrowUp") {
-                e.preventDefault();
-                setActiveIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
-              } else if (e.key === "Tab") {
-                e.preventDefault();
-                pickSlashCommand(slashMatches[activeIndex]);
-              } else if (e.key === "Enter" && text.trim() === "/") {
-                e.preventDefault();
-                pickSlashCommand(slashMatches[activeIndex]);
-              }
-            }}
-            placeholder='Ask Panga or type "/" for offline commands…'
-            disabled={composing}
-            aria-label="Your message"
-            aria-expanded={slashMenuOpen}
-            aria-autocomplete="list"
-            style={{ fontSize: 16 }}
-            {...spellInput}
-          />
+          {composing ? (
+            <button type="button" className="btn-secondary clickable assistant-stop-btn" onClick={onStop}>
+              Stop
+            </button>
+          ) : (
+            <button
+              type="submit"
+              className="btn-primary clickable"
+              disabled={!text.trim()}
+              // Keep the text box focused until the tap lands, so the layout cannot shift under the finger.
+              onPointerDown={(e) => e.preventDefault()}
+              onMouseDown={(e) => e.preventDefault()}
+            >
+              Send
+            </button>
+          )}
         </div>
-        {composing ? (
-          <button
-            type="button"
-            className="btn-secondary clickable assistant-stop-btn"
-            onClick={onStop}
-          >
-            Stop
-          </button>
-        ) : (
-          <button type="submit" className="btn-primary clickable" disabled={!text.trim()}>
-            Send
-          </button>
-        )}
       </form>
     </div>
   );
````

### `src/components/assistant/ConversationHistory.tsx`

````diff
--- a/src/components/assistant/ConversationHistory.tsx
+++ b/src/components/assistant/ConversationHistory.tsx
@@ -9,6 +9,7 @@
   activityEntries: UndoEntry[];
   onUndoEntry: (entry: UndoEntry) => void;
   onClearActivity: () => void;
+  onStartTyping: () => void;
 }
 
 export default function ConversationHistory({
@@ -20,6 +21,7 @@
   activityEntries,
   onUndoEntry,
   onClearActivity,
+  onStartTyping,
 }: Props) {
   return (
     <div className="assistant-history-view">
@@ -47,7 +49,7 @@
         {historyTab === "conversations" ? (
           conversations.length === 0 ? (
             <div className="empty-state" style={{ textAlign: "center", padding: 24 }}>
-              No conversations yet. Click New to start one.
+              No conversations yet. Tap + to start one.
             </div>
           ) : (
             <ul className="activity-list" style={{ flex: 1, overflow: "auto" }}>
@@ -111,6 +113,16 @@
             </ul>
           </div>
         )}
+        {historyTab === "conversations" && (
+          <button
+            type="button"
+            className="assistant-start-btn clickable"
+            aria-label="Start typing a new message"
+            onClick={onStartTyping}
+          >
+            +
+          </button>
+        )}
       </div>
     </div>
   );
````

### `src/components/assistant/MessageList.tsx`

````diff
--- a/src/components/assistant/MessageList.tsx
+++ b/src/components/assistant/MessageList.tsx
@@ -1,3 +1,4 @@
+import { useEffect, useRef } from "react";
 import type { Message } from "../../data/conversations";
 import type { ReferenceIndex, ReferenceRouteTarget } from "../../data/referenceRoutes";
 import { formatAssistantText } from "./formatAssistantText";
@@ -105,9 +106,31 @@
   onEditApprovalTitle,
 }: Props) {
   const suggestions = getContextualSuggestions(routeKey);
+  const logRef = useRef<HTMLDivElement>(null);
+  const followRef = useRef(true);
+
+  // Show the newest message after sending or replying.
+  useEffect(() => {
+    followRef.current = true;
+  }, [messages.length]);
+
+  // While a reply streams in, follow it unless the user has scrolled up to read.
+  useEffect(() => {
+    const el = logRef.current;
+    if (el && followRef.current && messages.length > 0) el.scrollTop = el.scrollHeight;
+  }, [messages.length, composing, streamingText, approvals.length]);
 
   return (
-    <div className="assistant-log" role="log" aria-live="polite">
+    <div
+      ref={logRef}
+      className="assistant-log"
+      role="log"
+      aria-live="polite"
+      onScroll={(e) => {
+        const el = e.currentTarget;
+        followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
+      }}
+    >
       {messages.length === 0 ? (
         <div className="assistant-empty-state">
           <p className="empty-state" style={{ margin: 0, textAlign: "center" }}>
````

### `src/keyboard/keyboardInputMode.ts`

````diff
--- a/src/keyboard/keyboardInputMode.ts
+++ b/src/keyboard/keyboardInputMode.ts
@@ -393,7 +393,6 @@
     }, 120);
   };
 
-  let lastNativeInset = -1;
   const updateNativeKeyboardOpen = (fromScroll = false) => {
     if (typeof document === "undefined" || typeof window === "undefined") return;
     const root = document.documentElement;
@@ -401,13 +400,13 @@
     const isEditableFocused = isEditableElement(active);
     const vv = window.visualViewport;
     const nativeInset = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
-    const insetChanged = nativeInset !== lastNativeInset;
-    lastNativeInset = nativeInset;
-    const shrunk = nativeInset >= 120;
+    // Measured without offsetTop so panning the screen does not look like the keyboard closing.
+    const shrunk = Boolean(vv) && window.innerHeight - vv!.height >= 120;
     if (isEditableFocused && shrunk && !currentDockState.open) {
       root.setAttribute(NATIVE_KEYBOARD_OPEN_ATTR, "true");
       root.style.setProperty(ACTIVE_KEYBOARD_HEIGHT_VAR, `${nativeInset}px`);
-      if (!fromScroll || insetChanged) {
+      // A scroll is the user looking around; never pull the screen back.
+      if (!fromScroll) {
         scheduleEnsureVisible(active);
       }
     } else {
@@ -416,7 +415,7 @@
         root.style.setProperty(ACTIVE_KEYBOARD_HEIGHT_VAR, "0px");
       } else if (currentDockState.open) {
         root.style.setProperty(ACTIVE_KEYBOARD_HEIGHT_VAR, `${currentDockState.height}px`);
-        if (!fromScroll || insetChanged) {
+        if (!fromScroll) {
           scheduleEnsureVisible(active as HTMLElement | null);
         }
       }
````

### `src/pages/Downloads.tsx`

````diff
--- a/src/pages/Downloads.tsx
+++ b/src/pages/Downloads.tsx
@@ -358,9 +358,15 @@
   const showDictFallbackGroup =
     !hasAnyDictionaryRow && (dictStore.catalogLoading || Boolean(dictStore.catalogError));
 
-  // Scroll to focused item from Home banner / Settings links.
+  // Scroll to focused item from Home banner / Settings links, once per link.
+  // Rows change on every progress tick, so without this the page keeps jumping back.
+  const scrolledFocusRef = useRef<string | null>(null);
   useEffect(() => {
-    if (activeTab !== "files" || !focusParam) return;
+    if (activeTab !== "files" || !focusParam) {
+      scrolledFocusRef.current = null;
+      return;
+    }
+    if (scrolledFocusRef.current === focusParam) return;
     const targetGroup =
       focusParam === "assistant" || focusParam === "voice" || focusParam === "dictionary"
         ? focusParam
@@ -372,6 +378,7 @@
     const el = match ? itemRefs.current[match.key] : null;
     if (!el || typeof el.scrollIntoView !== "function") return;
     const id = window.setTimeout(() => {
+      scrolledFocusRef.current = focusParam;
       el.scrollIntoView({ behavior: "smooth", block: "center" });
     }, 60);
     return () => window.clearTimeout(id);
````

### `src/styles/panga-ui.css`

````diff
--- a/src/styles/panga-ui.css
+++ b/src/styles/panga-ui.css
@@ -8438,8 +8438,8 @@
 :root[data-text-input-open="true"],
 :root[data-panga-kb-open="true"],
 :root[data-native-kb-open="true"] {
-  /* Extra scroll runway below the last component/line so it can scroll up to the top of the visible screen. */
-  --text-overscroll-pad: max(180px, calc(100dvh - var(--active-kb-height, 0px) - 88px));
+  /* Extra scroll room so the last component can be lifted to about mid-screen, then stops. */
+  --text-overscroll-pad: max(140px, calc((100dvh - var(--active-kb-height, 0px)) * 0.45));
 }
 
 :root[data-text-input-open="true"] body,
@@ -10326,3 +10326,68 @@
   flex-direction: column;
   gap: 2px;
 }
+
+/* ---- Scroll room below the last item on every screen ---- */
+.app-main::after {
+  content: "";
+  display: block;
+  height: 30dvh;
+}
+/* While typing, the body already adds its own room. */
+:root[data-text-input-open="true"] .app-main::after {
+  display: none;
+}
+
+/* ---- Assistant composer: full-width growing text box, actions underneath ---- */
+.assistant-composer {
+  flex-direction: column;
+}
+.assistant-composer textarea {
+  width: 100%;
+  box-sizing: border-box;
+  min-height: 44px;
+  max-height: min(172px, 30dvh); /* about 7 lines, then it scrolls inside */
+  padding: 10px 12px;
+  font-size: 16px;
+  line-height: 22px;
+  resize: none;
+  overflow-y: auto;
+  overscroll-behavior: contain;
+  border: 1px solid var(--color-border);
+  border-radius: var(--radius);
+  background: var(--color-surface);
+  color: var(--color-text);
+}
+.assistant-composer-actions {
+  display: flex;
+  justify-content: space-between;
+  align-items: center;
+  gap: 8px;
+}
+.assistant-composer-actions > button {
+  min-height: 44px;
+}
+.assistant-start-btn {
+  align-self: center;
+  flex-shrink: 0;
+  width: 64px;
+  height: 64px;
+  margin: auto 0;
+  border-radius: 50%;
+  border: 1px solid var(--color-border);
+  background: var(--color-surface);
+  color: var(--color-accent-primary);
+  font-size: 32px;
+  line-height: 1;
+}
+/* Give the messages and text box the space while the keyboard is up. */
+:root[data-panga-kb-open="true"] .assistant-sheet .assistant-drag-handle,
+:root[data-native-kb-open="true"] .assistant-sheet .assistant-drag-handle,
+:root[data-panga-kb-open="true"] .assistant-sheet .panel-foot-row,
+:root[data-native-kb-open="true"] .assistant-sheet .panel-foot-row {
+  display: none;
+}
+:root[data-panga-kb-open="true"] .assistant-slash-menu,
+:root[data-native-kb-open="true"] .assistant-slash-menu {
+  max-height: 24dvh;
+}
````

### `src/voice/engines/whisper.worker.ts`

````diff
--- a/src/voice/engines/whisper.worker.ts
+++ b/src/voice/engines/whisper.worker.ts
@@ -1,5 +1,6 @@
 // Runs the Whisper speech model off the main thread so the UI never freezes.
 import { pipeline, env } from "@huggingface/transformers";
+import { createCacheOnlyFetch, pinModelRevision } from "../../offline/pinnedModelFetch";
 
 type Msg =
   | { type: "load"; repo: string; revision?: string }
@@ -36,16 +37,7 @@
   : 1;
 onnxEnv.wasm.proxy = false;
 
-const nativeFetch = globalThis.fetch.bind(globalThis);
-const MISSING_MODEL_MSG = "This model file is missing. Open Downloads and tap Repair.";
-env.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
-  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
-  // Allow same-origin runtime files (/ort/*). Model files must already live in transformers-cache.
-  if (url.startsWith(self.location.origin) || url.startsWith("/")) {
-    return nativeFetch(input, init);
-  }
-  throw new Error(MISSING_MODEL_MSG);
-};
+env.fetch = createCacheOnlyFetch(globalThis.fetch.bind(globalThis), self.location.origin);
 
 let transcriber: any = null;
 let loadedKey = "";
@@ -53,6 +45,7 @@
 let job: Promise<unknown> = Promise.resolve();
 
 async function build(repo: string, revision: string | undefined, progress_callback: (p: unknown) => void) {
+  pinModelRevision(env, revision);
   const model = await (pipeline as any)("automatic-speech-recognition", repo, {
     device: "wasm",
     dtype: "q8",
````

### `docs/agent/PROGRESS.md`

````diff
--- a/docs/agent/PROGRESS.md
+++ b/docs/agent/PROGRESS.md
@@ -1,5 +1,12 @@
 # PROGRESS.md — what has been done, by phase, newest first
 
+## 2026-12-28: Offline model load, chat composer, keyboard and scroll fixes
+
+- Offline models: workers now write the pinned revision into `remotePathTemplate` (transformers.js#1893) and answer 404 for uncached files (`src/offline/pinnedModelFetch.ts`).
+- Assistant: multi-line growing composer, Send dismisses the touch keyboard, "+" in the history view, log follows new replies.
+- Keyboard: panning no longer re-centres the field. Downloads no longer re-scrolls on progress. UI audit in `docs/UI_MAP.md`.
+- NOT RUN: `npm test`, `lint`, `build` (no dependencies available in the sandbox). Device test still needed.
+
 ## 2026-12-27 — Fix Missing Dictionary Selections on `/downloads`
 - **Root cause**: `src/pages/Downloads.tsx` stopped calling `fetchPackCatalog()` after replacing `DictionaryManagerContent`, so `dictStore.catalog` stayed at `DEFAULT_PACK_CATALOG` (`chunks: []`) and line 276 hid every dictionary pack — even though the live GitHub `dict-packs` catalog returns `HTTP 200` with all 6 downloadable packs.
 - **Fix (`src/pages/Downloads.tsx`)**: Auto-fetches `fetchPackCatalog()` when opening the `Files` tab without downloadable chunks (and retries on `online`), marks `oewn-en` as `recommended: true`, expands `More choices` automatically when arriving via `?focus=dictionary`, cleans up focus scrolling (prefers recommended item and guards `scrollIntoView`), and renders a clean loading / `"Couldn't load dictionaries"` + **Try again** fallback row when the catalog isn't loaded yet. Kept **Get dictionary** pointing to `/downloads?tab=files&focus=dictionary` (single Downloads hub; Vocabulary stays for lookup/use).
````

### `src/ai/local/__tests__/appSkills.test.tsx`

````diff
--- a/src/ai/local/__tests__/appSkills.test.tsx
+++ b/src/ai/local/__tests__/appSkills.test.tsx
@@ -28,8 +28,8 @@
   });
 }
 
-function setInputValue(input: HTMLInputElement, value: string) {
-  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
+function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
+  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!;
   setter.call(input, value);
   input.dispatchEvent(new Event("input", { bubbles: true }));
   input.dispatchEvent(new Event("change", { bubbles: true }));
@@ -111,7 +111,7 @@
     });
     await settle();
 
-    const chatInput = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
+    const chatInput = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
     const chatForm = host.querySelector("form.assistant-composer")!;
     await act(async () => {
       setInputValue(chatInput, "make tasks from this note");
````

### `src/ai/local/__tests__/localRuntime.test.tsx`

````diff
--- a/src/ai/local/__tests__/localRuntime.test.tsx
+++ b/src/ai/local/__tests__/localRuntime.test.tsx
@@ -393,10 +393,10 @@
     });
     await settle();
 
-    const input = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
+    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
     const form = host.querySelector("form.assistant-composer")!;
     await act(async () => {
-      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
+      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
       setter.call(input, "add a task to call mum");
       input.dispatchEvent(new Event("input", { bubbles: true }));
       form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
````

### `src/components/__tests__/AssistantPanel.test.tsx`

````diff
--- a/src/components/__tests__/AssistantPanel.test.tsx
+++ b/src/components/__tests__/AssistantPanel.test.tsx
@@ -46,8 +46,8 @@
   await settle();
 }
 
-function setInputValue(input: HTMLInputElement, value: string) {
-  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
+function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
+  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!;
   setter.call(input, value);
   input.dispatchEvent(new Event("input", { bubbles: true }));
 }
@@ -86,7 +86,7 @@
 
     await mountAssistant();
 
-    const input = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
+    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
     await act(async () => {
       setInputValue(input, "Summarize my notes");
     });
@@ -115,7 +115,7 @@
 
     // Trigger another failure and test Edit puts text back in composer
     turnSpy.mockRejectedValueOnce(new Error("Timeout"));
-    const input2 = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
+    const input2 = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
     await act(async () => {
       setInputValue(input2, "Second prompt");
     });
@@ -127,7 +127,7 @@
     await act(async () => {
       buttonByText("Edit")!.click();
     });
-    expect(host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!.value).toBe("Second prompt");
+    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!.value).toBe("Second prompt");
   });
 
   it("adds a Copy button under every assistant message that copies plain text and shows Copied", async () => {
@@ -146,7 +146,7 @@
 
     await mountAssistant();
 
-    const input = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
+    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
     await act(async () => {
       setInputValue(input, "Hi");
     });
@@ -195,7 +195,7 @@
 
     await mountAssistant();
 
-    const input = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
+    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
     await act(async () => {
       setInputValue(input, "Add groceries");
     });
````

### `src/components/__tests__/chatSheet.test.tsx`

````diff
--- a/src/components/__tests__/chatSheet.test.tsx
+++ b/src/components/__tests__/chatSheet.test.tsx
@@ -25,8 +25,8 @@
   });
 }
 
-function setInputValue(input: HTMLInputElement, value: string) {
-  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
+function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
+  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!;
   setter.call(input, value);
   input.dispatchEvent(new Event("input", { bubbles: true }));
 }
@@ -186,7 +186,7 @@
     expect(host.querySelectorAll(".assistant-suggestion-chip").length).toBeGreaterThan(0);
 
     // Send and click Stop mid-turn
-    const input = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
+    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
     await act(async () => {
       setInputValue(input, "First attempt");
     });
@@ -202,7 +202,7 @@
     expect(abortSignalSeen?.aborted).toBe(true);
 
     // Send normally -> triggers clarify chips
-    const input2 = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
+    const input2 = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
     await act(async () => {
       setInputValue(input2, "Summarize");
     });
@@ -264,7 +264,7 @@
     });
 
     await mountAssistant("/home");
-    const input = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
+    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
     await act(async () => {
       setInputValue(input, "Do both");
     });
@@ -346,7 +346,7 @@
     });
 
     await mountAssistant("/home?tab=Notes");
-    const input = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
+    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
     await act(async () => {
       setInputValue(input, "What is next?");
     });
````

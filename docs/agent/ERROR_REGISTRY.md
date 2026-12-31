# ERROR_REGISTRY.md — Classified Errors, Root Causes, Fixes & Prevention

Every real error, crash, regression, or CI failure encountered in Panga is recorded here with an ID, classification, honest confidence status, root cause, fix, and prevention rule.

## Mandatory Rule: Consult Before Implementing Similar Work

Before implementing or modifying any feature that touches the same **files**, **subsystem**, or **process** (e.g., local ML workers, Cache Storage, streaming replies, keyboard/viewport, offline downloads, Dexie caches, CI/build), agents **MUST**:

1. Search this file for matching `ERR-*` entries by category, file path, or process.
2. Read the **Prevention rule** of every matching entry and honor it in the new design.
3. Cite the relevant `ERR-*` IDs in `docs/agent/PROGRESS.md` when completing the work.
4. Whenever a new error, crash, or CI failure is encountered, add a new `ERR-*` entry here **in the same session** with its classification, honest status, root cause, fix, and prevention rule.

---

## Classification Taxonomy

| Prefix | Category | Covers |
|---|---|---|
| `ERR-OOM` | Memory / OS tab kill | Low-RAM Android tab kills ("Trouble loading this page" / "Aw, Snap!"), WASM/WebGPU heap spikes, large buffer allocations |
| `ERR-WORKER` | Web Workers & threads | Worker lifecycle, ONNX Runtime threads, concurrent model loading, revision URLs, crash breadcrumbs |
| `ERR-CACHE` | Offline cache & storage | Cache Storage, `Content-Length`, streaming downloads, revision 404s, IndexedDB rejections |
| `ERR-PARSE` | Output parsing & regex | Assistant reply filtering, tool call extraction, special tokens, regex compatibility |
| `ERR-RENDER` | Rendering & perf loops | React re-render storms, forced reflows, streaming token updates, scroll loops |
| `ERR-UI` | Layout, viewport & UX | Mobile keyboard overlap, `visualViewport` loops, re-scrolling on progress ticks, stacking/z-index |
| `ERR-SYNC` | State, cache invalidation & races | Stale TTL caches, waiter-replacement races, redirect loops, duplicate listeners |
| `ERR-CI` | Build, test & dependency CI | `package-lock.json`, bundle size checks, Vitest timeouts, test assertion drift |

## Confidence Statuses

- **`Confirmed on device`** — Reproduced directly on a real phone/browser or backed by a captured device crash trace.
- **`Confirmed in code`** — Directly proven in source code, unit tests, or headless browser reproduction; real-phone verification may still be pending.
- **`Likely — needs device confirmation`** — Concrete contributing fault fixed in code, awaiting confirmation on the affected device (e.g., Samsung Galaxy A07).
- **`Resolved`** — Root cause fixed and verified with automated tests and/or device confirmation.

## Entry Template

```markdown
### ERR-<CAT>-<NNN> — <Short title>
- **Date**: YYYY-MM-DD
- **Classification**: `ERR-<CAT>`
- **Status**: Confirmed on device | Confirmed in code | Likely — needs device confirmation | Resolved
- **Area / Files**: `path/to/file.ts`, ...
- **Symptom**: What the user or CI saw.
- **Root cause**: Exact technical reason.
- **Fix**: What changed.
- **Prevention rule**: Concrete rule to follow whenever touching similar files or processes.
- **Verification**: Automated tests / build checks / device confirmation status.
```

---

## Quick Index

| ID | Category | Area / Key Files | Status |
|---|---|---|---|
| `ERR-OOM-001` | `ERR-OOM` | `src/ai/local/modelCache.ts`, `src/offline/download.ts` | Resolved |
| `ERR-OOM-002` | `ERR-OOM` | `src/ai/local/llm.worker.ts` | Likely — needs device confirmation |
| `ERR-OOM-003` | `ERR-OOM` | `src/ai/local/llmClient.ts`, `src/voice/engines/localWhisper.ts` | Likely — needs device confirmation |
| `ERR-OOM-004` | `ERR-OOM` | `src/offline/store.ts` | Confirmed in code |
| `ERR-WORKER-001` | `ERR-WORKER` | `src/offline/pinnedModelFetch.ts`, `llm.worker.ts`, `whisper.worker.ts` | Confirmed in code |
| `ERR-WORKER-002` | `ERR-WORKER` | `src/ai/local/llm.worker.ts` | Likely — needs device confirmation |
| `ERR-WORKER-003` | `ERR-WORKER` | `src/ai/local/llmClient.ts`, `src/pwa/crashTrace.ts` | Confirmed in code |
| `ERR-WORKER-004` | `ERR-WORKER` | `src/ai/local/llm.worker.ts`, `src/voice/engines/whisper.worker.ts`, `src/offline/manifest.ts`, `src/ai/local/llmClient.ts` | Confirmed on device |
| `ERR-CACHE-001` | `ERR-CACHE` | Fire-and-forget IndexedDB calls | Resolved |
| `ERR-PARSE-001` | `ERR-PARSE` | `src/ai/replyFilter.ts`, `src/ai/local/llm.worker.ts` | Confirmed in code |
| `ERR-PARSE-002` | `ERR-PARSE` | `src/ai/replyFilter.ts` | Confirmed in code |
| `ERR-RENDER-001` | `ERR-RENDER` | `src/pages/Downloads.tsx` | Resolved |
| `ERR-RENDER-002` | `ERR-RENDER` | `src/ai/agent.ts`, `src/components/assistant/ChatSheet.tsx` | Confirmed in code |
| `ERR-UI-001` | `ERR-UI` | `src/keyboard/keyboardInputMode.ts` | Resolved |
| `ERR-UI-002` | `ERR-UI` | `src/utils/caretPosition.ts`, `src/keyboard/PangaKeyboard.tsx`, `src/components/ThoughtEditorSheet.tsx` | Likely — needs device confirmation |
| `ERR-UI-003` | `ERR-UI` | `src/proofread/prompt.ts`, `src/components/Proofread.tsx` | Likely — needs device confirmation |
| `ERR-SYNC-001` | `ERR-SYNC` | `src/voice/engines/localWhisper.ts` | Resolved |
| `ERR-SYNC-002` | `ERR-SYNC` | `src/data/referenceRoutes.ts` | Resolved |
| `ERR-SYNC-003` | `ERR-SYNC` | `src/App.tsx` | Resolved |
| `ERR-SYNC-004` | `ERR-SYNC` | `src/ai/local/modelCache.ts` | Resolved |
| `ERR-CI-001` | `ERR-CI` | `package-lock.json` | Resolved |
| `ERR-CI-002` | `ERR-CI` | Shared UI components & `userMessages.ts` | Resolved |
| `ERR-CI-003` | `ERR-CI` | Multi-tab jsdom integration tests | Resolved |
| `ERR-CI-004` | `ERR-CI` | `HOME_TABS` & `screenDropdowns.test.tsx` / `shortcuts.test.ts` | Resolved |
| `ERR-CI-005` | `ERR-CI` | `dist/` & `phase4BundleSize.test.tsx` | Resolved |
| `ERR-CI-006` | `ERR-CI` | `src/ai/local/commonCommands.ts`, `replyFilter.test.ts`, `localRuntime.test.tsx` | Resolved |

---

## Memory & OS Tab Kills (`ERR-OOM`)

### ERR-OOM-001 — Full-file buffering during model download crashes low-RAM phones
- **Date**: 2026-12-26
- **Classification**: `ERR-OOM`
- **Status**: Resolved
- **Area / Files**: `src/ai/local/modelCache.ts`, `src/offline/download.ts`
- **Symptom**: App crashed with Chrome "Could not load this page" / tab kill while downloading local AI models on low-RAM Android devices.
- **Root cause**: `readResponseWithProgress()` buffered entire 276–570 MB model files in `chunks: Uint8Array[]` plus a second merged `new Uint8Array(total)` copy in JS memory before calling `cache.put()`.
- **Fix**: Replaced in-memory buffering with streaming Cache Storage writes (`streamFileToCache()`, later unified into 16 MB resumable chunks in `src/offline/download.ts`) and cleaned partial writes on error/abort.
- **Prevention rule**: Never accumulate full model/media binaries in JS arrays or `ArrayBuffer`s. Always stream via `ReadableStream` or bounded chunks (`<= 16 MB`) straight to Cache Storage.
- **Verification**: `modelManager.test.tsx` and `downloadEngine.test.ts`.

### ERR-OOM-002 — WebGPU→WASM double allocation & missing `shader-f16` guard on send
- **Date**: 2026-12-27
- **Classification**: `ERR-OOM`
- **Status**: Likely — needs device confirmation
- **Area / Files**: `src/ai/local/llm.worker.ts`
- **Symptom**: Sending a prompt in the assistant crashes the tab with Chrome Android's "Trouble loading this page" (OS tab kill).
- **Root cause**: On mobile devices where `navigator.gpu` is exposed (e.g., 4 GB RAM Android phones), the worker attempted WebGPU first and caught failures to fall back to WASM **inside the same worker**, risking a double-allocation spike. It also did not verify `adapter.features.has("shader-f16")` before using WebGPU for `q4f16` models.
- **Fix**: Added `isConstrainedDevice()` (mobile UA or `deviceMemory <= 4`), skipped WebGPU on constrained devices to load WASM directly, and required `shader-f16` support before attempting WebGPU for `q4f16` models.
- **Prevention rule**: On constrained devices, choose a single backend up front rather than falling back between GPU and WASM inside the same worker after allocating buffers. Always check `shader-f16` before loading `q4f16` weights on WebGPU.
- **Verification**: Build/tests run on 2026-12-27 (see `PROGRESS.md`); real-phone confirmation still needed.

### ERR-OOM-003 — Overlapping LLM + Whisper workers & lingering WASM linear memory
- **Date**: 2026-12-27
- **Classification**: `ERR-OOM`
- **Status**: Likely — needs device confirmation
- **Area / Files**: `src/ai/local/llmClient.ts`, `src/voice/engines/localWhisper.ts`
- **Symptom**: Sending a prompt after using voice typing (or switching between LLM and Whisper) can exhaust mobile RAM and trigger an OS tab kill.
- **Root cause**: `unloadLocalModel()` posted `{ type: "unload" }` and relied on `dispose()`, which does **not** return allocated WASM linear memory to the OS. Furthermore, both `llmClient.ts` and `localWhisper.ts` fired each other's unload calls without awaiting them before spawning the next worker.
- **Fix**: Updated `unloadLocalModel()` to terminate the idle worker when `pendingJobs.size === 0` (so the OS reclaims WASM memory). On constrained devices, `runLocalModelWithWorker()` awaits `unloadWhisperModel()` (and re-checks `signal.aborted`) before launching the LLM worker, and `localWhisper.ts` awaits `unloadLocalModel()` (guarding `loadToken`) before posting `{ type: "load" }`.
- **Prevention rule**: To free WASM/ONNX model memory, terminate the worker (`worker.terminate()`) rather than calling `dispose()` alone. On constrained devices, await the previous ML worker's teardown before spawning a different one.
- **Verification**: Regression tests in `src/ai/__tests__/crashGuards.test.ts` (see `PROGRESS.md`); real-phone confirmation still needed.

### ERR-OOM-004 — `getCachedResponseSize()` buffering whole model files via `arrayBuffer()`
- **Date**: 2026-12-27
- **Classification**: `ERR-OOM`
- **Status**: Confirmed in code
- **Area / Files**: `src/offline/store.ts`
- **Symptom**: Checking pack readiness/size when `Content-Length` is missing could allocate 293–570 MB in JS RAM and kill the tab.
- **Root cause**: When the `content-length` header was absent, `getCachedResponseSize()` fell back to `await res.clone().arrayBuffer()` just to read `byteLength`.
- **Fix**: Changed fallback to prefer `await res.clone().blob()` and read `blob.size` (avoiding copying the full binary into JS heap).
- **Prevention rule**: Never call `.arrayBuffer()` solely to inspect file size on cached model/media responses. Prefer `Content-Length`, then `blob().size`.
- **Verification**: Regression test in `src/ai/__tests__/crashGuards.test.ts`.

---

## Web Workers & Threads (`ERR-WORKER`)

### ERR-WORKER-001 — `transformers.js#1893` pinned-revision 404 / "missing file" on offline load
- **Date**: 2026-12-28
- **Classification**: `ERR-WORKER`
- **Status**: Confirmed in code
- **Area / Files**: `src/offline/pinnedModelFetch.ts`, `src/ai/local/llm.worker.ts`, `src/voice/engines/whisper.worker.ts`
- **Symptom**: Loading a downloaded offline model failed with missing file / 404 errors.
- **Root cause**: `@huggingface/transformers` requested unpinned/default paths instead of the manifest-pinned revision URLs cached by Panga.
- **Fix**: Wrote the pinned revision directly into `env.remotePathTemplate` and returned clean 404s for uncached files via `src/offline/pinnedModelFetch.ts`.
- **Prevention rule**: Every worker loading cached Hugging Face models must pin `remotePathTemplate` to the manifest revision and use the cache-only fetch wrapper (`pinnedModelFetch.ts`).
- **Verification**: Covered in `localRuntime.test.tsx` and offline download tests; real-device test pending.

### ERR-WORKER-002 — Multi-threaded WASM spawning on low-RAM mobile devices
- **Date**: 2026-12-27
- **Classification**: `ERR-WORKER`
- **Status**: Likely — needs device confirmation
- **Area / Files**: `src/ai/local/llm.worker.ts`
- **Symptom**: Higher peak RAM and tab instability when initializing ONNX Runtime WASM on phones when `crossOriginIsolated` is true.
- **Root cause**: `onnxEnv.wasm.numThreads` allowed up to 4 threads on any `crossOriginIsolated` context, spawning extra thread workers and linear-memory overhead on constrained mobile devices.
- **Fix**: Capped `onnxEnv.wasm.numThreads = 1` when `isConstrainedDevice()` is true.
- **Prevention rule**: Keep ONNX Runtime single-threaded (`numThreads = 1`) on mobile/low-RAM devices (`deviceMemory <= 4`) even if `crossOriginIsolated` is enabled.
- **Verification**: Build/tests run on 2026-12-27; real-phone confirmation still needed.

### ERR-WORKER-003 — Async crash breadcrumb import can lose the exact crash step
- **Date**: 2026-12-27
- **Classification**: `ERR-WORKER`
- **Status**: Confirmed in code
- **Area / Files**: `src/ai/local/llmClient.ts`, `src/pwa/crashTrace.ts`
- **Symptom**: Fast OS tab kills right after pressing Send could leave no crash trace breadcrumb on `/downloads`.
- **Root cause**: `llmClient.ts` called `void import("../../pwa/crashTrace").then(...)` asynchronously, so the `"loading"` / `"generating"` breadcrumb might not be written to `localStorage` before the OS killed the tab.
- **Fix**: Imported `recordCrashTrace` and `clearCrashTrace` statically in `llmClient.ts` so breadcrumbs persist synchronously before spawning/posting to the worker.
- **Prevention rule**: Crash-trace breadcrumbs on crash-prone paths (like launching ML workers) must be written synchronously before starting the risky operation — never behind a lazy `import()`.
- **Verification**: Regression test in `src/ai/__tests__/crashGuards.test.ts`.

### ERR-WORKER-004 — `GatherBlockQuantized(1)` `ERROR_CODE: 9` on WASM (`asyncify` build strips CPU kernel)
- **Date**: 2026-12-28
- **Classification**: `ERR-WORKER`
- **Status**: Confirmed on device
- **Area / Files**: `src/ai/local/llm.worker.ts`, `src/voice/engines/whisper.worker.ts`, `src/offline/manifest.ts`, `src/ai/local/llmClient.ts`
- **Symptom**: Real-phone screenshot showed: `Local model error: Can't create a session. ERROR_CODE: 9, ERROR_MESSAGE: Could not find an implementation for GatherBlockQuantized(1) node with name '/model/embed_tokens/Gather_Quant'`.
- **Root cause**: Binary inspection of `node_modules/onnxruntime-web/dist/*.wasm` (`1.31.0-dev.20260914-8d85527a0`) proved that `ort-wasm-simd-threaded.asyncify.wasm` (26.86 MB) and `.jspi.wasm` (16.81 MB) strip the CPU `GatherBlockQuantized` kernels (`cpuUint8: false, cpuInt4: false`, WebGPU only — matches `microsoft/onnxruntime#33961`), whereas the plain `ort-wasm-simd-threaded.wasm` (14.26 MB) **includes** both CPU kernels (`cpuUint8: true, cpuInt4: true`). Because `ERR-OOM-002` routes mobile phones to `device: "wasm"` while workers and `getPreferredOrtFiles()` unconditionally picked `.asyncify` on Chrome Android, every `q4` model using `GatherBlockQuantized` failed session creation.
- **Fix**: Switched `llm.worker.ts`, `whisper.worker.ts`, and `getPreferredOrtFiles()` (`src/offline/manifest.ts`) to serve the plain CPU WASM build (`/ort/ort-wasm-simd-threaded.{mjs,wasm}`) on constrained mobile/low-RAM devices, browsers without WebGPU, and old Safari without WebGPU (and before desktop WASM fallback prior to first session init). Also capped `whisper.worker.ts` `numThreads = 1` on constrained devices (`ERR-WORKER-002`) and added a plain-English `formatLocalModelError()` branch for `gatherblockquantized` / `error_code: 9` / `could not find an implementation`.
- **Prevention rule**: Whenever selecting an ONNX Runtime WASM artifact for CPU (`device: "wasm"`) inference, use the plain `ort-wasm-simd-threaded.wasm` build — not `.asyncify.wasm` — and keep `getPreferredOrtFiles()` in sync with both workers so offline packs cache the exact matching pair. Verify kernel presence directly in the `.wasm` binary when upgrading `onnxruntime-web`.
- **Verification**: Binary symbol check confirmed `cpuUint8: true, cpuInt4: true` in `public/ort/ort-wasm-simd-threaded.wasm`; automated checks updated; real-phone verification pending after deploy/refresh.

---

## Offline Cache & Storage (`ERR-CACHE`)

### ERR-CACHE-001 — Unhandled IndexedDB rejections in jsdom / blocked-IDB browsers
- **Date**: 2026-12-23
- **Classification**: `ERR-CACHE`
- **Status**: Resolved
- **Area / Files**: `src/dict/packs.ts` and fire-and-forget IndexedDB callers
- **Symptom**: Unhandled promise rejections in CI/jsdom and private/blocked-IDB browser contexts.
- **Root cause**: Background IndexedDB refreshes were invoked without `.catch()`.
- **Fix**: Attached `.catch(() => {})` on fire-and-forget IndexedDB calls.
- **Prevention rule**: Always attach `.catch(() => {})` to fire-and-forget IndexedDB operations (e.g., `refreshInstalledPacksState()`).
- **Verification**: Full `npm test` suite green.

---

## Output Parsing & Regex (`ERR-PARSE`)

### ERR-PARSE-001 — Raw tool markup, JSON, and special tokens leaked to users
- **Date**: 2026-12-28
- **Classification**: `ERR-PARSE`
- **Status**: Confirmed in code
- **Area / Files**: `src/ai/replyFilter.ts`, `src/ai/local/toolAdapters.ts`, `src/ai/agent.ts`, `src/ai/local/llm.worker.ts`
- **Symptom**: Users saw raw JSON, Pythonic tool calls, cut-off markup, or special tokens in assistant replies.
- **Root cause**: Local and online paths parsed replies differently, streaming emitted raw tokens before validation, and `TextStreamer` used `skip_special_tokens: true` (stripping tool delimiters needed by parsers).
- **Fix**: Built shared `src/ai/replyFilter.ts`, held back code-like output via `filterStreamingPreview` during streaming, switched `TextStreamer` to `skip_special_tokens: false` while stripping non-tool special tokens before display, and surfaced a plain retry message when nothing usable remains.
- **Prevention rule**: Route both local and online assistant replies and streaming previews through `src/ai/replyFilter.ts`. Never expose unparsed tool markup or raw special tokens to users.
- **Verification**: `src/ai/__tests__/replyFilter.test.ts` (12+ tests); real-device verification of `skip_special_tokens: false` still pending.

### ERR-PARSE-002 — Regex lookbehind in `replyFilter.ts` breaks older mobile WebViews
- **Date**: 2026-12-27
- **Classification**: `ERR-PARSE`
- **Status**: Confirmed in code
- **Area / Files**: `src/ai/replyFilter.ts`
- **Symptom**: Older Safari / Android WebViews throw a `SyntaxError` at module load when parsing a regex containing `(?<=...)`.
- **Root cause**: Used `/(?:^|(?<=[\s\n*+>-]))(ACTION|READ|UI)\s*:\s*/g`.
- **Fix**: Replaced lookbehind with a capturing group `/(^|[\s\n*+>-])(ACTION|READ|UI)\s*:\s*/g` and computed `keywordStart = pm.index + lead.length`.
- **Prevention rule**: Avoid JS regex lookbehinds (`(?<=...)`, `(?<!...)`) in client bundles; use capturing groups instead so older WebViews and Safari versions load safely.
- **Verification**: `src/ai/__tests__/replyFilter.test.ts`.

---

## Rendering & Performance Loops (`ERR-RENDER`)

### ERR-RENDER-001 — `Downloads.tsx` re-scrolled on every progress tick
- **Date**: 2026-12-28
- **Classification**: `ERR-RENDER`
- **Status**: Resolved
- **Area / Files**: `src/pages/Downloads.tsx`
- **Symptom**: Opening `/downloads?focus=...` jumped back to the focused section on every download progress tick.
- **Root cause**: Focus scroll effect re-ran whenever state updated during active downloads.
- **Fix**: Guarded initial focus scrolling with `scrolledFocusRef`.
- **Prevention rule**: One-shot scroll-to-focus effects must guard against re-running on progress/live-update ticks using a ref keyed by the target parameter.
- **Verification**: `offlineDownloads.test.tsx`.

### ERR-RENDER-002 — Duplicate empty/unchanged streaming previews causing render storms
- **Date**: 2026-12-27
- **Classification**: `ERR-RENDER`
- **Status**: Confirmed in code
- **Area / Files**: `src/ai/agent.ts`, `src/components/assistant/ChatSheet.tsx`, `src/components/assistant/MessageList.tsx`
- **Symptom**: While generating tool calls or hidden tokens, repeated identical previews triggered unnecessary React re-renders and scroll reflows on low-end phones.
- **Root cause**: `safeOnToken` in `runAgentTurn()` forwarded `preview` on every raw token even when `filterStreamingPreview()` returned the exact same string (or `""`).
- **Fix**: Added `lastStreamPreview` deduplication inside `runAgentTurn()` so `onToken` only fires when the filtered visible text actually changes.
- **Prevention rule**: Always deduplicate derived streaming preview emissions before pushing them into React state or scrolling chat logs.
- **Verification**: Regression test in `src/ai/__tests__/crashGuards.test.ts`.

---

## Layout, Viewport & UX (`ERR-UI`)

### ERR-UI-001 — `visualViewport` scroll feedback loop & keyboard overlap
- **Date**: 2026-12-26 / 2026-12-27
- **Classification**: `ERR-UI`
- **Status**: Resolved
- **Area / Files**: `src/keyboard/keyboardInputMode.ts`, `src/components/ThoughtEditorSheet.tsx`, `src/components/assistant/ChatSheet.tsx`
- **Symptom**: Panning/scrolling while typing re-centered the field; fixed editors (`ThoughtEditorSheet`, `ChatSheet`) clipped behind `#panga-keyboard`.
- **Root cause**: `visualViewport` `scroll` events re-triggered `scheduleEnsureVisible()` even when keyboard inset was unchanged; `height: 100dvh` fought `--active-kb-height`.
- **Fix**: Gated `scheduleEnsureVisible()` on actual `nativeInset` changes, stopped scrolling `window` behind fixed overlays, and avoided double-shrinking sheets when `data-panga-kb-open` or `data-native-kb-open` is active.
- **Prevention rule**: Never run `scrollIntoView` from `visualViewport.scroll` unless the keyboard inset changed, and never mix `height: 100dvh` with `--active-kb-height` bottom offsets on the same overlay.
- **Verification**: `keyboard.test.tsx`, `thoughtEditor.test.tsx`, Playwright `390×844` checks.

### ERR-UI-002 — Text box scroll jumps on Backspace
- **Date**: 2026-12-30
- **Classification**: `ERR-UI`
- **Status**: Likely — needs device confirmation
- **Area / Files**: `src/keyboard/PangaKeyboard.tsx`, `src/components/ThoughtEditorSheet.tsx`, `src/utils/caretPosition.ts`
- **Symptom**: Editing in the middle of a long text moved the text box's scroll position.
- **Root cause**: Both editors estimated the caret line from a character count (`fontSize * 0.56` per character) and wrote `scrollTop` from that estimate. Word wrap and proportional fonts make the estimate drift further the longer the text is.
- **Fix**: `revealCaret()` measures the real caret line with a mirror element and scrolls only when that line is cut off.
- **Prevention rule**: Never derive a caret position from character counts. Use `src/utils/caretPosition.ts`.
- **Verification**: `src/utils/__tests__/caretPosition.test.ts` + full CI (`check:stack`, `lint`, `NODE_ENV=production npm run build`, `121/121` Vitest files / `684/684` tests, `compile_applet`, `lint_applet` `0` errors / `264` warnings); real-phone confirmation still needed.

### ERR-UI-003 — Offline proofreading stalls on "Checking…" with no Stop or online switch
- **Date**: 2026-12-30
- **Classification**: `ERR-UI`
- **Status**: Likely — needs device confirmation
- **Area / Files**: `src/proofread/prompt.ts`, `src/components/Proofread.tsx`, `src/styles/panga-ui.css`
- **Symptom**: Running Grammar & spelling with the on-device model stayed on `"Checking…"` too long, with no way to stop or switch to an online model right away.
- **Root cause**: `Proofread.tsx` always sent the full ~3,000-character (~750-token) `PROOFREAD_PROMPT` even to small local models, passed no `AbortSignal`, blocked offline even in local mode, and offered no inline control to switch to an online model.
- **Fix**: Added compact `buildLocalProofreadSystemPrompt(mode)` for on-device runs, allowed local proofreading when `navigator.onLine === false`, added `AbortController` + monotonic `runTokenRef` with a `Stop` button and elapsed timer, and added explicit user-triggered `Switch to online` / `Use on-device` controls that cancel and immediately retry online only when a key is saved (never auto-falling back).
- **Prevention rule**: Send compact prompts to small on-device models, wire `AbortSignal` + monotonic run tokens to every AI action with a visible `Stop` button, and keep any local-to-online switch strictly user-initiated.
- **Verification**: `src/proofread/__tests__/proofread.test.tsx` + full CI (`check:stack`, `lint`, `NODE_ENV=production npm run build`, `121/121` Vitest files / `689/689` tests); real-phone confirmation still needed.

---

## State, Cache Invalidation & Races (`ERR-SYNC`)

### ERR-SYNC-001 — Whisper `load()` waiter-replacement race
- **Date**: 2026-12-26
- **Classification**: `ERR-SYNC`
- **Status**: Resolved
- **Area / Files**: `src/voice/engines/localWhisper.ts`
- **Symptom**: Switching speech models while one was loading left the earlier caller hung or clobbered state.
- **Root cause**: Shared `loadWaiter` was overwritten without cancelling the old promise/worker or tagging callbacks by generation.
- **Fix**: Added monotonic `loadToken`, rejected superseded waiters with `AbortError`, terminated the old worker, and guarded all resolve/reject/postMessage paths with `this.loadToken === token`.
- **Prevention rule**: Single-slot async loaders that can be superseded must guard every callback and post-await side effect with a monotonic token.
- **Verification**: `pwaLifecycle.test.tsx`.

### ERR-SYNC-002 — In-memory TTL cache missing mutation events
- **Date**: 2026-12-23
- **Classification**: `ERR-SYNC`
- **Status**: Resolved
- **Area / Files**: `src/data/referenceRoutes.ts`
- **Symptom**: Stale cross-table lookups after local mutations or clip updates.
- **Root cause**: `loadReferenceIndex()` only listened to `panga-data-updated` and did not guard async writes against invalidation races.
- **Fix**: Invalidated on every mutation event (`panga-clips-updated`, `panga-local-mutated`, `panga-data-updated`) and guarded writes with a version counter.
- **Prevention rule**: Every cross-table TTL cache must invalidate on **all** mutation events and check a version counter before storing async results.
- **Verification**: Full `npm test` suite green.

### ERR-SYNC-003 — Cold-start restore redirect loop
- **Date**: 2026-12-26
- **Classification**: `ERR-SYNC`
- **Status**: Resolved
- **Area / Files**: `src/App.tsx`, `src/pwa/lastRoute.ts`
- **Symptom**: Restoring last route on cold start could bounce between `/home?tab=Home` and the saved route.
- **Root cause**: `AppShell`'s `saveLastRoute` effect ran before the initial `<Navigate>` completed.
- **Fix**: Resolved `resolveColdStartRestoreRoute()` once synchronously inside `ColdStartRestoreGuard` before `<AppShell />` mounts and cleared `redirectTarget` after redirecting.
- **Prevention rule**: Resolve cold-start redirects before mounting components that persist the current route.
- **Verification**: `pwaLifecycle.test.tsx` + Playwright smoke check.

### ERR-SYNC-004 — Duplicate Background Fetch watchers & stale `"downloading"` entries
- **Date**: 2026-12-26
- **Classification**: `ERR-SYNC`
- **Status**: Resolved
- **Area / Files**: `src/ai/local/modelCache.ts`
- **Symptom**: Repeated `visibilitychange` events attached duplicate listeners, and dead downloads stayed stuck at `"downloading"`.
- **Root cause**: Missing watcher deduplication and missing reconciliation of vanished fetches. (Legacy Background Fetch was later replaced in Step 2 of `PLAN_OFFLINE_PRODUCTION__1__f09ade7c.md` by the single-queue downloader in `src/offline/download.ts`.)
- **Fix**: Deduplicated watchers and reconciled missing/ended entries to `"interrupted"`.
- **Prevention rule**: Always deduplicate event/progress listeners attached on `visibilitychange` or `pageshow`, and reconcile persisted `"downloading"` states on startup.
- **Verification**: `pwaLifecycle.test.tsx`, `downloadEngine.test.ts`.

---

## Build, Test & Dependency CI (`ERR-CI`)

### ERR-CI-001 — Outdated `package-lock.json` (`npm ci` / `EUSAGE`)
- **Date**: 2026-12-23
- **Classification**: `ERR-CI`
- **Status**: Resolved
- **Area / Files**: `package.json`, `package-lock.json`
- **Symptom**: CI `npm ci` failed with `EUSAGE` / missing `resolved` or `integrity` entries.
- **Root cause**: Running `npm install --package-lock-only` in-place over Bun-managed `node_modules`.
- **Fix & prevention rule**: When `package.json` changes, regenerate `package-lock.json` in a clean temp directory containing only `package.json`, verify zero missing `resolved`/`integrity` entries and no root `engines` block, and confirm `ONNXRUNTIME_NODE_INSTALL=skip npm ci --dry-run --no-audit --no-fund` exits `0`.

### ERR-CI-002 — UI/message refactors breaking older test assertions
- **Date**: 2026-12-23
- **Classification**: `ERR-CI`
- **Status**: Resolved
- **Area / Files**: Shared components (`SkeletonCard`, `CardActionsBar`, `NoteRichEditor`, `userMessages.ts`)
- **Symptom**: Targeted tests passed while full CI `npm test` failed on older assertions.
- **Root cause**: Moved card buttons or reworded error messages without updating all callers' tests.
- **Fix & prevention rule**: Grep and update every affected test immediately, keep distinct error meanings separate, and run the full `npm test` suite matching CI.

### ERR-CI-003 — Borderline 5000ms Vitest timeouts in parallel CI
- **Date**: 2026-12-23
- **Classification**: `ERR-CI`
- **Status**: Resolved
- **Area / Files**: Multi-tab jsdom integration tests (e.g., `globalGodWorkspace.test.tsx:206`)
- **Symptom**: Intermittent timeouts under parallel CI workers.
- **Root cause**: Tests already running near 4–5s solo hit Vitest's default 5000ms timeout.
- **Fix & prevention rule**: Give known heavy multi-tab jsdom tests an explicit `15000` ms timeout.

### ERR-CI-004 — `HOME_TABS` changes breaking dropdown/shortcut tests
- **Date**: 2026-12-23
- **Classification**: `ERR-CI`
- **Status**: Resolved
- **Area / Files**: `HOME_TABS`, `src/components/__tests__/screenDropdowns.test.tsx`, `src/__tests__/shortcuts.test.ts`
- **Symptom**: Adding or reordering Home tabs broke tab/shortcut tests.
- **Fix & prevention rule**: Always update `screenDropdowns.test.tsx` and `shortcuts.test.ts` whenever modifying `HOME_TABS`.

### ERR-CI-005 — `phase4BundleSize.test.tsx` failing after `compile_applet`
- **Date**: 2026-12-26
- **Classification**: `ERR-CI`
- **Status**: Resolved
- **Area / Files**: `dist/`, `phase4BundleSize.test.tsx`
- **Symptom**: Bundle-size test failed with `> 1 MB` `dist/assets/index-*.js`.
- **Root cause**: `compile_applet` overwrites `dist/` with an unminified build.
- **Fix & prevention rule**: Always run `NODE_ENV=production npm run build` immediately before running `phase4BundleSize.test.tsx` or the full `npm test` suite.

### ERR-CI-006 — Deterministic command rules intercepting older mocked-model test prompts
- **Date**: 2026-12-27
- **Classification**: `ERR-CI`
- **Status**: Resolved
- **Area / Files**: `src/ai/local/commonCommands.ts`, `src/ai/__tests__/replyFilter.test.ts`, `src/ai/local/__tests__/localRuntime.test.tsx`
- **Symptom**: Adding Stage 2 `tryCommonCommand()` ahead of the model caused 3 assertions in `replyFilter.test.ts` and `localRuntime.test.tsx` to fail because their test prompts (`"add a task to buy tea"`, `"add a task to call mum"`) were now answered directly by rules without calling the mocked model.
- **Root cause**: Older tests relied on simple command strings falling through to the mocked model layer.
- **Fix**: Capitalized extracted task titles in `commonCommands.ts` (`"Call mum"`), and updated the mocked-streaming and validation-retry test prompts to phrasing outside Stage 2's direct rules so those tests still exercise the model path.
- **Prevention rule**: Whenever adding deterministic shortcut/rule layers in front of `chatCompletion`, run the full `npm test` suite and update any model-mocking tests whose sample prompts are now handled directly by rules.
- **Verification**: All 4 affected files (`26/26` tests) passed after fix; full suite previously `118/120` with only these 2 files failing.


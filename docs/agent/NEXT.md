# NEXT.md — next phase

## Clickable workspace titles & offline Proofread switch (`ERR-UI-003`, 2026-12-30)
- [x] Made workspace titles/tags in Main clickable routes to that workspace on the same tab across TaskFlow, Notes, Lists, Links, Media, Clipboard, Vocab, Thoughts, Reminders, and Track record; removed redundant `"Open workspace"` group-header buttons.
- [x] Added compact local proofreading prompt (`buildLocalProofreadSystemPrompt`), `AbortController` + `Stop`, elapsed timer, offline local execution, and explicit one-tap `Switch to online` / `Use on-device` in `Proofread.tsx`.
- [x] Added tests in `proofread.test.tsx` and `globalGodWorkspace.test.tsx`; logged `ERR-UI-003` in `ERROR_REGISTRY.md`; full CI (`check:stack`, `lint`, production `build`, `121/121` Vitest files / `689/689` tests) passed.
- [ ] **Owner real-phone re-test (`Not run`)**:
  - [ ] In Main, click a workspace title in TaskFlow, Notes, Lists, Links, Media, Clipboard, Thoughts, Reminders, and Track record and confirm it opens that workspace on the same tab.
  - [ ] With local AI mode enabled, run **Grammar & spelling** in Proofread: verify it responds faster, **Stop** cancels cleanly, and **Switch to online** cancels and immediately retries with your online model (or prompts for a saved key).

## Text box scroll jump fix (`ERR-UI-002`, 2026-12-30)
- [x] Replaced character-count caret estimates in `ThoughtEditorSheet.tsx` and `PangaKeyboard.tsx` with measured mirror-element `revealCaret()` in `src/utils/caretPosition.ts`.
- [x] Added `src/utils/__tests__/caretPosition.test.ts`, recorded `ERR-UI-002` in `docs/agent/ERROR_REGISTRY.md`, and verified full CI (`check:stack`, `lint`, production `build`, `121/121` Vitest files / `684/684` tests, `compile_applet`, `lint_applet` `0` errors).
- [ ] **Owner real-phone re-test (`Not run`)**: Open a long note and a long thought, tap in the middle, and hold Backspace with both the Panga keyboard and your phone's own keyboard to confirm the text box no longer jumps.

## `ERR-WORKER-004`, Assistant tab, Thoughts train, TaskFlow Priority & workspace theme (2026-12-28)
- [x] Fixed `ERR-WORKER-004` (`GatherBlockQuantized(1)` / `ERROR_CODE: 9`) by switching WASM/constrained devices to plain `ort-wasm-simd-threaded.wasm` (14.26 MB, includes CPU `uint8`/`int4` quantized kernels) across `manifest.ts`, `llm.worker.ts`, and `whisper.worker.ts`, plus friendly error copy in `llmClient.ts` and entry in `docs/agent/ERROR_REGISTRY.md`.
- [x] Added **Assistant** as the first tab before **TaskFlow** (`HOME_TABS`, inline `ChatSheet variant="tab"`).
- [x] Redesigned **Thoughts** tab (`Thoughts train` header + inline `Add` button opening `ThoughtEditorSheet`, removed permanent input row in **both** `tab` and `drawer` modes, replaced `Work on this when free` / `Free now?` with Star toggle, added **All / Starred** filter bar with count & empty state, added scroll-past-end stretch scrolling runway, updated `tutorialState.ts` and drawer tests).
- [x] Replaced TaskFlow's **Priority** sub-tab with a **Priority** playlist mode inside **Tasks** (three-line `≡` drag handles + `↑`/`↓` controls, persisted `priorityRank`, dark-red shading progression).
- [x] Updated workspace light/dark palette to slate grey-blue + orange (`src/theme/theme.ts`, `src/styles/panga-ui.css`), keeping the Landing page purple (`src/styles/landing.css`).
- [x] Added manual **Check for updates** / **Update now** button in both the header **Menu → App** group (`AppShell.tsx`) and the main **Settings** screen (`Settings.tsx`), backed by real Service Worker `checkForPwaUpdate()` (`src/pwa/autoReload.ts`) and shared `AppUpdateButton.tsx` (reused download confirmation with `UpdateAvailableBanner.tsx`).
- [x] Applied exact CSS fixes from `panga-thought-editor-fix_7e6c291a.md` (`.slide-enter` `backwards` in `src/index.css`; `.thought-editor-header-actions` `flex-shrink: 1; min-width: 0;` in `src/styles/panga-ui.css`).
- [x] Verified `compile_applet`, `lint_applet` (`0` errors / `262` warnings), `npm run check:stack` (`397` files, `0` warnings), and `2/2` targeted Vitest files (`18/18` tests) after adding manual update buttons (earlier full run before latest edits: `NODE_ENV=production npm run build` with `150` precache entries and `119/120` Vitest files).
- [ ] **Owner real-phone re-test (`Not run`)**:
  - [ ] Refresh once while online so the phone fetches the updated plain 14 MB `/ort/ort-wasm-simd-threaded.wasm` runtime, then send a prompt in the **Assistant** tab to confirm `GatherBlockQuantized(1)` is resolved.
  - [ ] Open the **Menu → App** and **Settings → App updates**, tap **Check for updates**, and verify it reports up to date or switches to **Update now** when a newer build is waiting.
  - [ ] Open the Thoughts side panel, tap **Add**, and start typing to confirm the editor fills the space above the keyboard with the whole **Add thought** button visible.
  - [ ] Verify the **Assistant** tab sits first before **TaskFlow** with clean inline layout and no Orb/header overlap on 390px phone width.
  - [ ] Verify **both** the **Thoughts** tab and the header **Thoughts** drawer show only `Thoughts train` + **Add** (no permanent text box until you tap **Add** or **Edit**), the **All / Starred** filter works, Star toggle works, and stretch scrolling lets you scroll edited text past distracting UI with keyboard open.
  - [ ] Open **TaskFlow → Tasks → Priority**, drag rows via `≡` (and try `↑`/`↓`), confirm order persists after reload, and verify dark-red shading.
  - [ ] Confirm workspace screens show grey-blue + orange while the Landing page stays purple.
  - [ ] Save a thought while in `Global` and confirm no `"Saved thought ... in Global"` pop-up window appears (manual **Move** on each thought card still works).
  - [ ] Open the **Thoughts** tab and confirm **all** thoughts for the workspace show right away (no 25 or 80 cutoff), **Add** and **Edit** both open the editor, and the editor screen (header, toolbar, text box) scrolls freely behind both Panga and native keyboards.

## Panga Assistant Plan (`public/assets/aistudio/panga-assistant-plan_cef24264.md`, 2026-12-27)
- [x] **Stage 1**: Shared reply filter (`src/ai/replyFilter.ts`), streaming holdback, `skip_special_tokens: false`, plain retry UI.
- [x] **Stage 2**: Deterministic everyday command rules (`src/ai/local/commonCommands.ts`) for tasks, notes, reminders, list items, links, search, open screen, and chat-vs-command separation (English + Kiswahili starter phrases), shortened local prompt + `chatOnly` mode, and `512`-token reply cap. Automated 30-phrase test suite passing (`commonCommands.test.ts`, `replyFilter.test.ts`, `localRuntime.test.tsx`, `crashGuards.test.ts`).
- [ ] **Owner phone confirmation (`Not run`)**: Test the 30 everyday phrases on your phone, and share any extra Kiswahili phrases you want added verbatim.
- [ ] **Next — Stage 3**: Read, write, and open everything (audit all screen/button actions, add missing named tools for Media, People, Track record, Daily insights, Wheel Typer, Downloads, keep deletes/clears confirmation-gated, mark off-limits actions like sign out / API keys / payments).

## PLAN_DOWNLOADS_FOLLOWUP (2026-12-27)
- [x] **F1–F3 implemented & verified**: uninterrupted engine/dictionary downloads with `pausedByUser`/offline/mobile-data rules and `UpdateAvailableBanner` confirmation, two-tab `/downloads` (`Files` | `Backups`) with empty-hidden sections and `OfflineDownloadsBar` removed, plain exact wording in `src/offline/strings.ts`, and `modelCache.ts` terminal-state fix. Verified `check:stack`, `lint`, production `build`, and `7/7` targeted Vitest files (`45/45` tests including `phase4BundleSize.test.tsx`). (Git/PR flow blocked: sandbox has no `.git` or `gh`.)
- [x] **Downloads dictionary catalog fix (2026-12-27)**: `Downloads.tsx` now fetches the live `dict-packs` catalog on `Files`, marks `oewn-en` recommended, expands **More choices** on `?focus=dictionary`, and shows loading/retry if offline (`6/6` targeted Vitest files, `35/35` tests passed).
- [ ] **F4 — Owner Galaxy A07 phone tests (`Not run`)**:
  - [ ] Start download, open Tasks/Notes/Settings, return → progress moved on.
  - [ ] Switch to another app for a minute, return → still running or auto-resumes.
  - [ ] Airplane mode on, then off → waits, then resumes.
  - [ ] Close Panga, reopen → resumes from about same percentage.
  - [ ] Pause, close, reopen → still paused.
  - [ ] Check every other tab while downloading → no download bar or pop-up.

## Offline Production Plan (`PLAN_OFFLINE_PRODUCTION__1__f09ade7c.md`, 2026-12-27)
- [x] **Steps 1–6 implemented & verified**: pinned manifest (`src/offline/manifest.json`), single-queue 16 MB resumable downloader (`src/offline/download.ts`, removed `backgroundFetch.ts`/`bg-fetch-sw.js`), single `"Ready"` definition (`src/offline/store.ts`), plain-language 3-card Downloads hub + 4-item Home banner + `?debug=1` gating, WASM `q8` cache-only Voice typing guard, Assistant manifest `revision`/90s timeout/Stop/B11 fix. Verified `check:stack`, `tsc -b`, `lint`, production `build`, and `116/116` Vitest files (`654/654` tests).
- [ ] **Step 7 — Waiting for owner licence answer before touching `kokoro-js`**: eSpeak NG is GPL-3.0 while Panga is planned as MIT.
- [ ] **Step 8 — Waiting for owner approval**:
  - [ ] Confirm deleting `new-prod-phase` (4.6 KB) and `workspace/panga-workspace-archive.zip` (1.44 MB); `ziip.zip` is already absent.
  - [ ] Provide chosen name for the MIT `LICENSE`.
  - [ ] Confirm removing unused `puter`, `resend`, and `sendgrid` entries from `vercel.json` CSP (zero usages in `src/`).
  - [ ] Confirm Google OAuth client secret rotation status.
- [ ] **Owner Galaxy A07 & PC checks (`Not run`)**: verify Downloads, offline Voice typing, offline Assistant, and Home banner on real devices (`docs/agent/TESTS_LOCAL_AI.md`).

## Scroll-Into-Empty-Space While Editing (2026-12-27)
- [x] Added `data-text-input-open` + smart `data-text-overscroll` ancestor tracking (`src/keyboard/keyboardInputMode.ts`) and `--text-overscroll-pad` runway on `body`, scrollable sheets/modals, `.thought-editor-textarea`, `.thought-editor-body .notes-preview-pane`, and `.notes-body-input` (`src/styles/panga-ui.css`), skipping chat logs, dropdowns, and tiny non-scrolling dialogs.
- [x] Added regression test in `src/keyboard/__tests__/keyboard.test.tsx` and verified `check:stack`, `tsc -b`, `compile_applet`, `lint_applet` (`0` errors), `31/31` targeted tests, production `build`, `phase4BundleSize.test.tsx` (`2/2`), and Playwright Chromium `1247` (`390×844`, `0` errors).
- [ ] **Owner Galaxy A07 real-phone re-test (`Not run`)**: Focus a text box on Home, Thoughts (inline & expanded), Notes, and a long bottom sheet/modal, then scroll down to confirm the last component/line can smoothly reach the top of the screen, and confirm closing the text box restores normal scroll bounds without jump-missing taps.

## Expanded Thoughts Editor & Repo-Wide Input Visibility Audit (2026-12-27)
- [x] Audited all **114** `<input>`, `<textarea>`, and `<NoteRichEditor>` inputs and input methods (native, `PangaKeyboard`, voice dictation, `OrbWheelTyper`/`WheelTyperPanel`, browser extension bridge).
- [x] Fixed `.thought-editor-sheet` keyboard overlap (`height: auto; max-height: none;`, clearing inline `visualViewport` style when Panga keyboard is active), added `useModalScrollLock`, clamped `scrollCaretIntoView`, removed render-time ref read, isolated `.thought-editor-stage` with explicit `z-index`/`-webkit-text-fill-color`/`caret-color`, stopped `ChatSheet` inline `visualViewport` double-shrink, prevented background scrolling behind fixed overlays (`keyboardInputMode.ts`, `PangaKeyboard.tsx`, `orbCompose.ts`), fixed undefined `var(--color-accent)` tokens, fixed `.notes-body-input` min/max clash, and added explicit text fill on `.otp-overlay input` and `.doc-entry-title-input`.
- [x] Verified `check:stack` (`385` files, `0` warnings), `tsc -b`, `compile_applet`, `lint_applet` (`0` errors / `256` warnings), `thoughtEditor`/`thoughtsTab`/`keyboard` tests (`30/30`), production `build`, `phase4BundleSize.test.tsx` (`2/2`), and Playwright Chromium `1247` (`390×844` dark & light themes, `0` errors). (Git/PR flow blocked: sandbox has no `.git` or `gh`.)
- [ ] **Owner Galaxy A07 real-phone re-test (`Not run`)**:
  - [ ] Open Thoughts tab, tap **Expand**, type multi-line text, move the cursor with arrow keys and taps in both dark and light themes, and confirm text stays visible above both Panga and native keyboards.
  - [ ] Check **ChatSheet**, **Notes**, **OTP** overlay, and **doc title** inputs on phone with keyboard open.
  - [ ] If text still turns invisible on Galaxy A07 specifically, please share a screenshot so we can inspect the exact device-specific rendering.

## Post-Launch Crash, Redirect Loop & Cache Hardening (2026-12-26)
- [x] Fixed `ColdStartRestoreGuard` loop/overwrite (`src/App.tsx`), silent uncached Whisper preload (`src/voice/warmup.ts`), duplicate Background Fetch `progress` listeners & stale `"downloading"` entries (`src/ai/local/modelCache.ts`), `bg-fetch-sw.js` rewrite/no-cache rules & duplicate `SKIP_WAITING` (`vercel.json`, `server.ts`, `public/bg-fetch-sw.js`), `visualViewport` scroll loop (`src/keyboard/keyboardInputMode.ts`), and added root `AppErrorBoundary` (`src/components/AppErrorBoundary.tsx`, `src/main.tsx`).
- [x] Verified `check:stack` (`385` files, `0` warnings), `tsc -b`, `compile_applet`, `lint_applet` (`0` errors / `256` warnings), `pwaLifecycle.test.tsx`, production `build`, `phase4BundleSize.test.tsx` (`2/2`), and 3 headless Chromium `1247` smoke tests (`0` errors). (Git/PR flow blocked: sandbox has no `.git` or `gh`.)
- [ ] **Owner deployed link & Galaxy A07 PWA re-test (`Not run`)**:
  - [ ] Reopen the deployed link and installed PWA after updating and wait 10+ seconds on `/home?tab=Home` (confirm no crash or silent speech download).
  - [ ] Navigate to `/downloads`, close and reopen the installed PWA, and confirm it restores `/downloads` once without looping.
  - [ ] If the phone still crashes, use the new **AppErrorBoundary** screen (**Copy details** to capture the exact message, or **Clear app cache & reload**, which keeps notes, tasks, and downloaded models safe).

## Downloads Hub, Prompt-Only PWA Updates & Universal Keyboard Lift (2026-12-26)
- [x] Built `/downloads` (`All | Models | Dictionaries | Workspaces`), slim `OfflineDownloadsBar`, prompt-only `UpdateAvailableBanner`, `lastRoute` restore, Background Fetch + streaming fallback, device-local crash breadcrumbs, decoupled Speech downloads with `localWhisper.ts` waiter-replacement fix, phone mutual exclusion & `>400 MB` warning, Settings `ui-no-redundancy` cleanup, and universal `--active-kb-height` bottom text-box keyboard lift.
- [x] Verified `check:stack` (`384` files, `0` warnings), `tsc -b`, targeted Vitest (`4/4` files, `37/37` tests), `compile_applet`, `lint_applet` (`0` errors / `256` warnings), production `build`, and `phase4BundleSize.test.tsx` (`2/2`). (Git/PR flow blocked: sandbox has no `.git` or `gh`.)
- [ ] **Owner Galaxy A07 real-phone checks (`Not run`)**:
  - [ ] Open Menu or Orb → **Downloads**; verify **All / Models / Dictionaries / Workspaces** tabs, the `>400 MB` warning on phone, and both single-workspace and full-account backup exports.
  - [ ] Start a Speech or Assistant model download, hop to another app, switch back, and confirm Background Fetch continues (or **Resume** works cleanly on non-Chromium) with no auto-reload and last route preserved.
  - [ ] Trigger a PWA update and verify the **Update now / Later** prompt appears without interrupting typing or active downloads.
  - [ ] Focus bottom text boxes (AI composer, Orb **Go to** search, Thought composer, modals, Notes/VoiceSettings) with both Panga and native keyboards and confirm every field sits cleanly above the keyboard.

## Fix Plan (`PLAN_FIX_LOCAL_CRASH_a20513f6.md`) — Step 1: Stream model downloads (2026-12-26)
- [x] Replaced in-memory whole-file buffering in `src/ai/local/modelCache.ts` with direct streaming into Cache Storage (`streamFileToCache`) and partial-entry cleanup on failure/abort.
- [x] Added streaming progress, failed-stream cleanup, and cancelled-stream cleanup tests in `src/ai/local/__tests__/modelManager.test.tsx` (`10/10` passed) and recorded results in `docs/agent/TESTS_LOCAL_AI.md`.
- [ ] **STOP — Waiting for owner phone test & approval before Step 2:**
  - [ ] Download **LFM2.5 350M**, close and reopen Panga, and check it shows as **Downloaded** (`Settings → Local AI`).
- [ ] Step 2 (pending approval): Make crashes traceable without a PC.
- [ ] Step 3 (pending): Speech download states, `localWhisper.ts` waiter fix, Cancel & Retry.
- [ ] Step 4 (pending): Protect low-memory phones (one model in memory, >400 MB warning, single-model phone benchmark).
- [ ] Step 5 (pending): Finish Stage 5 on LFM2.5.

## Persistent Background Offline Downloads (2026-12-26)
- [x] Built shared registry (`src/pwa/offlineDownloads.ts`), non-aborting resumable Local AI background downloader (`src/ai/local/modelCache.ts`, `LocalAISettings.tsx`), deduplicated shared Whisper progress (`localWhisper.ts`, `VoiceSettings.tsx`, `InstallSettings.tsx`), dictionary pack mirroring (`src/dict/packs.ts`), and global `OfflineDownloadsBar` (`src/components/AppShell.tsx`).
- [ ] **Owner device check:** Start a Local AI model, speech model, or dictionary pack download; switch tabs/routes and reload mid-download; confirm progress persists and **Resume** continues without re-fetching completed files.

## Panga Local AI — Stage 5: Compare models (`Settings → Local AI → Test`) (`docs/agent/TESTS_LOCAL_AI.md`, 2026-12-26)
- [x] Wrote Stage 5 test plan in `docs/agent/TESTS_LOCAL_AI.md` before coding.
- [x] Built `src/ai/local/modelBenchmark.ts` (20 fixed commands: 15 EN + 5 Kiswahili, temporary sandbox workspace only, sequential **Try both** with `unloadLocalModel()` between models, device-local storage, manual copy report), `src/ai/local/LocalAITestTab.tsx`, **Models | Test** tabs in `src/ai/local/LocalAISettings.tsx`, CSS rules in `src/styles/panga-ui.css`, and `src/ai/local/__tests__/modelBenchmark.test.tsx` (`5/5` tests).
- [x] Passed full CI checks (`check:stack`, `lint`, production `build`, `compile_applet`, `lint_applet`, and all 113 Vitest files with `phase4BundleSize.test.tsx` verified right after production build).
- [ ] **STOP — Waiting for owner Galaxy A07 + PC results & approval** (`docs/agent/TESTS_LOCAL_AI.md`):
  - [ ] Run the 20-command benchmark on the **Galaxy A07** in airplane mode and copy results.
  - [ ] Run the 20-command benchmark on a **PC** and compare **Try both** on English & Kiswahili prompts.
  - [ ] Test **Stop** mid-benchmark and an undownloaded/low-memory model error.
- [ ] **After Stage 5 approval:** decide which model is recommended on phones vs PCs, remove any model that is too slow or wrong too often, and only then consider fine-tuning on Panga's tools.
- [ ] Deferred plan: Panga Wheel Typer separate-repository Android APK (paused while Panga Local AI is built first).

## Panga Local AI — Stage 4: App skills (`docs/agent/TESTS_LOCAL_AI.md`, 2026-12-26)
- [x] Wrote Stage 4 test plan in `docs/agent/TESTS_LOCAL_AI.md` before coding.
- [x] Built `src/ai/local/appSkills.ts`, wired `tryLocalAppSkill()` and `ensureAiOutputLabel()` in `src/ai/agent.ts`, gated `lookup_dictionary` READ tool to `{ allowAi: !isLocalAiModeEnabled() }`, added auto-open tick-box review & inline title editing with parent→subtask cascade in `PlanCard.tsx` / `MessageList.tsx` / `ChatSheet.tsx`, and added `src/ai/local/__tests__/appSkills.test.tsx`.
- [x] Passed full CI sequence (`check:stack`, `lint`, production `build`, `112/112` Vitest files / `624/624` tests, `compile_applet`, `lint_applet`).
- [x] Approved to proceed (`2026-12-26` — owner replied `"Proceed"`; unrun owner device checks recorded as `Skipped by owner`).

## Panga Local AI — Stage 3: Run the model (`llm.worker.ts` + `"local"` provider) (`docs/agent/TESTS_LOCAL_AI.md`, 2026-12-26)
- [x] Wrote Stage 3 test plan in `docs/agent/TESTS_LOCAL_AI.md` before coding.
- [x] Built `src/ai/local/llm.worker.ts`, `src/ai/local/llmClient.ts`, `src/ai/local/toolAdapters.ts`, `"local"` routing with zero cloud fallback in `src/ai/gateway.ts`, retry-once + clarify in `src/ai/agent.ts`, live streaming + forced approval cards + **On-device** badge in `ChatSheet.tsx` / `MessageList.tsx`, **Use on-device model** toggle in `LocalAISettings.tsx`, and `src/ai/local/__tests__/localRuntime.test.tsx` (`7/7` tests).
- [x] Passed full CI sequence (`check:stack`, `lint`, production `build`, `111/111` Vitest files / `618/618` tests, `compile_applet`, `lint_applet`).
- [x] Approved to proceed (`2026-12-26` — owner replied `"Not run tests yet. Proceed however"`; unrun owner device checks recorded as `Skipped by owner`).

## Panga Local AI — Stage 2: Model manager (`Settings → Local AI`) (`docs/agent/TESTS_LOCAL_AI.md`, 2026-12-26)
- [x] Wrote Stage 2 test plan and verified all 3 Hugging Face ONNX repos before coding.
- [x] Built `src/ai/local/models.ts`, `src/ai/local/modelCache.ts`, lazy `src/ai/local/LocalAISettings.tsx`, wired **Settings → Local AI**, and added `src/ai/local/__tests__/modelManager.test.tsx` (`7/7` tests).
- [x] Passed full CI sequence (`check:stack`, `lint`, production `build`, `110/110` Vitest files / `611/611` tests, `compile_applet`, `lint_applet`).
- [x] Approved to proceed (`2026-12-26` — owner replied `"No tests done yet. Proceed however"`; unrun owner device checks recorded as `Skipped by owner`).

## Panga Local AI — Stage 1: Offline `/` Slash Commands (`docs/agent/TESTS_LOCAL_AI.md`, 2026-12-26)
- [x] Wrote Stage 1 test plan in `docs/agent/TESTS_LOCAL_AI.md` before coding.
- [x] Built `/task`, `/sub`, `/note`, `/move`, `/first`, `/define`, `/find`, `/help` (`src/ai/local/slashCommands.ts`), `reorder_tasks` action with Undo (`src/ai/agent.ts`, `src/ai/toolRegistry.ts`), filterable Composer menu (`src/components/assistant/Composer.tsx`, `ChatSheet.tsx`, `panga-ui.css`), and `src/ai/local/__tests__/slashCommands.test.tsx`.
- [x] Passed full CI sequence (`check:stack`, `lint`, production `build`, `109/109` Vitest files / `604/604` tests, `compile_applet`, `lint_applet`).
- [x] Approved to proceed (`2026-12-26` — owner replied `"Proceed"`; unrun owner device checks recorded as `Skipped by owner`).

## Step 6 — Interactive Guided Tutorial (`docs/agent/PLAN_PANGA_BUILD.md`, 2026-12-23)
- [x] Deleted leftover `Dockerfile`, `docker-compose.yml`, and `.dockerignore` (`check:stack` reports `0 warning(s)`).
- [x] Built `src/tutorial/tutorialState.ts`, lazy `TutorialOverlay.tsx` (`3.76 kB`), lazy `TutorialSettings.tsx` (`4.14 kB`), Home quick-start banner (when `status === "idle"`), and **Settings → Tutorial** (`src/data/appRoutes.ts`, `src/pages/Settings.tsx`).
- [x] Wired real-action progression across Thoughts (`addThought`), Quick Task (`ResourceQuickTaskModal`), Tasks (`updateTask` / `updateTaskInWorkspace`), and Clipboard (`addClip`), plus optional route steps for **Install & Offline** and **People** (Step 7 renames it to **Panga Feed**).
- [x] Added deletable `"Start here"` workspace creation guarded so deleting it never recreates it automatically.
- [ ] **Waiting for owner test**:
  - [ ] Have a new user finish steps 1–3 (`Capture a thought` → `Make it a task` → `Tick it off`) without help on phone and PC.
  - [ ] Confirm **Skip**, **Resume**, **Replay**, and deleting `"Start here"` behave as expected (never recreated on replay).
- [ ] **Next in release order:** **Production gate** (real-phone A07 checks, no-admin PC install, offline test, JSON backup/restore test, two-account RLS test, `LICENSE`, privacy check) — then **Step 7** (rename `People` → `Panga Feed`) & **Step 8** (Admin page).

## Step 5 — Speed, Install, and Offline Workspace (`docs/agent/PLAN_PANGA_BUILD.md`, 2026-12-23)
- [x] Added `src/pwa/offlineSetup.ts` (`snoozeUntil`, `muted`, `storageChoice`, checklist evaluator, service worker readiness check).
- [x] Upgraded `src/components/InstallSettings.tsx` (**Settings → Install & Offline**) with the **Offline workspace** checklist, real progress & device storage meter, live speech model download button, honest course packs note, reminder restore action, no-admin/sudo note, and **Storage choice** (**This device** vs **Your own Google Drive for media**).
- [x] Replaced the one-time Read aloud banner on `/home` (`src/pages/PangaHome.tsx`) with one unified **Offline setup** reminder offering **Set up**, **Later** (24h), and **Stop reminding**.
- [ ] **Waiting for owner test (Galaxy A07 & PC)**:
  - [ ] Measure load and tab-switch time on the Galaxy A07 and a PC, and report the slowest three screens.
  - [ ] Test installing Panga on a PC without admin or sudo rights.
  - [ ] Verify **Later** snoozes the `/home` reminder, **Stop reminding** hides it, and **Turn reminders back on** restores it in **Settings → Install & Offline**.
- [x] Step 6 (Tutorial) built.

## UX Tweaks — Partial Off-Screen Floating Keyboard & Collapsible Note Formatting Box (2026-12-23)
- [x] Relaxed floating keyboard drag clamping (`src/keyboard/keyboardPrefs.ts`, `src/keyboard/PangaKeyboard.tsx`) to allow partial off-screen dragging on left, right, and bottom while keeping a 48px grabbable strip and the top drag handle reachable (no bottom snap-back when dragged past the bottom edge).
- [x] Made the shared note formatting tools box collapsible (`src/components/home/NoteRichEditor.tsx`, `src/styles/panga-ui.css`) with a persistent **Format ▾/▸** toggle covering both Notes and Thoughts while keeping **Edit | Preview** visible in one slim header row.
- [ ] **Waiting for owner test (phone & PC)**:
  - [ ] Slide the floating keyboard partially off the left, right, and bottom edges and confirm it stays reachable and can always be dragged back.
  - [ ] Toggle **Format ▾/▸** on Notes and Thoughts (both docked and with keyboard open) and confirm collapsed preference persists across reloads.

## Step 4 — Card Actions, Keyword Dictionary Links & Google Tasks Parity (`docs/agent/PLAN_PANGA_BUILD.md`, 2026-12-23)
- [x] Added shared `CardActionsBar.tsx` with visible **Copy**, **Edit**, **Make ▾** (**Task**, **List**, **Insights**) across Notes, Clipboard, and Thoughts, keeping originals intact and removing redundant menu entries (`ui-no-redundancy`).
- [x] **Make → List** previews editable parsed lines (one item per line) before saving with Undo; **Make → Insights** requires the user's own AI key (zero mock data), labels output as **`AI output`**, and saves as a note.
- [x] Added safe offline-lexicon keyword highlighting (`src/utils/keywordLinks.tsx`) across Notes snippets, Clipboard text, and `ThoughtReadingView`, opening `/home?tab=Vocabulary&lookup=<word>` while stamping the exact card URL so header Back returns to the same card.
- [x] Aligned `Task` schema and TaskFlow UI with Google Tasks parity: optional `dueTime`, `recurrence` (auto-spawns next uncompleted occurrence on completion), `starred` quick toggle, list assignment, and inline subtasks inside one single-screen Edit task sheet.
- [ ] **Waiting for owner test (360px phone & PC)**:
  - [ ] Confirm **Copy**, **Edit**, **Make ▾** wrap and tap comfortably at 360px on Notes, Clipboard, and Thoughts cards.
  - [ ] Tap a dotted-underlined keyword in a Note, Clip, or Thought, verify Dictionary opens pre-filled, and press Back to return to the same card.
  - [ ] Edit a task with Date + Time + Repeat + List + Star + Subtask on a single screen and tick off a repeating task to verify the next occurrence appears.
- [ ] **Next in release order:** Step 5 (Speed, install, and offline workspace checklist).

## Step 3 — Production Error and Success Messages (`docs/agent/PLAN_PANGA_BUILD.md`, 2026-12-23)
- [x] Added `src/utils/userMessages.ts` (`describeUserError`, `formatUserError`, `reportUserError`, `logTechnicalError`, `redactTechnicalText`, `formatSuccessMessage`) and `showErrorToast` in `src/components/ui.tsx`.
- [x] Removed `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_GOOGLE_CLIENT_ID` from all user-facing strings (`src/cloud/client.ts`, `src/cloud/CloudAccountCard.tsx`, `src/cloud/PeopleTab.tsx`, `src/sync/googleAuth.ts`).
- [x] Wired friendly plain-English messages (what happened, whether work is safe, what to do next) through `ErrorNote`, `Landing`, `AppShell`, `Cloud*`, `HomeMediaTab` (including stored `uploadError` cards/lightbox), `TaskListsHome`, `NotesPanel`, `HomeLinksTab`, `HomeRemindersTab`, `HomeDailyInsightsTab`, `HomeTrackRecordTab`, `ClipboardPanel`, `ListsHome`, `VocabDictionaryPanel`, `DictionarySearchTool`, `Proofread`, `CommandBox`, `ChatSheet`, `MessageActions`, `ThoughtEditorSheet`, `ThoughtTrain`, `ResourceQuickTaskModal`, `MoveToWorkspaceButton`, `WorkspaceSwitcher`, `OrbGoToSheet`, and `useGoogleDriveSync`.
- [x] Updated `TaskListsHome` add-task toast to name the result (`"Task added to Today"` / date / `TaskFlow`) with **Undo** while keeping passive saves quiet.
- [x] Completed Step 4 next.

## Step 2 — Thoughts Tab (`docs/agent/PLAN_PANGA_BUILD.md`, 2026-12-23)
- [x] Reused shared `src/components/home/NoteRichEditor.tsx` inside both `NotesPanel.tsx` and `ThoughtEditorSheet.tsx` (no duplicated file; single `ProofreadTrigger` in `ThoughtEditorSheet` header; stacked toolbar/editor layout).
- [x] Added optional `workWhenFree?: boolean` on `ThoughtEntry` (no schema bump or SQL changes; existing thoughts untouched), `"Work on this when free"` toggle on each thought card, and `"All (N)"` / `"Free now? (N)"` filter with empty state.
- [x] Sped up tab opening (`referenceRoutes.ts`, `ThoughtTrain.tsx`, `ThoughtReadingView.tsx`): deduplicated & cached `loadReferenceIndex()`, loaded it once only when visible thoughts contain links/refs, memoized `ThoughtReadingView`, rendered the newest 25 thoughts first with **Show more**, and only mounted `ThoughtEditorSheet` / lazy `ResourceLinkPickerModal` when opened.
- [x] Verified tap-a-word cursor placement after the tapped word, Bold formatting, and Preview rendering in unit tests (`thoughtEditor.test.tsx`, `thoughtsTab.test.tsx`).
- [ ] **Waiting for owner test (Galaxy A07 & PC)**:
  - [ ] Confirm Thoughts opens noticeably faster with your real list and **Show more** reveals older thoughts cleanly.
  - [ ] Capture takes one tap, existing thoughts open unchanged, and the Thought editor formatting/preview matches Notes cleanly on phone and PC.
  - [ ] Tap a word on a real phone to confirm the cursor lands right after it when the editor opens.
  - [ ] Mark a couple of thoughts with `"Work on this when free"` and verify `"Free now?"` shows them cleanly.

## Step 1 — Samsung-Style Panga Keyboard (`docs/agent/PLAN_PANGA_BUILD.md`, 2026-12-23)
- [x] Implemented Samsung Galaxy A07 layout (`src/keyboard/*`, `src/styles/panga-ui.css`, `src/components/home/NotesPanel.tsx`): toolbar (**Tools · Dev · Suggest · Settings · Mic · Float · Hide `⌄`**), 3 non-autocorrect suggestions, `1–0` number row (on by default), Dev mode coding keys (`Tab`, `Esc`, `Ctrl`, arrows, `{ } [ ] ( ) < > : ; ~ = / \ | _ & ' "`), dedicated **Save** button (saves the active file/field and closes the keyboard) and **Paste** tool in Tools, swipe gestures **on by default**, quick settings drawer, fast two-thumb multi-pointer typing, and floating/resizable mode saved per orientation.
- [x] Keep typing area visible whenever keyboard is open (`PangaKeyboard.tsx`, `keyboardInputMode.ts`, `panga-ui.css`): hides tab & workspace scrollers (`.sk-stacked-steppers`) for both Panga and native mobile keyboards, keeps `.notes-toolbar` single-row scrollable, caps `.notes-body-input` to remaining height, sets dynamic `scroll-padding`, and scrolls the exact caret line into the visible band between header and keyboard.
- [x] Saved `docs/agent/PLAN_PANGA_BUILD.md` and added Google Tasks parity target (layout and logic — what a task "has").
- [ ] **Waiting for owner test (Galaxy A07 — Chrome & installed PWA)**:
  - [ ] Confirm tab and workspace scrollers hide immediately when typing starts (with both Panga and phone keyboards) and your active line stays clearly visible above the keyboard, including in long Notes and Thoughts.
  - [ ] No overlap at 360px and 384px, docked and floating; key height, gaps, and row inset match your Samsung keyboard feel.
  - [ ] Tools **Save** saves a Note cleanly from both title and body and closes the keyboard; **Paste** inserts clipboard text cleanly.
  - [ ] **Dev** mode toggles coding keys (including `~`) cleanly and returns to Normal typing; fast two-thumb typing drops no letters; survives rotation, tab switches, and modals.
  - [ ] Floating drag, resize (min width/height floor), bottom dock snap-back, reset, and per-orientation memory behave smoothly without triggering swipe typing.
  - [ ] Eligible text fields keep native keyboard closed while email/password sign-in fields stay native; **Settings → Keyboard → Phone keyboard** restores native keyboard; 8/10 swiped words match in English and Kiswahili.
- [ ] Stage I cleanup (Drive non-media trim pending approval after two-device trial, `privacy.html`, `README.md`, `SETUP.md`, `.env.example`).
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh` CLI).

## One Account (Supabase Google), Drive Media Only & Orange Tab/Workspace Accent (`docs/agent/PLAN_AUTH_LANDING.md`, 2026-12-20)
- [x] Implemented Stages 1–7 (`Landing.tsx`, `CloudEmailAuthForm.tsx`, `CloudAccountCard.tsx`, `client.ts`, `syncEngine.ts`, `AppShell.tsx`, `AccountPanel.tsx`, `Profile.tsx`, `appRoutes.ts`, `Settings.tsx`, `theme.ts`, `AppearanceSettings.tsx`, `panga-ui.css`, `landing.css`, `README.md`, `SETUP.md`, `public/privacy.html`, `docs/agent/*`).
- [x] Closed older open questions about whether Google Drive button belongs on Landing (removed — Drive is media only) and missing Log In on Landing (replaced with Supabase **Continue with Google**).
- [ ] **Open owner decisions (`PLAN_AUTH_LANDING.md` section 3)**:
  1. **3.1 Email and password**: Currently kept under `"Other ways to sign in"` disclosure on Landing (shared `CloudEmailAuthForm.tsx`, matching `PLAN_MASTER_2026-12.md`). Confirm whether to keep or drop email/password.
  2. **3.2 Drive JSON backup**: Currently collapsed inside `<details>Optional Drive JSON backup</details>` in `AccountPanel.tsx`. Confirm whether to keep it as an optional second backup or retire it from the UI (keeping Download/Upload JSON and Drive media).
  3. **3.3 Entering Home after sign-in**: Confirm that opening the local workspace via `resumeLocalSession()` on OAuth return (while sign-in itself never calls `switchUserAccount()`) is the desired flow.
- [ ] **Manual checks (phone & desktop, light & dark themes)**:
  - [ ] Fresh browser: Landing shows **Continue Local** and **Continue with Google** (plus collapsed **Other ways to sign in**); OAuth return enters Home and offers the first-sync 3-way choice; pressing `Menu → Exit` while signed in shows `"Signed in as <email>"` + **Open Panga** + **Sign out** without looping back into Home.
  - [ ] Local-only use works with no account; Download/Upload JSON restores; `Menu → Media` connects/disconnects Google Drive (`drive.file`) without any `"Sign in"` or `"account"` wording.
  - [ ] Stage 5 two-device live autosync trial: edit on device A and verify it appears on device B without manual refresh, test offline queue and two-device conflict modal, and verify sign-out pending-changes warning.
  - [ ] Orange accent (`--color-accent-warm`): confirm tab names in scroller and workspace names render clearly in light (`#c2410c`) and dark (`#fb923c`) themes (noting light-mode hover `#ebe8fb` contrast is `4.31:1`, while page is `4.71:1` and surface is `5.18:1`), and test editing the token in **Settings → Appearance & Color Schemes**.
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh` CLI).

## Regenerate `package-lock.json` for `@supabase/supabase-js` (2026-12-19)
- [x] Regenerated `package-lock.json` (`352.2K`, `lockfileVersion: 3`, `671` resolved/integrity entries including `@supabase/supabase-js@2.120.1` and all transitive deps) and verified with `ONNXRUNTIME_NODE_INSTALL=skip npm ci --dry-run --no-audit --no-fund` (exited `0`).
- [ ] Commit and push `package-lock.json` to `main` (blocked in sandbox without `.git` or `gh`), then redeploy on Vercel.

## Scrolling Tab & Workspace Selectors (2026-12-19)
- [x] Replaced Back/Next steppers with horizontally scrollable chip rows (`ScrollSelector.tsx`) and centered modal dialogs (`ManageDialog.tsx`) for Tabs (jump list) and Workspaces (inline Rename, Archive, Delete → 30-day Recently deleted, Restore, Delete forever, New workspace, trailing `+` chip, no search box), verified with `check:stack`, `tsc -b`, `NODE_ENV=production npm run build` (`492.54 kB`), `compile_applet`, `lint_applet` (`0` errors), and `98/98` Vitest files (`515/515` tests).
- [x] Fixed mobile clipping bug where legacy `@media (max-width: 480px) { .sk-tab-wrap { max-width: 44%; } }` cut off the **Tabs** scroll row in the middle of the screen; both **Tabs** and **Workspaces** scroll tracks now span full edge-to-edge width (`layoutRegression`, `scrollAndDialog`, `screenDropdowns`: 3/3 files, 16/16 tests; `compile_applet` + `lint_applet` 0 errors).
- [ ] Phone check (`360px` Android Chrome/PWA, light/dark, reduced motion on/off):
  - [ ] Scroll Tabs and Workspaces horizontally; confirm active chip centers smoothly (instant with reduced motion), no wrap-around, and chips are easy to tap (≥44px tall).
  - [ ] Tap active Tab chip to open the jump list; tap active Workspace chip or `+` chip to open the Workspaces dialog; test closing via `×`, backdrop tap, `Escape`, and phone Back button.
  - [ ] Test inline Rename (empty / >40 chars / duplicate / Esc), Archive → Restore, Delete → confirmation counts → Recently deleted → Restore and Delete forever, and confirm `Global` / last active workspace show a short explanation instead of deleting.
- [ ] Confirm **30-day** Recently deleted retention default (and note that Share, Share as template, Import workspace/template, search, bulk-select, and Move-to-parent controls were omitted from the simplified Workspace dialog while data modules remain intact).

## Master Plan Stages A–G (Implemented) & H–I (`docs/agent/PLAN_MASTER_2026-12.md`, 2026-12-19)
- [x] **Stages A, B (B1–B3), C, D (schema, RLS & owner-confirmed checks passed), E (autosync), F (profiles & published management), G (People tab, publishing, viewer, Save, comments & reports), and Q9 Docker removal completed**.
  - Verified: `check:stack` (`336` files, `0` warnings), `tsc -b` (`0` errors), `oxlint` (`0` errors), `NODE_ENV=production npm run build` (`494.01 kB` `< 700 kB`), and `6/6` targeted Vitest files (`22/22` tests passed).
- [ ] **Remaining live / owner checks**:
  1. **Security (urgent)**: Rotate the Google OAuth client secret in Google Cloud Console and update Supabase Auth → Providers → Google (previous attachment was an OAuth credentials file; the workspace copy was deleted).
  2. Add `SUPABASE_URL` and `SUPABASE_ANON_KEY` secrets in GitHub → Settings → Secrets and variables → Actions for `.github/workflows/keepalive.yml`.
  3. Push updated `package-lock.json` and latest code to `main` so Vercel builds cleanly on commit after `e6f6643`.
  4. Two-device live trial across Stage E (autosync + offline + conflict + sign-out wipe), Stage F (profile photo/bio + unpublish + delete account), and Stage G (User A publishes → User B discovers, searches, comments, saves, reports; verify no secrets or media).
  5. Approve or decline promoting `Dockerfile` into `BANNED_FILES` inside `scripts/check-stack.mjs`.
- [ ] **Open owner decisions**:
  - [x] **Q9 (`server.ts` & `Dockerfile`)**: Approved by owner — Docker deleted, `server.ts` kept.
  - [x] **Q10 (`profiles.bio` max length)**: Confirmed **`400` characters** by owner.
- [ ] **Next stages**:
  - **Stage H**: In-app Panga keyboard (English + Kiswahili, swipe typing, suggestion strip, no autocorrect, lazy-loaded, Galaxy A07 check).
  - **Stage I**: Drive non-media trim (for owner approval after two-device trial), `privacy.html`, `README.md`, `SETUP.md`, `.env.example` cleanup.
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh` CLI).

## Fix Vercel `npm ci` Lockfile Sync & Node Version Warning (2026-12-18)
- [x] Regenerated a full `package-lock.json` (`663` resolved/integrity entries including `@fontsource/nunito@5.3.1`) from a clean temp dir and removed `"engines": { "node": ">=22" }` from `package.json` so Vercel honors Project Settings (`24.x`) instead of upgrading to `26.x`. Verified with `ONNXRUNTIME_NODE_INSTALL=skip npm ci --dry-run`.
- [ ] Commit and push `package.json` and `package-lock.json` to `main` (blocked in sandbox without `.git` or `gh`), then verify Vercel deploys cleanly on Node `24.x`.

## Remove "Overwrite Drive with local" & Pending User Clarifications (2026-12-18)
- [x] Removed `"Overwrite Drive with local"` from `DriveSyncReviewModal.tsx` when a remote backup exists, deduplicated `"Choose what to sync…"`, guarded `handlePushLocal` in `useGoogleDriveSync.ts`, wired `SyncChooserSheet` into `Landing.tsx`, updated `README.md`, and verified `compile_applet`, `lint_applet`, `NODE_ENV=production npm run build` (`481K` main bundle), and `7/7` targeted Vitest files (`43/43` tests).
- [ ] Manual browser check (`Landing`, `Settings → JSON account & backup`, `Menu → Sync`): trigger a Drive sync review with an existing remote backup (`conflict` / `remote_ahead` / `local_ahead` / `in_sync`) and confirm `"Overwrite Drive with local"` never appears, a single `"Choose what to sync…"` opens **Workspaces / Media / Exports / Versions**, and `"Save backup to Drive"` still appears when no Drive backup exists yet.
- [ ] **Title-Only Resource Cards Until Tapped (awaiting user answers before editing)**:
  1. Should initial title-only cards apply to **Links** and titled **Lists** items (and custom-titled **Clipboard** clips / **Vocabulary**?), or also **Notes** & **Media** (titles before excerpts/previews) or **Tasks** / **Reminders** metadata?
  2. When collapsed to the title, should timestamps/dates stay hidden until the card is expanded?
  3. Should untitled items (e.g., plain list items or clips with no title) keep showing their text preview directly as today?
- [ ] **People Tab & Public Workspaces Plan (blocked awaiting user approval & Cloudflare setup)**:
  - Reply `"approved"` (and answer the 5 open questions from the plan) plus run `npx wrangler login`, `npx wrangler d1 create panga-cloud`, and `npx wrangler r2 bucket create panga-templates` and paste the output to unblock Stage P1.
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`): create issue, branch, small commits, push, and PR.

## Home Tab Saved-Item Counts, Menu Sync Consolidation & Global Nunito Font (2026-12-18)
- [x] Added live saved-item counts per Home overview card (`src/data/homeTabCounts.ts`, `src/pages/PangaHome.tsx`, `src/styles/panga-ui.css`), consolidated Menu → **Data and sync** to one `Sync`/`Synced` button + auth/JSON/afresh (`src/components/AppShell.tsx`), and switched global typography to self-hosted `@fontsource/nunito` (`main.tsx`, `index.css`, `landing.css`, `panga-ui.css`, `vite.config.ts`), updating `README.md` and verifying `94/94` Vitest files (`505/505` tests), `npx tsc -b`, `npx oxlint`, and `NODE_ENV=production npm run build`.
- [ ] Manual browser check (`360px` phone & desktop, light & dark themes):
  - [ ] Open Home (`/home?tab=Home`) and confirm each saved-items card (`TaskFlow`, `Notes`, `Lists`, `Links`, `Clipboard`, `Media`, `Vocabulary`, `Daily insights`, `Track record`) displays its numeric count cleanly on the top right and updates after creating/deleting items, while `Wheel Typer` and `Settings` remain clean without counts.
  - [ ] Open **Menu → Data and sync** both signed in (synced and pending/offline) and signed out; confirm there is only one `Sync`/`Synced` button (`Synced` with `"Last backed up ..."` on its own sub-line when up to date, `Sync` + status when not synced), followed cleanly by `Sign in/out of Google`, `Upload JSON`, and `Start afresh`.
  - [ ] Confirm Nunito renders across Home, Notes, inputs/buttons, Landing, and offline PWA mode.
- [ ] **Open questions — Default Orb Presets & Scrollable `Hide Orb` (awaiting user clarification before editing)**:
  1. Which default presets (both the 3-slot static bar tools and the scrollable Orb ring actions) should come active by default?
  2. Should `Hide Orb` also sit inside the scrollable Orb ring alongside quick links/actions, or replace one of the existing ring slots (and at what position)?
  3. When `Hide Orb` hides the Orb, should `"Go to Menu → Orb to turn the Orb back on"` appear as a persistent in-app banner or a longer toast/snackbar?
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`): create issue, branch, small commits, push, and PR.

## Post-Move Pop-Up Removal (2026-12-16)
- [x] Removed post-move `"Moved to ... [Undo]"` toasts from `MoveWorkspaceModal` / `MoveMultipleWorkspacesModal` (`src/components/MoveToWorkspaceButton.tsx`) and the post-move `assistant-undo-snackbar` from `ThoughtTrain.tsx`, wired cross-workspace `withHistory(...)` + `new PangaDB(getWorkspaceDbName(workspaceId), workspaceId)` (`src/data/workspaceMove.ts`), updated `thoughtMove.test.tsx` and `multiSelect.test.tsx`, and verified `npx tsc -b`, `npx oxlint`, `NODE_ENV=production npm run build`, and `94/94` Vitest files (`503/503` tests).
- [ ] Manual browser check: move a Media file, a Note (single + bulk Select), and a Thought to another workspace and confirm no post-move pop-up toast/snackbar appears while header Undo still reverses the move cleanly.
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`): create issue, branch, small commits, push, and PR.

## Move-to-Workspace Scroll & Background Lock (2026-12-16)
- [x] Fixed `ThoughtTrain` move-to-workspace picker (`ThoughtTrain.tsx`), `MoveWorkspaceModal` / `MoveMultipleWorkspacesModal` (`MoveToWorkspaceButton.tsx`), `BottomPanel` (`AddFabAndPanel.tsx`), and modal/list CSS (`panga-ui.css`, `index.css`, `modalScrollLock.ts`), verified with `94/94` Vitest files (`503/503` tests), `npx tsc -b`, `npx oxlint`, and `NODE_ENV=production npm run build`.
- [ ] Manual browser check (`360px` Android Chrome/PWA & desktop, >10 workspaces):
  - [ ] Open **Thoughts** → **Move**, scroll through the workspace list, swipe past top/bottom and on the modal backdrop/header, and confirm only the workspace list scrolls while `.thought-list` and the underlying screen stay still (also verify Escape & backdrop tap close only Move).
  - [ ] Open **Move** across **TaskFlow**, **Lists**, **Links**, **Notes**, **Reminders**, **Clipboard**, **Media**, **Vocabulary**, and **Track record** (single + bulk multi-select), including nested `BottomPanel` → **Move to another workspace…** in Notes & Links, and confirm smooth scrolling with zero background scroll bleed.
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`): create issue, branch, small commits, push, and PR.

## Centered Workspace Title, "Workspaces" Selector & Expanded Thought Grammar & Spelling (2026-12-16)
- [x] Implemented centered `.sk-page-title-workspace` inside `.sk-page-title-row`, renamed compact `<WorkspaceSwitcher compact />` to `"Workspaces"`, added `<ProofreadTrigger />` (`Grammar & Spelling`) inside `ThoughtEditorSheet` above `.thought-editor-backdrop` (`z-index: 158`), and verified full build (`npx tsc -b`, `npx oxlint`, `npm run build`, and `94/94` Vitest files / `501/501` tests passing).
- [ ] Manual browser check (`360px` mobile & desktop, light/dark, Large controls on/off):
  - [ ] Confirm `"Tabs"` + `"Workspaces"` sit cleanly in `.sk-section-row`, and `.sk-page-title-workspace` centers between the tab label (`Notes`, `Links`, `TaskFlow`, etc.) and `Pencil` without overflowing long nested workspace names (`Parent / Child`).
  - [ ] Confirm **Settings**, **Profile**, and **Wheel Typer** omit the centered workspace title and `"Workspaces"` dropdown cleanly.
  - [ ] Open **Thoughts** → **Expand** (or tap a thought to **Edit**), tap **Grammar & Spelling**, confirm the modal opens cleanly above the Thought Editor (including keyboard/Escape handling and applying fixes back into the editor).
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`): create issue, branch, small commits, push, and PR.

## Header Back Button & CLI Push Follow-up (2026-12-16)
- [x] Verified header Back button (`placeHistory.ts`, `AppShell.tsx`), removed `.sk-header-section-link` `-6px` overlap when `.sk-header-back-btn` is visible (`src/styles/panga-ui.css`), and added an explicit `Notes → Links → Back → Notes` test (`AppShell.test.tsx`).
- [ ] Manual browser check: open **Notes**, switch to **Links** via **Tabs**, confirm `<` appears left of **Panga** with `"Back to Notes"`, and click it to jump straight back to **Notes** (also check `360px` width).
- [ ] **CLI push blocked / failing**: share the exact `git push` error output from your terminal so we can diagnose it (sandbox lacks `.git` / `gh`).

## Instant Background Sync, Always Open on Home & Editable Orb Menu (`docs/agent/PLAN_INSTANT_SYNC.md` / `PLAN_ASSISTANT_ORB.md` Phase 1E, 2026-12-16)
- [x] Saved plan to `docs/agent/PLAN_INSTANT_SYNC.md`, inserted Phase 1E cross-reference into `docs/agent/PLAN_ASSISTANT_ORB.md`, and recorded rules in `docs/agent/USER_RULES.md`.
- [x] **Run the checks & mount session edits**: `npx tsc -b`, `npx oxlint`, `NODE_ENV=production npm run build`, and full Vitest suite (`94/94` files, `498/498` tests passing after fixing `OrbRingEditor.tsx`, `OrbRemoteRing.tsx`, and `remoteApply.test.tsx`).
- [ ] **Stage E1/E2/E4 (blocked)**: approve restore points (separate small IndexedDB database, last 3, no media blobs, size cap to confirm) and answer **Q2** (silent merge of non-overlapping changes; proposed: yes).
- [ ] **Device checks on the Galaxy A07**: B7 long-task numbers, H.7 launch URL (`/home?tab=Home`), I.8 Orb ring order (`Menu → Settings → Orb` and `/customize`).
- [ ] **Two devices**: type in a note on one while editing the same note on the other; expect **Conflict**, with both texts kept.
- [ ] Confirm the defaults the built code follows: Q1 (apply when idle), Q3 (no server), Q5 (search keeps its target), Q6 (ring editor in both places), Q7 (no Tabs in the ring).
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`): create issue, branch, small commits, PR.

## Tab Titles Distinct From Filter Labels & Reliable "Define with AI" (`docs/agent/PLAN_AI_DEFINE_FIX.md`, 2026-12-15)
- [x] Kept root `pageTitle` as `"Links"`, `"Notes"`, `"Reminders"`, `"Media"`, and `"Track record"` across filter views (moving open-folder subtitle into `pageSubtitle`), and implemented `gateway.ts` `define` validation + `600`-token budget + clean incomplete-reply errors + pending queue skip-on-incomplete.
- [ ] Manual browser check: open **Links**, **Notes**, **Reminders**, **Media**, and **Track record**, switch filter pills (`Folders`, `Images`, `Today`, `Overview`, etc.), and confirm the screen `<h1>` remains the tab name; trigger **Define with AI** on a free-tier provider and verify clean meaning/incomplete error handling and `/api/apps/vocab/define`.
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`).

## Resource Quick Tasks, GitHub Offline Dictionaries & Selective Sync (`docs/agent/PLAN_QUICKTASK_DICT_SYNC.md`, 2026-12-15)
- [x] **Resource-Level Quick Task Replacement (`ResourceQuickTaskModal.tsx`, `resourceQuickTask.ts`)**: Erased standalone Quick Task sheet/header/Orb/`Alt+Q`/Settings and added `Quick task` directly on Thoughts (`ThoughtTrain` + `ThoughtStream`), Notes (card `⋯` menu + open Note editor with highlighted text support), Clipboard, Links, Lists, Media, Reminders, and Vocabulary (`ResourceQuickTaskModal` lazy-loaded; `compile_applet`, `lint_applet`, `phase4BundleSize`, and targeted Vitest green).
- [x] **Offline Dictionaries — GitHub Turnkey Flow (`PangaDictDB`, Worker Installer, UI, `/dictionary-licences.html`, `.github/workflows/build-dict-packs.yml`, `tools/dict-build/`)**: Switched default catalog to `https://raw.githubusercontent.com/Musaamanipeace/panga-app/dict-packs` with zero env keys or Hugging Face setup required.
- [x] **Phase 5a & Phase 5b — Selective Sync, Media/Exports Picker & Drive Versions (`selection.ts`, `driveRevisions.ts`, `SyncChooserSheet.tsx`)**: Implemented and verified.
- [ ] **GitHub 1-Click Offline Dictionary Pack Publish (Owner Action — No Env Keys Needed)**:
  - [ ] Push these changes to `Musaamanipeace/panga-app` on GitHub.
  - [ ] Open the repo on GitHub → **Actions** tab → **Build Offline Dictionary Packs** → **Run workflow** (uses GitHub's built-in `GITHUB_TOKEN` to build and publish `catalog.json` + chunks to the orphan `dict-packs` branch).
  - [ ] Open Panga → **Vocabulary → Get offline dictionaries** (or **Settings → Offline dictionaries**) and click **Download**; verify offline lookups and pause/resume/cancel.
- [ ] **Manual Browser & Two-Device Checklist**:
  - [ ] Resource Quick task (`360px` phone & desktop, light & dark, Large controls): trigger **Quick task** from **Thoughts** (`Thought train` & Home capture), **Notes** (card `⋯` menu + open Note editor with and without highlighted text), and other resources (**Clipboard**, **Links**, **Lists**, **Media**, **Reminders**, **Vocabulary**); test workspace/list selection, inline **+ New list…**, quiet save, and single-step **Undo**.
  - [ ] Thoughts drawer mobile check (`360px` phone with voice dictation active): open **Thoughts**, confirm the `"×"` button sits right next to `Thought train` and does not overlap the floating microphone icon (`.voice-fab`) both in normal and `Main` global workspace filter modes.
  - [ ] App Menu check (`360px` phone & desktop): open **Menu** and confirm the Navigate group contains only **Settings** (no **Extract link to clipboard** or **Shortcuts** option, and no **Keyboard shortcuts** popover or `Ctrl+K` badge on Search), while screen action menus (`Pencil`) still extract links normally.
  - [ ] Offline Dictionaries (`360px` phone & desktop): after running the GitHub Action once, open **Vocabulary → Get offline dictionaries** and **Settings → Offline dictionaries**, install a pack, turn off network, verify Vocabulary & Assistant `define <word>` lookups, domain filter chips, `/dictionary-licences.html`, and verify JSON export excludes `PangaDictDB`.
  - [ ] Phases 5a–5b (two physical devices with real Google Drive account): Open **Choose what to sync…** from Sync Review / Settings; exclude one workspace on Device A (**Remove from this device**), edit another workspace and sync, verify Device B still receives the excluded workspace unchanged; mark a media item **Keep on Drive only** and check offline error message; list & download an export from `panga/exports/`; preview and restore an older Drive revision (Merge & Replace) and pin a revision.
- [ ] **Phase 5c — Split Per-Workspace Drive Files (`panga/index.json` + `panga/ws/<id>.json`) (GATED)**: Do **NOT** implement until Phase 5b has been exercised across two physical devices without data loss and confirmed needed for large multi-workspace backup size/latency.
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`): create issue, branch, small commits, push, and open PR.

## Header Back Button & Unified AI Gateway (`docs/agent/PLAN_AI_AND_BACK.md`, 2026-12-14)
- [x] Parts A & B0–B7 implemented and tested (`placeHistory.ts`, `AppShell.tsx`, `providers.ts`, `settings.ts`, `accountSettings.ts`, `server.ts`, `gateway.ts`, `chat.ts`, `toolRegistry.ts`, `agent.ts`, callers/banners, `Settings.tsx`, and Vitest suites).
- [ ] Manual browser check (`360px` phone & desktop):
  - [ ] Navigate `Vocabulary → Settings → Back → Vocabulary` and confirm header fits cleanly at `360px` with `Back to Vocabulary` tooltip/label.
  - [ ] Confirm `Settings → AI assistant` renders `"Use my other keys when one is busy"` (default unchecked), Gemini free-tier privacy notice, per-configured-provider Model picker (`Auto (recommended)` + live Load models + `Use Auto`), and Today's AI usage & cooldowns.
  - [ ] Trigger a live countdown (`429`) or missing model error in Chat / Proofread / Vocabulary / Insights and confirm live countdown text and clickable `"Choose model"` link to `/settings?section=ai`.
- [ ] Git / PR follow-up (blocked in sandbox — `/app/applet` has no `.git` directory and `gh` CLI is absent): create one issue, branch, small commit series, and PR per part (`A`, `B1`, `B2+B4`, `B3`, `B5`, `B7`) from local clone.

## Menu Fix, Quiet Saves, Unified Undo/Redo, Instant Deletes, Local Profile & Landing Update (2026-12-14)
- [x] Stage 1–7 implemented and verified with production build + 83/83 Vitest files (439/439 tests).
- [ ] Manual browser screenshot checklist (owner's devices — `360px` phone, `768px` tablet, desktop; light & dark themes; Large controls off & on):
  - [ ] Menu popover: top Profile header row, 4 grouped sections (**Navigate**, **Data and sync**, **App**, **Account**), wrapping labels, right-aligned status values, scrollable on short viewports, no clipped/overlapping text or stray dividers.
  - [ ] Quiet saves: saving thoughts, notes, tasks, clips, reminders, links, and vocabulary shows no toast pop-up while error/info toasts and inline `Saving…`/`Saved` button labels still appear.
  - [ ] Quick actions & Undo/Redo: toggle **Menu → Quick actions → Show undo and redo**, verify Undo/Redo buttons beside `WorkspaceSwitcher`, hover tooltips (`Undo: …` / `Redo: …`), and `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` outside inputs.
  - [ ] Instant deletes: delete items and a test workspace with no confirmation dialog or delete toast, then press Undo to restore them immediately.
  - [ ] Local Profile (`/profile`): open from Menu top row, upload a photo (confirm SVG rejected & photo cropped to square), edit display name + 200-grapheme plain-text bio, verify no "Public" workspace toggle, and verify JSON backup/Drive sync preserves profile.
  - [ ] Landing page: confirm updated feature copy matches light-green + sunset-orange/purple aesthetic with no pricing.
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`): create issue, branch, small commits per stage, push, and open PR.

## User Accounts & Template Sharing (`docs/agent/PLAN_ACCOUNTS_SHARING.md`) + Hide Orb (2026-12-14)
- [x] Stage 1: Protected `pending` and `error` media blobs from cache eviction across all workspace DBs (`src/data/media.ts`, `src/data/globalWorkspace.ts`, `src/data/__tests__/media.test.ts`).
- [x] Stage 2: Strict allow-list `.panga-template.zip` export/import (`src/data/templateBundle.ts`, `src/data/workspaceShare.ts`, `src/components/WorkspaceSwitcher.tsx`, `src/data/__tests__/templateBundle.test.tsx`).
- [x] Scrollable Orb menu `Hide Orb` option (`src/components/orb/orbPrefs.ts`, `remoteItems.ts`, `OrbRemoteRing.tsx`, `Orb.tsx`, `orbRemote.test.tsx`).
- [ ] **Stage 3 Owner Setup (BLOCKED — waiting on owner commands/output)**:
  1. Run in your terminal with Node/npm:
     ```bash
     npx wrangler login
     npx wrangler d1 create panga-cloud
     npx wrangler r2 bucket create panga-templates
     ```
  2. Share the `database_id` from `d1 create` (and your Cloudflare Worker subdomain / `workers.dev` host), and confirm whether Cloudflare R2 asked for a payment card and if you were able to add one (per plan: if you cannot add a card for R2, stop Stages 3–4 here).
- [ ] Stage 3 (after owner setup): Implement `cloud/` Worker (`users`, `sessions`, `templates`, `reports`), Google ID token verification, `__Host-panga_session` cookie + Origin guard, `/api/cloud/*` proxies in `vercel.json` & `server.ts`, CSP `style-src` update, Settings Account section, and Stage 3 tests.
- [ ] Stage 4: Template publish/read/file/update/delete/report Worker endpoints, `/t/:id` preview + "Add to my workspaces" route, "My templates" list, rate limiting, and Stage 4 tests.
- [ ] Stage 5: Update `public/privacy.html`, `README.md`, `SETUP.md`, and `.env.example`, and run end-to-end two-account cross-device check.
- [ ] Manual browser check: test `"Share as template"` preview & `.panga-template.zip` import with reminder start-date picker, and scroll the Orb remote ring to tap `"Hide Orb"` then restore via **Menu → Orb: Hidden**.
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`): create issue, branch, small commits, push, and open PR per stage.

## Full-Width Resource Cards (`docs/agent/PLAN_CARD_LAYOUT.md`, Option A — 2026-12-14)
- [x] Steps 1–6 implemented (`panga-ui.css`, `SkeletonCard.tsx`, `HomeMediaTab.tsx`, `VocabDictionaryPanel.tsx`, `ThoughtStream.tsx`) plus Section 3C `360px` `.ref-picker-item-meta` wrap fix and Vitest checks (`pangaUiSkeleton.test.tsx`, `HomeMediaTab.test.tsx`).
- [ ] Manual browser check (`360px` mobile & desktop width, light & dark themes, Large controls off & on — jsdom cannot verify visual layout):
  - [ ] Task with a subtask toggle: nothing crosses the card edge
  - [ ] Nested subtask two levels deep
  - [ ] Select mode in Tasks, Notes and Media
  - [ ] Long URL (Links), multi-line clip, long list item
  - [ ] Image, audio and text media cards
  - [ ] Thought, search result, vocabulary entry
  - [ ] `⋯` menu still opens next to its button
- [ ] Git / PR follow-up (blocked in sandbox without `.git` or `gh`): commit each step locally, push branch, and open PR closing the issue.

## Template Removal & Menu Orb Toggle (2026-12-13)
- [x] Removed starter workspace/folder templates (`workspaceTemplates.ts`, `WorkspaceTemplateId`, `templateId`), swapped Landing preview labels to `Work` / `Personal` / `Study`, and added safe cleanup (`removeUntouchedLegacyTemplates`) preserving user-modified workspaces/items.
- [x] Replaced the Menu `Wheel Typer window` item in `AppShell.tsx` with a persistent `Orb: Shown` / `Orb: Hidden` toggle (`OrbPrefs.hidden`), cleanly unmounting `OrbContent` when hidden.
- [ ] Manual browser check: verify existing starter template workspaces clean up only when untouched on reload, and verify Menu `Orb: Shown` / `Orb: Hidden` toggles the floating Orb live and across reloads.

## Per-Workspace Vocabulary Logs (2026-12-13)
- [x] Moved `vocabEntries` to per-workspace `PangaDB` (`version(19)`) with idempotent legacy migration to `Main`, snapshot/Drive sync support, and cross-workspace Move (`kind: "vocab"`), keeping `accountDb.dictionaryCache` account-shared.
- [x] Enabled `WorkspaceSwitcher` and `Main (Global)` grouped view + target workspace selector in `HomeVocabularyTab` / `VocabDictionaryPanel`, plus per-workspace Global Search, Reference Routes, Offline Spellchecker, and AI Agent support.
- [ ] Manual browser check: verify saving vocabulary to a specific workspace from `Main (Global)` mode, clicking `"Open workspace"` to isolate logs, and batch-moving vocabulary entries between workspaces.

## Top-Left `Tabs` Selector (No Underline) & PNG Installed App Icons (2026-12-13)
- [x] Updated `TabSelector` (`src/components/skeleton/TabSelector.tsx`, `src/styles/panga-ui.css`) to show `"Tabs"` cleanly with no underline.
- [x] Generated PNG installed app icons (`public/icons/icon-192.png`, `public/icons/icon-512.png`, `public/icons/icon-512-maskable.png`, `public/apple-touch-icon.png`) from the hooded warrior logo and wired them into `index.html`, `vite.config.ts`, and `scripts/build-wheel-extension.mjs`.
- [ ] Manual device check: verify the installed PWA home-screen / taskbar / iOS Home Screen icon and the `"Tabs"` dropdown spacing on a phone and desktop browser.
- No further code changes identified as of 2026-12-13.

## SVG Panga Logo, Orange-Purple Landing Palette, Light-Theme Purple+Orange Splash & Wheel Typer Cursor Scrollers (2026-12-13)
- [x] Wired `/public/assets/panga-logo.svg` via `<PangaLogo />` into Landing, boot screen, and `AppShell` header.
- [x] Styled `"Panga"` text on Landing in light green (`#86efac`), blended sunset-orange and purple typography across Landing, added sunset-orange background hints throughout light/dark modes, and updated Light theme purple buttons/components (`theme.ts` + `panga-ui.css`) to deep purple with a splash of sunset orange.
- [x] Added left/right **Cursor** position scrollers (`Scroll cursor left` / `Scroll cursor right`) to `WheelTyperPanel`, `OrbWheelTyper`, `src/wheel/core.ts`, `useWheelTyper.ts`, and the browser extension (`content.ts` + `targetBridge.ts`), backed by Vitest coverage.
- [ ] Live browser visual check on desktop and mobile phone: verify `/assets/panga-logo.svg` crest contrast, Landing orange-purple gradient legibility, Light-theme deep-purple + sunset-orange buttons/components, and hold-to-repeat Cursor scrollers across Wheel Typer tab, Orb Wheel dock, and packaged Chrome/Firefox extensions.
- No further code changes identified as of 2026-12-13.

## Header Thoughts & ThoughtTrain Lazy Mounting (2026-12-13)
- [x] Shared `openThoughts` callback in `src/components/AppShell.tsx` sets both `thoughtsOpened` and `thoughtsOpen` so clicking header **Thoughts** lazy-mounts and opens `ThoughtTrain` just like `panga-open-thoughts`, backed by header + Orb regression tests in `AppShell.test.tsx`.

## Configurable Orb static bar tools (2026-12-13)
- [x] Added `staticTools` (`0–3` tools, default `["search", "tabs"]`, `MAX_STATIC_TOOLS = 3`) in `orbPrefs.ts` & `remoteItems.ts`, an interactive tool picker (`Orb static bar tools (N / 3)`) in `Settings → Orb` (`OrbSettings.tsx`) supporting add, remove, change/swap, reorder, and reset, and dynamic `.pg-orb-compose-bar` rendering in `Orb.tsx` (`panga-ui.css`, `orbEnhancements.test.tsx`).
- [ ] Live phone/browser check: verify `Settings → Orb → Orb static bar tools` and a 3-button compose bar (+ Mic + Type) on a `360px` phone viewport.

## Reminders upgrade & Google Calendar (.ics) import plan (6 sequential stages, brief v2)
- [x] Stage 1: Account-level cross-workspace reminders store (`src/data/accountDb.ts`, data layer, migration, snapshots, tests)
- [x] Stage 2: Views, plain/timed reminders, tick-to-delete/advance and repeats (`src/data/recurrence.ts`, `accountDb.ts` v2, `reminders.ts`, `HomeRemindersTab.tsx`, tests)
- [x] Stage 3: In-app timed alert banner, scheduler & notification settings (`src/data/reminders.ts`, `src/components/alerts/ReminderAlertBanner.tsx`, `src/components/settings/NotificationSetup.tsx`, `AppShell`, `Settings`)
- [x] Stage 4 & Stage 5: Pure RFC 5545 `.ics` parser & `.ics`/`.zip` multi-file import (`src/data/icsImport.ts` via `fflate`, `HomeRemindersTab.tsx`)
- [x] Stage 6: Workspace templates, parent/subworkspaces, `Main (Global)` move prompt, Notes default open editor + draft persistence, 5-item Thought history + copy, global cross-workspace search, Media tab (Drive routes + local LRU cache), quiet Drive auto-sync, tests & agent docs

## Landing redesign & Home tab consolidation (2026-12-13)
- [x] Removed separate Panga apps suite (`/apps`, Greengo, Sus-app, Offended UI/menus/search/Orb/shortcuts/Landing copy) and promoted Vocabulary (`/home?tab=Vocabulary`) and Wheel Typer (`/home?tab=Wheel%20Typer`) into native Home tabs while preserving Wheel Typer inside the Orb Type Assistant and `/wheel` window.
- [x] Moved every tab's `+` add button inline into `SectionShell`'s `.sk-page-title-row` directly beside the page title (same row as Pencil, to its left, outside `TabSelector`).
- [ ] Open the deployed `/` and `/home` tabs on a phone and a desktop to visually check the landing page and inline title-row `+` button alignment.
- [ ] Decide: the boot splash in `App.tsx` still uses the old indigo look (green `Panga`, orange tagline); restyle it to match the new landing?
- [ ] Decide: the mock shows `Log In` and `Local Data Encryption`. Neither exists on the landing (no login route; no encryption of local data found in `src`), so both were left out.
- [ ] Decide: should the Google Drive button stay on the landing given the earlier rule to remove Drive and that Google Cloud setup is not possible for the owner?

## Wheel Typer, Add Button Fix, Subtask Icon & Resource Date/Time (2026-12-12)
- [x] Static Orb Global Search & Tabs icons in default bar (Search opens without summoning keyboard; Tabs opens `OrbTabsSheet` for Home tabs & Panga apps).
- [x] Wheel Typer `Wheel speed` control (`1%` Ultra slow – `100%` Fast, persisted per account, normalized delta accumulation + cooldown, hidden on touch-only devices).
- [x] Wheel Typer physical left/right scroller icon buttons flanking the character wheel (click/tap to step, press-and-hold auto-scroll paced by wheel speed).
- [x] Orb typing assistant `Wheel` option launching Wheel Typer directly in the active text box (`OrbWheelTyper.tsx`).
- [x] Installable Chrome & Firefox MV3 Wheel Typer browser extension packages (`public/extensions/panga-wheel-typer-{chrome,firefox}.zip`) and in-app install guide (`WheelExtensionModal.tsx` from Wheel Typer & Install Settings).
- [x] Global `+` Add button (`AddFab`) & `BulkActionBar` `document.body` portal fix, `.page`/`.tab-panel` `backwards` animation fill, hardened `ListsHome` add flow, `PangaApps` `SectionShell.viewBar`, and `HomeRemindersTab` `openAddNonce` fix.
- [x] Inline Add subtask icon (`IconSubtask`) on every task card across Tasks, Calendar, and Priority views (no duplicate in 3-dot overflow menu).
- [x] Arrange resources newest-first by date & time and display formatted date & time across Notes, Links, Lists, Clipboard, Media, Tasks, and `ResourceLinkPickerModal`.
- [ ] Hand-check on a real mouse/trackpad & desktop Chrome/Firefox: load the downloaded Wheel Typer Chrome/Firefox extension ZIPs on external sites (`chrome://extensions` / `about:debugging#/runtime/this-firefox`), verify `Alt+Shift+W`, left/right scroller arrows, speed slider, and English/Kiswahili predictions; optionally publish to Chrome Web Store / Firefox Add-ons and set `VITE_WHEEL_CHROME_STORE_URL` / `VITE_WHEEL_FIREFOX_ADDON_URL`.
- [ ] Open: is the deployment or repo public or commercial? Part of the word data is non-commercial (`src/wheel/data/SOURCES.md`).
- Suggestions (not approved): trackpad mode.

## Next up (2026-12-11)
- [ ] Thought titles: optional `title` on `ThoughtEntry` (not indexed, no Dexie bump), auto from first line, editable in `ThoughtEditorSheet`; also carry through workspace-scoped saves, snapshot/sync and export.
- [ ] Thought Copy popup: system clipboard / Panga clipboard (`addClip`) / Notes (pick workspace + folder first; new note or append to existing).
- [ ] Media tab reorganisation (needs the user's description of what feels disorganised) and add-choice sheet for Reminders and Tasks.
- [ ] Live browser visual check on a 360px phone width: quick-icon row on long titles, view switcher bar under the section row, add button, and bulk bar spacing.

## Latest completed work (2026-12-11)
- [x] **Instant New Folder Upon Moving Resources/Folders & Green Landing `Panga` Text (`MoveNewFolderForm.tsx`, `globalWorkspace.ts`, `FolderTree.tsx`, `NotesPanel.tsx`, `HomeLinksTab.tsx`, `HomeRemindersTab.tsx`, `panga-ui.css`, `moveNewFolder.test.tsx`, `Landing.test.tsx`)**: Enabled immediate `"Create & move"` folder creation inside single, bulk, and folder Move dialogs (including empty-folder states), added cycle-guarded folder moving across **Notes**, **Links**, and **Reminders**, and colored Landing `"Panga"` text `#4ade80` green (`69/69` Vitest files, `370/370` tests, `tsc -b`, `oxlint`, `npm run build` green).
- [x] **Separate `Lists` Tab (`Alt+U`) & Global Search Discovery (`shortcuts.ts`, `appRoutes.ts`, `PangaHome.tsx`, `NotesPanel.tsx`, `ListsHome.tsx`, `search.ts`, `GlobalSearch.tsx`, `referenceRoutes.ts`, `routeLinkExtractor.ts`, `OrbGoToSheet.tsx`, `OrbContextSheet.tsx`)**: Promoted `Lists` out of `Notes` into its own top-level Home tab (`/home?tab=Lists`), redirected legacy `?tab=Notes&view=lists` routes, and ensured the `Lists` tab, saved lists, and list entries are searchable in Global Search (`68/68` Vitest files, `366/366` tests, `tsc -b`, `oxlint`, `npm run build` green).
- [x] **Redesign Landing Page (`Landing.tsx`, `SkeletonIcons.tsx`, `App.tsx`, `index.css`, `panga-ui.css`, `Landing.test.tsx`)**: Removed the white middle card background in favor of a uniform fading indigo background, enlarged `.landing-tagline` in orange, replaced the `"P"` mark text with `"Panga"` alongside `IconMachete`, and removed the duplicate `<h1>` heading (`ui-no-redundancy`).
- [x] **Fix Overlapping Filter Bar & Full-Bleed Top Chrome (`SectionShell.tsx`, `TaskListsHome.tsx`, `HomeRemindersTab.tsx`, `HomeLinksTab.tsx`, `NotesPanel.tsx`, `HomeMediaTab.tsx`, `HomeTrackRecordTab.tsx`, `panga-ui.css`, `layoutRegression.test.tsx`, `pangaUiSkeleton.test.tsx`)**: Added `viewBar` to `SectionShell` rendering `.sk-section-row` + `<BottomNavBar />` inside sticky full-bleed `.sk-section-top` (`width: 100vw; margin-inline: calc(50% - 50vw); background: var(--color-chrome);`) above `.sk-page-title-row` in normal flow, removing the brittle `top: 104px` / `margin-bottom: 48px` offset so the filter bar sits directly below the tab/workspace strip without overlapping titles or leaving side gaps (`67/67` Vitest files, `363/363` tests, `tsc -b`, `oxlint`, `npm run build` green).
- [x] **Move Actionable Sync Button Next to `Panga` in Header (`AppShell.tsx`, `SectionShell.tsx`, `panga-ui.css`, `AppShell.test.tsx`, `PangaHome.test.tsx`, `screenDropdowns.test.tsx`, `layoutRegression.test.tsx`)**: Moved `.pg-connection-status.sk-header-sync` into `.sk-header-brand` beside `Panga` in `AppShell`, removed `.sk-section-sync` / `.sk-section-left` from `SectionShell` (`ui-no-redundancy`), and tuned `360px` header and `.sk-tab-wrap` spacing (`67/67` Vitest files, `363/363` tests, `tsc -b`, `oxlint`, `npm run build` green).
- [x] **Galaxy A07 Phone Layout, `/apps` Tab Switching & Single Orb Mic (`orbHostState.ts`, `Orb.tsx`, `orbScreenMap.ts`, `VoiceProvider.tsx`, `SelectionCopy.tsx`, `TabSelector.tsx`, `panga-ui.css`)**: Eliminated the duplicate global `.voice-fab` overlapping top-left `Save` buttons via synchronous ref-counted `orbHostState` hosting so only the Orb compose Mic pill + Chat composer Mic remain, updated `measureOrbVerticalBounds` and `getViewportSegmentBand` for the top-docked 48px `.sk-bottom-bar` so the Orb never pins into the top header, enabled `TabSelector` on `/apps` to switch across `"Home"` and all 4 Panga apps (`Greengo`, `Sus-app`, `Vocabulary & Dictionary`, `Offended`), and fixed 360px centering of `.workspace-menu`, `large-controls` / `remote-only` top-bar spacing, `.sk-bottom-tab` sizing, `.thought-editor-header`, and `.pa-form-row` wrapping. Verified via `tsc -b`, `oxlint`, all `67/67` Vitest files (`362/362` tests), and `npm run build`.

## Completed work (2026-12-08)
- [x] **Preserve Dropdowns, Edit Pop-Ups & Collapsible Top Layers on Orb `This screen` + `×` Close Safeguards (`TabSelector`, `WorkspaceSwitcher`, `AppShell`, `CardActionMenu`, `ShortcutsBar`, `InstallButton`, `Proofread`, `MoveToWorkspaceButton`, `ResourceLinkPickerModal`, `ui`, `ThoughtTrain`, `DriveSyncReviewModal`, `OrbRemoteRing`, `OrbQuickLinksSheet`, `VocabDictionaryPanel`, `orbScreenMap`)**: Exempted `this_screen` from `panga-close-overlays` across top-bar dropdowns/popovers, added `touchstart` + `isOrbUiTarget` backdrop/outside-press guards and ring focus preservation, added `modal-close-x` `"×"` collapse buttons across all missing dropdowns/dialogs/sub-panels, mapped `.drive-review-dialog`, `.rem-alert-banner`, `.global-prompt-banner`, `.sk-card-menu`, and sub-bars in `orbScreenMap.ts`, and verified `66/66` test files (`350/350` tests), `tsc -b`, `oxlint`, and `npm run build` green.
- [x] **Actionable Sync Status Beside `TabSelector` (`SectionShell`, `PangaHome`, `panga-ui.css`)**: Placed live `.pg-connection-status.sk-section-sync` directly beside `<TabSelector />` in `.sk-section-left` and removed the duplicate bottom Sync `SkeletonCard` from `/home?tab=Home`.
- [x] **Pop-Up Editors with Orb Type Assist, Universal App/Tab/Settings Linking, Extract Link to Clipboard & Clipboard Titles (`appRoutes.ts`, `referenceRoutes.ts`, `search.ts`, `shortcuts.ts`, `clips.ts`, `ClipboardPanel.tsx`, `ResourceLinkPickerModal.tsx`, `GlobalSearch.tsx`, `Orb.tsx`, `TabSelector.tsx`, `panga-ui.css`)**: Kept `BottomPanel` / pop-up editors open above backdrops (`--z-floating: 150`, `.ref-picker-backdrop: 158`, `isOrbUiTarget` dismiss guards, focus/typing-bar restoration after link insertion), indexed all Panga apps (`Greengo`, `Sus-app`, `Vocabulary & Dictionary`, `Offended`) & their saved items, Home tabs/views, Settings sections (`?section=<id>`), Customize Orb, folders, and Clipboard clips (`?clip=<id>`) across Search, Shortcuts, and Insert Link, added **To clip** / **Extract link to clipboard** and custom editable Clipboard item titles + `"Open link"` card action, and fixed `TabSelector` router-less test rendering (`66/66` test files, `348/348` tests, `tsc -b`, `oxlint`, `npm run build` green).
- [x] **Dropdowns over tab screens, title tab selector, sticky Orb "This screen", Daily insights CI test fix** (verified cleanly in full suite above).

## Completed work (2026-12-07)
- [x] **Multi-Select Management, Mass Delete & Mass Move Across TaskFlow and All Tabs (`useMultiSelect`, `BulkActionBar`, `MoveMultipleWorkspacesModal`)**: Added uncluttered Pencil-menu (`Select` / `Done selecting`) + card-menu (`Select multiple`) + long-press multi-select across `TaskListsHome` (lists, `TaskTree` with subtask dedup, All tasks, Priority, Calendar, Archived), `HomeRemindersTab` (batch Undo + repeating delete warn), `ListsHome`, `HomeLinksTab`, `NotesPanel`, `ClipboardPanel`, `HomeMediaTab`, `HomeTrackRecordTab`, `VocabDictionaryPanel`, and `OffendedPanel`, including cross-workspace batch moves (`moveItemsToWorkspace` with 6s Undo) and intra-workspace folder/list moves (`64/64` test files, `333/333` tests, `tsc -b`, `oxlint`, `npm run build` green).
- [x] **Free-Floating Orb, Single Scrolled-Segment This Screen, Horizontal Type Assist Bar, Remote Quick Links Add & Mic Deduplication**: Parked the Orb free-floating anywhere inside safe viewport bounds (`xFraction` + soft idle dim `.pg-orb-tucked-soft`), rendered strictly one green highlight in `This screen` snapped initially to visible buttons/toggles/inputs in the scrolled viewport segment (excluding `.ref-inline-link`), restored the original horizontal Type assist bar (`.pg-orb-typing-strip`, removing the circular typing ring), added `Paste link` / manual URL / searchable Panga target pinning & inline removal inside `OrbQuickLinksSheet`, and removed duplicate Mic actions from the Orb ring and typing ring (`62/62` test files, `321/321` tests, `tsc -b`, `oxlint`, `npm run build` green).

## Previously completed work (2026-12-06)
- [x] **Bottom ~45% Height Cap on Go to & This screen (`OrbGoToSheet`, `OrbContextSheet`, `panga-ui.css`)**: Added `.pg-orb-sheet-half` (`max-height: min(calc(45% - 12px), calc(45dvh - 12px))` + `min-height: 0` scrollable `.pg-orb-sheet-body` and compact header/footer padding) so **Go to** and **This screen** stay within the bottom ~45% of the screen (`62/62` test files, `321/321` tests, `tsc -b`, `oxlint`, `npm run build` green).
- [x] **Green Execute, Bottom-Back Sub-Sheets & Forward/Back Ring Selection (Replacing Orb Pages)**: Removed the Page 1 / Page 2 split (`1/2` pager) and single `↻` Rotate selector in favor of a unified `remoteItems` carousel (`MAX_VISIBLE_RING_ITEMS = 6`, migrating legacy `remotePage2Items` on load) paired with adjacent **Back (`‹`)** and **Forward (`›`)** thumb buttons, green **Execute (`✓`)** beside the Orb, green middle-focus highlight across ring & Typing Assistant actions, unified drag-and-drop on `/customize`, and bottom-footer-only **← Back** on `Go to`, `This screen`, and `Quick links` (`62/62` test files, `321/321` tests, `tsc -b`, `oxlint`, `npm run build` green).
- [x] **Thumb-First Orb Rotation, Unified Typing Assistant, Go To Instant Search, Drag-and-Drop Customize Orb & Thought Editor Cleanup**: Added middle-most thumb-slot cycling (`OrbRemoteRing`, `Orb`), widened corner arc quadrants, compact keyboard icon collapsing seamlessly into the circular Typing Assistant (`Mic`/`Type`/`Save`/`Close` + non-overlapping tool strip), instant non-autofocus **Go to** search with nested workspace breadcrumbs (`OrbGoToSheet`), strict **Settings → Orb** vs. **Customize Orb** (`/customize`) separation (`OrbSettings`, `OrbCustomize`, `orbPrefs`), and streamlined single-header `ThoughtEditorSheet` actions.
- [x] **Unique Sibling Workspaces & Collapsible Subtrees (`WorkspaceSwitcher`, `workspaceState`, `workspaceShare`)**: Same-parent sibling uniqueness on create/rename/reparent, top-level import deduplication, and `▸`/`▾` collapsible subtrees with `+N` counts.
- [x] **God Workspace Coverage, Hypertext Links, Thought Expand & Mobile Media**: Added chronological `Main (Global)` Thought train feed, workspace-categorized Lists, universal `moveItemToWorkspace` (`MoveToWorkspaceButton`), `ResourceLinkPickerModal` (`[[ref:...]]` & URLs) + `NotesPanel` Preview mode + `ThoughtTrain` Expand full editor on create, and eager mobile `FileList` + HEIC/3GPP + `Uint8Array` IDB fallback.
- [x] **Low-Latency Cross-Workspace AI & Orb Navigation/Stacking**: Added `gemini-3.1-flash-lite` + cached OpenRouter `:free` latency routing, cross-workspace global AI assistant defaulting writes to `Main`, `← Back` on Orb remote sub-sheets, exclusive `panga-close-overlays` handling, and fixed CSS z-index + portal stacking across `ChatSheet`, `ThoughtTrain`, `ResourceLinkPickerModal`, `MoveToWorkspaceButton`, and `ConfirmDialogHost`.

## Previously completed work (2026-12-03)
- [x] **Vercel Build Fix & Feature Reconciliation (`c7005c0`)**: Restored `runInWorkspaceDb`, `exportWorkspaceDbState`, and `importWorkspaceDbState` in `src/data/db.ts` (preserving `lists`/`listItems`), fixed `listWorkspaces()`/`listActiveWorkspaces()` callers across `accountDb`, `workspaceTemplates`, `globalWorkspace`, `referenceRoutes`, and `search`, and restored full `Main (Global)` God workspace aggregation and clickable Daily insights navigation alongside clickable reference routes (`58/58` test files, `293/293` tests, `tsc -b`, `oxlint`, `npm run build` green).
- [x] **Workspace Archive & Archive Toggle UI**: Added `archiveWorkspaces`/`unarchiveWorkspaces` (`workspaceState.ts`, `workspaces.ts`), an archive-view toggle icon above `Filter workspaces…`, single and multiselect Archive/Unarchive controls with 6s Undo in `WorkspaceSwitcher.tsx`, `Main` protection, archived workspace exclusion across active views/search/templates/insights, and direct IndexedDB snapshot/Drive round-tripping (`exportWorkspaceDbState`/`importWorkspaceDbState`).
- [x] **Main (Global) God Workspace & Clickable Daily Insights Navigation**: Added `globalWorkspace.ts` and upgraded `TaskListsHome`, `NotesPanel`, `HomeLinksTab`, `ClipboardPanel`, and `HomeMediaTab` so `Main (Global)` aggregates all active workspaces categorized by workspace and routes mutations to each item's owning workspace DB; wired every Daily insights metric card (`Workspaces`, `Open tasks`, `Notes`, `Links`, `Clipboard`, `Media`, `Reminders today`, `Overdue reminders`) to switch to `Main (Global)` (`DEFAULT_WORKSPACE_ID`) and open the matching categorized view (`ui-no-redundancy`).

## Previously completed work (2026-12-01)
- [x] **AI-powered Daily Insights**: Scheduled daily at 10:00 AM local time (`AppShell` scheduler + manual Refresh), analyzing all workspaces and account reminders via BYOK Settings or `/api/insights/daily` (`gemini-4-hydrogen`), displaying Key Takeaways and What to Do Right Now with direct workspace/tab launch.
- [x] **Track Record**: Cross-workspace progress tracker verifying completion rate, daily streak, list stalls, overdue tasks, completed task log (filterable by workspace, time period, and search with cross-workspace Reopen/Tick off), Daily Insights follow-through verification against completed tasks, and optional on-demand AI audit (`/api/insights/track-record`).
- [x] **Inline Thought Editing & Workspace Option Kept**: Added inline editing in `ThoughtStream` and `ThoughtTrain` while preserving `GlobalWorkspacePrompt` / workspace filing for thoughts.
- [x] **Mobile Chrome Stability, PWA Auto-Reload & CI Fix**: Prevented mobile boot OOM in Whisper warmup/worker, updated `vercel.json` / `vite.config.ts` / `main.tsx` (`autoReload.ts`), and serialized IndexedDB workspace switches to fix CI `DatabaseClosedError`.
- [x] **Manage Workspaces Multiselect Delete & Sync Status**: Added checkboxes + `Select all` + `Delete selected (N)` in Manage workspaces (`deleteWorkspaces`), and replaced the `Online`/`Offline` indicator in Home and Menu with live Google Drive sync status (`useSyncIndicator`).
- [x] **Actionable Sync Status Button**: Turned the Home `.pg-connection-status` indicator and Menu `Sync:` row into clickable buttons running `syncNow()` to reconnect or continue syncing (`no_remote`/`local_ahead` push, `remote_ahead` pull, conflict modal).
- [x] **Media Tab Text Files**: Added `.md`, `.sh`, `.txt`, `.html`, `.csv`/`.tsv`, config, code, and `text/*` support (`MediaKind = "text"`), `Text (N)` filter tab, safe plain-text preview cards/modal (`Copy text` + `Download`), and Drive route upload (`panga/media`).
- [x] **Static Quick Links, Header Tabs Dropdown & Removed Redundant Homepage Cards**: Removed inline `ThoughtStream` and `CommandBox` from `PangaHome` while preserving `💭 Thoughts` (`ThoughtTrain`) and the AI Assistant FAB (`AssistantPanel`), moved `Quick links` statically atop `/home` (keeping `pg-chips`), and added a `Tabs` dropdown in `AppShell` header linking to all tab routes.
- [x] **Task List & Task Item Copy Buttons**: Added `CopyButton` to the task list header (`# Title` + `- [ ]`/`- [x]` hierarchy) and each task/subtask row in `TaskListsHome`.
- [x] **Documentation Handoff & README Sync**: Updated `.agents/skills/documentation-handoff/SKILL.md` and `.agents/skills/completion-report/SKILL.md`, brought `README.md` into sync with current architecture/features/shortcuts/env vars/schemas, fixed `AppShell.test.tsx` JSON restore wait flake, and updated `docs/agent/*`.
- [x] **Context-Aware Orb `This screen` Menus & Remote `Mic` / `Type` Compose Bar**: Made `OrbContextSheet` overlay-aware (`ThoughtEditorSheet` -> `ThoughtTrain` -> `ChatSheet` -> `GlobalSearch` -> `/settings` -> active Home tab), suppressed restore-focus clobbering on action selection, wired full tailored action menus across every Home tab/overlay/`Settings`, kept `VoiceProvider` targets intact across Orb interactions, and added the docked **Mic** + synchronous **Type** bar beside the Orb.
- [x] **All-Free Spellcheck Toggle, Custom Color Schemes, Share App/Workspace & Note Export (Phases A–D, `docs/agent/PLAN_MONETIZATION_THEME_EXPORT_SHARE.md`)**: Implemented app-wide **Spellcheck** toggle (defaults Off, removes forced `lang="en"`, toolbar + Settings switches), free per-slot **Appearance & Color Schemes** live token editor with WCAG contrast checks and reset, **Share this app** (Landing + Menu), sanitized **Share workspace** (`.panga-workspace.json`) + additive **Import shared workspace**, and free **Note Export** (`.md`, `.txt`, `.html`, `.docx`, `.pdf`) to Downloads and Google Drive (`panga/exports`).
- [x] **Top-Level Default for New Workspaces (`WorkspaceSwitcher.tsx`)**: Reset `newParentId` to `""` (`Top-level workspace`) on `+ Add workspace` so subworkspaces are created only when explicitly selected.
- [x] **Clickable Deep-Link Reference Routes (`referenceRoutes.ts`, `ReferenceText.tsx`)**: Made Daily insights metric cards (`Workspaces` opens workspace picker; `Open tasks` jumps to top open list; `Reminders today`/`Overdue reminders` pre-select `view=today|overdue`), Focus/Takeaways/Actions, Track record metrics/audit/completed/overdue rows, and AI Assistant mentions (`formatAssistantText`, `ChatSheet`, `agent.ts`) directly clickable to switch workspaces and open/highlight the exact item.

## Completed from PLAN_ASSISTANT_ORB.md (2026-12-01)
- [x] **Phase 0 & Phase 1**: Recon + Retry/Edit, Copy, Undo snackbar + 24h Activity, single-row header/bottom composer.
- [x] **Phase 1B (1B.1–1B.10)**: `thoughtTokens.ts`, `ThoughtReadingView.tsx`, full-height `visualViewport`-aware `ThoughtEditorSheet.tsx` with Caret toolbar, draft recovery, 5,000-word limit, and README/PROGRESS docs.
- [x] **Phase 1C Stage A & B + Stage D Recon (1C.1–1C.9, 1C.14)**: `syncBeforeLeave()` guards on Exit/Sign out, overwrite guards on Start afresh/Upload JSON, `visibilitychange`/`pagehide` flush, startup recovery banner, relative Menu/Exit badges, and conflict/tombstone recon report.
- [x] **Phase 1D**: Safe target-first `moveItemToWorkspace()`, saved-thought **Move** picker (including `Main (Global)`), linked-thought confirmation, and Undo snackbar.
- [x] **Phase 2–5**: Bottom-sheet `ChatSheet` split + grouped `PlanCard` + Autonomy settings; movable `Orb` (M/L/XL, left-hand mode, 3s idle tuck, status dots/badge, hosted voice/selection pills); 2-page `OrbRemoteRing` (`Chat`, `Search`, `Quick links`, `Thought`, `Go to`, `This screen`); Settings ring customization; `This screen` context sheet, global `Large controls`, `Remote-only mode`, and dismissible Orb hint.
- [x] **Phase 6.1 & 6.3–6.4**: Verified provider web-search docs (`6.1`) and added approval-gated `update_settings`, `switch_workspace`, `export_backup`, `open_item`, and `move_item_to_workspace` agent actions with Undo & tests.
- [x] **Phase 7**: Corner-aware 64px arc layout at `360px`/`390px`/`430px` viewports, Orb/ring Tab & arrow focus order, dialog focus capture/restore on Orb sheets, expanded `prefers-reduced-motion`, dead legacy CSS cleanup (`.ai-fab`/`.ai-panel`/`.pg-copy-fab`/`.assistant-tabs`/`.approval-*`), `CHANGES.md` & `README.md` updates.

## Approval-gated items (awaiting user decision before building)
1. **Phase 6.2 Web search (`6.1` review)**: Approve routing browser-key web search per provider using each provider's native API parameter (OpenRouter `openrouter:web_search`, Gemini `googleSearch`, OpenAI Responses `web_search`, Anthropic `web_search` tool + browser CORS header or `/api/ai/chat`, xAI `search_parameters`/`web_search`, Groq `groq/compound` / `browser_search`) and adding the **Web** composer/Search toggle + source chips.
2. **Phase 5.1 Notes `Move note`**: Approve adding a handler in `NotesPanel` + `notes.ts` to move the open note between `noteFolders`.
3. **Phase 1B follow-ups**: Approve whether to add word-snap `"Pick words"` selection (`1B.11`), whether to reuse `ThoughtEditorSheet` for Notes body/task notes/reminders (`1B.9`), confirm new-thought composer Enter behavior (send on desktop vs newline on touch) and the 5,000-word token threshold, and run the Android Chrome manual checklist on a physical device.
4. **Phase 1C Stages B–D follow-ups**:
   - **1C.10**: Desktop-only `beforeunload` warning when local changes wait.
   - **1C.11**: Requesting `navigator.storage.persist()` (not yet called anywhere in `src/`).
   - **1C.12–1C.13**: Separate IndexedDB Restore Points store (`max 3`, without media blobs) before destructive overwrites.
   - **1C.15–1C.17**: New `Merge both` default conflict modal + deletion tracking format (since `mergeSnapshots`/`mergeTableRows` currently union by ID without tombstones).
5. **Phase 1/3 minor defaults**: Confirm 24h Undo expiry, keeping Orb prefs excluded from JSON snapshots, keeping `"Ask every time"` autonomy default, and keeping Routing Issue 2 decision.

## Android Chrome Manual Checklist (Phase 1B Thought Editor)
1. Open **💭 Thoughts**, save a multi-paragraph thought (with emoji or Swahili/mixed text), tap near a word in the middle -> editor opens with caret right after that word.
2. Open the Android on-screen keyboard -> Orb **Typing Assistant** (`Mic`/`Type`/`Save`/`Close` + tool strip) and streamlined Thought Editor header (`A-`/`A+`, `Close`, `Save`) remain unobscured above the keyboard and active line stays visible.
3. Tap `Enter` inside the editor -> inserts a newline cleanly; hold `← Word` / `→ Word` to verify continuous step repeat.
4. Edit without saving, tap `×`/Cancel -> confirms discarding changes; reopen after closing sheet externally to verify draft restore.

## Status
No further work identified for the requested top-bar sync placement, Orb `This screen` top-layer preservation, and `×` close button safeguards.

## Blockers
- **Git commit & push blocked in sandbox**: `/app/applet` contains no `.git` metadata directory, so staging small commits (without `Co-authored-by`), creating issue branches, opening PRs, and merging must be performed from your local git clone (`Musaamanipeace/panga-app`).

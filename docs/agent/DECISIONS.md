# DECISIONS.md

Decisions made + why (short): what, why, alternatives rejected.

## 2026-12-06 — God Workspace History, Hypertext Resource Tokens, Low-Latency Global AI & Exclusive Orb Stacking
- **Same-Parent Unique Workspaces (`src/data/workspaceState.ts`, `src/data/workspaceShare.ts`)**: Enforced case-insensitive sibling uniqueness only within the same `parentWorkspaceId` (so `Work > Notes` and `Home > Notes` coexist, while manual duplicate siblings reject). `importWorkspaceBundle` picks a `" (imported)"` top-level suffix if the bundled name already exists so importing shared files remains additive without failing.
- **Hypertext Links in Plain Text (`src/data/referenceRoutes.ts`, `ResourceLinkPickerModal.tsx`, `NotesPanel.tsx`, `ThoughtReadingView.tsx`)**: Stored internal links as explicit `[[ref:<type>:<id>|<Label>]]` tokens alongside standard `[Label](https://...)` URLs rather than switching Notes/Thoughts to HTML/rich-text storage—preserving plain-text search, export, read-aloud, and inline word-tap offsets—with **Edit / Preview** tabs inside Notes and live clickable buttons inside `ThoughtReadingView` / `NoteMarkdownPreview`.
- **Mobile Media Eager Snapshot & `DataCloneError` Bytes Fallback (`src/data/media.ts`, `globalWorkspace.ts`, `HomeMediaTab.tsx`)**: Eagerly materialize selected `FileList` items synchronously (`Array.from`) before clearing `<input>` or running async storage/Drive steps, accept mobile `.heic`/`.heif`/`.m4a`/`.3gp`, and fall back to storing `Uint8Array` `bytes` when WebKit/Safari IndexedDB rejects structured-cloning a `File`/`Blob`.
- **Low-Latency Free AI & Global Assistant (`src/ai/providers.ts`, `chat.ts`, `agent.ts`, `server.ts`)**: Defaulted Gemini to `gemini-3.1-flash-lite` (with `thinkingBudget: 0` on latency-sensitive chat/insights calls), persisted OpenRouter free model discovery in `localStorage` for 10 minutes with timeout failover, and switched AI reads/context to all active workspaces while keeping new creations defaulting to `Main` (`DEFAULT_WORKSPACE_ID`) unless a workspace is named or a parent ID belongs elsewhere.
- **Exclusive Collapsible Stacking & Orb Sub-Sheet Back Button (`Orb.tsx`, `Orb*Sheet.tsx`, `panga-close-overlays`, `panga-ui.css`)**: Added `← Back` returning to `OrbRemoteRing` (`×` still dismisses all), coordinated `panga-close-overlays` with `detail.except` (keeping `this_screen` aware of active overlays while closing popovers), raised `ChatSheet` (`64`) above `ThoughtTrain` (`60`), and portaled `ResourceLinkPickerModal`/`MoveToWorkspaceButton` (`145`) into `document.body` so pane stacking contexts never clip modals.

## 2026-12-03 — Clickable Reference Routes Across Daily Insights, Track Record & AI Mentions
- **Decision (`src/data/referenceRoutes.ts`, `src/components/ReferenceText.tsx`)**: Built a shared canonical route resolver, cross-workspace entity indexer (`loadReferenceIndex`), deterministic whole-word matcher (`extractReferenceSegments`, plus explicit `[[ref:<type>:<id>|<Label>]]` token parsing), and workspace-switching navigator (`navigateToReference`) shared by Daily insights, Track record, and AI Assistant chat replies (`formatAssistantText` / `ChatSheet`).
- **Granularity & Pre-Filters**: Deep links carry exact target params (`tab`, `view=today|overdue`, `folder`, `list`, `task`, `note`, `link`, `reminder`, `media`), switch to the target workspace before navigating, auto-select parent lists/folders, expand ancestor tasks when linking directly to a subtask, highlight the referenced row, and surface a friendly toast with tab fallback when an item has been deleted.
- **Workspaces Stat Card & Anti-Slop Text**: Tapping Daily insights' `Workspaces` metric tile dispatches `panga-open-workspaces` to open the top-bar `WorkspaceSwitcher` menu cleanly instead of navigating away; common stop words and inline/fenced code spans are excluded from auto-linking to avoid noisy false-positive links.
- **Alternative rejected**: Linking only to top-level tabs without item/filter params or parsing entity names solely via unverified AI IDs.

## 2026-12-02 — New workspace creation defaults to top level
- **Decision (`src/components/WorkspaceSwitcher.tsx`)**: Opening **+ Add workspace** always resets `newParentId` to `""` (**Top-level workspace**) rather than pre-selecting the currently active non-default workspace. Creating a subworkspace is strictly opt-in via the **Parent workspace (optional)** selector.
- **Alternative rejected**: Inheriting the currently active workspace as parent by default, which caused users to accidentally nest new unrelated workspaces under whichever workspace happened to be open.

## 2026-12-02 — Implement Free Spellcheck Toggle, Custom Color Schemes, Share App/Workspace & Note Export (Phases A–D)
- **App-wide Spellcheck Toggle (`src/data/useSpellCheck.ts`, `accountSettings.ts`)**: Defaulted `spellCheckEnabled` to `false` (off) across all text inputs (`spellCheck={false}` + `autoCorrect="off"`) and removed the forced `lang="en"` on `NotesPanel`, with instant reactive toolbar toggles (`Spellcheck: Off / On` in Notes and `Spell: Off / On` in Thought Editor) plus a synced switch under **Settings → Writing & Input**. Keeps multilingual typing (e.g., Swahili) free of false red underlines unless explicitly turned on.
- **Free Custom Color Schemes (`src/theme/theme.ts`, `AppearanceSettings.tsx`)**: Replaced hardcoded dark body radial gradients and brand/accent/orb colors with CSS custom properties (`--color-logo`, `--color-on-accent`, `--color-orb-*`, `color-mix()` gradients) customizable per-slot (`light` / `dark`) in `accountSettings` (`customThemes`) with live preview, WCAG contrast readout, auto-ink computation, and per-slot reset.
- **Sanitized Share Workspace & App Share (`src/data/workspaceShare.ts`, `src/utils/shareApp.ts`)**: Exported workspaces as standalone `.panga-workspace.json` bundles stripping sensitive settings keys (`isSensitiveSettingKey`, `isAccountSettingKey`, internal flags), AI chat history, and `userId`, omitting reminders unless explicitly checked. Importing creates a new workspace additively (remapping reminder & folder IDs cleanly) instead of overwriting existing workspaces.
- **Free Pure-TS Note Export to Downloads & Google Drive (`src/data/noteExport.ts`, `src/sync/googleDriveExport.ts`)**: Built `.md`, `.txt`, XSS-escaped `.html`, OpenXML `.docx` (using already-installed `fflate`), and valid binary PDF 1.4 (with WinAnsi mapping, wrapping, pagination, and exact byte `xref` offsets) with zero new npm packages. Uploads directly into `panga/exports` on Google Drive via the existing `drive.file` scope instead of opening `window.print()`.

## 2026-11-22 — Detect stack and commands from the repo, not assumed
- Detected from `package.json`: React 19 / TypeScript / Vite / Express app, Node >= 22; `npm test` → `vitest run`; `npm run lint` → `oxlint`; `npm run build` → `tsc -b && vite build`. CI (`.github/workflows/ci.yml`) runs the same three on push/PR.
- Why: task rule — don't assume; CONTRIBUTING and docs use the detected commands.
- Alternatives rejected: hard-coding guessed commands; trusting CI only.

## 2026-11-22 — CLAUDE.md not created
- Why: this harness is OpenCode, not Claude Code; the task allows tool-pointer files only when asked.
- Alternative rejected: adding other tool pointers without asking.

## 2026-11-22 — Branch name `docs/1-bootstrap-agent-workflow`
- Pattern from issue-branch-merge: `type/<issue#>-short-name`; type `docs` fits (most changes are docs + CI config).

## 2026-11-22 — Repo default merge style: MERGE
- From `gh repo view --json viewerDefaultMergeMethod` → "MERGE" (merge commit); all of merge/rebase/squash are allowed, user's default is MERGE.
- Why: issue-branch-merge says to use the repo's default merge style; merge with `gh pr merge --merge`.

## 2026-11-22 — All 10 skills of the task created; extras only suggested
- Created: follow-the-plan, no-guessing-no-mocks, blocked-commands, issue-branch-merge, small-commits, documentation-handoff, approval-for-locks, ui-no-redundancy, completion-report, contribution-review.
- Not created (suggestions, needs approval): secrets-and-safety, pre-merge-checklist, release-and-changelog.
- Why: "Do not invent rules I haven't given"; the task lists §4 items as suggestions.

## 2026-11-22 — Issue #1 created for this task
- The task itself runs through the issue workflow: issue "Bootstrap agent workflow" (#1), PR contains `Closes #1`, merged after checks passed.

## 2026-11-22 — BYOK Supabase replaces Google as the cloud option
- Google Drive sync, Google Drive file upload and Google Calendar OAuth are all removed; only local IndexedDB, bring-your-own Supabase and JSON snapshots remain.
- Why: user chose "Every Google/Drive reference" when asked about scope. Local calendar UI and its `calendarEvents` data stay; `.ics` import stays local and is relabelled neutrally.
- Rejected: keeping Google Calendar sync or Google Drive share-link wording.

## 2026-11-22 — Header Sync dropdown becomes a status indicator only
- Why: user chose "Keep a status indicator". JSON download/upload remains in Settings → Local snapshot; detailed Supabase sync status remains in AccountPanel.
- Rejected: removing the indicator entirely, or repurposing the dropdown as a JSON export/import menu.

## 2026-11-22 — JSON snapshot includes identity, session and secrets
- Snapshot carries all data, username, login status, Supabase URL/anon key + auth session, and API keys. Import sets the app session before loading data so it is equivalent to logging in.
- Why: user said sign-in is "not a security measure, just so that I can access my data from the cloud" and chose to include API keys. Full login parity was chosen over keeping credentials out of the file.
- Rejected: guest-only import, excluding secrets, and attempting to recreate a Supabase session without storing it.

## 2026-11-22 — Five ordered units of work
- Step 1 remove Google/Drive (issue #4), step 2 auth + isolation + JSON identity, step 3 empty key fields + Supabase messaging, step 4 voice transcription speed, step 5 Read Aloud coverage.
- Why: matches the user's recommended implementation order and CONTRIBUTING.md's "one focused change per PR". Never reorder or merge steps.

## 2026-11-25 — Workspaces are one IndexedDB each; BYOK is account-level
- Each workspace has its own DB (`panga-db-<user>` for the default one so existing data stays put, `panga-db-<user>__ws_<id>` for others). Switching closes and reopens the DB via `switchUserAccount()`.
- `aiApiKey_*`, `geminiApiKey`, `aiProvider`, `aiModel_*` are stored per account in localStorage and mirrored into the open DB so JSON snapshots still carry them.
- Why: keeps every existing data module untouched and gives clean isolation; BYOK must not change when switching workspaces.
- Rejected: a `workspaceId` column on every table (touches every query and migration).

## 2026-11-25 — Notes formatting stays plain text
- Toolbar inserts markdown-style markers (bold, italic, heading, bullets, numbered, checklist, quote); no HTML storage, so search, copy, read-aloud and PDF are unchanged. Underline and alignment are not offered for that reason.

## 2026-11-25 — Task lists are flat
- Folders are gone from the Task lists UI; the v14 migration prefixes a list's old folder path onto its title (the default "Inbox" folder adds no prefix). The `taskListFolders` table is left in place, unused.

## 2026-11-24 — Quick links vs header Shortcuts & layered z-index scale
- Renamed the pinned home card (`ShortcutsBar.tsx`) to `Quick links` while keeping the header keyboard-shortcut dialog (`AppShell.tsx`) as `Shortcuts` to eliminate duplicate/ambiguous terminology (`ui-no-redundancy`).
- Separated sticky chrome layers (`--z-chrome: 20` for bottom tab bar / workspace bar / AI FAB, `--z-workspace-open: 25` for open workspace menu, `--z-header: 30` for sticky top bar) and kept floating editor helpers (`.voice-fab`, `.pg-copy-fab`) at `--z-floating: 70` above drawers/modals (`--z-overlay: 60`) and below toasts/confirmations (`--z-toast: 80`).

## 2026-11-25 — Client-side Google Drive sync with digest conflict guardrails
- Uses client-side Google Identity Services (token flow, `https://www.googleapis.com/auth/drive.file`; no Firebase, no backend) with strictly in-memory access token caching and the Drive REST API. The backup is `panga-backup.json` inside a `panga` folder that the app creates in the user's Drive. Needs `VITE_GOOGLE_CLIENT_ID`.
- Never silently mutates Drive or local DB: read-only preflight compares deterministic snapshot digests against the last synced baseline (`no_remote`, `in_sync`, `local_ahead`, `remote_ahead`, `conflict`), then presents `DriveSyncReviewModal` with record-level `Merge both & sync`, `Overwrite Drive with local`, `Restore Drive to device`, or `Cancel`.
- API key boxes in `Settings.tsx` start `readOnly` until user focus with `autoComplete="new-password"` so browser password managers cannot preload/auto-save dots across providers.

## 2026-11-26 — Account-level reminders store (Stage 1 of Reminders & .ics import plan)
- Reminders and `reminderFolders` live in a dedicated account-level Dexie DB (`panga-account-<userId|guest>`) shared across all workspaces; legacy per-workspace `reminders` tables remain intact (never deleted) with `remindersMovedToAccount = true` marked on migrated workspace `settings`.
- Used stated brief defaults (`DECISION PENDING` owner confirmation): `D1` imported events go to Reminders; `D3` app-open notifications; `D4` option A account-level reminders; `D2` (`fflate` zip import), `D5` (skip past events), `D6` (10 min lead), and `D7` (09:00 local all-day) pending before Stages 3 & 5.
- `.ics` calendar import remains strictly file-based with zero Google Calendar API scripts or OAuth, while preserving the existing Google Drive JSON backup feature.

## 2026-11-26 — Reminders dated checklist, plain/timed split & recurrence (Stage 2, brief v2 D1–D11)
- Revised plan to v2 per owner vision: dropped server, Web Push, background scheduling, snooze, advance-notice offsets, and catch-up missed-alerts lists (`D3` settled). Approved `fflate` for Stage 5 `.zip` import (`D2` settled) and tick-to-delete/advance with brief Undo (`D5` settled).
- Defaulted Stage 2 semantics (`D6–D11`): one open item per missed repeating series in Overdue (`D6`); fixed-anchor schedule via `nextAfterComplete` strictly after completed occurrence and on/after today's local midnight (`D7`); reminder folders preserved in "More options" and list `Folder` filter (`D10`); legacy `status: "dismissed"` kept in DB and hidden everywhere while `pending`/`fired` show as open and legacy `timed === undefined` behaves as timed (`D11`).
- Account DB upgraded to v2 adding `externalUid` index on `reminders` (`src/data/accountDb.ts`) and `importedDone` account-settings tracking (`src/data/accountSettings.ts`) ready for Stage 5.

## 2026-11-27 — Parent/subworkspaces alongside note folders, Media Drive routes, quiet auto-sync, reminder alerts & `.ics`/`.zip` import
- **Nested workspaces alongside note folders**: Added `parentWorkspaceId` and `templateId` to `WorkspaceInfo` (`src/data/workspaceState.ts`) with cycle prevention and upward child reparenting on deletion while preserving existing note folders (`db.noteFolders`) per user choice. Split workspace controls in `WorkspaceSwitcher.tsx` into Switcher ("workspace dive") + dedicated `+ Add workspace` dialog.
- **Starter templates & `Main (Global)` move workflow**: Seeded `Developer` (extendable git commands & workspace scripts), clean `Daily routine`, and `Social events` once via `ensureDefaultWorkspaceTemplates()`, deletable at any time and restorable on demand without clobbering user workspaces; added `GlobalWorkspacePrompt.tsx` prompting when items are created in `Main`.
- **Notes editor persistence & Thought Stream ergonomics**: Defaulted `NotesPanel.tsx` into an open draft composer with `localStorage` + `db.drafts` persistence, lowered `THOUGHT_HISTORY_THRESHOLD` to `5`, added per-item `CopyButton`, and confirmed `trainOfThought` remains workspace-scoped.
- **Add Media tab (`HomeMediaTab.tsx`, `googleDriveMedia.ts`, `media.ts`)**: Stores light metadata & Drive routes (`panga/media/<filename>`) in Dexie `db.mediaItems` (included in JSON backups) and caches binary previews strictly on-device in `db.mediaBlobs` capped at `40` items / `50 MB` LRU.
- **Google Drive auto-sync**: Auto-syncs quietly on `local_ahead`/`no_remote`/`remote_ahead` and prompts only on conflicts; reminder alert banner + `.ics`/`.zip` importer completed.

## 2026-11-28 — Cross-workspace Daily Insights (10:00 AM schedule) & Track Record
- **Account-level Daily Insights store (`accountDb.ts` v3)**: Daily Insights analyze all workspaces and account reminders together, so briefings live in `accountDb.dailyInsights` keyed by local 10:00 AM `cycleKey` (`YYYY-MM-DD`, rolled over to the prior day before 10:00 AM) and persist across workspace switches and Drive/JSON backups.
- **Dual AI execution (BYOK Settings + server Gemini fallback)**: Features honor existing BYOK multi-provider settings in `Settings` first (`chatCompletion`) and fall back to Express `/api/insights/daily` & `/api/insights/track-record` (`@google/genai` `gemini-4-hydrogen` with `responseSchema`) only when no BYOK key is configured. Missing keys/offline/upstream errors surface directly with an `"Open AI Settings"` link rather than returning simulated mock text (`no-guessing-no-mocks`).
- **Home tabs (`Daily insights` `Alt+I`, `Track record` `Alt+K`)**: Placed inside `HOME_TABS` (`nav.pg-chips`) rather than duplicating cards above `/home` sections (`ui-no-redundancy`, preserves `PangaHome.test.tsx` layout expectations). `Track record` computes completion rates, streaks, stalled lists, and Daily Insights suggestion matches directly from `Task.completed` / `Task.completedAt` across every workspace, with direct cross-workspace Reopen / Tick off controls (`toggleTaskCompletionInWorkspace`).

## 2026-11-28 — Inline thought editing, mobile Chrome stability & DB concurrency serialization
- **Inline thought editing (`ThoughtStream.tsx`, `ThoughtTrain.tsx`, `thoughts.ts`)**: Added an inline `Edit` button (`Edit thought`), textarea editor, `Save` / `Cancel`, `Enter` save, and `Escape` cancel (guarded inside `ThoughtTrain` so `Escape` cancels editing before closing the drawer), trimming saved text and rejecting whitespace-only updates while keeping `emitGlobalItemPrompt` / `GlobalWorkspacePrompt` intact so thoughts created in `Main` can still be filed into any workspace.
- **Mobile Whisper RAM/WebGPU OOM mitigation (`src/voice/warmup.ts`, `src/voice/engines/whisper.worker.ts`)**: Skipped automatic background `warmupVoiceModel()` on mobile UAs, `saveData` connections, and devices with `<= 4` GB RAM (loading Whisper on demand when dictating instead of allocating ~40–150 MB at boot), capped ORT WASM `numThreads = 1` when not `crossOriginIsolated` (`proxy = false`), and skipped mobile WebGPU `fp16` probing to prevent GPU/WASM double-allocation crashes ~30–60s after opening on Chrome mobile.
- **PWA auto-update & Vercel SPA routing (`src/pwa/autoReload.ts`, `src/main.tsx`, `vite.config.ts`, `vercel.json`)**: Replaced the dead `onNeedRefresh` confirm hook (ignored under `registerType: "autoUpdate"`) with `setupAutoUpdateReload` (`controllerchange`, `vite:preloadError`, throttled focus/online/periodic `registration.update()`, typing-safe deferral), excluded `/api/*`, `/assets/*`, `/ort/*`, `/icons/*`, `/voice/*`, `/sw.js`, `/registerSW.js`, and `workbox-*` from the `/index.html` SPA rewrite, and added `no-cache, no-store, must-revalidate` headers on the HTML/SW entrypoints so new Vercel deploys propagate reliably.
- **IndexedDB switch serialization & isolated workspace connections (`src/data/db.ts`, `workspaceTemplates.ts`, `workspaceMove.ts`, `AppShell.tsx`)**: Serialized `switchWorkspaceDb()` with a promise mutex and refactored `ensureDefaultWorkspaceTemplates()` and `moveItemToWorkspace()` to open isolated per-workspace `PangaDB` connections closed in `finally` rather than mutating global `db` / active workspace during startup, eliminating `DatabaseClosedError` unhandled rejections in CI and mobile startup contention.

## 2026-11-29 — Multiselect workspace deletion & shared Sync status indicator
- **Bulk workspace deletion (`deleteWorkspaces`, `WorkspaceSwitcher.tsx`)**: Kept `Main (Global)` non-selectable/non-deletable, switched away to `Main` once before deleting multiple IndexedDBs when the active workspace is among the selection, and used a single confirmation dialog listing selected workspace names before batch deletion.
- **Shared sync indicator (`src/sync/syncStatus.ts`)**: Derived status strictly from real Google auth state, `navigator.onLine`, `getDriveSyncBaseline`, `getLastLocalMutationAt`, and shared `useGoogleDriveSync` runtime activity (`Local only`, `Synced`, `Syncing…`, `Pending sync`, `Sync offline`, `Sync paused`, `Sync conflict`, `Sync error`) rather than simulating sync status or duplicating `online` listeners.
- **Media tab text files (`db.ts`, `media.ts`, `HomeMediaTab.tsx`)**: Added `MediaKind = "text"` covering `.md`, `.sh`, `.txt`, `.html`, `.csv`/`.tsv`, config/data/code text files, and `text/*` MIME types using the existing `panga/media` Drive route + 50 MB local cache. Previews decode strictly as escaped plain text (`<pre>`) capped at 60,000 chars (`readTextBlobPreview`) rather than rendering uploaded HTML/SVG into active DOM so uploaded `.html` cannot execute scripts; binary spreadsheets (`.xlsx`/`.ods`) and `.pdf` were deferred pending explicit confirmation since they require document viewers or non-text handling.

## 2026-12-01 — Sync safety Stage A leave/overwrite guards (`syncBeforeLeave`, `confirmChoice`, `guardUnsyncedOverwrite`)
- **10s default leave-sync timeout (`DEFAULT_SYNC_BEFORE_LEAVE_TIMEOUT_MS = 10_000`)**: Used the plan's suggested 10s timeout for `syncBeforeLeave({ timeoutMs })` so Exit/Sign out never hangs indefinitely on slow mobile networks while giving normal Drive pushes enough time to finish.
- **Shared `confirmChoice` & `guardUnsyncedOverwrite`**: Extended `ConfirmDialogHost` in `src/components/ui.tsx` with `confirmChoice()` for 3-button sync-guard dialogs (`Download JSON backup`, `Exit anyway` / `Sign out anyway` / `Upload anyway`, `Stay` / `Cancel`) and guarded `handleSignOut()` inside `useGoogleDriveSync.ts` so `AppShell`, `AccountPanel`, and `Landing` share one behavior without duplicating dialog state.

## 2026-11-30 — Remove redundant homepage AI/Thought cards & add header Tabs dropdown
- **Access restriction without feature deletion (`PangaHome.tsx`, `AppShell.tsx`)**: Removed `<ThoughtStream />` and `<CommandBox />` from `/home` because `💭 Thoughts` (`ThoughtTrain`) and the floating AI Assistant (`AssistantPanel`) already provide those workflows without crowding `/home`; wired `?capture=1` to open `ThoughtTrain` and placed `<ShortcutsBar />` ("Quick links") statically atop `/home` while keeping `<nav className="pg-chips">`.
- **Header Tabs dropdown (`AppShell.tsx`)**: Added a `Tabs` dropdown button inside `.app-header` driven by `HOME_TABS` / `homeTabRoute()` so every section route is one click away from any route (`/home`, `/settings`).

## 2026-11-30 — Adopt documentation-handoff v2, sync README.md & fix AppShell JSON restore test flake
- **Skills (`documentation-handoff`, `completion-report`)**: Replaced `.agents/skills/documentation-handoff/SKILL.md` with the user-supplied spec and updated `.agents/skills/completion-report/SKILL.md` to require the `Docs updated` field matching `PROGRESS.md` and `NEXT.md`. Alternative rejected: editing only `docs/agent/*` without enforcing README parity and pasted check output.
- **`README.md` surgical sync**: Edited only outdated sections (`Architecture`, `Features`, `Quick Start`, `Data Model` v16/`AccountDB` v3, `Snapshot Format`, `Project Structure`) while omitting local-only paths, API keys, and `.agents/`/`docs/agent/` internal notes. Alternative rejected: full README rewrite or deferring README updates until after local git commits.
- **`AppShell.test.tsx` wait fix**: Replaced `await settle(100)` with `vi.waitFor(..., { timeout: 3000 })` in the Menu JSON backup restore test after parallel Vitest CPU contention delayed async `FileReader` + IndexedDB restore past 100ms. Alternative rejected: leaving a flaky fixed sleep.

## 2026-12-01 — Actionable sync status triggers immediate `syncNow()` via `AppShell` event
- **Design (`PangaHome.tsx`, `AppShell.tsx`, `useGoogleDriveSync.ts`)**: Converted Home `.pg-connection-status` and Menu `Sync:` into buttons dispatching/calling `syncNow()` on the single `AppShell` `useGoogleDriveSync` coordinator (reconnecting via `googleSignIn()` when paused/signed out, pushing `no_remote`/`local_ahead`, pulling `remote_ahead` and incrementing `workspaceEpoch`, opening `DriveSyncReviewModal` only on `conflict`, and toasting when up to date or offline).
- **Alternatives rejected**: Adding a separate `"Sync now"` button beside `.pg-connection-status` (rejected per `ui-no-redundancy`), or always opening the blocking review modal even when changes can push/pull cleanly (`openSyncReview` stays available in Menu's `Sync Google Drive` item for manual overwrite/restore).

## 2026-12-01 — Assistant Phase 1 quick fixes (`#18`)
- **Design (`AssistantPanel.tsx`, `index.css`)**: Kept failed user message failure state in component state keyed by message ID (`failedMessages`) rather than bumping Dexie schema; added `CopyButton` under every assistant reply; replaced the permanent undo strip and duplicate Undo toast with a single 8s auto-dismissing `.assistant-undo-snackbar` (dismissable via `×` or 40px horizontal swipe) for the latest batch and moved full undo history (24h expiry + `Clear`) to `History → Activity`; collapsed the header to a single row (`Assistant`, `History`, `New`, `×`), removed the duplicate bottom Close footer, and kept `.assistant-log` as the single scroll area with the composer pinned at the bottom.
- **Alternatives rejected**: Keeping a persistent undo strip or extra header tab row (clutters 390px viewports), or changing Dexie `Message` schema for failed-state persistence.

## 2026-12-01 — Thought editor, Sync Stage B & Stage D recon (`1B`, `1C`)
- **Thought editor (`ThoughtReadingView.tsx`, `ThoughtEditorSheet.tsx`)**: Kept the native `<textarea>` inside a full-height `visualViewport`-aware sheet paired with a tappable-word reading view (`Intl.Segmenter` word tokens, placing the caret immediately after the tapped word; falling back to plain textarea above 5,000 words) and keyboard-docked 48px Caret toolbar (`Word/Char` steps, `Start/End`, `Select word`, `Undo/Redo`, `Dictate`, `A-/A+`, `localStorage` draft recovery). Word-snap multi-word selection (`1B.11`) and Notes/Tasks editor reuse (`1B.9`) remain deferred pending explicit approval.
- **Sync Stage B (`visibilitychange`/`pagehide`, startup recovery)**: Flushed dirty Drive backups immediately on `visibilitychange` (`hidden`) / `pagehide` without using `keepalive` fetch (body limit smaller than snapshots), ran quiet startup backup completion with persistent non-blocking `Sync needs review` banner on conflict, and added relative backup summary + pending count badge on Menu `Exit`. Deferred `beforeunload` (`1C.10`), `navigator.storage.persist()` (`1C.11`), separate Restore points IndexedDB (`1C.12`), and conflict UI / deletion tombstones (`1C.15–16`) pending user approval.

## 2026-12-01 — Assistant bottom sheet, Floating Orb & Remote (`Phases 2–5`)
- **Bottom-sheet Assistant (`src/components/assistant/*`)**: Split `AssistantPanel.tsx` into `ChatSheet`, `MessageList`, `MessageActions`, `Composer`, `PlanCard`, `UndoSnackbar`, and `ConversationHistory` with a lightweight dependency-free rich text renderer (`formatAssistantText.tsx`), grouped `PlanCard` (`Approve all` excludes destructive deletes until explicit confirmation), and Settings approval autonomy defaulting to `"ask"`.
- **Device-only Orb preferences (`src/components/orb/orbPrefs.ts`)**: Stored Orb size (`M`/`L`/`XL`), left-hand mode, portrait/landscape positions, custom 2-page remote item order, `Large controls`, `Remote-only mode`, and hint dismissal in `localStorage` (`panga_orb_prefs_v1`) excluded from JSON snapshots so layout never clobbers other devices.
- **Unified floating controls (`orbHosted` + `AppShell` hosting)**: `Orb.tsx` claims voice and selection-copy hosting (`panga-orb-voice-host` / `panga-orb-selection-host`), rendering `.pg-orb-copy-pill` and `.pg-orb-voice-pill` cleanly while keeping `.voice-fab` and `AssistantPanel` fallback compatibility when routes render standalone in tests.
- **`This screen` context actions (`OrbContextSheet.tsx`, `Phase 5`)**: Wired only existing domain handlers (`Notes` new/read aloud/proofread/delete, `Tasks` add/tick next, `Reminders` add, `Links` add, `Clipboard` save latest as note/task + clear, `ThoughtEditorSheet` dictate/word steps); omitted Notes `Move note` because no `note.folderId` move handler exists (`5.1`, gated for approval).

## 2026-12-01 — Web search provider research, Phase 6.3 actions & Phase 7 polish
- **Phase 6.1 Provider Web Search Research (verified via official provider docs; awaiting approval before implementing `6.2` UI)**:
  | Provider | Supported (BYOK) | API Mechanism | Official Source |
  |---|---|---|---|
  | OpenRouter | Yes | `tools: [{ type: "openrouter:web_search" }]` (newer) or legacy `plugins: [{ id: "web" }]` / `:online` slug on `/api/v1/chat/completions` | `openrouter.ai/docs/guides/features/plugins/web-search` |
  | Google Gemini | Yes | `tools: [{ googleSearch: {} }]` on `/v1beta/models/{model}:generateContent` (`groundingMetadata.groundingChunks`) | `ai.google.dev/gemini-api/docs/google-search` |
  | OpenAI | Yes | OpenAI Responses API (`/v1/responses`, `tools: [{ type: "web_search" }]`) or Search chat-completions (`web_search_options` / search-preview model) | `platform.openai.com/docs/guides/tools-web-search` |
  | Anthropic | Yes | `tools: [{ type: "web_search_20250305", name: "web_search" }]` (or `web_search_20260318`) in `/v1/messages` (requires direct-browser-access CORS header if unproxied) | `docs.anthropic.com/en/docs/agents-and-tools/tool-use/web-search-tool` |
  | xAI (Grok) | Yes | xAI Responses API `tools: [{ type: "web_search" }]` or Chat Completions `search_parameters: { mode: "auto", return_citations: true }` | `docs.x.ai/docs/guides/live-search` |
  | Groq | Yes | `groq/compound` / `groq/compound-mini` models or `tools: [{ type: "browser_search" }]` on supported models in `/openai/v1/chat/completions` | `console.groq.com/docs/web-search` |
- **Phase 6.3 Agent app actions (`src/ai/agent.ts`, `AppShell.tsx`, `ChatSheet.tsx`)**: Added approval-gated `update_settings` (persisting reminder default tone in `accountSettings.defaultReminderTone` and broadcasting `panga-settings-updated`), `switch_workspace`, `export_backup`, `open_item` (via `opts.navigate` or `panga-navigate` event), and `move_item_to_workspace` (using `moveItemToWorkspace`, clearing stale thought links on move and restoring them / original `folderId` on Undo).
- **Phase 7 Corner Arc & Accessibility Polish (`Orb.tsx`, `OrbRemoteRing.tsx`, `Orb*Sheet.tsx`, `panga-ui.css`, `index.css`)**: Used corner-aware arc quadrants (`92°..180°`, `180°..268°`, etc.) and `buttonSize` (`64px` when `largeControls` is on) so 6 × 64px ring buttons keep ≥12px gaps inside `360px`/`390px`/`430px` screens; moved `<button data-testid="panga-orb">` before `<OrbRemoteRing />` in DOM order, added arrow-key ring navigation and dialog focus capture/restore on Orb sheets, expanded `prefers-reduced-motion`, and deleted dead legacy `.ai-fab`/`.ai-panel`/`.pg-copy-fab`/`.assistant-tabs`/`.approval-*` CSS.

## 2026-12-01 — Overlay-first `This screen` context & Remote `Mic`/`Type` compose bar
- **Design (`orbCompose.ts`, `OrbContextSheet.tsx`, `Orb.tsx`, `VoiceProvider.tsx`)**: Resolved **This screen** strictly top-down (modal overlays `ThoughtEditorSheet` -> `ThoughtTrain` -> `ChatSheet` -> `GlobalSearch` -> `/settings` -> active Home tab) via live custom events plus DOM fallback instead of route-only detection; added `skipRestoreFocusRef` so selecting an action row does not steal focus back from the target composer while Escape/backdrop/× dismissal still restores trigger focus; marked Orb UI with `[data-orb-ui]`/`[data-voice-ui]` so Orb taps keep `VoiceProvider` dictation targets intact; and added the docked **Mic** (voice dictation) + **Type** (trusted synchronous `.scrollIntoView()` + `.focus()` gesture) compose bar beside the Orb.
- **Alternatives rejected**: Increasing `setTimeout` focus delays without a synchronous remote **Type** tap target (brittle against iOS Safari / Android Chrome soft-keyboard gesture policies) or duplicating compose bars permanently inside every tab header (`ui-no-redundancy`).

## 2026-12-01 — Architecture plan for $0-build Paid Tier (M-Pesa & PayPal), Note Export, Custom Color Schemes, Donate & Share
- **Plan location & deferral (`docs/agent/PLAN_MONETIZATION_THEME_EXPORT_SHARE.md`)**: Saved the complete architectural & UI plan in `docs/agent/` with all 9 unresolved questions (`§10`) written inside the document rather than blocking with interactive prompts or guessing (`no-guessing-no-mocks`). Zero application code (`src/`) or dependencies were modified.
- **Payment & $0 infrastructure findings (verified)**: Safaricom Daraja API has $0 monthly API fees, **but** production requires Kenyan business registration, Business KRA PIN, and a Paybill/Till shortcode (whereas IntaSend supports Kenyan individuals via National ID + Personal KRA PIN at $0 monthly fee, and manual M-Pesa references need no backend). PayPal Checkout Orders v2 & Donate/PayPal.Me also have $0 monthly fees (Business account needed for REST Orders API). Recommended Vercel Hobby free serverless functions (`/api/payments/*`) + signed stateless entitlement tokens persisted via `AccountSettings` (`JSON` & Drive snapshots) as the $0-hosting option with zero paid database; final choice deferred to user Open Questions `1–4`.
- **Workspace sharing & theme tokenization**: Recommended sanitized portable workspace bundles (Model A, stripping BYOK AI keys and Google tokens and importing additively into a new workspace) ahead of public Drive link sharing, and identified hardcoded theme colors (`.app-logo`, `--color-on-accent` contrast, `.pg-orb`, dark `body` gradients) requiring tokenization before custom Light/Dark color replacement can work without contrast failures.

## 2026-12-02 — Remove payment/business logic & plan app-wide Spellcheck toggle
- **All-free scope (`docs/agent/PLAN_MONETIZATION_THEME_EXPORT_SHARE.md`)**: Removed M-Pesa, PayPal, `/api/payments/*`, signed license tokens, upgrade gates, and Donate checkout per user direction; Note Export (Drive + Downloads), Custom Color Schemes (Light & Dark replacement), Share This App, and Share Workspace remain free features without billing/entitlement infrastructure. Donate removal vs plain external link is flagged explicitly in Open Questions.
- **App-wide Spellcheck toggle design**: Codebase inspection confirmed `NotesPanel.tsx` hardcodes `spellCheck` (search, title, body) and `lang="en"` (body), while other prose/capture modules omit `spellCheck` so mobile/desktop browsers force native spellchecking by default. Planned a shared `spellCheckEnabled` setting in `accountSettings.ts` (`"panga-settings-updated"` live sync), removing hardcoded `lang="en"`, wiring `spellCheck={spellCheckEnabled}` across input modules, adding quick `Spellcheck: On/Off` (`aria-pressed`) toggle buttons in Notes & Thought Editor toolbars plus Settings, and keeping AI `Grammar & Spelling` (`ProofreadTrigger`) cleanly separate.


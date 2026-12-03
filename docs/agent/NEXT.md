# NEXT.md — next phase

## Reminders upgrade & Google Calendar (.ics) import plan (6 sequential stages, brief v2)
- [x] Stage 1: Account-level cross-workspace reminders store (`src/data/accountDb.ts`, data layer, migration, snapshots, tests)
- [x] Stage 2: Views, plain/timed reminders, tick-to-delete/advance and repeats (`src/data/recurrence.ts`, `accountDb.ts` v2, `reminders.ts`, `HomeRemindersTab.tsx`, tests)
- [x] Stage 3: In-app timed alert banner, scheduler & notification settings (`src/data/reminders.ts`, `src/components/alerts/ReminderAlertBanner.tsx`, `src/components/settings/NotificationSetup.tsx`, `AppShell`, `Settings`)
- [x] Stage 4 & Stage 5: Pure RFC 5545 `.ics` parser & `.ics`/`.zip` multi-file import (`src/data/icsImport.ts` via `fflate`, `HomeRemindersTab.tsx`)
- [x] Stage 6: Workspace templates, parent/subworkspaces, `Main (Global)` move prompt, Notes default open editor + draft persistence, 5-item Thought history + copy, global cross-workspace search, Media tab (Drive routes + local LRU cache), quiet Drive auto-sync, tests & agent docs

## Latest completed work (2026-12-03)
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
2. Open the Android on-screen keyboard -> caret toolbar (`Word/Char`, `Start/End`, `Select word`, `Undo/Redo`, `Dictate`, `A-/A+`) stays docked above the keyboard and active line remains visible.
3. Tap `Enter` inside the editor -> inserts a newline cleanly; hold `← Word` / `→ Word` to verify continuous step repeat.
4. Edit without saving, tap `×`/Cancel -> confirms discarding changes; reopen after closing sheet externally to verify draft restore.

## Blockers
- **Git commit & push blocked in sandbox**: `/app/applet` contains no `.git` metadata directory, so staging small commits (without `Co-authored-by`), creating issue branches, opening PRs, and merging must be performed from your local git clone (`Musaamanipeace/panga-app`).



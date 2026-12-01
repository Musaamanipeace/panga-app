# NEXT.md — next phase

## Reminders upgrade & Google Calendar (.ics) import plan (6 sequential stages, brief v2)
- [x] Stage 1: Account-level cross-workspace reminders store (`src/data/accountDb.ts`, data layer, migration, snapshots, tests)
- [x] Stage 2: Views, plain/timed reminders, tick-to-delete/advance and repeats (`src/data/recurrence.ts`, `accountDb.ts` v2, `reminders.ts`, `HomeRemindersTab.tsx`, tests)
- [x] Stage 3: In-app timed alert banner, scheduler & notification settings (`src/data/reminders.ts`, `src/components/alerts/ReminderAlertBanner.tsx`, `src/components/settings/NotificationSetup.tsx`, `AppShell`, `Settings`)
- [x] Stage 4 & Stage 5: Pure RFC 5545 `.ics` parser & `.ics`/`.zip` multi-file import (`src/data/icsImport.ts` via `fflate`, `HomeRemindersTab.tsx`)
- [x] Stage 6: Workspace templates, parent/subworkspaces, `Main (Global)` move prompt, Notes default open editor + draft persistence, 5-item Thought history + copy, global cross-workspace search, Media tab (Drive routes + local LRU cache), quiet Drive auto-sync, tests & agent docs

## Latest completed work (2026-12-01)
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

## Remaining work (PLAN_ASSISTANT_ORB.md)
1. **Phase 1C Stage A (#20)**: Guard Exit, Sign out, Start afresh, and Upload JSON against unsynced Google Drive changes.
2. **Phase 1D (#24)**: Add Move button for saved thoughts (`workspaceMove.ts` target-first safety + `ThoughtTrain.tsx` picker + Undo snackbar).
3. **Phase 1B (#19)**: Thought editor with tappable word tokens, full-height `visualViewport`-aware sheet, and caret toolbar.
4. **Phase 1C Stages B–D (#21, #22, #23)**: Sync on page hide / next open, restore points (pending storage approval), and better conflict resolution.
5. **Phase 2 (#25)** → **Phase 3 (#26)** → **Phase 4 (#27)** → **Phase 5 (#28)** → **Phase 6 (#29)** → **Phase 7 (#30)**: Assistant bottom sheet, Floating Orb, Orb remote, Context actions & Large controls, Web search & missing actions, Polish & a11y.

## Open questions
- **Phase 1C Stage A (#20)**: How long should `syncBeforeLeave` wait for Google Drive sync before Exit/Sign out times out (suggested: **10s**)?
- **Phase 1D (#24)**: Confirm that moving a linked thought (with `taskId` / `noteId`) should warn the user and clear the stale link on the moved copy.
- **Phase 1B (#19)**: Confirm Enter behavior in the new-thought composer (suggested: send on desktop, newline on touch devices) and the tappable-word size limit (suggested: 5,000 words).
- Should `public/assets/aistudio/` uploaded attachment artifacts (such as `SKILL_ea7f9612.md`) be removed before committing in your local clone so they aren't checked into `public/`?

## Blockers
- **Git commit & push blocked in sandbox**: `/app/applet` contains no `.git` metadata directory, so staging small commits (without `Co-authored-by`), pushing a branch, opening a PR, and triggering GitHub CI / Vercel deploy must be performed from your local git clone (`Musaamanipeace/panga-app`).

## Suggestions (not approved)
- Remove transient attachment files from `public/assets/aistudio/` in your local clone before pushing if they are only meant for the chat session.
- Check whether `SETUP.md`, `CHANGES.md`, or `doc.md` contain pre-Google-Drive or pre-Daily-Insights instructions and update or archive them in a separate `docs` PR if still needed.


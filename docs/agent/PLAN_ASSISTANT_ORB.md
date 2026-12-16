# PLAN: Assistant redesign + Orb remote + thought editing and moving + sync safety

Save as `docs/agent/PLAN_ASSISTANT_ORB.md`. Follow it with the `follow-the-plan` skill: state the step before starting it, mark it done after, never reorder, skip, or substitute. Every phase follows `issue-branch-merge`, `small-commits`, `documentation-handoff`, and ends with `completion-report`.

## Goal

Make the AI assistant (user's own BYOK API key) premium, uncluttered, and usable one-handed, and let people operate the **whole app** from one movable floating circle, the **Orb**, like a remote control. The assistant must be able to chat about anything, search the web, and operate Panga (notes, folders, tasks, links, reminders, settings, navigation). Separately, make editing a thought precise and readable: place the caret exactly where needed (tappable words) and read the text while editing. Also make sure people never lose their latest work by pressing Exit or Sign out before Google Drive sync and conflict resolution have finished. Add a Move button to saved thoughts.

## Suggested order

Phase numbers stay as they are; this is the order to run them in. Data safety first, then the quick wins, then the redesign. The user can change it at any time.

1. Phase 0 (recon), then Phase 1 (four assistant bugs).
2. Phase 1C Stage A (guard Exit and Sign out), then Phase 1D (Move button for thoughts).
3. Phase 1B (thought editor), then Phase 1C Stages B, C and D, then Phase 1E (instant non-interrupting sync in `docs/agent/PLAN_INSTANT_SYNC.md`, plus standalone Stages H and I).
4. Phase 2 (chat sheet), Phase 3 (Orb), Phase 4 (remote), Phase 5 (context actions, big hands).
5. Phase 6 (web search, agent actions), Phase 7 (polish).

## Known bugs (from the user)

1. A failed prompt cannot be resent; the typed text is lost and only a Dismiss-able error shows.
2. Assistant replies cannot be copied.
3. Undo prompts cannot be cleared and stay on screen; the same action also fires a second Undo toast.
4. The screen is cluttered: header on 3 rows, undo strip, composer in the middle, 9+ separate approvals, a Close button and an × both, several scroll areas.

5. Editing a thought: the caret is hard to place exactly, and the text is hard to read while editing (see Phase 1B).
6. Sync: users press Exit or Sign out before sync and conflict resolve finish, leaving their newest work only on that device (see Phase 1C).

Root causes for bugs 1-4 (verified in `src/components/AssistantPanel.tsx`):
- `sendMessage` saves the user message and clears the input before the AI call; on error it only calls `setError`.
- Messages render as plain `{m.text}` with no actions.
- `undoEntries` is only ever emptied by actually undoing; `showToast` adds a second Undo.
- Approvals render as one Approve/Dismiss row per action.

## Rules for this plan (from the user; do not weaken)

- Work step by step. If stuck or a question is open: stop and ask a specific question. Never fill a gap with assumptions, placeholders, or mock data.
- One issue per phase, branch `type/<issue#>-short-name`, small commits `type(scope): imperative summary`, PR with `Closes #N`. Never push to the default branch. No `Co-authored-by` tag, ever.
- No new dependencies and no unrequested refactors without approval. If a markdown library seems needed, ask first (a small safe renderer is the default).
- No data-schema change (Dexie version bump, snapshot format) without asking first. Prefer none.
- Do not add anything that locks or restricts future development without approval.
- Do not write code that was not asked for or implied by this plan. Suggestions go in the report, not the code.
- UI: each fact appears once, in the best place (`ui-no-redundancy`).
- After every phase: update `docs/agent/PROGRESS.md` (done, links, files, real check results), `docs/agent/NEXT.md` (remaining work, questions, blockers), and **`README.md`** if features, shortcuts, settings, or setup changed.
- Checks before every PR, with real output: `npx tsc -b`, `npx vitest run`, `npx oxlint`, `npm run build`. If a command cannot run, give the exact command and ask the user to paste the output.

## Design spec (the target)

**Look:** calm, 8pt grid, one accent purple `#6D28D9` (tint `#F2EEFB`, text `#1F1B2E`, muted `#5F5A73`, border `#E3DEF1`), radii 16-24, soft shadows, consistent line icons (no emoji), inputs 16px+, motion 180-250ms, press scale 0.96, subtle haptics where `navigator.vibrate` exists, `prefers-reduced-motion` respected, full dark-mode parity. Tap targets at least 44px (48px preferred, 64px in Large controls).

**Chat sheet:** bottom sheet about 85% height, drag handle, swipe down to close. One header row: title, workspace chip, History, New, Close. Composer pinned to the bottom and keyboard-aware (`visualViewport`), with Web toggle, suggestion chips, input, mic, send (Stop while working). User messages in purple bubbles on the right; assistant replies as plain formatted text. Under each reply: Copy, Regenerate, Read aloud, Save as note/task. Tool steps as collapsed chips ("Read 9 thoughts · Drafted 12 changes"). Clarifying questions as chips above the composer. Contextual empty state.

**Plan card:** all pending actions in one card: "Plan · N changes", grouped counts, Approve all / Review (per-item toggles) / Dismiss. Deletions listed separately in red and always confirmed, never inside Approve all without a confirmation.

**Undo:** one snackbar for the latest batch only ("Created 12 items · Undo"), auto-dismiss about 8s, swipe or × to dismiss, no duplicate toast. Full list lives in History, Activity, with expiry and a Clear button.

**Orb:** draggable (8px threshold), snaps to left/right edge, remembers side and height per device (not in JSON backups), tucks half-hidden after 3s idle, hides above the keyboard, sizes M 56 / L 72 / XL 88, left-hand mode, Reset position. Shows status: listening, thinking, approvals badge, reminder pulse, error dot. Replaces the AI, voice, and copy-selection floating buttons.

**Remote (tap on Orb):** fan of big buttons in an arc facing screen centre, each at least 56px with labels. Default six: Chat, Search (Panga or Web), Quick links, Thought, Go to, This screen. User can choose and order items in Settings; swipe rotates to a second page. Gestures: tap opens, drag moves, long-press is push-to-talk. Nothing else.

**Big hands:** global **Large controls** setting scales all tap targets and spacing across the app. Optional **Remote-only mode** hides the bottom tab bar; normal navigation is always one setting away.

## Phase 0: Recon (no code)

- [x] 0.1 Read `AGENTS.md`, `docs/agent/USER_RULES.md`, `PROGRESS.md`, `NEXT.md`, `DECISIONS.md`, and the skills listed in AGENTS.md.
- [x] 0.2 Read: `src/components/AssistantPanel.tsx`, `src/components/ThoughtTrain.tsx`, `src/sync/` (all files), `src/components/DriveSyncReviewModal.tsx`, `src/auth/session.ts`, `src/data/workspaceMove.ts`, `src/data/workspaceState.ts`, `src/data/thoughts.ts`, `src/components/GlobalWorkspacePrompt.tsx`, `src/ai/agent.ts`, `src/ai/chat.ts`, `src/data/conversations.ts`, `src/components/ui.tsx` (toasts), `src/voice/VoiceProvider.tsx`, `src/components/SelectionCopy.tsx`, `src/components/home/ShortcutsBar.tsx`, `src/data/shortcuts.ts`, `src/components/AppShell.tsx`, `src/pages/Settings.tsx`, `src/index.css` (assistant/drawer/toast), `src/styles/panga-ui.css`, existing tests under `src/components/__tests__/`.
- [x] 0.3 Run the four checks on a clean checkout and record the baseline.
- [x] 0.4 Find how settings are stored today (IndexedDB table, localStorage, or both) and which are included in JSON snapshots. Report; do not change.
- [x] 0.5 Create the issues below (one per phase) with acceptance criteria copied from this file. Report the issue numbers.

Stop. Give the completion report. Wait for the user to say go.

## Phase 1: Fix the four bugs (issue: "Assistant: retry, copy, undo, clutter quick fixes")

Branch: `fix/<issue#>-assistant-quick-fixes`.

- [x] 1.1 **Retry.** Keep the user message visible when a turn fails. Mark it failed (prefer component state keyed by message id; if persistence needs a schema change, stop and ask). Show inline "Failed · Retry · Edit". Retry re-runs the turn without adding a duplicate user message. Edit puts the text back in the composer. Never clear the input before the send succeeds or the text is recoverable.
- [x] 1.2 **Copy.** Add a Copy button under every assistant message (`navigator.clipboard` with a safe fallback), showing a short "Copied" confirmation. Copy plain text of that message.
- [x] 1.3 **Undo.** Remove the permanent undo strip. Keep one snackbar for the latest batch only, auto-dismiss at about 8s, dismissable by × and swipe. Remove the duplicate Undo toast. Move older undo entries to History, Activity, with expiry (suggest 24h; confirm with the user) and a Clear button. Undo must still work from Activity until expiry.
- [x] 1.4 **Clutter, minimum.** Header on one row (title, New, Close). Remove the duplicate bottom Close button. Composer pinned to the bottom. One scroll area for the conversation.
- [x] 1.5 Tests: retry keeps text and does not duplicate the message; copy writes the message text; undo snackbar auto-dismisses and Activity keeps entries until expiry or Clear; layout regression test updated.
- [x] 1.6 Docs handoff (PROGRESS, NEXT, README if user-visible text changed) and completion report.

Acceptance: all four bugs gone on a 390px-wide phone viewport; nothing in this phase changes agent behaviour.

## Phase 1B: Thought editor (issue: "Thoughts: precise caret placement and readable editing")

Branch: `feat/<issue#>-thought-editor`. Independent of the Orb; run it right after Phase 1.

Problem (verified in `src/components/ThoughtTrain.tsx`): editing opens a 2-row textarea inside a list row of a 400px-wide panel, next to Save and Cancel, so a long thought cannot be read while editing. The caret can only be placed by touch and drag with the phone magnifier. Enter saves, and phone keyboards have no Shift+Enter, so you cannot add a line break and can save by accident.

Approach (recommended; confirm with the user when they say go):
- Keep the native `<textarea>` for editing, so voice typing, spellcheck, undo and the on-screen keyboard keep working. Do **not** use contenteditable or a custom text engine.
- Make words tappable in a reading view. Tapping a word is how you **enter** editing with the caret already where you need it.
- Add a caret toolbar and a full-height editor so you can see what you are editing.

- [x] 1B.1 Pure helpers (follow the repo's existing utility-file convention): `tokenizeWords(text)` using `Intl.Segmenter` (granularity "word") with a whitespace-split fallback, returning `{text, start, end, isWord}`; `caretOffsetAfterWord(token)`: the caret goes right after the tapped word (the user's rule; simple and predictable). To insert before a word, tap the previous word or use Word back in the toolbar. Unit tests: punctuation, emoji, newlines, Swahili and mixed-language text, empty string, very long text.
- [x] 1B.2 Reading view: render the thought as tokens inside `white-space: pre-wrap` using text nodes only (no HTML injection). Each word has an effective tap height of at least 44px. The tapped word is highlighted as immediate feedback, then the editor opens with the caret right after that word (the highlight lives in the reading view; do not select the word inside the textarea, because typing would then replace it). Words are not individual focusable buttons (that floods screen readers): use one tap handler on the container that finds the tapped word (`caretPositionFromPoint` / `caretRangeFromPoint`, snapped with the word segmentation), with a span-based fallback. Tapping the empty area or past the last word puts the caret at the end. Native long-press selection must keep working. Keep the Edit button (caret at end).
- [x] 1B.3 Editor: a full-height sheet (reuse the Phase 2 sheet shell if it exists, otherwise a simple modal), not an inline row. The textarea fills the space at 17-18px, line-height 1.6, max width about 70ch on desktop. It must be `visualViewport`-aware so the keyboard never covers the caret, scroll the caret into view with a margin, and subtly highlight the current line or sentence.
- [x] 1B.4 Caret toolbar docked above the keyboard, buttons 48px: Word back, Word forward, Char back, Char forward, Start, End, Select word, Undo, Redo, Dictate (existing voice code), A- and A+ (font size, remembered). Arrows repeat while held. Use `setSelectionRange` only.
- [x] 1B.5 Keys: in the editor Enter inserts a newline, Ctrl/Cmd+Enter saves, Escape cancels (with a confirmation if the text changed). Ask the user how Enter should behave in the new-thought composer (suggestion: send on desktop, newline on touch devices).
- [x] 1B.6 Safety: keep the draft if the sheet closes by accident (restore on reopen until saved or cancelled), confirm Cancel when changed, no data loss on failed save.
- [x] 1B.7 Size limit: above a thought-size limit (suggest 5,000 words; confirm with the user) skip word tokens and use the plain textarea.
- [x] 1B.8 Tests: tap places the caret at the expected offset; toolbar moves the caret as described; Enter and Ctrl/Cmd+Enter behaviour; Cancel confirmation; draft restore; layout regression at 390px with a simulated keyboard. Give the user a short manual checklist for Android Chrome (their device).
- [x] 1B.9 Report where else the same editor would fit (Notes body, task notes, reminders). Do not apply it elsewhere without approval.
- [x] 1B.10 Docs handoff (README: how to edit a thought) and completion report.
- [ ] 1B.11 **Second stage, only after the user has tried 1B.1-1B.4:** word-snap selection. A "Pick words" toggle in the reading view: tap the first word, tap the last, and the range is selected snapped to word boundaries, then Replace (type or dictate), Delete, or Copy. Ask before building.

Acceptance: from the reading view, tapping a word on a phone opens the editor with the caret immediately after that word; any position in a 500-word thought is reachable in at most 3 taps (tap near it, then Word back or forward); the text being edited stays visible while the keyboard is open; a line break can be inserted on a phone.

## Phase 1C: Sync safety on Exit and Sign out (one issue per stage A-D)

Run right after Phase 1, and before 1B if the user prefers: this protects data. Each stage ships on its own.

Problem (verified in `src/sync/useGoogleDriveSync.ts`, `src/components/AppShell.tsx`, `src/auth/session.ts`, `src/sync/googleAuth.ts`):
- Auto-sync runs `AUTO_SYNC_DEBOUNCE_MS` (2.2s) after the last change, and only when Drive auto-sync is on, a Google token is active, and the device is online.
- **Exit** (`handleExit` then `exitToLanding`) and **Sign out** (`handleSignOut` then `googleSignOut`, which clears the token immediately) never check sync status. Leaving within 2.2s, while offline, with an expired token, or with an unresolved conflict leaves the newest work only on this device while Drive and other devices keep an older copy. After Sign out the token is gone, so nothing can sync until the user signs in again.
- The local database is kept on Exit, so this is "not backed up", not "deleted". The dangerous paths are the destructive ones: **Start afresh** (wipes local data), **Upload JSON** (replaces local data), and pulling from Drive during a conflict. Those must never run over unsynced work without a safety copy.

Solution (layers): know when work is unsynced, sync before leaving, never leave silently, keep a safety copy before any overwrite, and make conflicts resolvable without losing text.

### Stage A: Guard Exit, Sign out and destructive actions (smallest, biggest win)

- [x] 1C.1 Add a pure `getSyncReadiness()` in `src/sync/` returning `synced`, `dirty` (changes not on Drive), `blocked` (offline, needs reconnect, error, or conflict), or `local_only` (not signed in), plus the number of waiting changes. Build it from the existing baseline digest, `getLastLocalMutationAt()` and `deriveSyncIndicator`. Unit-test every state.
- [x] 1C.2 Add `syncBeforeLeave({ timeoutMs })`: runs the existing sync immediately (no debounce), waits for it with a timeout, and returns `done`, `conflict`, `offline`, `needsAuth`, `error`, or `timeout`. Reuse the existing push/merge code; do not invent a new sync protocol.
- [x] 1C.3 **Exit:** if `dirty`, show "Saving to Google Drive..." and exit on `done`. On `conflict`, open the sync review modal and exit only after it is resolved or the user picks "Exit anyway". On any other outcome, show a dialog: "N changes aren't backed up to Drive yet" with **Download JSON backup**, **Exit anyway (kept on this device)**, **Stay**. For `local_only` users, Exit proceeds, with a one-time hint that nothing is backed up and a Download JSON button.
- [x] 1C.4 **Sign out:** same guard, and the sync must finish **before** the token is cleared. If it cannot sync, the dialog also says that signing out stops syncing until the user signs in again and that local data stays on this device.
- [x] 1C.5 **Start afresh and Upload JSON:** refuse until synced, or until a restore point exists (Stage C), or until the user confirms after seeing how many changes are unsynced. Never wipe or replace silently.
- [x] 1C.6 Tests with fake timers: each readiness state and each outcome path, the token is not cleared before the sync finishes, the timeout path, and the dialogs. Use the same test doubles the existing sync tests use.

### Stage B: Sync sooner, finish on next open

- [x] 1C.7 Flush immediately when the page is hidden (`visibilitychange` to hidden, `pagehide`) instead of waiting 2.2s. This is best effort: a browser may stop the page before the upload finishes. Do not rely on a `keepalive` fetch, because its body limit is smaller than a snapshot.
- [x] 1C.8 On the next start, if local is dirty (last change after last sync), run the quiet sync first and show a non-blocking "Finishing your last backup..." banner. If it ends in a conflict, show a persistent "Sync needs review" card on Home (and the Orb dot from Phase 3), never a surprise modal while the user is typing.
- [x] 1C.9 Honest status in Menu and Settings: "Last backed up 3 min ago, 2 changes waiting", and a count badge on Exit when changes are waiting.
- [ ] 1C.10 Ask the user whether to add a desktop-only `beforeunload` warning when changes are waiting (mobile PWAs rarely fire it). Do not add it without approval.
- [ ] 1C.11 Check whether persistent storage (`navigator.storage.persist()`) is already requested and report. Add it only if approved; it protects local data from browser eviction.

### Stage C: Restore points (needs approval for the storage)

- [ ] 1C.12 Before any overwrite of local data (pull from Drive, applying a merge, Upload JSON, Start afresh, conflict resolution), save a restore point: the output of `exportSnapshot()` without media blobs. Keep the last 3 (confirm with the user). List them in Settings under "Restore points" with Restore and Delete. Store them in a **separate small IndexedDB database**, so the main Dexie schema and the JSON snapshot format do not change. Ask the user to approve this storage and its size cap before building.
- [ ] 1C.13 Tests: a restore point is created before each overwrite, Restore returns the data exactly, old points are pruned.

### Stage D: Better conflict resolution (recon first, then approval)

- [x] 1C.14 Recon, no code: read `DriveSyncReviewModal.tsx`, `mergeSnapshots` and `mergeTableRows`. Report which choices exist today, and whether **deletions** are tracked. The merge unions rows by id and keeps the newer edit, and tombstones were removed with Supabase, so an item deleted on one side may come back after a merge. Report this with a concrete example; do not change anything.
- [ ] 1C.15 Proposed UX (build only after approval): the recommended default is **Merge both**, with a plain summary ("From this device: 4 new, 2 edited. From Drive: 1 new, 3 edited"). Only items edited on both sides get a short list, each with Keep this device / Keep Drive / Keep both (the extra copy is labelled "conflict copy"). Text is never overwritten without a restore point.
- [ ] 1C.16 If 1C.14 shows deleted items coming back, propose a fix (for example a list of deleted ids) and wait for approval, because it changes the data format.
- [ ] 1C.17 Tests for merge outcomes and the new review modal.

Acceptance: Exit and Sign out never discard work silently. The user either sees it synced, or sees how many changes are not backed up and chooses (download JSON, exit anyway, stay). Sign out syncs before the token is cleared. No destructive action runs over unsynced work without a restore point or explicit confirmation. A conflict can be resolved without losing text from either side.

Docs: README gets a Sync section (what Exit and Sign out do, restore points, status wording); PROGRESS and NEXT per stage.

## Phase 1D: Move button for saved thoughts (issue: "Thoughts: move a saved thought to another workspace")

Branch: `feat/<issue#>-thought-move`. Small; can ship any time after Phase 1.

What exists (verified): `moveItemToWorkspace({ kind: "thought", id, targetWorkspaceId, sourceWorkspaceId })` in `src/data/workspaceMove.ts`, and `GlobalWorkspacePrompt.tsx`, which only appears right after something is created in Main (Global). There is no way to move a thought that is already saved.

- [x] 1D.1 Read `workspaceMove.ts` fully and report: (a) whether it deletes from the source workspace **before** inserting into the target (as read so far it does), which would lose the thought if the second step fails; (b) whether it calls `notifyLocalDataMutated` so Drive sync notices the change in both workspaces; (c) how `projectContext` on a thought is used and whether it needs updating on move.
- [x] 1D.2 Make the move safe: write to the target first, confirm the row exists there, then delete from the source; on any failure keep the source and show an error. Keep the change to that function minimal, and mention it in the report because the Main prompt uses the same code.
- [x] 1D.3 Add a **Move** button on each saved thought in `ThoughtTrain.tsx`, next to Edit. It opens a picker listing every workspace except the current one, **including Main (Global)**, as large tappable rows (not a tiny dropdown), labelled with `formatWorkspaceLabel`. It calls `moveItemToWorkspace` with the active workspace as the source.
- [x] 1D.4 Linked thoughts: a thought turned into a task or note carries `taskId` / `noteId` from the source workspace, and those items will not exist in the target. Show a short confirmation ("This thought was turned into a task in <workspace>. The link won't carry over") and clear the stale link on the moved copy. Ask the user to confirm this behaviour before building it.
- [x] 1D.5 After a move: a snackbar "Moved to <workspace> · Undo" (same pattern as Phase 1; Undo moves it back), refresh the list, no duplicate toast.
- [x] 1D.6 With only one workspace, hide Move or show it disabled with a one-line explanation.
- [x] 1D.7 Tests: the thought leaves the source and appears in the target; a failure in the target step keeps the source; moving into and out of Main; the linked-thought confirmation; Undo; the sync mutation event fires; the single-workspace case.
- [x] 1D.8 Docs handoff (README: thoughts can be moved between workspaces) and completion report.

Acceptance: from any workspace, a saved thought can be moved to any other workspace (Main included) in at most 3 taps, nothing is lost if the move fails, and it appears in the destination, including after the next Drive sync.

## Phase 1E: Instant background sync without interruption (+ Home default & editable Orb menu)

Full plan saved in `docs/agent/PLAN_INSTANT_SYNC.md` (builds on Phase 1C). Covers:
- Stages A–E (and gated Stage F): safe non-interrupting per-record remote apply (`isUserBusy()` / `whenIdle()`), cheap Drive metadata probe & idle scheduling, silent token renewal + Reconnect state, separate media upload lane, and quiet non-overlapping merge (with Phase 1C Stage C restore points prerequisite in E1).
- Stage H (independent): always open on Home (`/home?tab=Home`) and land on Home after switching workspaces.
- Stage I (independent): edit and arrange the Orb remote ring menu directly inside Settings → Orb via a shared `OrbRingEditor` component.
- Open questions Q1–Q7 are tracked in `docs/agent/PLAN_INSTANT_SYNC.md` and `docs/agent/NEXT.md`.

## Phase 2: Chat sheet redesign (issue: "Assistant: bottom-sheet chat UI")

Branch: `feat/<issue#>-assistant-sheet`. Split into small commits per sub-step.

- [x] 2.1 Split `AssistantPanel.tsx` (about 518 lines) into focused components: `ChatSheet`, `MessageList`, `MessageActions`, `Composer`, `PlanCard`, `UndoSnackbar`, `ConversationHistory`. No behaviour change in this step; tests still pass.
- [x] 2.2 Bottom sheet shell: about 85% height, drag handle, swipe-down to close, Escape closes, focus is trapped and restored, safe-area insets respected, keyboard-aware composer via `visualViewport`.
- [x] 2.3 Messages: user bubbles right, assistant plain text with safe lightweight formatting (paragraphs, lists, bold, inline and block code). No new dependency without approval. Collapsible tool-step chips. Workspace chip in the header.
- [x] 2.4 Plan card: group pending actions by type and count; Approve all, Review (per-item toggle), Dismiss. Deletions in a separate red section with a confirmation. Keep the existing per-action execute path and Undo capture.
- [x] 2.5 Autonomy setting in Settings: "Ask every time" (default), "Auto-approve creates, ask for deletes", "Auto-approve all except deletes". Ask the user before changing the default.
- [x] 2.6 Clarifying questions as chips above the composer; contextual empty state with up to four suggestion chips; Stop button while a turn runs.
- [x] 2.7 Tests for each component and for the plan card grouping, per-item toggle, delete confirmation, and autonomy modes.
- [x] 2.8 Docs handoff and completion report.

Acceptance: the 12-action example appears as one card with one Approve all; the conversation is the largest thing on screen at 390px; no double Close; no duplicated information.

## Phase 3: The Orb (issue: "Floating Orb: drag, snap, persist")

Branch: `feat/<issue#>-orb`.

- [x] 3.1 `Orb` component with Pointer Events and `setPointerCapture`; 8px drag threshold so taps never become drags.
- [x] 3.2 Snap to nearest side with a small haptic; store side and vertical fraction per device and orientation using the settings storage found in 0.4; exclude from JSON snapshots unless the user decides otherwise (ask).
- [x] 3.3 Idle tuck-away after 3s; tap wakes; hide or dock above the keyboard; never overlap the bottom tab bar or safe areas.
- [x] 3.4 Settings, Orb section: size (M/L/XL), left-hand mode, Reset position.
- [x] 3.5 Status states: listening, thinking, approvals badge, reminder pulse, error dot (tap to retry), sync pending or conflict dot.
- [x] 3.6 Merge the AI FAB, voice FAB, and copy-selection FAB into the Orb. Selection copy appears only while text is selected. Remove the old buttons and fix the z-index layers.
- [x] 3.7 Keyboard access: focusable, Enter/Space opens, arrow keys move it, Escape closes.
- [x] 3.8 Tests: drag vs tap, snapping, persistence, reset, keyboard move, no overlap with tab bar.
- [x] 3.9 Docs handoff (README: new Orb behaviour and settings) and completion report.

## Phase 4: The Remote (issue: "Orb remote: ring, quick links, Go to")

Branch: `feat/<issue#>-orb-remote`.

- [x] 4.1 Ring layout: items on an arc facing screen centre, at least 56px with labels, 12px gaps; works at both edges and at top/bottom positions (recompute the arc so nothing leaves the viewport).
- [x] 4.2 Default items: Chat, Search, Quick links, Thought, Go to, This screen.
- [x] 4.3 **Quick links**: show the user's existing shortcuts (`src/data/shortcuts.ts`) in a large-row sheet anchored to the Orb's side; tapping opens the target. Reuse the data layer; no mock data.
- [x] 4.4 **Search**: toggle between Panga search (existing global search) and Web (wired in Phase 6; until then hide the Web option, do not fake it).
- [x] 4.5 **Go to**: large rows for Task lists, Links, Notes, Reminders, Clipboard, Media, Daily insights, Track record, Settings, plus the workspace switcher.
- [x] 4.6 **Thought**: opens the existing Thought capture with the keyboard up; long-press on the Orb starts push-to-talk using the existing voice code.
- [x] 4.7 Settings: choose and order ring items; second ring page via swipe.
- [x] 4.8 Tests and docs handoff; completion report.

## Phase 5: Context actions and big-hands support (issue: "Orb: This screen actions, Large controls")

Branch: `feat/<issue#>-orb-context-large`.

- [x] 5.1 "This screen" actions by route/tab, using existing handlers only: Notes (new, move, delete, read aloud, proofread), Tasks (add, tick next), Reminders (add), Links (add), Clipboard (clear, save as note/task), and while editing a thought: Dictate and Word back/forward. List any action that needs new app logic and ask before building it.
- [x] 5.2 **Large controls** setting: scale tap targets (48 to 64px), spacing, and font across the app via design tokens, not one-off overrides. Verify the main screens at 390px.
- [x] 5.3 **Remote-only mode** (optional setting): hides the bottom tab bar; normal navigation is always one setting away; a clear first-use explanation.
- [x] 5.4 First-run hint for the Orb (dismissible, shown once).
- [x] 5.5 Tests (layout regression at Large controls), docs handoff, completion report.

## Phase 6: Web search and "use the whole app" (issue: "Assistant: web search + missing app actions")

Branch: `feat/<issue#>-assistant-web-and-actions`.

- [x] 6.1 **Verify before building.** For each supported provider (OpenRouter, Google Gemini, OpenAI, Anthropic, xAI, Groq), check the provider's current official docs for a built-in web search or grounding option usable with the user's own key from the browser. Report a table: provider, supported (yes/no), how, source link. Do not guess. Wait for the user's approval of the approach.
- [ ] 6.2 Implement the approved approach per provider with a **Web** toggle in the composer. Show source chips under answers. For providers without support, say so plainly in the UI; do not fall back silently. Do not route searches through the Express server unless the user approves (keys must stay on device).
- [x] 6.3 Missing agent actions (each one approval-gated like other writes): change settings (theme, notification tone, Orb size), switch workspace, export a backup, open a specific note or list by id, move a thought (or note or link) to another workspace using `moveItemToWorkspace`. Add them to the action list in `src/ai/agent.ts` with descriptions, destructive flags where relevant, undo where possible, and tests.
- [x] 6.4 Tests, docs handoff (README: web search and new assistant abilities), completion report.

## Phase 7: Polish, accessibility, verification (issue: "Assistant and Orb: polish and a11y")

- [x] 7.1 Visual pass against the design spec: spacing, type scale, icons, dark mode parity, reduced motion.
- [x] 7.2 Accessibility: screen-reader labels on every icon button, focus order, 4.5:1 text contrast, live region for new messages, Orb and ring operable by keyboard.
- [x] 7.3 Phone checks at 360, 390, and 430px widths, with the keyboard open, in both hands modes, and with Large controls.
- [x] 7.4 Remove dead code and unused CSS left by the old FABs and drawer; update `CHANGES.md`.
- [x] 7.5 Final docs handoff and completion report.

## Out of scope (do not build without approval)

Real-time or CRDT sync, a Panga server for sync, cloud sync of Orb settings, new AI providers, voice-only assistant mode, multi-agent features, any telemetry, any change to the JSON snapshot format.

## Open questions for the user (ask before the phase that needs them)

1. Undo history expiry (default suggestion: 24h)?
2. Should Orb position be included in JSON backups (default: no)?
3. Autonomy default: keep "Ask every time"?
4. Approve the web-search approach per provider (after step 6.1).
5. Thought editor: Enter behaviour in the new-thought composer, the size limit for tappable words, and whether to reuse the editor for notes and tasks (Phase 1B).
6. Sync safety: how long to wait for sync before Exit or Sign out (suggest 10s), whether to add a desktop `beforeunload` warning, whether restore points may live in a separate small IndexedDB database (suggest keep last 3, size cap to confirm), whether the conflict default should be "Merge both", and how to handle deletions if the merge can bring deleted items back (Phase 1C).
7. Moving thoughts: confirm what should happen to a thought's task or note link when it moves (suggestion: warn, then clear the link), and whether to add multi-select Move later (Phase 1D).

## Completion report reminder

Use the standard format: Completed (with issue/PR links), Not done/blocked, Open questions, Suggestions (not implemented), Skills used, Anything mocked, assumed, or deviating ("none" if none), and **Docs updated** (PROGRESS, NEXT, README, USER_RULES, DECISIONS, or "none, because ...").

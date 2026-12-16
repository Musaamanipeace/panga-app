# PLAN: Instant background sync that never interrupts typing or navigation (plus: always open on Home, editable Orb menu)

Put this file in `docs/agent/PLAN_INSTANT_SYNC.md`. It can also be inserted into `PLAN_ASSISTANT_ORB.md` as Phase 1E (it builds on Phase 1C). Read AGENTS.md, USER_RULES.md, PROGRESS.md and NEXT.md first.

## Status (2026-12-16)

"In code" means found by reading the source. Nothing below was run on 2026-12-16 (no installed dependencies).

| Stage | State |
|---|---|
| A, B, C, D | In code. Fixed 2026-12-16: a delayed or held remote change could overwrite newer local edits. Open: B7 (real long-task numbers from the Galaxy A07). |
| E | E3 in code (a conflict only sets the status). **E1, E2, E4 blocked**: they need restore points (Phase 1C Stage C, storage not approved) and an answer to Q2. |
| F | Blocked by design. |
| H | In code. Landing redirects (H.3) finished 2026-12-16. Open: H.7 (device check). |
| I | In code. Open: I.8 (device check). |

## Goal

Changes made on one device reach Google Drive within seconds and appear on the other devices within about half a minute, on the free tier, **without ever** stealing focus, moving the caret, changing the route or workspace, clearing undo history, or opening a dialog while the user is working.

## What the code does today (verified by reading the repo; not yet run)

Files: `src/sync/useGoogleDriveSync.ts`, `googleDriveSync.ts`, `googleAuth.ts`, `googleDriveMedia.ts`, `snapshot.ts`, `src/data/accountSettings.ts`.

1. **Auto-push already exists and is on by default.** A local edit fires `panga-local-mutated`, then a 2.2 s debounce, then `runQuietAutoSync`. It also flushes on tab hidden, `pagehide`, `online` and startup. So the "manual only" feel has other causes (items 2 to 5).
2. **The token silently dies after about an hour.** Google's token flow gives a ~3600 s access token. `getDriveAccessToken()` returns `null` once it expires and never tries to renew it. `runQuietAutoSync` then returns without a message. Auto-sync stops until the user clicks sign-in.
3. **Nothing pulls remote changes on its own.** A remote check only happens inside a sync run, and runs start only after a local edit, on startup, or on `online`. There is no check on focus, on tab visible, or on a timer. Another device's changes are not noticed until this device edits something.
4. **Every run is heavy.** `inspectDriveSync` exports the whole local database and downloads the whole `panga-backup.json` before it decides anything, even when nothing changed. This matches the slow syncing and crashing screens you reported on Dec 12.
5. **Applying a pull is a full restore.** `pullSnapshotFromDrive` calls `importSnapshot`, which: clears undo history, resets or re-sets the session, replaces the workspace list, calls `setActiveWorkspaceId(...)` and `switchWorkspaceDb()` (the remote copy's active workspace can replace the one you are in), and re-imports every workspace. It then fires the global `panga-data-updated`, which more than 15 panels listen to and reload on. This is the part that can interrupt typing and moving between routes.
6. **Media blocks JSON sync.** `uploadPendingMediaToDrive(token)` runs first inside the same in-flight promise, so a large upload delays the JSON sync and also `syncBeforeLeave`.
7. **Good, keep it:** when a sync finds a conflict while the user works, it records it without a modal (comment in `runQuietAutoSync`). Merging still needs user confirmation.

Not yet verified (check in the stage that needs it): whether each text editor keeps its draft safe when `panga-data-updated` fires; whether media uploads are resumable; what `restoreAccountSettings` overwrites when a pull runs (BYOK keys travel through `includeSecrets: true`).

## Rules for this plan (from the user; do not weaken)

- Step by step. If stuck or a question is open, stop and ask a specific question. No assumptions, placeholders or mock data.
- One issue per stage, branch `type/<issue#>-short-name`, small commits `type(scope): imperative summary`, PR with `Closes #N`. Never push to the default branch. No `Co-authored-by`.
- **No new dependency, no Dexie version bump and no snapshot-format change without asking first.** Stages A to E need none of these. Stage F does and is blocked until approved.
- Do not lock or restrict future development without approval. No unrequested refactors.
- UI: each fact appears once, in the best place (`ui-no-redundancy`). Sync state lives in the existing status indicator (`syncStatus.ts`), not in new banners.
- After every stage: update `docs/agent/PROGRESS.md`, `NEXT.md`, and `README.md` if settings or behaviour changed.
- Before every PR, with real output: `npx tsc -b`, `npx vitest run`, `npx oxlint`, `npm run build`.

## The "never interrupt" contract (every stage must keep it)

1. Sync never opens a modal, toast with action, route change, workspace switch, focus change or scroll jump.
2. Remote data is never applied while the user is busy. **Busy** means: a focused input, textarea or contenteditable; any `keydown`, `input` or IME composition within the last 3 s; an open modal; a drag in progress.
3. Remote data is applied **per record, in place**, keyed by id. Panels update their lists without remounting an open editor.
4. Device-local state is never replaced by a pull: active workspace, session, undo history, theme, per-device sync selection, device settings.
5. Heavy work (export, digest, JSON stringify) runs only when the user is not busy, in idle time, in small chunks. The one exception is the existing flush when the tab is hidden or the user leaves.
6. Anything that cannot be done quietly becomes a single status state (Update ready, Reconnect, Conflict). The user acts on it when they choose.

## Stage A: Make applying a remote change safe (do this first; auto-pull must not ship before it)

- [ ] SYNC.A1 Add `isUserBusy()` and `whenIdle()` in `src/sync/` (pure, unit-tested). Use `document.activeElement`, last-input timestamp, composition events, and the modal and drag flags the app already has. No per-editor wiring needed.
- [ ] SYNC.A2 Add `applyRemoteSnapshot(remote, { preserveDeviceState: true })` beside `pullSnapshotFromDrive`. It must not call `clearHistory`, `setSession`, `resetGuestSession`, `setActiveWorkspaceId` or switch workspace DBs. Audit `restoreAccountSettings` and list exactly which settings a pull may overwrite; secrets (BYOK keys) stay device-level unless the user decided otherwise. **Ask before changing what overwrites what.** Keep the old full restore for "Download from Drive" and restore actions that the user triggers.
- [ ] SYNC.A3 Apply per record: for each store and workspace, upsert changed ids, delete tombstoned ids, leave unchanged rows untouched. If a record is the one currently open in an editor, hold it as `pendingRemote` and do not touch it.
- [ ] SYNC.A4 Add a scoped event `panga-remote-applied` with `{ workspaceIds, stores, ids }`. Keep `panga-data-updated` for local changes. Migrate panels one at a time, editors first (NotesPanel, ThoughtTrain, ThoughtStream, TaskListsHome, HomeRemindersTab, ClipboardPanel), then the rest. Each panel refreshes in place; it keeps scroll position and any open editor.
- [ ] SYNC.A5 Deferral: if busy, queue the apply and run it from `whenIdle()`. The status indicator shows **Update ready** while it waits. If the user stays busy for a long time, nothing is forced.
- [ ] SYNC.A6 Tests: while a textarea holds focus and text, an incoming remote apply leaves its value, caret, scroll and route unchanged; the active workspace stays the same after a pull whose remote active workspace differs; undo history survives; a record open in an editor is held, then applied after blur.

## Stage B: Notice remote changes cheaply, and stop doing wasted work

- [ ] SYNC.B1 Add a probe: `files.get(fileId, fields=version,modifiedTime,md5Checksum)`. It is one tiny request on the existing `drive.file` scope. Only download `panga-backup.json` when the probe differs from the saved baseline.
- [ ] SYNC.B2 Skip `exportSnapshot()` when there has been no local mutation since the baseline (use the existing mutation counter). Run the digest only when something changed.
- [ ] SYNC.B3 Pull triggers, all through the existing single-flight lock: tab becomes visible, window focus, `online`, and a timer of about 25 s (with jitter) while the tab is visible, online and not busy. Back off toward 2 minutes when nothing changes; reset on any change. No timer while hidden.
- [ ] SYNC.B4 Idle scheduling for export, digest and stringify: `requestIdleCallback` with a timeout fallback, split into chunks, never started while `isUserBusy()`.
- [ ] SYNC.B5 Keep the 2.2 s push debounce. Add a max wait so a very long editing session still syncs at the next pause, not mid-keystroke.
- [ ] SYNC.B6 Tests with fake timers: probe equal means no download and no export; hidden tab means no timer; backoff and reset; no sync work starts while busy.
- [ ] SYNC.B7 Dev-only measurement: log `PerformanceObserver` long tasks during a sync on a mid-range phone (Samsung Galaxy A07) and paste the real numbers in PROGRESS.md.

## Stage C: The token must not silently die

- [ ] SYNC.C1 Renew the Google token about 5 minutes before expiry using the existing `requestToken` with `prompt: ""`. This works without a popup only when the user already consented and is still signed in to Google. It must never open a visible popup while the user is busy.
- [ ] SYNC.C2 If renewal fails: show the single status state **Reconnect Google Drive**. Local changes stay queued (dirty). The next tap on that status renews inside the user's gesture, so the browser allows it.
- [ ] SYNC.C3 On a 401 from Drive: renew once and retry once; otherwise go to Reconnect. No error toast while the user is typing.
- [ ] SYNC.C4 Tests with fake timers: renewal timing, failure path keeps the queue, retry after reconnect pushes the waiting changes.
- [ ] SYNC.C5 Document the limit in SETUP.md: with this kind of token the user sometimes has to tap Reconnect. Fully invisible renewal needs a server holding a refresh token (see question Q3).

## Stage D: Media gets its own lane

- [ ] SYNC.D1 Take `uploadPendingMediaToDrive` out of the JSON sync's critical path. JSON sync never waits for media; media never holds the sync lock.
- [ ] SYNC.D2 One upload at a time, started only when not busy, paused offline, honouring `navigator.connection.saveData` where present. The existing pending-media tracking is the queue; no new tables.
- [ ] SYNC.D3 Check whether uploads are resumable. If not, use Drive's resumable upload for files over about 5 MB so a dropped connection resumes instead of restarting.
- [ ] SYNC.D4 Remote media downloads happen lazily when an item is viewed, never as part of applying a pull.
- [ ] SYNC.D5 Tests: a large pending upload does not delay a JSON push; offline pauses and resumes.

## Stage E: Conflicts without interruption

- [ ] SYNC.E1 Before any automatic apply, create the restore point from Phase 1C Stage C. If that stage is not done yet, stop and ask.
- [ ] SYNC.E2 (needs approval, Q2) When changes do not overlap, merge silently with the existing `mergeSnapshots`, then push. Overlapping edits to the same record are a true conflict.
- [ ] SYNC.E3 A true conflict only sets the **Conflict** status. The review modal opens when the user taps it, never on its own.
- [ ] SYNC.E4 Tests: non-overlapping edits merge; overlapping edits surface as Conflict; no modal opens while busy.

## Stage F: Optional later (blocked until approved)

- Per-workspace or per-item Drive files so a sync moves only what changed (needs a snapshot-format change).
- A tiny server holding refresh tokens and receiving Drive `changes.watch` webhooks, then pushing to the app. Real push, but it adds server cost, secret handling and privacy duties, and watch channels expire and must be renewed.

Do not start Stage F without an explicit decision.

## Stage H: Always open on Home (separate small issue; no schema change; independent of Stages A to F)

Goal: opening Panga, or picking a workspace, always lands on the Home overview, whatever workspace or tab was used last. From Home the user reaches any resource.

Why it opens on Tasks today (verified by reading the repo; not yet run):
- `src/pages/PangaHome.tsx` line 72: `normalizeHomeTabId(raw) ?? "TaskFlow"`. A bare `/home` has no `tab` parameter, so it renders **TaskFlow**. The Home overview only renders for `/home?tab=Home`.
- `src/shortcuts.ts` `homeTabRoute("TaskFlow")` returns the bare `/home`, so the Tasks tab *owns* the bare route.
- `vite.config.ts` line 46: PWA `start_url: "/home"`. Every launch of the installed app opens Tasks.
- Many redirects use `navigate("/home")` and so land on Tasks: Landing (5 places, including "continue local"), the catch-all `*` route, Profile back, Orb Customize (2), and AppShell after restoring a JSON backup and after Start afresh.
- Picking a workspace does not go Home. `WorkspaceSwitcher.handleSwitch` switches and stays on the current route. `OrbGoToSheet.selectWorkspace` navigates to `activeRoute`, the tab you were already on.
- `OrbGoToSheet` line 181 already treats `/home` as Home, while the page renders Tasks for it. That mismatch goes away with this fix.

Steps (each a small commit; one issue):
- [ ] H.1 Add a pure `resolveHomeTab(params)` in `src/shortcuts.ts`. Rule: an explicit `tab` wins. With no `tab` but any item deep-link parameter (`task`, `note`, `link`, `reminder`, `list`, `folder`, `media`, `clip`, `vocab`, `id`, `view`), keep today's TaskFlow behaviour so old bookmarks still work. With no `tab` and no deep-link parameter, return **Home**. Use it in `PangaHome` instead of `?? "TaskFlow"`.
- [ ] H.2 `homeTabRoute("TaskFlow")` returns `/home?tab=TaskFlow` (it must stop owning the bare route). Update every caller and test that assumed `/home` means Tasks (search for `"/home"` and `homeTabRoute`).
- [ ] H.3 Launch: change PWA `start_url` to `/home?tab=Home`. Change the in-app redirects (Landing, catch-all `*`, Profile back, Orb Customize, AppShell restore and Start afresh) to `/home?tab=Home`. A browser refresh of a deep page keeps that page; only a fresh launch goes Home.
- [ ] H.4 Workspace pick lands on Home: `WorkspaceSwitcher.handleSwitch` navigates to `/home?tab=Home` after a successful switch; `OrbGoToSheet.selectWorkspace` and the switch at `OrbQuickLinksSheet.tsx` ~line 225 navigate to `/home?tab=Home` instead of `activeRoute`, including when the picked workspace is already active.
- [ ] H.5 Leave unchanged: switches that exist to open a specific item (`GlobalSearch`, and the "switch to this workspace" buttons in Media, Lists and Notes). Sync must never navigate (see the contract above).
- [ ] H.6 Tests: bare `/home` renders the Home overview; `/home?task=ID` still renders TaskFlow; `/home?tab=TaskFlow` renders TaskFlow; picking a workspace in the switcher and in the Orb sheet ends on `/home?tab=Home`; the manifest `start_url` is `/home?tab=Home`; Orb marks Home active on bare `/home`.
- [ ] H.7 Real-device check on the Galaxy A07: installed PWAs can keep the old start URL until the browser refreshes the manifest. If it still opens Tasks after an update, remove and reinstall the PWA and report what happened in PROGRESS.md. Do not claim success without that result.
- [ ] H.8 Update README (shortcuts and navigation notes) and PROGRESS/NEXT.

## Stage I: Edit and arrange the Orb menu from Settings (separate small issue; no schema change)

Goal: from Settings, the user can choose which actions appear in the menu that opens when the Orb is pressed, and set what comes first and last.

What exists today (verified by reading the repo; not yet run):
- Pressing the Orb opens the **remote ring** (`OrbRemoteRing.tsx`). Its items are `prefs.remoteItems` in `src/components/orb/orbPrefs.ts`. Defaults: chat, hide_orb, quick_links, thought, go_to, this_screen, paste, customize, settings. `search` can be added; `tabs` exists only as a static-bar tool.
- Only the first **6** items (`MAX_VISIBLE_RING_ITEMS`) show around the arc. The rest are reached with the Forward/Back buttons beside the Orb. The middle slot is the focus slot for the Execute button.
- Settings, Orb section (`OrbSettings.tsx`) edits only the **static bar tools** (maximum 3, with dropdowns and up/down buttons). The ring is edited on a separate page, `/customize` (`OrbCustomize.tsx`), by dragging handles or using Arrow Up/Down on a focused handle. The only link to it is a button at the very bottom of the Orb section, and the Orb's own "Customize" item. That is why it looks as if the menu cannot be edited.
- The ring editor has no up/down buttons, so on a phone it depends on touch-dragging. There is no "move to first" or "move to last".
- Orb preferences live in browser storage on the device (`panga_orb_prefs_v1`). They are not part of the Drive snapshot, so a new arrangement does not travel to other devices.

Steps (each a small commit; one issue):
- [ ] I.1 Extract the ring editor from `OrbCustomize.tsx` into one shared `OrbRingEditor` component. It must read and write the same `remoteItems`; no second copy of the logic.
- [ ] I.2 Render `OrbRingEditor` inside Settings, Orb section, directly under the static bar tools, so both menus are edited in the same place. Use the same slot layout the static tools use.
- [ ] I.3 Add touch-friendly controls on every row: **Up**, **Down**, **Move to first**, **Move to last**, **Remove**. Keep drag and Arrow keys. Keep "at least one item" (Remove disabled at 1) and "Reset ring defaults".
- [ ] I.4 Show where each item lands: the first 6 labelled **On the ring**, the rest **Reached with Forward / Back**, and the middle focus slot tagged. Compute this from the real `getVisibleRingItems` and `getMiddleFocusIndex`, not a copy of their logic.
- [ ] I.5 The pool of addable actions comes from `ALL_REMOTE_ITEM_IDS`. Do not add new actions without approval (see Q7).
- [ ] I.6 `/customize` keeps the typing tools and renders the same shared ring editor (see Q6). Change the Settings button to open only the typing tools.
- [ ] I.7 Tests: Up/Down/First/Last change `remoteItems` in the stored order; the visible-on-ring list matches `getVisibleRingItems`; Remove is blocked at one item; Reset restores `DEFAULT_REMOTE_ITEMS`; a change made in Settings is what the Orb ring shows next time it opens; storage key and shape unchanged.
- [ ] I.8 Real-device check on the Galaxy A07: reorder from Settings, press the Orb, and confirm the first and last items. Paste the result in PROGRESS.md.
- [ ] I.9 Update README (Orb settings) and PROGRESS/NEXT.

## Questions to answer before the stage that needs them

- **Q1 (Stage A5).** Default proposed: apply remote changes only when idle, and show **Update ready** otherwise. Confirm, or say if you would rather the app apply on the next route change.
- **Q2 (Stage E2).** Allow silent merge of non-overlapping changes after a restore point exists? Default proposed: yes.
- **Q3 (Stage C).** Accept the occasional Reconnect tap (no server), or approve a small server with refresh tokens for fully invisible renewal? Default proposed: no server.
- **Q4 (Stage F).** Is a snapshot-format change ever acceptable? Default proposed: not now.
- **Q5 (Stage H.5).** Confirm that Search results and the in-item "switch to this workspace" buttons keep opening the item they point to, instead of going Home. Default proposed: yes, they keep their target.
- **Q6 (Stage I.6).** Keep the ring editor in both Settings and `/customize` (same shared component), or only in Settings? Default proposed: both, one shared component.
- **Q7 (Stage I.5).** Should **Tabs** also be selectable in the ring menu (today it is a static-bar tool only)? Default proposed: no, until you say yes.

## Done means

- Typing continuously in a note on one device while another device edits a different note: caret, scroll, route and workspace never change; no focus loss; no dialog.
- An edit on device 1 shows on device 2 within about 30 s while device 2 is open, and on next focus otherwise.
- After 2 hours open, auto-sync still works or shows exactly one **Reconnect** state; no silent stop.
- A large photo upload does not delay text sync.
- Measured long tasks during sync on the Galaxy A07 are reported with real numbers.

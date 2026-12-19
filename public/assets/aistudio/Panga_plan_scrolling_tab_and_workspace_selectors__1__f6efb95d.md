# Panga: scrolling tab and workspace selectors

Follow-up plan, one change only · 19 Dec 2026 · approved, ready to build

## 0. Starting point

The master plan has already been run, so the app now has the ‹ name › stepper rows with “Tab 3 of 10” and “Workspace 1 of 4” from Stage C. This plan replaces them. It is a follow-up, not a rebuild: do not redo any other stage, and do not touch anything outside the files and tests listed here.

Follow AGENTS.md at all times: Supabase and Vercel only, no Firebase, no new dependency, and ask before any change not listed here.

## 1. What you asked for

- Remove the Back and Next buttons and the captions “Tab 3 of 10” and “Workspace 1 of 4”.
- Tab selector: one row listing every tab, scrolling sideways, with the active tab centred.
- Workspace selector: one row listing every workspace, scrolling sideways, with the active workspace centred, and a + chip at the end.
- Tapping a name that is not active switches to it.
- Tapping the active tab name opens a pop-up (a centred dialog, not a drop-down).
- Tapping the active workspace name opens a pop-up where you add, rename, archive and delete workspaces.

## 2. Behaviour

### Rows
- Both rows are horizontally scrollable lists of chips. The active chip is bold with a soft fill.
- When the active item changes, the row scrolls it to the centre. With “reduce motion” on in the phone, it jumps instead of animating.
- Scrolling is free, with gentle snapping. Chips at the edges are cut off, which tells you there is more.
- No wrap-around. Home is the first tab and the list simply ends.
- The workspace row ends with a + chip that opens the New workspace field in the pop-up.
- Archived workspaces are not shown in the row.
- Each chip is at least 44 px tall.

### Tab pop-up
- Opens from the active tab name.
- A jump list only: every tab, with the active one highlighted. Tapping a tab goes to it and closes the pop-up.
- No reorder and no hide. Tab order stays as it is today.

### Workspace pop-up
- Opens from the active workspace name.
- Lists every active workspace. Tapping a name goes to it and closes the pop-up.
- Each row has Rename, Archive and Delete icons.
  - Rename: the row turns into a text field. Save with the keyboard’s Done or the tick, cancel with Esc or the cross. Names are 1 to 40 characters and cannot repeat an existing active name.
  - Archive: the workspace leaves the row and moves to Archived (n) at the bottom of the pop-up. Its data is kept and keeps syncing. Restore from that list.
  - Delete: a confirmation dialog shows the workspace name and its item counts, for example “12 tasks, 4 notes”, and says it will be kept in Recently deleted for 30 days. Buttons: Delete and Cancel. After deleting, the app switches to the nearest workspace.
- The last remaining active workspace cannot be archived or deleted. Those two icons show a short message explaining why.
- New workspace button at the bottom: a name field, then Create. The app switches to it.
- Recently deleted (n) sits below Archived in the pop-up. Each entry shows the name, item counts and days left, with Restore and Delete forever (confirmation required). A restored workspace returns to the row.
- After 30 days a deleted workspace is removed for good. The app checks this when it starts. I chose 30 days because you said “a while”. Tell me if you want a different number.
- Deleting from the Archived list also goes to Recently deleted.

### Both pop-ups
- Centred dialog with a dimmed background, a title and a close button.
- Closes with the cross, a tap outside, Esc, or the phone’s Back button (the app adds a history entry while the pop-up is open, so Back closes the pop-up and does not leave the screen).
- Focus is kept inside the dialog, the first control is focused on open, and focus returns to the chip when it closes. The dialog uses role="dialog" and aria-modal.
- Opens and closes quickly. No animation under “reduce motion”.

## 3. Data

- Approved: a Dexie schema change adding an archived flag and a deleted-at date to workspaces, plus a sort order only if none exists. Step 1 reports what already exists, and only the missing fields are added.
- Deleted workspaces keep all their data until the 30 days pass, then the data is removed. Existing tombstone rules apply when Stage E syncs this.
- Tabs need no data change, because the tab pop-up is a jump list only.
- No other tables change. Nothing is sent to Supabase in this change. Stage E syncs the new fields later.

## 4. Files (names follow the master plan and are checked in the first step)

- Remove: skeleton/StepperNav.tsx and every use of it, including the captions and the Back and Next buttons it draws, and the stepper’s own tests.
- New: skeleton/ScrollSelector.tsx, a shared sideways chip row with centring and the + chip option.
- New: skeleton/ManageDialog.tsx, a shared centred dialog with focus handling and the Back button behaviour.
- Edit: TabSelector.tsx (row plus jump-list pop-up), WorkspaceSwitcher.tsx (row plus workspace pop-up), AppShell.tsx, panga-ui.css.
- Tests to update or add (the existing stepper and drop-down tests are replaced, not kept): AppShell, pangaUiSkeleton, screenDropdowns (the dropdowns are now pop-ups), layoutRegression, plus new tests for centring, switching, rename, archive and restore, delete with confirmation, Recently deleted restore and the 30-day purge, the last-workspace rule, the pop-up Back button and focus return.

## 5. Steps

1. Read the current StepperNav, TabSelector, WorkspaceSwitcher and AppShell, and report what exists: where the stepper is used, the old drop-downs, any archive flag, order field or deleted-at field, and how workspaces are stored. Write the findings in PROGRESS.md before changing anything.
2. Build ScrollSelector and ManageDialog with tests.
3. Wire the tab row and its pop-up.
4. Wire the workspace row and its pop-up, including archive and restore.
5. Remove StepperNav, the stepper captions and the old selector drop-downs. Update or delete the old tests that covered them.
6. Phone check by you: scroll both rows, switch tabs and workspaces, rename, archive, restore, delete, restore from Recently deleted, and press the phone’s Back button with a pop-up open.

## 6. Done when

- Both rows scroll sideways, the active name is centred after every change, and there are no Back and Next buttons.
- Tapping the active tab or workspace name opens a pop-up, and tapping any other name switches to it.
- You can add, rename, archive, restore and delete workspaces from the pop-up. Deleted ones appear in Recently deleted for 30 days and can be restored. The last workspace is protected, and delete asks for confirmation.
- Back, Esc and tapping outside close a pop-up. Keyboard and screen reader users can operate it.
- All tests pass in GitHub Actions and the app still builds for Vercel.

## 7. Not in this change

- Drag-to-reorder workspaces.
- Workspace colours or icons.
- Syncing the new fields to Supabase (Stage E).
- Search inside the pop-ups.

## 8. Decisions and questions

Approved on 19 Dec 2026:

1. Tab pop-up: a jump list only.
2. Dexie change for archive and delete fields: approved.
3. Deleted workspaces go to Recently deleted first.

Remaining question: is 30 days right for Recently deleted? I used 30 unless you say otherwise.

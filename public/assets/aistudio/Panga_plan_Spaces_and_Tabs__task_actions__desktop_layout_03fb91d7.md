# Panga plan: Spaces and Tabs, task actions, desktop layout

Prepared with Claude, 21 December 2026. Based on panga-app-main.zip and two screenshots. No code has been changed.

## What changes

| Request | What the code shows | Change |
| --- | --- | --- |
| Tabs and workspaces look alike | Two identical orange chip rows, tabs on top | Spaces row on top, each row with a fixed label card |
| Create a workspace quickly | A plus chip exists, but sits at the far end of the scroll, out of sight | Pin it beside the Spaces label |
| Counters drift on browser resize | Cards inherit `flex-wrap: wrap`, so a long one-line description widens the card’s contents | One CSS line |
| Delete and reminder on tasks | Delete is inside the ⋯ menu; reminders already support a task link | Add trash and bell buttons |
| Header sits toward the centre on PC | `.sk-header-inner` is capped at 720px | Remove the cap |
| “Syncing with Supabase” | Detail text in `src/cloud/syncEngine.ts` | Show “Syncing” only |

## Layout

```
[logo Panga •]                                  [search] [thought] [menu]
[ Spaces | + ]  Global   social network   tex work   Daily routine  →
[ Tabs       ]  Home   TaskFlow   Notes   Lists   Links   Clipboard  →
```

- The label cards stay still; only the names scroll.
- Tapping **Spaces** opens the existing workspace manager. Tapping **Tabs** opens the existing tab list.
- Tapping **+** opens the manager with the new-name field focused. The new space is selected and you land on Home.
- “Spaces” is used on this label only. Everywhere else still says “workspace”.
- Both cards have the same width so the two rows line up. Names keep the orange colour.

## Stage 1: quick fixes

One commit each.

1. **Counters.** In `src/styles/panga-ui.css`, add `flex-wrap: nowrap` to `.sk-card-v2`. This was reproduced in a headless browser at 681px: three of the first seven counters were out of place before, and all lined up after.
2. **Header.** Remove `max-width: 720px` and the auto margin from `.sk-header-inner`. Keep the 12px side padding. Page content stays centred at 720px.
3. **Sync text.** Label “Syncing”, with no detail line, so the tooltip and Menu do not repeat it. Update any test that expects the old text.

## Stage 2: Spaces and Tabs rows

Files: `SectionShell.tsx`, `ScrollSelector.tsx`, `TabSelector.tsx`, `WorkspaceSwitcher.tsx`, `panga-ui.css`.

1. Give `ScrollSelector` a fixed leading slot outside the scrolling track, holding a label button and an optional plus button. Remove the plus from the end of the track.
2. Pass “Tabs” and “Spaces” into it, wired to the dialogs that already exist.
3. In `SectionShell`, render the Spaces row first, then Tabs. Undo and redo stay at the right of the Spaces row.
4. Change `.sk-section-top` from `100vw` width to the true page width. `100vw` includes the desktop scrollbar, which can cut off the right edge.
5. Make sure the active name is still centred in the narrower track, at 360px and on a wide screen.

Settings, People, Profile and Wheel Typer hide the workspace row today. They will keep doing so, and show Tabs only.

## Stage 3: trash and bell on tasks

Button order: subtask, bell, move, trash, ⋯. Move still shows only where it does today.

**Trash**

- Deletes at once and shows a toast with **Undo**. The message says how many subtasks went with it.
- Linked reminders are deleted too, and Undo restores both.

**Bell**

- Opens a small sheet: In 1 hour, This evening (18:00), Tomorrow (09:00), Pick date and time. “This evening” is hidden after 18:00.
- Creates a reminder with the task’s title, `linkedEntityType: "task"` and the task’s id. The task stays where it is.
- A filled bell means a reminder exists. Tapping it lets you change or remove it.
- Completing the task completes its one-off reminder. A repeating reminder is removed, so it stops.
- Ticking the reminder does not tick the task.

**Where to change it:** `SkeletonCard.tsx` and `TaskListsHome.tsx`, which builds task menus in several places (lists, global view, calendar). All of them need the same buttons. Other card types keep their current buttons.

**Check before merging**

- Undo works for a task in another workspace, not only the active one.
- Undo covers reminders, which are shared across workspaces.

## Limit of the bell

Reminders alert only while Panga is open, because there is no server sending notifications. A bell set for 09:00 will not ring on a closed phone app. The sheet should say so in one line. Alerts while closed would be a separate decision, since you earlier ruled out a server.

## Stage 4: media preview and Drive folders

**Today:** images, audio and text files, including CSV, already have **Preview** in the card menu, though CSV shows as raw text. Excel files and PDFs cannot be added at all. Every upload goes into one folder, `panga/media`, with all workspaces mixed together.

1. **Open in Drive.** Add a visible button on each media card and in the preview window. It opens the file in Google Drive, which shows a CSV or spreadsheet as a table. The link is already saved as `driveUrl`. Files still waiting to upload show “Waiting to upload”.
2. **Spreadsheets and PDFs.** Accept `.xlsx`, `.xls`, `.ods` and `.pdf` as a new “document” type with its own filter. They preview through Drive. Files: `src/data/media.ts`, `HomeMediaTab.tsx`.
3. **One folder per workspace.** New uploads go to `panga/media/<workspace name>`. Tag each folder with the workspace id, so a second device reuses it. Renaming a workspace renames its folder, and moving a file moves it in Drive.
4. **Folder link.** Add **Open Drive folder** at the top of the Media tab. In a workspace it opens that folder. In Global it opens `panga/media`, which holds them all.
5. **Existing files.** Move them once into their workspace folders. Nothing is deleted, including when a workspace is deleted.

Drive links need internet and the same Google account you connected to Panga. They are for you only: this stage does not share any file.

**Check:** add a CSV and an Excel file in two workspaces. Each opens in Drive, and each folder link shows only that workspace’s files.

## Done when

- At 360px, 681px and full desktop width, no counter leaves its card and no page scrolls sideways.
- On PC the logo is at the far left and the three icons at the far right.
- The plus is visible without scrolling, however many workspaces there are.
- A new user can read which row is Spaces and which is Tabs.
- Trash followed by Undo brings back the task, its subtasks and its reminder.
- `npm test`, `npm run build` and `npm run check:stack` pass.

## Questions for you

The plan uses the default shown if you do not answer.

1. Should the active space look different from the active tab (filled pill against underline)? Default: keep both as they are and rely on the labels.
2. Should screens without a workspace keep a greyed Spaces row, so Tabs do not move up? Default: no.

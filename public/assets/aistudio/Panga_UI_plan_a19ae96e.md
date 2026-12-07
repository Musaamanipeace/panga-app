# Panga UI plan

Based on your zip, your screenshot and the phone mockup, 7 December 2026

## The idea

Keep Panga’s colours and borders. Change where things sit. Every screen gets the same skeleton, and item actions stay hidden until you tap the item.

Today a task list shows the header, Quick links, nine section chips and a toolbar around your tasks, and each task carries five buttons. On a phone your own words get the least room. The new layout gives them the most.

## One skeleton for every screen

```
┌──────────────────────────────┐
│ TaskFlow      📋 💭 Tabs Menu│  static header
├──────────────────────────────┤
│ Lists & Tasks   Main ▾    🔍 │  section row, also static
├──────────────────────────────┤
│ Implementation Plans       ✎ │  page title
│ ┌──────────────────────────┐ │
│ │ ☐ AI must interact with  │ │
│ │   everything in the app  │ │
│ │   Due 12 Dec   High      │ │
│ └──────────────────────────┘ │
│ ┌──────────────────────────┐ │
│ │ ☐ Add text messaging     │ │
│ └──────────────────────────┘ │
│             (＋)             │  add button
├──────────────────────────────┤
│ Tasks Calendar Priority Setn │  bottom bar
└──────────────────────────────┘
```

| Part | Rule |
| --- | --- |
| Header, 56 px | Section name on the left (tap to go Home). Paste, Thoughts, Tabs and Menu on the right, as icons with accessible labels on phones. |
| Section row, 48 px | Section name with underline, workspace switcher, search icon. Nothing else. |
| Page title | One title and one pencil. The pencil holds every action on the whole page. A back arrow appears on the left when you are inside something. |
| Cards | Full width, 14 px padding, 10 px apart, your current border and radius. Text wraps in full. Details sit on a small second line only when they exist. |
| Add button | 56 px circle, centred above the bottom bar. One per screen, always means “new thing here”. |
| Bottom bar, 64 px | Switches views within the current section. Respects the phone’s safe area. |
| Spacing at the end | The list scrolls far enough that the add button never covers the last card. |

On desktop, use the same skeleton in a centred column about 720 px wide. One layout to build and test.

### Search

The wide search box leaves the header. Tapping 🔍 turns the section row into a text field with a close button and opens the keyboard. It filters the current section as you type. A last row, “Search everywhere”, opens your existing global search with the same words. Escape or close restores the row. Ctrl/Cmd+K still opens global search.

## Tasks section (shows as TaskFlow)

### Tasks view

The first screen shows cards for **All tasks** (in Main), **Reminders** (with today and overdue counts), then your task lists with their open counts. Opening a list shows its tasks as in the wireframe. The list’s pencil holds Rename, Copy, Move, Archive and Delete, replacing the four buttons you have now.

### Tapping a task

The checkbox ticks the task. Tapping anywhere else on the card opens a small menu beside it, as in the mockup:

1. Copy
2. Edit
3. Due date
4. Priority
5. Add subtask
6. Move (top-level tasks only, as now)
7. Archive
8. Delete (red, still asks to confirm)
9. Cancel

The menu flips upward near the bottom of the screen. Tapping outside or pressing Escape closes it. On desktop, right-click and the keyboard’s Enter open it too. Subtasks show as an indented group behind a “2 of 5” toggle on the parent card.

### Add button

It opens a bottom panel with the text field focused, plus optional Due date, Priority and “Remind me” (time, repeat, tone). With “Remind me” on, it saves a reminder. Otherwise it saves a task. The panel stays open after Add so you can enter several in a row. From the first screen it also offers “New list”.

### Calendar view

A week strip that expands to a month, with the chosen day’s items below. It shows tasks with due dates and your reminders together, with a bell icon on reminders. Overdue items are pinned on top of today. Imported .ics events appear here.

One gap to close first: tasks already store a due date, but I found no control on screen for setting it. Only the AI assistant can. The Due date action above is what makes this view useful.

### Priority view

This answers “what should I do first?”. It lists open tasks from all your lists in groups: **Overdue**, **High**, **Medium**, **Low**, then **No priority** (collapsed). Within a group, the nearest due date comes first. You set priority from the task menu. No automatic scoring in the first version, so you always know why something is on top.

### Settings slot

Opens your existing Settings screen.

## Reminders inside Tasks

Show them together, but keep them stored separately. Your reminders are shared across all workspaces and have repeats, alert tones and calendar import. Tasks belong to one workspace. Converting one into the other risks losing data.

- Ticking a one-off reminder still deletes it, and ticking a repeating one still moves it to the next date, with Undo.
- The Reminders card keeps Today, Overdue, Upcoming, All and folders.
- Alt+R and existing reminder links open that card directly.
- A reminder’s card menu has Copy, Edit, Move, Delete and Cancel. It has no Archive, since ticking already clears it.

## Archive

Archive hides a task or list without deleting it. Archiving a parent takes its subtasks along. Show an Undo message, and put **Archived** in the Tasks pencil menu, where each item can be restored or deleted.

Archived items must also drop out of open counts, Priority, Calendar, Daily insights and the AI’s context. Search shows them with an “Archived” label. Completed work that you archive still counts in Track record.

## The same skeleton everywhere

| Section | Bottom bar | Add button | Card tap opens |
| --- | --- | --- | --- |
| Tasks | Tasks, Calendar, Priority, Settings | Task or reminder | Task menu |
| Lists | None | List or item | Copy, Edit, Move, Delete |
| Links | Folders, All links | Link or folder | Open, Copy, Edit, Move, Delete |
| Notes | Notes, Folders | Note, opens full-screen editor | The note. A ⋯ on the card holds Copy, Export, Move, Delete |
| Clipboard | None | Paste | Copy, Save as note, Save as task, Move, Delete |
| Media | All, Images, Audio, Text | Upload | Preview. A ⋯ holds the rest |
| Daily insights | None | None (Refresh sits in the pencil spot) | The item it mentions |
| Track record | Overview, Completed | None | Open, Reopen |
| Panga apps | Greengo, Sus-app, Vocabulary, Offended | New entry in the current app | The entry. A ⋯ holds the rest |
| Settings | None | None | Grouped cards that open one at a time |

Menu actions not listed here but present today (such as Proofread or Read aloud) stay in the item’s menu or editor. Nothing is removed.

Notes currently opens straight into the editor, as you asked earlier. Keep that if a draft exists, and show the card list otherwise.

### Home

Tapping the section name goes to a Home screen holding Quick links, the sync status and a card for each section and Panga apps. Quick links stop taking space on every section. Sync conflicts and other alerts still appear at the top of whatever screen you are on.

## Build order

Each step should work on its own and be released separately.

1. **Shared parts.** Header, section row, page title, card, card menu, add button, bottom bar, bottom panel. Done when they work in light, dark and your custom colours at 360 px wide.
2. **Tasks list and card menu.** Done when every current task action is reachable from a card or pencil.
3. **Search and Home.** Move Quick links and remove the section chips.
4. **Due date, Priority and Archive.** Add optional priority and archived-date fields to tasks (archived date to lists too). Test that they survive JSON export, import and Drive merge.
5. **Calendar, Priority view and Reminders card.**
6. **Other sections**, one at a time: Lists, Links, Clipboard, Notes, Media, Insights, Track record.
7. **Panga apps and Settings.**

## Things to protect while building

- Your tests and the AI and context actions find controls by their labels, such as “Add a task”. Keep the labels or update both together.
- Let the AI assistant set due date and priority and archive items, with Undo, since you want it to reach everything.
- Touch targets of at least 48 px, visible keyboard focus, and no motion for people who turn it off.
- Keyboard opens only when you tap a text field, search or add.
- I have left the orb alone. When you share the updates, check that it does not sit over the add button or bottom bar.

## Your calls

These are my assumptions. Change any before building starts.

| Question | Assumed |
| --- | --- |
| Does the header read “TaskFlow” in Tasks? | Yes, and each other section shows its own name. The app stays Panga. |
| Remove the section chips? You asked to keep them on 30 November. | Remove them, since Tabs and Home do the same job. |
| Move Quick links to Home only? You earlier wanted them static on top. | Yes. |
| Should the bottom bar change by section? | Yes. Same place and style, with views that belong to that section. |

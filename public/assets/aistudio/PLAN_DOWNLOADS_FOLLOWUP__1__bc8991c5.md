# PLAN_DOWNLOADS_FOLLOWUP: uninterrupted downloads and plain wording

Start only after every step of `PLAN_OFFLINE_PRODUCTION.md` that you are building is finished and recorded. Section 0 of that plan still applies. Where the two differ, this plan wins.

## F1. When downloads run and pause

| What happens | Required behaviour |
|---|---|
| User changes tab, screen or workspace, or opens Settings | Keeps downloading |
| User switches to another app or locks the phone | Panga does not pause it. If the phone stops it, resume automatically on return |
| Internet drops | Show "Waiting for internet". Resume automatically |
| Panga is closed and reopened | Resume automatically |
| User taps Pause | Stays paused until the user taps Resume |
| Failure that is not the internet | Show the reason and "Try again" |

1. The download engine lives outside React. No component unmount or route change may abort it.
2. Save "paused by user" on the device, separately from other stops.
3. On mobile data or Data Saver, do not resume automatically. Show "Paused to save mobile data" and "Resume".
4. Apply the same rules to dictionary downloads.
5. "Update now" must not reload during a download unless the user confirms.

Tests: a download continues across route changes; it resumes after going offline and online, and after a reload; a user pause survives a reload.

## F2. One place to see downloads

The Downloads screen has two tabs: **Files** and **Backups** (the existing workspace exports, unchanged).

Files has three sections, hidden when empty:

1. **Downloading**: active, waiting and paused items.
2. **Downloaded**: finished items, with size and Delete.
3. **Available**: items not yet downloaded, with Download. Group them as Assistant, Voice typing, Read aloud (only if built) and Dictionaries. Show the recommended one first and the rest under "More choices".

An item appears in one section only. Banner links such as `focus=voice` scroll to that item.

Remove `OfflineDownloadsBar` from every screen, and show no download pop-ups on other tabs. The Home banner stays, but never asks for something already downloading.

## F3. Exact wording

Each row shows its name, one status line and its buttons. Use only these:

| State | Status line | Buttons |
|---|---|---|
| Not downloaded | `43 MB` | Download |
| Queued | `Waiting` | Cancel |
| Downloading | `41% · 18 of 43 MB` | Pause, Cancel |
| Saving | `Finishing` | none |
| Paused by user | `Paused · 41%` | Resume, Cancel |
| Offline | `Waiting for internet · 41%` | Cancel |
| Mobile data | `Paused to save mobile data` | Resume, Cancel |
| Failed | `Download failed` | Try again, Cancel |
| Not enough space | `Needs 90 MB free` | Try again, Cancel |
| Ready | `43 MB` | Delete |

Names: "Assistant", "Voice typing · English", "Voice typing · English and Kiswahili", "Read aloud · English", and each dictionary's title. Where two items would share a name, add "small", "medium" or "large".

1. Never show file names, file counts, addresses, error codes, or text such as "open Panga to continue".
2. Remove the "Keep Panga open" message and every other download explanation not in this table.
3. Put all these strings in `src/offline/strings.ts`. Search `src/` for other download wording and replace or remove it.

## F4. Owner test on the phone

| Test | Pass when |
|---|---|
| Start a download, open Tasks, Notes and Settings, return | Progress has moved on |
| Switch to another app for a minute, return | Still running, or resumes by itself |
| Turn airplane mode on, then off | Waits, then resumes |
| Close Panga, reopen | Resumes from about the same percentage |
| Pause, close, reopen | Still paused |
| Look at every other tab while downloading | No download bar or pop-up |

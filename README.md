# Panga - catch your train of thought, tick off tasks!

Offline-first PWA for computers and phones. Capture thoughts in one click, organize nested workspaces, turn thoughts into nested tasks in task lists, keep link folders, categorised notes (with voice typing, pause/resume read-aloud, and inline Grammar & Spelling proofreading), media files, account-wide reminders with repeating checklists and selectable tones, 10:00 AM AI Daily insights, and a cross-workspace Track record. Local-first with IndexedDB, unencrypted JSON snapshot export/import, and optional client-side Google Drive backup.

## Architecture

- **Frontend**: React 19 SPA with Vite, TypeScript, and offline-first IndexedDB (Dexie)
- **Backend**: Express 5 on Node.js 22 serving static assets in production, `/health`, optional Whisper transcription (`/api/voice/config`, `/api/transcribe`), and multi-provider AI / insights proxy routes (`/api/ai/models`, `/api/ai/chat`, `/api/assistant/chat`, `/api/insights/daily`, `/api/insights/track-record`)
- **Storage**: Per-workspace IndexedDB (`PangaDB` v17) and account-level IndexedDB (`AccountDB` v3) as the local source of truth, paired with unencrypted JSON backup snapshots, sanitized workspace share bundles (`.panga-workspace.json`), and optional client-side Google Drive storage (`panga/panga-backup.json`, `panga/media/`, and `panga/exports/`)

---

## Features

### Local-First Core & Workspaces
- **Four landing choices**: **Continue local** (keep existing IndexedDB data), **Google Drive** (sign in with Google to check, merge, or restore your remote JSON backup), **Start afresh** (confirm, then wipe local data and start clean), or **Upload JSON** (restore a previously exported snapshot).
- **Workspaces & Quick links**: Organize items across `Main (Global)` (which aggregates Task lists, Notes, Links, Clipboard, and Media from all active workspaces categorized by workspace) and nested custom workspaces (`+ Add workspace` including **Import shared workspace**, `Manage workspaces` with rename, reparent, **Share** sanitized `.panga-workspace.json` bundles, single/multiselect archive or unarchive, and single/multiselect delete) plus an archive toggle icon right above **Filter workspaces…** to browse or restore archived workspaces without deleting their data, alongside restorable starter templates (`Developer`, `Daily routine`, `Social events`). A pinned **Quick links** bar sits statically atop Home for one-click shortcuts to lists, folders, notes, reminders, links, URLs, or tabs.
- **Full Offline Support**: Tasks, links, notes, reminders, clipboard history, thoughts, media metadata/cached previews, daily insights, and settings live on your device in IndexedDB.
- **JSON Account & Backup / Google Drive sync**: Set a local username in Settings, download or upload unencrypted JSON snapshots, or sign in with Google (`drive.file` scope, in-memory token) with quiet auto-sync, page-hide/visibility sync flushing, next-open quiet recovery (`Finishing your last backup...` / persistent `Sync needs review` card on conflict), an actionable sync status button on Home and in Menu (plus pending count on Menu `Exit`), and a conflict-review modal (`Merge both & sync`, `Overwrite Drive with local`, `Restore Drive to device`). **Exit** and **Sign out** automatically sync pending changes first (with a 10s timeout) or offer **Download JSON backup** / **Leave anyway** / **Stay** if offline, in conflict, or timed out (Sign out clears the Google token only after sync finishes or is bypassed), and **Start afresh** / **Upload JSON** warn before wiping or replacing unsynced local changes.
- **Thought train & Thought editor**: Open from the header **💭 Thoughts** button, the Orb remote (**Thought**), or `?capture=1`. Tap any word in a saved thought's Reading View to open the full-height `visualViewport`-aware **Thought editor** with the caret placed right after that word and a keyboard-docked Caret toolbar (`Word back`/`forward`, `Char back`/`forward`, `Start`/`End`, `Select word`, `Undo`/`Redo`, `Dictate`, `A-`/`A+`), Enter for newlines, Ctrl/Cmd+Enter to save, unsaved draft recovery, and a plain-textarea fallback above 5,000 words. Copy items, file them from `Main` into any workspace, move saved thoughts between any workspaces (including `Main (Global)`, with Undo and linked-thought confirmation), or promote a thought to a task or note.
- **Clipboard**: Paste history (`Alt+C` or header **📋 Paste**) with `Copy`, `Save as note`, and `Save as task` affordances.
- **Floating Orb & Remote**: Draggable edge-snapping circle (sizes `M` / `L` / `XL`, left-hand mode, `Reset position`, stored per device and orientation outside JSON snapshots) with 3s idle tuck, keyboard-aware docking, status badges/dots (listening, thinking, pending approvals badge, reminder alert pulse, tap-to-retry error dot, sync pending/conflict dot), long-press push-to-talk, selection **Copy** pill, and a docked **Mic** + **Type** compose bar whenever editing or drafting so voice dictation and synchronous mobile keyboard opening work reliably from the remote. Tap the Orb to open the 2-page **Remote** arc (`Chat`, `Search`, `Quick links`, `Thought`, `Go to`, `This screen`—overlay-prioritized across **Thought editor**, **Thought train**, **Assistant chat**, **Search**, all 9 **Home** tabs, and **Settings**—plus swipe/pager to `Dictate`, `Paste`, `Settings`), customizable in **Menu → Settings → Orb**. Settings also offers **Large controls** (`52–64px` touch targets), **Remote-only mode** (hides the bottom tab bar), **Appearance & Color Schemes** (customize any of 17 Light/Dark color tokens with live preview, WCAG contrast readouts, and per-theme reset for free), and **Writing & Input** (app-wide **Spellcheck** toggle).
- **AI Assistant sheet**: Opens as an `85dvh` swipe-down bottom sheet from the Orb remote (`Chat`) with a workspace chip, History & 24h **Activity** undo log, bottom keyboard-aware composer (`mic`, `Stop`), inline `Failed · Retry · Edit`, reply actions (`Copy`, `Regenerate`, `Read aloud`, `Save as note`, `Save as task`), grouped **PlanCard** with per-item Review & explicit deletion confirmation, configurable approval autonomy in Settings, clickable item/tab mentions inside assistant replies, and approval-gated app-control actions (theme, Orb size, notification tone, switch workspace, export JSON backup, open note/task list/task/reminder/link/media, and move thoughts/notes/links/lists between workspaces).

### Task lists (nested checklists)
- **Task lists**: Flat named containers (`Alt+T`). Create, rename, delete lists, and copy a whole list as markdown (`# Title` and nested `- [ ]` / `- [x]` items).
- **Nested tasks**: Checkable items belonging to a list or parent task (subtasks). Toggle complete/incomplete, park/activate, optional due date, notes, tags, Grammar & Spelling modal, and per-item **Copy** button.

### Lists (reusable non-task lists)
- **Lists (`Alt+U`)**: Non-task collections where each item can include an optional title, body text, and a one-tap **Copy** button.

### Link folders
- **Link folders**: Named folders containing links (`Alt+L`) with URL, title, notes, and tags. Open, copy, edit, move between folders, and search.

### Notes, Export & Proofreading
- **Notes editor**: Dedicated notes (`Alt+N`) defaulting to an open composer with draft persistence across reloads, plain-text markdown formatting toolbar, an inline **Spellcheck: Off / On** toggle (synced across all text fields and defaulting to Off with no forced language lock for multilingual typing), nested folders, tags, voice typing, pause/resume read-aloud, and inline `Grammar & Spelling` trigger.
- **Note Export**: Free export of any note via the **Export** button to device **Downloads** or directly to **Google Drive (`panga/exports`)** as Markdown (`.md`), Plain text (`.txt`), HTML (`.html`), Word (`.docx`), or PDF (`.pdf`).
- **Voice typing**: Offline local Whisper transcription or browser speech recognition across any text field (`Alt+Shift+M`).
- **Read aloud**: Sentence-level Pause/Resume, Stop, voice status detection (`Ready offline`, `Online voices only`, `No voices found`, `Not supported`), and a Settings **Read aloud** setup card with OS-specific voice installation instructions, **Test voice**, and **Recheck**.
- **Proofread (Grammar & Spelling)**: Reusable modal accessible from Notes, Tasks, Links, Clipboard, and Reminders. Two actions (`Proofread` for grammar/spelling only, `Formatting` for grammar, spelling, and formatting), clarification follow-ups when needed, locked post-edit output with `Copy`, `Edit`, and `Apply` back to the source field. Uses your configured AI key from Settings.

### Reminders
- **Account-wide checklist & repeats (`Alt+R`)**: Stored at account level across all workspaces with `Today`, `Overdue`, `Upcoming`, and `All` views plus folder filtering.
- **Plain, timed & imported reminders**: Create plain dated reminders or timed notifications with selectable tones (`default`/`chime`/`soft`/`urgent`), repeating schedules (daily, weekly, monthly, yearly, or custom intervals/weekdays/end rules), tick-to-complete/advance (with Undo), in-app alert banner (`Done`, `10m`, `1h`, `Tomorrow 9 AM`, `Open`, `Dismiss`), and `.ics` / `.zip` calendar import.

### Media
- **Media (`Alt+M`)**: Upload images, audio, and plain-text/code/config/HTML files (`.md`, `.sh`, `.txt`, `.html`, `.csv`, `.tsv`, `.json`, `.yaml`, `.toml`, `.ini`, `.conf`, `.env`, `.log`, `.sql`, `.xml`, code/diff files) to `panga/media` on Google Drive while storing lightweight route metadata in IndexedDB/JSON snapshots and caching recent previews locally (up to 40 items / 50 MB LRU; text files render safely as escaped `<pre>` text with `Copy text` and `Download`).

### Daily insights & Track record
- **Daily insights (`Alt+I`)**: Cross-workspace AI briefing scheduled for 10:00 AM local time (or manual Refresh) summarizing live metrics across all active workspaces (`Workspaces` switcher launcher plus `Open tasks`, `Notes`, `Links`, `Clipboard`, `Media`, `Reminders today`, and `Overdue reminders` cards that switch into `Main (Global)`'s categorized/filtered views), Today's focus, Key Takeaways, and What to Do Right Now with clickable item/workspace deep links (`?tab=...&list=...&task=...&note=...&link=...&reminder=...&media=...`), using your Settings AI key or `/api/insights/daily`.
- **Track record (`Alt+K`)**: Cross-workspace completion metrics (interactive section jump cards), daily streak, stalled-list and overdue checks, filterable completed task log with cross-workspace `Open`/`Reopen`/`Tick off`, Daily Insights follow-through verification, and optional AI audit (`/api/insights/track-record`) with clickable item mentions.

### Navigation & Shortcuts
- **Header & Sharing**: `Panga` home link, **Search**, **💭 Thoughts**, **📋 Paste**, **Tabs ▾** dropdown (all 9 section routes), and **Menu** (Settings, Shortcuts, Theme Light/Dark, **Share this app** via Web Share / clipboard copy — also on the Landing page, Upload JSON, Start afresh, Google Drive status/actions, Privacy Policy, actionable `Sync:` button, Install app, Exit).
- **Keyboard shortcuts**:
  - `Alt+T` — Task lists tab
  - `Alt+U` — Lists tab
  - `Alt+L` — Links tab
  - `Alt+N` — Notes tab
  - `Alt+R` — Reminders tab
  - `Alt+C` — Clipboard tab
  - `Alt+M` — Media tab
  - `Alt+I` — Daily insights tab
  - `Alt+K` — Track record tab
  - `Ctrl/Cmd+K` or `Alt+S` — Search
  - `Alt+Shift+M` — Voice dictation
  - `?` — Show shortcuts popover

### AI Integration
- **AI Assistant, Proofread, Daily Insights & Track Record**: Bring your own API key in **Menu → Settings → AI assistant** (OpenRouter, Google Gemini, OpenAI, Anthropic Claude, xAI Grok, Groq). Requests proxy through `/api/ai/chat`, while `/api/insights/daily` and `/api/insights/track-record` can also fall back to a server-configured `GEMINI_API_KEY` when no BYOK key is saved.

---

## Quick Start

### Local Development

No `.env` file is required for local use; everything runs out of the box. Optional `.env` variables (see `.env.example`):

- `PORT` — Express server port (default `3000`)
- `GEMINI_API_KEY` — Optional server-side Gemini fallback for `/api/assistant/chat`, `/api/insights/daily`, `/api/insights/track-record`, and Gemini requests
- `WHISPER_SERVER_URL`, `WHISPER_SERVER_MODEL` — Optional OpenAI-compatible Whisper transcription endpoint (`whisper-1`)
- `VITE_MODEL_HOST`, `VITE_PWA_DEV` — Optional local Whisper Hugging Face host override and dev service worker toggle
- `VITE_GOOGLE_CLIENT_ID` — Optional OAuth 2.0 Web Client ID for Google sign-in and Google Drive backup sync

```bash
# Install dependencies
npm install

# Start development server on port 3000
npm run dev

# Build for production
npm run build

# Start production server locally
npm start
```

### Client-Side Keys

AI provider keys are stored per account on this device, exported inside your JSON backups, and configured directly in **Menu → Settings → AI assistant**. Keys are never included in external telemetry.

---

## Data Model

Data is split across per-workspace IndexedDB (`PangaDB` v17) and account-level IndexedDB (`AccountDB` v3):

| Store | Table | Description |
|-------|-------|-------------|
| Workspace | `taskLists` | Flat task list containers |
| Workspace | `tasks` | Hierarchical checkable tasks (`listId`, `parentId`, `completed`, `completedAt`) |
| Workspace | `lists`, `listItems` | Plain reusable lists with optional item titles and copyable text entries |
| Workspace | `linkFolders` | Named link folders |
| Workspace | `links` | Bookmarks (`url`, `title`, `notes`, `tags`, `folderId`) |
| Workspace | `noteFolders` | Named note folders |
| Workspace | `notes` | Dedicated notes (`title`, `body`, `tags`, `folderId`) |
| Workspace | `trainOfThought` | Workspace-scoped quick-capture thought stream |
| Workspace | `resources` | Clipboard clips (`category: "clipboard"`) and legacy resources |
| Workspace | `mediaItems`, `mediaBlobs` | Synced Drive media routes/metadata (`image`, `audio`, `text`) and device-only LRU preview cache |
| Workspace | `drafts`, `settings` | Persisted note drafts and workspace/account settings (`spellCheckEnabled`, `customThemes`) |
| Account | `reminderFolders` | Cross-workspace reminder folders |
| Account | `reminders` | Account-wide plain/timed/repeating reminders and imported `.ics` events |
| Account | `dailyInsights` | Cached 10:00 AM Daily Insights reports |

---

## Snapshot Format

Exported snapshots are plain, unencrypted JSON carrying workspace identity, account-level reminders/insights, active workspace tables, and all workspaces when multiple workspaces exist:

```json
{
  "metadata": {
    "version": "1.0",
    "exportedAt": "2026-11-30T12:00:00.000Z",
    "appName": "Panga",
    "dbVersion": 16
  },
  "identity": {
    "userId": "guest_...",
    "username": "your-username",
    "email": "guest@local",
    "loggedIn": false
  },
  "accountData": {
    "reminders": [],
    "reminderFolders": [],
    "dailyInsights": []
  },
  "data": {
    "taskLists": [],
    "tasks": [],
    "notes": [],
    "links": [],
    "mediaItems": [],
    "settings": []
  },
  "workspaces": {
    "activeId": "default",
    "items": []
  }
}
```

Save your JSON snapshot regularly from **Menu → Settings → JSON account & backup** (or connect Google Drive sync) — browser storage can be cleared at any time.

---

## Development

### Project Structure

```
src/
├── auth/                # Local session ID, guest/landing transition
├── components/          # UI shell, search, proofread, assistant, tabs, workspace switcher
├── data/                # Dexie workspace & account stores, entity modules, recurrence, .ics import, insights
├── pages/               # Landing, PangaHome, Settings
├── proofread/           # System prompt rules & clarification parser
├── pwa/                 # Service worker auto-update reload handler
├── search/              # FlexSearch index over workspaces, folders, items, media, and reminders
├── speech/              # Sentence-level Pause/Resume TTS & voice setup UI
├── styles/              # Design tokens and component CSS
├── sync/                # Unencrypted JSON snapshot export/import & Google Drive sync/exports
├── theme/               # Light/Dark themes and free per-slot custom color palettes
├── utils/               # App share link & clipboard helpers
├── voice/               # Offline Whisper / browser / server dictation engine
├── shortcuts.ts         # Centralized tab & global keyboard shortcuts
└── App.tsx              # Root router & auth guard
```

### Verification Commands

```bash
npx tsc -b      # TypeScript check
npm test        # Vitest suite
npm run lint    # Oxlint check
npm run build   # Production build
```

---

## Voice Input

Click into any text field and a small mic appears beside it (or press `Alt+Shift+M`).

Choose how speech is recognised in **Menu → Settings → Voice Input**:

| Engine | Works offline | Private | Notes |
| --- | --- | --- | --- |
| **On this device** (default) | Yes, after a one-time model download | Audio never leaves the device | Whisper runs in the browser. Models: Tiny (~40 MB), Base (~80 MB), Small (~260 MB). |
| **Browser speech recognition** | No | No | Live words as you speak (Chrome/Edge/Safari). |
| **Panga server** | No | Audio goes to your server | Appears only when `WHISPER_SERVER_URL` is set. |

---

## Installing Panga as an app (PWA)

Panga is an installable, offline-capable web app. An **Install app** button appears on the landing page, inside **Menu**, and in **Menu → Settings → Install & Offline**.

- Production must be served over **HTTPS** (`http://localhost` also counts as secure).
- `npm run dev` disables the service worker; use `npm run dev:pwa` or `npm run build && npm start` to test installation locally.

---

## Troubleshooting

### "Invalid snapshot file"
- Ensure the uploaded `.json` file was exported from Panga with valid `metadata.version`, `metadata.exportedAt`, and `data` fields.

### Port 3000 already in use
```bash
lsof -ti:3000 | xargs kill -9
```

### Notifications not firing
- Grant notification permission when prompted on the Reminders tab.
- Notifications fire while the app is open; OS power management may throttle closed browser tabs.

---

## License

MIT License.

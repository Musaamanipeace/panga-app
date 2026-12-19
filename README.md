# Panga - catch your train of thought, tick off tasks!

Offline-first PWA for computers and phones. Capture thoughts in one click, organize nested workspaces, turn thoughts into nested tasks in task lists, keep link folders, categorised notes (with voice typing, pause/resume read-aloud, and inline Grammar & Spelling proofreading), media files, account-wide reminders with repeating checklists and selectable tones, 10:00 AM AI Daily insights, and a cross-workspace Track record. Local-first with IndexedDB, unencrypted JSON snapshot export/import, and optional client-side Google Drive backup.

## Architecture

- **Frontend**: React 19 SPA with Vite, TypeScript, and offline-first IndexedDB (Dexie)
- **Backend**: Express 5 on Node.js 22 serving static assets in production, `/health`, optional Whisper transcription (`/api/voice/config`, `/api/transcribe`), and multi-provider AI / insights proxy routes (`/api/ai/models`, `/api/ai/chat`, `/api/assistant/chat`, `/api/insights/daily`, `/api/insights/track-record`)
- **Storage**: Per-workspace IndexedDB (`PangaDB` v19), account-level IndexedDB (`AccountDB` v5), and device-only offline dictionary packs IndexedDB (`PangaDictDB` v1, excluded from snapshots/sync) as the local source of truth, paired with unencrypted JSON backup snapshots, sanitized workspace share bundles (`.panga-workspace.json`), sanitized shareable templates (`.panga-template.zip`), and optional client-side Google Drive storage (`panga/panga-backup.json`, `panga/media/`, and `panga/exports/`)

---

## Features

### Local-First Core & Workspaces
- **Four landing choices**: **Continue Local** (keep existing IndexedDB data), **Google Drive** (sign in with Google to check, merge, or restore your remote JSON backup), **Start afresh** (confirm, then wipe local data and start clean), or **Upload JSON** (restore a previously exported snapshot).
- **Workspaces & Quick links**: Organize items across `Main (Global)` (the God workspace that aggregates **Task lists**, **Lists**, **Notes**, **Links**, **Clipboard**, **Media**, **Thought train** history, and **Track record** from all active workspaces with chronological feeds, workspace badges/filters, and universal **Move** controls) and nested custom workspaces (**same-parent sibling uniqueness**, **collapsible parent subtrees** in the switcher, `+ Add workspace` including **Import shared workspace** for both `.panga-workspace.json` and `.panga-template.zip` with a reminder start-date picker, `Manage workspaces` with rename, reparent, **Share** `.panga-workspace.json` bundles, **Share as template** `.panga-template.zip` preview/export with section/media checkboxes, media size totals, and sanitized relative-date reminders, single/multiselect archive or unarchive, and single/multiselect delete) plus an archive toggle icon above **Filter workspaces…**. A pinned **Quick links** bar sits statically atop Home for one-click shortcuts to lists, folders, notes, reminders, links, URLs, or tabs.
- **Full Offline Support**: Tasks, links, notes, reminders, clipboard history, thoughts, media metadata/cached previews, daily insights, and settings live on your device in IndexedDB.
- **JSON Account & Backup / Google Drive sync & Selective sync**: Set a local username in Settings, download or upload unencrypted JSON snapshots, or sign in with Google (`drive.file` scope, in-memory token) with metadata-first quiet auto-sync (2.2s debounce, 18s max wait, checks for remote changes about every 25s while idle and visible (backing off to 2 min), applies them in place only when you are idle, never over newer local edits, compact JSON + Web Worker digest/serialization, mid-download local edit protection, and request timeouts), page-hide/visibility sync flushing, next-open quiet recovery (`Finishing your last backup...` / persistent `Sync needs review` card on conflict), an actionable sync status button beside **Panga** in the header and in Menu (plus pending count on Menu `Exit`), and a conflict-review modal (`Merge both & sync`, `Restore Drive to device`, `Choose what to sync…`, plus `Save backup to Drive` only when no Drive backup exists yet). Open **Choose what to sync…** (from the sync review dialog or **Settings → JSON account & backup**) to keep selected workspaces or media on Drive without keeping them on this device (read-modify-write selective push with `modifiedTime` conflict guard preserves unselected workspaces untouched on Drive), browse and download `panga/exports/`, and preview or restore earlier Google Drive backup revisions (**Versions Drive still has**, with per-workspace Merge/Replace restore, tombstone clearing, and revision pinning). **Exit** and **Sign out** automatically sync pending changes first (with a 10s timeout) or offer **Download JSON backup** / **Leave anyway** / **Stay** if offline, in conflict, or timed out (Sign out clears the Google token only after sync finishes or is bypassed), and **Start afresh** / **Upload JSON** warn before wiping or replacing unsynced local changes. Also includes panel-isolated error recovery (**Reload** / **Copy error details**) and a local 25-entry **Crash log** under **Menu → Settings → Crash log**.
- **Offline Dictionaries**: Downloadable, device-only dictionary packs stored in a separate IndexedDB (`PangaDictDB`) and managed from **Vocabulary → Get offline dictionaries** or **Menu → Settings → Offline dictionaries** (defaulting automatically to Panga's GitHub `dict-packs` branch built via `.github/workflows/build-dict-packs.yml` with zero API keys or env vars required, SHA-256 chunk verification, Web Worker background install, pause/cancel/resume, storage quota check, Wi-Fi-only toggle, domain filtering across English, Digital & Programming, Medicine & Biology, Mathematics, Kiswahili, and Literature, and full source attributions on `/dictionary-licences.html`). Installed packs power instant offline lookups in **Vocabulary** and the Assistant's `define <word>` shortcut without bloating JSON backups or Google Drive sync. Pack builders live under `tools/dict-build/`.
- **Thought train & Thought editor**: Open from the header **💭 Thoughts** button, the Orb remote (**Thought**), or `?capture=1`. Capture quick thoughts with inline **Add link** (hypertext resource/URL links) and an **Expand** button next to **Add** that opens the full-height `visualViewport`-aware **Thought editor** while composing. Tap any word in a saved thought's Reading View to edit right at that spot using the streamlined header (`A-`/`A+`, `Grammar & Spelling`, `Close`, `Save` / `Add thought`), Enter for newlines, Ctrl/Cmd+Enter to save, and unsaved draft recovery—with word/char stepping, Undo/Redo, Spellcheck, and Add link driven from the Orb's horizontal Typing Assistant bar. Move saved thoughts between any workspaces (including `Main (Global)`, with Undo and linked-thought confirmation), turn any thought into a task in one tap via **Quick task**, or save a thought to Notes.
- **Clipboard**: Header **📋 Paste** or Clipboard tab with optional custom titles on add/edit, title + body search, **Open link** for saved Panga references, `Copy`, `Save as note`, `Quick task`, **Move**, and **Select** mode for mass copy, conversion to notes/tasks, cross-workspace move, or deletion.
- **Floating Orb & Remote**: Free-floating draggable circle parked wherever released inside safe viewport bounds (`xFraction`/`yFraction` stored per orientation in `localStorage` outside JSON snapshots, with size `M` / `L` / `XL`, left-hand mode, `Large controls`, `Remote-only mode`, `Reset position`, and up to **3 configurable static bar tools**—defaulting to **Search** and **Tabs**—in **Menu → Settings → Orb**), stacked above pop-up edit panels (`BottomPanel` / Thought editor), dropdowns, and collapsible top layers without closing or collapsing them when using **This screen**, **Type Assist**, or **Add link**, 3s idle dim/edge tuck, keyboard-aware docking, status badges/dots, long-press push-to-talk, selection **Copy** pill, and a single docked **Mic** pill + compact keyboard-icon compose bar. Tap the Orb to open the **Remote** arc (displaying up to 6 actions at once from your active ring list: `Chat`, `Hide Orb`, `Quick links`, `Thought`, `Go to`, `This screen`, `Paste`, `Customize`, `Settings`, with `Search` kept on the unexpanded Orb bar and available in Customize Orb), use **Back (`‹`)** and **Forward (`›`)** beside the Orb (or swipe) to step smoothly through the green middle-most focus slot, and tap green **Execute (`✓`)** right beside the Orb to run the focused action. **This screen** shows a single sticky green highlight at a time across mapped dropdowns, menus, dialogs, alerts, and collapsible panels (with a blue layer-jump button when layers overlap and explicit `×` collapse buttons across top-layer panels/menus), snapping first to actionable buttons/toggles/inputs inside the currently scrolled viewport segment (excluding inline text links); **Quick links** supports **Paste link**, pinning URLs or searchable/category-filtered Panga tabs/shortcuts directly inside the sheet, and inline removal (`×`). While composing in any text field (including inside pop-up dialogs like Reminder or Clip editors), **Typing Assistant** renders a horizontal scrollable toolbar (`Save`, customizable cursor/undo/redo/spell/`Add link` tools, `Close`), collapsing cleanly to the compact keyboard icon when dismissed; **Insert link** and global **Search** cover workspaces, folders, items, Home tabs/views, **Settings** sections, **Customize Orb**, and **Clipboard** clips, with **To clip** / **Extract link to clipboard** saving titled link clips directly into Clipboard. **Go to** includes instant live search across Home, nested workspaces (with parent breadcrumbs), Tabs, Settings, and Customize Orb; **Go to** and **This screen** stay capped within the bottom `~45%` of the screen (scrollable internally so they never cross half-screen), sub-sheets anchor **← Back** at the bottom (tap the backdrop or press `Escape` to dismiss all), and the ring menu is arranged in **Menu → Settings → Orb** or on `/customize` (**Customize Orb**) with Up, Down, First, Last, Remove and drag handles; typing tools are arranged on `/customize`.
- **AI Assistant sheet**: Opens in front as an `85dvh` swipe-down bottom sheet from the Orb remote (`Chat`) backed by the unified AI gateway (`gateway.ts` with task-specific token/timeout profiles, serial user-before-background priority queue, in-flight deduplication, `429`/`413`/`5xx`/`404` rate-limit handling & countdowns, Groq `openai/gpt-oss-20b` / `gemini-3.1-flash-lite` / OpenRouter `:free` routing, and local `open <tab>` / offline `define <word>` shortcuts). Sends scoped tool groups (`toolRegistry.ts` + `load_tools`), reads and searches globally across **all active workspaces** and account reminders, defaults new creations to **Main (Global)** unless you name another workspace (everything remains movable), and includes History & 24h **Activity** undo log, clickable item mentions, and approval-gated app-control / cross-workspace actions.
- **Wheel Typer**: A Home tab (`/home?tab=Wheel%20Typer`), Orb Typing Assistant dock, and standalone desktop window (`/wheel`) for typing with a mouse wheel or tap scrollers, with English and Kiswahili word suggestions. Scroll or use the left/right scrollers to move through characters or suggestions, and use the left/right **Cursor** scrollers to shift the caret position; left or wheel click types; right click is a space; hold left and scroll deletes; hold right and scroll changes layer (abc, ABC, 123, symbols, emoji). The first click in the text area turns typing on; `Escape` or a click outside turns it off. **Copy** the text, or save it as a Thought, Note or Clip in `Main (Global)`. Touch-only devices can tap the on-screen buttons. Drafts and learned words stay in this browser and are not part of JSON snapshots or Drive sync. Word data licences are listed in `src/wheel/data/SOURCES.md`.

### Task lists (nested checklists) & Resource Quick task
- **Resource Quick task**: Turn any idea into a task directly from **Thoughts** (`Thought train` and Home capture), **Notes** (note cards and open note editor — pre-filling from highlighted text if selected and linking back to the note), as well as **Clipboard**, **Links**, **Lists**, **Media**, **Reminders**, and **Vocabulary**. Opens a compact picker for title, workspace, task list (including inline **+ New list…**), due date, priority, and notes with quiet save and single-step Undo.
- **Task lists**: Flat named containers in TaskFlow. Create, rename, delete, archive/restore, move across workspaces, copy a whole list as markdown (`# Title` and nested `- [ ]` / `- [x]` items), or enter **Select** mode from the page/card menu for mass archive/restore, cross-workspace move, and mass delete.
- **Nested tasks**: Checkable items belonging to a list or parent task (subtasks). Toggle complete/incomplete, park/activate, optional due date, notes, priority, tags, Grammar & Spelling modal, per-item **Copy**, and **Select** mode across lists, All tasks, Priority, and Calendar for bulk complete/reopen, priority, due date, list/workspace move, archive/restore, and subtask-deduplicated delete.

### Lists (reusable non-task lists)
- **Lists**: Non-task collections where each item can include an optional title, body text, one-tap **Copy**, and **Select** mode for moving items between saved lists/workspaces, copying, or mass deleting lists and entries.

### Link folders
- **Link folders**: Named folders containing links with URL, title, notes, and tags. Open, copy, edit, move links or folders (with instant **New folder** creation inside Move), search, and **Select** multiple folders/links for mass folder/workspace moves, copy, or delete.

### Notes, Export & Proofreading
- **Notes editor**: Dedicated notes tab defaulting to an open composer with draft persistence across reloads, plain-text markdown formatting toolbar, **Edit / Preview** mode switcher + **Add link** modal (`[[ref:...]]` cross-workspace Panga resource links & URLs that open directly in **Preview** mode), inline **Spellcheck: Off / On** toggle, nested folders, tags, voice typing, pause/resume read-aloud, **Move** notes or folders between folders/workspaces (single or multi-select batch **Select** mode, with instant **New folder** creation inside Move), and inline `Grammar & Spelling` trigger.
- **Note Export**: Free export of any note via the **Export** button to device **Downloads** or directly to **Google Drive (`panga/exports`)** as Markdown (`.md`), Plain text (`.txt`), HTML (`.html`), Word (`.docx`), or PDF (`.pdf`).
- **Voice typing**: Offline local Whisper transcription or browser speech recognition across any text field via the floating Orb **Mic** pill or Chat composer mic.
- **Read aloud**: Sentence-level Pause/Resume, Stop, voice status detection (`Ready offline`, `Online voices only`, `No voices found`, `Not supported`), and a Settings **Read aloud** setup card with OS-specific voice installation instructions, **Test voice**, and **Recheck**.
- **Proofread (Grammar & Spelling)**: Reusable modal accessible from Notes, Tasks, Links, Clipboard, and Reminders. Two actions (`Proofread` for grammar/spelling only, `Formatting` for grammar, spelling, and formatting), clarification follow-ups when needed, locked post-edit output with `Copy`, `Edit`, and `Apply` back to the source field. Uses your configured AI key from Settings.

### Reminders
- **Account-wide checklist & repeats**: Stored at account level across all workspaces with `Today`, `Overdue`, `Upcoming`, and `All` views plus folder filtering.
- **Plain, timed & imported reminders**: Create plain dated reminders or timed notifications with selectable tones (`default`/`chime`/`soft`/`urgent`), repeating schedules (daily, weekly, monthly, yearly, or custom intervals/weekdays/end rules), tick-to-complete/advance (with Undo), **Move** reminders or folders between folders/workspaces (with instant **New folder** creation inside Move), **Select** mode for batch completion with combined Undo, move, archive/restore, or mass delete, in-app alert banner (`Done`, `10m`, `1h`, `Tomorrow 9 AM`, `Open`, `Dismiss`), and `.ics` / `.zip` calendar import.

### Media
- **Media**: Upload images (including mobile `.heic`/`.heif`), audio (including mobile `.m4a`/`.3gp`), and plain-text/code/config/HTML files (`.md`, `.sh`, `.txt`, `.html`, `.csv`, `.tsv`, `.json`, `.yaml`, `.toml`, `.ini`, `.conf`, `.env`, `.log`, `.sql`, `.xml`, code/diff files) synchronously from phone or desktop pickers with `DataCloneError` IndexedDB `Uint8Array` fallback to `panga/media` on Google Drive while storing lightweight route metadata in IndexedDB/JSON snapshots and caching recent previews locally (up to 40 items / 50 MB LRU, never evicting local items whose upload status is `pending` or `error`; text files render safely as escaped `<pre>` text with `Copy text` and `Download`), plus **Select** mode for batch Drive upload, cross-workspace move, and mass delete.

### Daily insights & Track record
- **Daily insights**: Cross-workspace AI briefing scheduled for 10:00 AM local time (or manual Refresh) summarizing live metrics across all active workspaces (`Workspaces` switcher launcher plus `Open tasks`, `Notes`, `Links`, `Clipboard`, `Media`, `Reminders today`, and `Overdue reminders` cards that switch into `Main (Global)`'s categorized/filtered views), Today's focus, Key Takeaways, and What to Do Right Now with clickable item/workspace deep links (`?tab=...&list=...&task=...&note=...&link=...&reminder=...&media=...`), using your Settings AI key or `/api/insights/daily`.
- **Track record**: Cross-workspace completion metrics (interactive section jump cards), daily streak, stalled-list and overdue checks, filterable completed task log with cross-workspace `Open`/`Reopen`/`Tick off` and **Select** mode (`Done`, `Reopen`, `Copy`, `Move`, mass delete), Daily Insights follow-through verification, and optional AI audit (`/api/insights/track-record`) with clickable item mentions.

### Navigation
- **Opens on Home**: Launching Panga or picking a workspace lands on the Home overview (`/home?tab=Home`), displaying live saved-item counts across saved-items tab cards (`TaskFlow`, `Notes`, `Lists`, `Links`, `Clipboard`, `Media`, `Vocabulary`, `Daily insights`, `Track record`). Links to a specific item still open that item.
- **Header & Sharing**: **Back** button left of the `Panga` home link returning to your previous tab/page with saved sub-route parameters (`placeHistory.ts`), beside the actionable **Sync** status button, **📋 Paste**, **💭 Thoughts**, top-left **Tabs** selector (`TabSelector`, switching across Home tabs on `/home`) and **Workspaces** dropdown (with the active workspace name centered in the section title row between the tab label and page action menu), and **Menu** (Profile header link, Settings, one consolidated `Sync`/`Synced` button showing relative backup age, `Sign in with Google` / `Sign out of Google`, `Upload JSON`, `Start afresh`, Orb Shown/Hidden toggle, Theme Light/Dark, Quick actions, Install app, **Share this app** via Web Share / clipboard copy — also on the Landing page, Privacy Policy, and Exit).

### AI Integration
- **AI Assistant, Proofread, Vocabulary & Insights**: Bring your own API key in **Menu → Settings → AI assistant** (OpenRouter, Google Gemini, OpenAI, Anthropic Claude, xAI Grok, Groq), pick **Auto (recommended)** or fetch live models per configured provider, control `"Use my other keys when one is busy"` fallback (off by default), and inspect **Today's AI usage & limits** (requests, tokens, and active cooldown reset times). Requests route through `src/ai/gateway.ts` (which validates structured `define` JSON responses before caching and leaves malformed free-tier replies uncached so other pending words continue defining), while `/api/insights/daily`, `/api/insights/track-record`, and `/api/apps/vocab/define` can also use a server-configured `GEMINI_API_KEY` when no BYOK key is saved.

---

## Quick Start

### Local Development

No `.env` file is required for local use; everything runs out of the box. Optional `.env` variables (see `.env.example`):

- `PORT` — Express server port (default `3000`)
- `GEMINI_API_KEY` — Optional server-side Gemini fallback for `/api/assistant/chat`, `/api/insights/daily`, `/api/insights/track-record`, and Gemini requests
- `WHISPER_SERVER_URL`, `WHISPER_SERVER_MODEL` — Optional OpenAI-compatible Whisper transcription endpoint (`whisper-1`)
- `VITE_MODEL_HOST`, `VITE_PWA_DEV` — Optional local Whisper Hugging Face host override and dev service worker toggle
- `VITE_DICT_PACKS_BASE_URL` — Optional override base URL for offline dictionary `catalog.json` and compressed pack chunks (defaults automatically to `https://raw.githubusercontent.com/Musaamanipeace/panga-app/dict-packs`)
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

Data is split across per-workspace IndexedDB (`PangaDB` v18) and account-level IndexedDB (`AccountDB` v5):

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
├── dict/                # Offline dictionary pack Dexie store (PangaDictDB), Web Worker installer, catalog/pack manager
├── pages/               # Landing, PangaHome, Profile, OrbCustomize, Settings
├── proofread/           # System prompt rules & clarification parser
├── pwa/                 # Service worker auto-update reload handler
├── search/              # FlexSearch index over workspaces, folders, items, media, and reminders
├── speech/              # Sentence-level Pause/Resume TTS & voice setup UI
├── styles/              # Design tokens and component CSS
├── sync/                # Unencrypted JSON snapshot export/import, Google Drive sync/exports, selective sync & revisions
├── theme/               # Light/Dark themes and free per-slot custom color palettes
├── utils/               # App share link & clipboard helpers
├── wheel/               # Wheel Typer engine, word suggestions, input hook
├── voice/               # Offline Whisper / browser / server dictation engine
├── shortcuts.ts         # Home tab registry and route normalization helpers
└── App.tsx              # Root router & auth guard
```

### Verification Commands

```bash
npx tsc -b      # TypeScript check
npm test        # Vitest suite (a pretest step first builds the Wheel Typer extension ZIPs the tests check)
npm run lint    # Oxlint check
npm run build   # Production build
```

---

## Voice Input

Click into any text field and use the floating Orb **Mic** pill (or tap the mic button in Chat).

Choose how speech is recognised in **Menu → Settings → Voice Input**:

| Engine | Works offline | Private | Notes |
| --- | --- | --- | --- |
| **On this device** (default) | Yes, after a one-time model download | Audio never leaves the device | Whisper runs in the browser (loaded on first mic use rather than app startup). Models: Tiny (~40 MB), Base (~80 MB), Small (~260 MB). |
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

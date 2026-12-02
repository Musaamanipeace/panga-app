# PLAN: Free Note Export, Custom Color Schemes, Share App, Share Workspace & App-Wide Spellcheck Toggle

Saved as `docs/agent/PLAN_MONETIZATION_THEME_EXPORT_SHARE.md` (revised 2026-12-02 to remove all payment/business logic per owner request). All work below is **planning-only and approval-gated**: no application source code (`src/`) or dependencies have been modified. Open questions are saved in `§8` for review before implementation begins.

Follow this plan with `follow-the-plan`, `no-guessing-no-mocks`, `ui-no-redundancy`, `documentation-handoff`, and `completion-report`.

---

## 1. Goals & Removal of Business / Payment Logic

Per owner direction (`2026-12-02`): **every feature in this plan is 100% free** with **zero payment gateways, zero paywalls, zero licensing checks, and zero subscription/checkout flows** (no M-Pesa, no PayPal, no `/api/payments/*`, no entitlement gating).

1. **Note Export (Free)**: Export any note in the user's preferred file format directly into **Google Drive** or browser **Downloads**.
2. **Custom Color Schemes (Free)**: Keep default **Light** and **Dark** themes intact and allow any user to edit **any UI color token** to replace Light or Dark with live preview, contrast feedback, and one-click reset.
3. **Share This App Button (Free)**: One-tap sharing of Panga's app URL via Web Share API + copy fallback.
4. **Share a Workspace Feature (Free)**: Export a single sanitized workspace bundle (excluding API keys, OAuth tokens, and other workspaces) and import shared bundles cleanly as a new workspace.
5. **App-Wide Spellcheck Toggle (Free)**: Replace forced `spellCheck` and hardcoded `lang="en"` across Panga's input modules with a unified **Spellcheck toggle** (`On` / `Off`) built for multilingual writing (such as Swahili, English, or mixed notes) and mobile keyboard stability.

---

## 2. Feature Plan: App-Wide Spellcheck Toggle Across Input Modules

### 2.1 Root Causes Found in the Codebase

1. **Hardcoded `spellCheck` + `lang="en"` in Notes (`src/components/home/NotesPanel.tsx`)**:
   - The notes search input (`line 537`), note title input (`line 586`), and note body `<textarea>` (`lines 612–613`) unconditionally force `spellCheck`, and the note body forces `lang="en"`.
2. **Browser Default Forced Spellchecking Across Other Input Modules**:
   - All remaining capture and editor inputs (`ThoughtTrain`, `ThoughtStream`, `ThoughtEditorSheet`, `TaskListsHome`, `ListsHome`, `HomeLinksTab`, `HomeRemindersTab`, `ClipboardPanel`, `Assistant Composer`, `Proofread`, `GlobalSearch`) omit `spellCheck`, letting mobile Chrome/Safari and desktop browsers force native spellchecking and autocorrect by default.
   - Only the workspace filter input (`WorkspaceSwitcher.tsx`) and API key fields (`Settings.tsx`) currently specify `spellCheck={false}`.
   - Result: writing in Swahili or mixing languages triggers constant red underlines, keyboard suggestions, and IME composition instability/cursor jumps on mobile browsers.

### 2.2 Toggle Architecture & Synced Preference

- **Account-level preference (`src/data/accountSettings.ts`)**:
  - Add `getSpellCheckEnabled()` / `setSpellCheckEnabled(enabled: boolean)` (and a reactive React hook `useSpellCheckEnabled()` listening to `"panga-settings-updated"`).
  - Switching the toggle updates every mounted input live without reloading or closing active drafts, and persists across sessions and JSON/Drive backups (`isAccountSettingKey` synced as an account writing preference).
- **Remove forced `lang="en"`**:
  - Remove hardcoded `lang="en"` from `NotesPanel.tsx` so `<input>`/`<textarea>` elements respect the user's own keyboard/system language without fighting multilingual typing.
- **Explicit `spellCheck={spellCheckEnabled}` across input modules**:
  - Wire `spellCheck={spellCheckEnabled}` (plus optional `autoCorrect={spellCheckEnabled ? "on" : "off"}` if confirmed in Open Questions) into:
    - `NotesPanel` (note title, note body, notes search)
    - `ThoughtTrain`, `ThoughtStream`, and `ThoughtEditorSheet`
    - `TaskListsHome` (task list title, quick task input, rename inputs)
    - `ListsHome` (list title, item title, item content/notes)
    - `HomeLinksTab`, `HomeRemindersTab`, `ClipboardPanel`
    - `Assistant Composer`, `Proofread` textarea, `GlobalSearch`
  - Keep technical/non-prose fields (`Settings` API keys, URLs where appropriate, `WorkspaceSwitcher` filter) strictly `spellCheck={false}`.

### 2.3 Toggle Button Placement (`ui-no-redundancy`)

- **Editor Toolbars (Quick 1-tap Toggle)**:
  - Add an explicit toggle button (`Spellcheck: Off` / `Spellcheck: On` with `aria-pressed={spellCheckEnabled}`) in the **Notes formatting toolbar** (`NotesPanel.tsx`) and **Thought Editor caret toolbar** (`ThoughtEditorSheet.tsx`) so users can flip inline browser spellcheck mid-sentence without navigating away.
- **Settings → Writing / Input**:
  - Add the matching `Inline browser spellcheck` toggle once in `Settings.tsx` so users who rarely open Notes still control thoughts, tasks, lists, reminders, and assistant chat from one place.
- **Clarity vs AI `Grammar & Spelling`**:
  - Keep the existing **`Grammar & Spelling`** button (`ProofreadTrigger` modal) clearly separate: **`Spellcheck`** toggles the browser's live inline red-underline/autocorrect engine on inputs, while **`Grammar & Spelling`** runs on-demand AI proofreading across any language when explicitly requested.

---

## 3. Feature Plan: Free Note Export (Downloads & Google Drive)

### 3.1 Supported Formats & Dependency Policy

Reusing existing dependencies where possible (`fflate@0.8.3` is already in `package.json`):

1. **Markdown (`.md`)** — *0 extra dependencies*: Exports `# <Title>\n\n<body>` (`text/markdown;charset=utf-8`), preserving markdown formatting markers (`src/components/home/noteFormat.ts`).
2. **Plain Text (`.txt`)** — *0 extra dependencies*: Uses `stripMarkdown()` (`text/plain;charset=utf-8`).
3. **HTML (`.html`)** — *0 extra dependencies*: Escapes all user text first, converts supported markdown (headings, bold, italic, bullets, numbered lists, checklists, blockquotes) into clean semantic HTML with print-friendly CSS.
4. **Word-Compatible Document (`.docx` or `.rtf`)** — *0 extra dependencies via `fflate` minimal OpenXML `.docx` or plain `.rtf`* (confirm choice in `§8`).
5. **PDF (`.pdf`)** — *Choice in `§8`*:
   - Zero-dependency isolated print frame (`Save as PDF` locally in Downloads; does not produce a binary `Blob` for direct Drive upload), **or**
   - Direct `.pdf` `Blob` upload to Drive via lightweight JS generator or focused client package (`jspdf`, approval required).

### 3.2 Destinations & UX (`NotesPanel.tsx`)

- **Free & Immediate**: Clicking **`Export`** in `.notes-editor-actions` opens the **Export Note** dialog directly (zero upgrade gate):
  - Editable file name (defaults to sanitized note title)
  - Format selector (`.md`, `.txt`, `.html`, `.pdf`, `.docx`/`.rtf`)
  - Destination selector (`Download to device` | `Save to Google Drive`)
  - Confirm CTA (`Download file` / `Upload to Drive`).
- **Downloads**: Creates `Blob` + temporary `<a download>` link (matching `src/sync/snapshot.ts`).
- **Google Drive**: Uses existing `ensureDriveAccessToken` (`src/sync/googleAuth.ts`, `drive.file` scope — no extra OAuth scope), uploads via `src/sync/googleDriveMedia.ts` pattern into `panga/exports/<fileName>`, handles `DriveAuthExpiredError` reconnect cleanly, and shows a clickable/copyable `webViewLink` on success.

---

## 4. Feature Plan: Free Custom Color Schemes (Light & Dark Replacement)

### 4.1 Token Audit & Normalization (`src/styles/panga-ui.css`, `src/index.css`, `src/theme/theme.ts`)

Before user-editable colors work cleanly without contrast bugs, normalize remaining hardcoded colors:
- `.app-logo` wordmark (`#15803d` / `#4ade80`) -> `--color-logo`
- `.btn-primary`, `.chip-active`, `.rem-view-tab-active` hardcoded `#fff` text -> `--color-on-accent` (auto-calculated `#ffffff` or `#111827` from accent luminance so bright yellows/pastels remain legible)
- `:root[data-theme="dark"] body` radial gradients -> reference `--color-accent-primary` with `color-mix()` so dark themes reflect custom accents cleanly
- `.pg-orb` gradient (`#8b5cf6`, `#6d28d9`, `#4c1d95`) -> `--color-orb-start`, `--color-orb-mid`, `--color-orb-end` (default purple, customizable or derived)
- `<meta name="theme-color">` inside `applyTheme()` -> dynamically match custom `--color-page`.

### 4.2 Customizer UX (100% Free)

- Store `customThemes: { light?: Partial<ThemeTokenMap>; dark?: Partial<ThemeTokenMap> }` in `AccountSettings` (syncs across workspaces, JSON snapshots, and Google Drive backups).
- Inside **Settings → Appearance & Color Schemes**:
  - Choose slot to customize (**Light theme** | **Dark theme**) alongside active theme preview.
  - Edit every color token grouped cleanly (**Backgrounds & Surfaces**, **Text**, **Borders**, **Accents & Buttons**, **Brand & Orb**) with ≥44px `<input type="color">` swatches + `#RRGGBB` hex inputs.
  - Live instant token application via `applyTheme()` on `document.documentElement.style`.
  - Built-in **WCAG 2.1 contrast check** showing plain text warnings if `--color-text` vs `--color-bg`/`--color-surface` or `--color-on-accent` vs `--color-accent-primary` drops below `4.5:1`.
  - One-click **Reset Light to default** / **Reset Dark to default** (with confirmation).
  - Existing `Menu → Theme: Light / Dark` continues acting as the fast 1-tap switch between the user's (optionally customized) Light and Dark themes.

---

## 5. Feature Plan: Share This App & Share a Workspace (Free)

### 5.1 Share This App (`src/utils/shareApp.ts`)

1. Resolve URL (`import.meta.env.VITE_PUBLIC_APP_URL` if configured, else `window.location.origin`).
2. Use `navigator.share({ title: "Panga", text: "Capture thoughts, tasks, lists, notes, reminders, and links offline-first.", url })` when available (ignoring user-cancelled `AbortError`).
3. Fallback to `copyToClipboard()` + toast `"App link copied to clipboard."`.

### 5.2 Share a Workspace (Sanitized Bundle `.panga-workspace.json`)

- **Model A — Sanitized Portable Workspace Bundle (100% offline & $0)**:
  - Export workspace DB (`taskLists`, `tasks`, `lists`, `listItems`, `linkFolders`, `links`, `noteFolders`, `notes`, `trainOfThought`, `resources`, `mediaItems` metadata, etc.) while **strictly stripping** all BYOK AI API keys, Google OAuth tokens, local binary `mediaBlobs`, `jsonAccountUsername`, and all other workspaces (`isSensitiveSettingKey` + `isAccountSettingKey` excluded).
  - Optional privacy toggle (`off` by default): `Include reminders created in this workspace`.
  - Share via native file share (`navigator.share({ files })` when supported) or browser Download as `<workspace-slug>.panga-workspace.json`.
  - **Additive Import**: Inside `WorkspaceSwitcher.tsx` (`+ Add workspace` dialog -> `"Or import shared workspace file"`), allocate a fresh workspace ID (`ws_<newId>`) so importing never overwrites `Main` or existing workspaces.

---

## 6. UI Surface Audit (`ui-no-redundancy` & Mobile Touch Compliance)

| Feature | Exact Placement (Once) | Excluded / Avoided Redundancy | Touch / Accessibility |
|---|---|---|---|
| **Spellcheck Toggle** | Quick toggle button (`Spellcheck: Off/On`, `aria-pressed`) in **Notes toolbar** & **Thought Editor toolbar** + global switch in **Settings → Writing & Input** | Kept cleanly separate from AI `Grammar & Spelling` (`ProofreadTrigger`) modal | ≥44px touch target on coarse pointers, plain label |
| **Note Export** | `NotesPanel.tsx` `.notes-editor-actions` (`Export` button) | Not duplicated in top header or notes list cards; one dialog handles `Downloads` + `Google Drive` | Accessible `Escape` + bottom `Close` |
| **Custom Color Schemes** | `Settings` → **Appearance & Color Schemes** card | `Menu → Theme: Light / Dark` remains a fast 1-tap toggle without duplicating pickers | ≥44px color swatches, live WCAG contrast text |
| **Share This App** | `AppShell` Menu (`Share this app`) + `Landing` footer link | Not duplicated multiple times inside `/home` | `whitespace-nowrap`, Web Share + copy fallback |
| **Share Workspace** | `WorkspaceSwitcher.tsx` (`Manage workspaces` per-workspace `Share` action) + additive import inside `+ Add workspace` | Never crowds collapsed `Workspace:` bar or top header | Additive import only; never wipes workspaces |

---

## 7. Phased Implementation Order (Approval-Gated)

Each phase ships with unit/UI tests, `npx tsc -b`, `npx vitest run`, `npx oxlint`, `npm run build`, and `documentation-handoff`:

1. **Phase A — App-Wide Spellcheck Toggle**: Add reactive `spellCheckEnabled` preference in `accountSettings.ts`, remove forced `spellCheck` + `lang="en"` from `NotesPanel.tsx`, wire `spellCheck={spellCheckEnabled}` across all prose/capture inputs, add quick toggle buttons in Notes & Thought Editor toolbars + Settings toggle, and add unit/UI tests.
2. **Phase B — Free Custom Color Schemes**: Normalize remaining hardcoded CSS color tokens (`.app-logo`, `--color-on-accent`, `.pg-orb`, dark gradients, dynamic `theme-color`), build free Light/Dark token editor + WCAG contrast checker + reset + backup persistence in `Settings`.
3. **Phase C — Free Share This App & Sanitized Share Workspace Bundle**: Implement `shareApp()`, sanitized `exportWorkspaceBundle()` / additive `importWorkspaceBundle()`, and `WorkspaceSwitcher` Share/Import UI.
4. **Phase D — Free Note Export (Downloads & Google Drive)**: Build `.md`, `.txt`, `.html`, `.docx`/`.rtf`, `.pdf` exporters + `panga/exports` Google Drive uploader + `NotesPanel.tsx` `Export` modal (zero payment/upgrade gates).

---

## 8. Open Questions (Saved for User Review)

1. **Spellcheck Toggle Default & Mobile `autoCorrect`**:
   - Should the app-wide **Spellcheck** toggle default to **Off** (recommended for multilingual text such as Swahili and maximum mobile typing stability) or **On** until toggled off?
   - When Spellcheck is **Off**, should `autoCorrect="off"` (and `autoCapitalize` left intact or tuned) also be applied so Android/iOS keyboards stop auto-replacing words while still keeping normal keyboard capitalization?
   - Note: AI **Grammar & Spelling** (`Proofread` modal) stays a separate button from the inline **`Spellcheck`** toggle—confirm you want both distinct controls kept.
2. **Note Export Formats & Google Drive Behavior**:
   - Confirm desired v1 formats: **Markdown (`.md`)**, **Plain Text (`.txt`)**, **HTML (`.html`)**, **Word (`.docx` vs `.rtf`)**, and **PDF (`.pdf`)**.
   - For `.pdf` directly to **Google Drive**, approve either adding a client PDF library (e.g., `jspdf`) or keeping `.pdf` for browser **Downloads** (`Print -> Save as PDF`) while `.md`/`.txt`/`.html`/`.docx` upload directly to Drive.
   - Should Google Drive uploads stay inside `panga/exports` (`drive.file` scope) or also convert `.html`/`.md` into editable Google Docs?
3. **Donate Link**:
   - Confirm removing **Donate** completely along with M-Pesa/PayPal payments (`"without any payment methods"`), or advise if you want a plain external link kept later.
4. **Share App URL & Workspace Reminders**:
   - Share **current `window.location.origin`** or one fixed canonical URL?
   - Should **Share workspace** include workspace-tagged reminders **off by default** (recommended for privacy) and use Model A (`.panga-workspace.json` file bundle share + additive import)?

# PLAN: Paid Tier (M-Pesa & PayPal), Note Export, Custom Color Schemes, Donate, Share App & Share Workspace

Saved as `docs/agent/PLAN_MONETIZATION_THEME_EXPORT_SHARE.md`. All work below is **planning-only and approval-gated**: no application source code or dependencies have been modified. Open questions are saved at the bottom of this document (`§10`) for review before any phase begins.

Follow this plan with `follow-the-plan`, `no-guessing-no-mocks`, `ui-no-redundancy`, `documentation-handoff`, and `completion-report`.

---

## 1. Goals & Constraints

1. **Note Export (Paid)**: Export any note in the user's preferred file format directly into **Google Drive** or browser **Downloads**.
2. **Custom Color Schemes (Paid; Free = Light & Dark)**: Keep existing **Light** and **Dark** themes free; let paid users edit **any UI color token** to replace/customize Light or Dark themes safely with live preview and contrast feedback.
3. **M-Pesa & PayPal Upgrades ($0 Build Cost)**: Support both **M-Pesa** and **PayPal** for Pro upgrades while keeping build, tooling, and infrastructure cost at **$0** (no paid billing SaaS subscriptions, no paid servers).
4. **Donate Button**: Voluntary support flow (M-Pesa & PayPal) clearly separated from Pro feature unlocking.
5. **Share This App Button**: One-tap sharing of Panga's app link via Web Share API + copy fallback.
6. **Share a Workspace Feature**: Safely share an individual workspace without leaking API keys, tokens, or other workspaces.

### Grounded Codebase & Hosting Constraints (Verified)

- **Current Runtime**: Client-first React 19 + Vite SPA (`vercel.json` serves `dist/` statically with SPA rewrites excluding `/api/*`) paired with an Express 5 server (`server.ts`, used in local `npm run dev` / Node deployments).
- **Current Data & Auth**: Each workspace is its own Dexie IndexedDB (`panga-db-<userId|guest>__ws_<id>` in `src/data/db.ts`); account-level settings live in `localStorage` (`src/data/accountSettings.ts`); Google Drive sync & media upload use client-side GIS OAuth (`https://www.googleapis.com/auth/drive.file`) and multipart REST calls (`src/sync/googleDriveSync.ts`, `src/sync/googleDriveMedia.ts`).
- **Implication**: Because Panga has no central account database today, payment verification, Pro entitlement persistence across devices, and workspace link sharing must explicitly fit a **$0 budget**.

---

## 2. $0-to-Build Payment & Entitlement Architecture (M-Pesa + PayPal)

### 2.1 Researched Gateway Options ($0 Setup / $0 Monthly Fee)

| Method | $0 Setup / $0 Monthly Fee? | Prerequisites Verified | Transaction Fees | Pros / Cons for Panga |
|---|---|---|---|---|
| **Safaricom Daraja API (M-Pesa STK Push / C2B)** | Yes ($0 developer portal & sandbox; $0 monthly API fee) | Production **requires** a registered business entity (Business Name / Ltd), Business KRA PIN, active **Paybill or Till shortcode**, and an **HTTPS callback URL** | Standard Safaricom M-Pesa tariffs (business, shared Mgao, or customer-pays) | Best official direct API if you already have a Paybill/Till + business registration; blocked for personal SIMs without business docs |
| **IntaSend (M-Pesa + Card gateway)** | Yes ($0 setup / $0 monthly fee) | Supports **Kenyan individuals & freelancers** with National ID + Personal KRA PIN (no business registration required) | Per-transaction % fee only when paid | Fastest $0 path for STK Push + payment links if you don't own a registered Paybill/Till |
| **Manual M-Pesa Reference / Send Money / Pochi** | Yes ($0 API cost) | Any personal M-Pesa / Pochi / Till | Standard M-Pesa P2P/Till fees | Zero backend needed, **but** requires manual confirmation or out-of-band unlock code (not instant webhook verification) |
| **PayPal Checkout / Orders v2 REST API** | Yes ($0 setup / $0 monthly fee) | Requires a **PayPal Business account** (free to open/upgrade in Kenya) to get Client ID + Secret | Standard commercial % + fixed fee (higher cross-border % on international cards) | Supports inline Smart Buttons + programmatic server capture verification |
| **PayPal.Me / Standard Donate Link** | Yes ($0 setup / $0 monthly fee) | Standard/Business PayPal account (`paypal.me/<handle>` or hosted Donate button URL) | Standard transaction fee | Zero code for voluntary donations; redirects to PayPal (cannot auto-verify Pro purchase safely without Orders API/webhook) |

### 2.2 Zero-Cost Hosting & Verification Strategy

Because `vercel.json` currently deploys only static `dist/`, live webhook callbacks (M-Pesa Daraja/IntaSend) and secret PayPal Order capture cannot safely run in browser JavaScript (secrets would leak). Three $0-cost architectures are viable:

- **Option A — Vercel Free Hobby Serverless Functions (`api/payments/*.ts`) + Signed Stateless Unlock Token (Recommended $0 Full Automation)**:
  - Keep the Vite SPA + `server.ts` dev parity by adding thin `/api/payments/*` endpoints (works on Express `server.ts` locally/Node AND deploys free on Vercel Hobby without any paid database).
  - **Flow**:
    1. User enters optional email/recovery handle and pays via **PayPal Orders v2** or **M-Pesa STK Push** (Daraja or IntaSend).
    2. Serverless endpoint verifies payment status directly with PayPal (`/v2/checkout/orders/{id}/capture`) or Daraja/IntaSend STK Query / Callback using env secrets (`PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, etc.).
    3. On verified `COMPLETED` payment, the server signs a compact **HMAC / Ed25519 entitlement token** (`payload = { tier: "pro", plan, provider, receiptRef, issuedAt, recoveryId }`) using `PANGA_LICENSE_SIGNING_SECRET` and returns it to the browser.
    4. Client verifies the public signature (if asymmetric Ed25519) or stores the signed token + receipt metadata in `AccountSettings` (`src/data/accountSettings.ts`, marked under `isAccountSettingKey` so JSON snapshots and Google Drive `panga-backup.json` carry Pro status automatically across devices).
  - **Pros**: $0 hosting, $0 database maintenance, instant automatic M-Pesa & PayPal unlocking, works offline forever once unlocked, recoverable on a new device via JSON/Drive backup OR re-entering receipt/license token.
- **Option B — Client-Side Payment Link + Out-of-Band / Manual Unlock Key ($0 Static Only)**:
  - Keep deployment 100% static (no `/api` secrets or webhook server needed).
  - Show M-Pesa Paybill/Till/Send Money instructions or `PayPal.Me` / Checkout link, and let users paste a signed license key (or transaction code verified manually/via a tiny Google Sheet/email script).
  - **Cons**: Slower UX (not instant), manual work for you unless automated later.
- **Option C — Full Free-Tier Backend + Database (e.g., Supabase Free Tier + Server Webhooks)**:
  - Stores a server `licenses` table keyed by email/userId and M-Pesa/PayPal receipt ID.
  - **Cons**: Adds an external DB dependency (conflicts with past preference to avoid unnecessary external server DBs unless required) and introduces DB pause/keepalive maintenance.

### 2.3 Entitlement State & Gate Helper (`src/monetization/entitlement.ts`)

- Single source of truth: `getEntitlementState()` -> `{ tier: "free" | "pro", source, unlockedAt, receiptRef }`.
- Feature check helpers: `canExportNotes()`, `canCustomizeThemes()`.
- Never store raw payment gateway secrets client-side or inside JSON snapshots (`isSensitiveSettingKey` / `.env.example` only).
- Provide **"Restore purchase"** action in Settings (import signed token OR verify prior PayPal Order ID / M-Pesa Receipt + phone/email via `/api/payments/restore`).

---

## 3. Feature Plan: Paid Note Export (Downloads & Google Drive)

### 3.1 Supported Formats & Dependency Policy

Honoring the repo rule against unnecessary new dependencies (currently `fflate@0.8.3` is already installed in `package.json`), format support can be cleanly grouped:

1. **Markdown (`.md`)** — *0 extra dependencies*: Exports `# <Title>\n\n<body>` verbatim (`text/markdown;charset=utf-8`), preserving Panga's plain-text formatting markers (`src/components/home/noteFormat.ts`).
2. **Plain Text (`.txt`)** — *0 extra dependencies*: Uses existing `stripMarkdown()` to export clean readable prose (`text/plain;charset=utf-8`).
3. **HTML (`.html`)** — *0 extra dependencies*: Escapes all user text first, converts Panga's supported markdown subset (headings, bold, italic, bullets, numbered lists, checklists, blockquotes) into clean semantic HTML with embedded print-friendly CSS.
4. **Word-Compatible Document (`.docx` or `.rtf`)** — *0 extra dependencies via `fflate` (for minimal OpenXML `.docx`) or plain `.rtf`*: Let's confirm in Open Questions whether native `.docx` (minimal OpenXML via existing `fflate`) or `.rtf` is preferred.
5. **PDF (`.pdf`)** — *Requires decision in Open Questions*:
   - *Zero-dependency path*: Open clean print-styled HTML via an isolated hidden print frame triggering browser `Save as PDF` (note: browser Print-to-PDF creates a local file via the system dialog, **not** an uploadable `Blob` for Google Drive!).
   - *Drive-compatible binary `.pdf` Blob path*: Either a lightweight pure-JS PDF text/layout emitter (limited font metrics, ASCII/basic Latin unless font embedded) OR adding a focused client PDF library such as `jspdf` (must be approved first). Note: To export a true `.pdf` file **directly into Google Drive**, a binary `Blob` generator is required.

### 3.2 Destinations

- **Downloads**: Creates `Blob` + temporary object URL (`<a download="<sanitized-note-title>.<ext>">`), reusing the pattern in `src/sync/snapshot.ts`.
- **Google Drive**:
  - Uses existing `ensureDriveAccessToken` (`src/sync/googleAuth.ts`, `drive.file` scope — no new OAuth scope needed if stored inside Panga's Drive folder!).
  - Adds `ensureDriveExportsFolder(token)` & `uploadExportedNoteToDrive(token, blob, fileName, mimeType)` mirroring `src/sync/googleDriveMedia.ts` into `panga/exports/<fileName>` (or saving directly into `panga/` root or converting/uploading natively—see Open Question on Google Docs vs raw file upload).
  - Surfaces clear loading state, expired-token reconnect prompt (`DriveAuthExpiredError`), and clickable/copyable `webViewLink` on success.

### 3.3 UX & Gate Integration (`NotesPanel.tsx`)

- Add an **`Export`** button in `.notes-editor-actions` (`src/components/home/NotesPanel.tsx`) next to `Copy`, `Read`, `Delete`, `Save`.
- Clicking **Export**:
  - **If Free**: Opens a clean **Export Note (Pro)** gate modal showing what's included (Formats + Drive/Downloads export) with **`Upgrade to Pro`** CTA (`M-Pesa` / `PayPal`) and **`Restore purchase`**.
  - **If Pro**: Opens a compact **Export Note** dialog:
    - File name input (defaults to sanitized note title)
    - Format selector (`.md`, `.txt`, `.html`, `.pdf`, `.docx`/`.rtf`)
    - Destination selector (`Download to device` | `Save to Google Drive`)
    - Confirm CTA (`Download file` / `Upload to Drive`).
- Optionally wire `"Export note"` into `OrbContextSheet.tsx` (`Notes` context actions) once approved.

---

## 4. Feature Plan: Paid Custom Color Schemes (Light & Dark Replacement)

### 4.1 Token Audit & Normalization (`src/styles/panga-ui.css`, `src/index.css`, `src/theme/theme.ts`)

Currently Panga stores `"light" | "dark"` in `localStorage` (`panga_theme`) and sets `data-theme="light" | "dark"` on `<html>`. Verified CSS tokens across `panga-ui.css` and `index.css`:

- **Canvas & Surfaces**: `--color-page`, `--color-bg`, `--color-bg-subtle`, `--color-surface`, `--color-chrome`, `--color-hover`, `--color-tint`, `--color-danger-soft`
- **Typography**: `--color-text`, `--color-text-muted`
- **Borders & Shadows**: `--color-border`, `--color-border-strong`, `--shadow-pop`
- **Accents & Status**: `--color-accent-primary`, `--color-accent-primary-hover`, `--color-accent-task`, `--color-accent-resource`, `--color-accent-milestone`, `--color-accent-issue`
- **Hardcoded colors needing tokenization first** (to avoid "split-brain" contrast bugs):
  - `.app-logo` wordmark (`#15803d` / `#4ade80`) -> `--color-logo`
  - `.btn-primary`, `.chip-active`, `.rem-view-tab-active` hardcoded `#fff` text -> `--color-on-accent` (auto-calculated white `#ffffff` or dark `#111827` from accent luminance so picking a bright yellow accent doesn't produce unreadable white text!)
  - `:root[data-theme="dark"] body` radial gradients -> reference `--color-accent-primary` with `color-mix()` or toggleable gradient token so custom dark backgrounds don't keep purple glows if the user wants emerald/charcoal/amoled black
  - `.pg-orb` gradient (`#8b5cf6`, `#6d28d9`, `#4c1d95`) -> derive from `--color-orb-start`, `--color-orb-mid`, `--color-orb-end` (defaulting to purple, customizable or derived from `--color-accent-primary`)
  - `<meta name="theme-color">` in `applyTheme()` -> dynamically reflect custom `--color-page`!

### 4.2 Customizer Architecture (Free vs Paid)

- **Free Tier**: Users keep the existing **Light** and **Dark** themes unchanged (`Menu -> Theme: Light / Dark` and Settings Appearance card).
- **Paid Tier ("Edit any color to replace Light or Dark")**:
  - Store `customThemes: { light?: Partial<ThemeTokenMap>; dark?: Partial<ThemeTokenMap>; enabled: { light: boolean; dark: boolean } }` in `AccountSettings` (syncs across workspaces and JSON/Drive backups).
  - Inside **Settings -> Appearance & Color Schemes**:
    - Choose active mode (`Light` | `Dark`) and which slot to customize (`Customize Light theme` | `Customize Dark theme`).
    - **Edit every color**: Grouped cleanly (`Backgrounds & Surfaces`, `Text`, `Borders`, `Accents & Buttons`, `Brand & Orb`), each row showing:
      - Color swatch (`<input type="color">` ≥44px touch target) + valid `#RRGGBB` hex input
      - Live instant preview on the app tokens (`applyTheme()` writes CSS custom properties directly onto `document.documentElement.style`)
      - Built-in **Contrast check** (computes real WCAG 2.1 contrast ratio between `--color-text` vs `--color-bg`/`--color-surface`, and `--color-on-accent` vs `--color-accent-primary`, showing plain text warning if `< 4.5:1`—zero pill badges)
    - **Replace vs Reset**: Saving/editing replaces the active Light or Dark palette seamlessly (`Menu -> Theme: Light / Dark` continues toggling between the user's customized Light and Dark!). Include **Reset Light to default** / **Reset Dark to default** (with confirmation) so a user can always recover from low-contrast colors.
  - **Free user experience**: Tapping **"Customize colors (Pro)"** either opens the Pro upgrade gate directly, or lets users preview colors temporarily without saving until upgraded (see Open Questions).

---

## 5. Feature Plan: Donate Button

- **Purpose**: Voluntary financial support from happy free or paid users, distinct from Pro checkout (never misleadingly implying a donation automatically grants a commercial license unless desired).
- **Flows ($0 build cost)**:
  - **PayPal**: Opens configured `PayPal.Me` or official PayPal Donate URL (`<a href="..." target="_blank" rel="noopener noreferrer">` — avoiding `window.open` per runtime rules).
  - **M-Pesa**: Displays Paybill / Till / Pochi number + copyable Account/Reference (plus optional one-tap IntaSend/Daraja STK Push amount selector `[100, 300, 500, 1000, Custom KES]` once live credentials exist).
- **UI**: Opens a focused **Support Panga** modal with preset amount suggestions, plain thank-you copy, and zero fake donor counters or telemetry.

---

## 6. Feature Plan: Share This App Button

- **Behavior (`src/utils/shareApp.ts`)**:
  1. Resolve canonical URL: `import.meta.env.VITE_PUBLIC_APP_URL` if set, otherwise `window.location.origin` (e.g. `https://ais-pre-oxcwlfag4jo5g3hryfhlgy-635195930465.europe-west2.run.app`).
  2. If `navigator.share` is supported (mobile Chrome/Safari/PWAs): call `navigator.share({ title: "Panga", text: "Capture thoughts, tasks, notes, reminders, and links offline-first.", url })` (ignoring `AbortError` cleanly if user cancels sheet).
  3. Otherwise (or if `navigator.share` is unavailable on desktop): copy URL via `copyToClipboard()` and show toast `"App link copied to clipboard."`.
- **Single Clear Placements (`ui-no-redundancy`)**: See Matrix in `§8` (`AppShell` Menu + `Landing` footer / Settings Support row without repeating identical buttons side-by-side).

---

## 7. Feature Plan: Share a Workspace Feature

### 7.1 What Exists Inside a Workspace Today (`src/data/db.ts`, `src/data/workspaces.ts`)

A workspace database (`exportDbState({ includeSecrets: false })`) contains:
- `projects`, `taskLists`, `taskListFolders`, `tasks`, `linkFolders`, `noteFolders`, `links`, `notes`, `resources`, `docEntries`, `milestones`, `issues`, `contacts`, `calendarEvents`, `scheduleItems`, `insights`, `drafts`, `activityLog`, `trainOfThought`, `mediaItems` (Drive metadata/links only), `settings` (must strip `isSensitiveSettingKey` & `isAccountSettingKey`).
- Excluded / account-level: `accountDb.reminders` / `reminderFolders` (currently shared across account, optionally stamped with display-only `workspaceId`), local binary `mediaBlobs` / `pdfDocs`, and **BYOK AI API keys + Google tokens** (must **never** be exported when sharing a workspace with another person).

### 7.2 Three Sharing Models & Cost/Safety Analysis

| Model | $0 Build Cost? | Offline? | Recipient Experience | Data Safety / Collision Handling |
|---|---|---|---|---|
| **Model A: Portable Workspace Bundle (`.panga-workspace.json`)** | Yes ($0) | Yes (100%) | Sender taps `Share workspace` -> exports sanitized workspace bundle -> shares file via `navigator.share({ files })` or Downloads; Recipient opens Panga -> `Import shared workspace` -> creates a **brand-new workspace** without overwriting `Main` or existing workspaces | Highest safety: strips all API keys, tokens, `jsonAccountUsername`, and unrelated workspaces; regenerates or namespaces workspace ID (`ws_<newId>`); handles `parentWorkspaceId` safely as top-level |
| **Model B: Google Drive Unlisted Share Link** | Yes ($0, uses sender's Drive) | Online to fetch/share | Sender uploads sanitized `.panga-workspace.json` to `panga/shared/` on Google Drive and optionally sets permission `anyone with link (reader)`, generating a link (`<origin>/?importDrive=<fileId>`) | **Caveat**: Reading another person's Drive file from Panga's browser client requires either Google API Key / public download URL (which CORS-blocks direct browser `fetch("https://drive.google.com/uc?...")` unless proxied or opened in browser!) — needs verification & user sign-off |
| **Model C: Live Multi-User Collaboration / Hosted Cloud Links** | Requires free-tier external DB (Supabase/Firebase) + rules | No | Real-time shared link / collaborative edits | Out of scope for zero-server local-first design unless explicitly approved |

**Recommended Scope**: Build **Model A (Sanitized Portable Workspace Bundle + Native File Share + Import into New Workspace)** first (`$0`, offline-capable, zero CORS/privacy surprises), with optional inclusion of `workspaceId`-matching reminders as a toggle, and defer Model B / Model C to Open Questions (`§10`).

### 7.3 Workspace Share UI Integration

- Inside `WorkspaceSwitcher.tsx` -> **`Manage workspaces`** row (for any workspace, or active workspace actions): add **`Share`** button -> opens compact **Share workspace "<name>"** modal:
  - Toggle: `Include reminders created in this workspace` (off by default for privacy)
  - Summary of what is excluded (`AI API keys, Google Drive tokens, and other workspaces are never shared`)
  - Actions: `Share file` (`navigator.share` when file sharing supported, else Downloads) + `Download .panga-workspace.json`.
- Import path: In `WorkspaceSwitcher.tsx` (`+ Add workspace` dialog -> `"Or import shared workspace file"` OR `AppShell Menu -> Import workspace`), reusing the same `guardUnsyncedOverwrite`-free safe **additive** creation (adds as a new workspace; never wipes existing workspaces!).

---

## 8. UI Surface Audit (`ui-no-redundancy` & Mobile Touch Compliance)

| Feature | Exact Placement (Once) | Excluded / Avoided Redundancy | Touch / Theme Rules |
|---|---|---|---|
| **Upgrade / Manage Pro & Billing** | `Settings` -> **Plan & Pro** section + one compact `Upgrade to Pro` item in `AppShell` Menu (hidden once Pro is active, showing `Pro active` only in Settings) | No persistent upgrade banners on `/home`, no pill badges next to `Panga` wordmark, no arrival popups | All buttons ≥44px on touch, plain text pricing/status |
| **Note Export** | `NotesPanel.tsx` `.notes-editor-actions` (`Export` button) | Not duplicated in top bar or notes list cards; modal handles both `Download` and `Google Drive` | Standard form controls, accessible `Escape` + bottom `Close` |
| **Custom Color Schemes** | `Settings` -> **Appearance & Color Schemes** card (replacing/augmenting theme) | Header `Menu -> Theme: Light / Dark` stays as the fast 1-tap toggle without duplicating color pickers in the menu | Live contrast ratio text readout, reset button |
| **Donate** | `Settings` -> **Support & Share** card + single `Donate` item in `AppShell` Menu | No floating donation widget or bottom bar button | Clear distinction from Pro purchase |
| **Share This App** | `AppShell` Menu (`Share this app`) + `Landing` secondary link/button when outside app shell | Not repeated twice inside `/home` or `Settings` if already in `Menu` (or consolidated cleanly in `Settings -> Support & Share` + `Menu`) — let's confirm exact preferred spot if desired | Single-line `whitespace-nowrap`, Web Share + copy toast |
| **Share Workspace** | `WorkspaceSwitcher.tsx` (`Manage workspaces` per-workspace `Share` action) + additive `Import workspace` inside `+ Add workspace` | Never crowds the collapsed `Workspace:` bar or top header | Additive import never replaces existing workspaces |

---

## 9. Phased Implementation Order (Approval-Gated)

Each phase ships on its own issue branch with unit/UI tests, `npx tsc -b`, `npx vitest run`, `npx oxlint`, `npm run build`, and `documentation-handoff`:

1. **Phase A — Theme Token Normalization & Free/Pro Appearance Foundation**: Tokenize remaining hardcoded colors (`.app-logo`, `--color-on-accent`, `.pg-orb`, dark gradients), build `ThemeCustomizer` in `Settings` (Light/Dark free, Custom Color Scheme editor + contrast checker + JSON/Drive persistence gated behind `canCustomizeThemes()`).
2. **Phase B — Sanitized Share App & Share Workspace Bundle**: Implement `shareApp()` (`navigator.share` + copy fallback), sanitized `exportWorkspaceBundle()` / additive `importWorkspaceBundle()` (no secrets/keys, safe ID remapping), and `WorkspaceSwitcher` Share/Import UI.
3. **Phase C — Paid Note Export (Downloads & Google Drive)**: Build `.md`, `.txt`, `.html`, `.docx`/`.rtf`, `.pdf` exporters + `panga/exports` Google Drive uploader (`googleDriveSync` / `googleAuth`), gate in `NotesPanel.tsx` behind `canExportNotes()`.
4. **Phase D — Donate Modal & Zero-Cost Payments + Entitlement Verification (M-Pesa & PayPal)**: Implement **Support Panga** Donate modal + `/api/payments/*` (Vercel Hobby / Express) & `src/monetization/entitlement.ts` for M-Pesa (Daraja/IntaSend) and PayPal Checkout verification + signed token + purchase restore.

---

## 10. Open Questions (Saved for User Review)

Please answer these whenever you're ready — none of these phases will be implemented with guesses:

1. **M-Pesa Production Setup**: Do you already have a registered **Safaricom Paybill or Buy Goods Till** with Kenyan business registration documents (required by Daraja for production), or should we target **IntaSend** (works with Kenyan National ID + Personal KRA PIN at $0 monthly fee) or a manual M-Pesa reference/Pochi flow first?
2. **PayPal Account & Links**: Do you have a **PayPal Business account** (for automated REST Orders v2 Pro unlocks at $0 monthly fee), and what **PayPal.Me / Donate link** and **M-Pesa Paybill/Till/Phone** should the Donate button display?
3. **Pro Pricing & Billing Model**: What price(s) and currencies (e.g., KES for M-Pesa, USD for PayPal) do you want for Pro—and is Pro a **one-time unlock** (simplest with $0 database/webhook architecture) or a **recurring monthly/annual subscription**?
4. **Cross-Device Pro Restore & Hosting**: May we add free **Vercel Serverless Functions** (`/api/payments/*.ts` alongside `server.ts`, hosted free on Vercel Hobby) with a server signing secret (`PANGA_LICENSE_SIGNING_SECRET`) so Pro purchases verify automatically and unlock via a **signed token saved in JSON/Drive backups + "Restore by receipt/order ID"**—or must the app remain 100% static without `/api/payments/*`?
5. **Custom Color Scheme Preview for Free Users**: Should free users be able to *preview* color edits temporarily in Settings (and only require Pro to **save/apply** them persistently), or should the color picker UI remain locked until Pro is unlocked?
6. **Note Export Formats & Drive Conversion**:
   - Which formats should ship in v1: **Markdown (`.md`)**, **Plain Text (`.txt`)**, **HTML (`.html`)**, **PDF (`.pdf`)**, and **Word (`.docx` or `.rtf`)**?
   - For `.pdf` exported directly to **Google Drive** (where browser Print-to-PDF cannot produce an uploadable file), do you approve either adding a small client PDF package (e.g., `jspdf`) or keeping PDF strictly for Downloads (`Print -> Save as PDF`) while `.md`/`.txt`/`.html`/`.docx` upload directly to Drive?
   - On Google Drive, should notes upload as files into a `panga/exports` subfolder (`drive.file` scope), or also convert `.html`/`.md` into editable Google Docs (`mimeType=application/vnd.google-apps.document`)?
7. **Share This App URL**: Should **Share this app** always share the live deployed origin (`window.location.origin`), or always share one fixed canonical URL (e.g., `https://ais-pre-oxcwlfag4jo5g3hryfhlgy-635195930465.europe-west2.run.app` or a custom domain)?
8. **Share Workspace Mechanism**: Is **Model A** (exporting a sanitized `.panga-workspace.json` file shared via the device Share Sheet / Downloads and imported by recipients as a new workspace) sufficient for v1, or do you also want **Model B** (public/unlisted Google Drive link requiring CORS proxy or user OAuth) or **Model C** (hosted external DB link)? Also, should workspace-tagged `reminders` be included by default when sharing a workspace?
9. **Testing While You Build**: During development/testing of Pro features before live M-Pesa/PayPal credentials are configured, how should test mode work (e.g., PayPal Sandbox + Daraja/IntaSend Sandbox credentials in `.env.local`, strictly disabled in production unless real verification succeeds)?

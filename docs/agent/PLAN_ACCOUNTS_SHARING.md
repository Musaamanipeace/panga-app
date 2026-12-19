# PLAN_ACCOUNTS_SHARING: user accounts and workspace template sharing (with media)

Save as `docs/agent/PLAN_ACCOUNTS_SHARING.md`. Follow `AGENTS.md` and its skills. One issue, branch and PR per stage. No mock data, no Co-authored-by tags. If a command needs the owner's login, give the exact command and wait for the output.

## 0. Decisions

- This adds a small server for accounts and sharing only. It changes the earlier "no server" rule; record that, dated, in `USER_RULES.md`.
- The app stays local-first. Everything except publishing and opening shared links works without an account.
- Signing in to an account must **not** call `switchUserAccount()` or change which local database is open.
- Sharing sends a **copy**. No live collaboration.
- Visibility is `private` or `unlisted` (anyone with the link). No public gallery in this version.
- No payments in this version.

## 1. Architecture

| Part | Choice |
|---|---|
| App | stays on Vercel |
| API | Cloudflare Worker in `cloud/` |
| Accounts and template records | Cloudflare D1 |
| Template files | Cloudflare R2 (private bucket) |
| Sign-in | Google Identity Services ID token, existing `VITE_GOOGLE_CLIENT_ID` |

Add to `vercel.json`, **before** the SPA rewrite, so the API is same-origin and its cookie is first-party:

```json
{ "source": "/api/cloud/:path*", "destination": "https://<worker-host>/:path*" }
```

Add the same proxy in `server.ts` (before the Vite middleware) pointing at `wrangler dev`. Do not touch other `/api/` routes.

In the CSP, add `https://accounts.google.com/gsi/style` to `style-src`.

Vercel's Hobby plan is for non-commercial use. Before any paid feature ships, the owner must upgrade or move hosting. Moving to a new domain leaves local browser data behind, so that needs its own plan.

## 2. Stages

### Stage 1: fix media cache eviction (do this first)

`pruneMediaBlobCache()` in `src/data/media.ts` deletes the oldest blobs past 40 items or 50 MB, including files **not yet uploaded to Drive**. That can lose the only copy.

- Never evict a blob whose `mediaItems.uploadStatus` is `pending` or `error`.
- Apply this across every workspace database that shares the cache logic.
- Test: 41 pending items all survive pruning; old uploaded items are still evicted.

### Stage 2: template format (no server)

`src/data/workspaceShare.ts` already exports a sanitised `.panga-workspace.json`. Keep that for moving a whole workspace. Add a separate **template** export, because the existing one includes thoughts, drafts, contacts, settings and private Drive references.

New `src/data/templateBundle.ts`. Use an allow-list of tables **and fields**:

| Include | Never include |
|---|---|
| task lists, list folders, tasks | thoughts, drafts |
| lists and items | contacts, settings, insights |
| links and folders | clips and other `resources` |
| notes and folders | calendar events, schedule items |
| reminders and folders (opt-out) | legacy project tables, vocabulary |
| media the user ticks, one by one | `userId`, Drive IDs, URLs and routes |

- Skip archived rows. Reset tasks to not completed.
- Store reminders as `dayOffset` from the publish date plus time of day, keeping the repeat rule. Drop event UIDs and absolute end dates.
- File: zip (`fflate`, already installed) with `manifest.json` and `media/<id>`, named `.panga-template.zip`.
- Import creates a new workspace, with a start date picker for reminders (default today) and new reminder IDs. Reuse the logic in `importWorkspaceBundle`.
- Old `.panga-workspace.json` files still import.
- Allow only `http`, `https` and `mailto` link URLs. Render all text as text, never HTML.

**Media rules**

- Images, audio and plain text only. No HTML or SVG.
- 5 MB per file, 10 MB per template. Check sizes before unzipping.
- Get bytes from the local cache, otherwise from the owner's own Drive using the existing functions. If neither works, list the file as skipped. Never put a Drive link in a template.
- On import, save to `mediaBlobs` and `mediaItems` with `uploadStatus: "pending"` and no Drive IDs.

**UI:** "Share as template" in the workspace menu opens a preview listing everything included, with checkboxes, a media size total and a reminder to check for personal details. Then download or share the file.

Tests: a secret, a thought, a draft and a Drive ID planted in the source never appear in the zip; round trip; oversize and bad-type rejection.

### Stage 3: accounts (**SUPERSEDED by `docs/agent/PLAN_MASTER_2026-12.md` — Supabase replaces Cloudflare Worker/D1/R2**)

> **Superseded (2026-12-19):** Do not execute the Cloudflare Worker, D1, or R2 steps below. Accounts, profiles, public workspaces, comments, and reports are now built on Supabase in `docs/agent/PLAN_MASTER_2026-12.md` (Stages D–G).

Owner setup (agent gives the commands):

```bash
npx wrangler login
npx wrangler d1 create panga-cloud
npx wrangler r2 bucket create panga-templates
```

R2 may ask for a payment card even on the free tier. If the owner cannot add one, stop and report it.

Tables:

```sql
users(id text primary key, google_sub text unique not null, email text,
      display_name text not null, created_at integer not null)
sessions(token_hash text primary key, user_id text not null, expires_at integer not null)
templates(id text primary key, owner_id text not null, title text not null,
      description text, visibility text not null, r2_key text not null,
      size integer not null, created_at integer not null, updated_at integer not null)
reports(id text primary key, template_id text not null, reason text, created_at integer not null)
```

Endpoints: `POST /auth/google`, `POST /auth/signout`, `GET /me`, `PATCH /me`, `DELETE /me`.

- Verify the ID token: signature against Google's keys, `aud` equals the client ID, `iss`, `exp`, `email_verified`. Identify users by `sub`, never email.
- Session: 32 random bytes; store only the SHA-256 hash; cookie `__Host-panga_session`, `HttpOnly; Secure; SameSite=Lax; Path=/`, 30 days.
- Reject non-GET requests whose `Origin` is not the app's origin.
- Account sign-in requests no Drive permission.
- UI: an Account section in Settings with sign in, sign out, display name and delete account. The display name is editable and is all other people see.

Tests: wrong audience, expired token, bad signature, bad origin, signed-out access.

### Stage 4: publish and open links (**SUPERSEDED by `docs/agent/PLAN_MASTER_2026-12.md` — Supabase replaces Cloudflare Worker/D1/R2**)

> **Superseded (2026-12-19):** Do not execute the Cloudflare Worker, D1, or R2 endpoints below. Public workspace publishing, Discover, search, read-only viewer, Save, and comments are now specified in `docs/agent/PLAN_MASTER_2026-12.md` (Stage G, Supabase).

Endpoints: `POST /templates`, `GET /templates/mine`, `GET /templates/:id`, `GET /templates/:id/file`, `PATCH /templates/:id`, `DELETE /templates/:id`, `POST /templates/:id/report`.

- Publishing uploads the Stage 2 zip. The server checks size and caps each user at 10 templates.
- Only the owner can change or delete. `private` returns 404 to everyone else.
- Serve files only as `application/octet-stream` with `Content-Disposition: attachment`. Never serve files from inside the zip.
- Template IDs are random and unguessable.
- App route `/t/:id`: preview (title, author name, item counts, links with their domains) and "Add to my workspaces". No account needed to open.
- "My templates" list with copy link, unpublish and delete.
- Delete account removes the user, sessions, templates and R2 files.
- Rate limit sign-in, publish and report.

Tests: owner checks, private access, quota, account deletion removes files.

### Stage 5: privacy and docs

- Update `public/privacy.html`: what is stored (Google ID, email, display name, published templates), why, where, how to delete, and a contact.
- Update `README.md`, `SETUP.md`, `.env.example`. No secrets in the repo.

## 3. Done when

- Two Google accounts on two devices: one publishes a template with a link, a task, a note, a reminder and an image; the other opens the link and gets all five.
- Nothing from the "Never include" column is in the file.
- Unpublish and delete account stop the link working.
- App still works offline and signed out.
- `npm run lint`, `npm test`, `npm run build` pass, with real results in `PROGRESS.md`.

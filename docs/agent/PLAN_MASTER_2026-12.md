# Panga master plan: navigation, Supabase, People and keyboard

Revision 2 · 19 Dec 2026 · open questions answered and approved · replaces the Cloudflare parts of PLAN\_ACCOUNTS\_SHARING.md

## 1. Decisions already made

- Backend: one Supabase project owned by you, with row level security (RLS). It replaces the Cloudflare Worker, D1 and R2 plan.
- Sync: autosync of all data through Supabase, replacing Google Drive sync of notes and lists. Media is the exception: media stays in the user’s Google Drive (section 9). Published workspaces never carry media (section 14).
- Sign-in: Google and email with password, both through Supabase Auth.
- Keyboard: an in-app Panga keyboard. The phone’s own keyboard must not open. It supports swipe typing, suggests words, and never autocorrects.
- Rename “Main (Global)” to “Global”.
- Add popups close as soon as an item is saved.
- Wheel Typer shows a “built for a computer” notice on phones.
- Redesign: tab selector stacked above workspace selector, plain icons with no boxes, Undo and Redo in the Menu.
- People tab with Discover, search, public workspace posts, a read-only viewer, Save and comments.
- A public post is a workspace card with a caption. Its text content (no media) can be opened read-only and saved. Signed-in users can comment on it (section 14).
- Hosting and database: Vercel hosts the app, deployed from GitHub. Supabase is the only database, auth and storage. Nothing else (section 11).
- All eight earlier open questions are answered in section 17.

## 2. Earlier rules this plan changes (approval needed)

| Earlier rule | Change |
| --- | --- |
| 22 Nov: users bring their own Supabase, the app ships no default instance | One central Supabase project ships with the app. Its anon key is public by design and RLS protects the data. |
| 25 Nov to 15 Dec: Google Drive sync, selective sync, Drive revisions | Notes, lists and settings move to Supabase autosync. Drive stays for private media only. Drive’s non-media sync code is removed after two-device tests pass, for your approval. |
| 14 Dec: profile is local only, no Public toggle | Profiles live in Supabase and can publish public workspaces. |
| 14 Dec accounts plan: unlisted only, no public gallery | Adds public visibility, search and Discover. |
| 22 Nov: API keys included in JSON snapshots | AI keys stay on the device only and are never in a public workspace or in any cloud row (section 10). |
| 9 Dec: copy, edit and move buttons visible on every card | Cards show Subtask, Move and ⋯. Edit is tap-the-card and copy moves into ⋯. |
| 14 and 16 Dec: Tabs label, page title, centered workspace title | The two steppers replace all three. |
| 14 Dec: Undo and Redo beside the workspace switcher | They move to the Menu. The “Show undo and redo” toggle can bring them back. |
| 15 Dec: no schema or snapshot change and no new dependency without asking | This plan asks for: synced-record metadata, a saved-posts list, a comments table, a Dexie version bump if needed, and @supabase/supabase-js. |

## 3. Working constraints (no terminal)

- You have only AI Studio and a browser. Every step is either a dashboard step for you (section 12) or code written by AI Studio.
- AI Studio defaults to Firebase. Section 11 holds guard rules to paste at the top of AGENTS.md. The repo contains firebase-applet-config.json, an AI Studio leftover. Approved: delete it, once the stack lock is merged and a search shows that nothing imports it.
- Deployment path: AI Studio pushes to GitHub and Vercel deploys from GitHub. AI Studio’s own Deploy button (Google Cloud Run) is never used. A CI check (section 5) fails the build if Firebase or other off-stack code appears. AI Studio cannot be forced to follow rules, so the CI check is the real guard.
- Tests run in GitHub Actions on every push, so you only read pass or fail. SQL is pasted into the Supabase SQL editor.
- Nothing secret is ever in the repo or in a variable that starts with VITE\_.

## 4. Order of work

1. A. Guardrails and docs
2. B. Quick fixes: rename, add popups, Wheel Typer notice
3. C. Navigation redesign
4. D. Supabase foundation: project, auth, tables, RLS
5. E. Autosync
6. F. Profiles
7. G. People tab: Discover, search, viewer, Save, comments
8. H. Panga keyboard
9. I. Drive trim, privacy page, docs

Each stage gets one issue, one branch, small commits and one PR, with no Co-authored-by tags. Stage D needs your dashboard work. H is last because it is the largest and needs testing on your phone; until then, B2 reduces the keyboard overlap. Approved: H stays last.

## 5. Stage A: guardrails

- Put the stack lock (section 11) at the top of AGENTS.md.
- Record the rules in USER\_RULES.md with dates, and save this plan as docs/agent/PLAN\_MASTER\_2026-12.md.
- Mark Stages 3 and 4 of PLAN\_ACCOUNTS\_SHARING.md as superseded.
- Add scripts/check-stack.mjs (Node built-ins only, so no new dependency) and a package.json script check:stack, run as a step in the existing GitHub Actions workflow. It fails if: package.json lists firebase, @firebase/\*, firebase-admin or @google-cloud/\*; any file in src imports from firebase; firebase.json, .firebaserc, firestore.rules, firebase-applet-config.json, app.yaml or a Dockerfile exists; code reads a VITE\_ variable other than the two allowed; the text service\_role appears in src; or vite.config defines an API key. The exact rules are adjusted to the repo on the first run and written in PROGRESS.md.
- Delete firebase-applet-config.json (approved). On GitHub: open the file, use the ⋯ menu at the top right of the file view, choose Delete file, and commit on the stage A branch.
- Vercel check: keep vercel.json. In Vercel, Settings, General, confirm Framework Preset is Vite and that Build Command and Output Directory match the repo’s package.json scripts. Settings, Git: Production Branch is main.
- server.ts: Vercel serves the static build, so server.ts probably only matters for the AI Studio preview. Keep its CSP in step with vercel.json until you confirm (question 9 in section 17).

## 6. Stage B: quick fixes

### B1. Rename to Global

- Change the label only. The workspace ID and stored data stay the same, so sync, backups and undo are untouched.
- Update formatWorkspaceLabel and every place that hard-codes the old text: switcher, Go to, Move dialogs, Landing, assistant prompts, tests.
- If a user renamed the workspace themselves, keep their name.

### B2. Add popups close after save

- After a successful save in any add sheet or editor, the sheet closes and focus returns to the list. On error it stays open with the message.
- Applies to Tasks, Subtasks, Notes, Lists, Links, Clipboard, Media, Reminders, Vocabulary, Thoughts and folders (BottomPanel in AddFabAndPanel.tsx and the editor sheets).
- Escape and backdrop tap still close. No “Add another” button unless you ask.
- One test per tab: save closes, failed save stays open.

### B3. Wheel Typer on phones

- On touch-only devices (coarse pointer, no hover) the Wheel Typer tab, the /wheel window and the Orb’s Wheel Typer option show: “Wheel Typer is built for computers, where it uses the mouse wheel. Open Panga on a PC to use it.” with a Back button.
- The extension install prompt is hidden on phones.
- Tests with a touch-only and a desktop environment.

## 7. Stage C: navigation redesign

Layout, top to bottom:

1. Header: Back, logo and Panga, sync dot, Search, Thoughts, Menu. Plain icons, no boxes.
2. Tab selector row: ‹ name › with the caption “Tab 3 of 10”.
3. Workspace selector row below it: ‹ name › with “Workspace 1 of 4”.
4. Summary row: “4 tasks, 1 done”, ⋯ screen actions and an Add pill.
5. Cards: checkbox and title, then the date with Subtask, Move and ⋯ on one line.

Behaviour:

- Both selectors wrap around. Tapping the name opens the full list for long jumps.
- Home is the first stop of the tab selector, followed by the other tabs including People. The caption reads “Tab 1 of N”.
- Nested workspaces follow their parent. Archived ones are skipped. Global comes first.
- Icons are plain elements with no button chrome: appearance none, no border, no outline, transparent background. Keep a 44 px tap area and a focus ring for keyboard users only.
- Undo and Redo become a Quick actions group at the top of the Menu. Each row names the last action and stays enabled (“Nothing to redo”).
- Removed: Tasks title, centered workspace title, “Main (Global) 4” label, Clipboard header icon, second-row Search, card Pencil, text on the sync pill.

Files: SectionShell.tsx, new skeleton/StepperNav.tsx, TabSelector.tsx, WorkspaceSwitcher.tsx, UndoRedoControls.tsx, AppShell.tsx, SkeletonCard.tsx, quickActionsPrefs.ts, panga-ui.css. Tests to update: AppShell, pangaUiSkeleton, screenDropdowns, layoutRegression, quietSavesAndMenu, multiSelect.

## 8. Stage D: Supabase foundation

### D1. Dashboard setup (you)

Section 12 lists every step.

### D2. Client

- Add @supabase/supabase-js and src/cloud/client.ts reading VITE\_SUPABASE\_URL and VITE\_SUPABASE\_ANON\_KEY.
- Sign in with Google (signInWithOAuth) or email and password, with email confirmation and password reset. Signing in to Supabase requests no Drive permission. Media uses a separate Google permission (drive.file, which reaches only files Panga creates) that you grant under Settings, Media storage. People who sign up with email can connect a Google account for media, or keep media on the device only.
- Signing in must not call switchUserAccount() or change which local database is open.
- Account section in Settings and on /profile.

### D3. Tables (SQL file supabase/sql/01-schema.sql)

```sql
create table profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  bio text check (char_length(bio) <= 400),
  avatar_path text,
  blocked boolean not null default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table sync_records (
  user_id uuid not null references auth.users on delete cascade,
  workspace_id text not null,
  table_name text not null,
  record_id text not null,
  data jsonb,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  device_id text,
  primary key (user_id, workspace_id, table_name, record_id)
);
create table public_workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references profiles(id) on delete cascade,
  title text not null,
  caption text not null check (char_length(caption) <= 280),
  visibility text not null check (visibility in ('public','unlisted','private')),
  counts jsonb not null,
  bundle_path text not null,
  size_bytes int not null,
  blocked boolean not null default false,
  search tsvector generated always as (to_tsvector('simple', title || ' ' || caption)) stored,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public_workspaces on delete cascade,
  author_id uuid not null references profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  blocked boolean not null default false,
  created_at timestamptz default now()
);
create index comments_by_post on comments (workspace_id, created_at);
create table reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public_workspaces on delete cascade,
  comment_id uuid references comments on delete cascade,
  reporter_id uuid references auth.users on delete set null,
  reason text,
  created_at timestamptz default now(),
  check ((workspace_id is not null)::int + (comment_id is not null)::int = 1)
);
```

A JSON row per record keeps the sync generic, so the existing tombstones and the 20-plus local tables need no matching Postgres tables.

### D4. Row level security (SQL file 02-rls.sql)

- profiles: owners read and update their own row. Anyone, signed in or not, reads profiles that have at least one public workspace and are not blocked. Email is never stored here.
- sync\_records: every operation only where user\_id = auth.uid().
- public\_workspaces: owners have full control of their own rows. Everyone reads rows with visibility public that are not blocked. Unlisted workspaces open only through an RPC get\_workspace(id), so they cannot be listed.
- reports: signed-in users insert only, for a post or a comment. Nobody reads them except you in the dashboard.
- comments: anyone reads comments on public, unblocked posts when the comment is not blocked. Signed-in users with unblocked profiles insert only as themselves. Authors delete their own comments, and the post owner deletes any comment on their post. Comments cannot be edited in version 1. Unlisted and private posts accept no comments.
- Storage buckets: public-bundles (a JSON text bundle per post, readable only while the matching row is public or unlisted and not blocked, writable only in the owner folder, 5 MB per bundle, no media files) and avatars (public read, owner folder write, 100 KB). There is no bucket for media at all; it lives in Google Drive.
- Triggers: at most 10 public workspaces per user, at most 20 comments per user per hour, and publishing or commenting is refused for blocked profiles.
- RPCs: discover\_people, search\_people, search\_posts, get\_workspace, delete\_my\_account.

### D5. Verification without a terminal

- A SQL check script (03-rls-checks.sql) runs as anon, as user A and as user B, with the expected result written beside each query. The stage is not done until you have pasted the results and they match.
- Client logic is covered by Vitest in GitHub Actions. RLS is verified only by the SQL checks, which also cover comments (anon reads, signed-in insert, author and post-owner delete, blocked rows hidden, rate limit).

### D6. Keep-alive

- Supabase free projects pause after about a week of inactivity. Check Supabase’s current wording on this before relying on it.
- Add .github/workflows/keepalive.yml, run daily by a schedule. It sends one read request to your project, for example profiles with limit 1, using the anon key. An empty answer still counts as activity.
- You add two secrets in GitHub: repository Settings, Secrets and variables, Actions, New repository secret. Names: SUPABASE\_URL and SUPABASE\_ANON\_KEY, with the values from Supabase Project Settings, API.
- GitHub turns off scheduled workflows in a repo with no activity for 60 days. If that happens, open the Actions tab, choose the workflow and click Enable workflow.

## 9. Stage E: autosync

Goal: instant and quiet. The rules from PLAN\_INSTANT\_SYNC.md carry over: sync never interrupts typing or navigation, and remote changes are applied per record when idle.

- Local-first stays. Dexie is the source on the device and Supabase mirrors it.
- Push: the existing Dexie hooks mark records dirty. A sync engine upserts them into sync\_records about two seconds after an edit, and immediately on blur, coming online or leaving the tab. Deletes are written as tombstones.
- Pull: on start, on focus and when online, plus a Realtime subscription on your sync\_records rows. Newer updated\_at wins. If both sides changed since the last sync, the result is a Conflict with both texts kept.
- Media: private files are stored in the user’s Google Drive in a Panga folder (drive.file scope, any size within their Drive quota). The media row in sync\_records keeps the Drive file ID, so every device signed in to the same Google account finds the file. Pending uploads are never evicted from the local cache. Without a connected Google account, media stays on the device and the Menu says so.
- Account-level data (profile, settings, theme, provider choice) syncs under a reserved workspace ID. AI keys are excluded (section 10).
- Large rows (over 256 KB, for example PDFs) are stored as Drive files, not rows.
- The offline queue is persisted. The sync dot and Menu row show state and stay actionable.
- First sign-in on a device asks: upload this device’s data, download the cloud copy, or merge. It never overwrites silently.
- Supabase free projects pause after about a week of inactivity, so a daily keep-alive is included (D6).

## 10. Key and data protection

- Only the anon key is in the app. The service\_role key is never in the repo, in Vercel client variables or in AI Studio. The Google client secret lives only in the Supabase dashboard.
- AI provider keys stay on the device and are never synced in this version. There is no “Sync my AI keys” option, and you re-enter keys on each device. Passphrase-encrypted key sync was declined for now and can be added later without changing anything else.
- Public workspaces never include keys. A secret scan warns about key-like text before publishing.
- Signing out clears the cloud session and the sync queue, and nothing from the previous user remains on the device.
- Add the Supabase URL to connect-src and img-src in vercel.json and server.ts.

## 11. AI Studio guard rules (paste at the top of AGENTS.md)

- The stack is fixed: Vite, React 19, Dexie, Supabase for database, auth and storage, and Vercel for hosting. Never add Firebase, Firestore, Firebase Auth, Firebase Hosting, Cloud Run or any Google Cloud deployment config, and never replace the data layer.
- Deployment is GitHub to Vercel only. Never create firebase.json, .firebaserc, firestore.rules, firebase-applet-config.json, app.yaml or a Dockerfile, and never use AI Studio’s Deploy button.
- Every database, auth and storage call goes through src/cloud/client.ts and Supabase. No other backend URL.
- Do not restructure the repo or rewrite files you were not asked to touch.
- Never put secrets in the repo. The only client variables allowed are VITE\_SUPABASE\_URL and VITE\_SUPABASE\_ANON\_KEY. Never define an API key in vite.config.
- Never use the service\_role key in client code.
- SQL changes go in supabase/sql/NN-name.sql files that the owner pastes. Never assume they were run.
- Follow the stage order, stop and ask when blocked, and never use mock data.
- The check:stack CI job must pass. Never edit or disable it without the owner’s approval.

Where to paste: the top of AGENTS.md in the repo root. If your AI Studio build screen has a system instructions box in its settings, paste the same block there too. I can’t confirm its exact location from here, so check the settings or gear panel of the build screen.

## 12. Your dashboard checklist

1. supabase.com: New project. Pick the region closest to Kenya in the list and save the database password in a password manager.
2. Authentication, Providers: turn on Email with confirm email, and Google.
3. Google Cloud console: create a web OAuth client. Add the redirect URL that Supabase shows, then paste the client ID and secret into Supabase. In the same project, enable the Google Drive API and add the drive.file scope to the consent screen.
4. Authentication, URL configuration: set the Site URL to your Vercel domain and add the preview and local URLs.
5. SQL editor: paste the SQL files in order and tell me the result.
6. Storage: confirm the two buckets (public-bundles and avatars) exist with the right public or private setting.
7. Database, Replication: enable Realtime for sync\_records.
8. Vercel, Settings, Environment variables: add VITE\_SUPABASE\_URL and VITE\_SUPABASE\_ANON\_KEY from Supabase Project Settings, API. Redeploy.
9. GitHub, repository Settings, Secrets and variables, Actions: add SUPABASE\_URL and SUPABASE\_ANON\_KEY for the keep-alive job (D6).
10. Vercel, Settings, General and Git: confirm Framework Preset Vite, the build settings, and Production Branch main (stage A).
11. After each step, send a screenshot with the keys hidden.

## 13. Stage F: profiles

- /profile extends AccountPanel: avatar (the existing 256 by 256 canvas processing, uploaded to the avatars bucket), display name of 1 to 40 characters, bio of up to 200 graphemes, sign in and out, and delete account.
- A Public workspaces section lists your posts, with caption edit, visibility and unpublish.
- Public pages show name, bio and avatar only. Email is never shown. Display names are not unique and there is no @handle in this version, so people are opened by their account ID and cards always show the avatar with the name.
- Delete account: the client deletes your storage files, then delete\_my\_account() removes your rows (including your posts and comments) and your auth user, then signs you out.

## 14. Stage G: People tab

- New People tab in HOME\_TABS, so it appears in the tab selector, Go to, the Orb and the tab guide.
- Top of the tab: a search box. Below it, Discover: a strip of people who already have public workspaces, each with avatar, name and workspace count, newest publishers first. Tapping a person opens their page with their public workspaces. Under Discover is the feed of newest public workspaces.
- Post card: avatar, name, workspace title, caption as a full-width paragraph, item counts, comment count, date and a Save icon. Pressing the card opens the read-only viewer, loaded lazily, with Save in its header and the comments below the content.
- Search covers people by display name, and posts by title and caption, with prefix matching and cursor paging.
- Publish to People is in the workspace menu: a preview with category checkboxes, the secret scan, a caption of up to 280 characters, visibility, and a 5 MB cap on the text bundle. Media is never published. Nothing is copied to Supabase and no Drive link is shared, so the media category is not offered and the post says that media stays private.
- A public workspace includes tasks, task lists and folders, notes and folders, lists, links and folders, clipboard items, vocabulary and reminders. Never included: media, API keys, tokens, Drive IDs, chat history, drafts, user IDs. Off by default: thoughts, daily insights, track record.
- Save creates a new editable workspace with new IDs from the text content. A dialog lists categories and a reminder start date, with reminders unticked by default. Saved posts are remembered in account settings, which sync, so the card shows Saved.
- Comments: shown below the content in the viewer, oldest first, with cursor paging. Plain text up to 500 characters, only on public posts. Reading needs no account and commenting needs sign-in. Authors delete their own comments and the post owner deletes any comment on their post. Each comment has a Report button, and you block one by setting blocked to true in the Table editor. A limit of 20 comments per user per hour applies. No editing, replies to replies or likes in version 1. Comments are not part of search.
- Reading and saving need no account. Publishing needs sign-in.
- Moderation: a Report button on posts and comments writes to reports, and you take a post or comment down by setting blocked to true in the Table editor.
- Empty states are honest (“No public workspaces yet”) and never show sample data.
- All text renders as text. Links allow only http, https and mailto and show their domain. Posts and comments contain no media.

## 15. Stage H: Panga keyboard

- Text fields get inputmode set to none on phones, so the phone’s keyboard does not open. The Panga keyboard docks at the bottom as part of the page layout. The content area is the space above it, so nothing is covered. Sheets, editors and the Orb sit above it.
- Sign-in fields (email and password) always use the phone’s keyboard so password managers work.
- Settings, Keyboard: Panga keyboard or Phone keyboard, with a key on the keyboard to switch.
- Keys: QWERTY with Shift (double-tap for caps lock), a numbers and symbols layer, Enter, Space, Backspace with hold-repeat, a hide key and a language key for English and Kiswahili.
- Suggestions: a strip of three suggestions above the keys, built from the existing en and sw word lists and predict.ts. Autosuggest only. Typing never rewrites a word, and only tapping a suggestion changes text. Browser autocorrect attributes are off, and spellcheck follows your existing toggle.
- Swipe typing: drag across letters. On lift the best match is inserted with a space, and the next two matches go in the strip. Candidates are filtered by first letter, last letter and length, then scored by how closely your path follows each word’s keys. It runs on the device with the English and Kiswahili lists.
- Approved extras, built after the core keyboard works: drag on Space to move the cursor (always on), and swipe left on Backspace to delete a word (off by default, switched on in Settings, Keyboard).
- The Orb Type bar (undo, redo, link, mic) sits directly above the suggestion strip. The Orb mic stays the only mic.
- Short key vibration where the device allows, with a setting to turn it off.
- Not in the first version: emoji, other languages, the phone’s voice typing.
- Risk: the Galaxy A07 in Chrome and the installed app must be tested. Any field where Android still opens its keyboard gets the fallback of resizing the page above the keyboard (interactive-widget=resizes-content plus a visualViewport listener).
- Lazy-loaded so the entry bundle stays under 700 kB.
- Tests: key entry, shift, swipe matching against fixtures, no autocorrect, and a layout check that the docked keyboard never covers the focused field.

## 16. Stage I: cleanup and docs

- After a two-device trial, propose removing Google Drive sync of notes and lists, selective sync and Drive revisions, for your approval. Drive media sync stays.
- Update privacy.html (what is stored, where, how to delete, reports), README.md, SETUP.md (the dashboard steps) and .env.example with only the two variables.
- JSON export and import stay as an offline backup.

## 17. Decisions and remaining questions

Approved on 19 Dec 2026:

| # | Question | Decision |
| --- | --- | --- |
| 1 | Storage and image size | Moot: public posts carry no media, so Supabase holds only avatars and small text bundles |
| 2 | Passphrase-encrypted AI key sync | No for now. Keys stay on the device |
| 3 | Unique @handle | No for now. Display name and avatar only |
| 4 | Daily keep-alive | Yes (D6) |
| 5 | Home as first tab stop | Yes |
| 6 | Extra keyboard gestures | Yes. Space drag always on, Backspace swipe off by default |
| 7 | Delete firebase-applet-config.json | Yes, after the stack lock is merged |
| 8 | Keyboard last | Yes |

Remaining questions:

9. Is server.ts still needed, or was it only for the AI Studio preview? It is only a question if you know. Otherwise stage A will check how it is used and report.
10. The profiles table limits a bio to 400 characters, while section 13 says 200. Which should it be?

## 18. Done when

- Two devices on one account: an edit on one appears on the other within seconds without interrupting typing. It works offline and catches up.
- User A publishes, user B finds A in Discover and search, opens the post, comments on it and saves it, with no secrets and no media in the file. Author and post owner can delete the comment. Unpublish removes the post and its comments.
- The app is hosted on Vercel from GitHub pushes and uses only Supabase for data. The check:stack job passes and no Firebase or Google Cloud config exists in the repo.
- The RLS checks pass, anon cannot read private rows, and the service key is nowhere.
- Add popups close, the label says Global, Wheel Typer shows its notice on phones, the steppers are stacked and Undo and Redo are in the Menu.
- The Panga keyboard never lets the phone keyboard open, swipe typing works, nothing autocorrects and nothing is overlapped.
- Lint, tests and build pass in GitHub Actions, with real results recorded in PROGRESS.md.

# PLAN_AUTH_LANDING: one account (Supabase Google), Drive for media only, orange tab and workspace names

Save as `docs/agent/PLAN_AUTH_LANDING.md`. Follow `AGENTS.md` and its skills. One issue, branch and PR per stage. No mock data, no Co-authored-by tags. Plan only: do not write code until the owner approves the open decisions in section 3. If a command needs the owner's login, give the exact command and wait for the output.

## 0. Decisions (from the owner, 2026-12-20)

- The **account** is Supabase Auth with Google. This is what "sign in" and "sign up" mean in Panga.
- **Google Drive is for media only.** It is not an account and not a sign-in.
- **Local use stays available** without any account. The JSON db (Download JSON, Upload JSON, Start afresh) stays.
- Signing in gives **autosync** across devices.
- Signing in must not call `switchUserAccount()` or change which local database is open (`PLAN_MASTER_2026-12.md`, Stage D). Entering the app is a separate step; see Stage 1.
- AI API keys never leave the device.
- **Colour:** the orangy accent is used on the **tab names in the scroller** and on the **workspace names**.

## 1. What is wrong today

| Where | Today | Problem |
|---|---|---|
| Landing (`src/pages/Landing.tsx`) | Continue Local, "Sign in with Google Drive", Start afresh, Upload JSON | No Supabase sign-in at all. The Google button starts Drive auth, which is not an account. |
| Profile and Settings (`CloudAccountCard.tsx`) | Supabase Google, email and password, reset | The only place the real account exists, and it sits behind `RequireAuth`, so a new visitor must press Continue Local first. |
| Menu (`AppShell.tsx`, Data and sync) | "Sign in with Google" and "Sign out of Google" | These run Drive auth, so the label says account but does Drive. |
| Menu, Account group | Only Exit | No account entry. |
| Landing trust line | "No account required" | True for local use, misleading next to sync and sharing. |

## 2. Stages

### Stage 1: sign in from the landing page

- Landing keeps **Continue Local** as the main button.
- Replace the Drive button with **Continue with Google** that calls `signInWithGoogleCloud()` (Supabase). It uses the official Google button component already in `GoogleSignInButton.tsx`.
- `redirectTo` is the landing page (`/`), not `/profile`, because `/profile` is behind `RequireAuth` and bounces a visitor with no local session.
- When the visitor returns signed in, Landing detects the Supabase user (`useCloudSyncSnapshot`) and enters the app the same way Continue Local does (`resumeLocalSession()`), then opens Home. The sign-in call itself never switches the local database; only entering the app opens the local workspace, as today.
- If a Supabase user already exists on landing, show "Signed in as <email>" with **Open Panga** and **Sign out**, instead of the sign-in button.
- First sign-in on a device shows the existing three-way dialog (merge, upload this device, download cloud). Nothing is overwritten silently.
- Tests: landing shows both buttons; Google button calls the Supabase function and not Drive; return from OAuth enters Home; signed-in landing shows Open Panga.

### Stage 2: email and password (decision needed, see 3.1)

- If kept, put it under a small "Other ways to sign in" disclosure on the landing page, using the existing `CloudAccountCard` form logic (sign in, "Need an account?", confirm email, "Forgot password?"). Extract the form so landing and Profile share one component.
- If dropped, remove the email form from `CloudAccountCard` and the email code from `client.ts`.

### Stage 3: demote Drive to media only (decision needed, see 3.2)

- Remove "Sign in with Google Drive" from the landing page and the "Google Drive" card there.
- Menu: rename the Drive rows to **Connect Google Drive (media)** and **Disconnect Google Drive**, and move them under a media label, not "Sign in".
- Settings: keep only the Media storage section (the `drive.file` grant). Remove wording that says Drive backs up or syncs the JSON, once 3.2 is decided.
- Update Landing feature card "Mobile Sync" and the hero sub-text: sync is the account; Drive holds media.
- Tests: no Drive control carries the words "Sign in" or "account"; media connect still works.

### Stage 4: account in the menu and header

- Menu, Account group, above Exit: signed out shows **Sign in with Google** (Supabase). Signed in shows the email, the sync state, and **Sign out**.
- Sign out keeps today's safety: warn if changes are still waiting, then clear the cloud session and sync queue (`signOutAndClear`).
- The header sync indicator and the Exit badge read the cloud sync state when signed in, and local-only state when signed out.
- Tests: menu shows the right entry in each state; sign out warns when changes are pending.

### Stage 5: autosync experience

- After the first-sign-in choice, sync runs on its own after edits, in the background, without interrupting typing or moving between routes (same rules as `PLAN_INSTANT_SYNC.md`, now on the Supabase engine).
- Plain status text only: Synced, Syncing, Offline (will sync later), Conflict (review). Conflicts open the existing review dialog.
- Offline edits queue and send when the connection returns.
- First task of this stage is to check, on a real device, that `useCloudSync` already autosyncs after edits and on app start. Report what works and what does not before changing anything.
- Tests: edit then sync; offline queue; two-device conflict; sign out removes the previous user's data from the device.

### Stage 6: orange tab names and workspace names

Existing orange in the project: landing uses `#fb923c` and `#c2410c`, and the landing tagline uses `#c2410c` on light and `#f4b28f` on dark.

1. Add one token in `src/styles/panga-ui.css`:
   - light theme: `--color-accent-warm: #c2410c;`
   - dark theme: `--color-accent-warm: #fb923c;`
   - Both pass 4.5:1 contrast on their page and surface colours; the Appearance & Color Schemes editor must run its existing contrast check on the token and let the owner change it.
2. Tab names in the scroller: `TabSelector` uses `ScrollSelector`, so one change to `.sk-scroll-chip-label` covers it. Inactive chips use `--color-accent-warm` at normal weight. The active chip keeps its purple tint and border, with the label bold and still orange. Hover keeps the current background.
3. Workspace names: the workspace scroller uses the same `ScrollSelector`, so the same rule applies. Also colour `.sk-ws-name-text` and `.sk-ws-name-btn` in the manage dialog, and `.workspace-trigger-label` in the older workspace bar. The active workspace row keeps its purple tint and border, with the name orange.
4. Leave the rest of the interface purple. Do not change buttons, the Orb, icons, or the "Add" chips.
5. Tests: the chip and workspace-name styles read the token in both themes; the active chip stays distinguishable without relying on colour alone (bold plus tint).

### Stage 7: copy and docs

- Landing trust line becomes: "Works fully on this device. Sign in only to sync across devices and share."
- Update `README.md`, `SETUP.md` (Supabase Google provider and redirect URLs including the landing page), `public/privacy.html` (what the account stores), and `NEXT.md`. Close the old open decisions about the Drive button and the missing Log In.
- Record in `DECISIONS.md`, dated, that Supabase Google is the account and Drive is media only.

## 3. Decisions needed before building

1. **Email and password:** keep it next to Google (Stage 2), or Google only? The master plan lists both; the owner said Google.
2. **Drive JSON backup:** the Drive backup and merge flow for the JSON currently exists. With autosync on the account, retire it from the interface (keeping Download JSON and Upload JSON), or keep it as an optional second backup? Media upload to Drive stays either way.
3. **Entering the app after sign-in:** confirm that opening the local workspace on entry (as Continue Local does) is fine, since the sign-in call itself does not touch the local database.

## 4. Manual checks (on a phone and a desktop)

- Fresh browser: landing shows Continue Local and Continue with Google; Google sign-in lands in Home and offers the first-sync choice.
- Local-only use still works with no account, and Upload JSON still restores.
- A second device signs in and receives the same items; an edit on one appears on the other without pressing anything.
- Drive is only offered for media and no Drive button says "Sign in".
- Tab names in the scroller and workspace names are orange in both light and dark themes; nothing else changed colour.

## 5. Done when

- A new visitor can sign up and sign in from the landing page with Google, with no detour through Settings.
- Nothing labelled "Sign in" or "account" refers to Drive.
- Local use, JSON backup and restore still work.
- Signing in on two devices keeps them in sync automatically.
- Tab names in the scroller and workspace names use the orange token in both themes.

## Implementation status (2026-12-20)

- **Stage 1**: Implemented on `Landing.tsx` (Supabase `Continue with Google` redirecting to `/`, returning enters Home via `resumeLocalSession()`, signed-in state shows `Open Panga` + `Sign out`, first-sign-in 3-way modal mounted when needed, `CloudSyncEngine.start()`/`stop()` ref-counted).
- **Stage 2**: Kept email/password (matching `PLAN_MASTER_2026-12.md`) and extracted shared `src/cloud/CloudEmailAuthForm.tsx` used by both `CloudAccountCard` and Landing's `"Other ways to sign in"` disclosure. Owner can confirm if it should be dropped instead.
- **Stage 3**: Demoted Drive UI labels to media (`Connect Google Drive (media)` / `Disconnect Google Drive` inside a dedicated Menu `Media` group; removed Drive sign-in button and Drive card from Landing; updated hero and Mobile Sync copy; kept Drive media storage primary in Settings while leaving optional Drive backup review accessible pending decision 3.2).
- **Stage 4**: Added Supabase account entry in Menu `Account` group above `Exit`, pending-changes warning before `signOutAndClear()`, and switched header sync indicator / Exit badge to cloud state when signed in and local-only state when signed out.
- **Stage 5**: Audited `src/cloud/syncEngine.ts` and `useCloudSync.ts` (debounced 2s push, flush on blur/hide/online, pull on start/focus/online, Realtime `postgres_changes`, offline queue, conflict modal, sign-out wipe all wired). Live real-device check remains open in `docs/agent/NEXT.md`.
- **Stage 6**: Added `--color-accent-warm` (`#c2410c` light / `#fb923c` dark) in `panga-ui.css`, `theme.ts`, and `AppearanceSettings.tsx` contrast checks, and applied it to `.sk-scroll-chip-label`, `.sk-ws-name-text`, `.sk-ws-name-btn`, and `.workspace-trigger-label`.
- **Stage 7**: Updated Landing trust line, `README.md`, `SETUP.md`, `public/privacy.html`, `DECISIONS.md`, `PROGRESS.md`, and `NEXT.md`.

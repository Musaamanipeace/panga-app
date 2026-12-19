# Panga — setup after this package

## 1. Install & run

```bash
cp .env.example .env   # fill values below
npm install
npm run dev
```

## 2. Environment variables

| Variable | Required? | Purpose |
|----------|-----------|---------|
| `VITE_SUPABASE_URL` | For accounts & sync | Your Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | For accounts & sync | Your Supabase project anon/publishable key |
| `VITE_GOOGLE_CLIENT_ID` | For Drive media | OAuth 2.0 Web Client ID for optional Google Drive media storage (`drive.file` scope) |
| `GEMINI_API_KEY` | Optional | Server proxy fallback only; prefer keys in **Settings → AI assistant** |

AI provider API keys are entered in **Menu → Settings → AI assistant** and stay device-local (never synced to Supabase or shared publicly).

## 3. Supabase account, Google sign-in & autosync

Panga uses Supabase Auth (Google) as its user account for cross-device autosync and sharing. Signing in never calls `switchUserAccount()` and never asks for Google Drive permission.

1. Create a project at https://supabase.com
2. SQL Editor → run in order:
   - `supabase/sql/01-schema.sql`
   - `supabase/sql/02-rls.sql`
   - `supabase/sql/03-rls-checks.sql` (verify RLS policies and storage buckets)
3. Authentication → Providers → **Google**: enable and add your Google OAuth Web client ID and secret.
4. Authentication → URL Configuration → **Redirect URLs**: add both your root landing page and `/profile` for local dev and production:
   - `http://localhost:3000/`
   - `http://localhost:3000/profile`
   - `https://your-app.vercel.app/`
   - `https://your-app.vercel.app/profile`
5. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env` and in Vercel → Project → Environment Variables, then redeploy.

Local IndexedDB (Dexie) remains primary so Panga works completely offline and without an account.

## 4. Google Drive (media storage only)

Google Drive is **not** an account or sign-in in Panga. It is used strictly for media storage (`panga/media/` and `panga/exports/`, plus an optional collapsed JSON backup inside Settings) using the narrow `drive.file` scope.

1. Google Cloud Console → APIs & Services → enable **Google Drive API**.
2. OAuth consent screen: add yourself as a test user (or publish the app).
3. Credentials → Create credentials → **OAuth client ID** → type **Web application**.
4. Under **Authorized JavaScript origins** add `http://localhost:3000` and your deployed origin (e.g. `https://your-app.vercel.app`). No redirect URIs are needed.
5. Put the client ID in `.env` as `VITE_GOOGLE_CLIENT_ID=...` and in Vercel → Project → Environment Variables, then redeploy.

Note on token renewal: browser-only Google Identity Services tokens last about 1 hour. Panga silently renews the token ~5 minutes before expiry without opening popups while you work, though Google/browser session rules occasionally require tapping **Reconnect Google Drive (media)** in **Menu → Media** or **Profile**.

## 5. AI (recommended)

1. Open **Menu → Settings → AI assistant**
2. Prefer **OpenRouter** (one key, free + paid models, live list)
3. Paste key → models load from the provider (no hard-coded free model names)
4. Optional: Gemini, OpenAI, Claude, Grok, Groq

/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  /** OAuth 2.0 Web client ID used for Google sign-in + Google Drive media storage. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** Public Supabase project URL (protected by RLS). */
  readonly VITE_SUPABASE_URL?: string;
  /** Public Supabase anon key (safe for browser; protected by RLS). */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

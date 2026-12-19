// Single client-side boundary for all Supabase auth, database, and storage calls.
// Reads only the public VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY variables.
// Never calls switchUserAccount() and never requests Google Drive scopes on sign-in.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? "").trim();
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();

function isAllowedSupabaseUrl(raw: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:") return true;
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

export type CloudConfigProblem = "missing-url" | "invalid-url" | "missing-key";

export function getCloudConfigProblem(): CloudConfigProblem | null {
  if (!SUPABASE_URL) return "missing-url";
  if (!isAllowedSupabaseUrl(SUPABASE_URL)) return "invalid-url";
  if (!SUPABASE_ANON_KEY) return "missing-key";
  return null;
}

export function getCloudConfigProblemMessage(
  problem: CloudConfigProblem | null = getCloudConfigProblem(),
): string | null {
  if (problem === "missing-url") {
    return "Account sign-in is not configured: VITE_SUPABASE_URL is missing";
  }
  if (problem === "invalid-url") {
    return "Account sign-in is not configured: VITE_SUPABASE_URL is not a valid https address";
  }
  if (problem === "missing-key") {
    return "Account sign-in is not configured: VITE_SUPABASE_ANON_KEY is missing";
  }
  return null;
}

export function isCloudConfigured(): boolean {
  return getCloudConfigProblem() === null;
}

let cachedClient: SupabaseClient | null = null;

/**
 * Returns the shared Supabase client when configured, or null when env variables
 * are not set. Never falls back to mock data or a different backend.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!isCloudConfigured()) return null;
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return cachedClient;
}

export function requireSupabaseClient(): SupabaseClient {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      "Cloud sync is not configured yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your environment.",
    );
  }
  return client;
}

/**
 * Sign in with Google via Supabase Auth.
 * Requests no Google Drive permission (media uses a separate drive.file grant in Settings).
 * Never calls switchUserAccount().
 */
export async function signInWithGoogleCloud(redirectTo?: string) {
  const client = requireSupabaseClient();
  return client.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: redirectTo ?? (typeof window !== "undefined" ? `${window.location.origin}/` : undefined),
    },
  });
}

export async function signInWithEmailCloud(email: string, password: string) {
  const client = requireSupabaseClient();
  return client.auth.signInWithPassword({ email: email.trim(), password });
}

export async function signUpWithEmailCloud(email: string, password: string, redirectTo?: string) {
  const client = requireSupabaseClient();
  return client.auth.signUp({
    email: email.trim(),
    password,
    options: {
      emailRedirectTo: redirectTo ?? (typeof window !== "undefined" ? `${window.location.origin}/` : undefined),
    },
  });
}

export async function requestPasswordResetCloud(email: string, redirectTo?: string) {
  const client = requireSupabaseClient();
  return client.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: redirectTo ?? (typeof window !== "undefined" ? `${window.location.origin}/` : undefined),
  });
}

export async function signOutCloud() {
  const client = getSupabaseClient();
  if (!client) return { error: null };
  return client.auth.signOut();
}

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
  if (!problem) return null;
  if (typeof console !== "undefined" && typeof console.warn === "function") {
    console.warn("[Panga] Cloud config unavailable:", problem);
  }
  return "Account sign-in isn't set up in this build yet. Your work stays safe on this device. Keep using Panga locally, or back up with Download JSON in Settings.";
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
    const problem = getCloudConfigProblem();
    throw new Error(
      getCloudConfigProblemMessage(problem) ??
        "Account sync isn't set up in this build yet. Your work stays safe on this device. Keep using Panga locally, or back up with Download JSON in Settings.",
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

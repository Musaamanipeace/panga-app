import { describe, expect, it } from "vitest";
import { getSupabaseClient, isCloudConfigured, requireSupabaseClient } from "../client";

describe("Supabase cloud client boundary (Stage D)", () => {
  it("reports unconfigured, returns null client, and throws explicit error when env vars are unset", () => {
    // In this repo/sandbox environment VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are not set.
    expect(isCloudConfigured()).toBe(false);
    expect(getSupabaseClient()).toBeNull();
    expect(() => requireSupabaseClient()).toThrow(/VITE_SUPABASE_URL/);
    expect(() => requireSupabaseClient()).toThrow(/VITE_SUPABASE_ANON_KEY/);
  });
});

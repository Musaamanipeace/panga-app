import { afterEach, describe, expect, it, vi } from "vitest";
import { getSupabaseClient, isCloudConfigured, requireSupabaseClient } from "../client";

async function loadClientWithEnv(env: { url?: string; key?: string }) {
  vi.resetModules();
  vi.stubEnv("VITE_SUPABASE_URL", env.url ?? "");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", env.key ?? "");
  return import("../client");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("Supabase cloud client boundary (Stage D)", () => {
  it("reports unconfigured, returns null client, and throws explicit error when env vars are unset", () => {
    // In this repo/sandbox environment VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are not set.
    expect(isCloudConfigured()).toBe(false);
    expect(getSupabaseClient()).toBeNull();
    expect(() => requireSupabaseClient()).toThrow(/VITE_SUPABASE_URL/);
    expect(() => requireSupabaseClient()).toThrow(/VITE_SUPABASE_ANON_KEY/);
  });

  it("reports missing-url when VITE_SUPABASE_URL is empty without exposing values", async () => {
    const client = await loadClientWithEnv({ url: "   ", key: "secret-anon-key-value" });
    expect(client.getCloudConfigProblem()).toBe("missing-url");
    expect(client.isCloudConfigured()).toBe(false);
    const msg = client.getCloudConfigProblemMessage();
    expect(msg).toBe("Account sign-in is not configured: VITE_SUPABASE_URL is missing");
    expect(msg).not.toContain("secret-anon-key-value");
  });

  it("reports invalid-url when VITE_SUPABASE_URL is not a valid https address without exposing it", async () => {
    const badUrl = "http://insecure-host.example.com/private";
    const client = await loadClientWithEnv({ url: badUrl, key: "secret-anon-key-value" });
    expect(client.getCloudConfigProblem()).toBe("invalid-url");
    expect(client.isCloudConfigured()).toBe(false);
    const msg = client.getCloudConfigProblemMessage();
    expect(msg).toBe("Account sign-in is not configured: VITE_SUPABASE_URL is not a valid https address");
    expect(msg).not.toContain(badUrl);
    expect(msg).not.toContain("insecure-host");
    expect(msg).not.toContain("secret-anon-key-value");
  });

  it("reports missing-key when URL is valid but VITE_SUPABASE_ANON_KEY is empty without exposing URL", async () => {
    const url = "https://example-proj.supabase.co";
    const client = await loadClientWithEnv({ url, key: "   " });
    expect(client.getCloudConfigProblem()).toBe("missing-key");
    expect(client.isCloudConfigured()).toBe(false);
    const msg = client.getCloudConfigProblemMessage();
    expect(msg).toBe("Account sign-in is not configured: VITE_SUPABASE_ANON_KEY is missing");
    expect(msg).not.toContain("example-proj");
  });

  it("returns null problem when both URL and key are valid", async () => {
    const client = await loadClientWithEnv({
      url: "https://example-proj.supabase.co",
      key: "public-anon-key",
    });
    expect(client.getCloudConfigProblem()).toBeNull();
    expect(client.isCloudConfigured()).toBe(true);
    expect(client.getCloudConfigProblemMessage()).toBeNull();
  });
});

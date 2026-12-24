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
  it("reports unconfigured, returns null client, and throws plain-English error without env var names", () => {
    // In this repo/sandbox environment VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are not set.
    expect(isCloudConfigured()).toBe(false);
    expect(getSupabaseClient()).toBeNull();
    let message = "";
    try {
      requireSupabaseClient();
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain("Account sign-in isn't set up in this build yet.");
    expect(message).toContain("Your work stays safe on this device.");
    expect(message).not.toMatch(/VITE_[A-Z0-9_]+/);
    expect(message.toLowerCase()).not.toContain("supabase");
  });

  it("reports missing-url when VITE_SUPABASE_URL is empty without exposing env names or values", async () => {
    const client = await loadClientWithEnv({ url: "   ", key: "secret-anon-key-value" });
    expect(client.getCloudConfigProblem()).toBe("missing-url");
    expect(client.isCloudConfigured()).toBe(false);
    const msg = client.getCloudConfigProblemMessage();
    expect(msg).toContain("Account sign-in isn't set up in this build yet.");
    expect(msg).not.toMatch(/VITE_[A-Z0-9_]+/);
    expect(msg).not.toContain("secret-anon-key-value");
  });

  it("reports invalid-url when VITE_SUPABASE_URL is not a valid https address without exposing it", async () => {
    const badUrl = "http://insecure-host.example.com/private";
    const client = await loadClientWithEnv({ url: badUrl, key: "secret-anon-key-value" });
    expect(client.getCloudConfigProblem()).toBe("invalid-url");
    expect(client.isCloudConfigured()).toBe(false);
    const msg = client.getCloudConfigProblemMessage();
    expect(msg).toContain("Account sign-in isn't set up in this build yet.");
    expect(msg).not.toMatch(/VITE_[A-Z0-9_]+/);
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
    expect(msg).toContain("Account sign-in isn't set up in this build yet.");
    expect(msg).not.toMatch(/VITE_[A-Z0-9_]+/);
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

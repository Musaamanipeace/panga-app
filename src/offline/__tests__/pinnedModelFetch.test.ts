import { describe, expect, it, vi } from "vitest";
import { createCacheOnlyFetch, pinModelRevision } from "../pinnedModelFetch";

describe("offline model lookup", () => {
  it("writes the pinned commit into the URL template so main is never used", () => {
    const env = { remoteHost: "https://mirror.example/", remotePathTemplate: "" };
    pinModelRevision(env, "abc123");
    expect(env.remoteHost).toBe("https://huggingface.co/");
    expect(env.remotePathTemplate).toBe("{model}/resolve/abc123/");
    pinModelRevision(env, undefined);
    expect(env.remotePathTemplate).toBe("{model}/resolve/{revision}/");
  });

  it("answers 404 for uncached remote files and only fetches same-origin ones", async () => {
    const native = vi.fn(async () => new Response("ok"));
    const fetcher = createCacheOnlyFetch(native as unknown as typeof fetch, "https://app.example");
    expect((await fetcher("https://huggingface.co/a/b/resolve/x/config.json")).status).toBe(404);
    expect((await fetcher("https://app.example.evil.com/x")).status).toBe(404);
    expect(native).not.toHaveBeenCalled();
    await fetcher("/ort/a.wasm");
    await fetcher("https://app.example/ort/a.mjs");
    expect(native).toHaveBeenCalledTimes(2);
  });
});

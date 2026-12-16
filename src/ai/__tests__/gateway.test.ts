import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../data/db";
import {
  clearAccountSettings,
  setCrossProviderFallbackEnabled,
} from "../../data/accountSettings";
import {
  setAIApiKey,
  setAIModel,
  setAIProvider,
} from "../../data/settings";
import { chatCompletion } from "../chat";
import {
  ChatHttpError,
  clearAiStatsForTests,
  getActiveAiCooldowns,
  getTodayAiUsage,
  resolveTaskProfile,
} from "../gateway";
import {
  ModelNotFoundError,
  clearResolvedModelCache,
} from "../providers";

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

beforeEach(() => {
  localStorage.clear();
  clearAiStatsForTests();
  clearResolvedModelCache();
  clearAccountSettings();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  clearAiStatsForTests();
  clearResolvedModelCache();
  clearAccountSettings();
  await db.settings.clear();
  localStorage.clear();
});

describe("AI Gateway", () => {
  it("resolves task profiles with bounded maxOutputTokens, timeouts, and priorities", () => {
    expect(resolveTaskProfile([{ role: "user", content: "hi" }], { task: "assistant" })).toMatchObject({
      task: "assistant",
      maxOutputTokens: 1200,
      timeoutMs: 45_000,
      priority: "user",
      allowRetry: true,
      cacheMode: "none",
    });

    expect(
      resolveTaskProfile([{ role: "user", content: "x".repeat(20) }], {
        task: "proofread",
        inputTokens: 100,
        cacheKey: "p1",
      })
    ).toMatchObject({
      task: "proofread",
      maxOutputTokens: 256,
      timeoutMs: 45_000,
      cacheMode: "memory",
    });

    expect(
      resolveTaskProfile([{ role: "user", content: "x" }], {
        task: "proofread",
        inputTokens: 3000,
      }).maxOutputTokens
    ).toBe(4000);

    expect(resolveTaskProfile([{ role: "user", content: "ephemeral" }], { task: "define" })).toMatchObject({
      task: "define",
      maxOutputTokens: 600,
      timeoutMs: 20_000,
      cacheMode: "localStorage",
    });

    expect(
      resolveTaskProfile([{ role: "user", content: "digest" }], {
        task: "insights",
        background: true,
        cacheKey: "d1",
      })
    ).toMatchObject({
      task: "insights",
      maxOutputTokens: 900,
      timeoutMs: 60_000,
      priority: "background",
      allowRetry: false,
      cacheMode: "memory",
    });
  });

  it("defaults Groq to openai/gpt-oss-20b with reasoning_effort=low and Gemini to thinkingLevel=LOW", async () => {
    await setAIProvider("groq");
    await setAIApiKey("groq", "gsk-test");
    await setAIApiKey("gemini", "AIza-test");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("api.groq.com/openai/v1/models")) {
        return jsonResponse({
          data: [
            { id: "llama-3.1-8b-instant" },
            { id: "openai/gpt-oss-20b" },
            { id: "openai/gpt-oss-120b" },
          ],
        });
      }
      if (url.includes("api.groq.com/openai/v1/chat/completions")) {
        const body = JSON.parse(String(init?.body));
        expect(body.model).toBe("openai/gpt-oss-20b");
        expect(body.max_tokens).toBe(1200);
        expect(body.reasoning_effort).toBe("low");
        return jsonResponse({
          choices: [{ message: { content: "Groq ok" } }],
          usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
        });
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        const body = JSON.parse(String(init?.body));
        expect(body.generationConfig.maxOutputTokens).toBe(900);
        expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
        return jsonResponse({
          candidates: [{ content: { parts: [{ text: "Gemini ok" }] } }],
          usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 15, totalTokenCount: 40 },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const groqRes = await chatCompletion([{ role: "user", content: "Hello" }], { task: "assistant" });
    expect(groqRes.model).toBe("openai/gpt-oss-20b");
    expect(groqRes.text).toBe("Groq ok");

    await setAIProvider("gemini");
    const gemRes = await chatCompletion([{ role: "user", content: "Analyze" }], { task: "greengo" });
    expect(gemRes.text).toBe("Gemini ok");
    expect(fetchSpy).toHaveBeenCalled();

    const usage = getTodayAiUsage();
    expect(usage).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: "groq",
          model: "openai/gpt-oss-20b",
          requests: 1,
          inputTokens: 40,
          outputTokens: 10,
          totalTokens: 50,
        }),
        expect.objectContaining({
          provider: "gemini",
          model: "gemini-3.1-flash-lite",
          requests: 1,
          totalTokens: 40,
        }),
      ])
    );
  });

  it("serializes queue with concurrency=1 and runs user priority ahead of background", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-test");

    const order: string[] = [];
    let releaseFirst: (() => void) | null = null;
    let callCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      callCount++;
      const body = JSON.parse(String(init?.body));
      const tag = body.messages[0].content as string;
      order.push(`start:${tag}`);
      if (callCount === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      order.push(`end:${tag}`);
      return jsonResponse({ choices: [{ message: { content: `ok:${tag}` } }] });
    });

    const p1 = chatCompletion([{ role: "user", content: "first-user" }], { task: "assistant" });
    const pBg = chatCompletion([{ role: "user", content: "bg-insights" }], {
      task: "insights",
      background: true,
    });
    const p2 = chatCompletion([{ role: "user", content: "second-user" }], { task: "assistant" });

    await vi.waitFor(() => {
      expect(order).toEqual(["start:first-user"]);
    });

    releaseFirst!();
    const [r1, rBg, r2] = await Promise.all([p1, pBg, p2]);
    expect(r1.text).toBe("ok:first-user");
    expect(r2.text).toBe("ok:second-user");
    expect(rBg.text).toBe("ok:bg-insights");
    expect(order).toEqual([
      "start:first-user",
      "end:first-user",
      "start:second-user",
      "end:second-user",
      "start:bg-insights",
      "end:bg-insights",
    ]);
  });

  it("deduplicates identical in-flight requests and caches define permanently", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-test");

    let release: (() => void) | null = null;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (!release) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return jsonResponse({ choices: [{ message: { content: "concise definition" } }] });
    });

    const pA = chatCompletion([{ role: "user", content: "define testword" }], {
      task: "define",
      cacheKey: "testword",
    });
    const pB = chatCompletion([{ role: "user", content: "define testword" }], {
      task: "define",
      cacheKey: "testword",
    });

    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(release).not.toBeNull();
    });
    release!();

    const [a, b] = await Promise.all([pA, pB]);
    expect(a.text).toBe("concise definition");
    expect(b.text).toBe("concise definition");

    // Calling again hits persistent localStorage define cache without fetch
    const c = await chatCompletion([{ role: "user", content: "define testword" }], {
      task: "define",
      cacheKey: "testword",
    });
    expect(c.text).toBe("concise definition");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("does not cache replies failing validate and deletes invalid cached entries before re-requesting", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-test");

    const validateJson = (text: string) => {
      try {
        const parsed = JSON.parse(text) as { meaning?: string };
        return typeof parsed.meaning === "string" && parsed.meaning.trim().length > 0;
      } catch {
        return false;
      }
    };

    // E.1: Cut-off reply is NOT cached in panga.ai.define_cache.v1
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({ choices: [{ message: { content: '{"word":"adversary","meaning":"One that' } }] })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          choices: [{ message: { content: '{"word":"adversary","meaning":"An opponent in conflict."}' } }],
        })
      );

    const badRes = await chatCompletion([{ role: "user", content: "define adversary" }], {
      task: "define",
      cacheKey: "adversary::",
      validate: validateJson,
    });
    expect(badRes.text).toContain("One that");
    expect(localStorage.getItem("panga.ai.define_cache.v1")).toBeNull();

    // E.2: Bad entry previously stuck in cache is deleted and replaced by a good one
    localStorage.setItem(
      "panga.ai.define_cache.v1",
      JSON.stringify({
        "define:adversary::": {
          res: {
            text: '{"word":"adversary","meaning":"broken',
            provider: "openai",
            model: "gpt-4o-mini",
          },
          ts: Date.now(),
        },
      })
    );

    const goodRes = await chatCompletion([{ role: "user", content: "define adversary" }], {
      task: "define",
      cacheKey: "adversary::",
      validate: validateJson,
    });
    expect(goodRes.text).toContain("An opponent in conflict.");
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Subsequent call uses the replaced valid cache entry with no extra fetch
    const cachedGood = await chatCompletion([{ role: "user", content: "define adversary" }], {
      task: "define",
      cacheKey: "adversary::",
      validate: validateJson,
    });
    expect(cachedGood.text).toBe(goodRes.text);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("counts down and retries once on short minute 429", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-test");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

    let attempt = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      attempt++;
      if (attempt === 1) {
        return jsonResponse({ error: "Rate limited" }, 429, { "Retry-After": "2" });
      }
      return jsonResponse({ choices: [{ message: { content: "Recovered after 429" } }] });
    });

    const ticks: number[] = [];
    const promise = chatCompletion([{ role: "user", content: "Hi" }], {
      task: "assistant",
      onCountdown: (sec) => ticks.push(sec),
    });

    await vi.advanceTimersByTimeAsync(2500);
    const res = await promise;
    expect(res.text).toBe("Recovered after 429");
    expect(ticks).toEqual([2, 1]);
    expect(attempt).toBe(2);
  });

  it("records daily 429 cooldown and skips sleeping; tries fallback model in Auto mode", async () => {
    await setAIProvider("groq");
    await setAIApiKey("groq", "gsk-test");

    const chatModelsTried: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/models")) {
        return jsonResponse({
          data: [{ id: "openai/gpt-oss-20b" }, { id: "openai/gpt-oss-120b" }],
        });
      }
      const body = JSON.parse(String(init?.body));
      chatModelsTried.push(body.model);
      if (body.model === "openai/gpt-oss-20b") {
        return jsonResponse(
          { error: { message: "Requests per day (RPD) limit reached" } },
          429,
          { "Retry-After": "3600" }
        );
      }
      return jsonResponse({ choices: [{ message: { content: "120b succeeded" } }] });
    });

    const res = await chatCompletion([{ role: "user", content: "Hi" }], { task: "assistant" });
    expect(res.model).toBe("openai/gpt-oss-120b");
    expect(chatModelsTried).toEqual(["openai/gpt-oss-20b", "openai/gpt-oss-120b"]);
    const cooldowns = getActiveAiCooldowns();
    expect(cooldowns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: "groq",
          model: "openai/gpt-oss-20b",
          kind: "daily",
        }),
      ])
    );
  });

  it("trims context once on 413 or token-limit 400 and retries with smaller payload", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-test");

    const seenLengths: number[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const len = JSON.stringify(body.messages).length + String(body.system ?? "").length;
      seenLengths.push(len);
      if (seenLengths.length === 1) {
        return new Response("Payload too large", { status: 413 });
      }
      return jsonResponse({ choices: [{ message: { content: "Trimmed ok" } }] });
    });

    const res = await chatCompletion(
      [
        { role: "user", content: "oldest message ".repeat(40) },
        { role: "assistant", content: "reply ".repeat(40) },
        { role: "user", content: "latest question" },
      ],
      {
        task: "assistant",
        system: "S".repeat(2000),
      }
    );

    expect(res.text).toBe("Trimmed ok");
    expect(seenLengths).toHaveLength(2);
    expect(seenLengths[1]).toBeLessThan(seenLengths[0]);
  });

  it("retries 503 once after 2-4s jitter", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-test");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

    let calls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      calls++;
      if (calls === 1) {
        return new Response("Upstream overloaded", { status: 503 });
      }
      return jsonResponse({ choices: [{ message: { content: "Recovered 503" } }] });
    });

    const p = chatCompletion([{ role: "user", content: "Hi" }], { task: "assistant" });
    await vi.advanceTimersByTimeAsync(4500);
    const res = await p;
    expect(res.text).toBe("Recovered 503");
    expect(calls).toBe(2);
  });

  it("handles 404 model_not_found differently in Auto vs explicit saved model", async () => {
    await setAIProvider("gemini");
    await setAIApiKey("gemini", "AIza-test");

    // 1) Auto mode: clears cache and picks next preset model
    let gemCall = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      gemCall++;
      if (url.includes("gemini-3.1-flash-lite:generateContent")) {
        return jsonResponse({ error: { message: "model not found" } }, 404);
      }
      return jsonResponse({
        candidates: [{ content: { parts: [{ text: "Fallback gemini worked" }] } }],
      });
    });

    const autoRes = await chatCompletion([{ role: "user", content: "Hello" }], { task: "assistant" });
    expect(autoRes.text).toBe("Fallback gemini worked");
    expect(autoRes.model).toBe("gemini-4-hydrogen");
    expect(gemCall).toBe(2);

    // 2) Explicit model: throws ModelNotFoundError(isExplicitModel=true) immediately with no retry
    await setAIModel("gemini", "gemini-removed-model");
    const explicitFetch = vi.spyOn(globalThis, "fetch");
    explicitFetch.mockClear();
    explicitFetch.mockResolvedValue(
      jsonResponse({ error: { message: "model does not exist" } }, 404)
    );

    await expect(
      chatCompletion([{ role: "user", content: "Hello" }], { task: "assistant" })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ModelNotFoundError &&
        err.isExplicitModel === true &&
        err.settingsPath === "/settings?section=ai"
    );
    expect(explicitFetch).toHaveBeenCalledTimes(1);
  });

  it("stops immediately on 401/403, never retries timeouts, and never retries background tasks", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-bad");

    const authSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("Unauthorized", { status: 401 }));
    await expect(
      chatCompletion([{ role: "user", content: "Hi" }], { task: "assistant" })
    ).rejects.toBeInstanceOf(ChatHttpError);
    expect(authSpy).toHaveBeenCalledTimes(1);

    // Background task never retries on 429
    const bgSpy = vi.spyOn(globalThis, "fetch");
    bgSpy.mockClear();
    bgSpy.mockResolvedValue(jsonResponse({ error: "Busy" }, 429, { "Retry-After": "2" }));
    await expect(
      chatCompletion([{ role: "user", content: "Daily digest" }], {
        task: "insights",
        background: true,
      })
    ).rejects.toThrow();
    expect(bgSpy).toHaveBeenCalledTimes(1);

    // Timeout does not auto-retry
    clearAiStatsForTests();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const timeoutSpy = vi.spyOn(globalThis, "fetch");
    timeoutSpy.mockClear();
    timeoutSpy.mockImplementation((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });
    let caught: unknown = null;
    const tPromise = chatCompletion([{ role: "user", content: "Define x" }], {
      task: "define",
      timeoutMs: 100,
    }).catch((err) => {
      caught = err;
    });
    await vi.advanceTimersByTimeAsync(200);
    await tPromise;
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/timed out/i);
    expect(timeoutSpy).toHaveBeenCalledTimes(1);
  });

  it("gates fallback to other saved keys behind crossProviderFallbackEnabled", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-openai");
    await setAIApiKey("gemini", "AIza-gemini");
    await setAIModel("openai", "gpt-4o-mini");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("api.openai.com")) {
        return jsonResponse({ error: "Rate limited" }, 429, { "Retry-After": "60" });
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        return jsonResponse({
          candidates: [{ content: { parts: [{ text: "Gemini rescued" }] } }],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    // Disabled by default: must NOT jump to Gemini
    await expect(
      chatCompletion([{ role: "user", content: "Hi" }], { task: "assistant" })
    ).rejects.toThrow();

    // Enabled: falls back to Gemini cleanly
    clearAiStatsForTests();
    setCrossProviderFallbackEnabled(true);
    const res = await chatCompletion([{ role: "user", content: "Hi" }], { task: "assistant" });
    expect(res.provider).toBe("gemini");
    expect(res.text).toBe("Gemini rescued");
  });
});

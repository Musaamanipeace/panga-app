import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../../data/db";
import { setAIApiKey, setAIProvider } from "../../data/settings";
import { chatCompletion } from "../chat";
import { clearResolvedModelCache } from "../providers";

afterEach(async () => {
  vi.restoreAllMocks();
  clearResolvedModelCache();
  await db.settings.clear();
  localStorage.clear(); // BYOK keys are account-level and live outside the settings table
});

describe("chatCompletion with API key only", () => {
  it("resolves a free live model for openrouter when no model is selected", async () => {
    await setAIProvider("openrouter");
    await setAIApiKey("openrouter", "sk-or-test");

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              { id: "meta-llama/llama-3.3-70b-instruct:free", name: "Llama 3.3 70B (free)" },
              { id: "openai/gpt-4o", name: "GPT-4o" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "Hello back" } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const res = await chatCompletion([{ role: "user", content: "Hi" }]);
    expect(res).toEqual({
      text: "Hello back",
      provider: "openrouter",
      model: "meta-llama/llama-3.3-70b-instruct:free",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to a sensible default model when only an OpenAI API key is set", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-openai-test");

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ choices: [{ message: { content: "Done" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const res = await chatCompletion([{ role: "user", content: "Test" }]);
    expect(res).toEqual({
      text: "Done",
      provider: "openai",
      model: "gpt-4o-mini",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.model).toBe("gpt-4o-mini");
  });

  it("throws when no provider has an API key", async () => {
    await setAIProvider("gemini");
    await expect(chatCompletion([{ role: "user", content: "Hi" }])).rejects.toThrow(
      /No API key for Google Gemini/
    );
  });

  it("falls back to another configured provider when active provider has no key", async () => {
    await setAIProvider("openrouter");
    await setAIApiKey("openai", "sk-openai-only");

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ choices: [{ message: { content: "Fallback worked" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const res = await chatCompletion([{ role: "user", content: "Hi" }]);
    expect(res).toEqual({
      text: "Fallback worked",
      provider: "openai",
      model: "gpt-4o-mini",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("skips toolcall-only models (e.g. ScaleDown) and prefers openrouter/free when available", async () => {
    await setAIProvider("openrouter");
    await setAIApiKey("openrouter", "sk-or-test");

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              { id: "scaledown/toolcall-model:free", name: "ScaleDown Toolcall (free)" },
              { id: "openrouter/free", name: "Free Models Router" },
              { id: "meta-llama/llama-3.3-70b-instruct:free", name: "Llama 3.3 70B (free)" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "Routed cleanly" } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const res = await chatCompletion([{ role: "user", content: "Hi" }]);
    expect(res).toEqual({
      text: "Routed cleanly",
      provider: "openrouter",
      model: "openrouter/free",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries with the next free model if an auto-selected model returns 400 toolcall-only error", async () => {
    await setAIProvider("openrouter");
    await setAIApiKey("openrouter", "sk-or-test");

    const modelsResponse = () =>
      new Response(
        JSON.stringify({
          data: [
            { id: "vendor/quirky-model:free", name: "Quirky Free Model" },
            { id: "vendor/good-model:free", name: "Good Free Model" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(modelsResponse())
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              message: "The toolcall model requires a non-empty 'tools' array; it can only respond with a tool choice",
              code: 400,
              metadata: { provider_name: "ScaleDown" },
            },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(modelsResponse())
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "Recovered" } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const res = await chatCompletion([{ role: "user", content: "Hi" }]);
    expect(res).toEqual({
      text: "Recovered",
      provider: "openrouter",
      model: "vendor/good-model:free",
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("does not retry on 401 unauthorized errors", async () => {
    await setAIProvider("openrouter");
    await setAIApiKey("openrouter", "sk-or-bad");

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: [{ id: "openrouter/free", name: "Free Router" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: "User not found.", code: 401 } }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        )
      );

    await expect(chatCompletion([{ role: "user", content: "Hi" }])).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reuses persisted localStorage free OpenRouter model without refetching /api/ai/models and defaults Gemini to gemini-3.1-flash-lite", async () => {
    await setAIProvider("openrouter");
    await setAIApiKey("openrouter", "sk-or-fast");

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: [{ id: "openrouter/free", name: "Free Router" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "Turn 1" } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "Turn 2" } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    await chatCompletion([{ role: "user", content: "Hi" }]);
    // Simulate a fresh page reload by clearing only in-memory cache while preserving localStorage
    clearResolvedModelCache({ keepPersisted: true });
    // Next call must read from localStorage cache instead of fetching /api/ai/models again
    const { resolveDefaultModel } = await import("../providers");
    const cachedModel = await resolveDefaultModel("openrouter", "sk-or-fast");
    expect(cachedModel).toBe("openrouter/free");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const gemModel = await resolveDefaultModel("gemini", "AIzaFake");
    expect(gemModel).toBe("gemini-3.1-flash-lite");
  });
});

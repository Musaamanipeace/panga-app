import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "../Settings";
import { db } from "../../data/db";
import { AI_PROVIDER_IDS, getAIApiKey, getAIModel, getAIProvider, setAIApiKey, setAIProvider } from "../../data/settings";
import { clearAccountSettings, getCrossProviderFallbackEnabled } from "../../data/accountSettings";
import { clearAiStatsForTests } from "../../ai/gateway";
import { clearResolvedModelCache } from "../../ai/providers";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement | null = null;
let root: Root | null = null;

async function mountSettings() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });
}

async function unmountSettings() {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
}

async function openAiGroup() {
  const cardBtn = host!.querySelector<HTMLButtonElement>('[data-testid="settings-group-ai"] button.sk-card-body');
  if (!cardBtn) throw new Error("AI assistant settings card not found");
  await act(async () => {
    cardBtn.click();
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

beforeEach(() => {
  localStorage.clear();
  clearAiStatsForTests();
  clearResolvedModelCache();
  clearAccountSettings();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await unmountSettings();
  await db.settings.clear();
  clearAiStatsForTests();
  clearResolvedModelCache();
  clearAccountSettings();
  localStorage.clear();
});

describe("Settings AI configuration", () => {
  it("renders all providers with individual text boxes and persistent Saved state without a dropdown", async () => {
    await mountSettings();
    await openAiGroup();

    expect(host!.textContent).not.toContain("Select a model");
    expect(host!.textContent).not.toContain("Free only");

    const aiSection = host!.querySelector("section.settings-section")!;
    expect(aiSection.querySelectorAll("select")).toHaveLength(0);

    for (const id of AI_PROVIDER_IDS) {
      expect(aiSection.querySelector(`form[data-provider="${id}"]`)).not.toBeNull();
      expect(aiSection.querySelector(`[data-testid="ai-status-${id}"]`)?.textContent).toBe("Not saved");
    }

    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

    // Type a Gemini key and let auto-save persist it (even without clicking Save)
    const geminiForm = aiSection.querySelector('form[data-provider="gemini"]')!;
    const geminiInput = geminiForm.querySelector('input[aria-label="Google Gemini API key"]') as HTMLInputElement;

    await act(async () => {
      inputSetter.call(geminiInput, "gemini-key-123");
      geminiInput.dispatchEvent(new Event("input", { bubbles: true }));
      geminiInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 320));
    });

    expect(await getAIApiKey("gemini")).toBe("gemini-key-123");
    expect(await getAIProvider()).toBe("gemini");
    expect(aiSection.querySelector('[data-testid="ai-status-gemini"]')?.textContent).toBe("Saved");

    // Save an OpenAI key too and switch active provider
    const openaiForm = aiSection.querySelector('form[data-provider="openai"]')!;
    const openaiInput = openaiForm.querySelector('input[aria-label="OpenAI API key"]') as HTMLInputElement;
    await act(async () => {
      inputSetter.call(openaiInput, "openai-key-456");
      openaiInput.dispatchEvent(new Event("input", { bubbles: true }));
      openaiInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      openaiForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(await getAIApiKey("openai")).toBe("openai-key-456");
    expect(aiSection.querySelector('[data-testid="ai-status-openai"]')?.textContent).toBe("Saved");

    // Remount Settings and confirm both keys stay Saved persistently
    await unmountSettings();
    await mountSettings();
    await openAiGroup();

    const reloadedSection = host!.querySelector("section.settings-section")!;
    expect(reloadedSection.querySelector('[data-testid="ai-status-gemini"]')?.textContent).toBe("Saved");
    expect(reloadedSection.querySelector('[data-testid="ai-status-openai"]')?.textContent).toBe("Saved");
    expect(reloadedSection.querySelector('[data-testid="ai-status-groq"]')?.textContent).toBe("Not saved");

    // Clear OpenAI key and verify state returns to Not saved
    const reloadedOpenAiForm = reloadedSection.querySelector('form[data-provider="openai"]')!;
    const clearBtn = [...reloadedOpenAiForm.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Clear");
    await act(async () => {
      clearBtn?.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(await getAIApiKey("openai")).toBeNull();
    expect(reloadedSection.querySelector('[data-testid="ai-status-openai"]')?.textContent).toBe("Not saved");
    expect(reloadedSection.querySelector('[data-testid="ai-status-gemini"]')?.textContent).toBe("Saved");
  });

  it("starts inputs empty without autofill and reveals saved keys via 1-click eye toggle that auto-hides", async () => {
    await mountSettings();
    await openAiGroup();

    const aiSection = host!.querySelector("section.settings-section")!;
    for (const id of AI_PROVIDER_IDS) {
      const form = aiSection.querySelector(`form[data-provider="${id}"]`)!;
      const input = form.querySelector('input[aria-label$="API key"]') as HTMLInputElement;
      expect(input.value).toBe("");
      expect(input.type).toBe("text");
      expect(input.getAttribute("autocomplete")).toBe("new-password");
      expect(input.readOnly).toBe(true);
      expect(form.querySelector(`button[aria-label^="View "]`)).toBeNull();
    }

    const geminiForm = aiSection.querySelector('form[data-provider="gemini"]')!;
    const geminiInput = geminiForm.querySelector('input[aria-label="Google Gemini API key"]') as HTMLInputElement;

    await act(async () => {
      geminiInput.focus();
    });
    expect(geminiInput.readOnly).toBe(false);

    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      inputSetter.call(geminiInput, "AIza-human-key");
      geminiInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(geminiInput.type).toBe("password");
    await act(async () => {
      geminiForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(aiSection.querySelector('[data-testid="ai-status-gemini"]')?.textContent).toBe("Saved");
    const viewBtn = geminiForm.querySelector('button[aria-label="View Google Gemini API key"]') as HTMLButtonElement;
    expect(viewBtn).not.toBeNull();

    await act(async () => {
      viewBtn.click();
    });
    expect(geminiInput.type).toBe("text");

    await act(async () => {
      await new Promise((r) => setTimeout(r, 4150));
    });
    expect(geminiInput.type).toBe("password");
  }, 10000);

  it("renders cross-provider toggle, Gemini notice, model selector + Use Auto, and today's usage & cooldowns", async () => {
    await setAIProvider("groq");
    await setAIApiKey("groq", "gsk-live-123");
    localStorage.setItem(
      "panga.ai.usage.v1",
      JSON.stringify([
        {
          date: (() => {
            const d = new Date();
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          })(),
          provider: "groq",
          model: "openai/gpt-oss-20b",
          requests: 3,
          inputTokens: 120,
          outputTokens: 80,
          totalTokens: 200,
        },
      ])
    );
    localStorage.setItem(
      "panga.ai.cooldowns.v1",
      JSON.stringify([
        {
          provider: "groq",
          model: "llama-3.1-8b-instant",
          until: Date.now() + 60_000,
          reason: "Daily limit reached",
          kind: "daily",
        },
      ])
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("api.groq.com/openai/v1/models")) {
        return new Response(
          JSON.stringify({
            data: [
              { id: "openai/gpt-oss-20b" },
              { id: "openai/gpt-oss-120b" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await mountSettings();
    await openAiGroup();

    const aiSection = host!.querySelector("section.settings-section")!;
    expect(aiSection.textContent).toContain("Google may use free-tier content to improve its products.");

    const fallbackCheckbox = [...aiSection.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((el) =>
      el.parentElement?.textContent?.includes("Use my other keys when one is busy")
    );
    expect(fallbackCheckbox).toBeDefined();
    expect(fallbackCheckbox!.checked).toBe(false);
    expect(getCrossProviderFallbackEnabled()).toBe(false);

    await act(async () => {
      fallbackCheckbox!.click();
    });
    expect(getCrossProviderFallbackEnabled()).toBe(true);

    const usagePanel = aiSection.querySelector('[data-testid="ai-usage-panel"]')!;
    expect(usagePanel.textContent).toContain("openai/gpt-oss-20b: 3 req · 200 tokens");
    expect(usagePanel.textContent).toContain("Daily limit reached");

    const groqForm = aiSection.querySelector('form[data-provider="groq"]')!;
    const loadModelsBtn = [...groqForm.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Load models"
    )!;
    await act(async () => {
      loadModelsBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const modelSelect = groqForm.querySelector('select[aria-label="Groq model"]') as HTMLSelectElement;
    expect(modelSelect).not.toBeNull();
    expect([...modelSelect.options].map((o) => o.value)).toEqual([
      "",
      "openai/gpt-oss-20b",
      "openai/gpt-oss-120b",
    ]);

    await act(async () => {
      modelSelect.value = "openai/gpt-oss-120b";
      modelSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(await getAIModel("groq")).toBe("openai/gpt-oss-120b");

    const useAutoBtn = [...groqForm.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Use Auto"
    )!;
    await act(async () => {
      useAutoBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(await getAIModel("groq")).toBeNull();
  });
});

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Downloads from "../../../pages/Downloads";
import { ConfirmDialogHost } from "../../../components/ui";
import {
  deleteLocalModel,
  downloadLocalModel,
  isModelCached,
  TRANSFORMERS_CACHE_NAME,
} from "../modelCache";
import {
  getActiveLocalModelId,
  isLocalAiModeEnabled,
  LOCAL_MODELS,
  loadLocalModelPrefs,
  recordDownloadedModel,
  removeCustomLocalModel,
  setActiveLocalModelId,
  setLocalAiModeEnabled,
  validateCustomHfRepo,
  type LocalModelSpec,
} from "../models";
import { getPackStatus } from "../../../offline/store";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface FakeCacheEntry {
  url: string;
  response: Response;
}

const CUSTOM_MODEL: LocalModelSpec = {
  id: "custom:org/test-model:q4",
  label: "Test Model",
  repo: "org/test-model",
  dtype: "q4",
  sizeLabel: "~1 MB",
  sizeBytes: 40,
  licence: "MIT",
  licenceNote: "Test only",
  experimental: true,
};

function installFakeCaches() {
  const stores = new Map<string, Map<string, FakeCacheEntry>>();
  const getStore = (name: string) => {
    let store = stores.get(name);
    if (!store) {
      store = new Map();
      stores.set(name, store);
    }
    return store;
  };

  const fakeCaches = {
    open: vi.fn(async (name: string) => {
      const store = getStore(name);
      return {
        put: vi.fn(async (req: RequestInfo | URL, res: Response) => {
          const url = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
          store.set(url, { url, response: new Response("", { status: res.status, headers: res.headers }) });
          const body = await res.arrayBuffer();
          store.set(url, { url, response: new Response(body, { status: res.status, headers: res.headers }) });
        }),
        match: vi.fn(async (req: RequestInfo | URL) => {
          const url = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
          return store.get(url)?.response.clone();
        }),
        delete: vi.fn(async (req: RequestInfo | URL) => {
          const url = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
          return store.delete(url);
        }),
        keys: vi.fn(async () => Array.from(store.values()).map((entry) => new Request(entry.url))),
      };
    }),
  };

  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: fakeCaches,
  });

  return {
    getUrls: (name = TRANSFORMERS_CACHE_NAME) => Array.from(getStore(name).keys()),
    seed: (url: string, body = "ok", name = TRANSFORMERS_CACHE_NAME) => {
      getStore(name).set(url, { url, response: new Response(body, { status: 200 }) });
    },
  };
}

let host: HTMLElement | null = null;
let root: Root | null = null;
let originalCaches: PropertyDescriptor | undefined;
let originalStorage: PropertyDescriptor | undefined;
let originalConnection: PropertyDescriptor | undefined;
let fakeCache: ReturnType<typeof installFakeCaches>;

async function settle(ms = 25) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mountDownloads(initialEntry = "/downloads?tab=models") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <Downloads />
        <ConfirmDialogHost />
      </MemoryRouter>
    );
  });
  await settle();
}

async function unmountDownloads() {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function findButton(container: ParentNode, label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label
  );
}

beforeEach(() => {
  localStorage.clear();
  originalCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
  originalStorage = Object.getOwnPropertyDescriptor(navigator, "storage");
  originalConnection = Object.getOwnPropertyDescriptor(navigator, "connection");
  fakeCache = installFakeCaches();

  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: {
      estimate: vi.fn(async () => ({
        usage: 120 * 1024 * 1024,
        quota: 1024 * 1024 * 1024,
      })),
      persisted: vi.fn(async () => false),
      persist: vi.fn(async () => true),
    },
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await unmountDownloads();
  localStorage.clear();
  if (originalCaches) {
    Object.defineProperty(globalThis, "caches", originalCaches);
  } else {
    delete (globalThis as { caches?: unknown }).caches;
  }
  if (originalStorage) {
    Object.defineProperty(navigator, "storage", originalStorage);
  } else {
    delete (navigator as { storage?: unknown }).storage;
  }
  if (originalConnection) {
    Object.defineProperty(navigator, "connection", originalConnection);
  } else {
    delete (navigator as { connection?: unknown }).connection;
  }
});

describe("Offline Downloads model manager", () => {
  it("renders 3 plain-language cards (Assistant, Voice typing, Read aloud) without technical jargon", async () => {
    await mountDownloads("/downloads?tab=models");

    const assistantCard = host!.querySelector('[data-testid="capability-card-assistant"]')!;
    const voiceCard = host!.querySelector('[data-testid="capability-card-voice"]')!;
    const readCard = host!.querySelector('[data-testid="capability-card-read"]')!;

    expect(assistantCard).not.toBeNull();
    expect(voiceCard).not.toBeNull();
    expect(readCard).not.toBeNull();

    // Remove closed <details> content to check visible copy.
    const visibleClone = host!.cloneNode(true) as HTMLElement;
    visibleClone.querySelectorAll("details").forEach((d) => {
      d.querySelectorAll("*:not(summary)").forEach((n) => n.remove());
    });
    const visibleText = visibleClone.textContent ?? "";

    expect(visibleText).toContain("Assistant");
    expect(visibleText).toContain("Voice typing");
    expect(visibleText).toContain("Read aloud");
    expect(visibleText).not.toContain("onnx-community/");
    expect(visibleText).not.toContain("LiquidAI/");
    expect(visibleText).not.toMatch(/\bq4\b/i);
    expect(visibleText).not.toMatch(/\bONNX\b/i);
    expect(visibleText).not.toMatch(/\bWASM\b/i);
    expect(visibleText).not.toMatch(/\bWhisper\b/i);

    // Extra options and licence sit inside closed <details>.
    expect(assistantCard.querySelector("details.downloads-more-choices")).not.toBeNull();
    expect(assistantCard.querySelector("details.downloads-about")).not.toBeNull();
    expect(host!.querySelector("form.downloads-custom-form")).toBeNull();
  });

  it("asks confirmation with mobile data warning on cellular and makes zero fetch calls on Cancel", async () => {
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      value: { type: "cellular", saveData: false },
    });

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await mountDownloads("/downloads?tab=models");

    const assistantCard = host!.querySelector('[data-testid="capability-card-assistant"]')!;
    await act(async () => {
      findButton(assistantCard, "Download")!.click();
    });
    await settle();

    const dialogText = document.body.textContent ?? "";
    expect(dialogText.toLowerCase()).toContain("mobile data");
    expect(dialogText).toContain("283");

    await act(async () => {
      findButton(document.body, "Cancel")!.click();
    });
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a manifest pack as NOT ready when /ort/ runtime files or manifest files are missing", async () => {
    const manifestPackStatus = await getPackStatus("assistant-lfm");
    expect(manifestPackStatus.ready).toBe(false);
    expect(manifestPackStatus.ortReady).toBe(false);
    expect(await isModelCached(LOCAL_MODELS[0])).toBe(false);
  });

  it("shows a clear error and clears partial cache entries when a custom model download fails", async () => {
    let shouldFail = true;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/models/")) {
        return new Response(
          JSON.stringify([
            { type: "file", path: "config.json", size: 8 },
            { type: "file", path: "onnx/model_q4.onnx", size: 32 },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("config.json")) {
        return new Response("{}", { status: 200 });
      }
      if (shouldFail) {
        return new Response("error", { status: 503 });
      }
      return new Response(new Uint8Array(32), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(downloadLocalModel(CUSTOM_MODEL)).rejects.toThrow("Could not download model_q4.onnx.");
    expect(fakeCache.getUrls()).toHaveLength(0);
    expect(await isModelCached(CUSTOM_MODEL)).toBe(false);
    expect(loadLocalModelPrefs().downloadedManifest[CUSTOM_MODEL.id]).toBeUndefined();

    // Retry succeeds cleanly.
    shouldFail = false;
    const result = await downloadLocalModel(CUSTOM_MODEL);
    expect(result.urls).toHaveLength(2);
    expect(await isModelCached(CUSTOM_MODEL)).toBe(true);
  });

  it("keeps shared repo files intact when deleting one dtype of a custom repo used by another downloaded model", async () => {
    const modelA = CUSTOM_MODEL;
    const modelB: LocalModelSpec = {
      ...CUSTOM_MODEL,
      id: `custom:${CUSTOM_MODEL.repo.toLowerCase()}:q8`,
      dtype: "q8",
    };
    const sharedConfig = `https://huggingface.co/${modelA.repo}/resolve/main/config.json`;
    const q4Url = `https://huggingface.co/${modelA.repo}/resolve/main/onnx/model_q4.onnx`;
    const q8Url = `https://huggingface.co/${modelA.repo}/resolve/main/onnx/model_q8.onnx`;

    fakeCache.seed(sharedConfig, "{}");
    fakeCache.seed(q4Url, "q4");
    fakeCache.seed(q8Url, "q8");
    recordDownloadedModel(modelA.id, {
      repo: modelA.repo,
      dtype: "q4",
      urls: [sharedConfig, q4Url],
      bytes: 10,
      downloadedAt: Date.now(),
    });
    recordDownloadedModel(modelB.id, {
      repo: modelB.repo,
      dtype: "q8",
      urls: [sharedConfig, q8Url],
      bytes: 10,
      downloadedAt: Date.now(),
    });
    setActiveLocalModelId(modelA.id);

    await deleteLocalModel(modelA);
    expect(fakeCache.getUrls()).toEqual(expect.arrayContaining([sharedConfig, q8Url]));
    expect(fakeCache.getUrls()).not.toContain(q4Url);
    expect(getActiveLocalModelId()).toBeNull();
  });

  it("displays device storage estimate and handles persistent storage request honestly", async () => {
    await mountDownloads("/downloads?tab=models");

    const storageBox = host!.querySelector('[data-testid="local-ai-storage"]')!;
    expect(storageBox.textContent).toContain("120 MB");
    expect(storageBox.textContent).toContain("1.00 GB");
    expect(host!.querySelector('[data-testid="local-ai-persistence-state"]')!.textContent).toBe(
      "Not persistent"
    );

    await act(async () => {
      findButton(storageBox, "Keep storage safe")!.click();
    });
    await settle();

    expect(host!.querySelector('[data-testid="local-ai-persistence-state"]')!.textContent).toBe(
      "Persistent"
    );

    await unmountDownloads();
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        estimate: vi.fn(async () => ({ usage: 0, quota: 500 * 1024 * 1024 })),
        persisted: vi.fn(async () => false),
        persist: vi.fn(async () => false),
      },
    });
    await mountDownloads("/downloads?tab=models");
    await act(async () => {
      findButton(host!, "Keep storage safe")!.click();
    });
    await settle();
    expect(host!.textContent).toContain("Not granted by this browser.");
  });

  it("gates Add your own behind ?debug=1, validates custom repos, removes them, and preserves localModeEnabled (B11)", async () => {
    expect(validateCustomHfRepo("http://evil").ok).toBe(false);
    expect(validateCustomHfRepo("bad").ok).toBe(false);
    expect(validateCustomHfRepo("org/../escape").ok).toBe(false);
    expect(validateCustomHfRepo("org/my-model-onnx")).toEqual({ ok: true, repo: "org/my-model-onnx" });

    // Hidden without ?debug=1
    await mountDownloads("/downloads?tab=models");
    expect(host!.querySelector("form.downloads-custom-form")).toBeNull();
    await unmountDownloads();

    // Visible with ?debug=1
    await mountDownloads("/downloads?tab=models&debug=1");
    const input = host!.querySelector<HTMLInputElement>('input[aria-label="Repository ID"]')!;
    const form = host!.querySelector("form.downloads-custom-form")!;

    await act(async () => {
      setInputValue(input, "http://evil");
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(host!.textContent).toContain("Paste only owner/repo");

    await act(async () => {
      setInputValue(input, "org/my-model-onnx");
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(host!.textContent).toContain("my-model-onnx");

    // Enabling local mode must survive removing a custom model (B11 fix).
    setLocalAiModeEnabled(true);
    expect(isLocalAiModeEnabled()).toBe(true);
    removeCustomLocalModel("custom:org/my-model-onnx:q4");
    expect(isLocalAiModeEnabled()).toBe(true);
  });

  it("streams chunks directly into Cache Storage with incremental progress for custom models", async () => {
    const progressBytes: number[] = [];
    const chunkA = new Uint8Array([1, 2, 3, 4]);
    const chunkB = new Uint8Array([5, 6, 7, 8, 9, 10]);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/models/")) {
        return new Response(
          JSON.stringify([{ type: "file", path: "onnx/model_q4.onnx", size: 10 }]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(chunkA);
          setTimeout(() => {
            controller.enqueue(chunkB);
            controller.close();
          }, 5);
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "application/octet-stream", "content-length": "10" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await downloadLocalModel(CUSTOM_MODEL, {
      onProgress: (p) => {
        if (p.phase === "downloading" && p.loadedBytes > 0) {
          progressBytes.push(p.loadedBytes);
        }
      },
    });

    expect(result.bytes).toBe(10);
    expect(progressBytes).toEqual([4, 10]);
    expect(await isModelCached(CUSTOM_MODEL)).toBe(true);
    const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
    const cached = await cache.match(result.urls[0]);
    expect(cached).toBeDefined();
    expect(new Uint8Array(await cached!.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    );
  });

  it("leaves no cached entry when a custom download stream fails mid-transfer", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/models/")) {
        return new Response(
          JSON.stringify([{ type: "file", path: "onnx/model_q4.onnx", size: 100 }]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(16));
          setTimeout(() => {
            controller.error(new Error("network drop"));
          }, 5);
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "application/octet-stream", "content-length": "100" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      downloadLocalModel(CUSTOM_MODEL, { preserveCompletedFiles: true })
    ).rejects.toThrow("network drop");
    expect(fakeCache.getUrls()).toHaveLength(0);
    expect(await isModelCached(CUSTOM_MODEL)).toBe(false);
    expect(loadLocalModelPrefs().downloadedManifest[CUSTOM_MODEL.id]).toBeUndefined();
  });

  it("leaves no cached entry when a custom download stream is cancelled mid-transfer", async () => {
    const controller = new AbortController();
    let readerCancelled = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/models/")) {
        return new Response(
          JSON.stringify([{ type: "file", path: "onnx/model_q4.onnx", size: 100 }]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      const stream = new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(new Uint8Array(16));
        },
        pull() {},
        cancel() {
          readerCancelled = true;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "application/octet-stream", "content-length": "100" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const downloadPromise = downloadLocalModel(CUSTOM_MODEL, {
      signal: controller.signal,
      preserveCompletedFiles: true,
      onProgress: (p) => {
        if (p.phase === "downloading" && p.loadedBytes >= 16 && !controller.signal.aborted) {
          controller.abort();
        }
      },
    });

    await expect(downloadPromise).rejects.toMatchObject({ name: "AbortError" });
    expect(readerCancelled).toBe(true);
    expect(fakeCache.getUrls()).toHaveLength(0);
    expect(await isModelCached(CUSTOM_MODEL)).toBe(false);
    expect(loadLocalModelPrefs().downloadedManifest[CUSTOM_MODEL.id]).toBeUndefined();
  });
});

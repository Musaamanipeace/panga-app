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
  LOCAL_MODELS,
  loadLocalModelPrefs,
  recordDownloadedModel,
  setActiveLocalModelId,
  validateCustomHfRepo,
} from "../models";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface FakeCacheEntry {
  url: string;
  response: Response;
}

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
          // Mirror streaming Cache Storage: a partial entry may exist while reading the body.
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

async function mountSettings() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={["/downloads?tab=models"]}>
        <Downloads />
        <ConfirmDialogHost />
      </MemoryRouter>
    );
  });
  await settle();
}

async function unmountSettings() {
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
  await unmountSettings();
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

describe("Local AI model manager (Stage 2)", () => {
  it("renders all 3 curated models with verified repo ID, dtype, size, and licence", async () => {
    await mountSettings();

    const text = host!.textContent ?? "";
    for (const model of LOCAL_MODELS) {
      expect(text).toContain(model.label);
      expect(text).toContain(model.dtype);
      expect(text).toContain(model.sizeLabel);
      expect(text).toContain(model.licence);
    }
    expect(text).toContain("Free below $10M USD annual revenue.");
    expect(text).toContain("q4 is ~919 MB");
  });

  it("asks confirmation with mobile data warning on cellular; cancel makes zero fetch calls and confirm downloads with progress", async () => {
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      value: { type: "cellular", saveData: false },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/models/")) {
        return new Response(
          JSON.stringify([
            { type: "file", path: "config.json", size: 12 },
            { type: "file", path: "onnx/model_q4.onnx", size: 16 },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("config.json")) {
        return new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(new Uint8Array(16), { status: 200, headers: { "content-type": "application/octet-stream" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    await mountSettings();

    const lfmCard = host!.querySelector('[data-testid="local-ai-model-lfm2.5-350m-q4"]')!;
    const downloadBtn = findButton(lfmCard, "Download")!;
    await act(async () => {
      downloadBtn.click();
    });
    await settle();

    // Dialog should mention size and cellular mobile data warning.
    const dialogText = document.body.textContent ?? "";
    expect(dialogText).toContain("~276 MB");
    expect(dialogText.toLowerCase()).toContain("mobile data");

    // Cancel first -> zero network calls.
    await act(async () => {
      findButton(document.body, "Cancel")!.click();
    });
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();

    // Download again and confirm.
    await act(async () => {
      findButton(lfmCard, "Download")!.click();
    });
    await settle();
    await act(async () => {
      findButton(document.body, "Download on mobile data")!.click();
    });
    await settle(60);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fakeCache.getUrls()).toHaveLength(2);
    expect(lfmCard.textContent).toContain("Ready");
    expect(findButton(lfmCard, "Use")).toBeDefined();
    expect(findButton(lfmCard, "Delete")).toBeDefined();
  });

  it("shows a clear error and clears partial cache entries when download fails", async () => {
    const model = LOCAL_MODELS[0];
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

    await expect(downloadLocalModel(model)).rejects.toThrow("Could not download model_q4.onnx.");
    expect(fakeCache.getUrls()).toHaveLength(0);
    expect(await isModelCached(model)).toBe(false);
    expect(loadLocalModelPrefs().downloadedManifest[model.id]).toBeUndefined();

    // Retry succeeds cleanly.
    shouldFail = false;
    const result = await downloadLocalModel(model);
    expect(result.urls).toHaveLength(2);
    expect(await isModelCached(model)).toBe(true);
  });

  it("persists active model selection via Use and removes cached entries via Delete", async () => {
    const model = LOCAL_MODELS[2];
    const configUrl = `https://huggingface.co/${model.repo}/resolve/main/config.json`;
    const onnxUrl = `https://huggingface.co/${model.repo}/resolve/main/onnx/model_q4.onnx`;
    fakeCache.seed(configUrl, "{}");
    fakeCache.seed(onnxUrl, "weights");
    recordDownloadedModel(model.id, {
      repo: model.repo,
      dtype: model.dtype,
      urls: [configUrl, onnxUrl],
      bytes: 1024,
      downloadedAt: Date.now(),
    });

    await mountSettings();
    const card = host!.querySelector(`[data-testid="local-ai-model-${model.id}"]`)!;
    expect(card.textContent).toContain("Ready");

    await act(async () => {
      findButton(card, "Use")!.click();
    });
    await settle();
    expect(getActiveLocalModelId()).toBe(model.id);
    expect(card.textContent).toContain("In use");

    // Remount to confirm persistence.
    await unmountSettings();
    await mountSettings();
    const remountedCard = host!.querySelector(`[data-testid="local-ai-model-${model.id}"]`)!;
    expect(remountedCard.textContent).toContain("In use");

    // Delete after confirmation.
    await act(async () => {
      findButton(remountedCard, "Delete")!.click();
    });
    await settle();
    await act(async () => {
      findButton(document.body, "Delete model")!.click();
    });
    await settle();

    expect(fakeCache.getUrls()).toHaveLength(0);
    expect(getActiveLocalModelId()).toBeNull();
    expect(remountedCard.textContent).toContain("Not downloaded");
  });

  it("keeps shared repo files intact when deleting one dtype of a repo used by another downloaded model", async () => {
    const modelA = LOCAL_MODELS[0];
    const modelB = { ...modelA, id: `custom:${modelA.repo.toLowerCase()}:q8`, dtype: "q8" as const };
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
    await mountSettings();

    const storageBox = host!.querySelector('[data-testid="local-ai-storage"]')!;
    expect(storageBox.textContent).toContain("120 MB");
    expect(storageBox.textContent).toContain("1.00 GB");
    expect(host!.querySelector('[data-testid="local-ai-persistence-state"]')!.textContent).toBe("Not persistent");

    await act(async () => {
      findButton(storageBox, "Keep storage safe")!.click();
    });
    await settle();

    expect(host!.querySelector('[data-testid="local-ai-persistence-state"]')!.textContent).toBe("Persistent");

    // Denied case on fresh mount.
    await unmountSettings();
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        estimate: vi.fn(async () => ({ usage: 0, quota: 500 * 1024 * 1024 })),
        persisted: vi.fn(async () => false),
        persist: vi.fn(async () => false),
      },
    });
    await mountSettings();
    await act(async () => {
      findButton(host!, "Keep storage safe")!.click();
    });
    await settle();
    expect(host!.textContent).toContain("Not granted by this browser.");
  });

  it("validates custom Hugging Face repo IDs, badges them Experimental, and removes them", async () => {
    expect(validateCustomHfRepo("http://evil").ok).toBe(false);
    expect(validateCustomHfRepo("bad").ok).toBe(false);
    expect(validateCustomHfRepo("org/../escape").ok).toBe(false);
    expect(validateCustomHfRepo("org/my-model-onnx")).toEqual({ ok: true, repo: "org/my-model-onnx" });

    await mountSettings();
    const input = host!.querySelector<HTMLInputElement>('input[aria-label="Hugging Face repository ID"]')!;
    const form = host!.querySelector("form.downloads-custom-form")!;

    // Reject invalid input.
    await act(async () => {
      setInputValue(input, "http://evil");
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(host!.textContent).toContain("Paste only owner/repo");

    // Accept valid repo ID.
    await act(async () => {
      setInputValue(input, "org/my-model-onnx");
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();

    const customCard = host!.querySelector('[data-testid="local-ai-model-custom:org/my-model-onnx:q4"]')!;
    expect(customCard).not.toBeNull();
    expect(customCard.textContent).toContain("Experimental");
    expect(customCard.textContent).toContain("org/my-model-onnx");

    // Remove custom model.
    await act(async () => {
      findButton(customCard, "Remove")!.click();
    });
    await settle();
    expect(host!.querySelector('[data-testid="local-ai-model-custom:org/my-model-onnx:q4"]')).toBeNull();
  });

  it("streams chunks directly into Cache Storage with incremental progress", async () => {
    const model = LOCAL_MODELS[0];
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

    const result = await downloadLocalModel(model, {
      onProgress: (p) => {
        if (p.phase === "downloading" && p.loadedBytes > 0) {
          progressBytes.push(p.loadedBytes);
        }
      },
    });

    expect(result.bytes).toBe(10);
    expect(progressBytes).toEqual([4, 10]);
    expect(await isModelCached(model)).toBe(true);
    const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
    const cached = await cache.match(result.urls[0]);
    expect(cached).toBeDefined();
    expect(new Uint8Array(await cached!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
  });

  it("leaves no cached entry when a download stream fails mid-transfer", async () => {
    const model = LOCAL_MODELS[0];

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

    await expect(downloadLocalModel(model, { preserveCompletedFiles: true })).rejects.toThrow("network drop");
    expect(fakeCache.getUrls()).toHaveLength(0);
    expect(await isModelCached(model)).toBe(false);
    expect(loadLocalModelPrefs().downloadedManifest[model.id]).toBeUndefined();
  });

  it("leaves no cached entry when a download stream is cancelled mid-transfer", async () => {
    const model = LOCAL_MODELS[0];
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
        pull() {
          // Wait until aborted/cancelled.
        },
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

    const downloadPromise = downloadLocalModel(model, {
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
    expect(await isModelCached(model)).toBe(false);
    expect(loadLocalModelPrefs().downloadedManifest[model.id]).toBeUndefined();
  });
});

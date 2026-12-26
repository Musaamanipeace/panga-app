// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Downloads from "../../pages/Downloads";
import {
  cancelBackgroundLocalModelDownload,
  clearLocalModelDownloadError,
  downloadLocalModel,
  startBackgroundLocalModelDownload,
  TRANSFORMERS_CACHE_NAME,
} from "../../ai/local/modelCache";
import { LOCAL_MODELS } from "../../ai/local/models";
import OfflineDownloadsBar from "../../components/OfflineDownloadsBar";
import { ConfirmDialogHost } from "../../components/ui";
import {
  OFFLINE_DOWNLOADS_STORAGE_KEY,
  getOfflineDownloads,
  reloadOfflineDownloadsFromStorage,
  removeOfflineDownload,
  upsertOfflineDownload,
} from "../offlineDownloads";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function installFakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const getStore = (name: string) => {
    let s = stores.get(name);
    if (!s) {
      s = new Map();
      stores.set(name, s);
    }
    return s;
  };

  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: {
      open: vi.fn(async (name: string) => {
        const store = getStore(name);
        return {
          put: vi.fn(async (req: RequestInfo | URL, res: Response) => {
            const url = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
            store.set(url, res.clone());
          }),
          match: vi.fn(async (req: RequestInfo | URL) => {
            const url = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
            return store.get(url)?.clone();
          }),
          delete: vi.fn(async (req: RequestInfo | URL) => {
            const url = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
            return store.delete(url);
          }),
          keys: vi.fn(async () => Array.from(store.keys()).map((u) => new Request(u))),
        };
      }),
    },
  });

  return {
    getUrls: (name = TRANSFORMERS_CACHE_NAME) => Array.from(getStore(name).keys()),
  };
}

async function settle(ms = 25) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

describe("Background offline downloads persistence", () => {
  let host: HTMLDivElement;
  let root: Root;
  let fakeCache: ReturnType<typeof installFakeCaches>;
  let origCaches: PropertyDescriptor | undefined;
  let origStorage: PropertyDescriptor | undefined;

  beforeEach(() => {
    localStorage.clear();
    reloadOfflineDownloadsFromStorage();
    origCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
    origStorage = Object.getOwnPropertyDescriptor(navigator, "storage");
    fakeCache = installFakeCaches();
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        estimate: vi.fn(async () => ({ usage: 50 * 1024 * 1024, quota: 1024 * 1024 * 1024 })),
        persisted: vi.fn(async () => true),
        persist: vi.fn(async () => true),
      },
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
    for (const d of getOfflineDownloads()) {
      removeOfflineDownload(d.key);
    }
    clearLocalModelDownloadError(LOCAL_MODELS[0].id);
    if (origCaches) Object.defineProperty(globalThis, "caches", origCaches);
    if (origStorage) Object.defineProperty(navigator, "storage", origStorage);
  });

  it("keeps a Local AI model download running when LocalAISettings unmounts and shows live progress on remount", async () => {
    const model = LOCAL_MODELS[0];
    let releaseWeights!: () => void;
    const weightsGate = new Promise<void>((resolve) => {
      releaseWeights = resolve;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/models/")) {
          return new Response(
            JSON.stringify([
              { type: "file", path: "config.json", size: 10 },
              { type: "file", path: "onnx/model_q4.onnx", size: 20 },
            ]),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (url.endsWith("config.json")) {
          return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
        }
        await weightsGate;
        return new Response(new Uint8Array(20), {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      })
    );

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/downloads?tab=models"]}>
          <Downloads />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });
    await settle();

    // Start background download (simulates clicking Download).
    const task = startBackgroundLocalModelDownload(model);
    await settle(40);

    // Unmount Downloads (simulates switching tabs/routes).
    await act(async () => {
      root.unmount();
    });

    // Download MUST still be alive in the shared registry with progress persisted.
    const active = getOfflineDownloads().filter((d) => d.kind === "assistant" && d.id === model.id);
    expect(active).toHaveLength(1);
    expect(active[0].status).toBe("downloading");
    expect(active[0].percent).toBeGreaterThan(0);

    // Remount Downloads and verify progress bar + Cancel button reappear immediately.
    root = createRoot(host);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/downloads?tab=models"]}>
          <Downloads />
        </MemoryRouter>
      );
    });
    await settle();
    expect(host.querySelector('[data-testid="local-ai-progress"]')).not.toBeNull();
    expect(host.textContent).toContain("Cancel");

    // Let download finish and confirm it clears cleanly and caches all files.
    releaseWeights();
    await act(async () => {
      await task;
    });
    await settle();
    expect(fakeCache.getUrls()).toHaveLength(2);
    expect(getOfflineDownloads().filter((d) => d.kind === "assistant" && d.id === model.id)).toHaveLength(0);
  });

  it("preserves completed files on non-abort failure and skips re-fetching them on resume, while Cancel cleans up", async () => {
    const model = LOCAL_MODELS[0];
    let shouldFail = true;
    let configFetches = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/models/")) {
          return new Response(
            JSON.stringify([
              { type: "file", path: "config.json", size: 8 },
              { type: "file", path: "onnx/model_q4.onnx", size: 24 },
            ]),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (url.endsWith("config.json")) {
          configFetches += 1;
          return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
        }
        if (shouldFail) {
          return new Response("temp outage", { status: 503 });
        }
        return new Response(new Uint8Array(24), {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        });
      })
    );

    await expect(
      downloadLocalModel(model, { preserveCompletedFiles: true })
    ).rejects.toThrow(/model_q4\.onnx/);
    expect(configFetches).toBe(1);
    expect(fakeCache.getUrls()).toHaveLength(1);

    // Retry reuses cached config.json without re-fetching it.
    shouldFail = false;
    const out = await downloadLocalModel(model, { preserveCompletedFiles: true });
    expect(out.urls).toHaveLength(2);
    expect(configFetches).toBe(1);

    // Explicit Cancel on an in-flight download clears the registry entry cleanly.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Download canceled", "AbortError"));
            });
          })
      )
    );
    const bgTask = startBackgroundLocalModelDownload(LOCAL_MODELS[1]);
    await settle(15);
    cancelBackgroundLocalModelDownload(LOCAL_MODELS[1].id);
    await bgTask;
    expect(getOfflineDownloads().filter((d) => d.id === LOCAL_MODELS[1].id)).toHaveLength(0);
  });

  it("restores an interrupted download after reload and shows Resume in LocalAISettings", async () => {
    const model = LOCAL_MODELS[0];
    localStorage.setItem(
      OFFLINE_DOWNLOADS_STORAGE_KEY,
      JSON.stringify([
        {
          key: `assistant:${model.id}`,
          id: model.id,
          kind: "assistant",
          label: model.label,
          status: "downloading",
          percent: 42,
          fileName: "model_q4.onnx",
          fileIndex: 2,
          fileCount: 2,
          route: "/settings?section=local-ai",
          updatedAt: Date.now(),
        },
      ])
    );

    reloadOfflineDownloadsFromStorage();
    const restored = getOfflineDownloads();
    expect(restored).toHaveLength(1);
    expect(restored[0].status).toBe("interrupted");
    expect(restored[0].percent).toBe(42);

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/downloads?tab=models"]}>
          <Downloads />
        </MemoryRouter>
      );
    });
    await settle();
    const card = host.querySelector(`[data-testid="local-ai-model-${model.id}"]`)!;
    expect(card.textContent).toContain("Interrupted at 42%");
    expect(card.textContent).toContain("Resume");
  });

  it("renders slim OfflineDownloadsBar on non-downloads routes, hides it on /downloads, and supports Dismiss for paused/errors", async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/home"]}>
          <OfflineDownloadsBar />
        </MemoryRouter>
      );
    });
    expect(host.querySelector('[data-testid="offline-downloads-bar"]')).toBeNull();

    await act(async () => {
      upsertOfflineDownload({
        id: "tiny.en",
        kind: "speech",
        label: "Speech · Tiny English",
        status: "downloading",
        percent: 55,
        route: "/downloads?tab=models",
      });
      upsertOfflineDownload({
        id: "dict-core",
        kind: "files",
        label: "English Dictionary",
        status: "interrupted",
        percent: 25,
        route: "/downloads?tab=dictionaries",
      });
    });

    const bar = host.querySelector('[data-testid="offline-downloads-bar"]')!;
    expect(bar).not.toBeNull();
    // Single slim row prioritizes the actively downloading item and summarizes the extra count.
    expect(bar.textContent).toContain("Downloading Speech · Tiny English · 55% (+1)");
    expect(bar.textContent).toContain("Downloads");
    expect(bar.textContent).not.toContain("open to resume");

    // Removing the active item promotes the interrupted item with Dismiss.
    await act(async () => {
      removeOfflineDownload("speech:tiny.en");
    });
    expect(bar.textContent).toContain("English Dictionary paused");
    const dismissBtn = Array.from(bar.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Dismiss"
    );
    expect(dismissBtn).toBeTruthy();
    await act(async () => {
      dismissBtn?.click();
    });
    expect(host.querySelector('[data-testid="offline-downloads-bar"]')).toBeNull();

    // Hidden on /downloads even when an entry exists.
    await act(async () => {
      upsertOfflineDownload({
        id: "dict-core",
        kind: "files",
        label: "English Dictionary",
        status: "error",
        percent: null,
        route: "/downloads?tab=dictionaries",
        error: "Network dropped",
      });
      root.unmount();
    });
    root = createRoot(host);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/downloads"]}>
          <OfflineDownloadsBar />
        </MemoryRouter>
      );
    });
    expect(host.querySelector('[data-testid="offline-downloads-bar"]')).toBeNull();
  });

  it("deduplicates concurrent Whisper loads and shares live progress across offlineDownloads", async () => {
    const posted: unknown[] = [];
    let workerInstance: {
      onmessage: ((e: MessageEvent) => void) | null;
      onerror: ((e: ErrorEvent) => void) | null;
      postMessage: (m: unknown) => void;
      terminate: () => void;
    } | null = null;

    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      constructor() {
        workerInstance = this;
      }
      postMessage(m: unknown) {
        posted.push(m);
      }
      terminate() {}
    }

    vi.stubGlobal("Worker", MockWorker);
    vi.resetModules();
    const { preloadWhisperModel, getWhisperDownloadState } = await import(
      "../../voice/engines/localWhisper"
    );
    const { getOfflineDownloads: getFreshDownloads } = await import("../offlineDownloads");

    const seenA: Array<number | null> = [];
    const seenB: Array<number | null> = [];
    const p1 = preloadWhisperModel("tiny.en", (f) => seenA.push(f));
    const p2 = preloadWhisperModel("tiny.en", (f) => seenB.push(f));

    // Exactly ONE worker load message should be sent even with two concurrent callers.
    expect(posted).toHaveLength(1);

    workerInstance!.onmessage!({
      data: {
        type: "progress",
        p: { status: "progress", file: "model.onnx", loaded: 50, total: 100 },
      },
    } as MessageEvent);

    expect(seenA).toContain(0.5);
    expect(seenB).toContain(0.5);
    expect(getWhisperDownloadState().progress).toBe(0.5);
    expect(getFreshDownloads().some((d) => d.kind === "speech" && d.percent === 50)).toBe(true);

    workerInstance!.onmessage!({ data: { type: "ready", device: "wasm" } } as MessageEvent);
    await Promise.all([p1, p2]);
    expect(getWhisperDownloadState().busy).toBe(false);
    expect(getFreshDownloads().some((d) => d.kind === "speech")).toBe(false);
  });
});

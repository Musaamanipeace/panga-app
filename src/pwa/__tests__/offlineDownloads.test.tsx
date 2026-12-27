// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelBackgroundLocalModelDownload,
  clearLocalModelDownloadError,
  downloadLocalModel,
  startBackgroundLocalModelDownload,
  TRANSFORMERS_CACHE_NAME,
} from "../../ai/local/modelCache";
import type { LocalModelSpec } from "../../ai/local/models";
import OfflineDownloadsBar from "../../components/OfflineDownloadsBar";
import {
  OFFLINE_DOWNLOADS_STORAGE_KEY,
  getOfflineDownloads,
  reloadOfflineDownloadsFromStorage,
  removeOfflineDownload,
  upsertOfflineDownload,
} from "../offlineDownloads";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CUSTOM_MODEL_A: LocalModelSpec = {
  id: "custom:org/test-a:q4",
  label: "Test Model A",
  repo: "org/test-a",
  dtype: "q4",
  sizeLabel: "~1 MB",
  sizeBytes: 30,
  licence: "MIT",
  licenceNote: "Test",
  experimental: true,
};

const CUSTOM_MODEL_B: LocalModelSpec = {
  id: "custom:org/test-b:q4",
  label: "Test Model B",
  repo: "org/test-b",
  dtype: "q4",
  sizeLabel: "~1 MB",
  sizeBytes: 30,
  licence: "MIT",
  licenceNote: "Test",
  experimental: true,
};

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
    vi.doUnmock("../../offline/store");
    for (const d of getOfflineDownloads()) {
      removeOfflineDownload(d.key);
    }
    clearLocalModelDownloadError(CUSTOM_MODEL_A.id);
    clearLocalModelDownloadError(CUSTOM_MODEL_B.id);
    if (origCaches) Object.defineProperty(globalThis, "caches", origCaches);
    if (origStorage) Object.defineProperty(navigator, "storage", origStorage);
  });

  it("keeps a custom local model download running and updates the shared downloads registry", async () => {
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
        <MemoryRouter initialEntries={["/home"]}>
          <OfflineDownloadsBar />
        </MemoryRouter>
      );
    });

    const task = startBackgroundLocalModelDownload(CUSTOM_MODEL_A);
    await settle(40);

    // Download MUST stay alive in the shared registry with progress persisted.
    const active = getOfflineDownloads().filter(
      (d) => d.kind === "assistant" && d.id === CUSTOM_MODEL_A.id
    );
    expect(active).toHaveLength(1);
    expect(active[0].status).toBe("downloading");
    expect(active[0].percent).toBeGreaterThan(0);
    expect(host.querySelector('[data-testid="offline-downloads-bar"]')).not.toBeNull();

    releaseWeights();
    await act(async () => {
      await task;
    });
    await settle();
    expect(fakeCache.getUrls()).toHaveLength(2);
    expect(
      getOfflineDownloads().filter((d) => d.kind === "assistant" && d.id === CUSTOM_MODEL_A.id)
    ).toHaveLength(0);
  });

  it("preserves completed files on non-abort failure and skips re-fetching them on resume, while Cancel cleans up", async () => {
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
      downloadLocalModel(CUSTOM_MODEL_A, { preserveCompletedFiles: true })
    ).rejects.toThrow(/model_q4\.onnx/);
    expect(configFetches).toBe(1);
    expect(fakeCache.getUrls()).toHaveLength(1);

    // Retry reuses cached config.json without re-fetching it.
    shouldFail = false;
    const out = await downloadLocalModel(CUSTOM_MODEL_A, { preserveCompletedFiles: true });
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
    const bgTask = startBackgroundLocalModelDownload(CUSTOM_MODEL_B);
    await settle(15);
    cancelBackgroundLocalModelDownload(CUSTOM_MODEL_B.id);
    await bgTask;
    expect(getOfflineDownloads().filter((d) => d.id === CUSTOM_MODEL_B.id)).toHaveLength(0);
  });

  it("restores an interrupted download after reload and shows Resume on the Downloads Assistant card", async () => {
    localStorage.setItem(
      OFFLINE_DOWNLOADS_STORAGE_KEY,
      JSON.stringify([
        {
          key: `assistant:${CUSTOM_MODEL_A.id}`,
          id: CUSTOM_MODEL_A.id,
          kind: "assistant",
          label: CUSTOM_MODEL_A.label,
          status: "downloading",
          percent: 42,
          fileName: "model_q4.onnx",
          fileIndex: 2,
          fileCount: 2,
          route: "/downloads?tab=models&focus=assistant",
          updatedAt: Date.now(),
        },
      ])
    );

    reloadOfflineDownloadsFromStorage();
    const restored = getOfflineDownloads();
    expect(restored).toHaveLength(1);
    expect(restored[0].status).toBe("interrupted");
    expect(restored[0].percent).toBe(42);

    // Seed an interrupted unified manifest pack snapshot and reload Downloads freshly.
    localStorage.setItem(
      "panga-offline-pack-downloads-v1",
      JSON.stringify({
        "assistant-lfm": {
          packId: "assistant-lfm",
          capability: "assistant",
          label: "Standard assistant",
          state: "downloading",
          bytesDone: 50 * 1024 * 1024,
          bytesTotal: 283 * 1024 * 1024,
          percent: 18,
          currentFile: "config.json",
          error: null,
          updatedAt: Date.now(),
        },
      })
    );

    vi.resetModules();
    const { default: FreshDownloads } = await import("../../pages/Downloads");
    const { ConfirmDialogHost } = await import("../../components/ui");

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/downloads?tab=models"]}>
          <FreshDownloads />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });
    await settle();

    const card = host.querySelector('[data-testid="capability-card-assistant"]')!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("Paused");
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
    expect(bar.textContent).toContain("Downloading Speech · Tiny English · 55% (+1)");
    expect(bar.textContent).toContain("Downloads");
    expect(bar.textContent).not.toContain("open to resume");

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
    vi.doMock("../../offline/store", async () => {
      const actual = await vi.importActual<typeof import("../../offline/store")>(
        "../../offline/store"
      );
      return {
        ...actual,
        getPackStatus: vi.fn(async () => ({
          ready: true,
          cachedFiles: 12,
          totalFiles: 12,
          cachedBytes: 43_000_000,
          totalBytes: 43_000_000,
          ortReady: true,
          missingFiles: [],
        })),
      };
    });

    const { preloadWhisperModel, getWhisperDownloadState } = await import(
      "../../voice/engines/localWhisper"
    );
    const { getOfflineDownloads: getFreshDownloads } = await import("../offlineDownloads");

    const seenA: Array<number | null> = [];
    const seenB: Array<number | null> = [];
    const p1 = preloadWhisperModel("tiny.en", (f) => seenA.push(f));
    const p2 = preloadWhisperModel("tiny.en", (f) => seenB.push(f));

    await settle(15);
    // Exactly ONE worker load message should be sent even with two concurrent callers.
    expect(posted).toHaveLength(1);
    expect(workerInstance).not.toBeNull();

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

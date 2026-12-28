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
import UpdateAvailableBanner from "../../components/UpdateAvailableBanner";
import { ConfirmDialogHost } from "../../components/ui";
import {
  OFFLINE_DOWNLOADS_STORAGE_KEY,
  getOfflineDownloads,
  reloadOfflineDownloadsFromStorage,
  removeOfflineDownload,
  upsertOfflineDownload,
} from "../offlineDownloads";
import { __resetPwaUpdateStateForTests, __setPwaUpdateStateForTests } from "../autoReload";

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

describe("Background offline downloads & Downloads screen", () => {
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

  it("keeps a download running across route unmounts and updates the shared registry", async () => {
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

    // Mount on /downloads, start download, then unmount & navigate away to /tasks.
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/downloads"]}>
          <div />
        </MemoryRouter>
      );
    });

    const task = startBackgroundLocalModelDownload(CUSTOM_MODEL_A);
    await settle(30);

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/tasks"]}>
          <div />
        </MemoryRouter>
      );
    });
    await settle(15);

    // Download MUST stay alive with no global download bar rendered.
    const active = getOfflineDownloads().filter(
      (d) => d.kind === "assistant" && d.id === CUSTOM_MODEL_A.id
    );
    expect(active).toHaveLength(1);
    expect(active[0].status).toBe("downloading");
    expect(active[0].percent).toBeGreaterThan(0);
    expect(host.querySelector('[data-testid="offline-downloads-bar"]')).toBeNull();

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

    shouldFail = false;
    const out = await downloadLocalModel(CUSTOM_MODEL_A, { preserveCompletedFiles: true });
    expect(out.urls).toHaveLength(2);
    expect(configFetches).toBe(1);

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

  it("renders Downloads with exactly two tabs (Files, Backups), three empty-hidden sections, single-section placement, and exact F3 wording", async () => {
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
          route: "/downloads?tab=files&focus=assistant",
          updatedAt: Date.now(),
        },
      ])
    );
    reloadOfflineDownloadsFromStorage();
    expect(getOfflineDownloads()[0].error).toBeNull();

    // Seed one user-paused item; Downloading & Available must show, Downloaded must be hidden.
    localStorage.setItem(
      "panga-offline-pack-downloads-v1",
      JSON.stringify({
        "assistant-lfm": {
          packId: "assistant-lfm",
          capability: "assistant",
          label: "LFM2.5 350M",
          state: "paused_user",
          pausedByUser: true,
          bytesDone: 50 * 1024 * 1024,
          bytesTotal: 297118588,
          percent: 18,
          requiredFreeBytes: null,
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
        <MemoryRouter initialEntries={["/downloads?tab=files"]}>
          <FreshDownloads />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });
    await settle();

    // Exactly two tabs: Files and Backups.
    const tabs = Array.from(host.querySelectorAll('[role="tab"]')).map((b) => b.textContent?.trim());
    expect(tabs).toEqual(["Files", "Backups"]);

    // Downloading & Available visible; Downloaded hidden because empty.
    const downloadingSection = host.querySelector('[data-testid="downloads-section-downloading"]')!;
    const downloadedSection = host.querySelector('[data-testid="downloads-section-downloaded"]');
    const availableSection = host.querySelector('[data-testid="downloads-section-available"]')!;
    expect(downloadingSection).not.toBeNull();
    expect(downloadedSection).toBeNull();
    expect(availableSection).not.toBeNull();

    // assistant-lfm appears in Downloading ONCE and NOT in Available.
    expect(downloadingSection.querySelectorAll('[data-testid="capability-card-assistant"]')).toHaveLength(1);
    expect(availableSection.querySelectorAll('[data-testid="capability-card-assistant"]')).toHaveLength(0);
    expect(downloadingSection.textContent).toContain("Paused · 18%");
    expect(downloadingSection.textContent).toContain("Resume");
    expect(downloadingSection.textContent).toContain("Cancel");

    // No banned wording anywhere on the screen.
    const text = host.textContent ?? "";
    expect(text).not.toContain("Keep Panga open");
    expect(text).not.toContain("open Panga to continue");
    expect(text).not.toContain("onnx-community/");
    expect(text).not.toContain("model_q4");
  });

  it("fetches and displays dictionary selections on /downloads?tab=files&focus=dictionary with retry on error", async () => {
    let failCatalog = true;
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/catalog.json")) {
        if (failCatalog) {
          return new Response("Server error", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            updatedAt: "2026-12-15T11:09:59.571Z",
            packs: [
              {
                id: "kiswahili",
                version: "2026.1",
                title: "Kiswahili (Wiktionary)",
                domain: "kiswahili",
                lang: "sw",
                entries: 21252,
                bytes: 365367,
                license: { name: "CC BY-SA 4.0", url: "https://example.com", attribution: "Wiktionary" },
                chunks: [{ file: "kiswahili/chunk-0.ndjson.gz", bytes: 365367, sha256: "abc" }],
              },
              {
                id: "oewn-en",
                version: "2024",
                title: "English (Open English WordNet)",
                domain: "language",
                lang: "en",
                entries: 135222,
                bytes: 6767961,
                license: { name: "CC BY 4.0", url: "https://example.com", attribution: "OEWN" },
                chunks: [{ file: "oewn-en/chunk-0.ndjson.gz", bytes: 6767961, sha256: "def" }],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchSpy);

    vi.resetModules();
    const { __resetDictDownloadsForTests } = await import("../../dict/packs");
    __resetDictDownloadsForTests();
    const { default: FreshDownloads } = await import("../../pages/Downloads");

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/downloads?tab=files&focus=dictionary"]}>
          <FreshDownloads />
        </MemoryRouter>
      );
    });
    await settle(40);

    // Failed fetch shows retry state instead of hiding dictionaries silently.
    const dictGroupError = host.querySelector('[data-testid="available-group-dictionary"]')!;
    expect(dictGroupError).not.toBeNull();
    expect(dictGroupError.textContent).toContain("Couldn't load dictionaries");
    const retryBtn = Array.from(dictGroupError.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Try again"
    )!;
    expect(retryBtn).toBeDefined();

    // Retrying loads both dictionary packs, puts English first, and expands More choices.
    failCatalog = false;
    await act(async () => {
      retryBtn.click();
    });
    await settle(40);

    const dictGroup = host.querySelector('[data-testid="available-group-dictionary"]')!;
    const enCard = dictGroup.querySelector('[data-testid="dict-pack-oewn-en"]')!;
    const swCard = dictGroup.querySelector('[data-testid="dict-pack-kiswahili"]')!;
    expect(enCard).not.toBeNull();
    expect(swCard).not.toBeNull();
    expect(enCard.classList.contains("is-focused")).toBe(true);
    expect(dictGroup.querySelector("details")?.open).toBe(true);
    expect((enCard.querySelector("button") as HTMLButtonElement).disabled).toBe(false);
    expect((swCard.querySelector("button") as HTMLButtonElement).disabled).toBe(false);
    __resetDictDownloadsForTests();
  });

  it("asks confirmation in UpdateAvailableBanner before reloading during an active download", async () => {
    __setPwaUpdateStateForTests({ updateAvailable: true, dismissed: false, applying: false });
    upsertOfflineDownload({
      id: "voice-en",
      kind: "speech",
      label: "Voice typing",
      status: "downloading",
      transport: "streaming",
      percent: 33,
      route: "/downloads?tab=files&focus=voice",
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/tasks"]}>
          <UpdateAvailableBanner />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });

    const updateBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Update now"
    )!;
    expect(updateBtn).toBeDefined();

    await act(async () => {
      updateBtn.click();
    });
    await settle();

    expect(document.body.textContent).toContain("Reload during download?");
    const keepBtn = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Keep downloading"
    )!;
    expect(keepBtn).toBeDefined();
    await act(async () => {
      keepBtn.click();
    });
    __resetPwaUpdateStateForTests();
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

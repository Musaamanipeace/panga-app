// src/offline/__tests__/downloadEngine.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PARTIAL_CHUNK_BYTES, PARTIALS_CACHE_NAME, RUNTIME_CACHE_NAME, TRANSFORMERS_CACHE_NAME } from "../store";

interface FakeCache {
  entries: Map<string, Response>;
  match: (req: RequestInfo | URL) => Promise<Response | undefined>;
  put: (req: RequestInfo | URL, res: Response) => Promise<void>;
  delete: (req: RequestInfo | URL) => Promise<boolean>;
  keys: () => Promise<Request[]>;
}

function createFakeCaches() {
  const stores = new Map<string, FakeCache>();
  const keyOf = (req: RequestInfo | URL): string => {
    if (typeof req === "string") return req;
    if (req instanceof URL) return req.toString();
    return req.url;
  };
  const open = async (name: string): Promise<FakeCache> => {
    let store = stores.get(name);
    if (!store) {
      const entries = new Map<string, Response>();
      store = {
        entries,
        async match(req) {
          const hit = entries.get(keyOf(req));
          return hit ? hit.clone() : undefined;
        },
        async put(req, res) {
          const buf = new Uint8Array(await res.arrayBuffer());
          const headers = new Headers(res.headers);
          entries.set(keyOf(req), new Response(buf, { status: res.status || 200, headers }));
        },
        async delete(req) {
          return entries.delete(keyOf(req));
        },
        async keys() {
          return Array.from(entries.keys()).map((u) => new Request(u));
        },
      };
      stores.set(name, store);
    }
    return store;
  };
  return {
    stores,
    api: {
      open,
      delete: async (name: string) => stores.delete(name),
      has: async (name: string) => stores.has(name),
      keys: async () => Array.from(stores.keys()),
      match: async (req: RequestInfo | URL) => {
        for (const s of stores.values()) {
          const m = await s.match(req);
          if (m) return m;
        }
        return undefined;
      },
    } as unknown as CacheStorage,
  };
}

describe("offline download engine", () => {
  const BIG_SIZE = PARTIAL_CHUNK_BYTES + 1024; // 16 MB + 1 KB -> 2 parts
  const SMALL_SIZE = 16;
  const ORT_JS_SIZE = 20;
  const ORT_WASM_SIZE = 32;
  const testPack = {
    id: "voice-en" as const,
    capability: "voice" as const,
    label: "English Voice",
    recommended: true,
    repo: "test-org/whisper-test",
    revision: "abc123",
    dtype: "q8",
    licence: "MIT",
    totalBytes: SMALL_SIZE + BIG_SIZE,
    files: [
      { path: "config.json", size: SMALL_SIZE },
      { path: "onnx/encoder_model_quantized.onnx", size: BIG_SIZE },
    ],
  };
  const ortFiles = [
    { name: "ort-wasm-simd-threaded.mjs", path: "/ort/ort-wasm-simd-threaded.mjs", size: ORT_JS_SIZE },
    { name: "ort-wasm-simd-threaded.wasm", path: "/ort/ort-wasm-simd-threaded.wasm", size: ORT_WASM_SIZE },
  ];

  let fakeCaches: ReturnType<typeof createFakeCaches>;
  let origCaches: CacheStorage | undefined;
  let origFetch: typeof globalThis.fetch;
  let origStorageDesc: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    fakeCaches = createFakeCaches();
    origCaches = globalThis.caches;
    origFetch = globalThis.fetch;
    origStorageDesc = Object.getOwnPropertyDescriptor(navigator, "storage");

    Object.defineProperty(globalThis, "caches", {
      configurable: true,
      value: fakeCaches.api,
    });
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        persisted: vi.fn(async () => true),
        persist: vi.fn(async () => true),
        estimate: vi.fn(async () => ({ quota: 1024 * 1024 * 1024, usage: 0 })),
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "caches", {
      configurable: true,
      value: origCaches,
    });
    globalThis.fetch = origFetch;
    if (origStorageDesc) {
      Object.defineProperty(navigator, "storage", origStorageDesc);
    } else {
      delete (navigator as { storage?: unknown }).storage;
    }
    vi.doUnmock("../manifest");
  });

  function mockTestManifest() {
    vi.doMock("../manifest", () => ({
      OFFLINE_MANIFEST: {
        schemaVersion: 1,
        generatedAt: "2026-12-27T00:00:00.000Z",
        ortRuntime: { version: "1.31.0-test", files: ortFiles },
        packs: [testPack],
      },
      getAllManifestPacks: () => [testPack],
      getAssistantPacks: () => [],
      getVoicePacks: () => [testPack],
      getManifestPack: (id: string) => (id === testPack.id ? testPack : undefined),
      getModelHostBase: () => "https://huggingface.co",
      getPackFileUrl: (pack: typeof testPack, filePath: string) =>
        `https://huggingface.co/${pack.repo}/resolve/${pack.revision}/${filePath}`,
      getCanonicalPackFileUrl: (pack: typeof testPack, filePath: string) =>
        `https://huggingface.co/${pack.repo}/resolve/${pack.revision}/${filePath}`,
      getOrtRuntimeInfo: () => ({ version: "1.31.0-test", files: ortFiles }),
      getPreferredOrtFiles: () => ortFiles,
      formatPackSize: (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`,
    }));
  }

  function installFetchMock(opts: {
    failRangePart?: number;
    shortSmallFile?: boolean;
    rangeRequests?: string[];
  } = {}) {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "/ort/ort-wasm-simd-threaded.mjs") {
        return new Response(new Uint8Array(ORT_JS_SIZE), { status: 200 });
      }
      if (url === "/ort/ort-wasm-simd-threaded.wasm") {
        return new Response(new Uint8Array(ORT_WASM_SIZE), { status: 200 });
      }
      if (url.endsWith("/config.json")) {
        const size = opts.shortSmallFile ? SMALL_SIZE - 5 : SMALL_SIZE;
        return new Response(new Uint8Array(size), { status: 200 });
      }
      if (url.endsWith("/onnx/encoder_model_quantized.onnx")) {
        const rangeHeader =
          init?.headers instanceof Headers
            ? init.headers.get("Range")
            : (init?.headers as Record<string, string> | undefined)?.Range;
        if (rangeHeader) {
          opts.rangeRequests?.push(rangeHeader);
          const match = /bytes=(\d+)-(\d+)/.exec(rangeHeader);
          const start = Number(match?.[1] ?? 0);
          const end = Number(match?.[2] ?? BIG_SIZE - 1);
          const partIndex = Math.floor(start / PARTIAL_CHUNK_BYTES);
          if (opts.failRangePart === partIndex) {
            return new Response("boom", { status: 503 });
          }
          const len = end - start + 1;
          return new Response(new Uint8Array(len), {
            status: 206,
            headers: {
              "Content-Range": `bytes ${start}-${end}/${BIG_SIZE}`,
              "Content-Length": String(len),
            },
          });
        }
        return new Response(new Uint8Array(BIG_SIZE), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
  }

  it("rises in progress across 16 MB parts and reaches ready only after saving all files + ort runtime", async () => {
    mockTestManifest();
    const rangeRequests: string[] = [];
    installFetchMock({ rangeRequests });

    const { startPackDownload, subscribePackDownloads, getPackDownloadSnapshot, __resetOfflineDownloadsForTests } =
      await import("../download");
    const { getPackStatus } = await import("../store");
    __resetOfflineDownloadsForTests();

    const percents: number[] = [];
    const unsub = subscribePackDownloads(() => {
      percents.push(getPackDownloadSnapshot("voice-en").percent);
    });

    const finalSnap = await startPackDownload("voice-en");
    unsub();

    expect(finalSnap.state).toBe("ready");
    expect(finalSnap.percent).toBe(100);
    expect(rangeRequests).toEqual([
      `bytes=0-${PARTIAL_CHUNK_BYTES - 1}`,
      `bytes=${PARTIAL_CHUNK_BYTES}-${BIG_SIZE - 1}`,
    ]);
    expect(percents.some((p) => p > 0 && p < 100)).toBe(true);
    expect((await getPackStatus("voice-en")).ready).toBe(true);
    // Partials must be cleaned up after assembly.
    const partials = fakeCaches.stores.get(PARTIALS_CACHE_NAME);
    expect(partials?.entries.size ?? 0).toBe(0);
    // Both /ort/ files must be cached.
    const runtime = fakeCaches.stores.get(RUNTIME_CACHE_NAME);
    expect(runtime?.entries.size).toBe(2);
  });

  it("reloads as paused and resumes by fetching only missing parts", async () => {
    mockTestManifest();
    const firstRanges: string[] = [];
    installFetchMock({ failRangePart: 1, rangeRequests: firstRanges });

    const dl1 = await import("../download");
    dl1.__resetOfflineDownloadsForTests();
    const errSnap = await dl1.startPackDownload("voice-en");
    expect(errSnap.state).toBe("error");
    expect(firstRanges).toHaveLength(2);

    // Simulate reload with in-flight state stored.
    const stored = JSON.parse(localStorage.getItem("panga-offline-pack-downloads-v1") ?? "{}");
    stored["voice-en"].state = "downloading";
    localStorage.setItem("panga-offline-pack-downloads-v1", JSON.stringify(stored));

    vi.resetModules();
    mockTestManifest();
    const secondRanges: string[] = [];
    installFetchMock({ rangeRequests: secondRanges });

    const dl2 = await import("../download");
    dl2.__resetOfflineDownloadsForTests();
    expect(dl2.getPackDownloadSnapshot("voice-en").state).toBe("paused");

    const resumed = await dl2.startPackDownload("voice-en");
    expect(resumed.state).toBe("ready");
    // Only part 1 should be requested on resume.
    expect(secondRanges).toEqual([`bytes=${PARTIAL_CHUNK_BYTES}-${BIG_SIZE - 1}`]);
  });

  it("cancel deletes partials and cached files leaving nothing for the pack", async () => {
    mockTestManifest();
    installFetchMock({ failRangePart: 1 });

    const { startPackDownload, cancelPackDownload, getPackDownloadSnapshot, __resetOfflineDownloadsForTests } =
      await import("../download");
    __resetOfflineDownloadsForTests();

    await startPackDownload("voice-en");
    expect(fakeCaches.stores.get(PARTIALS_CACHE_NAME)?.entries.size).toBeGreaterThan(0);
    expect(fakeCaches.stores.get(TRANSFORMERS_CACHE_NAME)?.entries.size).toBeGreaterThan(0);

    await cancelPackDownload("voice-en");
    expect(getPackDownloadSnapshot("voice-en").state).toBe("not_downloaded");
    expect(fakeCaches.stores.get(PARTIALS_CACHE_NAME)?.entries.size ?? 0).toBe(0);
    expect(fakeCaches.stores.get(TRANSFORMERS_CACHE_NAME)?.entries.size ?? 0).toBe(0);
  });

  it("never marks a short file ready", async () => {
    mockTestManifest();
    installFetchMock({ shortSmallFile: true });

    const { startPackDownload, __resetOfflineDownloadsForTests } = await import("../download");
    const { getPackStatus } = await import("../store");
    __resetOfflineDownloadsForTests();

    const snap = await startPackDownload("voice-en");
    expect(snap.state).toBe("error");
    expect((await getPackStatus("voice-en")).ready).toBe(false);

    // Also verify getPackStatus rejects a manually corrupted short entry even if /ort/ is present.
    const cache = await fakeCaches.api.open(TRANSFORMERS_CACHE_NAME);
    const runtime = await fakeCaches.api.open(RUNTIME_CACHE_NAME);
    await cache.put(
      `https://huggingface.co/${testPack.repo}/resolve/${testPack.revision}/config.json`,
      new Response(new Uint8Array(SMALL_SIZE - 1), { status: 200 }),
    );
    await cache.put(
      `https://huggingface.co/${testPack.repo}/resolve/${testPack.revision}/onnx/encoder_model_quantized.onnx`,
      new Response(new Uint8Array(BIG_SIZE), { status: 200 }),
    );
    await runtime.put(ortFiles[0].path, new Response(new Uint8Array(ORT_JS_SIZE), { status: 200 }));
    await runtime.put(ortFiles[1].path, new Response(new Uint8Array(ORT_WASM_SIZE), { status: 200 }));
    expect((await getPackStatus("voice-en")).ready).toBe(false);
  });

  it("refuses to start when free space is under twice the pack size", async () => {
    mockTestManifest();
    installFetchMock();
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        persisted: vi.fn(async () => true),
        persist: vi.fn(async () => true),
        estimate: vi.fn(async () => ({
          quota: testPack.totalBytes, // < 2x pack size
          usage: 0,
        })),
      },
    });

    const { startPackDownload, __resetOfflineDownloadsForTests } = await import("../download");
    __resetOfflineDownloadsForTests();

    const snap = await startPackDownload("voice-en");
    expect(snap.state).toBe("error");
    expect(snap.error?.toLowerCase()).toContain("not enough free space");
  });

  it("verifies real manifest.json has pinned SHAs and valid ort runtime metadata", async () => {
    const { getAllManifestPacks, getPreferredOrtFiles, getOrtRuntimeInfo } = await import("../manifest");
    const packs = getAllManifestPacks();
    expect(packs.length).toBe(6);
    for (const pack of packs) {
      expect(pack.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(pack.files.length).toBeGreaterThan(0);
      expect(pack.totalBytes).toBe(pack.files.reduce((s, f) => s + f.size, 0));
    }
    expect(getOrtRuntimeInfo().version.length).toBeGreaterThan(0);
    expect(getPreferredOrtFiles()).toHaveLength(2);
  });
});

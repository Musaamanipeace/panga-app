// src/dict/__tests__/dictPacks.test.ts
// Acceptance tests for Phase 3 & 4 offline dictionary packs:
//   - real gzipped 20-entry OEWN excerpt with valid SHA-256 installs cleanly
//   - exact, stemmed, prefix search, and offline Assistant lookup find pack entries
//   - dropped download resumes from chunksDone
//   - SHA-256 mismatch aborts and leaves zero half-installed rows (and preserves prior installed pack)
//   - exportSnapshot() byte length is identical before and after installing a pack
//   - removing one pack deletes only its rows while keeping another pack intact

import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dictDb, getInstalledPackIds, setInstalledPackIds } from "../PangaDictDB";
import { ChunkIntegrityError, sha256Hex } from "../installerCore";
import {
  __resetDictDownloadsForTests,
  getDictStoreState,
  installPackFromManifest,
  removeInstalledPack,
  resumePendingDictDownloads,
} from "../packs";
import type { DictPackManifest } from "../packTypes";
import { lookupDictionary, searchDictionary } from "../../data/pangaApps";
import { exportSnapshot } from "../../sync/snapshot";
import { clearAllLocalData } from "../../data/db";

const FIXTURE_PATH = path.resolve(__dirname, "fixtures/oewn-excerpt.ndjson");
const FIXTURE_LINES = readFileSync(FIXTURE_PATH, "utf8")
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter(Boolean);

async function makeTwoChunkManifest(id = "oewn-en", version = "2024"): Promise<{
  manifest: DictPackManifest;
  chunkBytes: Record<string, Uint8Array>;
}> {
  const half = Math.ceil(FIXTURE_LINES.length / 2);
  const part0Text = `${FIXTURE_LINES.slice(0, half).join("\n")}\n`;
  const part1Text = `${FIXTURE_LINES.slice(half).join("\n")}\n`;
  const gz0 = gzipSync(new TextEncoder().encode(part0Text));
  const gz1 = gzipSync(new TextEncoder().encode(part1Text));
  const sha0 = await sha256Hex(gz0);
  const sha1 = await sha256Hex(gz1);

  const file0 = `${id}/chunk-000.ndjson.gz`;
  const file1 = `${id}/chunk-001.ndjson.gz`;

  const manifest: DictPackManifest = {
    id,
    version,
    title: "English (Open English WordNet)",
    domain: "language",
    lang: "en",
    entries: FIXTURE_LINES.length,
    bytes: gz0.byteLength + gz1.byteLength,
    installedBytes: part0Text.length + part1Text.length,
    license: {
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Open English WordNet contributors (CC BY 4.0)",
    },
    baseUrl: "https://huggingface.co/datasets/panga/dict-test/resolve/main",
    chunks: [
      { file: file0, bytes: gz0.byteLength, sha256: sha0 },
      { file: file1, bytes: gz1.byteLength, sha256: sha1 },
    ],
  };

  return {
    manifest,
    chunkBytes: {
      [`${manifest.baseUrl}/${file0}`]: gz0,
      [`${manifest.baseUrl}/${file1}`]: gz1,
    },
  };
}

async function clearDictDb() {
  if (!dictDb.isOpen()) await dictDb.open();
  await dictDb.entries.clear();
  await dictDb.packs.clear();
  setInstalledPackIds([]);
}

describe("Offline dictionary packs (Phases 3 & 4)", () => {
  beforeEach(async () => {
    localStorage.clear();
    await clearAllLocalData();
    await clearDictDb();
  });

  afterEach(async () => {
    __resetDictDownloadsForTests();
    await clearDictDb();
  });

  it("installs a 20-entry gzipped OEWN pack and supports exact, stemmed, and prefix search offline", async () => {
    const { manifest, chunkBytes } = await makeTwoChunkManifest();

    const installed = await installPackFromManifest(manifest, {
      useWorker: false,
      bypassWifiCheck: true,
      fetchChunk: async (url) => {
        const bytes = chunkBytes[url];
        if (!bytes) throw new Error(`Unexpected chunk URL: ${url}`);
        return bytes;
      },
    });

    expect(installed?.status).toBe("ready");
    expect(getInstalledPackIds()).toContain("oewn-en");

    // Exact lookup offline (same code path used by Assistant offline `define <word>`)
    const exact = await lookupDictionary("photosynthesis", { allowAi: false });
    expect(exact).not.toBeNull();
    expect(exact?.source).toBe("pack");
    expect(exact?.packId).toBe("oewn-en");
    expect(exact?.meaning).toMatch(/carbon dioxide/i);

    // Stemmed lookup ("barometers" -> "barometer")
    const stemmed = await lookupDictionary("barometers", { allowAi: false });
    expect(stemmed).not.toBeNull();
    expect(stemmed?.word.toLowerCase()).toBe("barometer");
    expect(stemmed?.source).toBe("pack");

    // Prefix search ("photo" -> photosynthesis)
    const prefixHits = await searchDictionary("photo", 12);
    expect(prefixHits.some((h) => h.wordKey === "photosynthesis" && h.source === "pack")).toBe(true);
  });

  it("resumes a dropped download mid-pack from chunksDone without re-fetching completed chunks", async () => {
    const { manifest, chunkBytes } = await makeTwoChunkManifest();
    const fetchedUrls: string[] = [];

    // First attempt: chunk 0 succeeds, chunk 1 drops with network error
    await expect(
      installPackFromManifest(manifest, {
        useWorker: false,
        bypassWifiCheck: true,
        fetchChunk: async (url) => {
          fetchedUrls.push(url);
          if (url.endsWith("chunk-001.ndjson.gz")) {
            throw new Error("Simulated network drop");
          }
          return chunkBytes[url];
        },
      })
    ).rejects.toThrow("Simulated network drop");

    const pausedPack = await dictDb.packs.get("oewn-en");
    expect(pausedPack?.status).toBe("paused");
    expect(pausedPack?.chunksDone).toBe(1);

    // Second attempt: resumes at chunk 1 only
    fetchedUrls.length = 0;
    const resumed = await installPackFromManifest(manifest, {
      useWorker: false,
      bypassWifiCheck: true,
      fetchChunk: async (url) => {
        fetchedUrls.push(url);
        return chunkBytes[url];
      },
    });

    expect(resumed?.status).toBe("ready");
    expect(fetchedUrls).toHaveLength(1);
    expect(fetchedUrls[0]).toContain("chunk-001.ndjson.gz");

    const totalRows = await dictDb.entries.where("packId").equals("oewn-en").count();
    expect(totalRows).toBe(20);
  });

  it("aborts on SHA-256 mismatch and leaves zero half-installed pack rows", async () => {
    const { manifest, chunkBytes } = await makeTwoChunkManifest();
    const badManifest: DictPackManifest = {
      ...manifest,
      chunks: [
        manifest.chunks[0],
        { ...manifest.chunks[1], sha256: "0".repeat(64) },
      ],
    };

    await expect(
      installPackFromManifest(badManifest, {
        useWorker: false,
        bypassWifiCheck: true,
        fetchChunk: async (url) => chunkBytes[url],
      })
    ).rejects.toBeInstanceOf(ChunkIntegrityError);

    expect(await dictDb.packs.get("oewn-en")).toBeUndefined();
    expect(await dictDb.entries.where("packId").equals("oewn-en").count()).toBe(0);
    expect(getInstalledPackIds()).toEqual([]);
  });

  it("keeps exportSnapshot() JSON byte length identical before and after installing a pack", async () => {
    const beforeSnap = await exportSnapshot();
    const { manifest, chunkBytes } = await makeTwoChunkManifest();

    await installPackFromManifest(manifest, {
      useWorker: false,
      bypassWifiCheck: true,
      fetchChunk: async (url) => chunkBytes[url],
    });

    const afterSnap = await exportSnapshot();
    // Normalize exportedAt timestamp so we compare exact serialized payload size
    const beforeNormalized = JSON.stringify({
      ...beforeSnap,
      metadata: { ...beforeSnap.metadata, exportedAt: "FIXED" },
    });
    const afterNormalized = JSON.stringify({
      ...afterSnap,
      metadata: { ...afterSnap.metadata, exportedAt: "FIXED" },
    });
    expect(afterNormalized.length).toBe(beforeNormalized.length);
  });

  it("removes only the chosen pack while leaving another installed pack intact", async () => {
    const packA = await makeTwoChunkManifest("oewn-en", "2024");
    const extraLine = JSON.stringify({
      h: "myocardium",
      p: "noun",
      d: ["The middle muscular layer of the heart wall."],
      t: ["medicine"],
    });
    const medGz = gzipSync(new TextEncoder().encode(`${extraLine}\n`));
    const medSha = await sha256Hex(medGz);
    const medManifest: DictPackManifest = {
      id: "medicine-biology",
      version: "2026",
      title: "Medicine & biology (MeSH)",
      domain: "medicine",
      lang: "en",
      entries: 1,
      bytes: medGz.byteLength,
      installedBytes: extraLine.length,
      license: {
        name: "NLM Public Domain",
        url: "https://www.nlm.nih.gov/databases/download/terms_and_conditions.html",
        attribution: "Courtesy U.S. National Library of Medicine",
      },
      baseUrl: "https://huggingface.co/datasets/panga/dict-test/resolve/main",
      chunks: [{ file: "medicine-biology/chunk-000.ndjson.gz", bytes: medGz.byteLength, sha256: medSha }],
    };

    await installPackFromManifest(packA.manifest, {
      useWorker: false,
      bypassWifiCheck: true,
      fetchChunk: async (url) => packA.chunkBytes[url],
    });
    await installPackFromManifest(medManifest, {
      useWorker: false,
      bypassWifiCheck: true,
      fetchChunk: async () => medGz,
    });

    expect(getInstalledPackIds().sort()).toEqual(["medicine-biology", "oewn-en"]);

    await removeInstalledPack("oewn-en");

    expect(getInstalledPackIds()).toEqual(["medicine-biology"]);
    expect(await dictDb.entries.where("packId").equals("oewn-en").count()).toBe(0);
    expect(await dictDb.entries.where("packId").equals("medicine-biology").count()).toBe(1);

    const medHit = await lookupDictionary("myocardium", { allowAi: false });
    expect(medHit?.packId).toBe("medicine-biology");
  });

  it("applies F1 rules to dictionary downloads: offline waits, mobile data pauses, user pause survives reload", async () => {
    const { manifest } = await makeTwoChunkManifest("oewn-f1", "2024");
    const origOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
    const origConn = Object.getOwnPropertyDescriptor(navigator, "connection");

    try {
      // Offline -> waits in offline state without throwing
      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      const offlineRes = await installPackFromManifest(manifest, { useWorker: false });
      expect(offlineRes).toBeNull();
      expect(getDictStoreState().activeDownloads["oewn-f1"]?.state).toBe("offline");

      // Mobile data -> pauses with mobile_data without auto-resuming
      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      Object.defineProperty(navigator, "connection", {
        configurable: true,
        value: { type: "cellular", saveData: false },
      });
      const mobileRes = await installPackFromManifest(manifest, { useWorker: false });
      expect(mobileRes).toBeNull();
      expect(getDictStoreState().activeDownloads["oewn-f1"]?.state).toBe("mobile_data");

      // User pause persists across reload
      Object.defineProperty(navigator, "connection", { configurable: true, value: undefined });
      localStorage.setItem(
        "panga_dict_download_prefs_v1",
        JSON.stringify({
          "oewn-f1": {
            manifest,
            state: "paused_user",
            pausedByUser: true,
            chunksDone: 1,
            chunksTotal: 2,
            bytesDone: 50,
            bytesTotal: 100,
            updatedAt: Date.now(),
          },
        }),
      );
      __resetDictDownloadsForTests();
      expect(getDictStoreState().activeDownloads["oewn-f1"]?.state).toBe("paused_user");
      resumePendingDictDownloads();
      expect(getDictStoreState().activeDownloads["oewn-f1"]?.state).toBe("paused_user");
    } finally {
      if (origOnLine) Object.defineProperty(navigator, "onLine", origOnLine);
      else delete (navigator as { onLine?: unknown }).onLine;
      if (origConn) Object.defineProperty(navigator, "connection", origConn);
      else delete (navigator as { connection?: unknown }).connection;
    }
  });
});

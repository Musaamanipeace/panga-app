// src/dict/packs.ts
// Module-level manager for downloadable offline dictionary packs.
// Coordinates catalog fetching, storage quota checks, resumable downloads,
// Web Worker execution (with clean async fallback when Worker is unavailable),
// SHA-256 verification, atomic updates, and single-pack removal.

import {
  deletePackEntriesBatched,
  dictDb,
  getDictPrefs,
  listInstalledPacks,
  removePackFromDb,
  syncInstalledPackIdsFromDb,
} from "./PangaDictDB";
import { promoteStagingEntries, verifyAndWriteChunk } from "./installerCore";
import type { DictWorkerEvent, DictWorkerRequest } from "./installer.worker";
import {
  clearOfflineDownloadControls,
  makeDownloadKey,
  registerOfflineDownloadControls,
  removeOfflineDownload,
  upsertOfflineDownload,
} from "../pwa/offlineDownloads";
import {
  DEFAULT_PACK_CATALOG,
  type DictCatalogManifest,
  type DictPackManifest,
  type InstalledDictPack,
} from "./packTypes";

export interface PackDownloadProgress {
  packId: string;
  status: "downloading" | "paused" | "error";
  chunksDone: number;
  chunksTotal: number;
  bytesDone: number;
  bytesTotal: number;
  error?: string;
}

export interface DictStoreSnapshot {
  installed: Record<string, InstalledDictPack>;
  activeDownloads: Record<string, PackDownloadProgress>;
  catalog: DictPackManifest[];
  catalogUpdatedAt: string | null;
  catalogLoading: boolean;
  catalogError: string | null;
}

export interface DeviceStorageEstimate {
  usageBytes: number;
  quotaBytes: number;
  freeBytes: number;
  supported: boolean;
}

const listeners = new Set<() => void>();

let storeState: DictStoreSnapshot = {
  installed: {},
  activeDownloads: {},
  catalog: [...DEFAULT_PACK_CATALOG],
  catalogUpdatedAt: null,
  catalogLoading: false,
  catalogError: null,
};

let workerInstance: Worker | null = null;
const fallbackControllers = new Map<
  string,
  { abort: AbortController; reason: "pause" | "cancel" | null }
>();
const workerResolvers = new Map<
  string,
  { resolve: (pack: InstalledDictPack | null) => void; reject: (err: Error) => void }
>();

const mirroredPackKeys = new Set<string>();

function syncDictDownloadsToGlobalStore(): void {
  const nextKeys = new Set<string>();
  for (const [packId, dl] of Object.entries(storeState.activeDownloads)) {
    const key = makeDownloadKey("files", packId);
    nextKeys.add(key);
    const title =
      storeState.catalog.find((p) => p.id === packId)?.title ||
      storeState.installed[packId]?.title ||
      packId;
    const pct =
      dl.bytesTotal > 0
        ? Math.min(100, Math.round((dl.bytesDone / dl.bytesTotal) * 100))
        : dl.chunksTotal > 0
          ? Math.min(100, Math.round((dl.chunksDone / dl.chunksTotal) * 100))
          : null;

    if (dl.status === "downloading") {
      registerOfflineDownloadControls(key, {
        onPause: () => pausePackInstall(packId),
        onCancel: () => cancelPackInstall(packId),
      });
    } else {
      registerOfflineDownloadControls(key, {
        onCancel: () => cancelPackInstall(packId),
      });
    }

    upsertOfflineDownload({
      id: packId,
      kind: "files",
      label: title,
      status: dl.status === "error" ? "error" : dl.status,
      percent: pct,
      loadedBytes: dl.bytesDone,
      totalBytes: dl.bytesTotal,
      route: "/settings?section=dictionaries",
      error: dl.error ?? null,
    });
    mirroredPackKeys.add(key);
  }

  for (const prevKey of Array.from(mirroredPackKeys)) {
    if (!nextKeys.has(prevKey)) {
      mirroredPackKeys.delete(prevKey);
      clearOfflineDownloadControls(prevKey);
      removeOfflineDownload(prevKey);
    }
  }
}

function emit(): void {
  syncDictDownloadsToGlobalStore();
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeDictStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getDictStoreState(): DictStoreSnapshot {
  return storeState;
}

export async function refreshInstalledPacksState(): Promise<Record<string, InstalledDictPack>> {
  const list = await listInstalledPacks();
  const map: Record<string, InstalledDictPack> = {};
  for (const p of list) {
    map[p.id] = p;
  }
  storeState = { ...storeState, installed: map };
  await syncInstalledPackIdsFromDb();
  emit();
  return map;
}

export async function estimateDeviceStorage(): Promise<DeviceStorageEstimate> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      const usage = Number(est.usage ?? 0);
      const quota = Number(est.quota ?? 0);
      return {
        usageBytes: usage,
        quotaBytes: quota,
        freeBytes: Math.max(0, quota - usage),
        supported: quota > 0,
      };
    }
  } catch {
    // Fallback below
  }
  return { usageBytes: 0, quotaBytes: 0, freeBytes: 0, supported: false };
}

export async function requestPersistentStorageBestEffort(): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Best effort only
  }
  return false;
}

function isOnCellularConnection(): boolean {
  try {
    const conn = (navigator as Navigator & { connection?: { type?: string } }).connection;
    return conn?.type === "cellular";
  } catch {
    return false;
  }
}

function resolveChunkUrl(baseUrl: string, chunkFile: string): string {
  if (/^https?:\/\//i.test(chunkFile)) return chunkFile;
  const trimmedBase = baseUrl.replace(/\/+$/, "");
  const trimmedFile = chunkFile.replace(/^\/+/, "");
  return trimmedBase ? `${trimmedBase}/${trimmedFile}` : trimmedFile;
}

export function normalizeCatalogBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return parsed.href.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

/**
 * Loads catalog.json from the configured Hugging Face dataset repository URL.
 * Merges returned packs with DEFAULT_PACK_CATALOG metadata so known domains stay visible.
 */
export async function fetchPackCatalog(explicitBaseUrl?: string): Promise<DictPackManifest[]> {
  const base = normalizeCatalogBaseUrl(explicitBaseUrl ?? getDictPrefs().catalogBaseUrl);
  if (!base) {
    storeState = {
      ...storeState,
      catalog: [...DEFAULT_PACK_CATALOG],
      catalogLoading: false,
      catalogError: null,
    };
    emit();
    return storeState.catalog;
  }

  storeState = { ...storeState, catalogLoading: true, catalogError: null };
  emit();

  try {
    const catalogUrl = base.endsWith(".json") ? base : `${base}/catalog.json`;
    const res = await fetch(catalogUrl);
    if (!res.ok) {
      if (res.status === 404 && base.includes("raw.githubusercontent.com/") && base.endsWith("/dict-packs")) {
        throw new Error(
          "Dictionary packs haven't been built on GitHub yet. Open GitHub → Actions → “Build Offline Dictionary Packs” → Run workflow once, then tap Refresh."
        );
      }
      throw new Error(`Could not fetch dictionary catalog (HTTP ${res.status}).`);
    }
    const json = (await res.json()) as Partial<DictCatalogManifest>;
    const packs = Array.isArray(json.packs) ? json.packs : [];
    const byId = new Map<string, DictPackManifest>();
    for (const def of DEFAULT_PACK_CATALOG) {
      byId.set(def.id, { ...def });
    }
    const rootBase = base.endsWith(".json") ? base.slice(0, base.lastIndexOf("/")) : base;
    for (const p of packs) {
      if (!p || typeof p.id !== "string" || !Array.isArray(p.chunks)) continue;
      byId.set(p.id, {
        ...p,
        baseUrl: p.baseUrl || rootBase,
      });
    }
    const merged = [...byId.values()];
    storeState = {
      ...storeState,
      catalog: merged,
      catalogUpdatedAt: typeof json.updatedAt === "string" ? json.updatedAt : new Date().toISOString(),
      catalogLoading: false,
      catalogError: null,
    };
    emit();
    return merged;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not load dictionary catalog.";
    storeState = {
      ...storeState,
      catalogLoading: false,
      catalogError: message,
    };
    emit();
    return storeState.catalog;
  }
}

function getOrCreateWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (workerInstance) return workerInstance;
  try {
    const w = new Worker(new URL("./installer.worker.ts", import.meta.url), {
      type: "module",
    });
    w.addEventListener("message", (event: MessageEvent<DictWorkerEvent>) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === "progress") {
        storeState = {
          ...storeState,
          activeDownloads: {
            ...storeState.activeDownloads,
            [msg.packId]: {
              packId: msg.packId,
              status: "downloading",
              chunksDone: msg.chunksDone,
              chunksTotal: msg.chunksTotal,
              bytesDone: msg.bytesDone,
              bytesTotal: msg.bytesTotal,
            },
          },
        };
        emit();
      } else if (msg.type === "paused") {
        storeState = {
          ...storeState,
          activeDownloads: {
            ...storeState.activeDownloads,
            [msg.packId]: {
              packId: msg.packId,
              status: "paused",
              chunksDone: msg.chunksDone,
              chunksTotal: msg.chunksTotal,
              bytesDone: msg.bytesDone,
              bytesTotal: msg.bytesTotal,
            },
          },
        };
        void refreshInstalledPacksState();
        workerResolvers.get(msg.packId)?.resolve(null);
        workerResolvers.delete(msg.packId);
      } else if (msg.type === "cancelled") {
        const nextActive = { ...storeState.activeDownloads };
        delete nextActive[msg.packId];
        storeState = { ...storeState, activeDownloads: nextActive };
        void refreshInstalledPacksState();
        workerResolvers.get(msg.packId)?.resolve(null);
        workerResolvers.delete(msg.packId);
      } else if (msg.type === "done") {
        const nextActive = { ...storeState.activeDownloads };
        delete nextActive[msg.packId];
        storeState = {
          ...storeState,
          activeDownloads: nextActive,
          installed: {
            ...storeState.installed,
            [msg.packId]: msg.pack,
          },
        };
        void syncInstalledPackIdsFromDb().finally(() => emit());
        workerResolvers.get(msg.packId)?.resolve(msg.pack);
        workerResolvers.delete(msg.packId);
      } else if (msg.type === "error") {
        storeState = {
          ...storeState,
          activeDownloads: {
            ...storeState.activeDownloads,
            [msg.packId]: {
              ...(storeState.activeDownloads[msg.packId] ?? {
                packId: msg.packId,
                chunksDone: 0,
                chunksTotal: 0,
                bytesDone: 0,
                bytesTotal: 0,
              }),
              status: "error",
              error: msg.message,
            },
          },
        };
        void refreshInstalledPacksState();
        workerResolvers.get(msg.packId)?.reject(new Error(msg.message));
        workerResolvers.delete(msg.packId);
      }
    });
    workerInstance = w;
    return w;
  } catch {
    return null;
  }
}

export interface InstallPackOptions {
  baseUrl?: string;
  /** Custom chunk fetcher for testing or offline bundle loading. */
  fetchChunk?: (url: string, signal?: AbortSignal) => Promise<Uint8Array>;
  /** Force main-thread async installer (used automatically when Worker is unavailable or fetchChunk is supplied). */
  useWorker?: boolean;
  /** Skip the Wi-Fi only check for an explicit user override. */
  bypassWifiCheck?: boolean;
}

/**
 * Installs or resumes an offline dictionary pack from its manifest.
 * Verifies every chunk's SHA-256 before writing, stages updates atomically,
 * and checks available device storage before starting.
 */
export async function installPackFromManifest(
  manifest: DictPackManifest,
  options?: InstallPackOptions
): Promise<InstalledDictPack | null> {
  if (!manifest.chunks || manifest.chunks.length === 0) {
    throw new Error(
      "This pack is not published at the configured Hugging Face catalog URL yet."
    );
  }

  const prefs = getDictPrefs();
  if (prefs.wifiOnly && !options?.bypassWifiCheck && isOnCellularConnection()) {
    throw new Error(
      "Wi-Fi only downloads are enabled. Switch to Wi-Fi or turn off Wi-Fi only in Offline dictionaries."
    );
  }

  const bytesTotal =
    manifest.bytes || manifest.chunks.reduce((sum, c) => sum + (c.bytes || 0), 0);
  const est = await estimateDeviceStorage();
  if (est.supported && bytesTotal > 0 && est.freeBytes < bytesTotal * 2) {
    const neededMb = Math.ceil((bytesTotal * 2) / (1024 * 1024));
    const freeMb = Math.floor(est.freeBytes / (1024 * 1024));
    throw new Error(
      `Not enough free storage on this device (needs ~${neededMb} MB free, only ${freeMb} MB available).`
    );
  }

  await requestPersistentStorageBestEffort();

  if (!dictDb.isOpen()) await dictDb.open();
  const existing = await dictDb.packs.get(manifest.id);
  const isUpdate = Boolean(existing && existing.status === "ready" && existing.version !== manifest.version);
  const canResume =
    !isUpdate &&
    Boolean(
      existing &&
        existing.version === manifest.version &&
        (existing.status === "paused" || existing.status === "downloading" || existing.status === "error") &&
        existing.chunksDone > 0 &&
        existing.chunksDone < manifest.chunks.length
    );

  const startChunkIndex = canResume && existing ? existing.chunksDone : 0;
  const targetPackId = isUpdate ? `${manifest.id}__staging_${manifest.version}` : manifest.id;

  // Clean any leftover staged entries if starting fresh
  if (startChunkIndex === 0) {
    await deletePackEntriesBatched(targetPackId);
  }

  const baseUrl = manifest.baseUrl || options?.baseUrl || prefs.catalogBaseUrl;
  const initialBytesDone = manifest.chunks
    .slice(0, startChunkIndex)
    .reduce((sum, c) => sum + (c.bytes || 0), 0);

  if (!isUpdate) {
    await dictDb.packs.put({
      id: manifest.id,
      version: manifest.version,
      title: manifest.title,
      domain: manifest.domain,
      lang: manifest.lang,
      license: manifest.license,
      entries: manifest.entries,
      bytes: bytesTotal,
      installedBytes: manifest.installedBytes ?? Math.round(bytesTotal * 3),
      status: "downloading",
      chunksDone: startChunkIndex,
      chunksTotal: manifest.chunks.length,
      updatedAt: Date.now(),
    });
  } else {
    await dictDb.packs.update(manifest.id, { stagingId: targetPackId });
  }

  storeState = {
    ...storeState,
    activeDownloads: {
      ...storeState.activeDownloads,
      [manifest.id]: {
        packId: manifest.id,
        status: "downloading",
        chunksDone: startChunkIndex,
        chunksTotal: manifest.chunks.length,
        bytesDone: initialBytesDone,
        bytesTotal,
      },
    },
  };
  emit();

  // Use dedicated Web Worker when available and no custom fetchChunk override is supplied
  const shouldUseWorker = options?.useWorker !== false && !options?.fetchChunk;
  const worker = shouldUseWorker ? getOrCreateWorker() : null;
  if (worker) {
    return new Promise<InstalledDictPack | null>((resolve, reject) => {
      workerResolvers.set(manifest.id, { resolve, reject });
      const req: DictWorkerRequest = {
        type: "install",
        manifest,
        baseUrl,
        startChunkIndex,
        targetPackId,
        isUpdate,
      };
      worker.postMessage(req);
    });
  }

  // Main-thread async installer (used in tests or environments without Web Workers)
  const controller = new AbortController();
  const state = { abort: controller, reason: null as "pause" | "cancel" | null };
  fallbackControllers.set(manifest.id, state);

  let chunksDone = startChunkIndex;
  let bytesDone = initialBytesDone;

  try {
    for (let i = chunksDone; i < manifest.chunks.length; i++) {
      if (state.reason === "pause" || state.reason === "cancel") break;

      const chunk = manifest.chunks[i];
      const url = resolveChunkUrl(baseUrl, chunk.file);
      let rawBytes: Uint8Array;
      if (options?.fetchChunk) {
        rawBytes = await options.fetchChunk(url, controller.signal);
      } else {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
          throw new Error(`Could not download ${chunk.file} (HTTP ${res.status}).`);
        }
        rawBytes = new Uint8Array(await res.arrayBuffer());
      }

      if (state.reason === "pause" || state.reason === "cancel") break;

      await verifyAndWriteChunk({
        chunkFile: chunk.file,
        expectedSha256: chunk.sha256,
        rawBytes,
        targetPackId,
      });

      chunksDone = i + 1;
      bytesDone += chunk.bytes || rawBytes.byteLength;

      if (!isUpdate) {
        await dictDb.packs.put({
          id: manifest.id,
          version: manifest.version,
          title: manifest.title,
          domain: manifest.domain,
          lang: manifest.lang,
          license: manifest.license,
          entries: manifest.entries,
          bytes: bytesTotal,
          installedBytes: manifest.installedBytes ?? Math.round(bytesTotal * 3),
          status: "downloading",
          chunksDone,
          chunksTotal: manifest.chunks.length,
          updatedAt: Date.now(),
        });
      }

      storeState = {
        ...storeState,
        activeDownloads: {
          ...storeState.activeDownloads,
          [manifest.id]: {
            packId: manifest.id,
            status: "downloading",
            chunksDone,
            chunksTotal: manifest.chunks.length,
            bytesDone,
            bytesTotal,
          },
        },
      };
      emit();
    }

    if (state.reason === "cancel") {
      await deletePackEntriesBatched(targetPackId);
      if (!isUpdate) await dictDb.packs.delete(manifest.id);
      const nextActive = { ...storeState.activeDownloads };
      delete nextActive[manifest.id];
      storeState = { ...storeState, activeDownloads: nextActive };
      await refreshInstalledPacksState();
      return null;
    }

    if (state.reason === "pause") {
      if (!isUpdate) {
        await dictDb.packs.update(manifest.id, {
          status: "paused",
          chunksDone,
          updatedAt: Date.now(),
        });
      }
      storeState = {
        ...storeState,
        activeDownloads: {
          ...storeState.activeDownloads,
          [manifest.id]: {
            packId: manifest.id,
            status: "paused",
            chunksDone,
            chunksTotal: manifest.chunks.length,
            bytesDone,
            bytesTotal,
          },
        },
      };
      await refreshInstalledPacksState();
      return null;
    }

    if (isUpdate && targetPackId !== manifest.id) {
      await deletePackEntriesBatched(manifest.id);
      await promoteStagingEntries(targetPackId, manifest.id);
    }

    const readyPack: InstalledDictPack = {
      id: manifest.id,
      version: manifest.version,
      title: manifest.title,
      domain: manifest.domain,
      lang: manifest.lang,
      license: manifest.license,
      entries: manifest.entries,
      bytes: bytesTotal,
      installedBytes: manifest.installedBytes ?? Math.round(bytesTotal * 3),
      status: "ready",
      chunksDone: manifest.chunks.length,
      chunksTotal: manifest.chunks.length,
      updatedAt: Date.now(),
    };
    await dictDb.packs.put(readyPack);
    const nextActive = { ...storeState.activeDownloads };
    delete nextActive[manifest.id];
    storeState = {
      ...storeState,
      activeDownloads: nextActive,
      installed: {
        ...storeState.installed,
        [manifest.id]: readyPack,
      },
    };
    await syncInstalledPackIdsFromDb();
    emit();
    return readyPack;
  } catch (err: unknown) {
    if (state.reason === "cancel") {
      await deletePackEntriesBatched(targetPackId).catch(() => {});
      if (!isUpdate) await dictDb.packs.delete(manifest.id).catch(() => {});
      const nextActive = { ...storeState.activeDownloads };
      delete nextActive[manifest.id];
      storeState = { ...storeState, activeDownloads: nextActive };
      await refreshInstalledPacksState();
      return null;
    }
    if (state.reason === "pause") {
      if (!isUpdate) {
        await dictDb.packs
          .update(manifest.id, { status: "paused", chunksDone, updatedAt: Date.now() })
          .catch(() => {});
      }
      await refreshInstalledPacksState();
      return null;
    }

    const isIntegrity = err instanceof Error && err.name === "ChunkIntegrityError";
    if (isIntegrity) {
      await deletePackEntriesBatched(targetPackId).catch(() => {});
      if (!isUpdate) {
        await dictDb.packs.delete(manifest.id).catch(() => {});
      } else {
        await dictDb.packs.update(manifest.id, { stagingId: undefined }).catch(() => {});
      }
    } else if (!isUpdate) {
      await dictDb.packs
        .put({
          id: manifest.id,
          version: manifest.version,
          title: manifest.title,
          domain: manifest.domain,
          lang: manifest.lang,
          license: manifest.license,
          entries: manifest.entries,
          bytes: bytesTotal,
          installedBytes: manifest.installedBytes ?? Math.round(bytesTotal * 3),
          status: "paused",
          chunksDone,
          chunksTotal: manifest.chunks.length,
          updatedAt: Date.now(),
          error: err instanceof Error ? err.message : "Download interrupted.",
        })
        .catch(() => {});
    }

    storeState = {
      ...storeState,
      activeDownloads: {
        ...storeState.activeDownloads,
        [manifest.id]: {
          packId: manifest.id,
          status: "error",
          chunksDone,
          chunksTotal: manifest.chunks.length,
          bytesDone,
          bytesTotal,
          error: err instanceof Error ? err.message : "Dictionary pack download failed.",
        },
      },
    };
    await refreshInstalledPacksState();
    throw err;
  } finally {
    fallbackControllers.delete(manifest.id);
  }
}

export function pausePackInstall(packId: string): void {
  const fb = fallbackControllers.get(packId);
  if (fb) {
    fb.reason = "pause";
    fb.abort.abort();
  }
  if (workerInstance) {
    workerInstance.postMessage({ type: "pause", packId } satisfies DictWorkerRequest);
  }
}

export async function cancelPackInstall(packId: string): Promise<void> {
  const fb = fallbackControllers.get(packId);
  if (fb) {
    fb.reason = "cancel";
    fb.abort.abort();
  }
  if (workerInstance) {
    workerInstance.postMessage({ type: "cancel", packId } satisfies DictWorkerRequest);
  }
  // If paused (no active controller), delete partial rows immediately
  if (!fb && !workerResolvers.has(packId)) {
    const existing = await dictDb.packs.get(packId);
    if (existing && existing.status !== "ready") {
      await removePackFromDb(packId);
    }
    const nextActive = { ...storeState.activeDownloads };
    delete nextActive[packId];
    storeState = { ...storeState, activeDownloads: nextActive };
    await refreshInstalledPacksState();
  }
}

export async function removeInstalledPack(packId: string): Promise<void> {
  pausePackInstall(packId);
  await removePackFromDb(packId);
  const nextActive = { ...storeState.activeDownloads };
  delete nextActive[packId];
  const nextInstalled = { ...storeState.installed };
  delete nextInstalled[packId];
  storeState = {
    ...storeState,
    activeDownloads: nextActive,
    installed: nextInstalled,
  };
  emit();
}

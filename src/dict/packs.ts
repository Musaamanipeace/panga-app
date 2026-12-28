// src/dict/packs.ts
// Module-level manager for downloadable offline dictionary packs.
// Coordinates catalog fetching, storage quota checks, resumable downloads,
// Web Worker execution (with clean async fallback when Worker is unavailable),
// SHA-256 verification, atomic updates, single-pack removal, and F1 uninterrupted
// resume/pause rules shared with assistant and voice pack downloads.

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
  DOWNLOAD_LABELS,
  isBrowserOnline,
  isDownloadActivelyRunning,
  isNetworkError,
  isOnMobileDataOrSaveData,
  type UnifiedDownloadState,
} from "../offline/strings";
import {
  DEFAULT_PACK_CATALOG,
  type DictCatalogManifest,
  type DictPackManifest,
  type InstalledDictPack,
} from "./packTypes";

export interface PackDownloadProgress {
  packId: string;
  status: "downloading" | "paused" | "error";
  state: UnifiedDownloadState;
  pausedByUser: boolean;
  chunksDone: number;
  chunksTotal: number;
  bytesDone: number;
  bytesTotal: number;
  requiredFreeBytes?: number | null;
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

interface PersistedDictDownloadMeta {
  manifest: DictPackManifest;
  state: UnifiedDownloadState;
  pausedByUser: boolean;
  chunksDone: number;
  chunksTotal: number;
  bytesDone: number;
  bytesTotal: number;
  requiredFreeBytes?: number | null;
  updatedAt: number;
}

const DICT_DOWNLOAD_META_KEY = "panga_dict_download_prefs_v1";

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
  { abort: AbortController; reason: "pause" | "offline" | "cancel" | null }
>();
const workerAbortReasons = new Map<string, "pause" | "offline" | "cancel">();
const workerResolvers = new Map<
  string,
  { resolve: (pack: InstalledDictPack | null) => void; reject: (err: Error) => void }
>();
const persistedMeta = new Map<string, PersistedDictDownloadMeta>();

const mirroredPackKeys = new Set<string>();
let metaHydrated = false;
let listenersAttached = false;

function readPersistedMeta(): void {
  if (metaHydrated) return;
  metaHydrated = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(DICT_DOWNLOAD_META_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, PersistedDictDownloadMeta>;
    if (!parsed || typeof parsed !== "object") return;

    const online = isBrowserOnline();
    const onMobileData = isOnMobileDataOrSaveData();
    const nextActive: Record<string, PackDownloadProgress> = { ...storeState.activeDownloads };

    for (const [packId, item] of Object.entries(parsed)) {
      if (!item || typeof item !== "object" || !item.manifest) continue;
      const pausedByUser = item.pausedByUser === true || item.state === "paused_user";
      let state: UnifiedDownloadState = item.state;
      if (pausedByUser) {
        state = "paused_user";
      } else if (state === "no_space") {
        state = "no_space";
      } else if (state === "failed") {
        state = "failed";
      } else if (
        state === "downloading" ||
        state === "queued" ||
        state === "saving" ||
        state === "offline" ||
        state === "mobile_data"
      ) {
        if (!online) state = "offline";
        else if (onMobileData) state = "mobile_data";
        else state = "queued";
      } else {
        continue;
      }

      const meta: PersistedDictDownloadMeta = {
        ...item,
        state,
        pausedByUser,
      };
      persistedMeta.set(packId, meta);
      nextActive[packId] = toDownloadProgress(meta);
    }

    storeState = { ...storeState, activeDownloads: nextActive };
  } catch {
    // ignore corrupt metadata
  }
}

function writePersistedMeta(): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (persistedMeta.size === 0) {
      localStorage.removeItem(DICT_DOWNLOAD_META_KEY);
      return;
    }
    const obj: Record<string, PersistedDictDownloadMeta> = {};
    for (const [k, v] of persistedMeta.entries()) {
      obj[k] = v;
    }
    localStorage.setItem(DICT_DOWNLOAD_META_KEY, JSON.stringify(obj));
  } catch {
    // ignore storage quota errors
  }
}

function legacyStatusForState(state: UnifiedDownloadState): "downloading" | "paused" | "error" {
  if (isDownloadActivelyRunning(state)) return "downloading";
  if (state === "paused_user" || state === "offline" || state === "mobile_data") return "paused";
  return "error";
}

function toDownloadProgress(meta: PersistedDictDownloadMeta): PackDownloadProgress {
  return {
    packId: meta.manifest.id,
    status: legacyStatusForState(meta.state),
    state: meta.state,
    pausedByUser: meta.pausedByUser,
    chunksDone: meta.chunksDone,
    chunksTotal: meta.chunksTotal,
    bytesDone: meta.bytesDone,
    bytesTotal: meta.bytesTotal,
    requiredFreeBytes: meta.requiredFreeBytes ?? null,
    error: meta.state === "failed" ? DOWNLOAD_LABELS.failed : undefined,
  };
}

function updateDownloadMeta(
  manifest: DictPackManifest,
  patch: Partial<Omit<PersistedDictDownloadMeta, "manifest" | "updatedAt">>,
): PackDownloadProgress {
  readPersistedMeta();
  const prev = persistedMeta.get(manifest.id);
  const bytesTotal =
    patch.bytesTotal ??
    prev?.bytesTotal ??
    (manifest.bytes || manifest.chunks.reduce((sum, c) => sum + (c.bytes || 0), 0));
  const next: PersistedDictDownloadMeta = {
    manifest,
    state: patch.state ?? prev?.state ?? "downloading",
    pausedByUser: patch.pausedByUser ?? prev?.pausedByUser ?? false,
    chunksDone: patch.chunksDone ?? prev?.chunksDone ?? 0,
    chunksTotal: patch.chunksTotal ?? prev?.chunksTotal ?? manifest.chunks.length,
    bytesDone: patch.bytesDone ?? prev?.bytesDone ?? 0,
    bytesTotal,
    requiredFreeBytes: patch.requiredFreeBytes !== undefined ? patch.requiredFreeBytes : (prev?.requiredFreeBytes ?? null),
    updatedAt: Date.now(),
  };
  persistedMeta.set(manifest.id, next);
  writePersistedMeta();
  return toDownloadProgress(next);
}

function clearDownloadMeta(packId: string): void {
  readPersistedMeta();
  if (persistedMeta.delete(packId)) {
    writePersistedMeta();
  }
}

function findManifestById(packId: string): DictPackManifest | null {
  readPersistedMeta();
  return (
    persistedMeta.get(packId)?.manifest ??
    storeState.catalog.find((p) => p.id === packId) ??
    DEFAULT_PACK_CATALOG.find((p) => p.id === packId) ??
    null
  );
}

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

    if (isDownloadActivelyRunning(dl.state)) {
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
      status: legacyStatusForState(dl.state),
      transport: "chunked_worker",
      percent: pct,
      loadedBytes: dl.bytesDone,
      totalBytes: dl.bytesTotal,
      route: "/downloads?tab=files&focus=dictionary",
      error: null,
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
  readPersistedMeta();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getDictStoreState(): DictStoreSnapshot {
  readPersistedMeta();
  return storeState;
}

export function hasActiveDictDownload(): boolean {
  readPersistedMeta();
  for (const dl of Object.values(storeState.activeDownloads)) {
    if (isDownloadActivelyRunning(dl.state)) return true;
  }
  return false;
}

export async function refreshInstalledPacksState(): Promise<Record<string, InstalledDictPack>> {
  readPersistedMeta();
  const list = await listInstalledPacks();
  const map: Record<string, InstalledDictPack> = {};
  for (const p of list) {
    map[p.id] = p;
  }
  const nextActive = { ...storeState.activeDownloads };
  for (const [packId, pack] of Object.entries(map)) {
    if (pack.status === "ready" && nextActive[packId]) {
      delete nextActive[packId];
      clearDownloadMeta(packId);
    }
  }
  storeState = { ...storeState, installed: map, activeDownloads: nextActive };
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
 * Loads catalog.json from the configured dataset repository URL.
 * Merges returned packs with DEFAULT_PACK_CATALOG metadata so known domains stay visible.
 */
export async function fetchPackCatalog(explicitBaseUrl?: string): Promise<DictPackManifest[]> {
  readPersistedMeta();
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
      throw new Error(DOWNLOAD_LABELS.failed);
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
  } catch {
    storeState = {
      ...storeState,
      catalogLoading: false,
      catalogError: DOWNLOAD_LABELS.failed,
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
      const manifest = findManifestById(msg.packId);
      if (msg.type === "progress") {
        const nextProgress = manifest
          ? updateDownloadMeta(manifest, {
              state: "downloading",
              pausedByUser: false,
              chunksDone: msg.chunksDone,
              chunksTotal: msg.chunksTotal,
              bytesDone: msg.bytesDone,
              bytesTotal: msg.bytesTotal,
            })
          : {
              packId: msg.packId,
              status: "downloading" as const,
              state: "downloading" as const,
              pausedByUser: false,
              chunksDone: msg.chunksDone,
              chunksTotal: msg.chunksTotal,
              bytesDone: msg.bytesDone,
              bytesTotal: msg.bytesTotal,
            };
        storeState = {
          ...storeState,
          activeDownloads: {
            ...storeState.activeDownloads,
            [msg.packId]: nextProgress,
          },
        };
        emit();
      } else if (msg.type === "paused") {
        const reason = workerAbortReasons.get(msg.packId) ?? "pause";
        workerAbortReasons.delete(msg.packId);
        const state: UnifiedDownloadState = reason === "offline" ? "offline" : "paused_user";
        const pausedByUser = reason !== "offline";
        const nextProgress = manifest
          ? updateDownloadMeta(manifest, {
              state,
              pausedByUser,
              chunksDone: msg.chunksDone,
              chunksTotal: msg.chunksTotal,
              bytesDone: msg.bytesDone,
              bytesTotal: msg.bytesTotal,
            })
          : {
              packId: msg.packId,
              status: "paused" as const,
              state,
              pausedByUser,
              chunksDone: msg.chunksDone,
              chunksTotal: msg.chunksTotal,
              bytesDone: msg.bytesDone,
              bytesTotal: msg.bytesTotal,
            };
        storeState = {
          ...storeState,
          activeDownloads: {
            ...storeState.activeDownloads,
            [msg.packId]: nextProgress,
          },
        };
        void refreshInstalledPacksState();
        workerResolvers.get(msg.packId)?.resolve(null);
        workerResolvers.delete(msg.packId);
      } else if (msg.type === "cancelled") {
        workerAbortReasons.delete(msg.packId);
        clearDownloadMeta(msg.packId);
        const nextActive = { ...storeState.activeDownloads };
        delete nextActive[msg.packId];
        storeState = { ...storeState, activeDownloads: nextActive };
        void refreshInstalledPacksState();
        workerResolvers.get(msg.packId)?.resolve(null);
        workerResolvers.delete(msg.packId);
      } else if (msg.type === "done") {
        workerAbortReasons.delete(msg.packId);
        clearDownloadMeta(msg.packId);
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
        workerAbortReasons.delete(msg.packId);
        const offline = !isBrowserOnline() || isNetworkError(new Error(msg.message));
        const nextState: UnifiedDownloadState = offline ? "offline" : "failed";
        const prevDl = storeState.activeDownloads[msg.packId];
        const nextProgress = manifest
          ? updateDownloadMeta(manifest, {
              state: nextState,
              pausedByUser: false,
              chunksDone: prevDl?.chunksDone ?? 0,
              chunksTotal: prevDl?.chunksTotal ?? manifest.chunks.length,
              bytesDone: prevDl?.bytesDone ?? 0,
              bytesTotal: prevDl?.bytesTotal ?? manifest.bytes,
            })
          : {
              ...(prevDl ?? {
                packId: msg.packId,
                chunksDone: 0,
                chunksTotal: 0,
                bytesDone: 0,
                bytesTotal: 0,
              }),
              status: legacyStatusForState(nextState),
              state: nextState,
              pausedByUser: false,
              error: nextState === "failed" ? DOWNLOAD_LABELS.failed : undefined,
            };
        storeState = {
          ...storeState,
          activeDownloads: {
            ...storeState.activeDownloads,
            [msg.packId]: nextProgress,
          },
        };
        void refreshInstalledPacksState();
        workerResolvers.get(msg.packId)?.reject(new Error(DOWNLOAD_LABELS.failed));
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
  /** Skip the mobile-data / Data Saver check for an explicit user override. */
  bypassWifiCheck?: boolean;
}

/**
 * Installs or resumes an offline dictionary pack from its manifest.
 * Verifies every chunk's SHA-256 before writing, stages updates atomically,
 * checks available device storage, and honors F1 offline/mobile-data/user-pause rules.
 */
export async function installPackFromManifest(
  manifest: DictPackManifest,
  options?: InstallPackOptions,
): Promise<InstalledDictPack | null> {
  readPersistedMeta();
  if (!manifest.chunks || manifest.chunks.length === 0) {
    throw new Error(DOWNLOAD_LABELS.failed);
  }

  const bytesTotal =
    manifest.bytes || manifest.chunks.reduce((sum, c) => sum + (c.bytes || 0), 0);

  if (!isBrowserOnline()) {
    const progress = updateDownloadMeta(manifest, {
      state: "offline",
      pausedByUser: false,
      bytesTotal,
    });
    storeState = {
      ...storeState,
      activeDownloads: {
        ...storeState.activeDownloads,
        [manifest.id]: progress,
      },
    };
    emit();
    return null;
  }

  if (!options?.bypassWifiCheck && isOnMobileDataOrSaveData()) {
    const progress = updateDownloadMeta(manifest, {
      state: "mobile_data",
      pausedByUser: false,
      bytesTotal,
    });
    storeState = {
      ...storeState,
      activeDownloads: {
        ...storeState.activeDownloads,
        [manifest.id]: progress,
      },
    };
    emit();
    return null;
  }

  const est = await estimateDeviceStorage();
  if (est.supported && bytesTotal > 0 && est.freeBytes < bytesTotal * 2) {
    const requiredFreeBytes = bytesTotal * 2;
    const progress = updateDownloadMeta(manifest, {
      state: "no_space",
      pausedByUser: false,
      bytesTotal,
      requiredFreeBytes,
    });
    storeState = {
      ...storeState,
      activeDownloads: {
        ...storeState.activeDownloads,
        [manifest.id]: progress,
      },
    };
    emit();
    return null;
  }

  const prefs = getDictPrefs();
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
        existing.chunksDone < manifest.chunks.length,
    );

  const startChunkIndex = canResume && existing ? existing.chunksDone : 0;
  const targetPackId = isUpdate ? `${manifest.id}__staging_${manifest.version}` : manifest.id;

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

  const initialProgress = updateDownloadMeta(manifest, {
    state: "downloading",
    pausedByUser: false,
    chunksDone: startChunkIndex,
    chunksTotal: manifest.chunks.length,
    bytesDone: initialBytesDone,
    bytesTotal,
    requiredFreeBytes: null,
  });

  storeState = {
    ...storeState,
    activeDownloads: {
      ...storeState.activeDownloads,
      [manifest.id]: initialProgress,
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
  const state = { abort: controller, reason: null as "pause" | "offline" | "cancel" | null };
  fallbackControllers.set(manifest.id, state);

  let chunksDone = startChunkIndex;
  let bytesDone = initialBytesDone;

  try {
    for (let i = chunksDone; i < manifest.chunks.length; i++) {
      if (state.reason !== null) break;

      const chunk = manifest.chunks[i];
      const url = resolveChunkUrl(baseUrl, chunk.file);
      let rawBytes: Uint8Array;
      if (options?.fetchChunk) {
        rawBytes = await options.fetchChunk(url, controller.signal);
      } else {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
          throw new Error(DOWNLOAD_LABELS.failed);
        }
        rawBytes = new Uint8Array(await res.arrayBuffer());
      }

      if (state.reason !== null) break;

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

      const progress = updateDownloadMeta(manifest, {
        state: "downloading",
        pausedByUser: false,
        chunksDone,
        chunksTotal: manifest.chunks.length,
        bytesDone,
        bytesTotal,
      });
      storeState = {
        ...storeState,
        activeDownloads: {
          ...storeState.activeDownloads,
          [manifest.id]: progress,
        },
      };
      emit();
    }

    if (state.reason === "cancel") {
      await deletePackEntriesBatched(targetPackId);
      if (!isUpdate) await dictDb.packs.delete(manifest.id);
      clearDownloadMeta(manifest.id);
      const nextActive = { ...storeState.activeDownloads };
      delete nextActive[manifest.id];
      storeState = { ...storeState, activeDownloads: nextActive };
      await refreshInstalledPacksState();
      return null;
    }

    if (state.reason === "pause" || state.reason === "offline") {
      const nextState: UnifiedDownloadState = state.reason === "offline" ? "offline" : "paused_user";
      const pausedByUser = state.reason === "pause";
      if (!isUpdate) {
        await dictDb.packs.update(manifest.id, {
          status: "paused",
          chunksDone,
          updatedAt: Date.now(),
        });
      }
      const progress = updateDownloadMeta(manifest, {
        state: nextState,
        pausedByUser,
        chunksDone,
        chunksTotal: manifest.chunks.length,
        bytesDone,
        bytesTotal,
      });
      storeState = {
        ...storeState,
        activeDownloads: {
          ...storeState.activeDownloads,
          [manifest.id]: progress,
        },
      };
      await refreshInstalledPacksState();
      return null;
    }

    // Saving / finalizing
    const savingProgress = updateDownloadMeta(manifest, {
      state: "saving",
      pausedByUser: false,
      chunksDone,
      chunksTotal: manifest.chunks.length,
      bytesDone,
      bytesTotal,
    });
    storeState = {
      ...storeState,
      activeDownloads: {
        ...storeState.activeDownloads,
        [manifest.id]: savingProgress,
      },
    };
    emit();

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
    clearDownloadMeta(manifest.id);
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
      clearDownloadMeta(manifest.id);
      const nextActive = { ...storeState.activeDownloads };
      delete nextActive[manifest.id];
      storeState = { ...storeState, activeDownloads: nextActive };
      await refreshInstalledPacksState();
      return null;
    }
    if (state.reason === "pause" || state.reason === "offline") {
      const nextState: UnifiedDownloadState = state.reason === "offline" ? "offline" : "paused_user";
      const pausedByUser = state.reason === "pause";
      if (!isUpdate) {
        await dictDb.packs
          .update(manifest.id, { status: "paused", chunksDone, updatedAt: Date.now() })
          .catch(() => {});
      }
      const progress = updateDownloadMeta(manifest, {
        state: nextState,
        pausedByUser,
        chunksDone,
        chunksTotal: manifest.chunks.length,
        bytesDone,
        bytesTotal,
      });
      storeState = {
        ...storeState,
        activeDownloads: {
          ...storeState.activeDownloads,
          [manifest.id]: progress,
        },
      };
      await refreshInstalledPacksState();
      return null;
    }

    const isIntegrity = err instanceof Error && err.name === "ChunkIntegrityError";
    const offline = !isIntegrity && (!isBrowserOnline() || isNetworkError(err));
    const nextState: UnifiedDownloadState = offline ? "offline" : "failed";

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
          error: offline ? undefined : DOWNLOAD_LABELS.failed,
        })
        .catch(() => {});
    }

    const progress = updateDownloadMeta(manifest, {
      state: nextState,
      pausedByUser: false,
      chunksDone,
      chunksTotal: manifest.chunks.length,
      bytesDone,
      bytesTotal,
    });
    storeState = {
      ...storeState,
      activeDownloads: {
        ...storeState.activeDownloads,
        [manifest.id]: progress,
      },
    };
    await refreshInstalledPacksState();
    if (offline) {
      return null;
    }
    throw err;
  } finally {
    fallbackControllers.delete(manifest.id);
  }
}

export function pausePackInstall(packId: string): void {
  readPersistedMeta();
  const manifest = findManifestById(packId);
  const existingDl = storeState.activeDownloads[packId];
  if (manifest && existingDl) {
    const progress = updateDownloadMeta(manifest, {
      state: "paused_user",
      pausedByUser: true,
      chunksDone: existingDl.chunksDone,
      chunksTotal: existingDl.chunksTotal,
      bytesDone: existingDl.bytesDone,
      bytesTotal: existingDl.bytesTotal,
    });
    storeState = {
      ...storeState,
      activeDownloads: {
        ...storeState.activeDownloads,
        [packId]: progress,
      },
    };
    emit();
  }
  const fb = fallbackControllers.get(packId);
  if (fb) {
    fb.reason = "pause";
    fb.abort.abort();
  }
  if (workerInstance && workerResolvers.has(packId)) {
    workerAbortReasons.set(packId, "pause");
    workerInstance.postMessage({ type: "pause", packId } satisfies DictWorkerRequest);
  }
}

export async function cancelPackInstall(packId: string): Promise<void> {
  readPersistedMeta();
  const fb = fallbackControllers.get(packId);
  if (fb) {
    fb.reason = "cancel";
    fb.abort.abort();
  }
  if (workerInstance && workerResolvers.has(packId)) {
    workerAbortReasons.set(packId, "cancel");
    workerInstance.postMessage({ type: "cancel", packId } satisfies DictWorkerRequest);
  }
  clearDownloadMeta(packId);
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
  clearDownloadMeta(packId);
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

/**
 * Resumes interrupted/offline dictionary downloads automatically unless paused
 * by the user or on mobile data / Data Saver.
 */
export function resumePendingDictDownloads(): void {
  readPersistedMeta();
  const pending = Array.from(persistedMeta.values())
    .filter((item) => {
      if (item.pausedByUser) return false;
      if (item.state === "failed" || item.state === "no_space") return false;
      if (fallbackControllers.has(item.manifest.id) || workerResolvers.has(item.manifest.id)) {
        return false;
      }
      return (
        item.state === "queued" ||
        item.state === "offline" ||
        item.state === "downloading" ||
        item.state === "saving"
      );
    })
    .sort((a, b) => a.updatedAt - b.updatedAt);

  if (pending.length === 0) return;

  if (!isBrowserOnline()) {
    const nextActive = { ...storeState.activeDownloads };
    for (const item of pending) {
      nextActive[item.manifest.id] = updateDownloadMeta(item.manifest, {
        state: "offline",
        pausedByUser: false,
      });
    }
    storeState = { ...storeState, activeDownloads: nextActive };
    emit();
    return;
  }

  if (isOnMobileDataOrSaveData()) {
    const nextActive = { ...storeState.activeDownloads };
    for (const item of pending) {
      nextActive[item.manifest.id] = updateDownloadMeta(item.manifest, {
        state: "mobile_data",
        pausedByUser: false,
      });
    }
    storeState = { ...storeState, activeDownloads: nextActive };
    emit();
    return;
  }

  for (const item of pending) {
    void installPackFromManifest(item.manifest, { bypassWifiCheck: false }).catch(() => {});
  }
}

function handleDictOffline(): void {
  readPersistedMeta();
  const nextActive = { ...storeState.activeDownloads };
  let changed = false;

  for (const [packId, fb] of fallbackControllers.entries()) {
    if (fb.reason === null) {
      fb.reason = "offline";
      const manifest = findManifestById(packId);
      if (manifest) {
        nextActive[packId] = updateDownloadMeta(manifest, {
          state: "offline",
          pausedByUser: false,
        });
        changed = true;
      }
      fb.abort.abort();
    }
  }
  for (const [packId] of workerResolvers.entries()) {
    if (!workerAbortReasons.has(packId)) {
      workerAbortReasons.set(packId, "offline");
      const manifest = findManifestById(packId);
      if (manifest) {
        nextActive[packId] = updateDownloadMeta(manifest, {
          state: "offline",
          pausedByUser: false,
        });
        changed = true;
      }
      workerInstance?.postMessage({ type: "pause", packId } satisfies DictWorkerRequest);
    }
  }

  if (changed) {
    storeState = { ...storeState, activeDownloads: nextActive };
    emit();
  }
}

function handleDictOnlineOrReturn(): void {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    return;
  }
  resumePendingDictDownloads();
}

/** Attaches idempotent listeners so dictionary downloads follow the same F1 lifecycle as packs. */
export function initDictDownloadListeners(): void {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;
  window.addEventListener("offline", handleDictOffline);
  window.addEventListener("online", handleDictOnlineOrReturn);
  window.addEventListener("pageshow", handleDictOnlineOrReturn);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleDictOnlineOrReturn);
  }
}

/** Test helper to reset in-memory state cleanly between Vitest runs. */
export function __resetDictDownloadsForTests(): void {
  for (const fb of fallbackControllers.values()) {
    fb.reason = "cancel";
    fb.abort.abort();
  }
  fallbackControllers.clear();
  workerResolvers.clear();
  workerAbortReasons.clear();
  persistedMeta.clear();
  metaHydrated = false;
  storeState = {
    installed: {},
    activeDownloads: {},
    catalog: [...DEFAULT_PACK_CATALOG],
    catalogUpdatedAt: null,
    catalogLoading: false,
    catalogError: null,
  };
  if (listenersAttached && typeof window !== "undefined") {
    window.removeEventListener("offline", handleDictOffline);
    window.removeEventListener("online", handleDictOnlineOrReturn);
    window.removeEventListener("pageshow", handleDictOnlineOrReturn);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleDictOnlineOrReturn);
    }
    listenersAttached = false;
  }
}

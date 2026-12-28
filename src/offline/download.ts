// src/offline/download.ts
// Unified single-queue resumable downloader for all offline assistant and voice packs.
// Lives outside React so route/tab/workspace/Settings changes never abort it.
// Uses 16 MB Range chunks into panga-partials, verifies exact byte counts into
// transformers-cache, caches the two browser /ort/ files into panga-speech-runtime,
// persists user-pause separately from other stops, and auto-resumes on online/return/reload
// unless paused by user or on mobile data / Data Saver.

import { useSyncExternalStore } from "react";
import {
  getAllManifestPacks,
  getCanonicalPackFileUrl,
  getManifestPack,
  getPackFileUrl,
  getPreferredOrtFiles,
  type ManifestPack,
  type OfflinePackCapability,
  type OfflinePackId,
} from "./manifest";
import {
  deleteFilePartials,
  deletePackCache,
  ensureOrtRuntimeCacheFresh,
  getCachedResponseSize,
  getPackStatus,
  getPartCount,
  getPartialPartUrl,
  getPartRange,
  hasCacheApi,
  PARTIAL_CHUNK_BYTES,
  PARTIALS_CACHE_NAME,
  RUNTIME_CACHE_NAME,
  TRANSFORMERS_CACHE_NAME,
} from "./store";
import {
  DOWNLOAD_LABELS,
  isBrowserOnline,
  isDownloadActivelyRunning,
  isNetworkError,
  isOnMobileDataOrSaveData,
  type UnifiedDownloadState,
} from "./strings";
import {
  clearOfflineDownloadControls,
  makeDownloadKey,
  registerOfflineDownloadControls,
  removeOfflineDownload,
  upsertOfflineDownload,
  type OfflineDownloadKind,
} from "../pwa/offlineDownloads";
import { clearCrashTrace, recordCrashTrace } from "../pwa/crashTrace";

export type PackDownloadState = UnifiedDownloadState;

export interface PackDownloadSnapshot {
  packId: OfflinePackId;
  capability: OfflinePackCapability;
  label: string;
  state: PackDownloadState;
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  pausedByUser: boolean;
  requiredFreeBytes: number | null;
  error: string | null;
  updatedAt: number;
}

export interface StartPackDownloadOptions {
  /** Allow starting/resuming on mobile data or Data Saver when the user explicitly tapped a button. */
  bypassNetworkCheck?: boolean;
}

const SNAPSHOT_KEY = "panga-offline-pack-downloads-v1";

type Listener = () => void;
const listeners = new Set<Listener>();
const snapshots = new Map<OfflinePackId, PackDownloadSnapshot>();
const queue: OfflinePackId[] = [];
let activePackId: OfflinePackId | null = null;
let activeController: AbortController | null = null;
let activeAbortReason: "pause_user" | "offline" | "mobile_data" | "cancel" | null = null;
let loadedFromStorage = false;
let wakeLockSentinel: WakeLockSentinel | null = null;
let cachedList: ReadonlyArray<PackDownloadSnapshot> = [];
let persistRequested = false;
let listenersAttached = false;

function defaultSnapshot(pack: ManifestPack): PackDownloadSnapshot {
  return {
    packId: pack.id,
    capability: pack.capability,
    label: pack.label,
    state: "not_downloaded",
    bytesDone: 0,
    bytesTotal: pack.totalBytes,
    percent: 0,
    pausedByUser: false,
    requiredFreeBytes: null,
    error: null,
    updatedAt: 0,
  };
}

function hydrateSnapshots(): void {
  if (loadedFromStorage) return;
  loadedFromStorage = true;
  for (const pack of getAllManifestPacks()) {
    snapshots.set(pack.id, defaultSnapshot(pack));
  }
  if (typeof localStorage === "undefined") {
    rebuildList();
    return;
  }
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) {
      rebuildList();
      return;
    }
    const parsed = JSON.parse(raw) as Record<
      string,
      Partial<PackDownloadSnapshot> & { state?: string; pausedByUser?: boolean }
    >;
    const online = isBrowserOnline();
    const onMobileData = isOnMobileDataOrSaveData();
    for (const pack of getAllManifestPacks()) {
      const entry = parsed?.[pack.id];
      if (!entry || typeof entry !== "object") continue;

      const rawState = String(entry.state ?? "not_downloaded");
      const explicitUserPause =
        entry.pausedByUser === true || rawState === "paused_user";

      let state: PackDownloadState = "not_downloaded";
      let pausedByUser = false;
      let requiredFreeBytes: number | null =
        typeof entry.requiredFreeBytes === "number" && Number.isFinite(entry.requiredFreeBytes)
          ? entry.requiredFreeBytes
          : null;

      if (rawState === "ready") {
        state = "ready";
      } else if (explicitUserPause) {
        // Explicit user pause always survives reload / online / app return.
        state = "paused_user";
        pausedByUser = true;
      } else if (rawState === "no_space") {
        state = "no_space";
        if (!requiredFreeBytes) requiredFreeBytes = pack.totalBytes * 2;
      } else if (rawState === "failed" || rawState === "error") {
        state = "failed";
      } else if (
        rawState === "downloading" ||
        rawState === "queued" ||
        rawState === "saving" ||
        rawState === "offline" ||
        rawState === "mobile_data" ||
        rawState === "paused"
      ) {
        if (!online) {
          state = "offline";
        } else if (onMobileData) {
          state = "mobile_data";
        } else {
          // Interrupted by close/reload/OS kill -> queued so resumePendingPackDownloads() picks it up.
          state = "queued";
        }
      }

      const bytesDone =
        typeof entry.bytesDone === "number" && Number.isFinite(entry.bytesDone)
          ? Math.max(0, Math.min(pack.totalBytes, entry.bytesDone))
          : 0;
      const percent =
        state === "ready"
          ? 100
          : pack.totalBytes > 0
            ? Math.min(99, Math.round((bytesDone / pack.totalBytes) * 100))
            : 0;

      snapshots.set(pack.id, {
        packId: pack.id,
        capability: pack.capability,
        label: pack.label,
        state,
        bytesDone,
        bytesTotal: pack.totalBytes,
        percent,
        pausedByUser,
        requiredFreeBytes,
        error: state === "failed" ? DOWNLOAD_LABELS.failed : null,
        updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : Date.now(),
      });
    }
  } catch {
    // ignore corrupt localStorage
  }
  rebuildList();
}

function rebuildList(): void {
  cachedList = Array.from(snapshots.values());
}

function persistSnapshots(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const obj: Record<string, PackDownloadSnapshot> = {};
    for (const [id, snap] of snapshots.entries()) {
      obj[id] = snap;
    }
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(obj));
  } catch {
    // ignore quota errors
  }
}

function kindForPack(capability: OfflinePackCapability): OfflineDownloadKind {
  return capability === "voice" ? "speech" : "assistant";
}

function syncRegistry(snap: PackDownloadSnapshot): void {
  const kind = kindForPack(snap.capability);
  const key = makeDownloadKey(kind, snap.packId);
  if (snap.state === "not_downloaded" || snap.state === "ready") {
    clearOfflineDownloadControls(key);
    removeOfflineDownload(key);
    return;
  }
  const route =
    snap.capability === "voice"
      ? "/downloads?tab=files&focus=voice"
      : "/downloads?tab=files&focus=assistant";
  const mappedStatus = isDownloadActivelyRunning(snap.state)
    ? "downloading"
    : snap.state === "paused_user" || snap.state === "offline" || snap.state === "mobile_data"
      ? "paused"
      : "error";
  upsertOfflineDownload({
    id: snap.packId,
    kind,
    label: snap.capability === "voice" ? "Voice typing" : "Assistant",
    status: mappedStatus,
    transport: "streaming",
    percent: snap.percent,
    loadedBytes: snap.bytesDone,
    totalBytes: snap.bytesTotal,
    route,
    error: null,
  });
  registerOfflineDownloadControls(key, {
    onPause: () => pausePackDownload(snap.packId),
    onCancel: () => {
      void cancelPackDownload(snap.packId);
    },
  });
}

function emit(): void {
  rebuildList();
  persistSnapshots();
  listeners.forEach((l) => l());
}

function setSnapshot(packId: OfflinePackId, patch: Partial<PackDownloadSnapshot>): PackDownloadSnapshot {
  hydrateSnapshots();
  const pack = getManifestPack(packId)!;
  const current = snapshots.get(packId) ?? defaultSnapshot(pack);
  const bytesDone =
    patch.bytesDone !== undefined
      ? Math.max(0, Math.min(pack.totalBytes, Math.round(patch.bytesDone)))
      : current.bytesDone;
  const nextState = patch.state ?? current.state;
  const rawPercent =
    patch.percent !== undefined
      ? Math.max(0, Math.min(100, Math.round(patch.percent)))
      : pack.totalBytes > 0
        ? Math.min(100, Math.round((bytesDone / pack.totalBytes) * 100))
        : 0;
  const percent = nextState === "ready" ? 100 : Math.min(99, rawPercent);
  const next: PackDownloadSnapshot = {
    ...current,
    ...patch,
    state: nextState,
    bytesDone,
    bytesTotal: pack.totalBytes,
    percent,
    updatedAt: Date.now(),
  };
  snapshots.set(packId, next);
  syncRegistry(next);
  emit();
  return next;
}

export function getPackDownloadSnapshot(packId: OfflinePackId): PackDownloadSnapshot {
  hydrateSnapshots();
  const pack = getManifestPack(packId)!;
  return snapshots.get(packId) ?? defaultSnapshot(pack);
}

export function getAllPackDownloadSnapshots(): ReadonlyArray<PackDownloadSnapshot> {
  hydrateSnapshots();
  return cachedList;
}

export function hasActivePackDownload(): boolean {
  hydrateSnapshots();
  for (const snap of snapshots.values()) {
    if (isDownloadActivelyRunning(snap.state)) return true;
  }
  return false;
}

export function subscribePackDownloads(cb: Listener): () => void {
  hydrateSnapshots();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function usePackDownloadSnapshots(): ReadonlyArray<PackDownloadSnapshot> {
  return useSyncExternalStore(
    subscribePackDownloads,
    getAllPackDownloadSnapshots,
    getAllPackDownloadSnapshots,
  );
}

export function usePackDownload(packId: OfflinePackId): PackDownloadSnapshot {
  return useSyncExternalStore(
    subscribePackDownloads,
    () => getPackDownloadSnapshot(packId),
    () => getPackDownloadSnapshot(packId),
  );
}

async function requestWakeLock(): Promise<void> {
  if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
  try {
    if (!wakeLockSentinel || wakeLockSentinel.released) {
      wakeLockSentinel = await (
        navigator as Navigator & { wakeLock: { request: (type: "screen") => Promise<WakeLockSentinel> } }
      ).wakeLock.request("screen");
    }
  } catch {
    // wake lock optional / may be denied in background or tests
  }
}

async function releaseWakeLock(): Promise<void> {
  if (!wakeLockSentinel) return;
  try {
    await wakeLockSentinel.release();
  } catch {
    // ignore
  } finally {
    wakeLockSentinel = null;
  }
}

async function requestPersistentStorageOnce(): Promise<void> {
  if (persistRequested) return;
  persistRequested = true;
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return;
  try {
    const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    if (!already) await navigator.storage.persist();
  } catch {
    // ignore
  }
}

async function checkFreeSpaceForPack(
  pack: ManifestPack,
): Promise<{ ok: true } | { ok: false; requiredFreeBytes: number }> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
    return { ok: true };
  }
  try {
    const estimate = await navigator.storage.estimate();
    const quota = typeof estimate.quota === "number" ? estimate.quota : 0;
    const usage = typeof estimate.usage === "number" ? estimate.usage : 0;
    if (quota > 0) {
      const free = Math.max(0, quota - usage);
      const required = pack.totalBytes * 2;
      if (free < required) {
        return { ok: false, requiredFreeBytes: required };
      }
    }
  } catch {
    // ignore estimate failures
  }
  return { ok: true };
}

function makeSizedResponse(
  body: BodyInit,
  expectedSize: number,
  contentType: string,
): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": contentType || "application/octet-stream",
      "Content-Length": String(expectedSize),
    },
  });
}

async function writeFullStreamToCache(
  cache: Cache,
  url: string,
  response: Response,
  expectedSize: number,
  signal: AbortSignal,
  onDeltaBytes: (delta: number) => void,
): Promise<void> {
  const contentType = response.headers?.get?.("content-type") || "application/octet-stream";
  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength !== expectedSize) {
      await cache.delete(url).catch(() => {});
      throw new Error("incomplete");
    }
    onDeltaBytes(buf.byteLength);
    await cache.put(url, makeSizedResponse(buf, expectedSize, contentType));
    return;
  }

  let written = 0;
  const reader = response.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (signal.aborted) {
        await reader.cancel().catch(() => {});
        controller.error(new DOMException("Aborted", "AbortError"));
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value && value.byteLength > 0) {
          written += value.byteLength;
          onDeltaBytes(value.byteLength);
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
      }
    },
    cancel(reason) {
      return reader.cancel(reason).catch(() => {});
    },
  });

  try {
    await cache.put(url, makeSizedResponse(stream, expectedSize, contentType));
    const storedSize = await getCachedResponseSize(cache, url);
    if (written !== expectedSize || storedSize !== expectedSize) {
      await cache.delete(url).catch(() => {});
      throw new Error("incomplete");
    }
  } catch (err) {
    await cache.delete(url).catch(() => {});
    throw err;
  }
}

async function ensurePreferredOrtCached(signal: AbortSignal): Promise<void> {
  await ensureOrtRuntimeCacheFresh();
  const runtimeCache = await caches.open(RUNTIME_CACHE_NAME);
  const files = getPreferredOrtFiles();
  for (const file of files) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const existing = await getCachedResponseSize(runtimeCache, file.path);
    if (existing !== null && existing === file.size) continue;
    const res = await fetch(file.path, { signal });
    if (!res.ok) {
      throw new Error("runtime_fetch_failed");
    }
    const contentType = res.headers?.get?.("content-type") || "application/octet-stream";
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength !== file.size) {
      throw new Error("runtime_incomplete");
    }
    await runtimeCache.put(file.path, makeSizedResponse(buf, file.size, contentType));
  }
}

async function assemblePartialsIntoCache(
  pack: ManifestPack,
  filePath: string,
  expectedSize: number,
  cache: Cache,
  partialsCache: Cache,
  canonicalUrl: string,
  signal: AbortSignal,
): Promise<void> {
  const partCount = getPartCount(expectedSize);
  let partIdx = 0;
  let totalStreamed = 0;

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (signal.aborted) {
        controller.error(new DOMException("Aborted", "AbortError"));
        return;
      }
      if (partIdx >= partCount) {
        controller.close();
        return;
      }
      const partUrl = getPartialPartUrl(pack.id, filePath, partIdx);
      const partRes = await partialsCache.match(partUrl);
      if (!partRes) {
        controller.error(new Error("part_missing"));
        return;
      }
      const buf = new Uint8Array(await partRes.arrayBuffer());
      totalStreamed += buf.byteLength;
      partIdx += 1;
      controller.enqueue(buf);
    },
  });

  try {
    await cache.put(canonicalUrl, makeSizedResponse(stream, expectedSize, "application/octet-stream"));
    const storedSize = await getCachedResponseSize(cache, canonicalUrl);
    if (totalStreamed !== expectedSize || storedSize !== expectedSize) {
      await cache.delete(canonicalUrl).catch(() => {});
      throw new Error("incomplete");
    }
    await deleteFilePartials(pack.id, filePath, expectedSize);
  } catch (err) {
    await cache.delete(canonicalUrl).catch(() => {});
    throw err;
  }
}

async function runSinglePackDownload(pack: ManifestPack, controller: AbortController): Promise<void> {
  const { signal } = controller;
  await requestPersistentStorageOnce();
  const space = await checkFreeSpaceForPack(pack);
  if (!space.ok) {
    setSnapshot(pack.id, {
      state: "no_space",
      pausedByUser: false,
      requiredFreeBytes: space.requiredFreeBytes,
      error: null,
    });
    return;
  }
  if (!hasCacheApi()) {
    setSnapshot(pack.id, {
      state: "failed",
      pausedByUser: false,
      requiredFreeBytes: null,
      error: DOWNLOAD_LABELS.failed,
    });
    return;
  }

  recordCrashTrace({
    feature: pack.capability === "voice" ? "speech" : "assistant",
    model: pack.label,
    step: "downloading",
    percent: null,
  });
  await requestWakeLock();

  const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
  const partialsCache = await caches.open(PARTIALS_CACHE_NAME);

  // Measure already-finished files and parts up front so resumed progress starts accurately.
  let bytesDone = 0;
  const completedFiles = new Set<string>();
  const completedParts = new Map<string, Set<number>>();

  for (const file of pack.files) {
    const canonicalUrl = getCanonicalPackFileUrl(pack, file.path);
    const existingSize = await getCachedResponseSize(cache, canonicalUrl);
    if (existingSize !== null && existingSize === file.size) {
      completedFiles.add(file.path);
      bytesDone += file.size;
      continue;
    }
    if (file.size > PARTIAL_CHUNK_BYTES) {
      const partCount = getPartCount(file.size);
      const doneSet = new Set<number>();
      for (let i = 0; i < partCount; i++) {
        const range = getPartRange(file.size, i);
        const partSize = await getCachedResponseSize(
          partialsCache,
          getPartialPartUrl(pack.id, file.path, i),
        );
        if (partSize !== null && partSize === range.size) {
          doneSet.add(i);
          bytesDone += range.size;
        }
      }
      if (doneSet.size > 0) completedParts.set(file.path, doneSet);
    }
  }

  if (signal.aborted) {
    clearCrashTrace();
    return;
  }

  setSnapshot(pack.id, {
    state: "downloading",
    bytesDone,
    pausedByUser: false,
    requiredFreeBytes: null,
    error: null,
  });

  try {
    await ensurePreferredOrtCached(signal);

    for (const file of pack.files) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (completedFiles.has(file.path)) continue;

      const fetchUrl = getPackFileUrl(pack, file.path);
      const canonicalUrl = getCanonicalPackFileUrl(pack, file.path);
      const fileBaseBytes = bytesDone;

      if (file.size > PARTIAL_CHUNK_BYTES) {
        const partCount = getPartCount(file.size);
        const doneSet = completedParts.get(file.path) ?? new Set<number>();
        let fallbackFullFile = false;

        for (let i = 0; i < partCount; i++) {
          if (signal.aborted) throw new DOMException("Aborted", "AbortError");
          if (doneSet.has(i)) continue;

          const range = getPartRange(file.size, i);
          const partRes = await fetch(fetchUrl, {
            headers: { Range: `bytes=${range.start}-${range.end}` },
            signal,
          });

          if (partRes.status === 200) {
            fallbackFullFile = true;
            let prevFilePartBytes = 0;
            for (const prevIdx of doneSet) {
              prevFilePartBytes += getPartRange(file.size, prevIdx).size;
            }
            bytesDone = Math.max(0, bytesDone - prevFilePartBytes);
            await deleteFilePartials(pack.id, file.path, file.size);
            await writeFullStreamToCache(cache, canonicalUrl, partRes, file.size, signal, (delta) => {
              bytesDone += delta;
              setSnapshot(pack.id, { state: "downloading", bytesDone });
            });
            break;
          }

          if (partRes.status !== 206) {
            throw new Error(`http_${partRes.status}`);
          }

          const chunk = new Uint8Array(await partRes.arrayBuffer());
          if (chunk.byteLength !== range.size) {
            throw new Error("part_incomplete");
          }
          await partialsCache.put(
            getPartialPartUrl(pack.id, file.path, i),
            makeSizedResponse(chunk, range.size, "application/octet-stream"),
          );
          doneSet.add(i);
          bytesDone += range.size;
          setSnapshot(pack.id, { state: "downloading", bytesDone });
        }

        if (!fallbackFullFile) {
          recordCrashTrace({
            feature: pack.capability === "voice" ? "speech" : "assistant",
            model: pack.label,
            step: "saving",
            percent: pack.totalBytes > 0 ? Math.round((bytesDone / pack.totalBytes) * 100) : null,
          });
          setSnapshot(pack.id, { state: "saving", bytesDone });
          await assemblePartialsIntoCache(
            pack,
            file.path,
            file.size,
            cache,
            partialsCache,
            canonicalUrl,
            signal,
          );
        }
      } else {
        const res = await fetch(fetchUrl, { signal });
        if (!res.ok) {
          throw new Error(`http_${res.status}`);
        }
        await writeFullStreamToCache(cache, canonicalUrl, res, file.size, signal, (delta) => {
          bytesDone = Math.min(pack.totalBytes, fileBaseBytes + (bytesDone - fileBaseBytes) + delta);
          setSnapshot(pack.id, { state: "downloading", bytesDone });
        });
      }
      completedFiles.add(file.path);
    }

    const status = await getPackStatus(pack.id);
    if (!status.ready) {
      throw new Error("verify_failed");
    }

    clearCrashTrace();
    setSnapshot(pack.id, {
      state: "ready",
      bytesDone: pack.totalBytes,
      percent: 100,
      pausedByUser: false,
      requiredFreeBytes: null,
      error: null,
    });
  } catch (err) {
    clearCrashTrace();
    if (signal.aborted) {
      // pausePackDownload, handleOfflineEvent, or cancelPackDownload already updated the state.
      return;
    }
    if (isNetworkError(err)) {
      setSnapshot(pack.id, {
        state: "offline",
        pausedByUser: false,
        requiredFreeBytes: null,
        error: null,
      });
      return;
    }
    setSnapshot(pack.id, {
      state: "failed",
      pausedByUser: false,
      requiredFreeBytes: null,
      error: DOWNLOAD_LABELS.failed,
    });
  }
}

async function pumpQueue(): Promise<void> {
  if (activePackId) return;
  const nextId = queue.shift();
  if (!nextId) {
    await releaseWakeLock();
    return;
  }
  const pack = getManifestPack(nextId);
  if (!pack) {
    void pumpQueue();
    return;
  }
  activePackId = nextId;
  activeAbortReason = null;
  activeController = new AbortController();
  try {
    await runSinglePackDownload(pack, activeController);
  } finally {
    activePackId = null;
    activeController = null;
    activeAbortReason = null;
    if (queue.length > 0) {
      void pumpQueue();
    } else {
      await releaseWakeLock();
    }
  }
}

function isTerminalForStartPromise(state: PackDownloadState): boolean {
  return (
    state === "ready" ||
    state === "paused_user" ||
    state === "offline" ||
    state === "mobile_data" ||
    state === "failed" ||
    state === "no_space" ||
    state === "not_downloaded"
  );
}

/**
 * Starts or resumes downloading a manifest pack.
 * Returns a Promise that resolves when that pack reaches ready/paused/offline/mobile_data/failed/no_space/not_downloaded.
 */
export function startPackDownload(
  packId: OfflinePackId,
  options?: StartPackDownloadOptions,
): Promise<PackDownloadSnapshot> {
  hydrateSnapshots();
  const pack = getManifestPack(packId);
  if (!pack) {
    return Promise.reject(new Error(`Unknown offline pack: ${packId}`));
  }

  if (!isBrowserOnline()) {
    const snap = setSnapshot(packId, {
      state: "offline",
      pausedByUser: false,
      requiredFreeBytes: null,
      error: null,
    });
    return Promise.resolve(snap);
  }

  if (isOnMobileDataOrSaveData() && !options?.bypassNetworkCheck) {
    const snap = setSnapshot(packId, {
      state: "mobile_data",
      pausedByUser: false,
      requiredFreeBytes: null,
      error: null,
    });
    return Promise.resolve(snap);
  }

  return new Promise((resolve) => {
    const checkDone = () => {
      const snap = getPackDownloadSnapshot(packId);
      if (isTerminalForStartPromise(snap.state)) {
        unsub();
        resolve(snap);
      }
    };
    const unsub = subscribePackDownloads(checkDone);

    if (activePackId === packId) {
      return;
    }
    if (!queue.includes(packId)) {
      queue.push(packId);
    }
    setSnapshot(packId, {
      state: activePackId ? "queued" : "downloading",
      pausedByUser: false,
      requiredFreeBytes: null,
      error: null,
    });
    void pumpQueue();
  });
}

export function pausePackDownload(packId: OfflinePackId): void {
  hydrateSnapshots();
  const qIdx = queue.indexOf(packId);
  if (qIdx >= 0) {
    queue.splice(qIdx, 1);
    setSnapshot(packId, { state: "paused_user", pausedByUser: true, error: null });
    return;
  }
  if (activePackId === packId && activeController) {
    activeAbortReason = "pause_user";
    setSnapshot(packId, { state: "paused_user", pausedByUser: true, error: null });
    activeController.abort();
    return;
  }
  const current = getPackDownloadSnapshot(packId);
  if (
    current.state === "offline" ||
    current.state === "mobile_data" ||
    current.state === "queued" ||
    current.state === "downloading"
  ) {
    setSnapshot(packId, { state: "paused_user", pausedByUser: true, error: null });
  }
}

export async function cancelPackDownload(packId: OfflinePackId): Promise<void> {
  hydrateSnapshots();
  const qIdx = queue.indexOf(packId);
  if (qIdx >= 0) {
    queue.splice(qIdx, 1);
  }
  if (activePackId === packId && activeController) {
    activeAbortReason = "cancel";
    activeController.abort();
  }
  await deletePackCache(packId);
  setSnapshot(packId, {
    state: "not_downloaded",
    bytesDone: 0,
    percent: 0,
    pausedByUser: false,
    requiredFreeBytes: null,
    error: null,
  });
}

export async function deletePack(packId: OfflinePackId): Promise<void> {
  await cancelPackDownload(packId);
}

/**
 * Resumes any downloads that were interrupted (reload, OS kill, or offline)
 * without touching user-paused downloads or downloading on mobile data / Data Saver.
 */
export function resumePendingPackDownloads(): void {
  hydrateSnapshots();
  const pending = Array.from(snapshots.values())
    .filter((snap) => {
      if (snap.pausedByUser) return false;
      if (snap.state === "ready" || snap.state === "not_downloaded") return false;
      if (snap.state === "failed" || snap.state === "no_space") return false;
      if (activePackId === snap.packId || queue.includes(snap.packId)) return false;
      return snap.state === "queued" || snap.state === "offline" || snap.state === "downloading" || snap.state === "saving";
    })
    .sort((a, b) => a.updatedAt - b.updatedAt);

  if (pending.length === 0) return;

  if (!isBrowserOnline()) {
    for (const snap of pending) {
      if (snap.state !== "offline") {
        setSnapshot(snap.packId, { state: "offline", pausedByUser: false, error: null });
      }
    }
    return;
  }

  if (isOnMobileDataOrSaveData()) {
    for (const snap of pending) {
      if (snap.state !== "mobile_data") {
        setSnapshot(snap.packId, { state: "mobile_data", pausedByUser: false, error: null });
      }
    }
    return;
  }

  for (const snap of pending) {
    void startPackDownload(snap.packId, { bypassNetworkCheck: false });
  }
}

function handleOfflineEvent(): void {
  hydrateSnapshots();
  const queuedIds = [...queue];
  queue.length = 0;
  for (const id of queuedIds) {
    const snap = getPackDownloadSnapshot(id);
    if (!snap.pausedByUser) {
      setSnapshot(id, { state: "offline", pausedByUser: false, error: null });
    }
  }
  if (activePackId && activeController && activeAbortReason === null) {
    const id = activePackId;
    activeAbortReason = "offline";
    setSnapshot(id, { state: "offline", pausedByUser: false, error: null });
    activeController.abort();
  }
}

function handleOnlineOrReturnEvent(): void {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    return;
  }
  resumePendingPackDownloads();
}

/** Attaches idempotent window listeners so offline/online/return resume automatically. */
export function initOfflineDownloadListeners(): void {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;
  window.addEventListener("offline", handleOfflineEvent);
  window.addEventListener("online", handleOnlineOrReturnEvent);
  window.addEventListener("pageshow", handleOnlineOrReturnEvent);
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleOnlineOrReturnEvent);
  }
}

/** Syncs stored snapshot state against actual verified Cache Storage contents. */
export async function refreshAllPackStatuses(): Promise<void> {
  hydrateSnapshots();
  for (const pack of getAllManifestPacks()) {
    if (activePackId === pack.id || queue.includes(pack.id)) continue;
    const status = await getPackStatus(pack.id);
    const current = getPackDownloadSnapshot(pack.id);
    if (status.ready) {
      if (current.state !== "ready" || current.bytesDone !== pack.totalBytes) {
        setSnapshot(pack.id, {
          state: "ready",
          bytesDone: pack.totalBytes,
          percent: 100,
          pausedByUser: false,
          requiredFreeBytes: null,
          error: null,
        });
      }
    } else if (status.cachedBytes > 0) {
      if (current.state === "ready" || current.state === "not_downloaded") {
        setSnapshot(pack.id, {
          state: isBrowserOnline()
            ? isOnMobileDataOrSaveData()
              ? "mobile_data"
              : "paused_user"
            : "offline",
          bytesDone: status.cachedBytes,
          pausedByUser: current.pausedByUser,
          error: null,
        });
      }
    } else if (current.state === "ready") {
      setSnapshot(pack.id, {
        state: "not_downloaded",
        bytesDone: 0,
        percent: 0,
        pausedByUser: false,
        requiredFreeBytes: null,
        error: null,
      });
    }
  }
}

/** Once at startup, aborts any leftover Background Fetch registrations from older versions. */
export async function abortLegacyBackgroundFetches(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const bgFetch = (
      reg as ServiceWorkerRegistration & {
        backgroundFetch?: {
          getIds?: () => Promise<string[]>;
          get?: (id: string) => Promise<{ abort?: () => Promise<boolean> } | undefined>;
        };
      }
    ).backgroundFetch;
    if (!bgFetch?.getIds || !bgFetch.get) return;
    const ids = await bgFetch.getIds();
    for (const id of ids) {
      if (id.startsWith("panga-dl:")) {
        const entry = await bgFetch.get(id);
        await entry?.abort?.().catch(() => false);
      }
    }
  } catch {
    // ignore unsupported or unready SW
  }
}

/** Test helper to reset in-memory state cleanly between Vitest runs. */
export function __resetOfflineDownloadsForTests(): void {
  queue.length = 0;
  if (activeController) {
    activeAbortReason = "cancel";
    activeController.abort();
    activeController = null;
  }
  activePackId = null;
  activeAbortReason = null;
  snapshots.clear();
  cachedList = [];
  loadedFromStorage = false;
  persistRequested = false;
  if (listenersAttached && typeof window !== "undefined") {
    window.removeEventListener("offline", handleOfflineEvent);
    window.removeEventListener("online", handleOnlineOrReturnEvent);
    window.removeEventListener("pageshow", handleOnlineOrReturnEvent);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleOnlineOrReturnEvent);
    }
    listenersAttached = false;
  }
}

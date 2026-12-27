// src/offline/download.ts
// Unified single-queue resumable downloader for all offline assistant and voice packs.
// Uses 16 MB Range chunks into panga-partials, verifies exact byte counts into
// transformers-cache, caches the two browser /ort/ files into panga-speech-runtime,
// requests persistent storage and wake lock, and never hands off to Background Fetch.

import { useSyncExternalStore } from "react";
import {
  formatPackSize,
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
  clearOfflineDownloadControls,
  makeDownloadKey,
  registerOfflineDownloadControls,
  removeOfflineDownload,
  upsertOfflineDownload,
  type OfflineDownloadKind,
} from "../pwa/offlineDownloads";
import { clearCrashTrace, recordCrashTrace } from "../pwa/crashTrace";

export const KEEP_OPEN_MESSAGE = "Keep Panga open. If it closes, tap Resume.";

export type PackDownloadState =
  | "not_downloaded"
  | "queued"
  | "downloading"
  | "paused"
  | "saving"
  | "ready"
  | "error";

export interface PackDownloadSnapshot {
  packId: OfflinePackId;
  capability: OfflinePackCapability;
  label: string;
  state: PackDownloadState;
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  currentFile: string | null;
  error: string | null;
  updatedAt: number;
}

const SNAPSHOT_KEY = "panga-offline-pack-downloads-v1";

type Listener = () => void;
const listeners = new Set<Listener>();
const snapshots = new Map<OfflinePackId, PackDownloadSnapshot>();
const queue: OfflinePackId[] = [];
let activePackId: OfflinePackId | null = null;
let activeController: AbortController | null = null;
let loadedFromStorage = false;
let wakeLockSentinel: WakeLockSentinel | null = null;
let cachedList: ReadonlyArray<PackDownloadSnapshot> = [];
let persistRequested = false;

function defaultSnapshot(pack: ManifestPack): PackDownloadSnapshot {
  return {
    packId: pack.id,
    capability: pack.capability,
    label: pack.label,
    state: "not_downloaded",
    bytesDone: 0,
    bytesTotal: pack.totalBytes,
    percent: 0,
    currentFile: null,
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
    const parsed = JSON.parse(raw) as Record<string, Partial<PackDownloadSnapshot>>;
    for (const pack of getAllManifestPacks()) {
      const entry = parsed?.[pack.id];
      if (!entry || typeof entry !== "object") continue;
      let state = (entry.state ?? "not_downloaded") as PackDownloadState;
      // After reload/restart, any in-flight state becomes paused so Resume picks up cleanly.
      if (state === "downloading" || state === "queued" || state === "saving") {
        state = "paused";
      }
      const bytesDone =
        typeof entry.bytesDone === "number" && Number.isFinite(entry.bytesDone)
          ? Math.max(0, Math.min(pack.totalBytes, entry.bytesDone))
          : 0;
      const percent = pack.totalBytes > 0 ? Math.min(100, Math.round((bytesDone / pack.totalBytes) * 100)) : 0;
      snapshots.set(pack.id, {
        packId: pack.id,
        capability: pack.capability,
        label: pack.label,
        state,
        bytesDone,
        bytesTotal: pack.totalBytes,
        percent,
        currentFile: null,
        error: typeof entry.error === "string" ? entry.error : null,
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

function syncGlobalBar(snap: PackDownloadSnapshot): void {
  const kind = kindForPack(snap.capability);
  const key = makeDownloadKey(kind, snap.packId);
  if (snap.state === "not_downloaded" || snap.state === "ready") {
    clearOfflineDownloadControls(key);
    removeOfflineDownload(key);
    return;
  }
  const route =
    snap.capability === "voice"
      ? "/downloads?tab=models&focus=voice"
      : "/downloads?tab=models&focus=assistant";
  const mappedStatus =
    snap.state === "downloading" || snap.state === "saving" || snap.state === "queued"
      ? "downloading"
      : snap.state === "paused"
        ? "paused"
        : "error";
  upsertOfflineDownload({
    id: snap.packId,
    kind,
    label: snap.label,
    status: mappedStatus,
    transport: "streaming",
    percent: snap.percent,
    loadedBytes: snap.bytesDone,
    totalBytes: snap.bytesTotal,
    fileName: snap.currentFile ?? undefined,
    route,
    error: snap.error,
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
    bytesDone,
    bytesTotal: pack.totalBytes,
    percent,
    updatedAt: Date.now(),
  };
  snapshots.set(packId, next);
  syncGlobalBar(next);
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

async function checkFreeSpaceForPack(pack: ManifestPack): Promise<{ ok: true } | { ok: false; error: string }> {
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
        return {
          ok: false,
          error: `Not enough free space. ${pack.label} needs at least ${formatPackSize(required)} free (${formatPackSize(free)} available). Delete unused downloads and try again.`,
        };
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
      throw new Error("A downloaded file was incomplete. Tap Resume to try again.");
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
      throw new Error("A downloaded file was incomplete. Tap Resume to try again.");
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
      throw new Error(`Could not download runtime file ${file.path}.`);
    }
    const contentType = res.headers?.get?.("content-type") || "application/octet-stream";
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength !== file.size) {
      throw new Error(`Runtime file ${file.path} was incomplete.`);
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
        controller.error(new Error("A download part is missing. Tap Resume to fetch it again."));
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
      throw new Error("A downloaded file was incomplete. Tap Resume to try again.");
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
    setSnapshot(pack.id, { state: "error", error: space.error, currentFile: null });
    return;
  }
  if (!hasCacheApi()) {
    setSnapshot(pack.id, {
      state: "error",
      error: "Offline storage is not available in this browser.",
      currentFile: null,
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

  setSnapshot(pack.id, {
    state: "downloading",
    bytesDone,
    currentFile: "Preparing offline engine…",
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

      setSnapshot(pack.id, {
        state: "downloading",
        bytesDone,
        currentFile: file.path,
        error: null,
      });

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
            // Server ignored Range header; stream whole file directly into transformers-cache.
            fallbackFullFile = true;
            // Subtract any previously downloaded parts for this file before re-counting from zero.
            let prevFilePartBytes = 0;
            for (const prevIdx of doneSet) {
              prevFilePartBytes += getPartRange(file.size, prevIdx).size;
            }
            bytesDone = Math.max(0, bytesDone - prevFilePartBytes);
            await deleteFilePartials(pack.id, file.path, file.size);
            await writeFullStreamToCache(cache, canonicalUrl, partRes, file.size, signal, (delta) => {
              bytesDone += delta;
              setSnapshot(pack.id, { state: "downloading", bytesDone, currentFile: file.path });
            });
            break;
          }

          if (partRes.status !== 206) {
            throw new Error(`Could not download ${file.path} (HTTP ${partRes.status}).`);
          }

          const chunk = new Uint8Array(await partRes.arrayBuffer());
          if (chunk.byteLength !== range.size) {
            throw new Error(`A part of ${file.path} was incomplete. Tap Resume to retry.`);
          }
          await partialsCache.put(
            getPartialPartUrl(pack.id, file.path, i),
            makeSizedResponse(chunk, range.size, "application/octet-stream"),
          );
          doneSet.add(i);
          bytesDone += range.size;
          setSnapshot(pack.id, { state: "downloading", bytesDone, currentFile: file.path });
        }

        if (!fallbackFullFile) {
          recordCrashTrace({
            feature: pack.capability === "voice" ? "speech" : "assistant",
            model: pack.label,
            step: "saving",
            percent: pack.totalBytes > 0 ? Math.round((bytesDone / pack.totalBytes) * 100) : null,
          });
          setSnapshot(pack.id, { state: "saving", bytesDone, currentFile: file.path });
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
          throw new Error(`Could not download ${file.path} (HTTP ${res.status}).`);
        }
        await writeFullStreamToCache(cache, canonicalUrl, res, file.size, signal, (delta) => {
          bytesDone = Math.min(pack.totalBytes, fileBaseBytes + (bytesDone - fileBaseBytes) + delta);
          setSnapshot(pack.id, { state: "downloading", bytesDone, currentFile: file.path });
        });
      }
      completedFiles.add(file.path);
    }

    const status = await getPackStatus(pack.id);
    if (!status.ready) {
      throw new Error("Some files were incomplete. Tap Resume to finish the download.");
    }

    clearCrashTrace();
    setSnapshot(pack.id, {
      state: "ready",
      bytesDone: pack.totalBytes,
      percent: 100,
      currentFile: null,
      error: null,
    });
  } catch (err) {
    if (signal.aborted) {
      clearCrashTrace();
      // pausePackDownload or cancelPackDownload already updated the state.
      return;
    }
    const message =
      err instanceof Error && err.message.trim()
        ? err.message
        : "Download failed. Check your connection and tap Resume.";
    clearCrashTrace();
    setSnapshot(pack.id, { state: "error", currentFile: null, error: message });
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
  activeController = new AbortController();
  try {
    await runSinglePackDownload(pack, activeController);
  } finally {
    activePackId = null;
    activeController = null;
    if (queue.length > 0) {
      void pumpQueue();
    } else {
      await releaseWakeLock();
    }
  }
}

/**
 * Starts or resumes downloading a manifest pack.
 * Returns a Promise that resolves ONLY when that pack finishes (or pauses/cancels/errors).
 */
export function startPackDownload(packId: OfflinePackId): Promise<PackDownloadSnapshot> {
  hydrateSnapshots();
  const pack = getManifestPack(packId);
  if (!pack) {
    return Promise.reject(new Error(`Unknown offline pack: ${packId}`));
  }

  return new Promise((resolve) => {
    const checkDone = () => {
      const snap = getPackDownloadSnapshot(packId);
      if (snap.state === "ready" || snap.state === "paused" || snap.state === "error" || snap.state === "not_downloaded") {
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
      error: null,
      currentFile: activePackId ? "Waiting in queue" : "Preparing offline engine…",
    });
    void pumpQueue();
  });
}

export function pausePackDownload(packId: OfflinePackId): void {
  hydrateSnapshots();
  const qIdx = queue.indexOf(packId);
  if (qIdx >= 0) {
    queue.splice(qIdx, 1);
    setSnapshot(packId, { state: "paused", currentFile: null });
    return;
  }
  if (activePackId === packId && activeController) {
    setSnapshot(packId, { state: "paused", currentFile: null });
    activeController.abort();
  }
}

export async function cancelPackDownload(packId: OfflinePackId): Promise<void> {
  hydrateSnapshots();
  const qIdx = queue.indexOf(packId);
  if (qIdx >= 0) {
    queue.splice(qIdx, 1);
  }
  if (activePackId === packId && activeController) {
    activeController.abort();
  }
  await deletePackCache(packId);
  setSnapshot(packId, {
    state: "not_downloaded",
    bytesDone: 0,
    percent: 0,
    currentFile: null,
    error: null,
  });
}

export async function deletePack(packId: OfflinePackId): Promise<void> {
  await cancelPackDownload(packId);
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
          currentFile: null,
          error: null,
        });
      }
    } else if (status.cachedBytes > 0) {
      if (current.state === "ready" || current.state === "not_downloaded") {
        setSnapshot(pack.id, {
          state: "paused",
          bytesDone: status.cachedBytes,
          currentFile: null,
        });
      }
    } else if (current.state === "ready") {
      setSnapshot(pack.id, {
        state: "not_downloaded",
        bytesDone: 0,
        percent: 0,
        currentFile: null,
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
    activeController.abort();
    activeController = null;
  }
  activePackId = null;
  snapshots.clear();
  cachedList = [];
  loadedFromStorage = false;
  persistRequested = false;
}

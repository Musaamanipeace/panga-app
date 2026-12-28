// src/offline/store.ts
// Single Cache Storage layer and single definition of "Ready" for offline packs.

import {
  getAllManifestPacks,
  getCanonicalPackFileUrl,
  getManifestPack,
  getOrtRuntimeInfo,
  getPreferredOrtFiles,
  type OfflinePackId,
} from "./manifest";

export const TRANSFORMERS_CACHE_NAME = "transformers-cache";
export const PARTIALS_CACHE_NAME = "panga-partials";
export const RUNTIME_CACHE_NAME = "panga-speech-runtime";
export const PARTIAL_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MB

const ORT_VERSION_STORAGE_KEY = "panga-ort-runtime-version-v1";
const PRUNE_KEY = "panga-offline-cache-pruned-v1";

export interface PackCacheStatus {
  ready: boolean;
  cachedFiles: number;
  totalFiles: number;
  cachedBytes: number;
  totalBytes: number;
  ortReady: boolean;
  missingFiles: string[];
}

export function getPartialPartUrl(packId: string, filePath: string, partIndex: number): string {
  return `https://panga.invalid/partials/${encodeURIComponent(packId)}/${encodeURIComponent(filePath)}/part-${partIndex}`;
}

export function getPartCount(totalSize: number): number {
  if (totalSize <= 0) return 0;
  return Math.ceil(totalSize / PARTIAL_CHUNK_BYTES);
}

export function getPartRange(totalSize: number, partIndex: number): { start: number; end: number; size: number } {
  const start = partIndex * PARTIAL_CHUNK_BYTES;
  const end = Math.min(totalSize - 1, start + PARTIAL_CHUNK_BYTES - 1);
  return { start, end, size: Math.max(0, end - start + 1) };
}

export function hasCacheApi(): boolean {
  return typeof caches !== "undefined" && typeof caches.open === "function";
}

export async function getCachedResponseSize(cache: Cache, url: string): Promise<number | null> {
  const res = await cache.match(url);
  if (!res) return null;
  const headerLen = res.headers?.get?.("content-length");
  if (headerLen) {
    const parsed = Number(headerLen);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  try {
    // Prefer Blob metadata size instead of arrayBuffer() so 300-600 MB model files never load into JS RAM.
    if (typeof res.clone === "function" && typeof res.blob === "function") {
      const blob = await res.clone().blob();
      return blob.size;
    }
    const buf = await res.clone().arrayBuffer();
    return buf.byteLength;
  } catch {
    return null;
  }
}

export function getStoredOrtVersion(): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(ORT_VERSION_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

export function setStoredOrtVersion(version: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(ORT_VERSION_STORAGE_KEY, version);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Deletes panga-speech-runtime whenever onnxruntime-web changes version
 * so workers never mix stale WASM and JS binaries.
 */
export async function ensureOrtRuntimeCacheFresh(): Promise<void> {
  if (!hasCacheApi()) return;
  const current = getOrtRuntimeInfo().version;
  const stored = getStoredOrtVersion();
  if (stored && stored !== current) {
    try {
      await caches.delete(RUNTIME_CACHE_NAME);
    } catch {
      // ignore delete errors
    }
  }
  setStoredOrtVersion(current);
}

/** Checks that both preferred /ort/ files for this browser are cached with the exact expected size. */
export async function checkOrtRuntimeReady(): Promise<boolean> {
  if (!hasCacheApi()) return false;
  const current = getOrtRuntimeInfo().version;
  const stored = getStoredOrtVersion();
  if (stored && stored !== current) return false;
  const files = getPreferredOrtFiles();
  if (files.length < 2) return false;
  const cache = await caches.open(RUNTIME_CACHE_NAME);
  for (const file of files) {
    const size = await getCachedResponseSize(cache, file.path);
    if (size === null || size !== file.size) return false;
  }
  return true;
}

/**
 * Single definition of "Ready":
 * returns ready: true ONLY if every manifest file exists in transformers-cache
 * with exact byte size match AND both browser /ort/ runtime files are cached
 * with exact byte size match.
 */
export async function getPackStatus(packId: OfflinePackId | string): Promise<PackCacheStatus> {
  const pack = getManifestPack(packId);
  if (!pack) {
    return {
      ready: false,
      cachedFiles: 0,
      totalFiles: 0,
      cachedBytes: 0,
      totalBytes: 0,
      ortReady: false,
      missingFiles: [],
    };
  }
  if (!hasCacheApi()) {
    return {
      ready: false,
      cachedFiles: 0,
      totalFiles: pack.files.length,
      cachedBytes: 0,
      totalBytes: pack.totalBytes,
      ortReady: false,
      missingFiles: pack.files.map((f) => f.path),
    };
  }

  const [cache, partialsCache, ortReady] = await Promise.all([
    caches.open(TRANSFORMERS_CACHE_NAME),
    caches.open(PARTIALS_CACHE_NAME),
    checkOrtRuntimeReady(),
  ]);

  let cachedFiles = 0;
  let cachedBytes = 0;
  const missingFiles: string[] = [];

  for (const file of pack.files) {
    const url = getCanonicalPackFileUrl(pack, file.path);
    const size = await getCachedResponseSize(cache, url);
    if (size !== null && size === file.size) {
      cachedFiles += 1;
      cachedBytes += file.size;
      continue;
    }
    missingFiles.push(file.path);
    if (file.size > PARTIAL_CHUNK_BYTES) {
      const count = getPartCount(file.size);
      for (let i = 0; i < count; i++) {
        const range = getPartRange(file.size, i);
        const partSize = await getCachedResponseSize(partialsCache, getPartialPartUrl(pack.id, file.path, i));
        if (partSize !== null && partSize === range.size) {
          cachedBytes += range.size;
        }
      }
    }
  }

  return {
    ready: cachedFiles === pack.files.length && ortReady,
    cachedFiles,
    totalFiles: pack.files.length,
    cachedBytes: Math.min(pack.totalBytes, cachedBytes),
    totalBytes: pack.totalBytes,
    ortReady,
    missingFiles,
  };
}

export async function getAllPackStatuses(): Promise<Record<OfflinePackId, PackCacheStatus>> {
  const packs = getAllManifestPacks();
  const entries = await Promise.all(
    packs.map(async (p) => [p.id, await getPackStatus(p.id)] as const),
  );
  return Object.fromEntries(entries) as Record<OfflinePackId, PackCacheStatus>;
}

export async function deleteFilePartials(packId: string, filePath: string, totalSize: number): Promise<void> {
  if (!hasCacheApi()) return;
  const partials = await caches.open(PARTIALS_CACHE_NAME);
  const count = getPartCount(totalSize);
  for (let i = 0; i < count; i++) {
    try {
      await partials.delete(getPartialPartUrl(packId, filePath, i));
    } catch {
      // ignore
    }
  }
}

export async function deletePackPartials(packId: string): Promise<void> {
  if (!hasCacheApi()) return;
  const partials = await caches.open(PARTIALS_CACHE_NAME);
  const prefix = `https://panga.invalid/partials/${encodeURIComponent(packId)}/`;
  try {
    const keys = await partials.keys();
    for (const req of keys) {
      if (req.url.startsWith(prefix)) {
        await partials.delete(req);
      }
    }
  } catch {
    const pack = getManifestPack(packId);
    if (pack) {
      for (const file of pack.files) {
        if (file.size > PARTIAL_CHUNK_BYTES) {
          await deleteFilePartials(pack.id, file.path, file.size);
        }
      }
    }
  }
}

export async function deletePackCache(packId: OfflinePackId | string): Promise<void> {
  if (!hasCacheApi()) return;
  const pack = getManifestPack(packId);
  await deletePackPartials(packId);
  if (!pack) return;
  const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
  for (const file of pack.files) {
    const url = getCanonicalPackFileUrl(pack, file.path);
    try {
      await cache.delete(url);
    } catch {
      // ignore
    }
  }
}

/**
 * Deletes old entries in transformers-cache that are not listed in manifest.json.
 * Runs once per manifest version/revision signature unless forced.
 */
export async function pruneUnlistedTransformersCache(force = false): Promise<number> {
  if (!hasCacheApi()) return 0;
  const packs = getAllManifestPacks();
  const signature = packs.map((p) => `${p.id}:${p.revision}`).join("|");
  if (!force) {
    try {
      if (typeof localStorage !== "undefined" && localStorage.getItem(PRUNE_KEY) === signature) {
        return 0;
      }
    } catch {
      // proceed
    }
  }

  const allowed = new Set<string>();
  for (const pack of packs) {
    for (const file of pack.files) {
      allowed.add(getCanonicalPackFileUrl(pack, file.path));
    }
  }

  let deleted = 0;
  try {
    const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
    const keys = await cache.keys();
    for (const req of keys) {
      if (!allowed.has(req.url)) {
        const ok = await cache.delete(req);
        if (ok) deleted += 1;
      }
    }
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(PRUNE_KEY, signature);
    }
  } catch {
    // ignore storage errors
  }
  return deleted;
}

// src/ai/local/modelCache.ts
// Manages downloading, verifying, and deleting offline Hugging Face ONNX models
// in the browser Cache API (`transformers-cache`) so Stage 3's worker can reuse them offline.

import {
  clearDownloadedModelMeta,
  loadLocalModelPrefs,
  recordDownloadedModel,
  type LocalModelDtype,
  type LocalModelPrefs,
  type LocalModelSpec,
} from "./models";

export const TRANSFORMERS_CACHE_NAME = "transformers-cache";

export interface ModelDownloadProgress {
  phase: "listing" | "downloading" | "done";
  fileName: string;
  fileIndex: number;
  fileCount: number;
  loadedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface StorageEstimateInfo {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  freeBytes: number;
}

export type StoragePersistenceState = "persistent" | "not_persistent" | "unsupported";
export type StoragePersistRequestResult = "granted" | "denied" | "unsupported";

interface HfTreeEntry {
  type?: string;
  path?: string;
  size?: number;
}

const METADATA_FILENAMES = new Set([
  "config.json",
  "generation_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "special_tokens_map.json",
  "added_tokens.json",
  "vocab.json",
  "merges.txt",
  "tokenizer.model",
  "chat_template.jinja",
]);

function getModelHostBase(): string {
  const host = (import.meta.env.VITE_MODEL_HOST as string | undefined)?.trim();
  if (host) return host.replace(/\/+$/, "");
  return "https://huggingface.co";
}

function getTreeApiUrl(repo: string): string {
  const base = getModelHostBase();
  return `${base}/api/models/${repo}/tree/main?recursive=1`;
}

function getResolveUrl(repo: string, filePath: string): string {
  const base = getModelHostBase();
  return `${base}/${repo}/resolve/main/${filePath}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = 1024 * 1024 * 1024;
  const mb = 1024 * 1024;
  const kb = 1024;
  if (bytes >= gb) return `${(bytes / gb).toFixed(2)} GB`;
  if (bytes >= mb) return `${bytes >= 100 * mb ? Math.round(bytes / mb) : (bytes / mb).toFixed(1)} MB`;
  if (bytes >= kb) return `${Math.round(bytes / kb)} KB`;
  return `${Math.round(bytes)} B`;
}

export function detectCellularConnection(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & {
    connection?: { type?: string; saveData?: boolean };
  };
  const conn = nav.connection;
  if (!conn) return false;
  return conn.type === "cellular" || Boolean(conn.saveData);
}

export async function estimateStorageSpace(): Promise<StorageEstimateInfo> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
    return { supported: false, usageBytes: 0, quotaBytes: 0, freeBytes: 0 };
  }
  try {
    const est = await navigator.storage.estimate();
    const usageBytes = typeof est.usage === "number" && est.usage > 0 ? est.usage : 0;
    const quotaBytes = typeof est.quota === "number" && est.quota > 0 ? est.quota : 0;
    const freeBytes = Math.max(0, quotaBytes - usageBytes);
    return { supported: true, usageBytes, quotaBytes, freeBytes };
  } catch {
    return { supported: false, usageBytes: 0, quotaBytes: 0, freeBytes: 0 };
  }
}

export async function getStoragePersistenceState(): Promise<StoragePersistenceState> {
  if (typeof navigator === "undefined" || !navigator.storage?.persisted) {
    return "unsupported";
  }
  try {
    const persisted = await navigator.storage.persisted();
    return persisted ? "persistent" : "not_persistent";
  } catch {
    return "unsupported";
  }
}

export async function requestPersistentStorage(): Promise<StoragePersistRequestResult> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) {
    return "unsupported";
  }
  try {
    const granted = await navigator.storage.persist();
    return granted ? "granted" : "denied";
  } catch {
    return "unsupported";
  }
}

function matchesDtypeOnnxFile(filePath: string, dtype: LocalModelDtype): boolean {
  const lower = filePath.toLowerCase();
  const isOnnxOrShard =
    lower.endsWith(".onnx") || lower.endsWith(".onnx_data") || lower.endsWith(".onnx.data");
  if (!isOnnxOrShard) return false;

  if (dtype === "q4") {
    return /_q4\.onnx(_data|\.data)?$/.test(lower);
  }
  if (dtype === "q4f16") {
    return /_q4f16\.onnx(_data|\.data)?$/.test(lower);
  }
  return /_(q8|int8)\.onnx(_data|\.data)?$/.test(lower);
}

export function selectRepoFilesForDtype(
  entries: ReadonlyArray<HfTreeEntry>,
  dtype: LocalModelDtype
): Array<{ path: string; size: number }> {
  const files = entries.filter(
    (e): e is { type: "file"; path: string; size?: number } =>
      e.type === "file" && typeof e.path === "string" && e.path.length > 0 && !e.path.includes("..")
  );

  const metadata = files.filter((f) => {
    const name = f.path.split("/").pop()?.toLowerCase() ?? "";
    return !f.path.includes("/") && METADATA_FILENAMES.has(name);
  });

  const weights = files.filter((f) => matchesDtypeOnnxFile(f.path, dtype));
  const hasOnnxGraph = weights.some((f) => f.path.toLowerCase().endsWith(".onnx"));

  if (!hasOnnxGraph) {
    throw new Error(`No ${dtype} ONNX model file found in this repository.`);
  }

  return [...metadata, ...weights].map((f) => ({
    path: f.path,
    size: typeof f.size === "number" && f.size > 0 ? f.size : 0,
  }));
}

async function openModelCache(): Promise<Cache> {
  if (typeof caches === "undefined" || typeof caches.open !== "function") {
    throw new Error("Offline model storage is not available in this browser.");
  }
  return caches.open(TRANSFORMERS_CACHE_NAME);
}

function repoCachePrefix(repo: string): string {
  return `${getModelHostBase()}/${repo}/resolve/`;
}

export async function isModelCached(
  model: LocalModelSpec,
  prefs: LocalModelPrefs = loadLocalModelPrefs()
): Promise<boolean> {
  if (typeof caches === "undefined" || typeof caches.open !== "function") {
    return false;
  }
  try {
    const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
    const meta = prefs.downloadedManifest[model.id];
    if (meta && meta.urls.length > 0) {
      const checks = await Promise.all(meta.urls.map((url) => cache.match(url)));
      return checks.every(Boolean);
    }

    const keys = await cache.keys();
    const prefix = repoCachePrefix(model.repo).toLowerCase();
    return keys.some((req) => {
      const url = req.url.toLowerCase();
      return url.startsWith(prefix) && matchesDtypeOnnxFile(url, model.dtype);
    });
  } catch {
    return false;
  }
}

export async function listDownloadedModelIds(
  models: ReadonlyArray<LocalModelSpec>,
  prefs: LocalModelPrefs = loadLocalModelPrefs()
): Promise<Set<string>> {
  const results = await Promise.all(
    models.map(async (model) => ({ id: model.id, cached: await isModelCached(model, prefs) }))
  );
  return new Set(results.filter((r) => r.cached).map((r) => r.id));
}

async function readResponseWithProgress(
  response: Response,
  onChunk: (chunkBytes: number) => void,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  if (!response.body || typeof response.body.getReader !== "function") {
    const buf = await response.arrayBuffer();
    if (signal?.aborted) {
      throw new DOMException("Download canceled", "AbortError");
    }
    onChunk(buf.byteLength);
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => {});
        throw new DOMException("Download canceled", "AbortError");
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
        onChunk(value.byteLength);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

export async function downloadLocalModel(
  model: LocalModelSpec,
  opts: {
    signal?: AbortSignal;
    onProgress?: (progress: ModelDownloadProgress) => void;
  } = {}
): Promise<{ urls: string[]; bytes: number }> {
  const cache = await openModelCache();
  const writtenUrls: string[] = [];

  try {
    opts.onProgress?.({
      phase: "listing",
      fileName: "",
      fileIndex: 0,
      fileCount: 0,
      loadedBytes: 0,
      totalBytes: model.sizeBytes,
      percent: 0,
    });

    const treeRes = await fetch(getTreeApiUrl(model.repo), { signal: opts.signal });
    if (!treeRes.ok) {
      throw new Error(
        treeRes.status === 404
          ? `Repository "${model.repo}" was not found on Hugging Face.`
          : `Could not read file list for "${model.repo}".`
      );
    }

    const treeData = (await treeRes.json()) as unknown;
    if (!Array.isArray(treeData)) {
      throw new Error("Unexpected repository file list from Hugging Face.");
    }

    const files = selectRepoFilesForDtype(treeData as HfTreeEntry[], model.dtype);
    const knownTotal = files.reduce((sum, f) => sum + f.size, 0);
    const totalBytes = knownTotal > 0 ? knownTotal : model.sizeBytes;
    let loadedBytes = 0;

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const url = getResolveUrl(model.repo, file.path);
      const fileName = file.path.split("/").pop() ?? file.path;

      opts.onProgress?.({
        phase: "downloading",
        fileName,
        fileIndex: i + 1,
        fileCount: files.length,
        loadedBytes,
        totalBytes,
        percent: totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0,
      });

      const res = await fetch(url, { signal: opts.signal });
      if (!res.ok) {
        throw new Error(`Could not download ${fileName}.`);
      }

      const contentType = res.headers.get("content-type") || "application/octet-stream";
      const data = await readResponseWithProgress(
        res,
        (chunkBytes) => {
          loadedBytes += chunkBytes;
          const denom = Math.max(totalBytes, loadedBytes);
          opts.onProgress?.({
            phase: "downloading",
            fileName,
            fileIndex: i + 1,
            fileCount: files.length,
            loadedBytes,
            totalBytes: denom,
            percent: denom > 0 ? Math.min(99, Math.round((loadedBytes / denom) * 100)) : 0,
          });
        },
        opts.signal
      );

      const headers = new Headers({
        "content-type": contentType,
        "content-length": String(data.byteLength),
      });
      await cache.put(url, new Response(data, { status: 200, headers }));
      writtenUrls.push(url);
    }

    recordDownloadedModel(model.id, {
      repo: model.repo,
      dtype: model.dtype,
      urls: writtenUrls,
      bytes: loadedBytes,
      downloadedAt: Date.now(),
    });

    opts.onProgress?.({
      phase: "done",
      fileName: "",
      fileIndex: files.length,
      fileCount: files.length,
      loadedBytes,
      totalBytes: loadedBytes,
      percent: 100,
    });

    return { urls: writtenUrls, bytes: loadedBytes };
  } catch (err) {
    // Clean up any partial files written during a failed or canceled download.
    await Promise.all(writtenUrls.map((url) => cache.delete(url).catch(() => false)));
    clearDownloadedModelMeta(model.id);
    throw err;
  }
}

export async function deleteLocalModel(model: LocalModelSpec): Promise<number> {
  let deleted = 0;
  const prefs = loadLocalModelPrefs();
  const manifestUrls = new Set(prefs.downloadedManifest[model.id]?.urls ?? []);
  const otherManifestUrls = new Set<string>();
  let hasOtherForSameRepo = false;
  for (const [otherId, meta] of Object.entries(prefs.downloadedManifest)) {
    if (otherId === model.id) continue;
    if (meta.repo.toLowerCase() === model.repo.toLowerCase()) {
      hasOtherForSameRepo = true;
      for (const u of meta.urls) otherManifestUrls.add(u);
    }
  }
  const prefix = repoCachePrefix(model.repo).toLowerCase();

  if (typeof caches !== "undefined" && typeof caches.open === "function") {
    try {
      const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
      const keys = await cache.keys();
      const targets = keys.filter((req) => {
        if (otherManifestUrls.has(req.url)) return false;
        if (manifestUrls.has(req.url)) return true;
        if (hasOtherForSameRepo) {
          return req.url.toLowerCase().startsWith(prefix) && matchesDtypeOnnxFile(req.url, model.dtype);
        }
        return req.url.toLowerCase().startsWith(prefix);
      });
      const results = await Promise.all(targets.map((req) => cache.delete(req)));
      deleted = results.filter(Boolean).length;
    } catch {
      // Still clear local manifest even if cache lookup fails.
    }
  }

  clearDownloadedModelMeta(model.id);
  return deleted;
}

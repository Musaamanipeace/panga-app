// src/ai/local/modelCache.ts
// Manages downloading, verifying, and deleting offline Hugging Face ONNX models
// in the browser Cache API (`transformers-cache`) so Stage 3's worker can reuse them offline.

import { useEffect, useState } from "react";
import {
  clearOfflineDownloadControls,
  getOfflineDownloads,
  makeDownloadKey,
  registerOfflineDownloadControls,
  removeOfflineDownload,
  subscribeOfflineDownloads,
  upsertOfflineDownload,
} from "../../pwa/offlineDownloads";
import {
  abortBackgroundFetchJob,
  getActiveBackgroundFetchRegistrations,
  isBackgroundFetchSupported,
  parseBgFetchJobId,
  startBackgroundFetchJob,
  subscribeBackgroundFetchMessages,
  type BgFetchEventMessage,
} from "../../pwa/backgroundFetch";
import { clearCrashTrace, recordCrashTrace } from "../../pwa/crashTrace";
import { WHISPER_MODELS, type WhisperModelKey } from "../../voice/models";
import { markModelReady, unmarkModelReady } from "../../voice/prefs";
import {
  clearDownloadedModelMeta,
  loadLocalModelPrefs,
  recordDownloadedModel,
  type LocalModelDtype,
  type LocalModelPrefs,
  type LocalModelSpec,
} from "./models";

export const TRANSFORMERS_CACHE_NAME = "transformers-cache";
export const LARGE_MODEL_WARNING_BYTES = 400 * 1024 * 1024;

export function isPhoneDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPod|Mobile/i.test(ua)) return true;
  if (typeof window !== "undefined" && window.innerWidth > 0 && window.innerWidth <= 768) {
    return /Mobi|Android/i.test(ua);
  }
  return false;
}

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

function makeAbortError(): DOMException {
  return new DOMException("Download canceled", "AbortError");
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

async function streamFileToCache(
  cache: Cache,
  url: string,
  response: Response,
  expectedBytes: number,
  onChunk: (chunkBytes: number) => void,
  signal?: AbortSignal
): Promise<number> {
  if (signal?.aborted) {
    throw makeAbortError();
  }

  const contentType = response.headers.get("content-type") || "application/octet-stream";
  const headerLen = response.headers.get("content-length");
  const parsedHeaderLen = headerLen ? Number(headerLen) : 0;
  const knownLen =
    Number.isFinite(parsedHeaderLen) && parsedHeaderLen > 0
      ? parsedHeaderLen
      : expectedBytes > 0
        ? expectedBytes
        : 0;

  const headers = new Headers({
    "content-type": contentType,
  });
  if (knownLen > 0) {
    headers.set("content-length", String(knownLen));
  }

  if (
    !response.body ||
    typeof response.body.getReader !== "function" ||
    typeof ReadableStream === "undefined"
  ) {
    const blob = await response.blob();
    if (signal?.aborted) {
      throw makeAbortError();
    }
    const size = blob.size;
    headers.set("content-length", String(size));
    try {
      await cache.put(url, new Response(blob, { status: 200, headers }));
      if (signal?.aborted) {
        await cache.delete(url).catch(() => false);
        throw makeAbortError();
      }
      onChunk(size);
      return size;
    } catch (err) {
      await cache.delete(url).catch(() => false);
      throw signal?.aborted ? makeAbortError() : err;
    }
  }

  const reader = response.body.getReader();
  let fileBytes = 0;
  let cancelled = false;
  let settled = false;
  let failure: unknown = null;
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const cancelReader = () => {
    if (cancelled) return;
    cancelled = true;
    void reader.cancel().catch(() => {});
  };

  const failStream = (err: unknown) => {
    if (settled) return;
    settled = true;
    failure = err;
    cancelReader();
    try {
      streamController?.error(err);
    } catch {
      // Controller may already be closed or errored.
    }
  };

  const onAbort = () => {
    failStream(makeAbortError());
  };

  signal?.addEventListener("abort", onAbort, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
    },
    async pull(controller) {
      if (settled) return;
      if (signal?.aborted) {
        failStream(makeAbortError());
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (settled) return;
        if (signal?.aborted) {
          failStream(makeAbortError());
          return;
        }
        if (done) {
          settled = true;
          controller.close();
          return;
        }
        if (value && value.byteLength > 0) {
          fileBytes += value.byteLength;
          controller.enqueue(value);
          onChunk(value.byteLength);
        }
      } catch (err) {
        failStream(signal?.aborted ? makeAbortError() : err);
      }
    },
    cancel() {
      if (!settled) {
        settled = true;
        if (signal?.aborted && !failure) {
          failure = makeAbortError();
        }
      }
      cancelReader();
    },
  });

  try {
    await cache.put(url, new Response(stream, { status: 200, headers }));
    if (failure) {
      throw failure;
    }
    if (signal?.aborted) {
      throw makeAbortError();
    }
    return fileBytes;
  } catch (err) {
    // Always remove any partial entry left by a failed or cancelled stream.
    await cache.delete(url).catch(() => false);
    if (signal?.aborted) {
      throw makeAbortError();
    }
    throw failure ?? err;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      reader.releaseLock();
    } catch {
      // Lock may already be released after error or cancel.
    }
  }
}

export async function downloadLocalModel(
  model: LocalModelSpec,
  opts: {
    signal?: AbortSignal;
    onProgress?: (progress: ModelDownloadProgress) => void;
    preserveCompletedFiles?: boolean;
  } = {}
): Promise<{ urls: string[]; bytes: number }> {
  const cache = await openModelCache();
  const writtenUrls: string[] = [];
  const allUrls: string[] = [];
  let inProgressUrl: string | null = null;
  const preserveCompleted = opts.preserveCompletedFiles === true;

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

      // When resuming a background download, reuse files that already finished cleanly.
      if (preserveCompleted) {
        const cachedMatch = await cache.match(url).catch(() => undefined);
        if (cachedMatch) {
          const cachedLenHeader = Number(cachedMatch.headers.get("content-length") ?? "0");
          const cachedBytes = cachedLenHeader > 0 ? cachedLenHeader : file.size;
          loadedBytes += cachedBytes;
          allUrls.push(url);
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
          continue;
        }
      }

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

      inProgressUrl = url;
      await streamFileToCache(
        cache,
        url,
        res,
        file.size,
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
      inProgressUrl = null;
      writtenUrls.push(url);
      allUrls.push(url);
    }

    recordDownloadedModel(model.id, {
      repo: model.repo,
      dtype: model.dtype,
      urls: allUrls,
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

    return { urls: allUrls, bytes: loadedBytes };
  } catch (err) {
    if (inProgressUrl) {
      await cache.delete(inProgressUrl).catch(() => false);
      inProgressUrl = null;
    }
    const isAbort = isAbortError(err);
    if (isAbort || !preserveCompleted) {
      // Explicit cancel or non-resumable download: remove partial files written during this attempt.
      await Promise.all(writtenUrls.map((url) => cache.delete(url).catch(() => false)));
      clearDownloadedModelMeta(model.id);
    }
    throw err;
  }
}

export interface LocalModelBackgroundSnapshot {
  downloadingId: string | null;
  progressByModel: Record<string, ModelDownloadProgress>;
  errorsByModel: Record<string, string>;
  interruptedByModel: Record<string, number | null>;
  completedVersion: number;
}

const bgControllers = new Map<string, AbortController>();
const bgPromises = new Map<string, Promise<void>>();
const bgProgress: Record<string, ModelDownloadProgress> = {};
const bgErrors: Record<string, string> = {};
const bgListeners = new Set<() => void>();
let bgCompletedVersion = 0;

function emitBg() {
  for (const fn of bgListeners) {
    try {
      fn();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

function buildBgSnapshot(): LocalModelBackgroundSnapshot {
  const downloadingId = bgControllers.keys().next().value ?? null;
  const interruptedByModel: Record<string, number | null> = {};
  for (const entry of getOfflineDownloads()) {
    if (entry.kind === "assistant" && entry.status === "interrupted") {
      interruptedByModel[entry.id] = entry.percent;
    }
  }
  return {
    downloadingId,
    progressByModel: { ...bgProgress },
    errorsByModel: { ...bgErrors },
    interruptedByModel,
    completedVersion: bgCompletedVersion,
  };
}

let cachedBgSnapshot: LocalModelBackgroundSnapshot = buildBgSnapshot();

subscribeOfflineDownloads(() => {
  cachedBgSnapshot = buildBgSnapshot();
  emitBg();
});

function refreshAndEmitBg() {
  cachedBgSnapshot = buildBgSnapshot();
  emitBg();
}

export function getLocalModelDownloadSnapshot(): LocalModelBackgroundSnapshot {
  return cachedBgSnapshot;
}

export function subscribeLocalModelDownloads(listener: () => void): () => void {
  bgListeners.add(listener);
  return () => {
    bgListeners.delete(listener);
  };
}

export function useLocalModelDownloadSnapshot(): LocalModelBackgroundSnapshot {
  const [snap, setSnap] = useState<LocalModelBackgroundSnapshot>(() =>
    getLocalModelDownloadSnapshot()
  );
  useEffect(() => {
    setSnap(getLocalModelDownloadSnapshot());
    return subscribeLocalModelDownloads(() => {
      setSnap(getLocalModelDownloadSnapshot());
    });
  }, []);
  return snap;
}

export function clearLocalModelDownloadError(modelId: string): void {
  if (!(modelId in bgErrors)) return;
  delete bgErrors[modelId];
  removeOfflineDownload(makeDownloadKey("assistant", modelId));
  refreshAndEmitBg();
}

const activeBgWatchers = new Map<string, () => void>();

function stopBgWatcher(key: string): void {
  const stop = activeBgWatchers.get(key);
  if (!stop) return;
  activeBgWatchers.delete(key);
  try {
    stop();
  } catch {
    // Ignore listener cleanup errors.
  }
}

export function cancelBackgroundLocalModelDownload(modelId: string): void {
  stopBgWatcher(makeDownloadKey("assistant", modelId));
  const controller = bgControllers.get(modelId);
  if (controller) {
    controller.abort();
  }
  void abortBackgroundFetchJob({
    cacheName: TRANSFORMERS_CACHE_NAME,
    kind: "assistant",
    id: modelId,
  });
}

async function listRepoDownloadUrls(
  repo: string,
  selector: (entries: ReadonlyArray<HfTreeEntry>) => Array<{ path: string; size: number }>
): Promise<{ urls: string[]; totalBytes: number }> {
  const treeRes = await fetch(getTreeApiUrl(repo));
  if (!treeRes.ok) {
    throw new Error(
      treeRes.status === 404
        ? `Repository "${repo}" was not found on Hugging Face.`
        : `Could not read file list for "${repo}".`
    );
  }
  const treeData = (await treeRes.json()) as unknown;
  if (!Array.isArray(treeData)) {
    throw new Error("Unexpected repository file list from Hugging Face.");
  }
  const files = selector(treeData as HfTreeEntry[]);
  const urls = files.map((f) => getResolveUrl(repo, f.path));
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  return { urls, totalBytes };
}

function selectSpeechRepoFiles(
  entries: ReadonlyArray<HfTreeEntry>
): Array<{ path: string; size: number }> {
  const files = entries.filter(
    (e): e is { type: "file"; path: string; size?: number } =>
      e.type === "file" && typeof e.path === "string" && e.path.length > 0 && !e.path.includes("..")
  );
  const metadata = files.filter((f) => {
    const name = f.path.split("/").pop()?.toLowerCase() ?? "";
    return !f.path.includes("/") && METADATA_FILENAMES.has(name);
  });
  const onnxWeights = files.filter((f) => {
    const lower = f.path.toLowerCase();
    return (
      lower.endsWith("_quantized.onnx") ||
      lower.endsWith("_q8.onnx") ||
      lower.endsWith("_int8.onnx") ||
      lower.endsWith("_q4.onnx") ||
      lower.endsWith(".onnx_data") ||
      lower.endsWith(".onnx.data")
    );
  });
  const fallbackOnnx = onnxWeights.length > 0
    ? onnxWeights
    : files.filter((f) => f.path.toLowerCase().endsWith(".onnx"));
  if (fallbackOnnx.length === 0) {
    throw new Error("No ONNX speech model files were found in this repository.");
  }
  return [...metadata, ...fallbackOnnx].map((f) => ({
    path: f.path,
    size: typeof f.size === "number" && f.size > 0 ? f.size : 0,
  }));
}

function watchBgFetchRegistration(
  kind: "assistant" | "speech",
  id: string,
  label: string,
  route: string,
  reg: {
    downloaded: number;
    downloadTotal: number;
    addEventListener: (type: "progress", listener: () => void) => void;
    removeEventListener: (type: "progress", listener: () => void) => void;
  },
  onProgress?: (p: ModelDownloadProgress) => void
): () => void {
  const key = makeDownloadKey(kind, id);
  stopBgWatcher(key);
  const onBgProgress = () => {
    const totalBytes = reg.downloadTotal > 0 ? reg.downloadTotal : 0;
    const loadedBytes = reg.downloaded > 0 ? reg.downloaded : 0;
    const percent = totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;
    recordCrashTrace({
      feature: kind,
      model: label,
      step: "downloading",
      percent,
    });
    const progress: ModelDownloadProgress = {
      phase: "downloading",
      fileName: "",
      fileIndex: 0,
      fileCount: 0,
      loadedBytes,
      totalBytes,
      percent,
    };
    onProgress?.(progress);
    upsertOfflineDownload({
      id,
      kind,
      label,
      status: "downloading",
      transport: "background_fetch",
      percent,
      loadedBytes,
      totalBytes,
      route,
      error: null,
    });
  };
  reg.addEventListener("progress", onBgProgress);
  const cleanup = () => reg.removeEventListener("progress", onBgProgress);
  activeBgWatchers.set(key, cleanup);
  onBgProgress();
  return () => stopBgWatcher(key);
}

export function startBackgroundLocalModelDownload(
  model: LocalModelSpec,
  onDone?: () => void
): Promise<void> {
  const existing = bgPromises.get(model.id);
  if (existing) return existing;

  const key = makeDownloadKey("assistant", model.id);
  const controller = new AbortController();
  bgControllers.set(model.id, controller);
  delete bgErrors[model.id];
  const initialProgress: ModelDownloadProgress = {
    phase: "listing",
    fileName: "",
    fileIndex: 0,
    fileCount: 0,
    loadedBytes: 0,
    totalBytes: model.sizeBytes,
    percent: 0,
  };
  bgProgress[model.id] = initialProgress;

  registerOfflineDownloadControls(key, {
    onCancel: () => cancelBackgroundLocalModelDownload(model.id),
  });
  recordCrashTrace({
    feature: "assistant",
    model: model.label,
    step: "downloading",
    percent: 0,
  });
  upsertOfflineDownload({
    id: model.id,
    kind: "assistant",
    label: model.label,
    status: "downloading",
    transport: isBackgroundFetchSupported() ? "background_fetch" : "streaming",
    percent: 0,
    loadedBytes: 0,
    totalBytes: model.sizeBytes,
    route: "/downloads?tab=models",
    error: null,
  });
  refreshAndEmitBg();

  const task = (async () => {
    if (isBackgroundFetchSupported()) {
      try {
        const listed = await listRepoDownloadUrls(model.repo, (entries) =>
          selectRepoFilesForDtype(entries, model.dtype)
        );
        const reg = await startBackgroundFetchJob({
          meta: { cacheName: TRANSFORMERS_CACHE_NAME, kind: "assistant", id: model.id },
          title: `Downloading ${model.label}`,
          urls: listed.urls,
          downloadTotal: listed.totalBytes > 0 ? listed.totalBytes : model.sizeBytes,
        });
        if (reg) {
          watchBgFetchRegistration(
            "assistant",
            model.id,
            model.label,
            "/downloads?tab=models",
            reg,
            (p) => {
              bgProgress[model.id] = p;
              refreshAndEmitBg();
            }
          );
          return;
        }
      } catch {
        // Fall through cleanly to streaming Cache Storage download below.
      }
    }

    await downloadLocalModel(model, {
      signal: controller.signal,
      preserveCompletedFiles: true,
      onProgress: (p) => {
        bgProgress[model.id] = p;
        recordCrashTrace({
          feature: "assistant",
          model: model.label,
          step: p.percent >= 99 ? "saving" : "downloading",
          percent: p.percent,
        });
        upsertOfflineDownload({
          id: model.id,
          kind: "assistant",
          label: model.label,
          status: p.phase === "done" ? "done" : "downloading",
          transport: "streaming",
          percent: p.percent,
          loadedBytes: p.loadedBytes,
          totalBytes: p.totalBytes,
          fileName: p.fileName || undefined,
          fileIndex: p.fileIndex || undefined,
          fileCount: p.fileCount || undefined,
          route: "/downloads?tab=models",
          error: null,
        });
        refreshAndEmitBg();
      },
    });

    clearCrashTrace();
    delete bgProgress[model.id];
    clearOfflineDownloadControls(key);
    removeOfflineDownload(key);
    bgCompletedVersion += 1;
    onDone?.();
  })()
    .catch((err) => {
      clearCrashTrace();
      delete bgProgress[model.id];
      clearOfflineDownloadControls(key);
      const isAbort = isAbortError(err);
      const msg = isAbort
        ? "Download canceled. Partial files were cleared."
        : err instanceof Error && err.message
          ? `${err.message} Completed files were kept so you can retry.`
          : "Could not finish the download. Completed files were kept so you can retry.";
      bgErrors[model.id] = msg;
      if (isAbort) {
        removeOfflineDownload(key);
      } else {
        upsertOfflineDownload({
          id: model.id,
          kind: "assistant",
          label: model.label,
          status: "error",
          transport: "streaming",
          percent: null,
          route: "/downloads?tab=models",
          error: msg,
        });
      }
    })
    .finally(() => {
      bgControllers.delete(model.id);
      bgPromises.delete(model.id);
      refreshAndEmitBg();
    });

  bgPromises.set(model.id, task);
  return task;
}

const speechBgControllers = new Map<string, AbortController>();
const speechBgPromises = new Map<string, Promise<void>>();
const speechBgErrors: Record<string, string> = {};
const speechBgProgress: Record<string, ModelDownloadProgress> = {};
const speechBgListeners = new Set<() => void>();
let speechCompletedVersion = 0;

function emitSpeechBg() {
  for (const fn of speechBgListeners) {
    try {
      fn();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

export interface SpeechDownloadSnapshot {
  downloadingId: WhisperModelKey | null;
  progressByModel: Record<string, ModelDownloadProgress>;
  errorsByModel: Record<string, string>;
  interruptedByModel: Record<string, number | null>;
  completedVersion: number;
}

function buildSpeechBgSnapshot(): SpeechDownloadSnapshot {
  const downloadingId = (speechBgControllers.keys().next().value as WhisperModelKey | undefined) ?? null;
  const interruptedByModel: Record<string, number | null> = {};
  for (const entry of getOfflineDownloads()) {
    if (entry.kind === "speech" && entry.status === "interrupted") {
      interruptedByModel[entry.id] = entry.percent;
    }
  }
  return {
    downloadingId,
    progressByModel: { ...speechBgProgress },
    errorsByModel: { ...speechBgErrors },
    interruptedByModel,
    completedVersion: speechCompletedVersion,
  };
}

let cachedSpeechSnapshot: SpeechDownloadSnapshot = buildSpeechBgSnapshot();

subscribeOfflineDownloads(() => {
  cachedSpeechSnapshot = buildSpeechBgSnapshot();
  emitSpeechBg();
});

function refreshSpeechSnapshot() {
  cachedSpeechSnapshot = buildSpeechBgSnapshot();
  emitSpeechBg();
}

export function getSpeechModelDownloadSnapshot(): SpeechDownloadSnapshot {
  return cachedSpeechSnapshot;
}

export function useSpeechModelDownloadSnapshot(): SpeechDownloadSnapshot {
  const [snap, setSnap] = useState<SpeechDownloadSnapshot>(() => getSpeechModelDownloadSnapshot());
  useEffect(() => {
    setSnap(getSpeechModelDownloadSnapshot());
    const handler = () => setSnap(getSpeechModelDownloadSnapshot());
    speechBgListeners.add(handler);
    return () => {
      speechBgListeners.delete(handler);
    };
  }, []);
  return snap;
}

export function cancelBackgroundSpeechModelDownload(modelKey: WhisperModelKey): void {
  stopBgWatcher(makeDownloadKey("speech", modelKey));
  speechBgControllers.get(modelKey)?.abort();
  void abortBackgroundFetchJob({
    cacheName: TRANSFORMERS_CACHE_NAME,
    kind: "speech",
    id: modelKey,
  });
}

export function clearSpeechModelDownloadError(modelKey: WhisperModelKey): void {
  if (!(modelKey in speechBgErrors)) return;
  delete speechBgErrors[modelKey];
  removeOfflineDownload(makeDownloadKey("speech", modelKey));
  refreshSpeechSnapshot();
}

/** Downloads a Whisper speech model straight to Cache Storage without loading WASM into phone RAM. */
export function startBackgroundSpeechModelDownload(
  modelKey: WhisperModelKey,
  onDone?: () => void
): Promise<void> {
  const existing = speechBgPromises.get(modelKey);
  if (existing) return existing;

  const spec = WHISPER_MODELS[modelKey];
  const key = makeDownloadKey("speech", modelKey);
  const controller = new AbortController();
  speechBgControllers.set(modelKey, controller);
  delete speechBgErrors[modelKey];
  const approxBytes = spec.approxMb * 1024 * 1024;
  speechBgProgress[modelKey] = {
    phase: "listing",
    fileName: "",
    fileIndex: 0,
    fileCount: 0,
    loadedBytes: 0,
    totalBytes: approxBytes,
    percent: 0,
  };

  registerOfflineDownloadControls(key, {
    onCancel: () => cancelBackgroundSpeechModelDownload(modelKey),
  });
  recordCrashTrace({
    feature: "speech",
    model: spec.label,
    step: "downloading",
    percent: 0,
  });
  upsertOfflineDownload({
    id: modelKey,
    kind: "speech",
    label: `Speech · ${spec.label}`,
    status: "downloading",
    transport: isBackgroundFetchSupported() ? "background_fetch" : "streaming",
    percent: 0,
    loadedBytes: 0,
    totalBytes: approxBytes,
    route: "/downloads?tab=models",
    error: null,
  });
  refreshSpeechSnapshot();

  const task = (async () => {
    if (isBackgroundFetchSupported()) {
      try {
        const listed = await listRepoDownloadUrls(spec.repo, selectSpeechRepoFiles);
        const reg = await startBackgroundFetchJob({
          meta: { cacheName: TRANSFORMERS_CACHE_NAME, kind: "speech", id: modelKey },
          title: `Downloading Speech · ${spec.label}`,
          urls: listed.urls,
          downloadTotal: listed.totalBytes > 0 ? listed.totalBytes : approxBytes,
        });
        if (reg) {
          watchBgFetchRegistration(
            "speech",
            modelKey,
            `Speech · ${spec.label}`,
            "/downloads?tab=models",
            reg,
            (p) => {
              speechBgProgress[modelKey] = p;
              refreshSpeechSnapshot();
            }
          );
          return;
        }
      } catch {
        // Fall through cleanly to streaming Cache Storage download below.
      }
    }

    const cache = await openModelCache();
    const writtenUrls: string[] = [];
    let inProgressUrl: string | null = null;
    try {
      const treeRes = await fetch(getTreeApiUrl(spec.repo), { signal: controller.signal });
      if (!treeRes.ok) {
        throw new Error(`Could not read file list for "${spec.repo}".`);
      }
      const treeData = (await treeRes.json()) as unknown;
      if (!Array.isArray(treeData)) {
        throw new Error("Unexpected repository file list from Hugging Face.");
      }
      const files = selectSpeechRepoFiles(treeData as HfTreeEntry[]);
      const knownTotal = files.reduce((sum, f) => sum + f.size, 0);
      const totalBytes = knownTotal > 0 ? knownTotal : approxBytes;
      let loadedBytes = 0;

      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        const url = getResolveUrl(spec.repo, file.path);
        const fileName = file.path.split("/").pop() ?? file.path;

        const existingMatch = await cache.match(url).catch(() => undefined);
        if (existingMatch) {
          const cachedLen = Number(existingMatch.headers.get("content-length") ?? "0");
          loadedBytes += cachedLen > 0 ? cachedLen : file.size;
          continue;
        }

        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
          throw new Error(`Could not download ${fileName}.`);
        }

        inProgressUrl = url;
        await streamFileToCache(
          cache,
          url,
          res,
          file.size,
          (chunkBytes) => {
            loadedBytes += chunkBytes;
            const denom = Math.max(totalBytes, loadedBytes);
            const percent = denom > 0 ? Math.min(99, Math.round((loadedBytes / denom) * 100)) : 0;
            const progress: ModelDownloadProgress = {
              phase: "downloading",
              fileName,
              fileIndex: i + 1,
              fileCount: files.length,
              loadedBytes,
              totalBytes: denom,
              percent,
            };
            speechBgProgress[modelKey] = progress;
            recordCrashTrace({
              feature: "speech",
              model: spec.label,
              step: percent >= 99 ? "saving" : "downloading",
              percent,
            });
            upsertOfflineDownload({
              id: modelKey,
              kind: "speech",
              label: `Speech · ${spec.label}`,
              status: "downloading",
              transport: "streaming",
              percent,
              loadedBytes,
              totalBytes: denom,
              fileName,
              fileIndex: i + 1,
              fileCount: files.length,
              route: "/downloads?tab=models",
              error: null,
            });
            refreshSpeechSnapshot();
          },
          controller.signal
        );
        inProgressUrl = null;
        writtenUrls.push(url);
      }

      markModelReady(modelKey);
      clearCrashTrace();
      delete speechBgProgress[modelKey];
      clearOfflineDownloadControls(key);
      removeOfflineDownload(key);
      speechCompletedVersion += 1;
      onDone?.();
    } catch (err) {
      if (inProgressUrl) {
        await cache.delete(inProgressUrl).catch(() => false);
      }
      if (isAbortError(err)) {
        await Promise.all(writtenUrls.map((u) => cache.delete(u).catch(() => false)));
        unmarkModelReady(modelKey);
      }
      throw err;
    }
  })()
    .catch((err) => {
      clearCrashTrace();
      delete speechBgProgress[modelKey];
      clearOfflineDownloadControls(key);
      const isAbort = isAbortError(err);
      const msg = isAbort
        ? "Download canceled. Partial files were cleared."
        : err instanceof Error && err.message
          ? `${err.message} Completed files were kept so you can retry.`
          : "Could not finish the speech model download.";
      speechBgErrors[modelKey] = msg;
      if (isAbort) {
        removeOfflineDownload(key);
      } else {
        upsertOfflineDownload({
          id: modelKey,
          kind: "speech",
          label: `Speech · ${spec.label}`,
          status: "error",
          transport: "streaming",
          percent: null,
          route: "/downloads?tab=models",
          error: msg,
        });
      }
    })
    .finally(() => {
      speechBgControllers.delete(modelKey);
      speechBgPromises.delete(modelKey);
      refreshSpeechSnapshot();
    });

  speechBgPromises.set(modelKey, task);
  return task;
}

export async function isSpeechModelCached(modelKey: WhisperModelKey): Promise<boolean> {
  if (typeof caches === "undefined" || typeof caches.open !== "function") return false;
  try {
    const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
    const keys = await cache.keys();
    const prefix = repoCachePrefix(WHISPER_MODELS[modelKey].repo).toLowerCase();
    return keys.some((req) => req.url.toLowerCase().startsWith(prefix) && req.url.toLowerCase().includes(".onnx"));
  } catch {
    return false;
  }
}

export async function deleteSpeechModel(modelKey: WhisperModelKey): Promise<number> {
  let deleted = 0;
  const prefix = repoCachePrefix(WHISPER_MODELS[modelKey].repo).toLowerCase();
  if (typeof caches !== "undefined" && typeof caches.open === "function") {
    try {
      const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
      const keys = await cache.keys();
      const targets = keys.filter((req) => req.url.toLowerCase().startsWith(prefix));
      const results = await Promise.all(targets.map((req) => cache.delete(req)));
      deleted = results.filter(Boolean).length;
    } catch {
      // Still clear local ready state.
    }
  }
  unmarkModelReady(modelKey);
  clearSpeechModelDownloadError(modelKey);
  return deleted;
}

let bgEventsInitialized = false;

function handleBgFetchMessage(msg: BgFetchEventMessage): void {
  const key = makeDownloadKey(msg.kind, msg.id);
  stopBgWatcher(key);
  clearCrashTrace();
  if (msg.type === "BG_FETCH_SUCCESS") {
    if (msg.kind === "assistant") {
      const model = loadLocalModelPrefs();
      const matchRepo =
        model.customModels.find((m) => m.id === msg.id)?.repo ??
        msg.urls[0]?.match(/\/([^/]+\/[^/]+)\/resolve\//)?.[1] ??
        "";
      const matchDtype: LocalModelDtype = msg.id.endsWith(":q8")
        ? "q8"
        : msg.id.endsWith(":q4f16")
          ? "q4f16"
          : "q4";
      recordDownloadedModel(msg.id, {
        repo: matchRepo,
        dtype: matchDtype,
        urls: msg.urls,
        bytes: msg.bytes,
        downloadedAt: Date.now(),
      });
      delete bgProgress[msg.id];
      bgCompletedVersion += 1;
      refreshAndEmitBg();
    } else {
      markModelReady(msg.id as WhisperModelKey);
      delete speechBgProgress[msg.id];
      speechCompletedVersion += 1;
      refreshSpeechSnapshot();
    }
    clearOfflineDownloadControls(key);
    removeOfflineDownload(key);
    return;
  }

  if (msg.type === "BG_FETCH_ABORT") {
    clearOfflineDownloadControls(key);
    removeOfflineDownload(key);
    delete bgProgress[msg.id];
    delete speechBgProgress[msg.id];
    refreshAndEmitBg();
    refreshSpeechSnapshot();
    return;
  }

  const errMsg = msg.reason || "Background download failed. Tap Retry to try again.";
  clearOfflineDownloadControls(key);
  if (msg.kind === "assistant") {
    delete bgProgress[msg.id];
    bgErrors[msg.id] = errMsg;
    refreshAndEmitBg();
  } else {
    delete speechBgProgress[msg.id];
    speechBgErrors[msg.id] = errMsg;
    refreshSpeechSnapshot();
  }
  upsertOfflineDownload({
    id: msg.id,
    kind: msg.kind,
    label: msg.kind === "speech" ? `Speech · ${WHISPER_MODELS[msg.id as WhisperModelKey]?.label ?? msg.id}` : msg.id,
    status: "error",
    transport: "background_fetch",
    percent: null,
    route: "/downloads?tab=models",
    error: errMsg,
  });
}

/** Reconciles any OS-managed Background Fetch jobs still active or completed while Panga was closed. */
export async function reconcileBackgroundFetchDownloads(): Promise<void> {
  if (!bgEventsInitialized) {
    bgEventsInitialized = true;
    subscribeBackgroundFetchMessages(handleBgFetchMessage);
  }
  if (!isBackgroundFetchSupported()) {
    for (const entry of getOfflineDownloads()) {
      if (entry.transport !== "background_fetch" || entry.status !== "downloading") continue;
      if (entry.kind === "assistant" && bgPromises.has(entry.id)) continue;
      if (entry.kind === "speech" && speechBgPromises.has(entry.id)) continue;
      stopBgWatcher(entry.key);
      clearOfflineDownloadControls(entry.key);
      upsertOfflineDownload({
        ...entry,
        status: "interrupted",
        error: "Background download ended before finishing. Tap Resume to continue.",
      });
    }
    return;
  }
  const regs = await getActiveBackgroundFetchRegistrations();
  const activeKeys = new Set<string>();
  for (const reg of regs) {
    const meta = parseBgFetchJobId(reg.id);
    if (!meta) continue;
    const key = makeDownloadKey(meta.kind, meta.id);
    const label =
      meta.kind === "speech"
        ? `Speech · ${WHISPER_MODELS[meta.id as WhisperModelKey]?.label ?? meta.id}`
        : meta.id;
    if (reg.result === "") {
      activeKeys.add(key);
      if (!activeBgWatchers.has(key)) {
        watchBgFetchRegistration(
          meta.kind,
          meta.id,
          label,
          "/downloads?tab=models",
          reg
        );
        registerOfflineDownloadControls(key, {
          onCancel: () => {
            stopBgWatcher(key);
            void abortBackgroundFetchJob(meta);
          },
        });
      }
      continue;
    }

    stopBgWatcher(key);
    clearOfflineDownloadControls(key);
    if (reg.result === "failure") {
      const errMsg = reg.failureReason || "Background download failed. Tap Retry to try again.";
      if (meta.kind === "assistant") {
        delete bgProgress[meta.id];
        bgErrors[meta.id] = errMsg;
        refreshAndEmitBg();
      } else {
        delete speechBgProgress[meta.id];
        speechBgErrors[meta.id] = errMsg;
        refreshSpeechSnapshot();
      }
      upsertOfflineDownload({
        id: meta.id,
        kind: meta.kind,
        label,
        status: "error",
        transport: "background_fetch",
        percent: null,
        route: "/downloads?tab=models",
        error: errMsg,
      });
    } else if (reg.result === "success") {
      if (meta.kind === "speech") {
        const cached = await isSpeechModelCached(meta.id as WhisperModelKey);
        if (cached) {
          markModelReady(meta.id as WhisperModelKey);
          delete speechBgProgress[meta.id];
          speechCompletedVersion += 1;
          refreshSpeechSnapshot();
          removeOfflineDownload(key);
          continue;
        }
      }
      const existing = getOfflineDownloads().find((e) => e.key === key);
      if (existing && existing.status === "downloading") {
        upsertOfflineDownload({
          ...existing,
          status: "interrupted",
          error: "Background download ended before finishing. Tap Resume to continue.",
        });
      }
    }
  }

  for (const entry of getOfflineDownloads()) {
    if (entry.transport !== "background_fetch" || entry.status !== "downloading") continue;
    if (activeKeys.has(entry.key)) continue;
    if (entry.kind === "assistant" && bgPromises.has(entry.id)) continue;
    if (entry.kind === "speech" && speechBgPromises.has(entry.id)) continue;
    stopBgWatcher(entry.key);
    clearOfflineDownloadControls(entry.key);
    upsertOfflineDownload({
      ...entry,
      status: "interrupted",
      error: "Background download ended before finishing. Tap Resume to continue.",
    });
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

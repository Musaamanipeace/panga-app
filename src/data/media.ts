// src/data/media.ts
// Lightweight workspace media routes (synced in JSON backups & Google Drive) paired with
// a device-only IndexedDB preview/audio blob cache so recent uploads & views work offline.

import { db, notifyLocalDataMutated, type MediaItem, type MediaKind, type PangaDB } from "./db";
import { newId, now } from "./utils";
import { emitGlobalItemPrompt } from "./workspaceMove";
import { getDriveAccessToken } from "../sync/googleAuth";
import {
  deleteMediaFileFromDrive,
  downloadMediaBlobFromDrive,
  formatWorkspaceMediaRoute,
  uploadMediaFileToDrive,
} from "../sync/googleDriveMedia";
import { getActiveWorkspaceId, getWorkspaceById } from "./workspaceState";
import { registerDeferredDriveDelete, withHistory } from "./historyCore";
import { isMediaDriveOnly } from "../sync/selection";
import { isUserBusy } from "../sync/userIdle";

export class MediaOfflineDriveOnlyError extends Error {
  constructor(
    message = "This file is kept on Google Drive only. Connect to the internet to open it."
  ) {
    super(message);
    this.name = "MediaOfflineDriveOnlyError";
  }
}

export type { MediaItem, MediaKind };

export const MAX_CACHED_MEDIA_BLOBS = 40;
export const MAX_CACHED_MEDIA_BYTES = 50 * 1024 * 1024; // 50 MB on-device cache ceiling

const IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "avif",
  "bmp",
  "ico",
  "heic",
  "heif",
  "heics",
  "avci",
  "dng",
  "tif",
  "tiff",
]);
const AUDIO_EXTS = new Set([
  "mp3",
  "wav",
  "ogg",
  "m4a",
  "aac",
  "flac",
  "webm",
  "opus",
  "weba",
  "3gp",
  "3gpp",
  "amr",
  "caf",
  "aiff",
  "aif",
  "wma",
]);
export const TEXT_EXTS = new Set([
  "txt",
  "md",
  "markdown",
  "sh",
  "bash",
  "zsh",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "yaml",
  "yml",
  "toml",
  "ini",
  "conf",
  "cfg",
  "env",
  "log",
  "sql",
  "xml",
  "html",
  "htm",
  "css",
  "scss",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "c",
  "h",
  "cpp",
  "diff",
  "patch",
]);

export const DOCUMENT_EXTS = new Set(["xlsx", "xls", "ods", "pdf"]);

const DOCUMENT_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.oasis.opendocument.spreadsheet",
]);

const DOCUMENT_MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
};

const TEXT_MIME_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "application/x-sh",
  "application/x-shellscript",
  "application/xml",
  "application/xhtml+xml",
  "application/javascript",
  "application/x-javascript",
  "application/typescript",
  "application/sql",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/csv",
]);

const TEXT_MIME_BY_EXT: Record<string, string> = {
  txt: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  sh: "application/x-sh",
  bash: "application/x-sh",
  zsh: "application/x-sh",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  jsonl: "application/json",
  yaml: "text/yaml",
  yml: "text/yaml",
  toml: "application/toml",
  ini: "text/plain",
  conf: "text/plain",
  cfg: "text/plain",
  env: "text/plain",
  sql: "application/sql",
  xml: "application/xml",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  scss: "text/x-scss",
  js: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  ts: "text/plain",
  tsx: "text/plain",
  jsx: "text/plain",
  py: "text/x-python",
  rb: "text/x-ruby",
  go: "text/plain",
  rs: "text/plain",
  java: "text/plain",
  c: "text/plain",
  h: "text/plain",
  cpp: "text/plain",
  diff: "text/x-diff",
  patch: "text/x-diff",
};

const MEDIA_MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  heic: "image/heic",
  heics: "image/heic",
  heif: "image/heif",
  avci: "image/avci",
  dng: "image/x-adobe-dng",
  tif: "image/tiff",
  tiff: "image/tiff",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  webm: "audio/webm",
  opus: "audio/opus",
  weba: "audio/webm",
  "3gp": "audio/3gpp",
  "3gpp": "audio/3gpp",
  amr: "audio/amr",
  caf: "audio/x-caf",
  aiff: "audio/aiff",
  aif: "audio/aiff",
  wma: "audio/x-ms-wma",
};

export const MEDIA_FILE_ACCEPT = [
  "image/*",
  "audio/*",
  ".heic",
  ".heif",
  ".heics",
  ".avci",
  ".dng",
  ".m4a",
  ".3gp",
  ".3gpp",
  ".amr",
  ".caf",
  ".aiff",
  ".aif",
  "text/*",
  ...Array.from(TEXT_EXTS, (ext) => `.${ext}`),
  ...Array.from(DOCUMENT_MIME_TYPES),
  ...Array.from(DOCUMENT_EXTS, (ext) => `.${ext}`),
].join(",");

export function inferTextMimeType(fileName: string): string {
  const lower = fileName.trim().toLowerCase();
  if (lower === ".env" || lower.startsWith(".env.")) return "text/plain";
  const ext = lower.includes(".") ? lower.split(".").pop() ?? "" : "";
  return TEXT_MIME_BY_EXT[ext] ?? "text/plain";
}

export function inferMediaKind(file: { type?: string | null; name?: string | null }): MediaKind | null {
  const mime = (file.type || "").toLowerCase().split(";")[0].trim();
  const fileName = (file.name || "").trim();
  const ext = fileName.includes(".") ? fileName.split(".").pop()?.toLowerCase() ?? "" : "";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (DOCUMENT_MIME_TYPES.has(mime)) return "document";
  if (mime.startsWith("text/") || TEXT_MIME_TYPES.has(mime)) return "text";
  // Mobile browsers often tag voice memos as video/3gpp or omit MIME completely on Android/iOS pickers.
  if (mime === "video/3gpp" || mime === "video/3gp") {
    if (AUDIO_EXTS.has(ext) || !ext) return "audio";
  }
  if (IMAGE_EXTS.has(ext)) return "image";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (DOCUMENT_EXTS.has(ext)) return "document";
  if (TEXT_EXTS.has(ext)) return "text";
  const baseName = fileName.toLowerCase();
  if (baseName === ".env" || baseName.startsWith(".env.")) return "text";
  return null;
}

export async function readTextBlobPreview(
  blob: Blob,
  maxChars = 60_000
): Promise<{ text: string; truncated: boolean }> {
  // Slice raw bytes generously (UTF-8 max 4 bytes/char) before decoding so large logs stay lightweight on mobile.
  const byteLimit = Math.max(4096, maxChars * 4);
  const rawSize = typeof blob.size === "number" ? blob.size : 0;
  const slicedByBytes = rawSize > byteLimit;
  const slice = slicedByBytes && typeof blob.slice === "function" ? blob.slice(0, byteLimit) : blob;
  let text = "";
  if (typeof slice.text === "function") {
    text = await slice.text();
  } else if (typeof slice.arrayBuffer === "function") {
    const buf = await slice.arrayBuffer();
    text = new TextDecoder("utf-8").decode(buf);
  } else if (typeof FileReader !== "undefined" && typeof Blob !== "undefined" && slice instanceof Blob) {
    text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => reject(reader.error ?? new Error("Could not read text file."));
      reader.readAsText(slice);
    });
  } else if (typeof Response !== "undefined") {
    text = await new Response(slice as unknown as BodyInit).text();
  }
  const truncated = slicedByBytes || text.length > maxChars;
  return {
    text: text.length > maxChars ? text.slice(0, maxChars) : text,
    truncated,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function readAudioDuration(blob: Blob): Promise<number | null> {
  if (typeof window === "undefined" || typeof Audio === "undefined" || typeof URL.createObjectURL !== "function") {
    return null;
  }
  return new Promise((resolve) => {
    let url = "";
    try {
      url = URL.createObjectURL(blob);
      const audio = new Audio();
      const timer = window.setTimeout(() => {
        URL.revokeObjectURL(url);
        resolve(null);
      }, 1500);
      audio.onloadedmetadata = () => {
        window.clearTimeout(timer);
        const dur = Number.isFinite(audio.duration) ? Math.round(audio.duration) : null;
        URL.revokeObjectURL(url);
        resolve(dur);
      };
      audio.onerror = () => {
        window.clearTimeout(timer);
        URL.revokeObjectURL(url);
        resolve(null);
      };
      audio.src = url;
    } catch {
      if (url) URL.revokeObjectURL(url);
      resolve(null);
    }
  });
}

export async function pruneMediaBlobCacheInDb(conn: PangaDB): Promise<void> {
  if (!conn.isOpen()) await conn.open();
  const entries = await conn.mediaBlobs.orderBy("updatedAt").toArray(); // oldest first
  if (entries.length === 0) return;

  const mediaRows = await conn.mediaItems.bulkGet(entries.map((entry) => entry.id));
  const protectedIds = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const item = mediaRows[i];
    if (item && (item.uploadStatus === "pending" || item.uploadStatus === "error")) {
      protectedIds.add(entries[i].id);
    }
  }

  let totalBytes = entries.reduce((sum, e) => sum + (e.size || e.blob?.size || e.bytes?.byteLength || 0), 0);
  let remaining = entries.length;
  const toDelete: string[] = [];

  for (const entry of entries) {
    if (remaining <= MAX_CACHED_MEDIA_BLOBS && totalBytes <= MAX_CACHED_MEDIA_BYTES) break;
    if (protectedIds.has(entry.id)) continue;
    toDelete.push(entry.id);
    remaining -= 1;
    totalBytes -= entry.size || entry.blob?.size || entry.bytes?.byteLength || 0;
  }

  if (toDelete.length > 0) {
    await conn.mediaBlobs.bulkDelete(toDelete);
  }
}

export async function pruneMediaBlobCache(): Promise<void> {
  await pruneMediaBlobCacheInDb(db);
}

let cachedBlobCloneSupport: boolean | null = null;
function supportsBlobStructuredClone(): boolean {
  if (cachedBlobCloneSupport !== null) return cachedBlobCloneSupport;
  try {
    if (typeof structuredClone !== "function" || typeof Blob === "undefined") {
      cachedBlobCloneSupport = false;
    } else {
      const cloned = structuredClone(new Blob(["ok"], { type: "text/plain" }));
      cachedBlobCloneSupport = cloned instanceof Blob && typeof cloned.slice === "function";
    }
  } catch {
    cachedBlobCloneSupport = false;
  }
  return cachedBlobCloneSupport;
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array | undefined> {
  try {
    if (typeof blob.arrayBuffer === "function") {
      return new Uint8Array(await blob.arrayBuffer());
    }
    if (typeof FileReader !== "undefined") {
      const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error ?? new Error("Could not read blob bytes."));
        reader.readAsArrayBuffer(blob);
      });
      return new Uint8Array(buf);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export async function cacheMediaBlob(id: string, blob: Blob, mimeType?: string): Promise<void> {
  if (!db.isOpen()) await db.open();
  const resolvedMime = mimeType || blob.type || "application/octet-stream";
  const initialBytes = supportsBlobStructuredClone() ? undefined : await readBlobBytes(blob);
  const timestamp = now();
  try {
    await db.mediaBlobs.put({
      id,
      mimeType: resolvedMime,
      size: blob.size,
      blob,
      ...(initialBytes ? { bytes: initialBytes } : {}),
      updatedAt: timestamp,
    });
  } catch (err) {
    // WebKit / mobile IDB sometimes rejects cloning a File/Blob (DataCloneError); persist pure Uint8Array bytes.
    const fallbackBytes = initialBytes ?? (await readBlobBytes(blob));
    if (!fallbackBytes) throw err;
    await db.mediaBlobs.put({
      id,
      mimeType: resolvedMime,
      size: fallbackBytes.byteLength || blob.size,
      bytes: fallbackBytes,
      updatedAt: timestamp,
    });
  }
  await pruneMediaBlobCache();
}

export async function getCachedMediaBlob(id: string): Promise<Blob | null> {
  if (!db.isOpen()) await db.open();
  const row = await db.mediaBlobs.get(id);
  if (!row) return null;
  let blob: Blob | null = null;
  if (typeof Blob !== "undefined" && row.blob instanceof Blob) {
    blob = row.blob;
  } else if (row.bytes && typeof Blob !== "undefined") {
    blob = new Blob([new Uint8Array(row.bytes)], { type: row.mimeType || "application/octet-stream" });
  }
  if (!blob) return null;
  // Touch LRU timestamp cleanly in background.
  void db.mediaBlobs.update(id, { updatedAt: now() }).catch(() => {});
  return blob;
}

export async function listMediaItems(): Promise<MediaItem[]> {
  if (!db.isOpen()) await db.open();
  return db.mediaItems.orderBy("createdAt").reverse().toArray();
}

export async function getMediaItem(id: string): Promise<MediaItem | undefined> {
  if (!db.isOpen()) await db.open();
  return db.mediaItems.get(id);
}

export async function uploadMediaItemToDrive(id: string, explicitToken?: string | null): Promise<MediaItem | null> {
  if (!db.isOpen()) await db.open();
  const item = await db.mediaItems.get(id);
  if (!item) return null;
  const cachedBlob = await getCachedMediaBlob(id);
  if (!cachedBlob) {
    await db.mediaItems.update(id, {
      uploadStatus: "error",
      uploadError: "Local file preview expired before uploading to Google Drive.",
      updatedAt: now(),
    });
    return null;
  }
  const token = explicitToken ?? (await getDriveAccessToken());
  if (!token) return item;

  try {
    const workspaceId = getActiveWorkspaceId();
    const workspaceName = getWorkspaceById(workspaceId)?.name ?? "Global";
    const uploaded = await uploadMediaFileToDrive(token, cachedBlob, item.fileName, item.mimeType, {
      resumeKey: item.id,
      workspaceId,
      workspaceName,
    });
    const updatedAt = now();
    await db.mediaItems.update(id, {
      driveFileId: uploaded.driveFileId,
      driveUrl: uploaded.driveUrl,
      driveRoute: uploaded.driveRoute,
      mimeType: uploaded.mimeType,
      size: uploaded.size,
      uploadStatus: "uploaded",
      uploadError: null,
      updatedAt,
      syncStatus: "pending",
    });
    notifyLocalDataMutated();
    if (typeof window !== "undefined") window.dispatchEvent(new Event("panga-data-updated"));
    return (await db.mediaItems.get(id)) ?? null;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Could not upload to Google Drive.";
    await db.mediaItems.update(id, {
      uploadStatus: "error",
      uploadError: msg,
      updatedAt: now(),
    });
    if (typeof window !== "undefined") window.dispatchEvent(new Event("panga-data-updated"));
    throw err;
  }
}

export async function createMediaFromFile(
  file: File | { blob: Blob; name: string; type?: string },
  opts?: { title?: string; notes?: string; tags?: string[]; token?: string | null }
): Promise<MediaItem> {
  const kind = inferMediaKind({ type: file.type, name: file.name });
  if (!kind) {
    throw new Error("Unsupported file type. Select an image, audio, text, or document file.");
  }
  if (!db.isOpen()) await db.open();

  const blob = file instanceof Blob ? file : file.blob;
  const fileName = file.name?.trim() || `${kind}-${Date.now()}`;
  const rawMime = (file.type || blob.type || "").split(";")[0].trim().toLowerCase();
  const ext = fileName.includes(".") ? fileName.split(".").pop()?.toLowerCase() ?? "" : "";
  const mimeType =
    rawMime && rawMime !== "application/octet-stream"
      ? rawMime
      : kind === "image"
        ? MEDIA_MIME_BY_EXT[ext] ?? "image/png"
        : kind === "audio"
          ? MEDIA_MIME_BY_EXT[ext] ?? "audio/mpeg"
          : kind === "document"
            ? DOCUMENT_MIME_BY_EXT[ext] ?? "application/octet-stream"
            : inferTextMimeType(fileName);
  const baseTitle = fileName.replace(/\.[^/.]+$/, "");
  const title = opts?.title?.trim() || baseTitle || fileName;
  const durationSeconds = kind === "audio" ? await readAudioDuration(blob) : null;
  const workspaceId = getActiveWorkspaceId();
  const workspaceName = getWorkspaceById(workspaceId)?.name ?? "Global";
  const t = now();

  const item: MediaItem = {
    id: newId(),
    title,
    fileName,
    mimeType,
    kind,
    size: blob.size,
    durationSeconds,
    driveFileId: null,
    driveUrl: null,
    driveRoute: formatWorkspaceMediaRoute(workspaceName, fileName),
    uploadStatus: "pending",
    uploadError: null,
    tags: opts?.tags ?? [],
    notes: opts?.notes?.trim() || undefined,
    createdAt: t,
    updatedAt: t,
    syncStatus: "pending",
  };

  await db.mediaItems.add(item);
  await cacheMediaBlob(item.id, blob, mimeType);
  notifyLocalDataMutated();
  emitGlobalItemPrompt({ kind: "media", id: item.id, title: item.title });
  if (typeof window !== "undefined") window.dispatchEvent(new Event("panga-data-updated"));

  const canUploadOnline = typeof navigator === "undefined" || navigator.onLine !== false;
  const token = opts?.token ?? (await getDriveAccessToken());
  if (token && canUploadOnline) {
    try {
      const uploaded = await uploadMediaItemToDrive(item.id, token);
      if (uploaded) return uploaded;
    } catch {
      // Metadata & local preview are already safely saved as pending/error for retry.
    }
  }

  return (await db.mediaItems.get(item.id)) ?? item;
}

export async function uploadPendingMediaToDrive(explicitToken?: string | null): Promise<{ uploaded: number; failed: number }> {
  if (!db.isOpen()) await db.open();
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { uploaded: 0, failed: 0 };
  }
  const token = explicitToken ?? (await getDriveAccessToken());
  if (!token) return { uploaded: 0, failed: 0 };

  const pending = await db.mediaItems.filter((m) => m.uploadStatus !== "uploaded").toArray();
  let uploaded = 0;
  let failed = 0;
  for (const item of pending) {
    const cached = await db.mediaBlobs.get(item.id);
    if (!cached?.blob && !cached?.bytes) continue;
    try {
      await uploadMediaItemToDrive(item.id, token);
      uploaded++;
    } catch {
      failed++;
    }
  }
  return { uploaded, failed };
}

export function isSaveDataEnabled(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return Boolean(conn?.saveData);
}

let mediaLaneInFlight: Promise<{ uploaded: number; failed: number; paused: boolean }> | null = null;

/**
 * Background media upload lane (`SYNC.D1–D2`):
 * Runs one item at a time outside the JSON sync lock, starting only when not busy,
 * online, and not under Save-Data (`navigator.connection.saveData`).
 */
export function runBackgroundMediaLane(
  explicitToken?: string | null
): Promise<{ uploaded: number; failed: number; paused: boolean }> {
  if (mediaLaneInFlight) return mediaLaneInFlight;

  mediaLaneInFlight = (async (): Promise<{ uploaded: number; failed: number; paused: boolean }> => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return { uploaded: 0, failed: 0, paused: true };
    }
    if (isSaveDataEnabled() || isUserBusy()) {
      return { uploaded: 0, failed: 0, paused: true };
    }
    const token = explicitToken ?? (await getDriveAccessToken());
    if (!token) {
      return { uploaded: 0, failed: 0, paused: true };
    }
    if (!db.isOpen()) await db.open();
    const pending = await db.mediaItems.filter((m) => m.uploadStatus !== "uploaded").toArray();
    let uploaded = 0;
    let failed = 0;
    let paused = false;

    for (const item of pending) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        paused = true;
        break;
      }
      if (isSaveDataEnabled() || isUserBusy()) {
        paused = true;
        break;
      }
      const cached = await db.mediaBlobs.get(item.id);
      if (!cached?.blob && !cached?.bytes) continue;
      try {
        await uploadMediaItemToDrive(item.id, token);
        uploaded += 1;
      } catch {
        failed += 1;
      }
    }
    return { uploaded, failed, paused };
  })().finally(() => {
    mediaLaneInFlight = null;
  });

  return mediaLaneInFlight;
}

export async function loadMediaPreviewBlob(
  item: MediaItem,
  explicitToken?: string | null
): Promise<{ blob: Blob; source: "cache" | "drive" } | null> {
  const cached = await getCachedMediaBlob(item.id);
  if (cached) return { blob: cached, source: "cache" };

  const driveOnly = isMediaDriveOnly(item.id);
  if (!item.driveFileId) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    if (driveOnly) {
      throw new MediaOfflineDriveOnlyError();
    }
    return null;
  }
  const token = explicitToken ?? (await getDriveAccessToken());
  if (!token) return null;

  const blob = await downloadMediaBlobFromDrive(token, item.driveFileId);
  if (!driveOnly) {
    await cacheMediaBlob(item.id, blob, item.mimeType);
  }
  return { blob, source: "drive" };
}

export async function updateMediaItem(
  id: string,
  changes: Partial<Pick<MediaItem, "title" | "notes" | "tags">>
): Promise<void> {
  if (!db.isOpen()) await db.open();
  await db.mediaItems.update(id, { ...changes, updatedAt: now(), syncStatus: "pending" });
  notifyLocalDataMutated();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("panga-data-updated"));
}

export async function deleteMediaItem(
  id: string,
  opts?: { deleteFromDrive?: boolean; token?: string | null }
): Promise<void> {
  if (!db.isOpen()) await db.open();
  const existing = await db.mediaItems.get(id);
  await withHistory(
    existing?.title ? `delete "${existing.title}"` : "delete media item",
    async () => {
      await db.mediaItems.delete(id);
      await db.mediaBlobs.delete(id);
      if (opts?.deleteFromDrive && existing?.driveFileId) {
        const driveFileId = existing.driveFileId;
        const explicitToken = opts.token ?? null;
        registerDeferredDriveDelete(async () => {
          const token = explicitToken ?? (await getDriveAccessToken());
          if (token) {
            await deleteMediaFileFromDrive(token, driveFileId).catch(() => {});
          }
        });
      }
    }
  );
  notifyLocalDataMutated();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("panga-data-updated"));
}

// src/pwa/offlineDownloads.ts
// Shared, device-local registry for background offline downloads across Panga:
// Assistant (Local AI) models, Speech (Whisper) models, and offline dictionary/file packs.
// Progress survives route switches, tab switches, component unmounts, and page reloads.

import { useEffect, useState } from "react";

export type OfflineDownloadKind = "assistant" | "speech" | "files";
export type OfflineDownloadTransport = "background_fetch" | "streaming" | "chunked_worker";
export type OfflineDownloadStatus =
  | "downloading"
  | "loading"
  | "paused"
  | "interrupted"
  | "error"
  | "done";

export interface OfflineDownloadEntry {
  key: string; // e.g. "assistant:lfm2.5-350m-q4", "speech:tiny.en", "files:dict-core"
  id: string;
  kind: OfflineDownloadKind;
  label: string;
  status: OfflineDownloadStatus;
  transport?: OfflineDownloadTransport;
  percent: number | null; // 0..100 or null if indeterminate
  loadedBytes?: number;
  totalBytes?: number;
  fileName?: string;
  fileIndex?: number;
  fileCount?: number;
  route: string;
  error?: string | null;
  updatedAt: number;
}

export const OFFLINE_DOWNLOADS_STORAGE_KEY = "panga-offline-downloads-v1";

type Listener = () => void;
const listeners = new Set<Listener>();
const cancelHandlers = new Map<string, () => void>();
const pauseHandlers = new Map<string, () => void>();
const lastPersistedPercent = new Map<string, number | null>();
const lastPersistedStatus = new Map<string, OfflineDownloadStatus>();

let entries: Record<string, OfflineDownloadEntry> = loadInitialEntries();
let cachedSnapshot: OfflineDownloadEntry[] = sortEntries(entries);

function sortEntries(map: Record<string, OfflineDownloadEntry>): OfflineDownloadEntry[] {
  const rank: Record<OfflineDownloadStatus, number> = {
    downloading: 0,
    loading: 0,
    paused: 1,
    interrupted: 2,
    error: 3,
    done: 4,
  };
  return Object.values(map).sort((a, b) => {
    const r = rank[a.status] - rank[b.status];
    if (r !== 0) return r;
    return b.updatedAt - a.updatedAt;
  });
}

function loadInitialEntries(): Record<string, OfflineDownloadEntry> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(OFFLINE_DOWNLOADS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return {};
    const out: Record<string, OfflineDownloadEntry> = {};
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Partial<OfflineDownloadEntry>;
      if (
        typeof obj.key !== "string" ||
        typeof obj.id !== "string" ||
        (obj.kind !== "assistant" && obj.kind !== "speech" && obj.kind !== "files") ||
        typeof obj.label !== "string" ||
        typeof obj.status !== "string" ||
        typeof obj.route !== "string"
      ) {
        continue;
      }
      // On a fresh page load, in-memory "loading" tasks are simply cleared, and any
      // active Background Fetch continues via Service Worker reconciliation. Non-BF
      // "downloading" tasks are marked "interrupted" with their last real progress.
      if (obj.status === "loading" || obj.status === "done") continue;
      const isBgFetch = obj.transport === "background_fetch";
      const status: OfflineDownloadStatus =
        obj.status === "downloading"
          ? isBgFetch
            ? "downloading"
            : "interrupted"
          : obj.status === "paused" ||
              obj.status === "interrupted" ||
              obj.status === "error"
            ? obj.status
            : "interrupted";
      const entry: OfflineDownloadEntry = {
        key: obj.key,
        id: obj.id,
        kind: obj.kind,
        label: obj.label,
        status,
        transport:
          obj.transport === "background_fetch" ||
          obj.transport === "streaming" ||
          obj.transport === "chunked_worker"
            ? obj.transport
            : undefined,
        percent: typeof obj.percent === "number" ? obj.percent : null,
        loadedBytes: typeof obj.loadedBytes === "number" ? obj.loadedBytes : undefined,
        totalBytes: typeof obj.totalBytes === "number" ? obj.totalBytes : undefined,
        fileName: typeof obj.fileName === "string" ? obj.fileName : undefined,
        fileIndex: typeof obj.fileIndex === "number" ? obj.fileIndex : undefined,
        fileCount: typeof obj.fileCount === "number" ? obj.fileCount : undefined,
        route: obj.route,
        error:
          status === "interrupted"
            ? obj.error || "Download stopped before finishing. Tap Resume to continue."
            : typeof obj.error === "string"
              ? obj.error
              : null,
        updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
      };
      out[entry.key] = entry;
      lastPersistedPercent.set(entry.key, entry.percent);
      lastPersistedStatus.set(entry.key, entry.status);
    }
    return out;
  } catch {
    return {};
  }
}

function persistEntries(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const toStore = Object.values(entries).filter((e) => e.status !== "done" && e.status !== "loading");
    if (toStore.length === 0) {
      localStorage.removeItem(OFFLINE_DOWNLOADS_STORAGE_KEY);
    } else {
      localStorage.setItem(OFFLINE_DOWNLOADS_STORAGE_KEY, JSON.stringify(toStore));
    }
  } catch {
    // Ignore tiny storage quota errors.
  }
}

function emit(): void {
  cachedSnapshot = sortEntries(entries);
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

export function reloadOfflineDownloadsFromStorage(): void {
  entries = loadInitialEntries();
  emit();
}

export function makeDownloadKey(kind: OfflineDownloadKind, id: string): string {
  return `${kind}:${id}`;
}

export function upsertOfflineDownload(
  input: Omit<OfflineDownloadEntry, "key" | "updatedAt"> & { updatedAt?: number }
): OfflineDownloadEntry {
  const key = makeDownloadKey(input.kind, input.id);
  const prevStatus = lastPersistedStatus.get(key);
  const prevPercent = lastPersistedPercent.get(key);
  const next: OfflineDownloadEntry = {
    ...input,
    key,
    updatedAt: input.updatedAt ?? Date.now(),
  };

  entries = { ...entries, [key]: next };

  const shouldPersist =
    prevStatus !== next.status ||
    prevPercent === undefined ||
    (next.percent !== null && (prevPercent === null || Math.abs(next.percent - prevPercent) >= 1)) ||
    (next.percent === null && prevPercent !== null) ||
    next.status !== "downloading";

  if (shouldPersist) {
    lastPersistedStatus.set(key, next.status);
    lastPersistedPercent.set(key, next.percent);
    persistEntries();
  }

  emit();
  return next;
}

export function removeOfflineDownload(key: string): void {
  if (!(key in entries)) return;
  const next = { ...entries };
  delete next[key];
  entries = next;
  lastPersistedPercent.delete(key);
  lastPersistedStatus.delete(key);
  cancelHandlers.delete(key);
  pauseHandlers.delete(key);
  persistEntries();
  emit();
}

export function getOfflineDownloadByKey(key: string): OfflineDownloadEntry | undefined {
  return entries[key];
}

export function getOfflineDownloads(): OfflineDownloadEntry[] {
  return cachedSnapshot;
}

export function registerOfflineDownloadControls(
  key: string,
  controls: { onCancel?: () => void; onPause?: () => void }
): void {
  if (controls.onCancel) cancelHandlers.set(key, controls.onCancel);
  if (controls.onPause) pauseHandlers.set(key, controls.onPause);
}

export function clearOfflineDownloadControls(key: string): void {
  cancelHandlers.delete(key);
  pauseHandlers.delete(key);
}

export function canCancelOfflineDownload(key: string): boolean {
  return cancelHandlers.has(key);
}

export function canPauseOfflineDownload(key: string): boolean {
  return pauseHandlers.has(key);
}

export function cancelOfflineDownload(key: string): void {
  const fn = cancelHandlers.get(key);
  if (fn) {
    fn();
  } else {
    removeOfflineDownload(key);
  }
}

export function pauseOfflineDownload(key: string): void {
  const fn = pauseHandlers.get(key);
  if (fn) fn();
}

export function subscribeOfflineDownloads(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOfflineDownloads(): OfflineDownloadEntry[] {
  const [snapshot, setSnapshot] = useState<OfflineDownloadEntry[]>(() => getOfflineDownloads());
  useEffect(() => {
    setSnapshot(getOfflineDownloads());
    return subscribeOfflineDownloads(() => {
      setSnapshot(getOfflineDownloads());
    });
  }, []);
  return snapshot;
}

// src/offline/strings.ts
// Single source of truth for all user-facing download states, names, status lines,
// button labels, and network/offline classification helpers (PLAN_DOWNLOADS_FOLLOWUP F1–F3).

export type UnifiedDownloadState =
  | "not_downloaded"
  | "queued"
  | "downloading"
  | "saving"
  | "paused_user"
  | "offline"
  | "mobile_data"
  | "failed"
  | "no_space"
  | "ready";

export type DownloadAction = "download" | "pause" | "resume" | "cancel" | "retry" | "delete";

export const DOWNLOAD_LABELS = {
  tabFiles: "Files",
  tabBackups: "Backups",
  sectionDownloading: "Downloading",
  sectionDownloaded: "Downloaded",
  sectionAvailable: "Available",
  groupAssistant: "Assistant",
  groupVoice: "Voice typing",
  groupReadAloud: "Read aloud",
  groupDictionaries: "Dictionaries",
  moreChoices: "More choices",
  readAloudEnglish: "Read aloud · English",
  waiting: "Waiting",
  finishing: "Finishing",
  mobileData: "Paused to save mobile data",
  failed: "Download failed",
  btnDownload: "Download",
  btnPause: "Pause",
  btnResume: "Resume",
  btnCancel: "Cancel",
  btnRetry: "Try again",
  btnDelete: "Delete",
} as const;

export function formatDownloadSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 10) return `${Math.round(mb)} MB`;
  if (mb >= 0.1) return `${mb.toFixed(1)} MB`;
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

export function formatDoneOfTotal(bytesDone: number, bytesTotal: number): string {
  const safeTotal = Math.max(0, Number.isFinite(bytesTotal) ? bytesTotal : 0);
  const safeDone = Math.max(0, Math.min(safeTotal, Number.isFinite(bytesDone) ? bytesDone : 0));
  const totalMb = safeTotal / (1024 * 1024);
  if (totalMb >= 10) {
    return `${Math.round(safeDone / (1024 * 1024))} of ${Math.round(totalMb)} MB`;
  }
  if (totalMb >= 0.1) {
    return `${(safeDone / (1024 * 1024)).toFixed(1)} of ${totalMb.toFixed(1)} MB`;
  }
  const doneKb = Math.round(safeDone / 1024);
  const totalKb = Math.max(1, Math.round(safeTotal / 1024));
  return `${doneKb} of ${totalKb} KB`;
}

export interface DownloadStatusInput {
  state: UnifiedDownloadState;
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  requiredFreeBytes?: number | null;
}

export function formatDownloadStatusLine(input: DownloadStatusInput): string {
  const pct = Math.max(0, Math.min(100, Math.round(input.percent || 0)));
  switch (input.state) {
    case "not_downloaded":
      return formatDownloadSize(input.bytesTotal);
    case "queued":
      return DOWNLOAD_LABELS.waiting;
    case "downloading":
      return `${pct}% · ${formatDoneOfTotal(input.bytesDone, input.bytesTotal)}`;
    case "saving":
      return DOWNLOAD_LABELS.finishing;
    case "paused_user":
      return `Paused · ${pct}%`;
    case "offline":
      return `Waiting for internet · ${pct}%`;
    case "mobile_data":
      return DOWNLOAD_LABELS.mobileData;
    case "failed":
      return DOWNLOAD_LABELS.failed;
    case "no_space": {
      const needed = input.requiredFreeBytes && input.requiredFreeBytes > 0
        ? input.requiredFreeBytes
        : Math.max(0, input.bytesTotal * 2);
      return `Needs ${formatDownloadSize(needed)} free`;
    }
    case "ready":
      return formatDownloadSize(input.bytesTotal);
  }
}

export function getDownloadButtonLabel(action: DownloadAction): string {
  switch (action) {
    case "download":
      return DOWNLOAD_LABELS.btnDownload;
    case "pause":
      return DOWNLOAD_LABELS.btnPause;
    case "resume":
      return DOWNLOAD_LABELS.btnResume;
    case "cancel":
      return DOWNLOAD_LABELS.btnCancel;
    case "retry":
      return DOWNLOAD_LABELS.btnRetry;
    case "delete":
      return DOWNLOAD_LABELS.btnDelete;
  }
}

export function getDownloadActions(state: UnifiedDownloadState): ReadonlyArray<DownloadAction> {
  switch (state) {
    case "not_downloaded":
      return ["download"];
    case "queued":
      return ["cancel"];
    case "downloading":
      return ["pause", "cancel"];
    case "saving":
      return [];
    case "paused_user":
      return ["resume", "cancel"];
    case "offline":
      return ["cancel"];
    case "mobile_data":
      return ["resume", "cancel"];
    case "failed":
      return ["retry", "cancel"];
    case "no_space":
      return ["retry", "cancel"];
    case "ready":
      return ["delete"];
  }
}

export function isDownloadInDownloadingSection(state: UnifiedDownloadState): boolean {
  return (
    state === "queued" ||
    state === "downloading" ||
    state === "saving" ||
    state === "paused_user" ||
    state === "offline" ||
    state === "mobile_data" ||
    state === "failed" ||
    state === "no_space"
  );
}

export function isDownloadActivelyRunning(state: UnifiedDownloadState): boolean {
  return state === "queued" || state === "downloading" || state === "saving";
}

/**
 * Plain display name for manifest packs (PLAN_DOWNLOADS_FOLLOWUP F3).
 * Where two items share a base name, adds "small", "medium", or "large".
 */
export function getPackDisplayName(
  pack: { id: string; capability: string },
  options?: { assistantChoiceCount?: number },
): string {
  if (pack.capability === "assistant") {
    const count = options?.assistantChoiceCount ?? 2;
    if (count <= 1) return "Assistant";
    if (pack.id === "assistant-lfm") return "Assistant · small";
    if (pack.id === "assistant-smollm") return "Assistant · medium";
    if (pack.id === "assistant-qwen") return "Assistant · large";
    return "Assistant";
  }
  if (pack.id === "voice-en") return "Voice typing · English";
  if (pack.id === "voice-en-sw") return "Voice typing · English and Kiswahili · small";
  if (pack.id === "voice-en-sw-large") return "Voice typing · English and Kiswahili · large";
  return "Voice typing";
}

export function getDictDisplayName(title: string): string {
  return title.trim() || "Dictionary";
}

export function isBrowserOnline(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") {
    return true;
  }
  return navigator.onLine;
}

export function isOnMobileDataOrSaveData(): boolean {
  if (typeof navigator === "undefined") return false;
  try {
    const conn = (navigator as Navigator & {
      connection?: { type?: string; saveData?: boolean };
    }).connection;
    if (!conn) return false;
    return conn.type === "cellular" || Boolean(conn.saveData);
  } catch {
    return false;
  }
}

export function isNetworkError(err: unknown): boolean {
  if (!isBrowserOnline()) return true;
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes("failed to fetch") ||
      msg.includes("networkerror") ||
      msg.includes("network error") ||
      msg.includes("load failed") ||
      msg.includes("offline")
    );
  }
  return false;
}

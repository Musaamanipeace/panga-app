// src/components/OfflineDownloadsBar.tsx
// Compact app-wide indicator for background offline downloads (Assistant models,
// Speech models, and offline dictionary/file packs). Renders nothing when idle.

import { useNavigate } from "react-router-dom";
import {
  canCancelOfflineDownload,
  canPauseOfflineDownload,
  cancelOfflineDownload,
  pauseOfflineDownload,
  removeOfflineDownload,
  useOfflineDownloads,
  type OfflineDownloadEntry,
  type OfflineDownloadKind,
} from "../pwa/offlineDownloads";

const KIND_LABELS: Record<OfflineDownloadKind, string> = {
  assistant: "Assistant",
  speech: "Speech",
  files: "Offline file",
};

function formatStatusText(entry: OfflineDownloadEntry): string {
  const pct = entry.percent === null ? "" : ` ${entry.percent}%`;
  if (entry.status === "downloading") {
    if (entry.fileName && entry.fileIndex && entry.fileCount) {
      return `Downloading ${entry.fileName} (${entry.fileIndex}/${entry.fileCount})${pct}`;
    }
    return `Downloading…${pct}`;
  }
  if (entry.status === "paused") {
    return `Paused${pct}`;
  }
  if (entry.status === "interrupted") {
    return `Interrupted${pct ? ` at${pct}` : ""} — open to resume`;
  }
  if (entry.status === "error") {
    return entry.error || "Download failed";
  }
  return "Done";
}

export default function OfflineDownloadsBar() {
  const navigate = useNavigate();
  const downloads = useOfflineDownloads().filter((d) => d.status !== "done");

  if (downloads.length === 0) return null;

  return (
    <aside
      className="offline-downloads-bar"
      aria-label="Offline downloads"
      data-testid="offline-downloads-bar"
      role="status"
      aria-live="polite"
    >
      {downloads.map((entry) => {
        const showCancel = entry.status === "downloading" && canCancelOfflineDownload(entry.key);
        const showPause = entry.status === "downloading" && canPauseOfflineDownload(entry.key);
        const pct = entry.percent === null ? 0 : Math.max(0, Math.min(100, entry.percent));
        const isIssue = entry.status === "error" || entry.status === "interrupted";

        return (
          <div
            key={entry.key}
            className={`offline-dl-item${isIssue ? " is-issue" : ""}`}
            data-testid={`offline-dl-item-${entry.kind}-${entry.id}`}
          >
            <div className="offline-dl-head">
              <div className="offline-dl-title-row">
                <span className="offline-dl-kind">{KIND_LABELS[entry.kind]}</span>
                <strong>{entry.label}</strong>
              </div>
              {entry.percent !== null ? (
                <span className="offline-dl-pct">{entry.percent}%</span>
              ) : null}
            </div>

            {entry.status === "downloading" || entry.status === "paused" || entry.status === "interrupted" ? (
              <div
                className="local-ai-meter"
                role="progressbar"
                aria-label={`${entry.label} progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
              >
                <div className="local-ai-meter-fill" style={{ width: `${pct}%` }} />
              </div>
            ) : null}

            <p className="offline-dl-status">{formatStatusText(entry)}</p>

            <div className="offline-dl-actions">
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => navigate(entry.route)}
              >
                Open
              </button>
              {showPause ? (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => pauseOfflineDownload(entry.key)}
                >
                  Pause
                </button>
              ) : null}
              {showCancel ? (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => cancelOfflineDownload(entry.key)}
                >
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => removeOfflineDownload(entry.key)}
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        );
      })}
    </aside>
  );
}

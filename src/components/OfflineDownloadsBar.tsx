// src/components/OfflineDownloadsBar.tsx
// Slim single-row non-blocking indicator for active or failed offline downloads.
// Hidden on /downloads and when nothing requires attention.

import { useLocation, useNavigate } from "react-router-dom";
import {
  removeOfflineDownload,
  useOfflineDownloads,
  type OfflineDownloadEntry,
} from "../pwa/offlineDownloads";

function formatCompactLabel(entry: OfflineDownloadEntry, extraCount: number): string {
  const more = extraCount > 0 ? ` (+${extraCount})` : "";
  if (entry.status === "error") {
    return `${entry.label} failed${more}`;
  }
  if (entry.status === "interrupted") {
    return `${entry.label} paused${more}`;
  }
  if (entry.status === "paused") {
    return `${entry.label} paused${more}`;
  }
  if (entry.status === "loading") {
    return `Loading ${entry.label}${more}`;
  }
  const pct = entry.percent !== null ? ` · ${entry.percent}%` : "";
  return `Downloading ${entry.label}${pct}${more}`;
}

export default function OfflineDownloadsBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const downloads = useOfflineDownloads().filter((d) => d.status !== "done");

  if (location.pathname === "/downloads" || downloads.length === 0) return null;

  // Prefer actively running items over paused/error items for the single slim row.
  const ordered = [...downloads].sort((a, b) => {
    const rank = (s: OfflineDownloadEntry["status"]) =>
      s === "downloading" ? 0 : s === "loading" ? 1 : s === "error" ? 2 : s === "interrupted" ? 3 : 4;
    return rank(a.status) - rank(b.status);
  });

  const primary = ordered[0];
  const extraCount = ordered.length - 1;
  const pct = primary.percent === null ? null : Math.max(0, Math.min(100, primary.percent));
  const isIssue = primary.status === "error" || primary.status === "interrupted";
  const canDismiss =
    primary.status === "error" || primary.status === "interrupted" || primary.status === "paused";

  return (
    <aside
      className={`offline-downloads-bar is-slim${isIssue ? " is-issue" : ""}`}
      aria-label="Offline downloads"
      data-testid="offline-downloads-bar"
      role="status"
      aria-live="polite"
    >
      <div className="offline-dl-slim-row" data-testid={`offline-dl-item-${primary.kind}-${primary.id}`}>
        <span className="offline-dl-slim-text">{formatCompactLabel(primary, extraCount)}</span>
        <div className="offline-dl-slim-actions">
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => navigate("/downloads")}
          >
            Downloads
          </button>
          {canDismiss ? (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              aria-label={`Dismiss ${primary.label}`}
              onClick={() => removeOfflineDownload(primary.key)}
            >
              Dismiss
            </button>
          ) : null}
        </div>
      </div>
      {primary.status === "downloading" && pct !== null ? (
        <div className="offline-dl-slim-track" aria-hidden="true">
          <div className="offline-dl-slim-fill" style={{ width: `${pct}%` }} />
        </div>
      ) : null}
    </aside>
  );
}

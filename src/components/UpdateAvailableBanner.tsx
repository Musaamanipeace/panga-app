// src/components/UpdateAvailableBanner.tsx
// Non-blocking prompt shown when a new app version is ready.
// Never auto-reloads when hopping back from another app.

import { applyPwaUpdate, dismissPwaUpdate, usePwaUpdateState } from "../pwa/autoReload";
import { useOfflineDownloads } from "../pwa/offlineDownloads";
import { confirmAction } from "./ui";

export default function UpdateAvailableBanner() {
  const update = usePwaUpdateState();
  const downloads = useOfflineDownloads();
  const activeStreaming = downloads.filter(
    (d) => d.status === "downloading" && d.transport !== "background_fetch"
  );

  if (!update.updateAvailable || update.dismissed) return null;

  const handleApply = async () => {
    if (activeStreaming.length > 0) {
      const ok = await confirmAction({
        title: "Reload during download?",
        message:
          activeStreaming.length === 1
            ? `${activeStreaming[0].label} is still downloading in this tab. Reloading now will pause it until you resume.`
            : `${activeStreaming.length} downloads are still running in this tab. Reloading now will pause them until you resume.`,
        confirmLabel: "Reload and update",
        cancelLabel: "Keep downloading",
      });
      if (!ok) return;
    }
    await applyPwaUpdate();
  };

  return (
    <aside
      className="pwa-update-banner"
      role="status"
      aria-live="polite"
      data-testid="pwa-update-banner"
    >
      <span className="pwa-update-text">
        {update.preloadFailed
          ? "A screen needs a refresh to load the latest version."
          : "A newer version of Panga is ready."}
      </span>
      <div className="pwa-update-actions">
        <button
          type="button"
          className="btn-primary btn-small clickable"
          disabled={update.applying}
          onClick={() => void handleApply()}
        >
          {update.applying ? "Updating…" : "Update now"}
        </button>
        <button
          type="button"
          className="btn-secondary btn-small clickable"
          disabled={update.applying}
          onClick={() => dismissPwaUpdate()}
        >
          Later
        </button>
      </div>
    </aside>
  );
}

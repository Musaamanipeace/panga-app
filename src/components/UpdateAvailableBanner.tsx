// src/components/UpdateAvailableBanner.tsx
// Non-blocking prompt shown when a new app version is ready.
// Never auto-reloads when hopping back from another app, and asks for
// confirmation before reloading during an active pack or dictionary download.

import { dismissPwaUpdate, usePwaUpdateState } from "../pwa/autoReload";
import { applyPwaUpdateWithConfirm } from "./AppUpdateButton";

export default function UpdateAvailableBanner() {
  const update = usePwaUpdateState();

  if (!update.updateAvailable || update.dismissed) return null;

  const handleApply = async () => {
    await applyPwaUpdateWithConfirm();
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

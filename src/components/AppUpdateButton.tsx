// src/components/AppUpdateButton.tsx
// Shared manual update control used in the header menu and Settings.
// Checks the real service worker registration for updates and confirms before
// reloading while offline pack or dictionary downloads are active.

import { useState } from "react";
import {
  applyPwaUpdate,
  checkForPwaUpdate,
  usePwaUpdateState,
  type ManualUpdateCheckResult,
} from "../pwa/autoReload";
import { getOfflineDownloads } from "../pwa/offlineDownloads";
import { hasActivePackDownload } from "../offline/download";
import { hasActiveDictDownload } from "../dict/packs";
import { confirmAction, showToast } from "./ui";

export async function applyPwaUpdateWithConfirm(): Promise<void> {
  const activeStreaming = getOfflineDownloads().filter(
    (d) => d.status === "downloading" && d.transport !== "background_fetch",
  );
  const hasActive =
    activeStreaming.length > 0 || hasActivePackDownload() || hasActiveDictDownload();
  if (hasActive) {
    const ok = await confirmAction({
      title: "Reload during download?",
      message:
        activeStreaming.length === 1
          ? `${activeStreaming[0].label} is still downloading. Reloading now will interrupt it and it will resume after reload.`
          : "A download is still running. Reloading now will interrupt it and it will resume after reload.",
      confirmLabel: "Reload and update",
      cancelLabel: "Keep downloading",
    });
    if (!ok) return;
  }
  await applyPwaUpdate();
}

function messageForResult(result: ManualUpdateCheckResult): { text: string; tone: "info" | "success" | "error" } | null {
  switch (result.status) {
    case "update-available":
      return { text: "A newer version of Panga is ready.", tone: "success" };
    case "up-to-date":
      return { text: "Panga is up to date.", tone: "success" };
    case "offline":
      return { text: "You're offline — connect to check for updates.", tone: "info" };
    case "unsupported":
      return { text: "Manual updates aren't available in this browser.", tone: "info" };
    case "error":
      return { text: "Couldn't check for updates right now.", tone: "error" };
    case "busy":
      return null;
  }
}

export default function AppUpdateButton({
  variant = "button",
  onAfterClick,
}: {
  variant?: "menu" | "button";
  onAfterClick?: () => void;
}) {
  const update = usePwaUpdateState();
  const [statusText, setStatusText] = useState<string>("");

  const busy = update.checking || update.applying;
  const label = update.applying
    ? "Updating…"
    : update.checking
      ? "Checking…"
      : update.updateAvailable
        ? "Update now"
        : "Check for updates";

  async function onClick() {
    if (busy) return;
    if (update.updateAvailable) {
      onAfterClick?.();
      await applyPwaUpdateWithConfirm();
      return;
    }

    onAfterClick?.();
    const res = await checkForPwaUpdate();
    const msg = messageForResult(res);
    if (msg) {
      setStatusText(msg.text);
      showToast(msg.text, msg.tone);
    }
  }

  if (variant === "menu") {
    return (
      <button
        type="button"
        className="header-menu-item clickable"
        role="menuitem"
        disabled={busy}
        onClick={() => void onClick()}
        title="Check for a newer version of Panga"
      >
        <span className="header-menu-icon" aria-hidden="true">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
            <path d="M16 16h5v5" />
          </svg>
        </span>
        <span className="header-menu-label">{label}</span>
        {update.updateAvailable && !busy && (
          <span className="header-menu-value header-menu-value-accent">Ready</span>
        )}
      </button>
    );
  }

  const displayStatus = update.updateAvailable
    ? "A newer version of Panga is ready."
    : statusText;

  return (
    <div className="app-update-control">
      <button
        type="button"
        className={`${update.updateAvailable ? "btn-primary" : "btn-secondary"} btn-small clickable`}
        disabled={busy}
        onClick={() => void onClick()}
        data-testid="settings-update-btn"
      >
        {label}
      </button>
      {displayStatus && (
        <span className="app-update-status" role="status" aria-live="polite">
          {displayStatus}
        </span>
      )}
    </div>
  );
}

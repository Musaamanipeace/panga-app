// src/cloud/CloudFirstSignInModal.tsx
// Mandatory 3-way choice dialog on first Supabase sign-in on a device.
// Never overwrites local or cloud data silently.

import { useEffect } from "react";
import { isOrbUiTarget } from "../components/orb/orbUi";
import type { CloudFirstSignInPrompt, FirstSignInChoice } from "./syncTypes";

interface CloudFirstSignInModalProps {
  open: boolean;
  prompt: CloudFirstSignInPrompt | null;
  accountEmail?: string | null;
  busy: boolean;
  error?: string | null;
  onChoose: (choice: FirstSignInChoice) => void;
  onClose?: () => void;
}

export default function CloudFirstSignInModal({
  open,
  prompt,
  accountEmail,
  busy,
  error,
  onChoose,
  onClose,
}: CloudFirstSignInModalProps) {
  useEffect(() => {
    if (!open || busy || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open || !prompt) return null;

  return (
    <div
      className="confirm-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (isOrbUiTarget(e.target)) return;
        if (e.target === e.currentTarget && !busy && onClose) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose how to start cloud sync"
        className="confirm-dialog drive-review-dialog"
      >
        <div className="panel-head-row" style={{ marginBottom: 6 }}>
          <h3 style={{ margin: 0, fontSize: 17 }}>Start cloud sync</h3>
          {onClose && (
            <button
              type="button"
              className="modal-close-x clickable"
              aria-label="Decide later"
              disabled={busy}
              onClick={onClose}
            >
              ×
            </button>
          )}
        </div>
        {accountEmail && (
          <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--color-text-muted)" }}>
            Signed in as <strong>{accountEmail}</strong>
          </p>
        )}
        <p style={{ margin: "0 0 14px", fontSize: 13, lineHeight: 1.5, color: "var(--color-text-muted)" }}>
          Choose what to do with your data on this first sign-in. Nothing is overwritten automatically.
          AI provider keys always stay on this device.
        </p>

        <div className="drive-compare-grid" style={{ marginBottom: 14 }}>
          <div className="drive-compare-card">
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>This device</div>
            <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
              {prompt.hasLocal
                ? `${prompt.localCount} synced item${prompt.localCount === 1 ? "" : "s"} found locally`
                : "No local items yet"}
            </div>
          </div>
          <div className="drive-compare-card">
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>Cloud copy</div>
            <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
              {prompt.hasRemote
                ? `${prompt.remoteCount} synced item${prompt.remoteCount === 1 ? "" : "s"} stored in cloud`
                : "No cloud items yet"}
            </div>
          </div>
        </div>

        {error && (
          <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--color-accent-issue)" }} role="alert">
            {error}
          </p>
        )}

        <div className="confirm-dialog-actions">
          <button
            type="button"
            className="btn-primary btn-small clickable"
            disabled={busy}
            onClick={() => onChoose("merge")}
          >
            {busy ? "Syncing…" : "Merge both"}
          </button>
          {prompt.hasLocal && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={busy}
              onClick={() => onChoose("upload")}
            >
              Upload this device&apos;s data
            </button>
          )}
          {prompt.hasRemote && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={busy}
              onClick={() => onChoose("download")}
            >
              Download cloud copy
            </button>
          )}
          {onClose && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={busy}
              onClick={onClose}
            >
              Later
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

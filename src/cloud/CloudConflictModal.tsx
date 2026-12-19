// src/cloud/CloudConflictModal.tsx
// Shows both local and cloud text for dual-edited records so the user never loses work.

import { useEffect } from "react";
import { isOrbUiTarget } from "../components/orb/orbUi";
import type { CloudSyncConflict, ConflictResolutionChoice } from "./syncTypes";

interface CloudConflictModalProps {
  open: boolean;
  conflicts: CloudSyncConflict[];
  busy: boolean;
  onResolve: (conflictId: string, choice: ConflictResolutionChoice) => void;
  onClose: () => void;
}

function previewText(data: Record<string, unknown> | null, deleted: boolean): string {
  if (deleted) return "(Deleted on this side)";
  if (!data) return "(Empty)";
  const fields = ["title", "name", "message", "text", "body", "notes", "url", "meaning", "whatHappened"];
  const parts: string[] = [];
  for (const field of fields) {
    const val = data[field];
    if (typeof val === "string" && val.trim()) {
      parts.push(val.trim().slice(0, 220));
    }
  }
  if (parts.length > 0) return parts.join("\n");
  try {
    return JSON.stringify(data, null, 2).slice(0, 260);
  } catch {
    return "(Unreadable data)";
  }
}

export default function CloudConflictModal({
  open,
  conflicts,
  busy,
  onResolve,
  onClose,
}: CloudConflictModalProps) {
  useEffect(() => {
    if (!open || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open || conflicts.length === 0) return null;

  return (
    <div
      className="confirm-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (isOrbUiTarget(e.target)) return;
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Resolve cloud sync conflicts"
        className="confirm-dialog drive-review-dialog"
      >
        <div className="panel-head-row" style={{ marginBottom: 6 }}>
          <h3 style={{ margin: 0, fontSize: 17 }}>
            Sync conflicts ({conflicts.length})
          </h3>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Close conflicts dialog"
            disabled={busy}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--color-text-muted)" }}>
          Both this device and another device edited the items below. Both versions are kept until you choose.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 12, maxHeight: "55vh", overflowY: "auto" }}>
          {conflicts.map((conflict) => (
            <div
              key={conflict.id}
              style={{
                border: "1px solid var(--color-border)",
                borderRadius: 10,
                padding: 12,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <strong style={{ fontSize: 13 }}>{conflict.label}</strong>
              <div className="drive-compare-grid">
                <div className="drive-compare-card">
                  <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 4 }}>This device</div>
                  <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginBottom: 4 }}>
                    {new Date(conflict.localUpdatedAt).toLocaleString()}
                  </div>
                  <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "inherit" }}>
                    {previewText(conflict.localData, conflict.localDeleted)}
                  </pre>
                </div>
                <div className="drive-compare-card">
                  <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 4 }}>Cloud copy</div>
                  <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginBottom: 4 }}>
                    {new Date(conflict.remoteUpdatedAt).toLocaleString()}
                  </div>
                  <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "inherit" }}>
                    {previewText(conflict.remoteData, conflict.remoteDeleted)}
                  </pre>
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  disabled={busy}
                  onClick={() => onResolve(conflict.id, "local")}
                >
                  Keep mine
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={busy}
                  onClick={() => onResolve(conflict.id, "remote")}
                >
                  Keep cloud
                </button>
                {!conflict.localDeleted && (
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    disabled={busy}
                    onClick={() => onResolve(conflict.id, "both")}
                  >
                    Keep both
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="confirm-dialog-actions" style={{ marginTop: 14 }}>
          <button type="button" className="btn-secondary btn-small clickable" disabled={busy} onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

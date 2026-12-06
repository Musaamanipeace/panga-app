import { useState } from "react";
import { createPortal } from "react-dom";
import { moveItemToWorkspace, type MovableItemKind } from "../data/workspaceMove";
import {
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listActiveWorkspaces,
  type WorkspaceInfo,
} from "../data/workspaceState";
import { showToast } from "./ui";

interface Props {
  kind: MovableItemKind;
  id: string;
  itemLabel?: string;
  sourceWorkspaceId?: string;
  targetListId?: string;
  label?: string;
  ariaLabel?: string;
  className?: string;
  onMoved?: (targetWorkspaceId: string) => void | Promise<void>;
}

export default function MoveToWorkspaceButton({
  kind,
  id,
  itemLabel,
  sourceWorkspaceId,
  targetListId,
  label = "Move",
  ariaLabel,
  className = "btn-secondary btn-small clickable",
  onMoved,
}: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const workspaces = listActiveWorkspaces();
  if (workspaces.length <= 1) return null;

  const resolvedSourceId = sourceWorkspaceId || getActiveWorkspaceId();
  const destinations = workspaces.filter((w) => w.id !== resolvedSourceId);
  if (destinations.length === 0) return null;

  async function moveTo(target: WorkspaceInfo) {
    if (busy) return;
    setBusy(true);
    const targetLabel = formatWorkspaceLabel(target, workspaces);
    try {
      const moved = await moveItemToWorkspace({
        kind,
        id,
        targetWorkspaceId: target.id,
        sourceWorkspaceId: resolvedSourceId,
        targetListId,
      });
      if (!moved) {
        showToast("Could not move item to workspace.", "error");
        return;
      }
      setOpen(false);
      await onMoved?.(target.id);
      showToast(`Moved to ${targetLabel}`, "success", 6000, {
        label: "Undo",
        onClick: async () => {
          const restored = await moveItemToWorkspace({
            kind,
            id,
            targetWorkspaceId: resolvedSourceId,
            sourceWorkspaceId: target.id,
          });
          if (restored) {
            await onMoved?.(resolvedSourceId);
            showToast("Move undone.", "info");
          }
        },
      });
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Could not move item.", "error");
    } finally {
      setBusy(false);
    }
  }

  const modalNode = open ? (
    <div
      className="modal-backdrop move-workspace-backdrop"
      onClick={() => !busy && setOpen(false)}
      role="presentation"
    >
      <div
        className="modal-card move-workspace-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Move item to workspace"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-head-row" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>Move to workspace</h3>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Cancel move"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            ×
          </button>
        </div>
        {itemLabel && (
          <p className="move-workspace-sub">
            Choose destination for "{itemLabel}"
          </p>
        )}
        <div className="move-workspace-list">
          {destinations.map((ws) => (
            <button
              key={ws.id}
              type="button"
              className="btn-secondary clickable move-workspace-option"
              disabled={busy}
              onClick={() => void moveTo(ws)}
            >
              {formatWorkspaceLabel(ws, workspaces)}
            </button>
          ))}
        </div>
        <div className="panel-foot-row">
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={ariaLabel ?? (itemLabel ? `Move ${itemLabel} to workspace` : "Move to workspace")}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {label}
      </button>

      {modalNode && (typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode)}
    </>
  );
}

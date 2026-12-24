import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { isOrbUiTarget } from "./orb/orbUi";
import {
  moveItemToWorkspace,
  moveItemsToWorkspace,
  type MovableItemKind,
} from "../data/workspaceMove";
import {
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listActiveWorkspaces,
  type WorkspaceInfo,
} from "../data/workspaceState";
import { showErrorToast, showToast } from "./ui";
import { withHistory } from "../data/history";
import { useModalScrollLock } from "../utils/modalScrollLock";

interface MoveWorkspaceModalProps {
  open: boolean;
  kind: MovableItemKind;
  id: string;
  itemLabel?: string;
  sourceWorkspaceId?: string;
  targetListId?: string;
  onMoved?: (targetWorkspaceId: string) => void | Promise<void>;
  onClose: () => void;
}

export function canMoveAcrossWorkspaces(): boolean {
  return listActiveWorkspaces().length > 1;
}

export function MoveWorkspaceModal({
  open,
  kind,
  id,
  itemLabel,
  sourceWorkspaceId,
  targetListId,
  onMoved,
  onClose,
}: MoveWorkspaceModalProps) {
  const [busy, setBusy] = useState(false);

  useModalScrollLock(open);

  useEffect(() => {
    if (!open || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, busy, onClose]);

  if (!open) return null;

  const workspaces = listActiveWorkspaces();
  const resolvedSourceId = sourceWorkspaceId || getActiveWorkspaceId();
  const destinations = workspaces.filter((w) => w.id !== resolvedSourceId);

  async function moveTo(target: WorkspaceInfo) {
    if (busy) return;
    setBusy(true);
    try {
      const moved = await withHistory(`move ${kind} to workspace`, () =>
        moveItemToWorkspace({
          kind,
          id,
          targetWorkspaceId: target.id,
          sourceWorkspaceId: resolvedSourceId,
          targetListId,
        })
      );
      if (!moved) {
        showToast("Could not move item to workspace.", "error");
        return;
      }
      onClose();
      await onMoved?.(target.id);
    } catch (err: unknown) {
      showErrorToast(err, { action: "move that item", area: "storage", scope: "MoveWorkspace.single" });
    } finally {
      setBusy(false);
    }
  }

  const modalNode = (
    <div
      className="modal-backdrop move-workspace-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        if (isOrbUiTarget(e.target)) return;
        if (!busy) onClose();
      }}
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
            onClick={onClose}
          >
            ×
          </button>
        </div>
        {itemLabel && (
          <p className="move-workspace-sub">
            Choose destination for &ldquo;{itemLabel}&rdquo;
          </p>
        )}
        <div className="move-workspace-list">
          {destinations.length === 0 ? (
            <p className="tl-empty">Create another workspace first to move items across workspaces.</p>
          ) : (
            destinations.map((ws) => (
              <button
                key={ws.id}
                type="button"
                className="btn-secondary clickable move-workspace-option"
                disabled={busy}
                onClick={() => void moveTo(ws)}
              >
                {formatWorkspaceLabel(ws, workspaces)}
              </button>
            ))
          )}
        </div>
        <div className="panel-foot-row">
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            disabled={busy}
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}

export interface MoveWorkspaceBatchEntry {
  id: string;
  sourceWorkspaceId?: string;
}

interface MoveMultipleWorkspacesModalProps {
  open: boolean;
  kind: MovableItemKind;
  items: MoveWorkspaceBatchEntry[];
  itemTypeLabel?: string;
  onMoved?: (targetWorkspaceId: string, movedCount: number) => void | Promise<void>;
  onClose: () => void;
}

export function MoveMultipleWorkspacesModal({
  open,
  kind,
  items,
  itemTypeLabel = "items",
  onMoved,
  onClose,
}: MoveMultipleWorkspacesModalProps) {
  const [busy, setBusy] = useState(false);

  useModalScrollLock(open);

  useEffect(() => {
    if (!open || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, busy, onClose]);

  if (!open) return null;

  const workspaces = listActiveWorkspaces();
  const activeWsId = getActiveWorkspaceId();
  const normalized = items.map((entry) => ({
    id: entry.id,
    sourceWorkspaceId: entry.sourceWorkspaceId || activeWsId,
  }));
  const sourceIds = new Set(normalized.map((entry) => entry.sourceWorkspaceId));
  const destinations = workspaces.filter((ws) => {
    if (sourceIds.size === 1) {
      return !sourceIds.has(ws.id);
    }
    return normalized.some((entry) => entry.sourceWorkspaceId !== ws.id);
  });

  async function moveTo(target: WorkspaceInfo) {
    if (busy || normalized.length === 0) return;
    setBusy(true);
    const targetLabel = formatWorkspaceLabel(target, workspaces);
    try {
      const result = await withHistory(`move ${itemTypeLabel} to workspace`, () =>
        moveItemsToWorkspace({
          kind,
          items: normalized,
          targetWorkspaceId: target.id,
        })
      );
      if (result.moved.length === 0) {
        showToast(`All selected ${itemTypeLabel} are already in ${targetLabel}.`, "info");
        onClose();
        return;
      }
      onClose();
      await onMoved?.(target.id, result.moved.length);
    } catch (err: unknown) {
      showErrorToast(err, { action: "move those items", area: "storage", scope: "MoveWorkspace.bulk" });
    } finally {
      setBusy(false);
    }
  }

  const modalNode = (
    <div
      className="modal-backdrop move-workspace-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        if (isOrbUiTarget(e.target)) return;
        if (!busy) onClose();
      }}
      role="presentation"
    >
      <div
        className="modal-card move-workspace-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Move selected items to workspace"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-head-row" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>Move to workspace</h3>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Cancel move"
            disabled={busy}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <p className="move-workspace-sub">
          Choose destination for {normalized.length} selected {normalized.length === 1 ? "item" : itemTypeLabel}
        </p>
        <div className="move-workspace-list">
          {destinations.length === 0 ? (
            <p className="tl-empty">Create another workspace first to move items across workspaces.</p>
          ) : (
            destinations.map((ws) => (
              <button
                key={ws.id}
                type="button"
                className="btn-secondary clickable move-workspace-option"
                disabled={busy}
                onClick={() => void moveTo(ws)}
              >
                {formatWorkspaceLabel(ws, workspaces)}
              </button>
            ))
          )}
        </div>
        <div className="panel-foot-row">
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            disabled={busy}
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}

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

  const workspaces = listActiveWorkspaces();
  if (workspaces.length <= 1) return null;

  const resolvedSourceId = sourceWorkspaceId || getActiveWorkspaceId();
  const destinations = workspaces.filter((w) => w.id !== resolvedSourceId);
  if (destinations.length === 0) return null;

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

      <MoveWorkspaceModal
        open={open}
        kind={kind}
        id={id}
        itemLabel={itemLabel}
        sourceWorkspaceId={resolvedSourceId}
        targetListId={targetListId}
        onMoved={onMoved}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

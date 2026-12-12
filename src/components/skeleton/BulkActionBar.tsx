import { useState } from "react";
import { createPortal } from "react-dom";
import { BottomPanel } from "./AddFabAndPanel";
import { IconClose } from "./SkeletonIcons";

export interface BulkActionItem {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void | Promise<void>;
}

interface BulkActionBarProps {
  open: boolean;
  selectedCount: number;
  totalVisibleCount: number;
  allSelected: boolean;
  hasBottomBar?: boolean;
  busy?: boolean;
  onToggleSelectAll: () => void;
  onDone: () => void;
  primaryActions: BulkActionItem[];
  moreActions?: BulkActionItem[];
  ariaLabel?: string;
}

export default function BulkActionBar({
  open,
  selectedCount,
  totalVisibleCount,
  allSelected,
  hasBottomBar = false,
  busy = false,
  onToggleSelectAll,
  onDone,
  primaryActions,
  moreActions = [],
  ariaLabel = "Bulk selection actions",
}: BulkActionBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  if (!open || typeof document === "undefined") return null;

  const visibleMore = moreActions.filter((a) => !a.disabled || selectedCount === 0);

  return (
    <>
      {createPortal(
        <div
          className={`sk-bulk-bar${hasBottomBar ? " sk-bulk-bar-above-bar" : ""}`}
          role="region"
          aria-label={ariaLabel}
          data-orb-avoid="true"
        >
          <div className="sk-bulk-left">
            <button
              type="button"
              className="sk-bulk-icon-btn clickable"
              aria-label="Done selecting"
              title="Done selecting"
              disabled={busy}
              onClick={onDone}
            >
              <IconClose />
            </button>
            <span className="sk-bulk-count" aria-live="polite">
              {selectedCount} selected
            </span>
            <button
              type="button"
              className="sk-bulk-btn clickable"
              disabled={busy || totalVisibleCount === 0}
              onClick={onToggleSelectAll}
            >
              {allSelected && selectedCount > 0 ? "Clear" : "Select all"}
            </button>
          </div>

          <div className="sk-bulk-actions">
            {primaryActions.map((act) => (
              <button
                key={act.id}
                type="button"
                className={`sk-bulk-btn clickable${act.danger ? " sk-bulk-btn-danger" : ""}`}
                disabled={busy || selectedCount === 0 || Boolean(act.disabled)}
                onClick={() => void act.onSelect()}
              >
                {act.label}
              </button>
            ))}
            {visibleMore.length > 0 && (
              <button
                type="button"
                className="sk-bulk-btn clickable"
                disabled={busy || selectedCount === 0}
                onClick={() => setMoreOpen(true)}
              >
                More
              </button>
            )}
          </div>
        </div>,
        document.body,
      )}

      <BottomPanel
        open={moreOpen}
        title={`Actions (${selectedCount} selected)`}
        onClose={() => setMoreOpen(false)}
      >
        <div className="sk-cards-stack">
          {moreActions.map((act) => (
            <button
              key={act.id}
              type="button"
              className={`sk-group-toggle-btn clickable${act.danger ? " tl-danger" : ""}`}
              disabled={busy || selectedCount === 0 || Boolean(act.disabled)}
              onClick={() => {
                setMoreOpen(false);
                void act.onSelect();
              }}
            >
              <span>{act.label}</span>
            </button>
          ))}
        </div>
      </BottomPanel>
    </>
  );
}

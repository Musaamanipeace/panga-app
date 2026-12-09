import { useEffect, useRef } from "react";
import { isOrbUiTarget } from "./orb/orbUi";

export interface TabGuideItem {
  id: string;
  title: string;
  meta?: string;
  description: string;
  active?: boolean;
  onOpen?: () => void;
}

interface Props {
  open: boolean;
  title: string;
  subtitle?: string;
  items: TabGuideItem[];
  onClose: () => void;
}

export default function TabGuideModal({ open, title, subtitle, items, onClose }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (isOrbUiTarget(e.target)) return;
        onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal pa-guide-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <span>{title}</span>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label={`Close ${title}`}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="modal-body pa-guide-body">
          {subtitle && (
            <p className="pg-muted" style={{ margin: 0, fontSize: 13 }}>
              {subtitle}
            </p>
          )}
          <ul className="pa-guide-list">
            {items.map((item) => (
              <li
                key={item.id}
                className={`pa-guide-row${item.active ? " is-active" : ""}`}
              >
                <div className="pa-guide-copy">
                  <div className="pa-guide-title-line">
                    <strong>{item.title}</strong>
                    {(item.meta || item.active) && (
                      <span className="pa-meta-line">
                        {item.meta}
                        {item.meta && item.active ? " · " : ""}
                        {item.active ? "Current tab" : ""}
                      </span>
                    )}
                  </div>
                  <p className="pa-guide-desc">{item.description}</p>
                </div>
                {item.onOpen && (
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable pa-guide-open-btn"
                    onClick={() => {
                      item.onOpen?.();
                      onClose();
                    }}
                  >
                    Open
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="panel-foot-row">
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={onClose}
            >
              Close
            </button>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              onClick={onClose}
            >
              Got it
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

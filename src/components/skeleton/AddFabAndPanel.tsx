import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isOrbUiTarget } from "../orb/orbUi";
import { IconClose, IconPlus } from "./SkeletonIcons";
import { isScreenLinkExtractActive, sanitizeRefLabel } from "../../data/routeLinkExtractor";
import { useModalScrollLock } from "../../utils/modalScrollLock";

export function AddFab({
  ariaLabel,
  title,
  hasBottomBar = false,
  onClick,
  testId = "skeleton-add-fab",
}: {
  ariaLabel: string;
  title?: string;
  hasBottomBar?: boolean;
  onClick: () => void;
  testId?: string;
}) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <button
      type="button"
      data-testid={testId}
      data-orb-avoid="true"
      className={`sk-add-fab clickable${hasBottomBar ? " sk-add-fab-above-bar" : ""}`}
      aria-label={ariaLabel}
      title={title ?? ariaLabel}
      onClick={onClick}
    >
      <IconPlus />
    </button>,
    document.body,
  );
}

export function BottomPanel({
  open,
  title,
  ariaLabel,
  extractToken,
  extractLabel,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  ariaLabel?: string;
  extractToken?: string;
  extractLabel?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  useModalScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (isScreenLinkExtractActive()) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      if (!wasOpenRef.current) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      wasOpenRef.current = true;
      const root = panelRef.current;
      if (!root) return;
      const target =
        root.querySelector<HTMLElement>("[autofocus]") ??
        root.querySelector<HTMLElement>('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), textarea');
      if (target && document.activeElement !== target) {
        target.focus({ preventScroll: true });
      }
      return;
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && document.body.contains(prev)) {
        prev.focus({ preventScroll: true });
      } else {
        const listFallback = document.querySelector<HTMLElement>(".sk-cards-stack, [role=\"list\"], main");
        if (listFallback) {
          if (!listFallback.hasAttribute("tabindex")) listFallback.setAttribute("tabindex", "-1");
          listFallback.focus({ preventScroll: true });
        }
      }
    }
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="sk-bottom-panel-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel ?? title}
      onClick={(e) => {
        if (isScreenLinkExtractActive()) return;
        if (isOrbUiTarget(e.target)) return;
        onClose();
      }}
    >
      <div
        ref={panelRef}
        className="sk-bottom-panel"
        data-extract-token={extractToken || undefined}
        data-extract-label={
          extractToken ? sanitizeRefLabel(extractLabel ?? title) || title : undefined
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sk-bottom-panel-head">
          <h3 className="sk-bottom-panel-title">{title}</h3>
          <button
            type="button"
            className="sk-icon-btn clickable"
            aria-label={`Close ${title}`}
            onClick={onClose}
          >
            <IconClose />
          </button>
        </div>
        <div className="sk-bottom-panel-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}


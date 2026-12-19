import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { isOrbUiTarget } from "../orb/orbUi";
import { isScreenLinkExtractActive } from "../../data/routeLinkExtractor";
import { useModalScrollLock } from "../../utils/modalScrollLock";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

const HISTORY_KEY = "__pangaManageDialog";
const openDialogStack: string[] = [];
let dialogCounter = 0;

function isTopDialog(id: string): boolean {
  return openDialogStack.length > 0 && openDialogStack[openDialogStack.length - 1] === id;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true"
  );
}

export interface ManageDialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  closeAriaLabel?: string;
  /** Optional custom Escape handler; return true if Escape was consumed internally. */
  onEscape?: () => boolean;
  /** Element to restore focus to when closed (defaults to element focused when opened). */
  returnFocusTo?: HTMLElement | null;
  /** Optional element ref to focus first when opened. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  testId?: string;
  children: ReactNode;
}

/**
 * Centered modal dialog with dimmed backdrop, focus trap, focus return,
 * Escape / backdrop / close button dismissal, and phone Back button handling
 * via a managed history entry.
 */
export default function ManageDialog({
  open,
  title,
  onClose,
  closeAriaLabel,
  onEscape,
  returnFocusTo,
  initialFocusRef,
  className = "",
  testId,
  children,
}: ManageDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const dialogIdRef = useRef<string>("");
  const onCloseRef = useRef(onClose);
  const onEscapeRef = useRef(onEscape);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const poppedByHistoryRef = useRef(false);

  onCloseRef.current = onClose;
  onEscapeRef.current = onEscape;

  if (!dialogIdRef.current) {
    dialogCounter += 1;
    dialogIdRef.current = `sk-dlg-${dialogCounter}`;
  }

  useModalScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const id = dialogIdRef.current;
    openDialogStack.push(id);
    poppedByHistoryRef.current = false;

    const prevFocused =
      returnFocusTo ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    returnFocusRef.current = prevFocused;

    // Push a history entry so the phone's Back button closes the dialog instead of leaving the page.
    let pushedHistory = false;
    try {
      if (typeof window !== "undefined" && window.history && typeof window.history.pushState === "function") {
        const currentState =
          window.history.state && typeof window.history.state === "object"
            ? (window.history.state as Record<string, unknown>)
            : {};
        window.history.pushState({ ...currentState, [HISTORY_KEY]: id }, "");
        pushedHistory = true;
      }
    } catch {
      pushedHistory = false;
    }

    // Focus requested initial element or the first focusable control inside the dialog.
    const focusTimer = window.setTimeout(() => {
      if (initialFocusRef?.current && initialFocusRef.current.isConnected) {
        initialFocusRef.current.focus();
        return;
      }
      const panel = dialogRef.current;
      if (!panel) return;
      const focusable = getFocusableElements(panel);
      if (focusable.length > 0) {
        focusable[0].focus();
      } else {
        panel.focus();
      }
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTopDialog(id)) return;
      if (isScreenLinkExtractActive()) return;

      if (e.key === "Escape") {
        if (onEscapeRef.current?.()) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === "Tab") {
        const panel = dialogRef.current;
        if (!panel) return;
        const focusable = getFocusableElements(panel);
        if (focusable.length === 0) {
          e.preventDefault();
          panel.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !panel.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !panel.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    const onPopState = () => {
      if (!isTopDialog(id)) return;
      // Only treat popstate as closing this dialog if our entry is no longer on top.
      const state = window.history.state as Record<string, unknown> | null;
      if (state && state[HISTORY_KEY] === id) return;
      poppedByHistoryRef.current = true;
      onCloseRef.current();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("popstate", onPopState);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("popstate", onPopState);

      const idx = openDialogStack.lastIndexOf(id);
      if (idx >= 0) openDialogStack.splice(idx, 1);

      if (pushedHistory && !poppedByHistoryRef.current) {
        try {
          const state = window.history.state as Record<string, unknown> | null;
          if (state && state[HISTORY_KEY] === id && typeof window.history.back === "function") {
            window.history.back();
          }
        } catch {
          // Ignore history errors in restricted frames
        }
      }

      const targetToFocus = returnFocusRef.current;
      returnFocusRef.current = null;
      if (targetToFocus && targetToFocus.isConnected) {
        window.setTimeout(() => {
          if (targetToFocus.isConnected) targetToFocus.focus();
        }, 0);
      }
    };
  }, [open, returnFocusTo, initialFocusRef]);

  if (!open) return null;

  const content = (
    <div
      className="sk-manage-backdrop"
      data-testid={testId ? `${testId}-backdrop` : undefined}
      onMouseDown={(e) => {
        if (isOrbUiTarget(e.target)) return;
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={`sk-manage-dialog${className ? ` ${className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sk-manage-head">
          <h2 id={titleId} className="sk-manage-title">
            {title}
          </h2>
          <button
            type="button"
            className="sk-plain-icon-btn modal-close-x sk-manage-close clickable"
            aria-label={closeAriaLabel ?? `Close ${title}`}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="sk-manage-body">{children}</div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}

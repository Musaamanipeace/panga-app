import { useEffect, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { listShortcuts, type QuickShortcut } from "../../data/shortcuts";
import { switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../data/workspaceState";
import { notifyWorkspaceUpdated } from "../../ai/agent";
import type { OrbSide } from "./orbPrefs";

interface Props {
  open: boolean;
  side: OrbSide;
  onClose: () => void;
  onBack?: () => void;
}

function shortcutKindLabel(kind: QuickShortcut["kind"]): string {
  switch (kind) {
    case "app":
      return "Panga Apps";
    case "workspace":
      return "Workspace";
    case "url":
      return "Web link";
    case "link":
      return "Saved link";
    case "taskList":
      return "Task list";
    case "taskListFolder":
      return "Task folder";
    case "list":
      return "List";
    case "note":
      return "Note";
    case "noteFolder":
      return "Note folder";
    case "linkFolder":
      return "Link folder";
    case "reminder":
      return "Reminder";
    case "reminderFolder":
      return "Reminder folder";
    case "tab":
      return "Section";
  }
}

function QuickLinksRouter({ onRoute }: { onRoute: (route: string) => void }) {
  const navigate = useNavigate();
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__pangaOrbNav = (route: string) => {
      navigate(route);
      onRoute(route);
    };
    return () => {
      delete (window as unknown as Record<string, unknown>).__pangaOrbNav;
    };
  }, [navigate, onRoute]);
  return null;
}

export default function OrbQuickLinksSheet({ open, side, onClose, onBack }: Props) {
  const inRouter = useInRouterContext();
  const [shortcuts, setShortcuts] = useState<QuickShortcut[]>([]);
  const [loading, setLoading] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const skipRestoreFocusRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    void listShortcuts()
      .then((list) => {
        if (!cancelled) setShortcuts(list);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    const onUpdated = () => {
      void listShortcuts().then((list) => {
        if (!cancelled) setShortcuts(list);
      });
    };
    window.addEventListener("panga-shortcuts-updated", onUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener("panga-shortcuts-updated", onUpdated);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      if (!skipRestoreFocusRef.current) {
        const prev = lastFocusedRef.current;
        if (prev && prev.isConnected) prev.focus();
      }
      skipRestoreFocusRef.current = false;
      lastFocusedRef.current = null;
      return;
    }
    skipRestoreFocusRef.current = false;
    lastFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      sheetRef.current?.focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab" && sheetRef.current) {
        const focusables = [...sheetRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )].filter((el) => el.offsetParent !== null || document.activeElement === el);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === sheetRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  function openInternalRoute(route: string) {
    skipRestoreFocusRef.current = true;
    window.dispatchEvent(new CustomEvent("panga-close-overlays"));
    const navFn = (window as unknown as Record<string, unknown>).__pangaOrbNav as ((r: string) => void) | undefined;
    if (navFn) {
      navFn(route);
    } else {
      window.location.assign(route);
    }
    onClose();
  }

  async function handleShortcutClick(s: QuickShortcut) {
    if (s.kind === "workspace") {
      await switchWorkspace(s.targetId || DEFAULT_WORKSPACE_ID);
      notifyWorkspaceUpdated();
    }
    openInternalRoute(s.route ?? "/home");
  }

  function handleBack() {
    skipRestoreFocusRef.current = true;
    onBack?.();
  }

  return (
    <div
      className={`pg-orb-sheet-backdrop pg-orb-sheet-side-${side}`}
      role="dialog"
      aria-modal="true"
      aria-label="Quick links"
      onClick={onClose}
    >
      {inRouter && (
        <QuickLinksRouter
          onRoute={() => {
            skipRestoreFocusRef.current = true;
            onClose();
          }}
        />
      )}
      <div ref={sheetRef} tabIndex={-1} className="pg-orb-sheet sweep-on-mount" onClick={(e) => e.stopPropagation()}>
        <header className="pg-orb-sheet-header">
          <h2>Quick links</h2>
          {!onBack && (
            <button
              type="button"
              className="modal-close-x clickable"
              aria-label="Close Quick links"
              onClick={onClose}
            >
              ×
            </button>
          )}
        </header>
        <div className="pg-orb-sheet-body">
          {loading ? (
            <p className="pg-muted">Loading quick links…</p>
          ) : shortcuts.length === 0 ? (
            <p className="pg-muted">
              No shortcuts pinned yet. Add shortcuts from the Home screen to see them here.
            </p>
          ) : (
            <ul className="pg-orb-sheet-list">
              {shortcuts.map((s) => {
                const subtitle = s.url ?? shortcutKindLabel(s.kind);
                if (s.url && (!s.route || s.kind === "url" || s.kind === "link")) {
                  return (
                    <li key={s.id}>
                      <a
                        className="pg-orb-sheet-row clickable"
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={onClose}
                      >
                        <span className="pg-orb-sheet-row-title">{s.name}</span>
                        <span className="pg-orb-sheet-row-sub">{subtitle}</span>
                      </a>
                    </li>
                  );
                }
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      className="pg-orb-sheet-row clickable"
                      onClick={() => void handleShortcutClick(s)}
                    >
                      <span className="pg-orb-sheet-row-title">{s.name}</span>
                      <span className="pg-orb-sheet-row-sub">{subtitle}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <footer className="pg-orb-sheet-footer">
          {onBack ? (
            <button
              type="button"
              className="orb-sheet-back btn-secondary btn-small clickable"
              aria-label="Back to Orb remote"
              onClick={handleBack}
            >
              ← Back
            </button>
          ) : (
            <button type="button" className="btn-secondary btn-small clickable" onClick={onClose}>
              Close
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

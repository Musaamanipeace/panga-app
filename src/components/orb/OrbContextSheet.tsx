import { useEffect, useRef, useState } from "react";
import { useInRouterContext, useLocation } from "react-router-dom";
import { HOME_TABS } from "../../shortcuts";
import type { OrbSide } from "./orbPrefs";

interface Props {
  open: boolean;
  side: OrbSide;
  onClose: () => void;
  onOpenChat: () => void;
  onOpenGoTo: () => void;
}

interface ContextActionItem {
  id: string;
  label: string;
  sublabel?: string;
  danger?: boolean;
  run: () => void;
}

function resolveHomeTab(pathname: string, search: string): string | null {
  if (pathname !== "/home") return null;
  const tabParam = new URLSearchParams(search).get("tab");
  return HOME_TABS.some((t) => t.id === tabParam) ? tabParam : "Task lists";
}

function RouterLocationReader({
  onChange,
}: {
  onChange: (loc: { pathname: string; search: string }) => void;
}) {
  const loc = useLocation();
  useEffect(() => {
    onChange({ pathname: loc.pathname, search: loc.search });
  }, [loc.pathname, loc.search, onChange]);
  return null;
}

export default function OrbContextSheet({
  open,
  side,
  onClose,
  onOpenChat,
  onOpenGoTo,
}: Props) {
  const inRouter = useInRouterContext();
  const [routeLoc, setRouteLoc] = useState(() => ({
    pathname: typeof window !== "undefined" ? window.location.pathname : "/home",
    search: typeof window !== "undefined" ? window.location.search : "",
  }));
  const [thoughtEditorOpen, setThoughtEditorOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onThoughtEditorState = (e: Event) => {
      const next = Boolean((e as CustomEvent<{ open?: boolean }>).detail?.open);
      setThoughtEditorOpen(next);
    };
    window.addEventListener("panga-thought-editor-state", onThoughtEditorState);
    return () => window.removeEventListener("panga-thought-editor-state", onThoughtEditorState);
  }, []);

  useEffect(() => {
    if (!open) {
      const prev = lastFocusedRef.current;
      if (prev && prev.isConnected) prev.focus();
      lastFocusedRef.current = null;
      return;
    }
    lastFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!inRouter && typeof window !== "undefined") {
      setRouteLoc({ pathname: window.location.pathname, search: window.location.search });
    }
    if (typeof document !== "undefined" && document.querySelector(".thought-editor-sheet")) {
      setThoughtEditorOpen(true);
    }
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
          'button:not([disabled]), [tabindex]:not([tabindex="-1"])'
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
  }, [open, inRouter, onClose]);

  if (!open) return null;

  const currentTab = resolveHomeTab(routeLoc.pathname, routeLoc.search);

  let screenLabel = "This screen";
  let actions: ContextActionItem[] = [];

  if (thoughtEditorOpen) {
    screenLabel = "Thought editor";
    actions = [
      {
        id: "dictate",
        label: "Dictate",
        sublabel: "Insert speech at the caret",
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-thought-editor-command", { detail: { action: "dictate" } }));
        },
      },
      {
        id: "word_back",
        label: "Word back",
        sublabel: "Move caret one word left",
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-thought-editor-command", { detail: { action: "word_back" } }));
        },
      },
      {
        id: "word_forward",
        label: "Word forward",
        sublabel: "Move caret one word right",
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-thought-editor-command", { detail: { action: "word_forward" } }));
        },
      },
    ];
  } else if (currentTab === "Notes") {
    screenLabel = "Notes actions";
    actions = [
      {
        id: "new_note",
        label: "New note",
        sublabel: "Start a fresh blank note",
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "notes", action: "new_note" } }));
        },
      },
      {
        id: "read_aloud",
        label: "Read aloud",
        sublabel: "Listen to the open note",
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "notes", action: "read_aloud" } }));
        },
      },
      {
        id: "proofread",
        label: "Proofread",
        sublabel: "Check grammar & spelling",
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "notes", action: "proofread" } }));
        },
      },
      {
        id: "delete_note",
        label: "Delete note",
        sublabel: "Remove or clear the open note",
        danger: true,
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "notes", action: "delete_note" } }));
        },
      },
    ];
  } else if (currentTab === "Task lists") {
    screenLabel = "Tasks actions";
    actions = [
      {
        id: "add_task",
        label: "Add task",
        sublabel: "Focus the new task input",
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "tasks", action: "add_task" } }));
        },
      },
      {
        id: "tick_next",
        label: "Tick next task",
        sublabel: "Complete the next active task",
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "tasks", action: "tick_next" } }));
        },
      },
    ];
  } else if (currentTab === "Reminders") {
    screenLabel = "Reminders actions";
    actions = [
      {
        id: "add_reminder",
        label: "Add reminder",
        sublabel: "Focus the new reminder field",
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "reminders", action: "add_reminder" } }));
        },
      },
    ];
  } else if (currentTab === "Links") {
    screenLabel = "Links actions";
    actions = [
      {
        id: "add_link",
        label: "Add link",
        sublabel: "Open the Add link form",
        run: () => {
          window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "links", action: "add_link" } }));
        },
      },
    ];
  } else if (currentTab === "Clipboard") {
    screenLabel = "Clipboard actions";
    actions = [
      {
        id: "save_latest_note",
        label: "Save latest as note",
        sublabel: "Turn the newest clip into a note",
        run: () => {
          window.dispatchEvent(
            new CustomEvent("panga-context-action", { detail: { domain: "clipboard", action: "save_latest_note" } })
          );
        },
      },
      {
        id: "save_latest_task",
        label: "Save latest as task",
        sublabel: "Turn the newest clip into a task",
        run: () => {
          window.dispatchEvent(
            new CustomEvent("panga-context-action", { detail: { domain: "clipboard", action: "save_latest_task" } })
          );
        },
      },
      {
        id: "clear",
        label: "Clear clipboard",
        sublabel: "Remove all saved clips",
        danger: true,
        run: () => {
          window.dispatchEvent(
            new CustomEvent("panga-context-action", { detail: { domain: "clipboard", action: "clear" } })
          );
        },
      },
    ];
  }

  return (
    <div
      className={`pg-orb-sheet-backdrop pg-orb-sheet-side-${side}`}
      role="dialog"
      aria-modal="true"
      aria-label="This screen actions"
      onClick={onClose}
    >
      {inRouter && <RouterLocationReader onChange={setRouteLoc} />}
      <div ref={sheetRef} tabIndex={-1} className="pg-orb-sheet sweep-on-mount" onClick={(e) => e.stopPropagation()}>
        <header className="pg-orb-sheet-header">
          <h2>{screenLabel}</h2>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Close This screen"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="pg-orb-sheet-body">
          {actions.length > 0 ? (
            <ul className="pg-orb-sheet-list">
              {actions.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`pg-orb-sheet-row clickable${item.danger ? " pg-orb-sheet-row-danger" : ""}`}
                    onClick={() => {
                      onClose();
                      item.run();
                    }}
                  >
                    <span className="pg-orb-sheet-row-title">{item.label}</span>
                    {item.sublabel && <span className="pg-orb-sheet-row-sub">{item.sublabel}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <p className="pg-muted" style={{ margin: 0 }}>
                No screen-specific actions on {currentTab ?? "Settings"}. Use Go to to switch sections or Chat to ask Panga.
              </p>
              <button
                type="button"
                className="pg-orb-sheet-row clickable"
                onClick={() => {
                  onClose();
                  onOpenGoTo();
                }}
              >
                <span className="pg-orb-sheet-row-title">Go to section or workspace</span>
              </button>
              <button
                type="button"
                className="pg-orb-sheet-row clickable"
                onClick={() => {
                  onClose();
                  onOpenChat();
                }}
              >
                <span className="pg-orb-sheet-row-title">Open Assistant chat</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

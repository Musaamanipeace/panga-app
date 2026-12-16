import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  addShortcut,
  addUrlShortcut,
  listAvailableShortcutTargets,
  listShortcuts,
  matchesShortcutFilter,
  removeShortcut,
  SHORTCUT_KIND_FILTERS,
  type QuickShortcut,
  type ShortcutTargetOption,
  DEFAULT_WHEEL_SHORTCUT,
} from "../../data/shortcuts";
import { switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../data/workspaceState";
import { notifyWorkspaceUpdated } from "../../data/events";
import { showToast } from "../ui";
import { openWheelWindow } from "../../wheel/openWindow";
import type { OrbSide } from "./orbPrefs";
import { PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";

interface Props {
  open: boolean;
  side: OrbSide;
  onClose: () => void;
  onBack?: () => void;
}

function shortcutKindLabel(kind: QuickShortcut["kind"]): string {
  switch (kind) {
    case "app":
      return "Tool";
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
  const [addOpen, setAddOpen] = useState(false);
  const [urlValue, setUrlValue] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [targets, setTargets] = useState<ShortcutTargetOption[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const sheetRef = useRef<HTMLDivElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const skipRestoreFocusRef = useRef(false);

  const reloadTargets = useCallback(async () => {
    setTargetsLoading(true);
    try {
      const opts = await listAvailableShortcutTargets();
      setTargets(opts);
    } finally {
      setTargetsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setAddOpen(false);
      setUrlValue("");
      setUrlError(null);
      setSearch("");
      setFilter("all");
      return;
    }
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
    if (!open || !addOpen) return;
    void reloadTargets();
    const onData = () => void reloadTargets();
    window.addEventListener("panga-data-updated", onData);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onData);
    return () => {
      window.removeEventListener("panga-data-updated", onData);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onData);
    };
  }, [open, addOpen, reloadTargets]);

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
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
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

  const existingKeys = useMemo(() => {
    const set = new Set<string>();
    for (const s of shortcuts) {
      if (s.readonly) set.add(`${s.kind}:${s.id}`);
      else if (s.targetId) set.add(`${s.kind}:${s.targetId}`);
      else if (s.url) set.add(`url:${s.url}`);
    }
    return set;
  }, [shortcuts]);

  const filteredTargets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return targets.filter((t) => {
      if (!matchesShortcutFilter(t.kind, filter)) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.categoryLabel.toLowerCase().includes(q) ||
        t.subtitle.toLowerCase().includes(q)
      );
    });
  }, [targets, filter, search]);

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
    if (s.id === DEFAULT_WHEEL_SHORTCUT.id) {
      // No await before this: popup blockers need the click itself.
      if (!openWheelWindow()) showToast("Allow pop-ups to open the window.", "error");
      else onClose();
      return;
    }
    if (s.kind === "workspace") {
      await switchWorkspace(s.targetId || DEFAULT_WORKSPACE_ID);
      notifyWorkspaceUpdated();
      openInternalRoute("/home?tab=Home");
      return;
    }
    openInternalRoute(s.route ?? "/home?tab=Home");
  }

  async function tryAddPastedUrl(raw: string): Promise<boolean> {
    const res = await addUrlShortcut(raw);
    if (!res) return false;
    const list = await listShortcuts();
    setShortcuts(list);
    setUrlValue("");
    setUrlError(null);
    if (res.duplicate) {
      showToast(`Quick link already pinned: ${res.shortcut.name}`, "info");
    } else {
      showToast(`Added quick link: ${res.shortcut.name}`, "success");
    }
    return true;
  }

  async function handlePasteLink() {
    setUrlError(null);
    try {
      if (navigator.clipboard?.readText) {
        const clip = await navigator.clipboard.readText();
        if (clip && clip.trim()) {
          const ok = await tryAddPastedUrl(clip);
          if (ok) return;
          setUrlValue(clip.trim());
          setUrlError("Clipboard text is not a valid link. Edit or paste a URL below.");
          setAddOpen(true);
          return;
        }
      }
    } catch {
      /* Clipboard access blocked; fall through to inline add box. */
    }
    setAddOpen(true);
  }

  async function handleUrlSubmit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await tryAddPastedUrl(urlValue);
    if (!ok) {
      setUrlError("Enter or paste a valid link (e.g. https://example.com).");
    }
  }

  async function handleAddTarget(option: ShortcutTargetOption) {
    const res = await addShortcut({
      kind: option.kind,
      name: option.name,
      targetId: option.targetId,
      route: option.route,
      url: option.url,
    });
    const list = await listShortcuts();
    setShortcuts(list);
    if (res.duplicate) {
      showToast(`Quick link already pinned: ${res.shortcut.name}`, "info");
    } else {
      showToast(`Added quick link: ${res.shortcut.name}`, "success");
    }
  }

  async function handleRemove(s: QuickShortcut) {
    await removeShortcut(s.id);
    const list = await listShortcuts();
    setShortcuts(list);
    showToast(`Removed quick link: ${s.name}`, "info");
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
          <div className="pg-orb-quick-actions">
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => void handlePasteLink()}
            >
              Paste link
            </button>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              aria-expanded={addOpen}
              onClick={() => {
                setAddOpen((v) => !v);
                setUrlError(null);
              }}
            >
              {addOpen ? "Hide add" : "+ Add quick link"}
            </button>
          </div>

          {addOpen && (
            <div className="pg-orb-quick-add-box" role="region" aria-label="Add quick link">
              <div className="panel-head-row">
                <strong className="panel-head-title">Add quick link</strong>
                <button
                  type="button"
                  className="modal-close-x clickable"
                  aria-label="Close add quick link"
                  onClick={() => setAddOpen(false)}
                >
                  ×
                </button>
              </div>
              <form className="pg-orb-quick-url-row" onSubmit={(e) => void handleUrlSubmit(e)}>
                <input
                  type="text"
                  inputMode="url"
                  value={urlValue}
                  onChange={(e) => {
                    setUrlValue(e.target.value);
                    if (urlError) setUrlError(null);
                  }}
                  placeholder="Paste or enter URL (https://…)"
                  aria-label="Quick link URL"
                />
                <button type="submit" className="btn-primary btn-small clickable" disabled={!urlValue.trim()}>
                  Pin URL
                </button>
              </form>
              {urlError && <p className="pg-error" style={{ margin: 0 }}>{urlError}</p>}

              <div className="pg-orb-quick-filter-row">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search task lists, notes, tabs…"
                  aria-label="Filter remote quick link targets"
                />
                <select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  aria-label="Category for remote quick link"
                >
                  {SHORTCUT_KIND_FILTERS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              {targetsLoading ? (
                <p className="pg-muted" style={{ margin: 0 }}>Loading items…</p>
              ) : filteredTargets.length === 0 ? (
                <p className="pg-muted" style={{ margin: 0 }}>No matching items found.</p>
              ) : (
                <ul className="pg-orb-quick-picker-list">
                  {filteredTargets.map((t) => {
                    const pinned = existingKeys.has(`${t.kind}:${t.targetId}`);
                    return (
                      <li key={`${t.kind}:${t.targetId}`}>
                        <button
                          type="button"
                          className="pg-orb-sheet-row clickable"
                          onClick={() => void handleAddTarget(t)}
                        >
                          <span className="pg-orb-sheet-row-title">{t.name}</span>
                          <span className="pg-orb-sheet-row-sub">
                            {t.categoryLabel}
                            {pinned ? " · Pinned" : ""}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {loading ? (
            <p className="pg-muted">Loading quick links…</p>
          ) : shortcuts.length === 0 ? (
            <p className="pg-muted">
              No shortcuts pinned yet. Tap + Add quick link above to pin one.
            </p>
          ) : (
            <ul className="pg-orb-sheet-list">
              {shortcuts.map((s) => {
                const subtitle = s.url ?? shortcutKindLabel(s.kind);
                return (
                  <li key={s.id} className="pg-orb-quick-row">
                    {s.url && (!s.route || s.kind === "url" || s.kind === "link") ? (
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
                    ) : (
                      <button
                        type="button"
                        className="pg-orb-sheet-row clickable"
                        onClick={() => void handleShortcutClick(s)}
                      >
                        <span className="pg-orb-sheet-row-title">{s.name}</span>
                        <span className="pg-orb-sheet-row-sub">{subtitle}</span>
                      </button>
                    )}
                    {!s.readonly && (
                      <button
                        type="button"
                        className="pg-orb-quick-remove clickable"
                        aria-label={`Remove ${s.name}`}
                        title="Remove quick link"
                        onClick={() => void handleRemove(s)}
                      >
                        ×
                      </button>
                    )}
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

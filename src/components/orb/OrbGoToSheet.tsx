import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import { HOME_TABS, homeTabRoute } from "../../shortcuts";
import {
  getActiveWorkspaceId,
  listActiveWorkspaces,
  switchWorkspace,
} from "../../data/workspaces";
import type { WorkspaceInfo } from "../../data/workspaceState";
import { notifyWorkspaceUpdated } from "../../ai/agent";
import { showToast } from "../ui";
import type { OrbSide } from "./orbPrefs";

interface Props {
  open: boolean;
  side: OrbSide;
  onClose: () => void;
  onBack?: () => void;
}

const PANGA_APP_ROUTES: ReadonlyArray<{ id: string; label: string; sub: string; route: string }> = [
  { id: "greengo", label: "Greengo", sub: "Green (Go) or Red (Cut it) decision studio", route: "/apps" },
  { id: "sus", label: "Sus-app", sub: "Red-flag score & skepticism arguments", route: "/apps?app=sus" },
  { id: "vocabulary", label: "Vocabulary & Dictionary", sub: "Daily terms & offline dictionary", route: "/apps?app=vocabulary" },
  { id: "offended", label: "Offended", sub: "Log who offended you & what happened", route: "/apps?app=offended" },
];

function buildChildMap(workspaces: WorkspaceInfo[]): Map<string, WorkspaceInfo[]> {
  const map = new Map<string, WorkspaceInfo[]>();
  const activeIds = new Set(workspaces.map((w) => w.id));
  for (const w of workspaces) {
    const parentId =
      w.parentWorkspaceId && activeIds.has(w.parentWorkspaceId) ? w.parentWorkspaceId : "__root__";
    const list = map.get(parentId) ?? [];
    list.push(w);
    map.set(parentId, list);
  }
  return map;
}

function countDescendants(id: string, childMap: Map<string, WorkspaceInfo[]>, visited = new Set<string>()): number {
  if (visited.has(id)) return 0;
  visited.add(id);
  const children = childMap.get(id) ?? [];
  let count = children.length;
  for (const child of children) {
    count += countDescendants(child.id, childMap, visited);
  }
  return count;
}

function GoToRouterBridge({
  onSelectRoute,
}: {
  onSelectRoute: (route: string) => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const activeTabParam = params.get("tab");
  const activeAppParam = params.get("app");
  const activeRoute =
    location.pathname === "/settings"
      ? "/settings"
      : location.pathname === "/customize"
        ? "/customize"
        : location.pathname === "/apps"
          ? activeAppParam && activeAppParam !== "greengo"
            ? `/apps?app=${encodeURIComponent(activeAppParam)}`
            : "/apps"
          : location.pathname === "/home"
            ? activeTabParam
              ? `/home?tab=${encodeURIComponent(activeTabParam)}`
              : "/home"
            : location.pathname;

  const workspaces = listActiveWorkspaces();
  const activeWorkspaceId = getActiveWorkspaceId();

  return (
    <GoToContent
      activeRoute={activeRoute}
      workspaces={workspaces}
      activeWorkspaceId={activeWorkspaceId}
      onNavigate={(route) => {
        window.dispatchEvent(new CustomEvent("panga-close-overlays"));
        navigate(route);
        onSelectRoute(route);
      }}
    />
  );
}

function GoToContent({
  activeRoute,
  workspaces,
  activeWorkspaceId,
  onNavigate,
}: {
  activeRoute: string;
  workspaces: WorkspaceInfo[];
  activeWorkspaceId: string;
  onNavigate: (route: string) => void;
}) {
  const [busyWsId, setBusyWsId] = useState<string | null>(null);
  // Keep Workspaces and Tabs expanded initially so every section/workspace is accessible immediately,
  // while supporting full collapse/expand and forward/back sub-navigation.
  const [wsOpen, setWsOpen] = useState(true);
  const [tabsOpen, setTabsOpen] = useState(true);
  const [wsDrillStack, setWsDrillStack] = useState<string[]>([]);
  const [collapsedWsIds, setCollapsedWsIds] = useState<Set<string>>(() => new Set());
  const [tabsView, setTabsView] = useState<"root" | "apps">("root");

  const childMap = useMemo(() => buildChildMap(workspaces), [workspaces]);
  const wsById = useMemo(() => new Map(workspaces.map((w) => [w.id, w])), [workspaces]);

  const currentDrillParentId = wsDrillStack[wsDrillStack.length - 1] ?? null;
  const currentDrillParent = currentDrillParentId ? wsById.get(currentDrillParentId) ?? null : null;

  async function selectWorkspace(ws: WorkspaceInfo) {
    const active = ws.id === activeWorkspaceId;
    if (active) {
      onNavigate(activeRoute);
      return;
    }
    setBusyWsId(ws.id);
    try {
      await switchWorkspace(ws.id);
      notifyWorkspaceUpdated();
      onNavigate(activeRoute);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not switch workspace.", "error");
    } finally {
      setBusyWsId(null);
    }
  }

  function toggleInlineWorkspaceCollapse(id: string) {
    setCollapsedWsIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function renderWorkspaceTree(parentId: string, depth: number): ReactElement[] {
    const children = childMap.get(parentId) ?? [];
    const nodes: ReactElement[] = [];
    for (const ws of children) {
      const active = ws.id === activeWorkspaceId;
      const directChildren = childMap.get(ws.id) ?? [];
      const hasChildren = directChildren.length > 0;
      const isCollapsed = collapsedWsIds.has(ws.id);
      const descendantCount = hasChildren ? countDescendants(ws.id, childMap) : 0;

      nodes.push(
        <li key={ws.id} className="pg-orb-tree-item" style={{ paddingLeft: depth * 12 }}>
          <div className="pg-orb-tree-row">
            {hasChildren && (
              <button
                type="button"
                className="pg-orb-tree-toggle clickable"
                aria-expanded={!isCollapsed}
                aria-label={isCollapsed ? `Expand ${ws.name}` : `Collapse ${ws.name}`}
                onClick={() => toggleInlineWorkspaceCollapse(ws.id)}
              >
                {isCollapsed ? "▸" : "▾"}
              </button>
            )}
            <button
              type="button"
              className={`pg-orb-sheet-row clickable${active ? " pg-orb-sheet-row-active" : ""}`}
              style={{ flex: 1, minWidth: 0 }}
              aria-pressed={active}
              disabled={busyWsId !== null}
              onClick={() => void selectWorkspace(ws)}
            >
              <span className="pg-orb-sheet-row-title">{ws.name}</span>
              <span className="pg-orb-sheet-row-sub" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                {isCollapsed && descendantCount > 0 && (
                  <span className="workspace-collapsed-count" title={`${descendantCount} sub-workspace${descendantCount === 1 ? "" : "s"}`}>
                    +{descendantCount}
                  </span>
                )}
                {active ? "Active" : ""}
              </span>
            </button>
            {hasChildren && (
              <button
                type="button"
                className="pg-orb-tree-drill btn-secondary btn-small clickable"
                aria-label={`Open sub-workspaces of ${ws.name}`}
                title={`Browse sub-workspaces (${descendantCount})`}
                onClick={() => setWsDrillStack((stack) => [...stack, ws.id])}
              >
                ›
              </button>
            )}
          </div>
          {hasChildren && !isCollapsed && (
            <ul className="pg-orb-sheet-list" style={{ marginTop: 4 }}>
              {renderWorkspaceTree(ws.id, depth + 1)}
            </ul>
          )}
        </li>
      );
    }
    return nodes;
  }

  return (
    <div className="pg-orb-sheet-body">
      {/* 1. Home */}
      <div className="pg-orb-sheet-section">
        <ul className="pg-orb-sheet-list">
          <li>
            <button
              type="button"
              className={`pg-orb-sheet-row clickable${activeRoute === "/home" ? " pg-orb-sheet-row-active" : ""}`}
              aria-current={activeRoute === "/home" ? "page" : undefined}
              onClick={() => onNavigate("/home")}
            >
              <span className="pg-orb-sheet-row-title">Home</span>
              <span className="pg-orb-sheet-row-sub">Workspace home &amp; tabs</span>
            </button>
          </li>
        </ul>
      </div>

      {/* 2. Workspaces (collapsible + sub-workspace counts + forward/back drill-down) */}
      <div className="pg-orb-sheet-section">
        <button
          type="button"
          className="pg-orb-section-toggle clickable"
          aria-expanded={wsOpen}
          onClick={() => setWsOpen((v) => !v)}
        >
          <strong className="pg-orb-sheet-section-title" style={{ margin: 0 }}>
            Workspaces ({workspaces.length})
          </strong>
          <span aria-hidden="true">{wsOpen ? "▾" : "▸"}</span>
        </button>

        {wsOpen && (
          <div style={{ marginTop: 6 }}>
            {currentDrillParent ? (
              <>
                <div className="pg-orb-drill-bar">
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    aria-label={`Back from ${currentDrillParent.name}`}
                    onClick={() => setWsDrillStack((stack) => stack.slice(0, -1))}
                  >
                    ← Back
                  </button>
                  <strong className="pg-orb-drill-title">{currentDrillParent.name}</strong>
                </div>
                <ul className="pg-orb-sheet-list">
                  {renderWorkspaceTree(currentDrillParent.id, 0)}
                </ul>
              </>
            ) : (
              <ul className="pg-orb-sheet-list">
                {renderWorkspaceTree("__root__", 0)}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* 3. Tabs (collapsible + forward/back into Panga Apps) */}
      <div className="pg-orb-sheet-section">
        <button
          type="button"
          className="pg-orb-section-toggle clickable"
          aria-expanded={tabsOpen}
          onClick={() => setTabsOpen((v) => !v)}
        >
          <strong className="pg-orb-sheet-section-title" style={{ margin: 0 }}>
            Tabs
          </strong>
          <span aria-hidden="true">{tabsOpen ? "▾" : "▸"}</span>
        </button>

        {tabsOpen && (
          <div style={{ marginTop: 6 }}>
            {tabsView === "apps" ? (
              <>
                <div className="pg-orb-drill-bar">
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={() => setTabsView("root")}
                  >
                    ← Back to tabs
                  </button>
                  <strong className="pg-orb-drill-title">Panga apps</strong>
                </div>
                <ul className="pg-orb-sheet-list">
                  {PANGA_APP_ROUTES.map((app) => {
                    const active = activeRoute === app.route;
                    return (
                      <li key={app.id}>
                        <button
                          type="button"
                          className={`pg-orb-sheet-row clickable${active ? " pg-orb-sheet-row-active" : ""}`}
                          aria-current={active ? "page" : undefined}
                          onClick={() => onNavigate(app.route)}
                        >
                          <span className="pg-orb-sheet-row-title">{app.label}</span>
                          <span className="pg-orb-sheet-row-sub">{app.sub}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : (
              <ul className="pg-orb-sheet-list">
                {HOME_TABS.map((tab) => {
                  const route = homeTabRoute(tab.id);
                  const active = activeRoute === route;
                  return (
                    <li key={tab.id}>
                      <button
                        type="button"
                        className={`pg-orb-sheet-row clickable${active ? " pg-orb-sheet-row-active" : ""}`}
                        aria-current={active ? "page" : undefined}
                        onClick={() => onNavigate(route)}
                      >
                        <span className="pg-orb-sheet-row-title">{tab.id}</span>
                        <span className="pg-orb-sheet-row-sub">{tab.shortcut}</span>
                      </button>
                    </li>
                  );
                })}
                <li>
                  <div className="pg-orb-tree-row">
                    <button
                      type="button"
                      className={`pg-orb-sheet-row clickable${activeRoute.startsWith("/apps") ? " pg-orb-sheet-row-active" : ""}`}
                      style={{ flex: 1, minWidth: 0 }}
                      aria-current={activeRoute.startsWith("/apps") ? "page" : undefined}
                      onClick={() => onNavigate("/apps")}
                    >
                      <span className="pg-orb-sheet-row-title">Panga apps</span>
                      <span className="pg-orb-sheet-row-sub">Greengo, Sus, Vocab &amp; Offended</span>
                    </button>
                    <button
                      type="button"
                      className="pg-orb-tree-drill btn-secondary btn-small clickable"
                      aria-label="Browse Panga apps"
                      title="Open Panga apps list"
                      onClick={() => setTabsView("apps")}
                    >
                      ›
                    </button>
                  </div>
                </li>
              </ul>
            )}
          </div>
        )}
      </div>

      {/* 4. Settings & 5. Customize Orb */}
      <div className="pg-orb-sheet-section">
        <strong className="pg-orb-sheet-section-title">Preferences</strong>
        <ul className="pg-orb-sheet-list">
          <li>
            <button
              type="button"
              className={`pg-orb-sheet-row clickable${activeRoute === "/settings" ? " pg-orb-sheet-row-active" : ""}`}
              aria-current={activeRoute === "/settings" ? "page" : undefined}
              onClick={() => onNavigate("/settings")}
            >
              <span className="pg-orb-sheet-row-title">Settings</span>
              <span className="pg-orb-sheet-row-sub">AI, Orb, Sync &amp; Voice</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              className={`pg-orb-sheet-row clickable${activeRoute === "/customize" ? " pg-orb-sheet-row-active" : ""}`}
              aria-current={activeRoute === "/customize" ? "page" : undefined}
              onClick={() => onNavigate("/customize")}
            >
              <span className="pg-orb-sheet-row-title">Customize Orb</span>
              <span className="pg-orb-sheet-row-sub">Arrange ring slots &amp; typing tools</span>
            </button>
          </li>
        </ul>
      </div>
    </div>
  );
}

export default function OrbGoToSheet({ open, side, onClose, onBack }: Props) {
  const inRouter = useInRouterContext();
  const sheetRef = useRef<HTMLDivElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const skipRestoreFocusRef = useRef(false);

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
  }, [open, onClose]);

  if (!open) return null;

  function handleBack() {
    skipRestoreFocusRef.current = true;
    onBack?.();
  }

  return (
    <div
      className={`pg-orb-sheet-backdrop pg-orb-sheet-side-${side}`}
      role="dialog"
      aria-modal="true"
      aria-label="Go to section or workspace"
      onClick={onClose}
    >
      <div ref={sheetRef} tabIndex={-1} className="pg-orb-sheet sweep-on-mount" onClick={(e) => e.stopPropagation()}>
        <header className="pg-orb-sheet-header">
          {onBack && (
            <button
              type="button"
              className="orb-sheet-back btn-secondary btn-small clickable"
              aria-label="Back to Orb remote"
              onClick={handleBack}
            >
              ← Back
            </button>
          )}
          <h2>Go to</h2>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Close Go to"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        {inRouter ? (
          <GoToRouterBridge
            onSelectRoute={() => {
              skipRestoreFocusRef.current = true;
              onClose();
            }}
          />
        ) : (
          <GoToContent
            activeRoute="/home"
            workspaces={listActiveWorkspaces()}
            activeWorkspaceId={getActiveWorkspaceId()}
            onNavigate={(route) => {
              window.dispatchEvent(new CustomEvent("panga-close-overlays"));
              window.location.assign(route);
              onClose();
            }}
          />
        )}
        <footer className="pg-orb-sheet-footer">
          <button type="button" className="btn-secondary btn-small clickable" onClick={onClose}>
            Close
          </button>
        </footer>
      </div>
    </div>
  );
}

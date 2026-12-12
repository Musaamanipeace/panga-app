import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import { HOME_TABS, homeTabRoute } from "../../shortcuts";
import {
  getActiveWorkspaceId,
  listActiveWorkspaces,
  switchWorkspace,
} from "../../data/workspaces";
import type { WorkspaceInfo } from "../../data/workspaceState";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { notifyWorkspaceUpdated } from "../../data/events";
import { showToast } from "../ui";
import { PANGA_APP_ROUTES } from "../../data/appRoutes";
import {
  buildRefToken,
  descriptorForHomeTabRoute,
  descriptorForPangaApp,
  extractTargetToClipboard,
  sanitizeRefLabel,
} from "../../data/routeLinkExtractor";
import type { OrbSide } from "./orbPrefs";

interface Props {
  open: boolean;
  side: OrbSide;
  onClose: () => void;
  onBack?: () => void;
}

interface FlatDestination {
  key: string;
  kind: "Home" | "Workspace" | "Tab" | "App" | "Preferences";
  title: string;
  breadcrumb?: string;
  sub: string;
  active: boolean;
  searchText: string;
  refToken: string;
  refLabel: string;
  onSelect: () => void;
}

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

function buildParentBreadcrumb(ws: WorkspaceInfo, wsById: Map<string, WorkspaceInfo>): string {
  const parts: string[] = [];
  const visited = new Set<string>([ws.id]);
  let curParentId = ws.parentWorkspaceId;
  while (curParentId && !visited.has(curParentId)) {
    visited.add(curParentId);
    const parent = wsById.get(curParentId);
    if (!parent) break;
    parts.unshift(parent.name);
    curParentId = parent.parentWorkspaceId;
  }
  return parts.join(" › ");
}

function GoToRouterBridge({
  query,
  onQueryChange,
  onSelectRoute,
}: {
  query: string;
  onQueryChange: (next: string) => void;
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
      query={query}
      onQueryChange={onQueryChange}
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
  query,
  onQueryChange,
  onNavigate,
}: {
  activeRoute: string;
  workspaces: WorkspaceInfo[];
  activeWorkspaceId: string;
  query: string;
  onQueryChange: (next: string) => void;
  onNavigate: (route: string) => void;
}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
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

  const trimmedQuery = query.trim();
  const searchMatches = useMemo<FlatDestination[]>(() => {
    if (!trimmedQuery) return [];
    const tokens = trimmedQuery.toLowerCase().split(/\s+/).filter(Boolean);
    const items: FlatDestination[] = [
      {
        key: "home",
        kind: "Home",
        title: "Home",
        sub: "Workspace home & tabs",
        active: activeRoute === "/home" || activeRoute === "/home?tab=Home",
        searchText: "home workspace tabs overview",
        refToken: "[[ref:tab:Home|Home]]",
        refLabel: "Home",
        onSelect: () => onNavigate("/home"),
      },
      ...workspaces.map((ws) => {
        const parentTrail = buildParentBreadcrumb(ws, wsById);
        const active = ws.id === activeWorkspaceId;
        return {
          key: `ws-${ws.id}`,
          kind: "Workspace" as const,
          title: ws.name,
          breadcrumb: parentTrail || undefined,
          sub: active ? "Workspace · Active" : "Workspace",
          active,
          searchText: `${ws.name} ${parentTrail} workspace`.toLowerCase(),
          refToken: buildRefToken("workspace", ws.id, ws.name),
          refLabel: sanitizeRefLabel(ws.name) || ws.name,
          onSelect: () => void selectWorkspace(ws),
        };
      }),
      ...HOME_TABS.map((tab) => {
        const route = homeTabRoute(tab.id);
        const desc = descriptorForHomeTabRoute(tab.id);
        const extraKeywords =
          tab.id === "TaskFlow"
            ? "tasks calendar reminders priority"
            : tab.id === "Notes"
              ? "notes folders"
              : tab.id === "Lists"
                ? "lists checklist packing"
                : "";
        return {
          key: `tab-${tab.id}`,
          kind: "Tab" as const,
          title: tab.id,
          sub: "Tab",
          active: activeRoute === route,
          searchText: `${tab.id} tab ${extraKeywords}`.toLowerCase(),
          refToken: desc.token,
          refLabel: desc.label,
          onSelect: () => onNavigate(route),
        };
      }),
      {
        key: "apps-root",
        kind: "App",
        title: "Panga apps",
        sub: "Greengo, Sus, Vocab, Offended & Wheel",
        active: activeRoute.startsWith("/apps"),
        searchText: "panga apps greengo sus vocab dictionary offended",
        refToken: "[[ref:app:suite|Panga apps]]",
        refLabel: "Panga apps",
        onSelect: () => onNavigate("/apps"),
      },
      ...PANGA_APP_ROUTES.map((app) => {
        const desc = descriptorForPangaApp(app.id);
        return {
          key: `app-${app.id}`,
          kind: "App" as const,
          title: app.label,
          breadcrumb: "Panga apps",
          sub: app.sub,
          active: activeRoute === app.route,
          searchText: `${app.label} ${app.sub} panga apps`.toLowerCase(),
          refToken: desc.token,
          refLabel: desc.label,
          onSelect: () => onNavigate(app.route),
        };
      }),
      {
        key: "pref-settings",
        kind: "Preferences",
        title: "Settings",
        sub: "AI, Orb, Sync & Voice",
        active: activeRoute === "/settings",
        searchText: "settings preferences ai orb sync voice theme",
        refToken: "[[ref:settings:root|Settings]]",
        refLabel: "Settings",
        onSelect: () => onNavigate("/settings"),
      },
      {
        key: "pref-customize",
        kind: "Preferences",
        title: "Customize Orb",
        sub: "Arrange ring slots & typing tools",
        active: activeRoute === "/customize",
        searchText: "customize orb ring slots typing tools",
        refToken: "[[ref:customize:orb|Customize Orb]]",
        refLabel: "Customize Orb",
        onSelect: () => onNavigate("/customize"),
      },
    ];

    return items.filter((item) => tokens.every((t) => item.searchText.includes(t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmedQuery, activeRoute, workspaces, wsById, activeWorkspaceId]);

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
      <div className="pg-orb-goto-search-row">
        <input
          type="search"
          className="pg-orb-goto-search-input"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search workspaces, tabs, apps…"
          aria-label="Search Go to destinations"
          {...spellInput}
        />
        {query.length > 0 && (
          <button
            type="button"
            className="pg-orb-goto-clear-btn btn-secondary btn-small clickable"
            aria-label="Clear Go to search"
            onClick={() => onQueryChange("")}
          >
            ×
          </button>
        )}
      </div>

      {trimmedQuery ? (
        <div className="pg-orb-sheet-section">
          {searchMatches.length > 0 ? (
            <ul className="pg-orb-sheet-list" aria-label="Go to search results">
              {searchMatches.map((item) => (
                <li key={item.key}>
                  <div className="pg-orb-tree-row">
                    <button
                      type="button"
                      className={`pg-orb-sheet-row clickable${item.active ? " pg-orb-sheet-row-active" : ""}`}
                      style={{ flex: 1, minWidth: 0 }}
                      disabled={busyWsId !== null}
                      aria-current={item.active && item.kind !== "Workspace" ? "page" : undefined}
                      aria-pressed={item.kind === "Workspace" ? item.active : undefined}
                      onClick={item.onSelect}
                    >
                      <span className="pg-orb-sheet-row-main">
                        <span className="pg-orb-sheet-row-title">{item.title}</span>
                        {item.breadcrumb && (
                          <span className="pg-orb-sheet-row-path">{item.breadcrumb}</span>
                        )}
                      </span>
                      <span className="pg-orb-sheet-row-sub">{item.sub}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small pg-orb-goto-extract clickable"
                      aria-label={`Extract link for ${item.refLabel} to clipboard`}
                      title="Extract link to clipboard"
                      onClick={() => void extractTargetToClipboard(item.refToken, item.refLabel)}
                    >
                      To clip
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="pg-muted" role="status" style={{ margin: "6px 2px", fontSize: 13 }}>
              No destinations match &ldquo;{trimmedQuery}&rdquo;.
            </p>
          )}
        </div>
      ) : (
        <>
          {/* 1. Home */}
          <div className="pg-orb-sheet-section">
            <ul className="pg-orb-sheet-list">
              <li>
                <div className="pg-orb-tree-row">
                  <button
                    type="button"
                    className={`pg-orb-sheet-row clickable${activeRoute === "/home" ? " pg-orb-sheet-row-active" : ""}`}
                    style={{ flex: 1, minWidth: 0 }}
                    aria-current={activeRoute === "/home" ? "page" : undefined}
                    onClick={() => onNavigate("/home")}
                  >
                    <span className="pg-orb-sheet-row-title">Home</span>
                    <span className="pg-orb-sheet-row-sub">Workspace home &amp; tabs</span>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-small pg-orb-goto-extract clickable"
                    aria-label="Extract link for Home to clipboard"
                    title="Extract link to clipboard"
                    onClick={() => void extractTargetToClipboard("[[ref:tab:Home|Home]]", "Home")}
                  >
                    To clip
                  </button>
                </div>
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
                        const desc = descriptorForPangaApp(app.id);
                        return (
                          <li key={app.id}>
                            <div className="pg-orb-tree-row">
                              <button
                                type="button"
                                className={`pg-orb-sheet-row clickable${active ? " pg-orb-sheet-row-active" : ""}`}
                                style={{ flex: 1, minWidth: 0 }}
                                aria-current={active ? "page" : undefined}
                                onClick={() => onNavigate(app.route)}
                              >
                                <span className="pg-orb-sheet-row-title">{app.label}</span>
                                <span className="pg-orb-sheet-row-sub">{app.sub}</span>
                              </button>
                              <button
                                type="button"
                                className="btn-secondary btn-small pg-orb-goto-extract clickable"
                                aria-label={`Extract link for ${app.label} to clipboard`}
                                title="Extract link to clipboard"
                                onClick={() => void extractTargetToClipboard(desc.token, desc.label)}
                              >
                                To clip
                              </button>
                            </div>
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
                      const desc = descriptorForHomeTabRoute(tab.id);
                      return (
                        <li key={tab.id}>
                          <div className="pg-orb-tree-row">
                            <button
                              type="button"
                              className={`pg-orb-sheet-row clickable${active ? " pg-orb-sheet-row-active" : ""}`}
                              style={{ flex: 1, minWidth: 0 }}
                              aria-current={active ? "page" : undefined}
                              onClick={() => onNavigate(route)}
                            >
                              <span className="pg-orb-sheet-row-title">{tab.id}</span>
                            </button>
                            <button
                              type="button"
                              className="btn-secondary btn-small pg-orb-goto-extract clickable"
                              aria-label={`Extract link for ${tab.id} to clipboard`}
                              title="Extract link to clipboard"
                              onClick={() => void extractTargetToClipboard(desc.token, desc.label)}
                            >
                              To clip
                            </button>
                          </div>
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
                          <span className="pg-orb-sheet-row-sub">Greengo, Sus, Vocab, Offended &amp; Wheel</span>
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-small pg-orb-goto-extract clickable"
                          aria-label="Extract link for Panga apps to clipboard"
                          title="Extract link to clipboard"
                          onClick={() => void extractTargetToClipboard("[[ref:app:suite|Panga apps]]", "Panga apps")}
                        >
                          To clip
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
                <div className="pg-orb-tree-row">
                  <button
                    type="button"
                    className={`pg-orb-sheet-row clickable${activeRoute === "/settings" ? " pg-orb-sheet-row-active" : ""}`}
                    style={{ flex: 1, minWidth: 0 }}
                    aria-current={activeRoute === "/settings" ? "page" : undefined}
                    onClick={() => onNavigate("/settings")}
                  >
                    <span className="pg-orb-sheet-row-title">Settings</span>
                    <span className="pg-orb-sheet-row-sub">AI, Orb, Sync &amp; Voice</span>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-small pg-orb-goto-extract clickable"
                    aria-label="Extract link for Settings to clipboard"
                    title="Extract link to clipboard"
                    onClick={() => void extractTargetToClipboard("[[ref:settings:root|Settings]]", "Settings")}
                  >
                    To clip
                  </button>
                </div>
              </li>
              <li>
                <div className="pg-orb-tree-row">
                  <button
                    type="button"
                    className={`pg-orb-sheet-row clickable${activeRoute === "/customize" ? " pg-orb-sheet-row-active" : ""}`}
                    style={{ flex: 1, minWidth: 0 }}
                    aria-current={activeRoute === "/customize" ? "page" : undefined}
                    onClick={() => onNavigate("/customize")}
                  >
                    <span className="pg-orb-sheet-row-title">Customize Orb</span>
                    <span className="pg-orb-sheet-row-sub">Arrange ring slots &amp; typing tools</span>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-small pg-orb-goto-extract clickable"
                    aria-label="Extract link for Customize Orb to clipboard"
                    title="Extract link to clipboard"
                    onClick={() => void extractTargetToClipboard("[[ref:customize:orb|Customize Orb]]", "Customize Orb")}
                  >
                    To clip
                  </button>
                </div>
              </li>
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

export default function OrbGoToSheet({ open, side, onClose, onBack }: Props) {
  const inRouter = useInRouterContext();
  const [query, setQuery] = useState("");
  const sheetRef = useRef<HTMLDivElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const skipRestoreFocusRef = useRef(false);
  const queryRef = useRef(query);
  queryRef.current = query;

  useEffect(() => {
    if (!open) {
      setQuery("");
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
        if (queryRef.current.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          setQuery("");
          return;
        }
        onClose();
        return;
      }
      if (e.key === "Tab" && sheetRef.current) {
        const focusables = [...sheetRef.current.querySelectorAll<HTMLElement>(
          'input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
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
      <div ref={sheetRef} tabIndex={-1} className="pg-orb-sheet pg-orb-sheet-half sweep-on-mount" onClick={(e) => e.stopPropagation()}>
        <header className="pg-orb-sheet-header">
          <h2>Go to</h2>
          {!onBack && (
            <button
              type="button"
              className="modal-close-x clickable"
              aria-label="Close Go to"
              onClick={onClose}
            >
              ×
            </button>
          )}
        </header>
        {inRouter ? (
          <GoToRouterBridge
            query={query}
            onQueryChange={setQuery}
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
            query={query}
            onQueryChange={setQuery}
            onNavigate={(route) => {
              window.dispatchEvent(new CustomEvent("panga-close-overlays"));
              window.location.assign(route);
              onClose();
            }}
          />
        )}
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

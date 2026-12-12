import { useEffect, useRef, useState } from "react";
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import { HOME_TABS, homeTabRoute, normalizeHomeTabId } from "../../shortcuts";
import { PANGA_APP_ROUTES, type PangaAppRouteMeta } from "../../data/appRoutes";
import type { OrbSide } from "./orbPrefs";

interface Props {
  open: boolean;
  side: OrbSide;
  onClose: () => void;
}

function TabsList({
  activeHomeTab,
  activePangaApp,
  onSelectRoute,
}: {
  activeHomeTab: string | null;
  activePangaApp: PangaAppRouteMeta["id"] | null;
  onSelectRoute: (route: string) => void;
}) {
  const [view, setView] = useState<"home" | "apps">(() =>
    activePangaApp !== null ? "apps" : "home",
  );

  useEffect(() => {
    setView(activePangaApp !== null ? "apps" : "home");
  }, [activePangaApp]);

  if (view === "apps") {
    return (
      <div className="pg-orb-sheet-body" role="menu" aria-label="Panga app tabs">
        <button
          type="button"
          className="pg-orb-sheet-row clickable"
          role="menuitem"
          onClick={() => setView("home")}
        >
          <span>← Home tabs</span>
        </button>
        <button
          type="button"
          className="pg-orb-sheet-row clickable"
          role="menuitem"
          onClick={() => onSelectRoute("/home?tab=Home")}
        >
          <span>Home</span>
        </button>
        {PANGA_APP_ROUTES.map((app) => {
          const active = activePangaApp === app.id;
          return (
            <button
              key={app.id}
              type="button"
              className={`pg-orb-sheet-row clickable${active ? " pg-orb-sheet-row-active" : ""}`}
              role="menuitem"
              aria-current={active ? "page" : undefined}
              onClick={() => onSelectRoute(app.route)}
            >
              <span>{app.label}</span>
              {active && <span className="pg-orb-sheet-meta">Active</span>}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="pg-orb-sheet-body" role="menu" aria-label="Home tabs">
      <button
        type="button"
        className={`pg-orb-sheet-row clickable${activeHomeTab === "Home" ? " pg-orb-sheet-row-active" : ""}`}
        role="menuitem"
        aria-current={activeHomeTab === "Home" ? "page" : undefined}
        onClick={() => onSelectRoute("/home?tab=Home")}
      >
        <span>Home</span>
        {activeHomeTab === "Home" && <span className="pg-orb-sheet-meta">Active</span>}
      </button>
      {HOME_TABS.map((t) => {
        const active = activeHomeTab === t.id;
        return (
          <button
            key={t.id}
            type="button"
            className={`pg-orb-sheet-row clickable${active ? " pg-orb-sheet-row-active" : ""}`}
            role="menuitem"
            aria-current={active ? "page" : undefined}
            onClick={() => onSelectRoute(homeTabRoute(t.id))}
          >
            <span>{t.id}</span>
            {active && <span className="pg-orb-sheet-meta">Active</span>}
          </button>
        );
      })}
      <button
        type="button"
        className="pg-orb-sheet-row clickable"
        role="menuitem"
        onClick={() => setView("apps")}
      >
        <span>Panga apps</span>
        <span className="pg-orb-sheet-meta">›</span>
      </button>
    </div>
  );
}

function TabsRouterBridge({ onClose }: { onClose: () => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const isPangaApps = location.pathname === "/apps" || location.pathname === "/apps/";
  const rawApp = params.get("app");
  const activePangaApp: PangaAppRouteMeta["id"] | null = isPangaApps
    ? rawApp === "sus" || rawApp === "vocabulary" || rawApp === "offended" || rawApp === "wheel"
      ? rawApp
      : "greengo"
    : null;
  const tabParam = params.get("tab");
  const activeHomeTab =
    location.pathname === "/home"
      ? tabParam === "Home"
        ? "Home"
        : normalizeHomeTabId(tabParam) ?? "TaskFlow"
      : null;

  return (
    <TabsList
      activeHomeTab={activeHomeTab}
      activePangaApp={activePangaApp}
      onSelectRoute={(route) => {
        window.dispatchEvent(new CustomEvent("panga-close-overlays"));
        navigate(route);
        onClose();
      }}
    />
  );
}

export default function OrbTabsSheet({ open, side, onClose }: Props) {
  const inRouter = useInRouterContext();
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except !== "orb_tabs" && except !== "this_screen") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("panga-close-overlays", onCloseOverlays);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className={`pg-orb-sheet-backdrop pg-orb-sheet-side-${side}`}
      data-orb-ui
      role="dialog"
      aria-modal="true"
      aria-label="Tabs"
      onClick={onClose}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="pg-orb-sheet pg-orb-sheet-half sweep-on-mount"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="pg-orb-sheet-header">
          <h2>Tabs</h2>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Close Tabs"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        {inRouter ? (
          <TabsRouterBridge onClose={onClose} />
        ) : (
          <TabsList
            activeHomeTab={null}
            activePangaApp={null}
            onSelectRoute={(route) => {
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

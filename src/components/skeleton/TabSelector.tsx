import { useEffect, useRef, useState } from "react";
import { Link, useInRouterContext, useLocation } from "react-router-dom";
import { HOME_TABS, homeTabRoute, normalizeHomeTabId } from "../../shortcuts";
import { IconTabs } from "./SkeletonIcons";
import { isOrbUiTarget } from "../orb/orbUi";
import { PANGA_APP_ROUTES, type PangaAppRouteMeta } from "../../data/appRoutes";
import {
  descriptorForHomeTabRoute,
  descriptorForPangaApp,
  extractAttr,
  isScreenLinkExtractActive,
  type RouteReferenceDescriptor,
} from "../../data/routeLinkExtractor";

interface TabSelectorProps {
  /** Title of the screen the person is on; it is the button that opens the tab list. */
  sectionName: string;
}

function RouterTabSelector({ sectionName }: TabSelectorProps) {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const isPangaApps = location.pathname === "/apps" || location.pathname === "/apps/";
  const rawApp = searchParams.get("app");
  const activePangaApp: PangaAppRouteMeta["id"] | null = isPangaApps
    ? rawApp === "sus" || rawApp === "vocabulary" || rawApp === "offended" || rawApp === "wheel"
      ? rawApp
      : "greengo"
    : null;
  const tabParam = searchParams.get("tab");
  const activeHomeTab =
    location.pathname === "/home"
      ? tabParam === "Home"
        ? "Home"
        : normalizeHomeTabId(tabParam) ?? "TaskFlow"
      : null;

  return (
    <TabSelectorView
      sectionName={sectionName}
      activeHomeTab={activeHomeTab}
      activePangaApp={activePangaApp}
      routeKey={`${location.pathname}${location.search}`}
      useRouterLinks
    />
  );
}

function TabSelectorView({
  sectionName,
  activeHomeTab,
  activePangaApp,
  routeKey,
  useRouterLinks,
}: {
  sectionName: string;
  activeHomeTab: string | null;
  activePangaApp: PangaAppRouteMeta["id"] | null;
  routeKey: string;
  useRouterLinks: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (isScreenLinkExtractActive()) return;
      const target = e.target as Node | null;
      if (isOrbUiTarget(target)) return;
      if (target && wrapRef.current && !wrapRef.current.contains(target)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isScreenLinkExtractActive()) return;
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except !== "section_tabs" && except !== "this_screen") setOpen(false);
    };
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    return () => window.removeEventListener("panga-close-overlays", onCloseOverlays);
  }, []);

  // Moving to another tab or page always closes the list.
  useEffect(() => {
    setOpen(false);
  }, [routeKey]);

  const renderItem = (
    label: string,
    to: string,
    isActive: boolean,
    customDesc?: RouteReferenceDescriptor,
  ) => {
    const className = `header-menu-item header-tab-item clickable${isActive ? " header-menu-item-active" : ""}`;
    const desc = customDesc ?? descriptorForHomeTabRoute(label);
    const eAttrs = extractAttr(desc.token, desc.label, desc.route);
    if (useRouterLinks) {
      return (
        <Link
          key={label}
          to={to}
          className={className}
          role="menuitem"
          aria-current={isActive ? "page" : undefined}
          onClick={() => setOpen(false)}
          {...eAttrs}
        >
          <span>{label}</span>
        </Link>
      );
    }
    return (
      <a
        key={label}
        href={to}
        className={className}
        role="menuitem"
        aria-current={isActive ? "page" : undefined}
        onClick={() => setOpen(false)}
        {...eAttrs}
      >
        <span>{label}</span>
      </a>
    );
  };

  return (
    <div className="sk-tab-wrap" ref={wrapRef}>
      <button
        type="button"
        className="sk-section-name sk-tab-trigger clickable"
        aria-label={`${sectionName} — switch tab`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Switch tab"
        onClick={() => {
          if (!open) {
            window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "section_tabs" } }));
          }
          setOpen((o) => !o);
        }}
      >
        <span className="sk-tab-trigger-text">{sectionName}</span>
        <IconTabs width={16} height={16} />
      </button>
      {open && (
        <div className="sk-tab-menu dropdown-anim" role="menu" aria-label="Tab routes">
          <div className="panel-head-row sk-menu-head">
            <strong className="panel-head-title">Tabs</strong>
            <button
              type="button"
              className="modal-close-x clickable"
              aria-label="Close tab menu"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </div>
          {activePangaApp !== null ? (
            <>
              {renderItem("Home", "/home?tab=Home", false)}
              {PANGA_APP_ROUTES.map((app) =>
                renderItem(app.label, app.route, activePangaApp === app.id, descriptorForPangaApp(app.id)),
              )}
            </>
          ) : (
            <>
              {renderItem("Home", "/home?tab=Home", activeHomeTab === "Home")}
              {HOME_TABS.map((t) => renderItem(t.id, homeTabRoute(t.id), activeHomeTab === t.id))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The screen title doubles as the tab selector: tap the title (or the tabs icon to its
 * right) and the list of tabs drops down over the screen content.
 */
export default function TabSelector({ sectionName }: TabSelectorProps) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <RouterTabSelector sectionName={sectionName} />;
  }
  return (
    <TabSelectorView
      sectionName={sectionName}
      activeHomeTab={null}
      activePangaApp={null}
      routeKey=""
      useRouterLinks={false}
    />
  );
}

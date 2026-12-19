import { useEffect, useRef, useState } from "react";
import { Link, useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import { HOME_TABS, homeTabRoute, resolveHomeTab } from "../../shortcuts";
import StepperNav, { wrapStepperIndex } from "./StepperNav";
import { isOrbUiTarget } from "../orb/orbUi";
import {
  descriptorForHomeTabRoute,
  extractAttr,
  isScreenLinkExtractActive,
  type RouteReferenceDescriptor,
} from "../../data/routeLinkExtractor";

interface TabSelectorProps {
  /** Current tab label used when rendered outside a router context. */
  sectionName?: string;
}

const ORDERED_TABS: Array<{ id: string; to: string }> = [
  { id: "Home", to: "/home?tab=Home" },
  ...HOME_TABS.map((t) => ({ id: t.id, to: homeTabRoute(t.id) })),
];

function RouterTabSelector({ fallbackName }: { fallbackName?: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const searchParams = new URLSearchParams(location.search);
  const activeHomeTab =
    location.pathname === "/home" ? resolveHomeTab(searchParams) : null;

  return (
    <TabSelectorView
      activeHomeTab={activeHomeTab}
      fallbackName={fallbackName}
      routeKey={`${location.pathname}${location.search}`}
      useRouterLinks
      onNavigate={(to) => navigate(to)}
    />
  );
}

function TabSelectorView({
  activeHomeTab,
  fallbackName,
  routeKey,
  useRouterLinks,
  onNavigate,
}: {
  activeHomeTab: string | null;
  fallbackName?: string;
  routeKey: string;
  useRouterLinks: boolean;
  onNavigate?: (to: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const resolvedLabel = activeHomeTab ?? fallbackName ?? "Home";
  const foundIdx = ORDERED_TABS.findIndex(
    (t) => t.id.toLowerCase() === resolvedLabel.toLowerCase(),
  );
  const currentIdx = foundIdx >= 0 ? foundIdx : 0;
  const total = ORDERED_TABS.length;
  const displayName = foundIdx >= 0 ? ORDERED_TABS[foundIdx].id : resolvedLabel;
  const caption = `Tab ${currentIdx + 1} of ${total}`;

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

  useEffect(() => {
    setOpen(false);
  }, [routeKey]);

  const stepBy = (delta: number) => {
    const nextIdx = wrapStepperIndex(currentIdx + delta, total);
    const next = ORDERED_TABS[nextIdx];
    if (!next) return;
    setOpen(false);
    if (onNavigate) {
      onNavigate(next.to);
    } else if (typeof window !== "undefined") {
      window.location.assign(next.to);
    }
  };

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
    <div className="sk-tab-wrap sk-stepper-row" ref={wrapRef}>
      <StepperNav
        testId="tab-stepper"
        label={displayName}
        caption={caption}
        prevAriaLabel="Previous tab"
        nextAriaLabel="Next tab"
        listAriaLabel={`${displayName} — open tabs list (${caption})`}
        listExpanded={open}
        canStep={total > 1}
        onPrev={() => stepBy(-1)}
        onNext={() => stepBy(1)}
        onOpenList={() => {
          if (!open) {
            window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "section_tabs" } }));
          }
          setOpen((o) => !o);
        }}
      />
      {open && (
        <div className="sk-tab-menu dropdown-anim" role="menu" aria-label="Tab routes">
          <div className="panel-head-row sk-menu-head">
            <strong className="panel-head-title">Tabs</strong>
            <button
              type="button"
              className="sk-plain-icon-btn modal-close-x clickable"
              aria-label="Close tab menu"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
          </div>
          {ORDERED_TABS.map((t) => renderItem(t.id, t.to, (activeHomeTab ?? displayName) === t.id))}
        </div>
      )}
    </div>
  );
}

/**
 * Tab stepper row: `‹ name ›` with "Tab X of N" caption.
 * Home is the first stop and stepping wraps around; tapping the name opens the full tab list.
 */
export default function TabSelector({ sectionName }: TabSelectorProps) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <RouterTabSelector fallbackName={sectionName} />;
  }
  return (
    <TabSelectorView
      activeHomeTab={null}
      fallbackName={sectionName}
      routeKey=""
      useRouterLinks={false}
    />
  );
}

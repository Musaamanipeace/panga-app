import { useEffect, useRef, useState } from "react";
import { Link, useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import { HOME_TABS, homeTabRoute, resolveHomeTab } from "../../shortcuts";
import ScrollSelector, { type ScrollSelectorItem } from "./ScrollSelector";
import ManageDialog from "./ManageDialog";
import {
  descriptorForHomeTabRoute,
  extractAttr,
  type RouteReferenceDescriptor,
} from "../../data/routeLinkExtractor";

interface TabSelectorProps {
  /** Current tab label used when rendered outside a router context or on sub-pages. */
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
  const triggerElRef = useRef<HTMLButtonElement | null>(null);

  const resolvedLabel = activeHomeTab ?? fallbackName ?? "Home";
  const foundIdx = ORDERED_TABS.findIndex(
    (t) => t.id.toLowerCase() === resolvedLabel.toLowerCase(),
  );
  const activeTabId =
    foundIdx >= 0
      ? ORDERED_TABS[foundIdx].id
      : activeHomeTab
        ? ORDERED_TABS[0].id
        : "";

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

  const navigateToTab = (id: string) => {
    const target = ORDERED_TABS.find((t) => t.id === id);
    if (!target) return;
    setOpen(false);
    if (onNavigate) {
      onNavigate(target.to);
    } else if (typeof window !== "undefined") {
      window.location.assign(target.to);
    }
  };

  const scrollItems: ScrollSelectorItem[] = ORDERED_TABS.map((t) => {
    const desc = descriptorForHomeTabRoute(t.id);
    const eAttrs = extractAttr(desc.token, desc.label, desc.route);
    return {
      id: t.id,
      label: t.id,
      ariaLabel: t.id === activeTabId ? `${t.id} — open tabs list` : `Switch to ${t.id}`,
      dataAttrs: eAttrs as Record<string, string | undefined>,
    };
  });

  const renderJumpItem = (
    label: string,
    to: string,
    isActive: boolean,
    customDesc?: RouteReferenceDescriptor,
  ) => {
    const className = `sk-manage-jump-item clickable${isActive ? " sk-manage-jump-item-active" : ""}`;
    const desc = customDesc ?? descriptorForHomeTabRoute(label);
    const eAttrs = extractAttr(desc.token, desc.label, desc.route);
    if (useRouterLinks) {
      return (
        <Link
          key={label}
          to={to}
          className={className}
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
        aria-current={isActive ? "page" : undefined}
        onClick={() => setOpen(false)}
        {...eAttrs}
      >
        <span>{label}</span>
      </a>
    );
  };

  return (
    <div className="sk-tab-wrap">
      <ScrollSelector
        testId="tab-selector"
        ariaLabel="Tabs"
        items={scrollItems}
        activeId={activeTabId}
        listExpanded={open}
        onSelect={navigateToTab}
        labelAction={{
          label: "Tabs",
          ariaLabel: "Tabs — open tabs list",
          title: "Open tabs list",
          testId: "tab-label-chip",
          onClick: (el) => {
            triggerElRef.current = el;
            if (!open) {
              window.dispatchEvent(
                new CustomEvent("panga-close-overlays", { detail: { except: "section_tabs" } })
              );
            }
            setOpen(true);
          },
        }}
        onActiveClick={(el) => {
          triggerElRef.current = el;
          if (!open) {
            window.dispatchEvent(
              new CustomEvent("panga-close-overlays", { detail: { except: "section_tabs" } })
            );
          }
          setOpen(true);
        }}
      />

      <ManageDialog
        open={open}
        title="Tabs"
        testId="tab-manage-dialog"
        closeAriaLabel="Close tabs dialog"
        returnFocusTo={triggerElRef.current}
        onClose={() => setOpen(false)}
      >
        <nav className="sk-manage-jump-list" aria-label="Tab jump list">
          {ORDERED_TABS.map((t) => renderJumpItem(t.id, t.to, t.id === activeTabId))}
        </nav>
      </ManageDialog>
    </div>
  );
}

/**
 * Horizontally scrollable tab chip row with centered active chip.
 * Home is first, list ends naturally without wrap-around; tapping the active chip
 * opens a centered jump-list dialog.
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

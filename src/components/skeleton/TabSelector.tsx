import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { HOME_TABS, homeTabRoute, normalizeHomeTabId } from "../../shortcuts";
import { IconTabs } from "./SkeletonIcons";
import { isOrbUiTarget } from "../orb/orbUi";

interface TabSelectorProps {
  /** Title of the screen the person is on; it is the button that opens the tab list. */
  sectionName: string;
}

/**
 * The screen title doubles as the tab selector: tap the title (or the tabs icon to its
 * right) and the list of tabs drops down over the screen content.
 */
export default function TabSelector({ sectionName }: TabSelectorProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  const tabParam = new URLSearchParams(location.search).get("tab");
  const activeHomeTab =
    location.pathname === "/home"
      ? tabParam === "Home"
        ? "Home"
        : normalizeHomeTabId(tabParam) ?? "TaskFlow"
      : null;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (isOrbUiTarget(target)) return;
      if (target && wrapRef.current && !wrapRef.current.contains(target)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except !== "section_tabs") setOpen(false);
    };
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    return () => window.removeEventListener("panga-close-overlays", onCloseOverlays);
  }, []);

  // Moving to another tab or page always closes the list.
  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);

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
          <Link
            to="/home?tab=Home"
            className={`header-menu-item header-tab-item clickable${activeHomeTab === "Home" ? " header-menu-item-active" : ""}`}
            role="menuitem"
            aria-current={activeHomeTab === "Home" ? "page" : undefined}
            onClick={() => setOpen(false)}
          >
            <span>Home</span>
          </Link>
          {HOME_TABS.map((t) => {
            const isActive = activeHomeTab === t.id;
            return (
              <Link
                key={t.id}
                to={homeTabRoute(t.id)}
                className={`header-menu-item header-tab-item clickable${isActive ? " header-menu-item-active" : ""}`}
                role="menuitem"
                aria-current={isActive ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                <span>{t.id}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

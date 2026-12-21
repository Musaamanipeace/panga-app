import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { IconPlus } from "./SkeletonIcons";

export interface ScrollSelectorItem {
  id: string;
  label: string;
  ariaLabel?: string;
  title?: string;
  /** Optional extra data attributes (e.g., route link extractor attrs). */
  dataAttrs?: Record<string, string | undefined>;
}

export interface ScrollSelectorAddAction {
  ariaLabel: string;
  title?: string;
  testId?: string;
  onClick: (triggerEl: HTMLButtonElement) => void;
}

export interface ScrollSelectorLabelAction {
  label: string;
  ariaLabel?: string;
  title?: string;
  testId?: string;
  onClick: (triggerEl: HTMLButtonElement) => void;
}

export interface ScrollSelectorProps {
  items: ScrollSelectorItem[];
  activeId: string;
  ariaLabel: string;
  testId?: string;
  listExpanded?: boolean;
  className?: string;
  onSelect: (id: string) => void;
  onActiveClick: (triggerEl: HTMLButtonElement) => void;
  labelAction?: ScrollSelectorLabelAction;
  addAction?: ScrollSelectorAddAction;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/**
 * Horizontally scrollable row of chips with free scroll, gentle snapping,
 * centered active chip (respecting prefers-reduced-motion), optional fixed
 * leading label card + pinned add button, and no wrap-around.
 */
export default function ScrollSelector({
  items,
  activeId,
  ariaLabel,
  testId,
  listExpanded = false,
  className = "",
  onSelect,
  onActiveClick,
  labelAction,
  addAction,
}: ScrollSelectorProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const chipRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const prevActiveIdRef = useRef<string | null>(null);

  const centerActiveChip = useCallback(
    (forceInstant = false) => {
      const container = scrollerRef.current;
      const activeChip = chipRefs.current.get(activeId);
      if (!container || !activeChip) return;

      const containerWidth = container.clientWidth;
      const chipLeft = activeChip.offsetLeft;
      const chipWidth = activeChip.offsetWidth;
      const maxScroll = Math.max(0, container.scrollWidth - containerWidth);
      const targetLeft = Math.max(
        0,
        Math.min(maxScroll, chipLeft + chipWidth / 2 - containerWidth / 2)
      );

      const behavior: ScrollBehavior =
        forceInstant || prefersReducedMotion() ? "auto" : "smooth";

      if (typeof container.scrollTo === "function") {
        container.scrollTo({ left: targetLeft, behavior });
      } else {
        container.scrollLeft = targetLeft;
      }
    },
    [activeId]
  );

  // Center active chip on initial mount (instant) and whenever active item or list length changes.
  useLayoutEffect(() => {
    const isInitial = prevActiveIdRef.current === null;
    prevActiveIdRef.current = activeId;
    centerActiveChip(isInitial);
  }, [activeId, items.length, centerActiveChip]);

  useEffect(() => {
    const onResize = () => centerActiveChip(true);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [centerActiveChip]);

  return (
    <div
      className={`sk-scroll-selector${className ? ` ${className}` : ""}`}
      data-testid={testId}
      role="navigation"
      aria-label={ariaLabel}
    >
      {(labelAction || addAction) && (
        <div className={`sk-scroll-lead${addAction ? " sk-scroll-lead-split" : ""}`}>
          {labelAction && (
            <button
              type="button"
              className="sk-scroll-lead-label clickable"
              data-testid={labelAction.testId}
              aria-label={labelAction.ariaLabel ?? labelAction.label}
              aria-haspopup="dialog"
              aria-expanded={listExpanded}
              title={labelAction.title ?? labelAction.label}
              onClick={(e) => labelAction.onClick(e.currentTarget)}
            >
              {labelAction.label}
            </button>
          )}
          {addAction && (
            <button
              type="button"
              className="sk-scroll-lead-add clickable"
              data-testid={addAction.testId}
              aria-label={addAction.ariaLabel}
              aria-haspopup="dialog"
              title={addAction.title ?? addAction.ariaLabel}
              onClick={(e) => addAction.onClick(e.currentTarget)}
            >
              <IconPlus width={16} height={16} />
            </button>
          )}
        </div>
      )}

      <div className="sk-scroll-track" ref={scrollerRef}>
        {items.map((item) => {
          const isActive = item.id === activeId;
          return (
            <button
              key={item.id}
              ref={(el) => {
                if (el) chipRefs.current.set(item.id, el);
                else chipRefs.current.delete(item.id);
              }}
              type="button"
              className={`sk-scroll-chip clickable${isActive ? " sk-scroll-chip-active" : ""}`}
              data-chip-id={item.id}
              aria-current={isActive ? "page" : undefined}
              aria-haspopup={isActive ? "dialog" : undefined}
              aria-expanded={isActive ? listExpanded : undefined}
              aria-label={item.ariaLabel ?? item.label}
              title={item.title}
              onClick={(e) => {
                if (isActive) {
                  onActiveClick(e.currentTarget);
                } else {
                  onSelect(item.id);
                }
              }}
              {...item.dataAttrs}
            >
              <span className="sk-scroll-chip-label">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

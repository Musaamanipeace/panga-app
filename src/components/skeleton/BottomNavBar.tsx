import type { ReactNode } from "react";
import { sanitizeRefLabel } from "../../data/routeLinkExtractor";

export interface BottomBarItem {
  id: string;
  label: string;
  ariaLabel?: string;
  className?: string;
  icon: ReactNode;
  active: boolean;
  onClick: () => void;
  extractToken?: string;
  extractLabel?: string;
  extractRoute?: string;
}

interface Props {
  items: BottomBarItem[];
  ariaLabel?: string;
}

export default function BottomNavBar({ items, ariaLabel = "Section views" }: Props) {
  if (items.length === 0) return null;

  return (
    <nav
      className="sk-bottom-bar"
      aria-label={ariaLabel}
      data-orb-avoid="true"
    >
      <div
        className="sk-bottom-bar-inner"
        role="tablist"
        aria-label={ariaLabel}
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.active}
            aria-label={item.ariaLabel ?? item.label}
            data-extract-token={item.extractToken || undefined}
            data-extract-label={
              item.extractToken
                ? sanitizeRefLabel(item.extractLabel ?? item.label) || item.label
                : undefined
            }
            data-extract-route={item.extractRoute || undefined}
            className={`sk-bottom-tab clickable${item.active ? " sk-bottom-tab-active" : ""}${item.className ? ` ${item.className}` : ""}`}
            onClick={item.onClick}
          >
            <span className="sk-bottom-tab-icon">{item.icon}</span>
            <span className="sk-bottom-tab-label">{item.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}


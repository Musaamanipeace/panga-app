import type { ReactNode } from "react";

export interface BottomBarItem {
  id: string;
  label: string;
  ariaLabel?: string;
  className?: string;
  icon: ReactNode;
  active: boolean;
  onClick: () => void;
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

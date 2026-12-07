import { useRef, useState, type ReactNode } from "react";
import CardActionMenu, { type SkeletonMenuItem } from "./CardActionMenu";
import { IconMoreDots } from "./SkeletonIcons";

interface Props {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  menuItems?: SkeletonMenuItem[];
  menuTriggerMode?: "card" | "dots";
  menuAriaLabel?: string;
  onPress?: () => void;
  highlighted?: boolean;
  muted?: boolean;
  className?: string;
  testId?: string;
}

export default function SkeletonCard({
  title,
  subtitle,
  leading,
  trailing,
  menuItems,
  menuTriggerMode = "card",
  menuAriaLabel = "Item actions",
  onPress,
  highlighted = false,
  muted = false,
  className = "",
  testId,
}: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const dotsRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchorPoint, setAnchorPoint] = useState<{ x: number; y: number } | null>(null);
  const hasMenu = Boolean(menuItems && menuItems.length > 0);

  function openCardMenu(point?: { x: number; y: number } | null) {
    if (!hasMenu) return;
    setAnchorPoint(point ?? null);
    setMenuOpen(true);
  }

  function handleBodyActivation() {
    if (menuTriggerMode === "card" && hasMenu) {
      openCardMenu(null);
      return;
    }
    onPress?.();
  }

  function handleContextMenu(e: React.MouseEvent) {
    if (!hasMenu) return;
    e.preventDefault();
    openCardMenu({ x: e.clientX, y: e.clientY });
  }

  const interactive = Boolean(onPress || (menuTriggerMode === "card" && hasMenu));

  return (
    <div
      ref={cardRef}
      data-testid={testId}
      className={`sk-card${interactive ? " sk-card-interactive" : ""}${highlighted ? " sk-card-highlight" : ""}${muted ? " sk-card-muted" : ""}${className ? ` ${className}` : ""}`}
      onContextMenu={handleContextMenu}
    >
      {leading && (
        <div
          className="sk-card-leading"
          onClick={(e) => e.stopPropagation()}
        >
          {leading}
        </div>
      )}

      {interactive ? (
        <button
          type="button"
          className="sk-card-body clickable"
          onClick={handleBodyActivation}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handleBodyActivation();
            }
          }}
        >
          <span className="sk-card-title">{title}</span>
          {subtitle && <span className="sk-card-meta">{subtitle}</span>}
        </button>
      ) : (
        <div className="sk-card-body">
          <span className="sk-card-title">{title}</span>
          {subtitle && <span className="sk-card-meta">{subtitle}</span>}
        </div>
      )}

      {(trailing || (menuTriggerMode === "dots" && hasMenu)) && (
        <div className="sk-card-trailing" onClick={(e) => e.stopPropagation()}>
          {trailing}
          {menuTriggerMode === "dots" && hasMenu && (
            <button
              ref={dotsRef}
              type="button"
              className="sk-icon-btn sk-dots-btn clickable"
              aria-label={menuAriaLabel}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => openCardMenu(null)}
            >
              <IconMoreDots />
            </button>
          )}
        </div>
      )}

      {hasMenu && (
        <CardActionMenu
          open={menuOpen}
          anchorEl={menuTriggerMode === "dots" ? dotsRef.current : cardRef.current}
          anchorPoint={anchorPoint}
          ariaLabel={menuAriaLabel}
          items={menuItems!}
          onClose={() => {
            setMenuOpen(false);
            setAnchorPoint(null);
          }}
        />
      )}
    </div>
  );
}

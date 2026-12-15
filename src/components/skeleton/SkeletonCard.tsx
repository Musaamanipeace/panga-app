import { useEffect, useRef, useState, type ReactNode } from "react";
import CardActionMenu, { type SkeletonMenuItem } from "./CardActionMenu";
import { IconCalendar, IconCheck, IconCopy, IconMoreDots, IconMove, IconPencil, IconSubtask } from "./SkeletonIcons";
import { sanitizeRefLabel } from "../../data/routeLinkExtractor";

interface Props {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  media?: ReactNode;
  trailing?: ReactNode;
  menuItems?: SkeletonMenuItem[];
  menuTriggerMode?: "card" | "dots";
  menuAriaLabel?: string;
  onPress?: () => void;
  onCopy?: () => void;
  copyAriaLabel?: string;
  copyTitle?: string;
  extractToken?: string;
  extractLabel?: string;
  extractRoute?: string;
  highlighted?: boolean;
  muted?: boolean;
  selectable?: boolean;
  selected?: boolean;
  selectAriaLabel?: string;
  onToggleSelect?: () => void;
  className?: string;
  testId?: string;
}

export default function SkeletonCard({
  title,
  subtitle,
  leading,
  media,
  trailing,
  menuItems,
  menuTriggerMode = "card",
  menuAriaLabel = "Item actions",
  onPress,
  onCopy,
  copyAriaLabel,
  copyTitle,
  extractToken,
  extractLabel,
  extractRoute,
  highlighted = false,
  muted = false,
  selectable = false,
  selected = false,
  selectAriaLabel,
  onToggleSelect,
  className = "",
  testId,
}: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const dotsRef = useRef<HTMLButtonElement>(null);
  const copyResetTimer = useRef<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copiedJustNow, setCopiedJustNow] = useState(false);
  const [anchorPoint, setAnchorPoint] = useState<{ x: number; y: number } | null>(null);
  const allItems = menuItems ?? [];
  const findQuick = (ids: string[]) => allItems.find((i) => ids.includes(i.id) && !i.disabled);
  const editItem = findQuick(["edit", "rename"]);
  const subtaskItem = findQuick(["subtask"]);
  const moveItem = findQuick(["move"]);
  const rescheduleItem = findQuick(["reschedule"]);
  const copyItem = findQuick(["copy"]);
  /** Quick mode: Copy / Add subtask / Edit / Reschedule / Move show as icons; the rest sit behind a three-dot menu. */
  const quickMode = !selectable && Boolean(editItem || subtaskItem || moveItem || rescheduleItem);
  const quickCopy = onCopy ?? (quickMode && copyItem ? copyItem.onSelect : undefined);
  const quickIds = new Set(
    [editItem, subtaskItem, moveItem, rescheduleItem, quickCopy && copyItem ? copyItem : undefined]
      .filter(Boolean)
      .map((i) => (i as SkeletonMenuItem).id)
  );
  const effectiveItems = quickMode ? allItems.filter((i) => !quickIds.has(i.id)) : allItems;
  const overflowHasActions = effectiveItems.some((i) => i.id !== "cancel");
  const hasMenu = !selectable && (quickMode ? overflowHasActions : allItems.length > 0);
  const effectiveTriggerMode = quickMode ? "dots" : menuTriggerMode;
  const showCopyBtn = !selectable && typeof quickCopy === "function";

  useEffect(() => {
    return () => {
      if (copyResetTimer.current !== null) {
        window.clearTimeout(copyResetTimer.current);
      }
    };
  }, []);

  function triggerQuickCopy() {
    if (!quickCopy) return;
    quickCopy();
    setCopiedJustNow(true);
    if (copyResetTimer.current !== null) {
      window.clearTimeout(copyResetTimer.current);
    }
    copyResetTimer.current = window.setTimeout(() => {
      setCopiedJustNow(false);
      copyResetTimer.current = null;
    }, 1500);
  }

  function openCardMenu(point?: { x: number; y: number } | null) {
    if (!hasMenu) return;
    setAnchorPoint(point ?? null);
    setMenuOpen(true);
  }

  function handleBodyActivation() {
    if (selectable) {
      onToggleSelect?.();
      return;
    }
    if (quickMode && onPress) {
      onPress();
      return;
    }
    if ((effectiveTriggerMode === "card" || quickMode) && hasMenu && !onPress) {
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

  const interactive = Boolean(selectable || onPress || ((effectiveTriggerMode === "card" || quickMode) && hasMenu));
  const resolvedLeading = selectable ? (
    <label className="sk-card-checkbox-wrap">
      <input
        type="checkbox"
        className="sk-card-checkbox"
        checked={selected}
        aria-label={selectAriaLabel ?? (typeof title === "string" ? `Select ${title}` : "Select item")}
        onChange={() => onToggleSelect?.()}
      />
    </label>
  ) : (
    leading
  );

  const resolvedCopyAriaLabel =
    copyAriaLabel ?? (typeof title === "string" ? `Quick copy ${title}` : "Quick copy");
  const cleanExtractLabel = extractToken
    ? sanitizeRefLabel(extractLabel ?? (typeof title === "string" ? title : "")) || "Link"
    : undefined;

  return (
    <div
      ref={cardRef}
      data-testid={testId}
      data-extract-token={extractToken || undefined}
      data-extract-label={cleanExtractLabel}
      data-extract-route={extractRoute || undefined}
      className={`sk-card${interactive ? " sk-card-interactive" : ""}${highlighted ? " sk-card-highlight" : ""}${selectable && selected ? " sk-card-selected" : ""}${muted ? " sk-card-muted" : ""}${className ? ` ${className}` : ""}`}
      onContextMenu={handleContextMenu}
    >
      {resolvedLeading && (
        <div
          className="sk-card-leading"
          onClick={(e) => e.stopPropagation()}
        >
          {resolvedLeading}
        </div>
      )}

      {interactive ? (
        <button
          type="button"
          className="sk-card-body clickable"
          aria-pressed={selectable ? selected : undefined}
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

      {media && (
        <div className="sk-card-media" onClick={(e) => e.stopPropagation()}>
          {media}
        </div>
      )}

      {(trailing || showCopyBtn || quickMode || (effectiveTriggerMode === "dots" && hasMenu)) && (
        <div className="sk-card-trailing" onClick={(e) => e.stopPropagation()}>
          {trailing}
          {showCopyBtn && (
            <button
              type="button"
              className={`sk-icon-btn sk-quick-btn sk-copy-btn clickable${copiedJustNow ? " sk-copy-btn-copied" : ""}`}
              aria-label={resolvedCopyAriaLabel}
              title={copyTitle ?? resolvedCopyAriaLabel}
              onClick={triggerQuickCopy}
            >
              {copiedJustNow ? <IconCheck /> : <IconCopy />}
            </button>
          )}
          {quickMode && subtaskItem && (
            <button
              type="button"
              className="sk-icon-btn sk-quick-btn clickable"
              aria-label={
                typeof title === "string"
                  ? `Add subtask to ${title}`
                  : extractLabel
                    ? `Add subtask to ${extractLabel}`
                    : subtaskItem.label
              }
              title={subtaskItem.label}
              onClick={subtaskItem.onSelect}
            >
              <IconSubtask />
            </button>
          )}
          {quickMode && editItem && (
            <button
              type="button"
              className="sk-icon-btn sk-quick-btn clickable"
              aria-label={`${editItem.label} ${typeof title === "string" ? title : "item"}`}
              title={editItem.label}
              onClick={editItem.onSelect}
            >
              <IconPencil />
            </button>
          )}
          {quickMode && rescheduleItem && (
            <button
              type="button"
              className="sk-icon-btn sk-quick-btn clickable"
              aria-label={`Reschedule ${typeof title === "string" ? title : "item"}`}
              title="Reschedule"
              onClick={rescheduleItem.onSelect}
            >
              <IconCalendar />
            </button>
          )}
          {quickMode && moveItem && (
            <button
              type="button"
              className="sk-icon-btn sk-quick-btn clickable"
              aria-label={`Move ${typeof title === "string" ? title : "item"}`}
              title="Move"
              onClick={moveItem.onSelect}
            >
              <IconMove />
            </button>
          )}
          {effectiveTriggerMode === "dots" && hasMenu && (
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
          anchorEl={effectiveTriggerMode === "dots" ? dotsRef.current : cardRef.current}
          anchorPoint={anchorPoint}
          ariaLabel={menuAriaLabel}
          items={effectiveItems}
          onClose={() => {
            setMenuOpen(false);
            setAnchorPoint(null);
          }}
        />
      )}
    </div>
  );
}


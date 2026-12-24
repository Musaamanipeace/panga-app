import { useRef, useState, type ReactNode } from "react";
import CardActionMenu, { type SkeletonMenuItem } from "./CardActionMenu";
import { IconBell, IconCalendar, IconMoreDots, IconMove, IconSubtask, IconTrash } from "./SkeletonIcons";
import { sanitizeRefLabel } from "../../data/routeLinkExtractor";

interface Props {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  titleTrailing?: ReactNode;
  media?: ReactNode;
  trailing?: ReactNode;
  footer?: ReactNode;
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
  quickDelete?: boolean;
  reminderActive?: boolean;
  className?: string;
  testId?: string;
}

export default function SkeletonCard({
  title,
  subtitle,
  leading,
  titleTrailing,
  media,
  trailing,
  footer,
  menuItems,
  menuTriggerMode = "card",
  menuAriaLabel = "Item actions",
  onPress,
  onCopy,
  copyAriaLabel,
  extractToken,
  extractLabel,
  extractRoute,
  highlighted = false,
  muted = false,
  selectable = false,
  selected = false,
  selectAriaLabel,
  onToggleSelect,
  quickDelete = false,
  reminderActive = false,
  className = "",
  testId,
}: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const dotsRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchorPoint, setAnchorPoint] = useState<{ x: number; y: number } | null>(null);
  const allItems = menuItems ?? [];
  const findQuick = (ids: string[]) => allItems.find((i) => ids.includes(i.id) && !i.disabled);
  const editItem = findQuick(["edit", "rename"]);
  const subtaskItem = findQuick(["subtask"]);
  const remindItem = findQuick(["remind"]);
  const moveItem = findQuick(["move"]);
  const rescheduleItem = findQuick(["reschedule"]);
  const trashItem = quickDelete ? findQuick(["delete"]) : undefined;
  const hasCopyInMenu = allItems.some((i) => i.id === "copy");

  /** Stage C card layout: checkbox + title, then meta with Subtask, Bell, Move, Trash, and ⋯ on one line. Edit is tap-the-card; Copy lives in ⋯. */
  const quickMode = !selectable && Boolean(subtaskItem || remindItem || moveItem || rescheduleItem || trashItem || editItem);
  const quickIds = new Set(
    [subtaskItem, remindItem, moveItem, rescheduleItem, trashItem]
      .filter(Boolean)
      .map((i) => (i as SkeletonMenuItem).id),
  );

  // Move Copy into the ⋯ overflow menu if caller passed onCopy without an explicit copy menu item.
  const baseEffectiveItems = quickMode
    ? allItems.filter((i) => !quickIds.has(i.id))
    : allItems;
  const effectiveItems: SkeletonMenuItem[] =
    !selectable && typeof onCopy === "function" && !hasCopyInMenu
      ? [
          {
            id: "copy",
            label: copyAriaLabel ? "Copy" : "Copy",
            onSelect: onCopy,
          },
          ...baseEffectiveItems,
        ]
      : baseEffectiveItems;

  const hasMenu = !selectable && effectiveItems.some((i) => i.id !== "cancel");
  const effectiveTriggerMode = quickMode ? "dots" : menuTriggerMode;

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
    if (onPress) {
      onPress();
      return;
    }
    if (editItem) {
      editItem.onSelect();
      return;
    }
    if (hasMenu) {
      openCardMenu(null);
    }
  }

  function handleContextMenu(e: React.MouseEvent) {
    if (!hasMenu) return;
    e.preventDefault();
    openCardMenu({ x: e.clientX, y: e.clientY });
  }

  const interactive = Boolean(selectable || onPress || editItem || (effectiveTriggerMode === "card" && hasMenu));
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

  const cleanExtractLabel = extractToken
    ? sanitizeRefLabel(extractLabel ?? (typeof title === "string" ? title : "")) || "Link"
    : undefined;

  const showActionRow = Boolean(
    subtitle ||
      trailing ||
      (quickMode && (subtaskItem || remindItem || rescheduleItem || moveItem || trashItem)) ||
      (effectiveTriggerMode === "dots" && hasMenu),
  );

  return (
    <div
      ref={cardRef}
      data-testid={testId}
      data-extract-token={extractToken || undefined}
      data-extract-label={cleanExtractLabel}
      data-extract-route={extractRoute || undefined}
      className={`sk-card sk-card-v2${interactive ? " sk-card-interactive" : ""}${highlighted ? " sk-card-highlight" : ""}${selectable && selected ? " sk-card-selected" : ""}${muted ? " sk-card-muted" : ""}${className ? ` ${className}` : ""}`}
      onContextMenu={handleContextMenu}
    >
      <div className="sk-card-main-row">
        {resolvedLeading && (
          <div className="sk-card-leading" onClick={(e) => e.stopPropagation()}>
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
          </button>
        ) : (
          <div className="sk-card-body">
            <span className="sk-card-title">{title}</span>
          </div>
        )}

        {!selectable && titleTrailing && (
          <div className="sk-card-title-trailing" onClick={(e) => e.stopPropagation()}>
            {titleTrailing}
          </div>
        )}
      </div>

      {media && (
        <div className="sk-card-media" onClick={(e) => e.stopPropagation()}>
          {media}
        </div>
      )}

      {showActionRow && (
        <div className="sk-card-meta-row">
          <div className="sk-card-meta-slot">
            {subtitle && <span className="sk-card-meta">{subtitle}</span>}
          </div>
          <div className="sk-card-trailing" onClick={(e) => e.stopPropagation()}>
            {trailing}
            {quickMode && subtaskItem && (
              <button
                type="button"
                className="sk-plain-icon-btn sk-quick-btn clickable"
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
            {quickMode && remindItem && (
              <button
                type="button"
                className={`sk-plain-icon-btn sk-quick-btn clickable${reminderActive ? " sk-quick-btn-active" : ""}`}
                aria-label={
                  typeof title === "string"
                    ? `${reminderActive ? "Edit reminder for" : "Remind me about"} ${title}`
                    : extractLabel
                      ? `${reminderActive ? "Edit reminder for" : "Remind me about"} ${extractLabel}`
                      : remindItem.label
                }
                title={reminderActive ? "Edit reminder" : "Set reminder"}
                aria-pressed={reminderActive}
                onClick={remindItem.onSelect}
              >
                <IconBell filled={reminderActive} />
              </button>
            )}
            {quickMode && rescheduleItem && (
              <button
                type="button"
                className="sk-plain-icon-btn sk-quick-btn clickable"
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
                className="sk-plain-icon-btn sk-quick-btn clickable"
                aria-label={`Move ${typeof title === "string" ? title : "item"}`}
                title="Move"
                onClick={moveItem.onSelect}
              >
                <IconMove />
              </button>
            )}
            {quickMode && trashItem && (
              <button
                type="button"
                className="sk-plain-icon-btn sk-quick-btn sk-quick-btn-danger clickable"
                aria-label={
                  typeof title === "string"
                    ? `Delete ${title}`
                    : extractLabel
                      ? `Delete ${extractLabel}`
                      : "Delete"
                }
                title="Delete"
                onClick={trashItem.onSelect}
              >
                <IconTrash />
              </button>
            )}
            {effectiveTriggerMode === "dots" && hasMenu && (
              <button
                ref={dotsRef}
                type="button"
                className="sk-plain-icon-btn sk-dots-btn clickable"
                aria-label={menuAriaLabel}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => openCardMenu(null)}
              >
                <IconMoreDots />
              </button>
            )}
          </div>
        </div>
      )}

      {!selectable && footer}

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

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isOrbUiTarget } from "../orb/orbUi";
import { isScreenLinkExtractActive } from "../../data/routeLinkExtractor";

export interface SkeletonMenuItem {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

interface Props {
  open: boolean;
  anchorEl: HTMLElement | null;
  anchorPoint?: { x: number; y: number } | null;
  ariaLabel: string;
  items: SkeletonMenuItem[];
  onClose: () => void;
}

export default function CardActionMenu({
  open,
  anchorEl,
  anchorPoint,
  ariaLabel,
  items,
  onClose,
}: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const actionInvokedRef = useRef(false);
  const [coords, setCoords] = useState<{ left: number; top: number; flipped: boolean }>({
    left: 16,
    top: 80,
    flipped: false,
  });

  useLayoutEffect(() => {
    if (!open) return;
    const vw = typeof window !== "undefined" ? window.innerWidth : 390;
    const vh = typeof window !== "undefined" ? window.innerHeight : 844;
    const menuWidth = Math.min(220, vw - 24);
    const estimatedHeight = Math.min(items.length * 46 + 16, Math.round(vh * 0.6));
    const rect = anchorEl?.getBoundingClientRect();
    const rawX = anchorPoint ? anchorPoint.x : rect ? rect.right - menuWidth : 16;
    const rawBottomY = anchorPoint ? anchorPoint.y + 6 : rect ? rect.bottom + 4 : 120;
    const rawTopY = anchorPoint ? anchorPoint.y - 6 : rect ? rect.top - 4 : 120;

    const flipUp = rawBottomY + estimatedHeight > vh - 80 && rawTopY - estimatedHeight >= 16;
    const actualHeight = menuRef.current?.offsetHeight || estimatedHeight;
    const finalTop = flipUp
      ? Math.max(12, rawTopY - actualHeight)
      : Math.min(Math.max(12, rawBottomY), Math.max(12, vh - actualHeight - 16));
    const finalLeft = Math.min(Math.max(12, rawX), Math.max(12, vw - menuWidth - 12));
    setCoords({ left: finalLeft, top: finalTop, flipped: flipUp });
  }, [open, anchorEl, anchorPoint, items.length]);

  useEffect(() => {
    if (!open) return;
    actionInvokedRef.current = false;
    const prevFocus = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => {
      menuRef.current?.querySelector<HTMLButtonElement>('button[role="menuitem"]:not([disabled])')?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (isScreenLinkExtractActive()) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const btns = [
          ...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])') ?? []),
        ];
        if (btns.length === 0) return;
        e.preventDefault();
        const cur = btns.indexOf(document.activeElement as HTMLButtonElement);
        const delta = e.key === "ArrowDown" ? 1 : -1;
        const next = btns[(cur + delta + btns.length) % btns.length];
        next?.focus();
      }
    };
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (isScreenLinkExtractActive()) return;
      const target = e.target as Node | null;
      if (isOrbUiTarget(target)) return;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      if (
        !actionInvokedRef.current &&
        prevFocus &&
        prevFocus.isConnected &&
        !document.querySelector('[role="dialog"]')
      ) {
        prevFocus.focus();
      }
    };
  }, [open, onClose]);

  if (!open || items.length === 0 || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={menuRef}
      className={`sk-card-menu dropdown-anim${coords.flipped ? " sk-card-menu-up" : ""}`}
      role="menu"
      aria-label={ariaLabel}
      style={{ left: coords.left, top: coords.top }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="panel-head-row sk-menu-head">
        <strong className="panel-head-title">{ariaLabel}</strong>
        <button
          type="button"
          className="modal-close-x clickable"
          aria-label={`Close ${ariaLabel}`}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          className={`sk-card-menu-item clickable${item.danger ? " sk-card-menu-item-danger" : ""}`}
          onClick={() => {
            if (item.id === "cancel") {
              onClose();
              return;
            }
            actionInvokedRef.current = true;
            onClose();
            item.onSelect();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

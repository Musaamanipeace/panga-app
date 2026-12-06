import { useRef } from "react";
import type { OrbRemoteItemId, OrbSide } from "./orbPrefs";
import { REMOTE_ITEM_DEFS } from "./remoteItems";

export type RingOptionId = OrbRemoteItemId | "__typing__";

interface Props {
  open: boolean;
  side: OrbSide;
  orbX: number;
  orbY: number;
  orbDiameter: number;
  viewportW: number;
  viewportH: number;
  buttonSize?: number;
  page: 0 | 1;
  onPageChange: (nextPage: 0 | 1) => void;
  rotationOffset?: number;
  includeTypingOption?: boolean;
  page1Items: OrbRemoteItemId[];
  page2Items: OrbRemoteItemId[];
  onSelectItem: (id: RingOptionId) => void;
  onClose: () => void;
}

const DEFAULT_BTN_SIZE = 58;
const MIN_GAP = 12;
const PAGER_W = 48;
const PAGER_H = 36;
const ROTATE_BTN_SIZE = 40;

export function getMiddleFocusIndex(count: number): number {
  if (count <= 0) return 0;
  return Math.floor((count - 1) / 2);
}

export function rotateRingOptions<T>(items: readonly T[], offset: number): T[] {
  const n = items.length;
  if (n <= 1) return [...items];
  const norm = ((offset % n) + n) % n;
  if (norm === 0) return [...items];
  return items.map((_, i) => items[(i + norm) % n]);
}

function KeyboardGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h.01M12 13h.01M16 13h.01M7 16h10" />
    </svg>
  );
}

function RemoteIcon({ id }: { id: RingOptionId }) {
  if (id === "__typing__") {
    return <KeyboardGlyph />;
  }
  switch (id) {
    case "chat":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      );
    case "search":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
      );
    case "quick_links":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
      );
    case "thought":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </svg>
      );
    case "go_to":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="3 11 22 2 13 21 11 13 3 11" />
        </svg>
      );
    case "this_screen":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        </svg>
      );
    case "voice":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="9" y="2" width="6" height="12" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0" />
          <line x1="12" y1="18" x2="12" y2="22" />
        </svg>
      );
    case "paste":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
          <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
        </svg>
      );
    case "customize":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="4" y1="21" x2="4" y2="14" />
          <line x1="4" y1="10" x2="4" y2="3" />
          <line x1="12" y1="21" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12" y2="3" />
          <line x1="20" y1="21" x2="20" y2="16" />
          <line x1="20" y1="12" x2="20" y2="3" />
          <line x1="1" y1="14" x2="7" y2="14" />
          <line x1="9" y1="8" x2="15" y2="8" />
          <line x1="17" y1="16" x2="23" y2="16" />
        </svg>
      );
    case "settings":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
  }
}

export function computeRingArcPositions(params: {
  count: number;
  side: OrbSide;
  orbCenterX: number;
  orbCenterY: number;
  orbDiameter: number;
  viewportW: number;
  viewportH: number;
  buttonSize?: number;
}): Array<{ left: number; top: number }> {
  const {
    count,
    side,
    orbCenterX,
    orbCenterY,
    orbDiameter,
    viewportW,
    viewportH,
    buttonSize = DEFAULT_BTN_SIZE,
  } = params;
  if (count <= 0) return [];

  const yRatio = viewportH > 0 ? orbCenterY / viewportH : 0.5;
  let startDeg: number;
  let endDeg: number;

  if (side === "right") {
    // Facing left (screen center is around 180 deg), staying clear of the Orb's vertical column.
    if (yRatio < 0.28) {
      startDeg = 100;
      endDeg = 180;
    } else if (yRatio > 0.7) {
      startDeg = 180;
      endDeg = 260;
    } else {
      startDeg = 102;
      endDeg = 258;
    }
  } else {
    // Facing right (screen center is around 0 deg), staying clear of the Orb's vertical column.
    if (yRatio < 0.28) {
      startDeg = 0;
      endDeg = 80;
    } else if (yRatio > 0.7) {
      startDeg = -80;
      endDeg = 0;
    } else {
      startDeg = -78;
      endDeg = 78;
    }
  }

  const arcSpanRad = ((Math.abs(endDeg - startDeg) || 90) * Math.PI) / 180;
  const requiredStep = buttonSize + MIN_GAP;
  const minRadiusBySpacing = count > 1 ? ((count - 1) * requiredStep) / arcSpanRad : 116;
  // Reserve 62px radial clearance so Rotate Focus (beside Orb) and 1/2 pager (above/below Orb) never overlap arc buttons.
  const minRadiusByOrb = orbDiameter / 2 + buttonSize / 2 + 62;
  const maxHorizRadius =
    side === "right"
      ? orbCenterX - buttonSize / 2 - 8
      : viewportW - orbCenterX - buttonSize / 2 - 8;
  const maxVertRadius =
    yRatio < 0.28
      ? viewportH - orbCenterY - buttonSize / 2 - 24
      : yRatio > 0.7
        ? orbCenterY - buttonSize / 2 - 8
        : viewportH * 0.45;
  const maxRadius = Math.max(
    minRadiusByOrb,
    Math.min(Math.max(140, maxHorizRadius), Math.max(150, maxVertRadius)),
  );
  const radius = Math.min(Math.max(minRadiusBySpacing, minRadiusByOrb), maxRadius);

  const out: Array<{ left: number; top: number }> = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const deg = startDeg + (endDeg - startDeg) * t;
    const rad = (deg * Math.PI) / 180;
    const cx = orbCenterX + Math.cos(rad) * radius;
    const cy = orbCenterY + Math.sin(rad) * radius;
    const left = Math.round(
      Math.min(Math.max(8, cx - buttonSize / 2), Math.max(8, viewportW - buttonSize - 8)),
    );
    const top = Math.round(
      Math.min(Math.max(8, cy - buttonSize / 2), Math.max(8, viewportH - buttonSize - 24)),
    );
    out.push({ left, top });
  }
  return out;
}

export function computeRingControlAnchors(params: {
  side: OrbSide;
  orbX: number;
  orbY: number;
  orbDiameter: number;
  viewportW: number;
  viewportH: number;
}): {
  pager: { left: number; top: number; width: number; height: number; placement: "above" | "below" };
  rotate: { left: number; top: number; size: number };
} {
  const { side, orbX, orbY, orbDiameter, viewportW, viewportH } = params;
  const orbCenterY = orbY + orbDiameter / 2;
  const yRatio = viewportH > 0 ? orbCenterY / viewportH : 0.5;

  const pagerLeft = Math.round(
    Math.min(
      Math.max(8, orbX + (orbDiameter - PAGER_W) / 2),
      Math.max(8, viewportW - PAGER_W - 8),
    ),
  );
  const belowTop = orbY + orbDiameter + 10;
  const aboveTop = orbY - PAGER_H - 10;
  const canPlaceBelow = belowTop + PAGER_H <= viewportH - 12;
  const canPlaceAbove = aboveTop >= 8;
  const placeAbove = (yRatio > 0.7 && canPlaceAbove) || (!canPlaceBelow && canPlaceAbove);
  const pagerTop = Math.round(
    placeAbove
      ? Math.max(8, aboveTop)
      : Math.min(Math.max(8, belowTop), Math.max(8, viewportH - PAGER_H - 12)),
  );

  const rawRotateLeft =
    side === "right" ? orbX - ROTATE_BTN_SIZE - 10 : orbX + orbDiameter + 10;
  const rotateLeft = Math.round(
    Math.min(Math.max(8, rawRotateLeft), Math.max(8, viewportW - ROTATE_BTN_SIZE - 8)),
  );
  const rotateTop = Math.round(
    Math.min(
      Math.max(8, orbCenterY - ROTATE_BTN_SIZE / 2),
      Math.max(8, viewportH - ROTATE_BTN_SIZE - 12),
    ),
  );

  return {
    pager: {
      left: pagerLeft,
      top: pagerTop,
      width: PAGER_W,
      height: PAGER_H,
      placement: placeAbove ? "above" : "below",
    },
    rotate: {
      left: rotateLeft,
      top: rotateTop,
      size: ROTATE_BTN_SIZE,
    },
  };
}

export default function OrbRemoteRing({
  open,
  side,
  orbX,
  orbY,
  orbDiameter,
  viewportW,
  viewportH,
  buttonSize = DEFAULT_BTN_SIZE,
  page,
  onPageChange,
  rotationOffset = 0,
  includeTypingOption = false,
  page1Items,
  page2Items,
  onSelectItem,
  onClose,
}: Props) {
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  if (!open) return null;

  const hasPage2 = page2Items.length > 0;
  const activePage: 0 | 1 = page === 1 && hasPage2 ? 1 : 0;
  const baseItems: RingOptionId[] =
    activePage === 0
      ? includeTypingOption
        ? [...page1Items, "__typing__"]
        : [...page1Items]
      : [...page2Items];
  const items = rotateRingOptions(baseItems, rotationOffset);
  const middleIdx = getMiddleFocusIndex(items.length);

  const orbCenterX = orbX + orbDiameter / 2;
  const orbCenterY = orbY + orbDiameter / 2;
  const coords = computeRingArcPositions({
    count: items.length,
    side,
    orbCenterX,
    orbCenterY,
    orbDiameter,
    viewportW,
    viewportH,
    buttonSize,
  });
  const anchors = computeRingControlAnchors({
    side,
    orbX,
    orbY,
    orbDiameter,
    viewportW,
    viewportH,
  });

  function onRingKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowLeft") {
      const buttons = [
        ...(backdropRef.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? []),
      ];
      if (buttons.length === 0) return;
      e.preventDefault();
      const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const delta = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
      const next =
        idx === -1
          ? delta > 0
            ? 0
            : buttons.length - 1
          : (idx + delta + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
  }

  return (
    <div
      ref={backdropRef}
      className="pg-orb-ring-backdrop"
      role="dialog"
      aria-modal="false"
      aria-label="Orb remote"
      onClick={onClose}
      onKeyDown={onRingKeyDown}
      onPointerDown={(e) => {
        swipeStartRef.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={(e) => {
        const st = swipeStartRef.current;
        swipeStartRef.current = null;
        if (!st || !hasPage2) return;
        const dx = e.clientX - st.x;
        const dy = e.clientY - st.y;
        if (Math.hypot(dx, dy) >= 36) {
          e.stopPropagation();
          onPageChange(activePage === 0 ? 1 : 0);
        }
      }}
    >
      {items.map((id, index) => {
        const isTyping = id === "__typing__";
        const label = isTyping ? "Typing" : REMOTE_ITEM_DEFS[id].label;
        const ariaLabel = isTyping ? "Open typing assistant" : REMOTE_ITEM_DEFS[id].ariaLabel;
        const pos = coords[index] ?? { left: 16, top: 16 };
        const isMiddle = index === middleIdx;
        return (
          <button
            key={id}
            type="button"
            className={`pg-orb-ring-btn clickable${isMiddle ? " pg-orb-ring-btn-focused" : ""}${isTyping ? " pg-orb-ring-btn-typing" : ""}`}
            style={{ left: pos.left, top: pos.top }}
            data-middle-focus={isMiddle ? "true" : "false"}
            aria-label={ariaLabel}
            onClick={(e) => {
              e.stopPropagation();
              onSelectItem(id);
            }}
          >
            <span className="pg-orb-ring-icon">
              <RemoteIcon id={id} />
            </span>
            {!isTyping && <span className="pg-orb-ring-label">{label}</span>}
          </button>
        );
      })}

      {hasPage2 && (
        <button
          type="button"
          className="pg-orb-page-btn clickable"
          data-pager-placement={anchors.pager.placement}
          style={{ left: anchors.pager.left, top: anchors.pager.top }}
          aria-label={activePage === 0 ? "Show ring page 2" : "Show ring page 1"}
          onClick={(e) => {
            e.stopPropagation();
            onPageChange(activePage === 0 ? 1 : 0);
          }}
        >
          {activePage + 1}/2
        </button>
      )}
    </div>
  );
}

import { useRef, useState } from "react";
import type { OrbRemoteItemId, OrbSide } from "./orbPrefs";
import { REMOTE_ITEM_DEFS } from "./remoteItems";

interface Props {
  open: boolean;
  side: OrbSide;
  orbX: number;
  orbY: number;
  orbDiameter: number;
  viewportW: number;
  viewportH: number;
  buttonSize?: number;
  page1Items: OrbRemoteItemId[];
  page2Items: OrbRemoteItemId[];
  onSelectItem: (id: OrbRemoteItemId) => void;
  onClose: () => void;
}

const DEFAULT_BTN_SIZE = 58;
const MIN_GAP = 12;

function RemoteIcon({ id }: { id: OrbRemoteItemId }) {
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
    // Facing left (screen center is around 180 deg).
    if (yRatio < 0.28) {
      startDeg = 92;
      endDeg = 180;
    } else if (yRatio > 0.7) {
      startDeg = 180;
      endDeg = 268;
    } else {
      startDeg = 102;
      endDeg = 258;
    }
  } else {
    // Facing right (screen center is around 0 deg).
    if (yRatio < 0.28) {
      startDeg = 0;
      endDeg = 88;
    } else if (yRatio > 0.7) {
      startDeg = -88;
      endDeg = 0;
    } else {
      startDeg = -78;
      endDeg = 78;
    }
  }

  const arcSpanRad = ((Math.abs(endDeg - startDeg) || 90) * Math.PI) / 180;
  const requiredStep = buttonSize + MIN_GAP;
  const minRadiusBySpacing = count > 1 ? ((count - 1) * requiredStep) / arcSpanRad : 94;
  const minRadiusByOrb = orbDiameter / 2 + buttonSize / 2 + 26;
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
    Math.min(Math.max(140, maxHorizRadius), Math.max(150, maxVertRadius))
  );
  const radius = Math.min(Math.max(minRadiusBySpacing, minRadiusByOrb), maxRadius);

  const out: Array<{ left: number; top: number }> = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const deg = startDeg + (endDeg - startDeg) * t;
    const rad = (deg * Math.PI) / 180;
    const cx = orbCenterX + Math.cos(rad) * radius;
    const cy = orbCenterY + Math.sin(rad) * radius;
    const left = Math.round(Math.min(Math.max(8, cx - buttonSize / 2), Math.max(8, viewportW - buttonSize - 8)));
    const top = Math.round(Math.min(Math.max(8, cy - buttonSize / 2), Math.max(8, viewportH - buttonSize - 24)));
    out.push({ left, top });
  }
  return out;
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
  page1Items,
  page2Items,
  onSelectItem,
  onClose,
}: Props) {
  const [page, setPage] = useState<0 | 1>(0);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  if (!open) return null;

  const hasPage2 = page2Items.length > 0;
  const activePage: 0 | 1 = page === 1 && hasPage2 ? 1 : 0;
  const items = activePage === 0 ? page1Items : page2Items;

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

  function onRingKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowLeft") {
      const buttons = [...(backdropRef.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [])];
      if (buttons.length === 0) return;
      e.preventDefault();
      const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const delta = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
      const next = idx === -1 ? (delta > 0 ? 0 : buttons.length - 1) : (idx + delta + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
  }

  const pagerLeft = Math.round(
    Math.min(
      Math.max(8, side === "right" ? orbX - 68 : orbX + orbDiameter + 12),
      Math.max(8, viewportW - 64)
    )
  );
  const pagerTop = Math.round(
    Math.min(Math.max(8, orbY + orbDiameter / 2 - 18), Math.max(8, viewportH - 44))
  );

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
          setPage((p) => (p === 0 ? 1 : 0));
        }
      }}
    >
      {items.map((id, index) => {
        const def = REMOTE_ITEM_DEFS[id];
        const pos = coords[index] ?? { left: 16, top: 16 };
        return (
          <button
            key={id}
            type="button"
            className="pg-orb-ring-btn clickable"
            style={{ left: pos.left, top: pos.top }}
            aria-label={def.ariaLabel}
            onClick={(e) => {
              e.stopPropagation();
              onSelectItem(id);
            }}
          >
            <span className="pg-orb-ring-icon">
              <RemoteIcon id={id} />
            </span>
            <span className="pg-orb-ring-label">{def.label}</span>
          </button>
        );
      })}

      {hasPage2 && (
        <button
          type="button"
          className="pg-orb-page-btn clickable"
          style={{ left: pagerLeft, top: pagerTop }}
          aria-label={activePage === 0 ? "Show ring page 2" : "Show ring page 1"}
          onClick={(e) => {
            e.stopPropagation();
            setPage((p) => (p === 0 ? 1 : 0));
          }}
        >
          {activePage + 1}/2
        </button>
      )}
    </div>
  );
}

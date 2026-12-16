import { useCallback, useEffect, useRef, useState } from "react";
import {
  ALL_REMOTE_ITEM_IDS,
  DEFAULT_REMOTE_ITEMS,
  updateOrbPrefs,
  useOrbPrefs,
  type OrbRemoteItemId,
} from "./orbPrefs";
import { getMiddleFocusIndex, getVisibleRingItems, OrbToolIcon } from "./OrbRemoteRing";
import { REMOTE_ITEM_DEFS } from "./remoteItems";
import { showToast } from "../ui";

interface DragState {
  id: OrbRemoteItemId;
}

interface DropPreview {
  index: number;
}

function DragGripIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="5.5" cy="3.5" r="1.3" />
      <circle cx="10.5" cy="3.5" r="1.3" />
      <circle cx="5.5" cy="8" r="1.3" />
      <circle cx="10.5" cy="8" r="1.3" />
      <circle cx="5.5" cy="12.5" r="1.3" />
      <circle cx="10.5" cy="12.5" r="1.3" />
    </svg>
  );
}

interface OrbRingEditorProps {
  embedded?: boolean;
}

export default function OrbRingEditor({ embedded = false }: OrbRingEditorProps) {
  const prefs = useOrbPrefs();
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropPreview, setDropPreview] = useState<DropPreview | null>(null);

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const dragRef = useRef<DragState | null>(null);
  const dropPreviewRef = useRef<DropPreview | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const moveItemToIndex = useCallback((id: OrbRemoteItemId, targetIndex: number) => {
    const cur = prefsRef.current.remoteItems;
    const oldIdx = cur.indexOf(id);
    if (oldIdx === -1) return;
    const next = cur.filter((x) => x !== id);
    const clamped = Math.max(0, Math.min(targetIndex, next.length));
    if (clamped === oldIdx) return;
    next.splice(clamped, 0, id);
    updateOrbPrefs({ remoteItems: next });
  }, []);

  const applyRingDrop = useCallback((id: OrbRemoteItemId, rawIndex: number) => {
    const cur = prefsRef.current.remoteItems;
    const oldIdx = cur.indexOf(id);
    const next = cur.filter((x) => x !== id);
    let insertAt = Math.max(0, Math.min(rawIndex, next.length));
    if (oldIdx !== -1 && oldIdx < rawIndex) {
      insertAt = Math.max(0, Math.min(rawIndex - 1, next.length));
    }
    next.splice(insertAt, 0, id);
    updateOrbPrefs({ remoteItems: next });
  }, []);

  const addRingAction = (id: OrbRemoteItemId) => {
    if (prefs.remoteItems.includes(id)) return;
    updateOrbPrefs({ remoteItems: [...prefs.remoteItems, id] });
  };

  const removeRingAction = (id: OrbRemoteItemId) => {
    if (prefs.remoteItems.length <= 1) return;
    updateOrbPrefs({ remoteItems: prefs.remoteItems.filter((x) => x !== id) });
  };

  const computeDropTarget = useCallback((clientX: number, clientY: number): DropPreview | null => {
    const containerEl = listRef.current;
    if (!containerEl) return null;
    const rect = containerEl.getBoundingClientRect();
    const near =
      clientX >= rect.left - 24 &&
      clientX <= rect.right + 24 &&
      clientY >= rect.top - 48 &&
      clientY <= rect.bottom + 48;
    if (!near) return null;

    const slots = [...containerEl.querySelectorAll<HTMLElement>("[data-drop-slot]")];
    let insertIndex = slots.length;
    for (let i = 0; i < slots.length; i++) {
      const r = slots[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) {
        insertIndex = i;
        break;
      }
    }
    return { index: insertIndex };
  }, []);

  useEffect(() => {
    if (!dragState) return;
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      const next = computeDropTarget(e.clientX, e.clientY);
      dropPreviewRef.current = next;
      setDropPreview(next);
    };
    const finish = () => {
      const active = dragRef.current;
      const target = dropPreviewRef.current;
      dragRef.current = null;
      dropPreviewRef.current = null;
      setDragState(null);
      setDropPreview(null);
      if (!active || !target) return;
      applyRingDrop(active.id, target.index);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [dragState, computeDropTarget, applyRingDrop]);

  const startDrag = (e: React.PointerEvent<HTMLButtonElement>, id: OrbRemoteItemId) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore synthetic pointer capture errors */
    }
    const nextDrag: DragState = { id };
    dragRef.current = nextDrag;
    const initialTarget: DropPreview = {
      index: prefs.remoteItems.indexOf(id),
    };
    dropPreviewRef.current = initialTarget;
    setDragState(nextDrag);
    setDropPreview(initialTarget);
  };

  const handleRingKeyReorder = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
    id: OrbRemoteItemId,
  ) => {
    if (e.key === "ArrowUp" && index > 0) {
      e.preventDefault();
      applyRingDrop(id, index - 1);
    } else if (e.key === "ArrowDown" && index < prefs.remoteItems.length - 1) {
      e.preventDefault();
      applyRingDrop(id, index + 2);
    }
  };

  const availableRingActions = ALL_REMOTE_ITEM_IDS.filter(
    (id) => !prefs.remoteItems.includes(id),
  );
  const visibleRingItems = getVisibleRingItems(prefs.remoteItems, 0);
  const visibleSet = new Set(visibleRingItems);
  const middleFocusId = visibleRingItems[getMiddleFocusIndex(visibleRingItems.length)];
  const isDefaultRing =
    prefs.remoteItems.length === DEFAULT_REMOTE_ITEMS.length &&
    prefs.remoteItems.every((id, idx) => id === DEFAULT_REMOTE_ITEMS[idx]);

  const wrapperClass = embedded
    ? "pg-orb-ring-settings"
    : "card pg-orb-ring-card";

  return (
    <div className={wrapperClass} data-testid="orb-ring-editor">
      <div className="pg-orb-static-settings-head">
        <div>
          {embedded ? (
            <strong style={{ display: "block", fontSize: 14 }}>
              Orb ring menu ({prefs.remoteItems.length})
            </strong>
          ) : (
            <h2 style={{ margin: 0, fontSize: 16 }}>
              Orb ring menu ({prefs.remoteItems.length})
            </h2>
          )}
          <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--color-text-muted)" }}>
            Choose which actions open around the Orb and set what comes first or last. The first 6 show <strong>On the ring</strong> (<strong>Middle focus</strong> runs on Execute); the rest are <strong>Reached with Forward / Back</strong>.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-small clickable"
          onClick={() => {
            updateOrbPrefs({ remoteItems: [...DEFAULT_REMOTE_ITEMS] });
            showToast("Orb ring defaults restored.", "info");
          }}
        >
          Reset ring defaults
        </button>
      </div>

      <ul
        ref={listRef}
        className={`pg-orb-settings-list pg-customize-dropzone${
          dropPreview ? " pg-customize-dropzone-active" : ""
        }`}
        data-drop-container="ring"
        aria-label="Active remote ring actions"
      >
        {prefs.remoteItems.map((id, idx) => {
          const def = REMOTE_ITEM_DEFS[id];
          const isDragging = dragState?.id === id;
          const isOnRing = visibleSet.has(id);
          const isMiddle = id === middleFocusId;
          const showIndicatorBefore = dropPreview?.index === idx;
          const isFirst = idx === 0;
          const isLast = idx === prefs.remoteItems.length - 1;

          return (
            <li
              key={`ring-${id}`}
              data-drop-slot={id}
              data-ring-location={isOnRing ? "visible" : "overflow"}
              className={`pg-orb-settings-row pg-customize-slot-row pg-orb-ring-row${
                isDragging ? " pg-customize-slot-dragging" : ""
              }${showIndicatorBefore ? " pg-customize-drop-before" : ""}`}
            >
              <div className="pg-customize-slot-main">
                <button
                  type="button"
                  className="pg-customize-drag-handle clickable"
                  aria-label={`Drag ${def.label}`}
                  title="Drag to reorder (or press Arrow Up / Arrow Down)"
                  onPointerDown={(e) => startDrag(e, id)}
                  onKeyDown={(e) => handleRingKeyReorder(e, idx, id)}
                >
                  <DragGripIcon />
                </button>
                <span className="pg-orb-static-slot-num" aria-hidden="true">
                  {idx + 1}
                </span>
                <span className="pg-orb-static-slot-icon" aria-hidden="true">
                  <OrbToolIcon id={id} size={16} />
                </span>
                <span className="pg-customize-slot-label">{def.label}</span>
                <span
                  className={
                    isOnRing
                      ? "pg-orb-ring-status-tag pg-orb-ring-status-visible"
                      : "pg-orb-ring-status-tag pg-orb-ring-status-overflow"
                  }
                >
                  {isOnRing ? "On the ring" : "Reached with Forward / Back"}
                </span>
                {isMiddle && <span className="pg-customize-focus-tag">Middle focus</span>}
              </div>
              <div className="pg-orb-ring-row-actions">
                <button
                  type="button"
                  className="btn-secondary btn-small clickable pg-orb-static-icon-btn"
                  disabled={isFirst}
                  aria-label={`Move ${def.label} up`}
                  title="Move up"
                  onClick={() => moveItemToIndex(id, idx - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable pg-orb-static-icon-btn"
                  disabled={isLast}
                  aria-label={`Move ${def.label} down`}
                  title="Move down"
                  onClick={() => moveItemToIndex(id, idx + 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={isFirst}
                  aria-label={`Move ${def.label} to first`}
                  title="Move to first"
                  onClick={() => moveItemToIndex(id, 0)}
                >
                  First
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={isLast}
                  aria-label={`Move ${def.label} to last`}
                  title="Move to last"
                  onClick={() => moveItemToIndex(id, prefs.remoteItems.length - 1)}
                >
                  Last
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={prefs.remoteItems.length <= 1}
                  aria-label={`Remove ${def.label}`}
                  onClick={() => removeRingAction(id)}
                >
                  − Remove
                </button>
              </div>
            </li>
          );
        })}
        {dropPreview && dropPreview.index >= prefs.remoteItems.length && (
          <li className="pg-customize-drop-end" aria-hidden="true" />
        )}
      </ul>

      <div className="pg-orb-static-pool">
        <span className="pg-orb-static-pool-label">
          Available actions ({availableRingActions.length})
        </span>
        {availableRingActions.length === 0 ? (
          <p style={{ margin: 0, fontSize: 12.5, color: "var(--color-text-muted)" }}>
            All ring actions are active in the Orb ring. Remove an action above to move it here.
          </p>
        ) : (
          <div className="btn-row pg-orb-static-pool-chips" role="list" aria-label="Available ring actions">
            {availableRingActions.map((id) => {
              const def = REMOTE_ITEM_DEFS[id];
              return (
                <button
                  key={`pool-${id}`}
                  type="button"
                  className="chip clickable pg-orb-static-add-chip"
                  aria-label={`Add ${def.label}`}
                  onClick={() => addRingAction(id)}
                >
                  <OrbToolIcon id={id} size={14} />
                  <span>+ Add {def.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

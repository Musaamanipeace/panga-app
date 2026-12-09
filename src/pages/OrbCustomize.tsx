import { useCallback, useEffect, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  ALL_REMOTE_ITEM_IDS,
  ALL_TYPING_ASSISTANT_IDS,
  DEFAULT_REMOTE_ITEMS,
  DEFAULT_TYPING_ASSISTANT_ITEMS,
  resetOrbPosition,
  updateOrbPrefs,
  useOrbPrefs,
  type OrbRemoteItemId,
  type TypingAssistantItemId,
} from "../components/orb/orbPrefs";
import { getMiddleFocusIndex, MAX_VISIBLE_RING_ITEMS } from "../components/orb/OrbRemoteRing";
import { REMOTE_ITEM_DEFS, TYPING_ITEM_DEFS } from "../components/orb/remoteItems";
import { startScreenLinkExtraction, useRouteReference } from "../data/routeLinkExtractor";
import ScreenLinkExtractOverlay from "../components/ScreenLinkExtractOverlay";
import { showToast } from "../components/ui";

type DropContainerId = "ring" | "typing";

interface DragState {
  kind: "ring" | "typing";
  id: string;
  sourceContainer: DropContainerId;
}

interface DropPreview {
  container: DropContainerId;
  index: number;
}

function useSafeNavigate(): (to: string | number) => void {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return (to) => {
      if (typeof to === "string") window.location.assign(to);
    };
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const nav = useNavigate();
  return (to) => {
    if (typeof to === "number") nav(to);
    else nav(to);
  };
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

export default function OrbCustomize() {
  const prefs = useOrbPrefs();
  const navigate = useSafeNavigate();
  useRouteReference("page:customize", {
    token: "[[ref:customize:orb|Customize Orb]]",
    label: "Customize Orb",
    route: "/customize",
  });

  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropPreview, setDropPreview] = useState<DropPreview | null>(null);

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const dragRef = useRef<DragState | null>(null);
  const dropPreviewRef = useRef<DropPreview | null>(null);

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

  const applyTypingDrop = useCallback((id: TypingAssistantItemId, rawIndex: number) => {
    const cur = prefsRef.current.typingAssistantItems;
    const oldIdx = cur.indexOf(id);
    const next = cur.filter((x) => x !== id);
    let insertAt = Math.max(0, Math.min(rawIndex, next.length));
    if (oldIdx !== -1 && oldIdx < rawIndex) {
      insertAt = Math.max(0, Math.min(rawIndex - 1, next.length));
    }
    next.splice(insertAt, 0, id);
    updateOrbPrefs({ typingAssistantItems: next });
  }, []);

  const addRingAction = (id: OrbRemoteItemId) => {
    if (prefs.remoteItems.includes(id)) return;
    updateOrbPrefs({ remoteItems: [...prefs.remoteItems, id] });
  };

  const removeRingAction = (id: OrbRemoteItemId) => {
    if (prefs.remoteItems.length <= 1) return;
    updateOrbPrefs({ remoteItems: prefs.remoteItems.filter((x) => x !== id) });
  };

  const addTypingTool = (id: TypingAssistantItemId) => {
    if (prefs.typingAssistantItems.includes(id)) return;
    updateOrbPrefs({ typingAssistantItems: [...prefs.typingAssistantItems, id] });
  };

  const removeTypingTool = (id: TypingAssistantItemId) => {
    updateOrbPrefs({
      typingAssistantItems: prefs.typingAssistantItems.filter((x) => x !== id),
    });
  };

  const computeDropTarget = useCallback(
    (kind: "ring" | "typing", clientX: number, clientY: number): DropPreview | null => {
      const containerId: DropContainerId = kind === "ring" ? "ring" : "typing";
      const containerEl = document.querySelector<HTMLElement>(
        `[data-drop-container="${containerId}"]`,
      );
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
      return { container: containerId, index: insertIndex };
    },
    [],
  );

  useEffect(() => {
    if (!dragState) return;
    const onMove = (e: PointerEvent) => {
      const active = dragRef.current;
      if (!active) return;
      const next = computeDropTarget(active.kind, e.clientX, e.clientY);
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
      if (active.kind === "ring" && target.container === "ring") {
        applyRingDrop(active.id as OrbRemoteItemId, target.index);
      } else if (active.kind === "typing" && target.container === "typing") {
        applyTypingDrop(active.id as TypingAssistantItemId, target.index);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [dragState, computeDropTarget, applyRingDrop, applyTypingDrop]);

  useEffect(() => {
    const onAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "customize") return;
      if (detail.action === "reset_ring") {
        updateOrbPrefs({ remoteItems: [...DEFAULT_REMOTE_ITEMS] });
        showToast("Orb ring layout reset.", "success");
      } else if (detail.action === "reset_typing") {
        updateOrbPrefs({ typingAssistantItems: [...DEFAULT_TYPING_ASSISTANT_ITEMS] });
        showToast("Typing assistant layout reset.", "success");
      } else if (detail.action === "reset_position") {
        resetOrbPosition();
        showToast("Orb position reset.", "info");
      } else if (detail.action === "close") {
        navigate("/home");
      }
    };
    window.addEventListener("panga-context-action", onAction);
    return () => window.removeEventListener("panga-context-action", onAction);
  }, [navigate]);

  const startDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    kind: "ring" | "typing",
    id: string,
    sourceContainer: DropContainerId,
  ) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore synthetic pointer capture errors */
    }
    const nextDrag: DragState = { kind, id, sourceContainer };
    dragRef.current = nextDrag;
    const initialTarget: DropPreview = {
      container: sourceContainer,
      index:
        sourceContainer === "ring"
          ? prefs.remoteItems.indexOf(id as OrbRemoteItemId)
          : prefs.typingAssistantItems.indexOf(id as TypingAssistantItemId),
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

  const handleTypingKeyReorder = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
    id: TypingAssistantItemId,
  ) => {
    if (e.key === "ArrowUp" && index > 0) {
      e.preventDefault();
      applyTypingDrop(id, index - 1);
    } else if (e.key === "ArrowDown" && index < prefs.typingAssistantItems.length - 1) {
      e.preventDefault();
      applyTypingDrop(id, index + 2);
    }
  };

  const availableRingActions = ALL_REMOTE_ITEM_IDS.filter(
    (id) => !prefs.remoteItems.includes(id),
  );
  const availableTypingTools = ALL_TYPING_ASSISTANT_IDS.filter(
    (id) => !prefs.typingAssistantItems.includes(id),
  );

  const initialFocusIdx = getMiddleFocusIndex(
    Math.min(prefs.remoteItems.length, MAX_VISIBLE_RING_ITEMS),
  );

  return (
    <div className="page pg-home" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <header className="pa-top-header">
        <div className="pa-title-block">
          <h1>Customize Orb</h1>
          <p>
            Drag handles to reorder Orb ring actions (up to 6 show around the arc at once; step Forward and Back beside the Orb to cycle all active actions), and choose which typing tools appear around the Orb.
          </p>
        </div>
        <div className="pa-top-header-actions">
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => startScreenLinkExtraction()}
          >
            Extract link to clipboard
          </button>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => navigate("/home")}
          >
            Back home
          </button>
        </div>
      </header>

      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16 }}>Remote ring actions ({prefs.remoteItems.length})</h2>
            <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--color-text-muted)" }}>
              Drag items to set the ring sequence or use Add / Remove. The highlighted middle slot starts in green focus for thumb Execute.
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => {
              updateOrbPrefs({ remoteItems: [...DEFAULT_REMOTE_ITEMS] });
              showToast("Orb ring defaults restored.", "success");
            }}
          >
            Reset ring defaults
          </button>
        </div>

        <ul
          className={`pg-orb-settings-list pg-customize-dropzone${
            dropPreview?.container === "ring" ? " pg-customize-dropzone-active" : ""
          }`}
          data-drop-container="ring"
          aria-label="Active remote ring actions"
        >
          {prefs.remoteItems.map((id, idx) => {
            const isDragging = dragState?.kind === "ring" && dragState.id === id;
            const isMiddle = idx === initialFocusIdx;
            const showIndicatorBefore =
              dropPreview?.container === "ring" && dropPreview.index === idx;
            return (
              <li
                key={`ring-${id}`}
                data-drop-slot={id}
                className={`pg-orb-settings-row pg-customize-slot-row${
                  isDragging ? " pg-customize-slot-dragging" : ""
                }${showIndicatorBefore ? " pg-customize-drop-before" : ""}`}
              >
                <div className="pg-customize-slot-main">
                  <button
                    type="button"
                    className="pg-customize-drag-handle clickable"
                    aria-label={`Drag ${REMOTE_ITEM_DEFS[id].label}`}
                    title="Drag to reorder (or press Arrow Up / Arrow Down)"
                    onPointerDown={(e) => startDrag(e, "ring", id, "ring")}
                    onKeyDown={(e) => handleRingKeyReorder(e, idx, id)}
                  >
                    <DragGripIcon />
                  </button>
                  <span className="pa-state-label">Slot {idx + 1}</span>
                  <span className="pg-customize-slot-label">{REMOTE_ITEM_DEFS[id].label}</span>
                  {isMiddle && <span className="pg-customize-focus-tag">Middle focus</span>}
                </div>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={prefs.remoteItems.length <= 1}
                  aria-label={`Remove ${REMOTE_ITEM_DEFS[id].label}`}
                  onClick={() => removeRingAction(id)}
                >
                  − Remove
                </button>
              </li>
            );
          })}
          {dropPreview?.container === "ring" && dropPreview.index >= prefs.remoteItems.length && (
            <li className="pg-customize-drop-end" aria-hidden="true" />
          )}
        </ul>

        <div className="pg-customize-pool">
          <strong style={{ display: "block", fontSize: 13, marginBottom: 6 }}>
            Available actions ({availableRingActions.length})
          </strong>
          {availableRingActions.length === 0 ? (
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--color-text-muted)" }}>
              All ring actions are active in the Orb ring. Remove an action above to move it here.
            </p>
          ) : (
            <ul className="pg-orb-settings-list" aria-label="Available ring actions">
              {availableRingActions.map((id) => (
                <li key={`pool-${id}`} className="pg-orb-settings-row">
                  <span className="pg-customize-slot-label">{REMOTE_ITEM_DEFS[id].label}</span>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    aria-label={`Add ${REMOTE_ITEM_DEFS[id].label}`}
                    onClick={() => addRingAction(id)}
                  >
                    + Add
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16 }}>Type assist bar tools</h2>
            <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--color-text-muted)" }}>
              Save and Close sit directly on the horizontal Type assist bar alongside your chosen cursor and edit tools. Drag to reorder or use Add / Remove below:
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => {
              updateOrbPrefs({ typingAssistantItems: [...DEFAULT_TYPING_ASSISTANT_ITEMS] });
              showToast("Typing assistant defaults restored.", "success");
            }}
          >
            Reset typing defaults
          </button>
        </div>

        <ul
          className={`pg-orb-settings-list pg-customize-dropzone${
            dropPreview?.container === "typing" ? " pg-customize-dropzone-active" : ""
          }`}
          data-drop-container="typing"
          aria-label="Active typing assistant tools"
        >
          {prefs.typingAssistantItems.map((id, idx) => {
            const isDragging = dragState?.kind === "typing" && dragState.id === id;
            const showIndicatorBefore =
              dropPreview?.container === "typing" && dropPreview.index === idx;
            return (
              <li
                key={`active-typing-${id}`}
                data-drop-slot={id}
                className={`pg-orb-settings-row pg-customize-slot-row${
                  isDragging ? " pg-customize-slot-dragging" : ""
                }${showIndicatorBefore ? " pg-customize-drop-before" : ""}`}
              >
                <div className="pg-customize-slot-main">
                  <button
                    type="button"
                    className="pg-customize-drag-handle clickable"
                    aria-label={`Drag ${TYPING_ITEM_DEFS[id].label}`}
                    title="Drag to reorder (or press Arrow Up / Arrow Down)"
                    onPointerDown={(e) => startDrag(e, "typing", id, "typing")}
                    onKeyDown={(e) => handleTypingKeyReorder(e, idx, id)}
                  >
                    <DragGripIcon />
                  </button>
                  <span className="pg-customize-slot-label">
                    <strong>{TYPING_ITEM_DEFS[id].label}</strong>{" "}
                    <span style={{ color: "var(--color-text-muted)" }}>
                      ({TYPING_ITEM_DEFS[id].shortLabel})
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  aria-label={`Remove ${TYPING_ITEM_DEFS[id].label}`}
                  onClick={() => removeTypingTool(id)}
                >
                  − Remove
                </button>
              </li>
            );
          })}
          {prefs.typingAssistantItems.length === 0 && (
            <li className="pg-customize-empty-drop">
              No extra typing tools active. Add any tool below.
            </li>
          )}
          {dropPreview?.container === "typing" &&
            dropPreview.index >= prefs.typingAssistantItems.length && (
              <li className="pg-customize-drop-end" aria-hidden="true" />
            )}
        </ul>

        {availableTypingTools.length > 0 && (
          <div className="pg-customize-pool">
            <strong style={{ display: "block", fontSize: 13, marginBottom: 6 }}>
              Available typing tools ({availableTypingTools.length})
            </strong>
            <ul className="pg-orb-settings-list" aria-label="Available typing assistant tools">
              {availableTypingTools.map((id) => (
                <li key={`off-typing-${id}`} className="pg-orb-settings-row">
                  <span className="pg-customize-slot-label">
                    {TYPING_ITEM_DEFS[id].label}{" "}
                    <span style={{ color: "var(--color-text-muted)" }}>
                      ({TYPING_ITEM_DEFS[id].shortLabel})
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    aria-label={`Add ${TYPING_ITEM_DEFS[id].label}`}
                    onClick={() => addTypingTool(id)}
                  >
                    + Add
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <ScreenLinkExtractOverlay />
    </div>
  );
}

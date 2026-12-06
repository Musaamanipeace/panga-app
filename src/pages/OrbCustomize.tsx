import { useCallback, useEffect, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  ALL_REMOTE_ITEM_IDS,
  ALL_TYPING_ASSISTANT_IDS,
  DEFAULT_REMOTE_PAGE_1,
  DEFAULT_REMOTE_PAGE_2,
  DEFAULT_TYPING_ASSISTANT_ITEMS,
  resetOrbPosition,
  updateOrbPrefs,
  useOrbPrefs,
  type OrbRemoteItemId,
  type TypingAssistantItemId,
} from "../components/orb/orbPrefs";
import { getMiddleFocusIndex } from "../components/orb/OrbRemoteRing";
import { REMOTE_ITEM_DEFS, TYPING_ITEM_DEFS } from "../components/orb/remoteItems";
import { showToast } from "../components/ui";

type RingContainerId = "page1" | "page2";
type DropContainerId = RingContainerId | "typing";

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

  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropPreview, setDropPreview] = useState<DropPreview | null>(null);

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const dragRef = useRef<DragState | null>(null);
  const dropPreviewRef = useRef<DropPreview | null>(null);

  const applyRingDrop = useCallback(
    (id: OrbRemoteItemId, targetPage: RingContainerId, rawIndex: number) => {
      const cur = prefsRef.current;
      const p1 = cur.remoteItems.filter((x) => x !== id);
      const p2 = cur.remotePage2Items.filter((x) => x !== id);

      if (targetPage === "page2" && cur.remoteItems.includes(id) && cur.remoteItems.length <= 1) {
        showToast("Page 1 must keep at least 1 action.", "info");
        return;
      }

      if (targetPage === "page1") {
        const wasOnP1 = cur.remoteItems.indexOf(id);
        let insertAt = Math.max(0, Math.min(rawIndex, p1.length));
        if (wasOnP1 !== -1 && wasOnP1 < rawIndex) {
          insertAt = Math.max(0, Math.min(rawIndex - 1, p1.length));
        }
        p1.splice(insertAt, 0, id);
        updateOrbPrefs({ remoteItems: p1, remotePage2Items: p2 });
      } else {
        const wasOnP2 = cur.remotePage2Items.indexOf(id);
        let insertAt = Math.max(0, Math.min(rawIndex, p2.length));
        if (wasOnP2 !== -1 && wasOnP2 < rawIndex) {
          insertAt = Math.max(0, Math.min(rawIndex - 1, p2.length));
        }
        p2.splice(insertAt, 0, id);
        updateOrbPrefs({ remoteItems: p1, remotePage2Items: p2 });
      }
    },
    [],
  );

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

  const addRingAction = (id: OrbRemoteItemId, page: RingContainerId) => {
    const p1 = prefs.remoteItems.filter((x) => x !== id);
    const p2 = prefs.remotePage2Items.filter((x) => x !== id);
    if (page === "page1") {
      updateOrbPrefs({ remoteItems: [...p1, id], remotePage2Items: p2 });
    } else {
      updateOrbPrefs({ remoteItems: p1, remotePage2Items: [...p2, id] });
    }
  };

  const removeRingAction = (id: OrbRemoteItemId, page: RingContainerId) => {
    if (page === "page1") {
      if (prefs.remoteItems.length <= 1) return;
      updateOrbPrefs({ remoteItems: prefs.remoteItems.filter((x) => x !== id) });
    } else {
      updateOrbPrefs({ remotePage2Items: prefs.remotePage2Items.filter((x) => x !== id) });
    }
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
      const containerIds: DropContainerId[] =
        kind === "ring" ? ["page1", "page2"] : ["typing"];

      let bestContainer: DropContainerId | null = null;
      let bestDist = Infinity;

      for (const cid of containerIds) {
        const el = document.querySelector<HTMLElement>(`[data-drop-container="${cid}"]`);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (
          clientX >= rect.left - 16 &&
          clientX <= rect.right + 16 &&
          clientY >= rect.top - 16 &&
          clientY <= rect.bottom + 16
        ) {
          bestContainer = cid;
          break;
        }
        const dy = clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
        const dx = clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
        const dist = Math.hypot(dx, dy);
        if (dist < bestDist && dist < 80) {
          bestDist = dist;
          bestContainer = cid;
        }
      }

      if (!bestContainer) return null;
      const containerEl = document.querySelector<HTMLElement>(
        `[data-drop-container="${bestContainer}"]`,
      );
      if (!containerEl) return null;
      const slots = [...containerEl.querySelectorAll<HTMLElement>("[data-drop-slot]")];
      let insertIndex = slots.length;
      for (let i = 0; i < slots.length; i++) {
        const r = slots[i].getBoundingClientRect();
        if (clientY < r.top + r.height / 2) {
          insertIndex = i;
          break;
        }
      }
      return { container: bestContainer, index: insertIndex };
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
      if (active.kind === "ring" && (target.container === "page1" || target.container === "page2")) {
        applyRingDrop(active.id as OrbRemoteItemId, target.container, target.index);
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
        updateOrbPrefs({
          remoteItems: [...DEFAULT_REMOTE_PAGE_1],
          remotePage2Items: [...DEFAULT_REMOTE_PAGE_2],
        });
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
        sourceContainer === "page1"
          ? prefs.remoteItems.indexOf(id as OrbRemoteItemId)
          : sourceContainer === "page2"
            ? prefs.remotePage2Items.indexOf(id as OrbRemoteItemId)
            : prefs.typingAssistantItems.indexOf(id as TypingAssistantItemId),
    };
    dropPreviewRef.current = initialTarget;
    setDragState(nextDrag);
    setDropPreview(initialTarget);
  };

  const handleRingKeyReorder = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    page: RingContainerId,
    index: number,
    id: OrbRemoteItemId,
  ) => {
    const list = page === "page1" ? prefs.remoteItems : prefs.remotePage2Items;
    if (e.key === "ArrowUp" && index > 0) {
      e.preventDefault();
      applyRingDrop(id, page, index - 1);
    } else if (e.key === "ArrowDown" && index < list.length - 1) {
      e.preventDefault();
      applyRingDrop(id, page, index + 2);
    } else if (e.key === "ArrowRight" && page === "page1") {
      e.preventDefault();
      applyRingDrop(id, "page2", prefs.remotePage2Items.length);
    } else if (e.key === "ArrowLeft" && page === "page2") {
      e.preventDefault();
      applyRingDrop(id, "page1", prefs.remoteItems.length);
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
    (id) => !prefs.remoteItems.includes(id) && !prefs.remotePage2Items.includes(id),
  );
  const availableTypingTools = ALL_TYPING_ASSISTANT_IDS.filter(
    (id) => !prefs.typingAssistantItems.includes(id),
  );

  const p1FocusIdx = getMiddleFocusIndex(prefs.remoteItems.length);
  const p2FocusIdx = getMiddleFocusIndex(prefs.remotePage2Items.length);

  return (
    <div className="page pg-home" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <header className="pa-top-header">
        <div className="pa-title-block">
          <h1>Customize Orb</h1>
          <p>
            Drag handles to reorder actions or move them between Page 1 and Page 2, and pick which typing tools appear around the Orb.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-small clickable"
          onClick={() => navigate("/home")}
        >
          Back home
        </button>
      </header>

      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16 }}>Remote ring slots</h2>
            <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--color-text-muted)" }}>
              Drag items across Page 1 and Page 2, or use Add / Remove. The middle slot receives thumb focus by default.
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => {
              updateOrbPrefs({
                remoteItems: [...DEFAULT_REMOTE_PAGE_1],
                remotePage2Items: [...DEFAULT_REMOTE_PAGE_2],
              });
              showToast("Orb ring defaults restored.", "success");
            }}
          >
            Reset ring defaults
          </button>
        </div>

        <div className="pg-customize-columns">
          <div className="pg-customize-group">
            <strong style={{ display: "block", fontSize: 13, marginBottom: 6 }}>
              Page 1 ({prefs.remoteItems.length})
            </strong>
            <ul
              className={`pg-orb-settings-list pg-customize-dropzone${
                dropPreview?.container === "page1" ? " pg-customize-dropzone-active" : ""
              }`}
              data-drop-container="page1"
              aria-label="Page 1 remote ring slots"
            >
              {prefs.remoteItems.map((id, idx) => {
                const isDragging = dragState?.kind === "ring" && dragState.id === id;
                const isMiddle = idx === p1FocusIdx;
                const showIndicatorBefore =
                  dropPreview?.container === "page1" && dropPreview.index === idx;
                return (
                  <li
                    key={`p1-${id}`}
                    data-drop-slot={id}
                    className={`pg-orb-settings-row pg-customize-slot-row${
                      isDragging ? " pg-customize-slot-dragging" : ""
                    }${showIndicatorBefore ? " pg-customize-drop-before" : ""}`}
                  >
                    <div className="pg-customize-slot-main">
                      <button
                        type="button"
                        className="pg-customize-drag-handle clickable"
                        aria-label={`Drag ${REMOTE_ITEM_DEFS[id].label} on Page 1`}
                        title="Drag to reorder or move between pages (or press Arrow keys)"
                        onPointerDown={(e) => startDrag(e, "ring", id, "page1")}
                        onKeyDown={(e) => handleRingKeyReorder(e, "page1", idx, id)}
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
                      aria-label={`Remove ${REMOTE_ITEM_DEFS[id].label} from Page 1`}
                      onClick={() => removeRingAction(id, "page1")}
                    >
                      − Remove
                    </button>
                  </li>
                );
              })}
              {dropPreview?.container === "page1" && dropPreview.index >= prefs.remoteItems.length && (
                <li className="pg-customize-drop-end" aria-hidden="true" />
              )}
            </ul>
          </div>

          <div className="pg-customize-group">
            <strong style={{ display: "block", fontSize: 13, marginBottom: 6 }}>
              Page 2 ({prefs.remotePage2Items.length})
            </strong>
            <ul
              className={`pg-orb-settings-list pg-customize-dropzone${
                dropPreview?.container === "page2" ? " pg-customize-dropzone-active" : ""
              }`}
              data-drop-container="page2"
              aria-label="Page 2 remote ring slots"
            >
              {prefs.remotePage2Items.map((id, idx) => {
                const isDragging = dragState?.kind === "ring" && dragState.id === id;
                const isMiddle = idx === p2FocusIdx;
                const showIndicatorBefore =
                  dropPreview?.container === "page2" && dropPreview.index === idx;
                return (
                  <li
                    key={`p2-${id}`}
                    data-drop-slot={id}
                    className={`pg-orb-settings-row pg-customize-slot-row${
                      isDragging ? " pg-customize-slot-dragging" : ""
                    }${showIndicatorBefore ? " pg-customize-drop-before" : ""}`}
                  >
                    <div className="pg-customize-slot-main">
                      <button
                        type="button"
                        className="pg-customize-drag-handle clickable"
                        aria-label={`Drag ${REMOTE_ITEM_DEFS[id].label} on Page 2`}
                        title="Drag to reorder or move between pages (or press Arrow keys)"
                        onPointerDown={(e) => startDrag(e, "ring", id, "page2")}
                        onKeyDown={(e) => handleRingKeyReorder(e, "page2", idx, id)}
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
                      aria-label={`Remove ${REMOTE_ITEM_DEFS[id].label} from Page 2`}
                      onClick={() => removeRingAction(id, "page2")}
                    >
                      − Remove
                    </button>
                  </li>
                );
              })}
              {prefs.remotePage2Items.length === 0 && (
                <li className="pg-customize-empty-drop">
                  No actions on Page 2. Drag an action here or add from the available pool below.
                </li>
              )}
              {dropPreview?.container === "page2" &&
                dropPreview.index >= prefs.remotePage2Items.length && (
                  <li className="pg-customize-drop-end" aria-hidden="true" />
                )}
            </ul>
          </div>
        </div>

        <div className="pg-customize-pool">
          <strong style={{ display: "block", fontSize: 13, marginBottom: 6 }}>
            Available actions ({availableRingActions.length})
          </strong>
          {availableRingActions.length === 0 ? (
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--color-text-muted)" }}>
              All ring actions are currently placed on Page 1 or Page 2. Remove an action above to move it into the pool.
            </p>
          ) : (
            <ul className="pg-orb-settings-list" aria-label="Available ring actions">
              {availableRingActions.map((id) => (
                <li key={`pool-${id}`} className="pg-orb-settings-row">
                  <span className="pg-customize-slot-label">{REMOTE_ITEM_DEFS[id].label}</span>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      aria-label={`Add ${REMOTE_ITEM_DEFS[id].label} to Page 1`}
                      onClick={() => addRingAction(id, "page1")}
                    >
                      + Page 1
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      aria-label={`Add ${REMOTE_ITEM_DEFS[id].label} to Page 2`}
                      onClick={() => addRingAction(id, "page2")}
                    >
                      + Page 2
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16 }}>Typing assistant circular tools</h2>
            <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--color-text-muted)" }}>
              Mic, Type, Save, and Close form the core typing ring (Mic hides when the keyboard is open). Drag to reorder cursor and edit tools below:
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
    </div>
  );
}

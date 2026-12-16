import { useCallback, useEffect, useRef, useState } from "react";
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import {
  ALL_TYPING_ASSISTANT_IDS,
  DEFAULT_REMOTE_ITEMS,
  DEFAULT_TYPING_ASSISTANT_ITEMS,
  resetOrbPosition,
  updateOrbPrefs,
  useOrbPrefs,
  type TypingAssistantItemId,
} from "../components/orb/orbPrefs";
import { TYPING_ITEM_DEFS } from "../components/orb/remoteItems";
import OrbRingEditor from "../components/orb/OrbRingEditor";
import { startScreenLinkExtraction, useRouteReference } from "../data/routeLinkExtractor";
import ScreenLinkExtractOverlay from "../components/ScreenLinkExtractOverlay";
import { showToast } from "../components/ui";

interface DragState {
  id: TypingAssistantItemId;
}

interface DropPreview {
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

function useSafeHash(): string {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return typeof window !== "undefined" ? window.location.hash : "";
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useLocation().hash;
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
  const hash = useSafeHash();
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
  const typingListRef = useRef<HTMLUListElement | null>(null);
  const typingSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (hash === "#typing" && typingSectionRef.current) {
      typingSectionRef.current.scrollIntoView?.({ block: "start" });
    }
  }, [hash]);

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

  const addTypingTool = (id: TypingAssistantItemId) => {
    if (prefs.typingAssistantItems.includes(id)) return;
    updateOrbPrefs({ typingAssistantItems: [...prefs.typingAssistantItems, id] });
  };

  const removeTypingTool = (id: TypingAssistantItemId) => {
    updateOrbPrefs({
      typingAssistantItems: prefs.typingAssistantItems.filter((x) => x !== id),
    });
  };

  const computeDropTarget = useCallback((clientX: number, clientY: number): DropPreview | null => {
    const containerEl = typingListRef.current;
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
      applyTypingDrop(active.id, target.index);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [dragState, computeDropTarget, applyTypingDrop]);

  useEffect(() => {
    const onAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "customize") return;
      if (detail.action === "reset_ring") {
        updateOrbPrefs({ remoteItems: [...DEFAULT_REMOTE_ITEMS] });
        showToast("Orb ring layout reset.", "info");
      } else if (detail.action === "reset_typing") {
        updateOrbPrefs({ typingAssistantItems: [...DEFAULT_TYPING_ASSISTANT_ITEMS] });
        showToast("Typing assistant layout reset.", "info");
      } else if (detail.action === "reset_position") {
        resetOrbPosition();
        showToast("Orb position reset.", "info");
      } else if (detail.action === "close") {
        navigate("/home?tab=Home");
      }
    };
    window.addEventListener("panga-context-action", onAction);
    return () => window.removeEventListener("panga-context-action", onAction);
  }, [navigate]);

  const startDrag = (e: React.PointerEvent<HTMLButtonElement>, id: TypingAssistantItemId) => {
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
      index: prefs.typingAssistantItems.indexOf(id),
    };
    dropPreviewRef.current = initialTarget;
    setDragState(nextDrag);
    setDropPreview(initialTarget);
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

  const availableTypingTools = ALL_TYPING_ASSISTANT_IDS.filter(
    (id) => !prefs.typingAssistantItems.includes(id),
  );

  return (
    <div className="page pg-home" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <header className="pa-top-header">
        <div className="pa-title-block">
          <h1>Customize Orb</h1>
          <p>
            Arrange the Orb ring menu and choose which typing tools appear while writing.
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
            onClick={() => navigate("/home?tab=Home")}
          >
            Back home
          </button>
        </div>
      </header>

      <OrbRingEditor />

      <section
        id="typing"
        ref={typingSectionRef}
        className="card"
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
      >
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
              showToast("Typing assistant defaults restored.", "info");
            }}
          >
            Reset typing defaults
          </button>
        </div>

        <ul
          ref={typingListRef}
          className={`pg-orb-settings-list pg-customize-dropzone${
            dropPreview ? " pg-customize-dropzone-active" : ""
          }`}
          data-drop-container="typing"
          aria-label="Active typing assistant tools"
        >
          {prefs.typingAssistantItems.map((id, idx) => {
            const isDragging = dragState?.id === id;
            const showIndicatorBefore = dropPreview?.index === idx;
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
                    onPointerDown={(e) => startDrag(e, id)}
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
          {dropPreview &&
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

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { useSyncIndicator } from "../../sync/syncStatus";
import { addClip } from "../../data/clips";
import { pasteWithFeedback } from "../quickPaste";
import { copyToClipboard, showToast } from "../ui";
import { isDictatable } from "../../voice/eligibility";
import {
  COMPOSE_TARGET_EVENT,
  focusComposerSync,
  getComposeTarget,
  publishComposeTarget,
  type ComposeTargetInfo,
} from "./orbCompose";
import {
  clampOrbY,
  getOrbOrientation,
  orbDiameterPx,
  setOrbPosition,
  updateOrbPrefs,
  useOrbPrefs,
  yFromFraction,
  type OrbRemoteItemId,
  type OrbSide,
} from "./orbPrefs";
import OrbRemoteRing from "./OrbRemoteRing";
import OrbQuickLinksSheet from "./OrbQuickLinksSheet";
import OrbGoToSheet from "./OrbGoToSheet";
import OrbContextSheet from "./OrbContextSheet";

const DRAG_THRESHOLD_PX = 8;
const IDLE_TUCK_MS = 3000;
const LONG_PRESS_MS = 450;
const EDGE_MARGIN_PX = 12;

interface VoiceStatusDetail {
  listening: boolean;
  error: string | null;
  label: string;
  available: boolean;
  hasTarget: boolean;
}

interface AssistantStatusDetail {
  thinking: boolean;
  pendingCount: number;
  hasError: boolean;
}

interface SelectionDetail {
  text: string;
  x: number;
  y: number;
}

function measureOrbVerticalBounds(viewportW: number, viewportH: number): { minTop: number; maxBottom: number } {
  let minTop = 12;
  const header = document.querySelector(".app-header");
  if (header) {
    const r = header.getBoundingClientRect();
    if (r.height > 0 && r.bottom > 0) {
      minTop = Math.max(minTop, Math.ceil(r.bottom) + 8);
    } else {
      minTop = 58;
    }
  }

  let maxBottom = viewportH - 12;
  const nav = document.querySelector("nav.pg-chips");
  if (nav) {
    const nr = nav.getBoundingClientRect();
    const cs = window.getComputedStyle(nav);
    const isFixedBottom = cs.position === "fixed" || viewportW <= 640;
    if (isFixedBottom && cs.display !== "none") {
      if (nr.height > 0 && nr.top > 0) {
        maxBottom = Math.min(maxBottom, Math.floor(nr.top) - 10);
      } else {
        maxBottom = Math.min(maxBottom, viewportH - 72);
      }
    }
  }

  const vv = window.visualViewport;
  if (vv && vv.height < viewportH - 100) {
    maxBottom = Math.min(maxBottom, Math.floor(vv.offsetTop + vv.height) - 10);
  }

  if (maxBottom <= minTop + 48) {
    maxBottom = Math.max(minTop + 56, viewportH - 12);
  }
  return { minTop, maxBottom };
}

function triggerHaptic(ms = 10) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* ignore unsupported haptic API */
  }
}

function OrbRouterNavListener({ onRegister }: { onRegister: (fn: (path: string) => void) => void }) {
  const navigate = useNavigate();
  useEffect(() => {
    onRegister((path: string) => navigate(path));
  }, [navigate, onRegister]);
  return null;
}

export default function Orb() {
  const prefs = useOrbPrefs();
  const sync = useSyncIndicator();
  const inRouter = useInRouterContext();
  const diameter = orbDiameterPx(prefs.size);

  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 390,
    h: typeof window !== "undefined" ? window.innerHeight : 844,
  }));
  const [dragging, setDragging] = useState(false);
  const [dragCoords, setDragCoords] = useState<{ x: number; y: number } | null>(null);
  const [tucked, setTucked] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);

  const [ringOpen, setRingOpen] = useState(false);
  const [activeSheet, setActiveSheet] = useState<"quick_links" | "go_to" | "this_screen" | null>(null);

  const [voiceState, setVoiceState] = useState<VoiceStatusDetail>({
    listening: false,
    error: null,
    label: "",
    available: false,
    hasTarget: false,
  });
  const [assistantState, setAssistantState] = useState<AssistantStatusDetail>({
    thinking: false,
    pendingCount: 0,
    hasError: false,
  });
  const [reminderAlertIds, setReminderAlertIds] = useState<string[]>([]);
  const [selectionCopy, setSelectionCopy] = useState<SelectionDetail | null>(null);
  const [composeTarget, setComposeTarget] = useState<ComposeTargetInfo | null>(() => getComposeTarget());

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
    longPressed: boolean;
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const routerNavRef = useRef<((path: string) => void) | null>(null);
  const orbBtnRef = useRef<HTMLButtonElement | null>(null);

  // Claim voice and selection-copy hosting while Orb is mounted.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("panga-orb-voice-host", { detail: true }));
    window.dispatchEvent(new CustomEvent("panga-orb-selection-host", { detail: true }));
    return () => {
      window.dispatchEvent(new CustomEvent("panga-orb-voice-host", { detail: false }));
      window.dispatchEvent(new CustomEvent("panga-orb-selection-host", { detail: false }));
    };
  }, []);

  // Track viewport / orientation / visualViewport keyboard changes.
  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("scroll", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("scroll", onResize);
    };
  }, []);

  // Subscribe to voice, assistant, reminder alerts, and selection copy events.
  useEffect(() => {
    const onVoice = (e: Event) => {
      const detail = (e as CustomEvent<VoiceStatusDetail>).detail;
      if (detail) setVoiceState(detail);
    };
    const onAssistant = (e: Event) => {
      const detail = (e as CustomEvent<AssistantStatusDetail>).detail;
      if (detail) setAssistantState(detail);
    };
    const onReminderAlert = (e: Event) => {
      const rem = (e as CustomEvent<{ id?: string }>).detail;
      if (!rem?.id) return;
      setReminderAlertIds((prev) => (prev.includes(rem.id!) ? prev : [rem.id!, ...prev]));
    };
    const onReminderResolved = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      setReminderAlertIds((prev) => prev.filter((item) => item !== id));
    };
    const onSelectionState = (e: Event) => {
      const detail = (e as CustomEvent<SelectionDetail | null>).detail;
      setSelectionCopy(detail ?? null);
    };

    const onContextOpen = () => {
      setRingOpen(false);
      setActiveSheet("this_screen");
    };
    const onComposeTarget = (e: Event) => {
      const detail = (e as CustomEvent<ComposeTargetInfo | null>).detail ?? getComposeTarget();
      setComposeTarget(detail && detail.el.isConnected ? detail : null);
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.("[data-orb-ui]")) return;
      if (isDictatable(el)) {
        const existing = getComposeTarget();
        if (existing?.el === el) return;
        const label = el.getAttribute("aria-label") || el.getAttribute("placeholder") || "Text";
        publishComposeTarget(el, label);
      }
    };

    window.addEventListener("panga-voice-state", onVoice);
    window.addEventListener("panga-assistant-status", onAssistant);
    window.addEventListener("panga-reminder-alert", onReminderAlert);
    window.addEventListener("panga-reminder-alert-resolved", onReminderResolved);
    window.addEventListener("panga-selection-state", onSelectionState);
    window.addEventListener("panga-orb-context-open", onContextOpen);
    window.addEventListener(COMPOSE_TARGET_EVENT, onComposeTarget);
    document.addEventListener("focusin", onFocusIn);
    const currentCompose = getComposeTarget();
    if (currentCompose && currentCompose.el.isConnected) {
      setComposeTarget(currentCompose);
    }
    return () => {
      window.removeEventListener("panga-voice-state", onVoice);
      window.removeEventListener("panga-assistant-status", onAssistant);
      window.removeEventListener("panga-reminder-alert", onReminderAlert);
      window.removeEventListener("panga-reminder-alert-resolved", onReminderResolved);
      window.removeEventListener("panga-selection-state", onSelectionState);
      window.removeEventListener("panga-orb-context-open", onContextOpen);
      window.removeEventListener(COMPOSE_TARGET_EVENT, onComposeTarget);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, []);

  // Close open ring on Escape globally and return focus to the Orb.
  useEffect(() => {
    if (!ringOpen) return;
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setRingOpen(false);
        orbBtnRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [ringOpen]);

  const orientation = getOrbOrientation(viewport.w, viewport.h);
  const savedPos = prefs.positions[orientation];
  const bounds = useMemo(
    () => measureOrbVerticalBounds(viewport.w, viewport.h),
    [viewport.w, viewport.h]
  );

  const restX =
    savedPos.side === "left"
      ? EDGE_MARGIN_PX
      : Math.max(EDGE_MARGIN_PX, viewport.w - diameter - EDGE_MARGIN_PX);
  const restY = yFromFraction(savedPos.yFraction, diameter, bounds);

  const curX = dragCoords ? dragCoords.x : restX;
  const curY = dragCoords ? dragCoords.y : restY;

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearLongPress(), [clearLongPress]);

  const wakeOrb = useCallback(() => {
    setTucked(false);
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  // Idle tuck timer (3s when idle and not listening/thinking/focused/hovered/dragging/ringOpen).
  useEffect(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    const busyOrEngaged =
      dragging ||
      ringOpen ||
      activeSheet !== null ||
      focused ||
      hovered ||
      voiceState.listening ||
      assistantState.thinking;
    if (busyOrEngaged) {
      setTucked(false);
      return;
    }
    idleTimerRef.current = window.setTimeout(() => {
      setTucked(true);
    }, IDLE_TUCK_MS);
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
  }, [
    dragging,
    ringOpen,
    activeSheet,
    focused,
    hovered,
    voiceState.listening,
    assistantState.thinking,
    curX,
    curY,
  ]);

  const hasError = Boolean(voiceState.error || assistantState.hasError);
  const syncDotKind =
    sync.state === "conflict" || sync.state === "error"
      ? "conflict"
      : sync.state === "pending"
        ? "pending"
        : null;

  const handleTap = useCallback(() => {
    wakeOrb();
    triggerHaptic(8);
    if (voiceState.listening) {
      window.dispatchEvent(new Event("panga-voice-stop"));
      return;
    }
    if (hasError) {
      setActiveSheet(null);
      setRingOpen(false);
      window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "chat" } }));
      window.dispatchEvent(new Event("panga-open-assistant"));
      window.dispatchEvent(new Event("panga-assistant-retry"));
      return;
    }
    setActiveSheet(null);
    setRingOpen((v) => !v);
  }, [wakeOrb, voiceState.listening, hasError]);

  function handleSelectRemoteItem(id: OrbRemoteItemId) {
    setRingOpen(false);
    triggerHaptic(8);
    switch (id) {
      case "chat":
        setActiveSheet(null);
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "chat" } }));
        window.dispatchEvent(new Event("panga-open-assistant"));
        break;
      case "search":
        setActiveSheet(null);
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "search" } }));
        window.dispatchEvent(new Event("panga-open-search"));
        break;
      case "quick_links":
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "quick_links" } }));
        setActiveSheet("quick_links");
        break;
      case "thought":
        setActiveSheet(null);
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "thought" } }));
        window.dispatchEvent(new Event("panga-open-thoughts"));
        break;
      case "go_to":
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "go_to" } }));
        setActiveSheet("go_to");
        break;
      case "this_screen":
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "this_screen" } }));
        setActiveSheet("this_screen");
        window.dispatchEvent(new CustomEvent("panga-orb-context-open", { detail: { side: savedPos.side } }));
        break;
      case "voice": {
        setActiveSheet(null);
        const targetEl = composeTarget?.el?.isConnected ? composeTarget.el : null;
        if (!voiceState.listening && !voiceState.hasTarget && !targetEl) {
          showToast("Open a text box (Thought, Note, or Task) to start dictating.", "info");
        } else {
          window.dispatchEvent(
            new CustomEvent("panga-voice-toggle", { detail: { target: targetEl ?? undefined } })
          );
        }
        break;
      }
      case "paste":
        setActiveSheet(null);
        void pasteWithFeedback();
        break;
      case "settings":
        setActiveSheet(null);
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "settings" } }));
        if (routerNavRef.current) routerNavRef.current("/settings");
        else window.location.assign("/settings");
        break;
    }
  }

  function onPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    wakeOrb();
    clearLongPress();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const state = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: curX,
      originY: curY,
      moved: false,
      longPressed: false,
    };
    dragRef.current = state;

    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      if (dragRef.current && dragRef.current.pointerId === e.pointerId && !dragRef.current.moved) {
        dragRef.current.longPressed = true;
        setRingOpen(false);
        triggerHaptic(15);
        window.dispatchEvent(new CustomEvent("panga-voice-start"));
      }
    }, LONG_PRESS_MS);
  }

  function onPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      clearLongPress();
      if (state.longPressed) return;
      state.moved = true;
      setRingOpen(false);
      setDragging(true);
    }
    if (!state.moved) return;

    const rawX = Math.min(
      Math.max(EDGE_MARGIN_PX, state.originX + dx),
      Math.max(EDGE_MARGIN_PX, viewport.w - diameter - EDGE_MARGIN_PX)
    );
    const { y } = clampOrbY(state.originY + dy, diameter, bounds);
    setDragCoords({ x: rawX, y });
  }

  function finishPointer(e: React.PointerEvent<HTMLButtonElement>, cancelled = false) {
    clearLongPress();
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }
    } catch {
      /* ignore release failures in synthetic tests */
    }

    if (state.longPressed) {
      window.dispatchEvent(new Event("panga-voice-stop"));
      setDragCoords(null);
      setDragging(false);
      return;
    }

    if (state.moved) {
      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;
      const centerX = state.originX + dx + diameter / 2;
      const side: OrbSide = centerX < viewport.w / 2 ? "left" : "right";
      const { yFraction } = clampOrbY(state.originY + dy, diameter, bounds);
      setOrbPosition(orientation, { side, yFraction });
      setDragCoords(null);
      setDragging(false);
      triggerHaptic(10);
      return;
    }

    setDragCoords(null);
    setDragging(false);
    if (!cancelled) {
      handleTap();
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    wakeOrb();
    const step = 0.06;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleTap();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setRingOpen(false);
      setActiveSheet(null);
      if (voiceState.listening) window.dispatchEvent(new Event("panga-voice-stop"));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setOrbPosition(orientation, { side: savedPos.side, yFraction: savedPos.yFraction - step });
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOrbPosition(orientation, { side: savedPos.side, yFraction: savedPos.yFraction + step });
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setOrbPosition(orientation, { side: "left", yFraction: savedPos.yFraction });
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setOrbPosition(orientation, { side: "right", yFraction: savedPos.yFraction });
    }
  }

  const tuckClass =
    tucked && !dragging
      ? savedPos.side === "left"
        ? " pg-orb-tucked-left"
        : " pg-orb-tucked-right"
      : "";

  const statusParts: string[] = [];
  if (voiceState.listening) statusParts.push("listening");
  if (assistantState.thinking) statusParts.push("thinking");
  if (assistantState.pendingCount > 0) statusParts.push(`${assistantState.pendingCount} pending approvals`);
  if (reminderAlertIds.length > 0) statusParts.push("reminder alert");
  if (hasError) statusParts.push("error, tap to retry");
  if (syncDotKind === "conflict") statusParts.push("sync conflict");
  else if (syncDotKind === "pending") statusParts.push("sync pending");

  const ariaLabel = statusParts.length > 0 ? `Panga Orb (${statusParts.join(", ")})` : "Panga Orb";

  const activeCompose = composeTarget && composeTarget.el.isConnected ? composeTarget : null;
  const showComposeBar =
    !ringOpen &&
    activeSheet === null &&
    (voiceState.listening || Boolean(activeCompose) || (voiceState.hasTarget && voiceState.available));
  const composeBarTop =
    curY - bounds.minTop >= 48
      ? Math.max(8, curY - 44)
      : Math.min(bounds.maxBottom - 40, curY + diameter + 8);

  const orbNode = (
    <div className="pg-orb-layer" data-testid="panga-orb-layer" data-side={savedPos.side} data-orb-ui>
      {inRouter && (
        <OrbRouterNavListener
          onRegister={(fn) => {
            routerNavRef.current = fn;
          }}
        />
      )}

      {selectionCopy && (
        <button
          type="button"
          className="pg-orb-copy-pill clickable"
          style={{ left: selectionCopy.x, top: selectionCopy.y }}
          aria-label="Copy selected text"
          onMouseDown={(e) => e.preventDefault()}
          onTouchStart={(e) => e.preventDefault()}
          onClick={async () => {
            await copyToClipboard(selectionCopy.text);
            void addClip(selectionCopy.text);
            setSelectionCopy(null);
            window.dispatchEvent(new Event("panga-selection-cleared"));
          }}
        >
          Copy
        </button>
      )}

      {showComposeBar && (
        <div
          className="pg-orb-compose-bar"
          data-orb-ui
          data-voice-ui
          role="group"
          aria-label="Remote compose tools"
          style={{
            top: composeBarTop,
            ...(savedPos.side === "left"
              ? { left: EDGE_MARGIN_PX }
              : { right: EDGE_MARGIN_PX }),
          }}
        >
          {(voiceState.listening || (voiceState.available && (voiceState.hasTarget || Boolean(activeCompose)))) && (
            <button
              type="button"
              data-voice-ui
              data-orb-ui
              className={`pg-orb-voice-pill clickable${voiceState.listening ? " pg-orb-voice-pill-on" : ""}`}
              aria-label={voiceState.listening ? "Stop voice dictation" : "Dictate into active field"}
              aria-pressed={voiceState.listening}
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent("panga-voice-toggle", {
                    detail: { target: activeCompose?.el ?? undefined },
                  })
                )
              }
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0" />
                <line x1="12" y1="18" x2="12" y2="22" />
              </svg>
              <span>{voiceState.listening ? voiceState.label || "Listening…" : "Mic"}</span>
            </button>
          )}
          {activeCompose && (
            <button
              type="button"
              data-orb-ui
              data-voice-ui
              className="pg-orb-type-pill clickable"
              aria-label={`Open keyboard for ${activeCompose.label}`}
              onClick={() => focusComposerSync(activeCompose.el, { caretToEnd: true })}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="5" width="20" height="14" rx="2" />
                <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h.01M12 13h.01M16 13h.01M7 16h10" />
              </svg>
              <span>Type</span>
            </button>
          )}
        </div>
      )}

      <button
        ref={orbBtnRef}
        type="button"
        data-testid="panga-orb"
        className={`pg-orb${dragging ? " pg-orb-dragging" : ""}${tuckClass}${ringOpen ? " pg-orb-open" : ""}${voiceState.listening ? " pg-orb-listening" : ""}${assistantState.thinking ? " pg-orb-thinking" : ""}${reminderAlertIds.length > 0 ? " pg-orb-reminder-pulse" : ""}`}
        style={{
          width: diameter,
          height: diameter,
          left: curX,
          top: curY,
        }}
        data-side={savedPos.side}
        data-size={prefs.size}
        data-tucked={tucked ? "true" : "false"}
        aria-label={ariaLabel}
        aria-expanded={ringOpen}
        title={ariaLabel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finishPointer(e, false)}
        onPointerCancel={(e) => finishPointer(e, true)}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <span className="pg-orb-core" aria-hidden="true">
          {assistantState.thinking ? (
            <svg className="pg-orb-spinner" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
          ) : voiceState.listening ? (
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0" />
              <line x1="12" y1="18" x2="12" y2="22" />
            </svg>
          ) : ringOpen ? (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          ) : (
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v3M12 19v3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M2 12h3M19 12h3M4.93 19.07l2.12-2.12M16.95 7.05l2.12-2.12" />
            </svg>
          )}
        </span>

        {assistantState.pendingCount > 0 && (
          <span className="pg-orb-badge" aria-label={`${assistantState.pendingCount} pending approvals`}>
            {assistantState.pendingCount > 99 ? "99+" : assistantState.pendingCount}
          </span>
        )}

        {hasError && (
          <span className="pg-orb-dot pg-orb-dot-error" aria-label="Error, tap to retry" />
        )}

        {!hasError && syncDotKind && (
          <span
            className={`pg-orb-dot ${syncDotKind === "conflict" ? "pg-orb-dot-conflict" : "pg-orb-dot-pending"}`}
            aria-label={syncDotKind === "conflict" ? "Sync conflict" : "Sync pending"}
          />
        )}
      </button>

      {!prefs.firstRunHintDismissed && !ringOpen && activeSheet === null && !dragging && !showComposeBar && (
        <div
          className="pg-orb-hint"
          role="region"
          aria-label="Orb hint"
          style={{
            top:
              curY - bounds.minTop >= 60
                ? curY - 56
                : Math.min(bounds.maxBottom - 44, curY + diameter + 8),
            ...(savedPos.side === "left"
              ? { left: EDGE_MARGIN_PX }
              : { right: EDGE_MARGIN_PX }),
          }}
        >
          <span>Tap for remote · Drag edge · Hold to dictate</span>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            aria-label="Dismiss Orb hint"
            onClick={() => updateOrbPrefs({ firstRunHintDismissed: true })}
          >
            Got it
          </button>
        </div>
      )}

      <OrbRemoteRing
        open={ringOpen}
        side={savedPos.side}
        orbX={curX}
        orbY={curY}
        orbDiameter={diameter}
        viewportW={viewport.w}
        viewportH={viewport.h}
        buttonSize={prefs.largeControls ? 64 : 58}
        page1Items={prefs.remoteItems}
        page2Items={prefs.remotePage2Items}
        onSelectItem={handleSelectRemoteItem}
        onClose={() => setRingOpen(false)}
      />

      <OrbQuickLinksSheet
        open={activeSheet === "quick_links"}
        side={savedPos.side}
        onClose={() => setActiveSheet(null)}
        onBack={() => {
          setActiveSheet(null);
          setRingOpen(true);
        }}
      />

      <OrbGoToSheet
        open={activeSheet === "go_to"}
        side={savedPos.side}
        onClose={() => setActiveSheet(null)}
        onBack={() => {
          setActiveSheet(null);
          setRingOpen(true);
        }}
      />

      <OrbContextSheet
        open={activeSheet === "this_screen"}
        side={savedPos.side}
        onClose={() => setActiveSheet(null)}
        onBack={() => {
          setActiveSheet(null);
          setRingOpen(true);
        }}
        onOpenChat={() => {
          window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "chat" } }));
          window.dispatchEvent(new Event("panga-open-assistant"));
        }}
        onOpenGoTo={() => setActiveSheet("go_to")}
      />
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(orbNode, document.body);
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { useSyncIndicator } from "../../sync/syncStatus";
import { addClip } from "../../data/clips";
import { pasteWithFeedback } from "../quickPaste";
import { copyToClipboard, showToast } from "../ui";
import { isDictatable } from "../../voice/eligibility";
import ResourceLinkPickerModal from "../ResourceLinkPickerModal";
import {
  COMPOSE_TARGET_EVENT,
  GLOBAL_LINK_PICKER_EVENT,
  TYPING_ASSISTANT_EVENT,
  applyComposeAction,
  closeTypingAssistant,
  focusComposerSync,
  getComposeTarget,
  inferComposeLabel,
  isTypingAssistantOpen,
  openTypingAssistant,
  publishComposeTarget,
  recordComposeSnapshot,
  setElementValueAndCaret,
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
  type OrbSide,
  type TypingAssistantItemId,
} from "./orbPrefs";
import { REMOTE_ITEM_DEFS, TYPING_ITEM_DEFS } from "./remoteItems";
import OrbRemoteRing, {
  MAX_VISIBLE_RING_ITEMS,
  computeRingArcPositions,
  computeRingControlAnchors,
  getMiddleFocusIndex,
  getVisibleRingItems,
  rotateRingOptions,
  type RingOptionId,
} from "./OrbRemoteRing";
import OrbQuickLinksSheet from "./OrbQuickLinksSheet";
import OrbGoToSheet from "./OrbGoToSheet";
import OrbScreenHighlighter from "./OrbScreenHighlighter";
import {
  readTargetRect,
  scanTopmostLayerTargets,
  type ScreenHighlightTarget,
} from "./orbScreenMap";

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

interface PanelRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function isEditableField(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (isDictatable(el)) return true;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    if (el.readOnly || el.disabled) return false;
    const t = (el.type || "text").toLowerCase();
    return ["text", "search", "url", "email", "tel", "number"].includes(t);
  }
  return false;
}

function measureOrbVerticalBounds(
  viewportW: number,
  viewportH: number,
): { minTop: number; maxBottom: number; keyboardOpen: boolean } {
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

  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  const keyboardOpen = Boolean(vv && vv.height < viewportH - 100);
  if (vv && keyboardOpen) {
    maxBottom = Math.min(maxBottom, Math.floor(vv.offsetTop + vv.height) - 10);
  }

  if (maxBottom <= minTop + 48) {
    maxBottom = Math.max(minTop + 56, viewportH - 12);
  }
  return { minTop, maxBottom, keyboardOpen };
}

function measureBlockingPanelRects(): PanelRect[] {
  if (typeof document === "undefined") return [];
  const candidates = document.querySelectorAll<HTMLElement>(
    '.workspace-menu, .header-popover, .notes-folders-panel[data-open="true"], .shortcuts-picker',
  );
  const out: PanelRect[] = [];
  for (const el of candidates) {
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      continue;
    }
    const r = el.getBoundingClientRect();
    if (r.width > 12 && r.height > 12) {
      out.push({
        left: Math.round(r.left),
        top: Math.round(r.top),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
      });
    }
  }
  return out;
}

function rectsOverlap(a: PanelRect, b: PanelRect, pad = 8): boolean {
  return !(
    a.right + pad <= b.left ||
    a.left >= b.right + pad ||
    a.bottom + pad <= b.top ||
    a.top >= b.bottom + pad
  );
}

function resolveNonOverlappingCoords(
  baseX: number,
  baseY: number,
  diameter: number,
  bounds: { minTop: number; maxBottom: number },
  viewportW: number,
  blockers: PanelRect[],
): { x: number; y: number; effectiveSide?: OrbSide } {
  if (blockers.length === 0) return { x: baseX, y: baseY };
  const orbBox = (x: number, y: number): PanelRect => ({
    left: x,
    top: y,
    right: x + diameter,
    bottom: y + diameter,
  });

  const hits = blockers.filter((b) => rectsOverlap(orbBox(baseX, baseY), b));
  if (hits.length === 0) return { x: baseX, y: baseY };

  const minY = Math.max(8, bounds.minTop);
  const maxY = Math.max(minY, bounds.maxBottom - diameter);
  const unionBottom = Math.max(...hits.map((h) => h.bottom));
  const unionTop = Math.min(...hits.map((h) => h.top));

  // 1. Try shifting below the expanding menu
  const belowY = Math.min(maxY, Math.max(minY, unionBottom + 10));
  if (!blockers.some((b) => rectsOverlap(orbBox(baseX, belowY), b))) {
    return { x: baseX, y: belowY };
  }

  // 2. Try shifting above the expanding menu
  const aboveY = Math.min(maxY, Math.max(minY, unionTop - diameter - 10));
  if (!blockers.some((b) => rectsOverlap(orbBox(baseX, aboveY), b))) {
    return { x: baseX, y: aboveY };
  }

  // 3. Shift to clear horizontal side
  const altLeft = EDGE_MARGIN_PX;
  const altRight = Math.max(EDGE_MARGIN_PX, viewportW - diameter - EDGE_MARGIN_PX);
  const oppositeX = baseX < viewportW / 2 ? altRight : altLeft;
  if (!blockers.some((b) => rectsOverlap(orbBox(oppositeX, baseY), b))) {
    return {
      x: oppositeX,
      y: baseY,
      effectiveSide: oppositeX < viewportW / 2 ? "left" : "right",
    };
  }

  return { x: baseX, y: belowY };
}

function initialToolsRotationOffset(toolCount: number): number {
  const total = toolCount + 1;
  if (total <= 1) return 0;
  const visibleCount = Math.min(total, MAX_VISIBLE_RING_ITEMS);
  const middleIdx = getMiddleFocusIndex(visibleCount);
  return (total - middleIdx) % total;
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
    vvHeight:
      typeof window !== "undefined"
        ? (window.visualViewport?.height ?? window.innerHeight)
        : 844,
    vvOffsetTop:
      typeof window !== "undefined" ? (window.visualViewport?.offsetTop ?? 0) : 0,
  }));
  const [dragging, setDragging] = useState(false);
  const [dragCoords, setDragCoords] = useState<{ x: number; y: number } | null>(null);
  const [tucked, setTucked] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);

  const [ringOpen, setRingOpen] = useState(false);
  const [ringRotationOffset, setRingRotationOffset] = useState(0);
  const [typingRotationOffset, setTypingRotationOffset] = useState(0);
  const [typingToolsRotationOffset, setTypingToolsRotationOffset] = useState(0);
  const [typingNavMode, setTypingNavMode] = useState<"core" | "tools">("core");
  const [activeSheet, setActiveSheet] = useState<"quick_links" | "go_to" | null>(null);
  const [highlightActive, setHighlightActive] = useState(false);
  const [highlightTargets, setHighlightTargets] = useState<ScreenHighlightTarget[]>([]);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [typingOpen, setTypingOpen] = useState<boolean>(() => isTypingAssistantOpen());
  const [blockingRects, setBlockingRects] = useState<PanelRect[]>([]);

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
  const [globalLinkReq, setGlobalLinkReq] = useState<{
    el: HTMLInputElement | HTMLTextAreaElement;
    start: number;
    end: number;
    selectedText: string;
  } | null>(null);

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
  const highlightTargetsRef = useRef<ScreenHighlightTarget[]>([]);
  const highlightIndexRef = useRef(0);
  highlightTargetsRef.current = highlightTargets;
  highlightIndexRef.current = highlightIndex;
  const startScreenHighlightRef = useRef<() => void>(() => {});

  // Claim voice and selection-copy hosting while Orb is mounted.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("panga-orb-voice-host", { detail: true }));
    window.dispatchEvent(new CustomEvent("panga-orb-selection-host", { detail: true }));
    return () => {
      window.dispatchEvent(new CustomEvent("panga-orb-voice-host", { detail: false }));
      window.dispatchEvent(new CustomEvent("panga-orb-selection-host", { detail: false }));
    };
  }, []);

  // Track viewport / orientation / visualViewport keyboard changes & open expanding panels.
  const refreshBlockingRects = useCallback(() => {
    const next = measureBlockingPanelRects();
    setBlockingRects((prev) => {
      if (
        prev.length === next.length &&
        prev.every(
          (p, idx) =>
            p.left === next[idx].left &&
            p.top === next[idx].top &&
            p.right === next[idx].right &&
            p.bottom === next[idx].bottom,
        )
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onResize = () => {
      setViewport({
        w: window.innerWidth,
        h: window.innerHeight,
        vvHeight: window.visualViewport?.height ?? window.innerHeight,
        vvOffsetTop: window.visualViewport?.offsetTop ?? 0,
      });
      refreshBlockingRects();
    };
    const onLayout = () => {
      window.setTimeout(refreshBlockingRects, 0);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    window.addEventListener("panga-ui-layout", onLayout);
    window.addEventListener("panga-workspace-switched", onLayout);
    window.visualViewport?.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("scroll", onResize);
    refreshBlockingRects();

    // Also watch light DOM attribute/class mutations when dropdowns/menus open or close
    let moTimer: number | null = null;
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            if (moTimer !== null) return;
            moTimer = window.setTimeout(() => {
              moTimer = null;
              refreshBlockingRects();
            }, 30);
          })
        : null;
    const shell = document.querySelector(".pg-shell, .app-header, main");
    mo?.observe(shell ?? document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-open", "aria-expanded"],
    });

    return () => {
      if (moTimer !== null) window.clearTimeout(moTimer);
      mo?.disconnect();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      window.removeEventListener("panga-ui-layout", onLayout);
      window.removeEventListener("panga-workspace-switched", onLayout);
      window.visualViewport?.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("scroll", onResize);
    };
  }, [refreshBlockingRects]);

  // Subscribe to voice, assistant, typing assistant, reminder alerts, and selection copy events.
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
      startScreenHighlightRef.current();
    };
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except !== "this_screen") {
        setHighlightActive(false);
      }
      if (except !== "quick_links" && except !== "go_to") {
        setActiveSheet(null);
      }
    };
    const onComposeTarget = (e: Event) => {
      const detail = (e as CustomEvent<ComposeTargetInfo | null>).detail ?? getComposeTarget();
      setComposeTarget(detail && detail.el.isConnected ? detail : null);
    };
    const onTypingState = (e: Event) => {
      const open = (e as CustomEvent<{ open?: boolean }>).detail?.open;
      const next = typeof open === "boolean" ? open : isTypingAssistantOpen();
      setTypingOpen(next);
      if (!next) {
        setTypingNavMode("core");
        setTypingRotationOffset(0);
        setTypingToolsRotationOffset(0);
      }
    };
    const onGlobalLinkPicker = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          el?: HTMLInputElement | HTMLTextAreaElement;
          start?: number;
          end?: number;
          selectedText?: string;
        }>
      ).detail;
      if (!detail?.el) return;
      setGlobalLinkReq({
        el: detail.el,
        start: detail.start ?? detail.el.value.length,
        end: detail.end ?? detail.el.value.length,
        selectedText: detail.selectedText ?? "",
      });
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.("[data-orb-ui]")) return;
      if (isEditableField(el)) {
        setHighlightActive(false);
        const existing = getComposeTarget();
        if (existing?.el !== el) {
          publishComposeTarget(el, inferComposeLabel(el));
        }
        openTypingAssistant();
      }
    };

    window.addEventListener("panga-voice-state", onVoice);
    window.addEventListener("panga-assistant-status", onAssistant);
    window.addEventListener("panga-reminder-alert", onReminderAlert);
    window.addEventListener("panga-reminder-alert-resolved", onReminderResolved);
    window.addEventListener("panga-selection-state", onSelectionState);
    window.addEventListener("panga-orb-context-open", onContextOpen);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    window.addEventListener(COMPOSE_TARGET_EVENT, onComposeTarget);
    window.addEventListener(TYPING_ASSISTANT_EVENT, onTypingState);
    window.addEventListener(GLOBAL_LINK_PICKER_EVENT, onGlobalLinkPicker);
    document.addEventListener("focusin", onFocusIn);
    const currentCompose = getComposeTarget();
    if (currentCompose && currentCompose.el.isConnected) {
      setComposeTarget(currentCompose);
    }
    setTypingOpen(isTypingAssistantOpen());
    return () => {
      window.removeEventListener("panga-voice-state", onVoice);
      window.removeEventListener("panga-assistant-status", onAssistant);
      window.removeEventListener("panga-reminder-alert", onReminderAlert);
      window.removeEventListener("panga-reminder-alert-resolved", onReminderResolved);
      window.removeEventListener("panga-selection-state", onSelectionState);
      window.removeEventListener("panga-orb-context-open", onContextOpen);
      window.removeEventListener("panga-close-overlays", onCloseOverlays);
      window.removeEventListener(COMPOSE_TARGET_EVENT, onComposeTarget);
      window.removeEventListener(TYPING_ASSISTANT_EVENT, onTypingState);
      window.removeEventListener(GLOBAL_LINK_PICKER_EVENT, onGlobalLinkPicker);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, []);

  const refreshHighlightPositions = useCallback(() => {
    setHighlightTargets((prev) => {
      if (prev.length === 0) return prev;
      return prev.map((item) => ({
        ...item,
        rect: item.element.isConnected ? readTargetRect(item.element) : item.rect,
      }));
    });
  }, []);

  const refreshHighlightScan = useCallback((preferredEl?: HTMLElement | null) => {
    const { targets } = scanTopmostLayerTargets();
    if (targets.length === 0) {
      setHighlightTargets([]);
      setHighlightIndex(0);
      setHighlightActive(false);
      return false;
    }
    let nextIdx = 0;
    if (preferredEl) {
      const matchIdx = targets.findIndex((t) => t.element === preferredEl);
      if (matchIdx >= 0) nextIdx = matchIdx;
    } else {
      const curEl = highlightTargetsRef.current[highlightIndexRef.current]?.element;
      const matchIdx = curEl ? targets.findIndex((t) => t.element === curEl) : -1;
      if (matchIdx >= 0) {
        nextIdx = matchIdx;
      } else {
        nextIdx = Math.min(highlightIndexRef.current, targets.length - 1);
      }
    }
    setHighlightTargets(targets);
    setHighlightIndex(Math.max(0, nextIdx));
    return true;
  }, []);

  const startScreenHighlight = useCallback(() => {
    window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "this_screen" } }));
    setRingOpen(false);
    setRingRotationOffset(0);
    setActiveSheet(null);
    const { targets } = scanTopmostLayerTargets();
    if (targets.length === 0) {
      setHighlightTargets([]);
      setHighlightIndex(0);
      setHighlightActive(false);
      showToast("No actionable controls found on this screen.", "info");
      return;
    }
    setHighlightTargets(targets);
    setHighlightIndex(0);
    setHighlightActive(true);
    targets[0]?.element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, []);
  startScreenHighlightRef.current = startScreenHighlight;

  useEffect(() => {
    if (!highlightActive) return;
    let moTimer: number | null = null;
    const onViewportChange = () => {
      refreshHighlightPositions();
    };
    const onLayoutSync = () => {
      window.setTimeout(() => {
        refreshHighlightScan();
      }, 0);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHighlightActive(false);
        orbBtnRef.current?.focus();
      }
    };
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver((records) => {
            const hasPageMutation = records.some((r) => {
              const targetEl = r.target instanceof HTMLElement ? r.target : r.target.parentElement;
              return !targetEl?.closest("[data-orb-ui]");
            });
            if (!hasPageMutation) return;
            if (moTimer !== null) return;
            moTimer = window.setTimeout(() => {
              moTimer = null;
              refreshHighlightScan();
            }, 12);
          })
        : null;
    mo?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "hidden",
        "disabled",
        "aria-disabled",
        "aria-expanded",
        "aria-pressed",
        "aria-hidden",
        "data-open",
        "style",
        "class",
      ],
    });
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("resize", onViewportChange);
    window.visualViewport?.addEventListener("resize", onViewportChange);
    window.visualViewport?.addEventListener("scroll", onViewportChange);
    window.addEventListener("panga-ui-layout", onLayoutSync);
    window.addEventListener("panga-workspace-switched", onLayoutSync);
    window.addEventListener("panga-thought-editor-state", onLayoutSync);
    window.addEventListener("keydown", onEsc);
    return () => {
      if (moTimer !== null) window.clearTimeout(moTimer);
      mo?.disconnect();
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
      window.visualViewport?.removeEventListener("resize", onViewportChange);
      window.visualViewport?.removeEventListener("scroll", onViewportChange);
      window.removeEventListener("panga-ui-layout", onLayoutSync);
      window.removeEventListener("panga-workspace-switched", onLayoutSync);
      window.removeEventListener("panga-thought-editor-state", onLayoutSync);
      window.removeEventListener("keydown", onEsc);
    };
  }, [highlightActive, refreshHighlightPositions, refreshHighlightScan]);

  // Close open ring on Escape globally and return focus to the Orb.
  useEffect(() => {
    if (!ringOpen) return;
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setRingOpen(false);
        setRingRotationOffset(0);
        orbBtnRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [ringOpen]);

  // Keep compose target undo history in sync as the user types.
  useEffect(() => {
    const el = composeTarget?.el;
    if (!el || !el.isConnected) return;
    const onInput = () => {
      recordComposeSnapshot(el, el.value, el.selectionEnd ?? el.value.length);
    };
    el.addEventListener("input", onInput);
    return () => el.removeEventListener("input", onInput);
  }, [composeTarget]);

  const orientation = getOrbOrientation(viewport.w, viewport.h);
  const savedPos = prefs.positions[orientation];
  const bounds = useMemo(
    () => measureOrbVerticalBounds(viewport.w, viewport.h),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [viewport.w, viewport.h, viewport.vvHeight, viewport.vvOffsetTop],
  );
  const keyboardOpen = bounds.keyboardOpen;

  const restX =
    savedPos.side === "left"
      ? EDGE_MARGIN_PX
      : Math.max(EDGE_MARGIN_PX, viewport.w - diameter - EDGE_MARGIN_PX);
  // Snap directly above the on-screen keyboard when keyboard is open.
  const restY = keyboardOpen
    ? Math.max(bounds.minTop, bounds.maxBottom - diameter)
    : yFromFraction(savedPos.yFraction, diameter, bounds);

  const resolvedRest = useMemo(
    () =>
      dragCoords
        ? { x: dragCoords.x, y: dragCoords.y, effectiveSide: savedPos.side }
        : resolveNonOverlappingCoords(restX, restY, diameter, bounds, viewport.w, blockingRects),
    [dragCoords, restX, restY, diameter, bounds, viewport.w, blockingRects, savedPos.side],
  );

  const curX = resolvedRest.x;
  const curY = resolvedRest.y;
  const effectiveSide: OrbSide = resolvedRest.effectiveSide ?? savedPos.side;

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

  // Idle tuck timer (3s when idle and not listening/thinking/focused/hovered/dragging/ringOpen/typingOpen).
  useEffect(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    const busyOrEngaged =
      dragging ||
      ringOpen ||
      highlightActive ||
      activeSheet !== null ||
      typingOpen ||
      keyboardOpen ||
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
    highlightActive,
    activeSheet,
    typingOpen,
    keyboardOpen,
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
      setHighlightActive(false);
      setRingOpen(false);
      setRingRotationOffset(0);
      window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "chat" } }));
      window.dispatchEvent(new Event("panga-open-assistant"));
      window.dispatchEvent(new Event("panga-assistant-retry"));
      return;
    }
    if (highlightActive) {
      setHighlightActive(false);
      return;
    }
    setActiveSheet(null);
    setRingOpen((v) => {
      const next = !v;
      if (!next) setRingRotationOffset(0);
      return next;
    });
  }, [wakeOrb, voiceState.listening, hasError, highlightActive]);

  function handleSelectRemoteItem(id: RingOptionId) {
    setRingOpen(false);
    setRingRotationOffset(0);
    triggerHaptic(8);
    if (id === "__typing__") {
      setActiveSheet(null);
      setHighlightActive(false);
      setTypingNavMode("core");
      setTypingRotationOffset(0);
      if (activeCompose?.el && activeCompose.el.isConnected) {
        focusComposerSync(activeCompose.el);
      } else {
        openTypingAssistant();
      }
      return;
    }
    switch (id) {
      case "chat":
        setActiveSheet(null);
        setHighlightActive(false);
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "chat" } }));
        window.dispatchEvent(new Event("panga-open-assistant"));
        break;
      case "search":
        setActiveSheet(null);
        setHighlightActive(false);
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "search" } }));
        window.dispatchEvent(new Event("panga-open-search"));
        break;
      case "quick_links":
        setHighlightActive(false);
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "quick_links" } }));
        setActiveSheet("quick_links");
        break;
      case "thought":
        setActiveSheet(null);
        setHighlightActive(false);
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "thought" } }));
        window.dispatchEvent(new Event("panga-open-thoughts"));
        break;
      case "go_to":
        setHighlightActive(false);
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "go_to" } }));
        setActiveSheet("go_to");
        break;
      case "this_screen":
        startScreenHighlight();
        break;
      case "voice": {
        setActiveSheet(null);
        const targetEl = composeTarget?.el?.isConnected ? composeTarget.el : null;
        if (!voiceState.listening && !voiceState.hasTarget && !targetEl) {
          showToast("Open a text box (Thought, Note, or Task) to start dictating.", "info");
        } else {
          window.dispatchEvent(
            new CustomEvent("panga-voice-toggle", { detail: { target: targetEl ?? undefined } }),
          );
        }
        break;
      }
      case "paste":
        setActiveSheet(null);
        void pasteWithFeedback();
        break;
      case "customize":
        setActiveSheet(null);
        window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "customize" } }));
        if (routerNavRef.current) routerNavRef.current("/customize");
        else window.location.assign("/customize");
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
        setHighlightActive(false);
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
      setHighlightActive(false);
      setDragging(true);
    }
    if (!state.moved) return;

    const rawX = Math.min(
      Math.max(EDGE_MARGIN_PX, state.originX + dx),
      Math.max(EDGE_MARGIN_PX, viewport.w - diameter - EDGE_MARGIN_PX),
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
      setHighlightActive(false);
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
      ? effectiveSide === "left"
        ? " pg-orb-tucked-left"
        : " pg-orb-tucked-right"
      : "";

  const statusParts: string[] = [];
  if (voiceState.listening) statusParts.push("listening");
  if (assistantState.thinking) statusParts.push("thinking");
  if (assistantState.pendingCount > 0) statusParts.push(`${assistantState.pendingCount} pending approvals`);
  if (reminderAlertIds.length > 0) statusParts.push("reminder alert");
  if (highlightActive) statusParts.push("highlighting this screen");
  if (hasError) statusParts.push("error, tap to retry");
  if (syncDotKind === "conflict") statusParts.push("sync conflict");
  else if (syncDotKind === "pending") statusParts.push("sync pending");

  const ariaLabel = statusParts.length > 0 ? `Panga Orb (${statusParts.join(", ")})` : "Panga Orb";

  const activeCompose = composeTarget && composeTarget.el.isConnected ? composeTarget : null;
  const ringViewportH = Math.min(viewport.h, bounds.maxBottom + 12);

  const showMicAbove =
    !keyboardOpen &&
    (voiceState.listening || (voiceState.available && (voiceState.hasTarget || Boolean(activeCompose))));
  const showTypingSurrounding =
    !ringOpen && activeSheet === null && !highlightActive && typingOpen && Boolean(activeCompose);
  const showComposeBar =
    !ringOpen &&
    activeSheet === null &&
    !highlightActive &&
    !showTypingSurrounding &&
    (showMicAbove || Boolean(activeCompose));
  const showThumbControls =
    activeSheet === null && !dragging && (ringOpen || showTypingSurrounding || highlightActive);

  const composeBarTop =
    curY - bounds.minTop >= 48
      ? Math.max(8, curY - 44)
      : Math.min(bounds.maxBottom - 40, curY + diameter + 8);

  const coreBtnSize = prefs.largeControls ? 54 : 48;

  type TypingArcItemId = "mic" | "type" | "save" | "back" | "tools_back" | TypingAssistantItemId;

  const typingToolTotalCount = prefs.typingAssistantItems.length + 1;

  // Compute circular surrounding positions for Typing Assistant (core: Mic, Type, Save, Back; tools: type assist buttons + Back)
  const coreSurroundingItems = useMemo(() => {
    if (!showTypingSurrounding || !activeCompose) return [];
    let rotated: Array<{ id: TypingArcItemId; label: string; aria: string }>;
    if (typingNavMode === "tools") {
      const toolBase: Array<{ id: TypingArcItemId; label: string; aria: string }> = [
        ...prefs.typingAssistantItems.map((toolId) => {
          const def = TYPING_ITEM_DEFS[toolId];
          return { id: toolId, label: def.shortLabel, aria: def.ariaLabel };
        }),
        { id: "tools_back", label: "Back", aria: "Back to typing options" },
      ];
      rotated = rotateRingOptions(toolBase, typingToolsRotationOffset).slice(0, MAX_VISIBLE_RING_ITEMS);
    } else {
      const base: Array<{ id: TypingArcItemId; label: string; aria: string }> = [];
      if (!keyboardOpen && (voiceState.listening || voiceState.available)) {
        base.push({
          id: "mic",
          label: voiceState.listening ? "Stop" : "Mic",
          aria: voiceState.listening ? "Stop voice dictation" : "Dictate into active field",
        });
      }
      base.push(
        { id: "type", label: "Type", aria: "Open type assist buttons" },
        { id: "save", label: "Save", aria: `Save ${activeCompose.label}` },
        { id: "back", label: "Back", aria: "Back to Orb options" },
      );
      rotated = rotateRingOptions(base, typingRotationOffset);
    }
    const orbCenterX = curX + diameter / 2;
    const orbCenterY = curY + diameter / 2;
    const positions = computeRingArcPositions({
      count: rotated.length,
      side: effectiveSide,
      orbCenterX,
      orbCenterY,
      orbDiameter: diameter,
      viewportW: viewport.w,
      viewportH: ringViewportH,
      buttonSize: coreBtnSize,
    });
    return rotated.map((item, i) => ({
      ...item,
      pos: positions[i] ?? { left: Math.max(8, curX - 56), top: curY },
    }));
  }, [
    showTypingSurrounding,
    activeCompose,
    typingNavMode,
    prefs.typingAssistantItems,
    typingToolsRotationOffset,
    keyboardOpen,
    voiceState.listening,
    voiceState.available,
    typingRotationOffset,
    curX,
    curY,
    diameter,
    effectiveSide,
    viewport.w,
    ringViewportH,
    coreBtnSize,
  ]);

  const anchors = useMemo(
    () =>
      computeRingControlAnchors({
        side: effectiveSide,
        orbX: curX,
        orbY: curY,
        orbDiameter: diameter,
        viewportW: viewport.w,
        viewportH: ringViewportH,
      }),
    [effectiveSide, curX, curY, diameter, viewport.w, ringViewportH],
  );

  // Typing assistant extra tools strip placed completely clear of surrounding arc buttons, Orb, Back/Forward, and Execute.
  const preventFocusLoss = (e: { preventDefault(): void }) => e.preventDefault();
  const arcMinTop = Math.min(
    curY,
    anchors.back.top,
    anchors.forward.top,
    anchors.execute.top,
    ...coreSurroundingItems.map((it) => it.pos.top),
  );
  const arcMaxBottom = Math.max(
    curY + diameter,
    anchors.back.top + anchors.back.height,
    anchors.forward.top + anchors.forward.height,
    anchors.execute.top + anchors.execute.size,
    ...coreSurroundingItems.map((it) => it.pos.top + coreBtnSize),
  );
  const stripHeight = prefs.largeControls ? 54 : 46;
  const aboveArcTop = arcMinTop - stripHeight - 8;
  const belowArcTop = arcMaxBottom + 8;
  const typingToolsDockTop =
    aboveArcTop >= bounds.minTop
      ? aboveArcTop
      : belowArcTop + stripHeight <= bounds.maxBottom
        ? belowArcTop
        : Math.max(bounds.minTop, Math.min(bounds.maxBottom - stripHeight, bounds.minTop));

  const ringBaseItems: RingOptionId[] = activeCompose
    ? [...prefs.remoteItems, "__typing__"]
    : [...prefs.remoteItems];
  const visibleRingItems = getVisibleRingItems(ringBaseItems, ringRotationOffset);
  const focusedRingId = ringOpen
    ? visibleRingItems[getMiddleFocusIndex(visibleRingItems.length)] ?? null
    : null;
  const focusedTypingItem = showTypingSurrounding
    ? coreSurroundingItems[getMiddleFocusIndex(coreSurroundingItems.length)] ?? null
    : null;

  const activeHighlight = highlightActive ? highlightTargets[highlightIndex] ?? null : null;

  const executeTargetLabel = highlightActive
    ? activeHighlight?.label ?? "highlighted item"
    : showTypingSurrounding
      ? focusedTypingItem?.label ?? "typing action"
      : focusedRingId === "__typing__"
        ? "Typing assistant"
        : focusedRingId
          ? REMOTE_ITEM_DEFS[focusedRingId].label
          : "focused action";

  const runTypingSurroundingAction = (id: TypingArcItemId) => {
    if (id === "mic") {
      window.dispatchEvent(
        new CustomEvent("panga-voice-toggle", {
          detail: { target: activeCompose?.el ?? undefined },
        }),
      );
    } else if (id === "type") {
      setTypingNavMode("tools");
      setTypingToolsRotationOffset(initialToolsRotationOffset(prefs.typingAssistantItems.length));
    } else if (id === "save") {
      applyComposeAction("save");
    } else if (id === "back") {
      closeTypingAssistant(true);
      setTypingNavMode("core");
      setTypingRotationOffset(0);
      setRingRotationOffset(0);
      setRingOpen(true);
    } else if (id === "tools_back") {
      setTypingNavMode("core");
    } else {
      applyComposeAction(id);
    }
  };

  const handleStepSelection = (delta: 1 | -1) => {
    wakeOrb();
    triggerHaptic(8);
    if (highlightActive) {
      if (highlightTargets.length === 0) return;
      const n = highlightTargets.length;
      const nextIdx = (highlightIndex + delta + n) % n;
      setHighlightIndex(nextIdx);
      highlightTargets[nextIdx]?.element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      window.setTimeout(refreshHighlightPositions, 0);
      return;
    }
    if (showTypingSurrounding) {
      if (typingNavMode === "tools") {
        const n = Math.max(1, typingToolTotalCount);
        setTypingToolsRotationOffset((prev) => (prev + delta + n) % n);
      } else {
        const n = Math.max(1, coreSurroundingItems.length);
        setTypingRotationOffset((prev) => (prev + delta + n) % n);
      }
      return;
    }
    const n = Math.max(1, ringBaseItems.length);
    setRingRotationOffset((prev) => (prev + delta + n) % n);
  };

  const handleExecuteFocus = () => {
    wakeOrb();
    triggerHaptic(10);
    if (highlightActive) {
      const target = highlightTargets[highlightIndex];
      if (!target || !target.element.isConnected) {
        refreshHighlightScan();
        return;
      }
      const el = target.element;
      if (isEditableField(el)) {
        setHighlightActive(false);
        setTypingNavMode("core");
        setTypingRotationOffset(0);
        focusComposerSync(el);
        return;
      }
      el.focus?.();
      el.click();
      window.setTimeout(() => {
        refreshHighlightScan(el);
      }, 20);
      return;
    }
    if (showTypingSurrounding) {
      if (focusedTypingItem) {
        runTypingSurroundingAction(focusedTypingItem.id);
      }
      return;
    }
    if (ringOpen && focusedRingId) {
      handleSelectRemoteItem(focusedRingId);
    }
  };

  const orbNode = (
    <div className="pg-orb-layer" data-testid="panga-orb-layer" data-side={effectiveSide} data-orb-ui>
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
          onMouseDown={preventFocusLoss}
          onTouchStart={preventFocusLoss}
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
            ...(effectiveSide === "left"
              ? { left: EDGE_MARGIN_PX }
              : { right: EDGE_MARGIN_PX }),
          }}
        >
          {showMicAbove && (
            <button
              type="button"
              data-voice-ui
              data-orb-ui
              className={`pg-orb-voice-pill clickable${voiceState.listening ? " pg-orb-voice-pill-on" : ""}`}
              aria-label={voiceState.listening ? "Stop voice dictation" : "Dictate into active field"}
              aria-pressed={voiceState.listening}
              onMouseDown={preventFocusLoss}
              onPointerDown={preventFocusLoss}
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent("panga-voice-toggle", {
                    detail: { target: activeCompose?.el ?? undefined },
                  }),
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
              className="pg-orb-type-pill pg-orb-keyboard-btn clickable"
              aria-label={`Open keyboard for ${activeCompose.label}`}
              title={`Open typing assistant for ${activeCompose.label}`}
              onMouseDown={preventFocusLoss}
              onPointerDown={preventFocusLoss}
              onClick={() => {
                setTypingNavMode("core");
                setTypingRotationOffset(0);
                focusComposerSync(activeCompose.el);
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="5" width="20" height="14" rx="2" />
                <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h.01M12 13h.01M16 13h.01M7 16h10" />
              </svg>
              <span className="sr-only">Type</span>
            </button>
          )}
        </div>
      )}

      {showTypingSurrounding && (
        <div
          className="pg-orb-typing-assistant"
          data-orb-ui
          data-voice-ui
          data-typing-mode={typingNavMode}
          role="toolbar"
          aria-label="Orb typing assistant"
        >
          <div
            data-orb-ui
            data-voice-ui
            role="group"
            aria-label={typingNavMode === "tools" ? "Type assist buttons" : "Remote compose tools"}
          >
            {coreSurroundingItems.map((item, idx) => {
              const isMiddle = idx === getMiddleFocusIndex(coreSurroundingItems.length);
              const kindClass =
                item.id === "type"
                  ? " pg-orb-type-pill"
                  : item.id === "mic"
                    ? ` pg-orb-voice-pill${voiceState.listening ? " pg-orb-voice-pill-on" : ""}`
                    : item.id === "save"
                      ? " pg-orb-surrounding-save"
                      : item.id === "back" || item.id === "tools_back"
                        ? " pg-orb-surrounding-back"
                        : " pg-orb-surrounding-tool";
              return (
                <button
                  key={item.id}
                  type="button"
                  data-orb-ui
                  data-voice-ui
                  data-middle-focus={isMiddle ? "true" : "false"}
                  className={`pg-orb-surrounding-btn clickable${
                    isMiddle ? " pg-orb-ring-btn-focused" : ""
                  }${kindClass}`}
                  style={{ left: item.pos.left, top: item.pos.top }}
                  aria-label={item.aria}
                  aria-pressed={item.id === "mic" ? voiceState.listening : undefined}
                  onMouseDown={preventFocusLoss}
                  onPointerDown={preventFocusLoss}
                  onClick={() => runTypingSurroundingAction(item.id)}
                >
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {typingNavMode === "core" && prefs.typingAssistantItems.length > 0 && (
            <div
              className="pg-orb-typing-strip"
              data-orb-ui
              data-voice-ui
              style={{
                top: typingToolsDockTop,
                left: EDGE_MARGIN_PX,
                maxWidth: Math.max(180, viewport.w - EDGE_MARGIN_PX * 2),
              }}
            >
              {prefs.typingAssistantItems.map((toolId) => {
                const def = TYPING_ITEM_DEFS[toolId];
                return (
                  <button
                    key={toolId}
                    type="button"
                    data-orb-ui
                    data-voice-ui
                    className="pg-orb-tool-pill clickable"
                    aria-label={def.ariaLabel}
                    title={def.label}
                    onMouseDown={preventFocusLoss}
                    onPointerDown={preventFocusLoss}
                    onClick={() => applyComposeAction(toolId)}
                  >
                    {def.shortLabel}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <button
        ref={orbBtnRef}
        type="button"
        data-testid="panga-orb"
        className={`pg-orb${dragging ? " pg-orb-dragging" : ""}${tuckClass}${ringOpen || highlightActive ? " pg-orb-open" : ""}${voiceState.listening ? " pg-orb-listening" : ""}${assistantState.thinking ? " pg-orb-thinking" : ""}${reminderAlertIds.length > 0 ? " pg-orb-reminder-pulse" : ""}`}
        style={{
          width: diameter,
          height: diameter,
          left: curX,
          top: curY,
        }}
        data-side={effectiveSide}
        data-size={prefs.size}
        data-tucked={tucked ? "true" : "false"}
        aria-label={ariaLabel}
        aria-expanded={ringOpen || highlightActive}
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
          ) : ringOpen || highlightActive ? (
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

      {!prefs.firstRunHintDismissed && !ringOpen && !highlightActive && activeSheet === null && !dragging && !showComposeBar && !showTypingSurrounding && (
        <div
          className="pg-orb-hint"
          data-orb-ui
          role="region"
          aria-label="Orb hint"
          style={{
            top:
              curY - bounds.minTop >= 60
                ? curY - 56
                : Math.min(bounds.maxBottom - 44, curY + diameter + 8),
            ...(effectiveSide === "left"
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

      {showThumbControls && (
        <>
          <button
            type="button"
            data-testid="panga-orb-back"
            data-nav-placement={anchors.placement}
            data-orb-ui
            data-voice-ui
            className="pg-orb-nav-btn pg-orb-back-btn clickable"
            style={{
              left: anchors.back.left,
              top: anchors.back.top,
              width: anchors.back.width,
              height: anchors.back.height,
            }}
            aria-label={
              highlightActive
                ? "Previous highlighted item"
                : showTypingSurrounding
                  ? typingNavMode === "tools"
                    ? "Previous type assist button"
                    : "Previous typing action"
                  : "Previous Orb option"
            }
            title={highlightActive ? "Select previous highlighted item" : "Select previous option"}
            onMouseDown={preventFocusLoss}
            onPointerDown={preventFocusLoss}
            onClick={() => handleStepSelection(-1)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <button
            type="button"
            data-testid="panga-orb-forward"
            data-nav-placement={anchors.placement}
            data-orb-ui
            data-voice-ui
            className="pg-orb-nav-btn pg-orb-forward-btn clickable"
            style={{
              left: anchors.forward.left,
              top: anchors.forward.top,
              width: anchors.forward.width,
              height: anchors.forward.height,
            }}
            aria-label={
              highlightActive
                ? "Next highlighted item"
                : showTypingSurrounding
                  ? typingNavMode === "tools"
                    ? "Next type assist button"
                    : "Next typing action"
                  : "Next Orb option"
            }
            title={highlightActive ? "Select next highlighted item" : "Select next option"}
            onMouseDown={preventFocusLoss}
            onPointerDown={preventFocusLoss}
            onClick={() => handleStepSelection(1)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
          <button
            type="button"
            data-testid="panga-orb-execute"
            data-orb-ui
            data-voice-ui
            className="pg-orb-execute-btn clickable"
            style={{
              left: anchors.execute.left,
              top: anchors.execute.top,
              width: anchors.execute.size,
              height: anchors.execute.size,
            }}
            aria-label={`Execute ${executeTargetLabel}`}
            title={`Execute ${executeTargetLabel}`}
            onMouseDown={preventFocusLoss}
            onPointerDown={preventFocusLoss}
            onClick={handleExecuteFocus}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </button>
        </>
      )}

      <OrbRemoteRing
        open={ringOpen}
        side={effectiveSide}
        orbX={curX}
        orbY={curY}
        orbDiameter={diameter}
        viewportW={viewport.w}
        viewportH={ringViewportH}
        buttonSize={prefs.largeControls ? 64 : 58}
        rotationOffset={ringRotationOffset}
        includeTypingOption={Boolean(activeCompose)}
        items={prefs.remoteItems}
        onSelectItem={handleSelectRemoteItem}
        onStepSelection={handleStepSelection}
        onClose={() => {
          setRingOpen(false);
          setRingRotationOffset(0);
        }}
      />

      <OrbQuickLinksSheet
        open={activeSheet === "quick_links"}
        side={effectiveSide}
        onClose={() => setActiveSheet(null)}
        onBack={() => {
          setActiveSheet(null);
          setRingOpen(true);
        }}
      />

      <OrbGoToSheet
        open={activeSheet === "go_to"}
        side={effectiveSide}
        onClose={() => setActiveSheet(null)}
        onBack={() => {
          setActiveSheet(null);
          setRingOpen(true);
        }}
      />

      <OrbScreenHighlighter
        open={highlightActive}
        targets={highlightTargets}
        activeIndex={highlightIndex}
        viewportW={viewport.w}
        viewportH={viewport.h}
      />

      <ResourceLinkPickerModal
        open={Boolean(globalLinkReq)}
        initialLabel={globalLinkReq?.selectedText ?? ""}
        onClose={() => setGlobalLinkReq(null)}
        onInsert={(tokenText) => {
          if (!globalLinkReq) return;
          const { el, start, end } = globalLinkReq;
          const curVal = el.value;
          const before = curVal.slice(0, start);
          const after = curVal.slice(end);
          const padBefore = before && !/[\s(\n]$/.test(before) ? " " : "";
          const padAfter = after && !/^[\s.,;:!?\n)]/.test(after) ? " " : "";
          const insertion = `${padBefore}${tokenText}${padAfter}`;
          const nextValue = `${before}${insertion}${after}`;
          const nextCaret = before.length + insertion.length;
          setGlobalLinkReq(null);
          if (el.isConnected) {
            setElementValueAndCaret(el, nextValue, nextCaret, nextCaret);
          }
        }}
      />
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(orbNode, document.body);
}

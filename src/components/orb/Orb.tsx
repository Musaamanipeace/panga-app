import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { useSyncIndicator } from "../../sync/syncStatus";
import { addClip } from "../../data/clips";
import { pasteWithFeedback } from "../quickPaste";
import { copyToClipboard, showToast } from "../ui";
import { isDictatable } from "../../voice/eligibility";
import { isScreenLinkExtractActive } from "../../data/routeLinkExtractor";
import {
  KEYBOARD_STATE_EVENT,
  getKeyboardDockState,
  type KeyboardDockState,
} from "../../keyboard/keyboardInputMode";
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
  type ComposeActionId,
  type ComposeTargetInfo,
} from "./orbCompose";
import {
  clampOrbX,
  clampOrbY,
  getOrbOrientation,
  orbDiameterPx,
  setOrbHidden,
  setOrbPosition,
  updateOrbPrefs,
  useOrbPrefs,
  xFromFraction,
  yFromFraction,
  type OrbPrefs,
  type OrbSide,
  type OrbStaticToolId,
} from "./orbPrefs";
import { REMOTE_ITEM_DEFS, STATIC_TOOL_DEFS, TYPING_ITEM_DEFS } from "./remoteItems";
import { registerOrbSelectionHost, registerOrbVoiceHost } from "./orbHostState";
import OrbRemoteRing, {
  OrbToolIcon,
  computeRingControlAnchors,
  getMiddleFocusIndex,
  getVisibleRingItems,
  type RingOptionId,
} from "./OrbRemoteRing";
import OrbScreenHighlighter from "./OrbScreenHighlighter";

const ResourceLinkPickerModal = lazy(() => import("../ResourceLinkPickerModal"));
const OrbQuickLinksSheet = lazy(() => import("./OrbQuickLinksSheet"));
const OrbGoToSheet = lazy(() => import("./OrbGoToSheet"));
const OrbTabsSheet = lazy(() => import("./OrbTabsSheet"));
const OrbWheelTyper = lazy(() => import("./OrbWheelTyper"));
import {
  findInitialViewportHighlightIndex,
  isTargetInViewportSegment,
  readTargetRect,
  scanTopmostLayerTargets,
  describeLayerRoot,
  type ScreenHighlightTarget,
} from "./orbScreenMap";

const DRAG_THRESHOLD_PX = 8;
const IDLE_TUCK_MS = 3000;
const HIGHLIGHT_EXECUTE_FOCUS_GRACE_MS = 600;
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
  const nav = document.querySelector(".sk-bottom-bar, nav.pg-chips");
  if (nav) {
    const nr = nav.getBoundingClientRect();
    const cs = window.getComputedStyle(nav);
    if (cs.display !== "none" && nr.height > 0) {
      if (nr.top < viewportH / 2) {
        minTop = Math.max(minTop, Math.ceil(nr.bottom) + 8);
      } else {
        const isFixedBottom =
          cs.position === "fixed" || nav.classList.contains("sk-bottom-bar") || viewportW <= 640;
        if (isFixedBottom) {
          maxBottom = Math.min(maxBottom, Math.floor(nr.top) - 10);
        }
      }
    } else if (
      cs.display !== "none" &&
      nav.matches("nav.pg-chips") &&
      (cs.position === "fixed" || viewportW <= 640)
    ) {
      maxBottom = Math.min(maxBottom, viewportH - 72);
    }
  }

  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  const nativeKeyboardOpen = Boolean(vv && vv.height < viewportH - 100);
  if (vv && nativeKeyboardOpen) {
    maxBottom = Math.min(maxBottom, Math.floor(vv.offsetTop + vv.height) - 10);
  }
  const pangaKb = getKeyboardDockState();
  if (pangaKb.open && pangaKb.height > 0) {
    maxBottom = Math.min(maxBottom, Math.floor(viewportH - pangaKb.height) - 10);
  }
  const keyboardOpen = nativeKeyboardOpen || pangaKb.open;

  if (maxBottom <= minTop + 48) {
    maxBottom = Math.max(minTop + 56, viewportH - 12);
  }
  return { minTop, maxBottom, keyboardOpen };
}

function measureBlockingPanelRects(): PanelRect[] {
  if (typeof document === "undefined") return [];
  const candidates = document.querySelectorAll<HTMLElement>(
    '.workspace-menu, .header-popover, .notes-folders-panel[data-open="true"], .shortcuts-picker, .sk-bottom-bar, [data-orb-avoid="true"]',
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
  if (prefs.hidden) return null;
  return <OrbContent prefs={prefs} />;
}

function OrbContent({ prefs }: { prefs: OrbPrefs }) {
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
  const [activeSheet, setActiveSheet] = useState<"quick_links" | "go_to" | "tabs" | null>(null);
  const [highlightActive, setHighlightActive] = useState(false);
  const [highlightTargets, setHighlightTargets] = useState<ScreenHighlightTarget[]>([]);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [typingOpen, setTypingOpen] = useState<boolean>(() => isTypingAssistantOpen());
  const [typingFocusIndex, setTypingFocusIndex] = useState(0);
  const [blockingRects, setBlockingRects] = useState<PanelRect[]>([]);
  const [pangaKb, setPangaKb] = useState<KeyboardDockState>(() => getKeyboardDockState());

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
  const [wheelTargetEl, setWheelTargetEl] = useState<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [globalLinkReq, setGlobalLinkReq] = useState<{
    el: HTMLInputElement | HTMLTextAreaElement;
    start: number;
    end: number;
    selectedText: string;
    restoreTyping?: boolean;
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
  const highlightScanTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const routerNavRef = useRef<((path: string) => void) | null>(null);
  const orbBtnRef = useRef<HTMLButtonElement | null>(null);
  const typingStripRef = useRef<HTMLDivElement | null>(null);
  const highlightTargetsRef = useRef<ScreenHighlightTarget[]>([]);
  const highlightIndexRef = useRef(0);
  const highlightActiveRef = useRef(false);
  // Layer-jump: which stacked layer "This screen" is driving. null = the topmost layer.
  const pinnedLayerRef = useRef<HTMLElement | null>(null);
  const topLayerRef = useRef<HTMLElement | null>(null);
  const [layerInfo, setLayerInfo] = useState<{ count: number; nextLabel: string }>({
    count: 1,
    nextLabel: "Page",
  });
  const highlightExecutedAtRef = useRef(0);
  highlightTargetsRef.current = highlightTargets;
  highlightActiveRef.current = highlightActive;
  highlightIndexRef.current = highlightIndex;
  const startScreenHighlightRef = useRef<() => void>(() => {});

  // Claim voice and selection-copy hosting synchronously while Orb is mounted.
  useLayoutEffect(() => {
    mountedRef.current = true;
    const releaseVoice = registerOrbVoiceHost();
    const releaseSelection = registerOrbSelectionHost();
    return () => {
      mountedRef.current = false;
      if (highlightScanTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(highlightScanTimerRef.current);
        highlightScanTimerRef.current = null;
      }
      if (isTypingAssistantOpen()) {
        closeTypingAssistant(false);
      }
      releaseVoice();
      releaseSelection();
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
      // "This screen" is sticky: dropdowns, menus and sheets that the user drives with
      // the Orb broadcast this event when they open or close, and that must never end
      // the tool. It ends only from an Orb button (centre ×, Escape, another tool).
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
      if (next) setTypingFocusIndex(0);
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
        restoreTyping: isTypingAssistantOpen(),
      });
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.("[data-orb-ui]")) return;
      if (isEditableField(el)) {
        // A control the Orb just executed may move focus into an input on its own
        // (the workspace filter, for instance). Keep "This screen" active during that
        // grace window while still updating the compose target for Type Assist.
        const withinHighlightGrace =
          highlightActiveRef.current &&
          Date.now() - highlightExecutedAtRef.current < HIGHLIGHT_EXECUTE_FOCUS_GRACE_MS;
        if (!withinHighlightGrace) {
          setHighlightActive(false);
        }
        const existing = getComposeTarget();
        if (existing?.el !== el) {
          closeTypingAssistant(false);
          publishComposeTarget(el, inferComposeLabel(el));
        }
      }
    };

    const onKeyboardState = (e: Event) => {
      const detail = (e as CustomEvent<KeyboardDockState>).detail;
      setPangaKb(detail ?? getKeyboardDockState());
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
    window.addEventListener(KEYBOARD_STATE_EVENT, onKeyboardState);
    document.addEventListener("focusin", onFocusIn);
    const currentCompose = getComposeTarget();
    if (currentCompose && currentCompose.el.isConnected) {
      setComposeTarget(currentCompose);
    }
    setTypingOpen(isTypingAssistantOpen());
    setPangaKb(getKeyboardDockState());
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
      window.removeEventListener(KEYBOARD_STATE_EVENT, onKeyboardState);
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

  // Scan the layer being driven. A newly opened layer on top (or a pinned layer that
  // closed) puts the Orb back on the topmost layer; otherwise a jump to a lower layer
  // is kept while the person works in it.
  const scanDrivenLayer = useCallback(() => {
    let scan = scanTopmostLayerTargets(pinnedLayerRef.current);
    if (scan.topRoot !== topLayerRef.current) {
      topLayerRef.current = scan.topRoot;
      if (pinnedLayerRef.current) {
        pinnedLayerRef.current = null;
        scan = scanTopmostLayerTargets(null);
      }
    }
    const nextRoot = scan.layerRoots[(scan.layerIndex + 1) % scan.layerRoots.length];
    setLayerInfo((prev) => {
      const nextLabel = nextRoot ? describeLayerRoot(nextRoot) : "Page";
      return prev.count === scan.layerRoots.length && prev.nextLabel === nextLabel
        ? prev
        : { count: scan.layerRoots.length, nextLabel };
    });
    return scan;
  }, []);

  const refreshHighlightScan = useCallback((preferredEl?: HTMLElement | null) => {
    const { targets } = scanDrivenLayer();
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
  }, [scanDrivenLayer]);

  const startScreenHighlight = useCallback(() => {
    window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "this_screen" } }));
    setRingOpen(false);
    setRingRotationOffset(0);
    setActiveSheet(null);
    pinnedLayerRef.current = null;
    topLayerRef.current = null;
    const { layerRoot, targets } = scanDrivenLayer();
    if (targets.length === 0) {
      setHighlightTargets([]);
      setHighlightIndex(0);
      setHighlightActive(false);
      showToast("No actionable controls found on this screen.", "info");
      return;
    }
    const initialIdx = findInitialViewportHighlightIndex(
      targets,
      layerRoot,
      viewport.w,
      viewport.h,
    );
    const chosen = targets[initialIdx];
    setHighlightTargets(targets);
    setHighlightIndex(initialIdx);
    setHighlightActive(true);
    if (
      chosen &&
      (chosen.rect.width > 0 || chosen.rect.height > 0) &&
      !isTargetInViewportSegment(chosen, layerRoot, viewport.w, viewport.h)
    ) {
      chosen.element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }, [viewport.w, viewport.h, scanDrivenLayer]);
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
      if (isScreenLinkExtractActive()) return;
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
      if (isScreenLinkExtractActive()) return;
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
    [viewport.w, viewport.h, viewport.vvHeight, viewport.vvOffsetTop, pangaKb.open, pangaKb.height],
  );
  const keyboardOpen = bounds.keyboardOpen;

  const restX = xFromFraction(savedPos.xFraction, savedPos.side, diameter, viewport.w, EDGE_MARGIN_PX);
  // Snap directly above the on-screen keyboard when keyboard is open.
  const restY = keyboardOpen
    ? Math.max(bounds.minTop, bounds.maxBottom - diameter)
    : yFromFraction(savedPos.yFraction, diameter, bounds);

  const resolvedRest = useMemo(
    () =>
      dragCoords
        ? {
            x: dragCoords.x,
            y: dragCoords.y,
            effectiveSide: (dragCoords.x + diameter / 2 < viewport.w / 2 ? "left" : "right") as OrbSide,
          }
        : resolveNonOverlappingCoords(restX, restY, diameter, bounds, viewport.w, blockingRects),
    [dragCoords, restX, restY, diameter, bounds, viewport.w, blockingRects],
  );

  const curX = resolvedRest.x;
  const curY = resolvedRest.y;
  const effectiveSide: OrbSide =
    resolvedRest.effectiveSide ?? (curX + diameter / 2 < viewport.w / 2 ? "left" : "right");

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

  const jumpHighlightLayer = useCallback(() => {
    wakeOrb();
    triggerHaptic(8);
    const { layerRoots, layerIndex } = scanTopmostLayerTargets(pinnedLayerRef.current);
    if (layerRoots.length < 2) return;
    const nextIdx = (layerIndex + 1) % layerRoots.length;
    pinnedLayerRef.current = nextIdx === 0 ? null : layerRoots[nextIdx];
    const { targets, layerRoot } = scanDrivenLayer();
    if (targets.length === 0) {
      pinnedLayerRef.current = null;
      showToast("No actionable controls in that layer.", "info");
      return;
    }
    const initialIdx = findInitialViewportHighlightIndex(targets, layerRoot, viewport.w, viewport.h);
    setHighlightTargets(targets);
    setHighlightIndex(initialIdx);
    targets[initialIdx]?.element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [wakeOrb, scanDrivenLayer, viewport.w, viewport.h]);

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
      if (activeCompose?.el && activeCompose.el.isConnected) {
        focusComposerSync(activeCompose.el, { openTypingAssistant: true });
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
      case "paste":
        setActiveSheet(null);
        void pasteWithFeedback();
        break;
      case "hide_orb":
        setActiveSheet(null);
        setHighlightActive(false);
        setOrbHidden(true);
        showToast("Orb hidden. Show it again from Menu.", "info");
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

  function handleSelectStaticTool(id: OrbStaticToolId) {
    wakeOrb();
    if (id === "search") {
      triggerHaptic(8);
      setHighlightActive(false);
      setRingOpen(false);
      setRingRotationOffset(0);
      setWheelTargetEl(null);
      closeTypingAssistant(false);
      if (
        document.activeElement instanceof HTMLElement &&
        isEditableField(document.activeElement)
      ) {
        document.activeElement.blur();
      }
      window.dispatchEvent(
        new CustomEvent("panga-close-overlays", { detail: { except: "search" } }),
      );
      window.dispatchEvent(
        new CustomEvent("panga-open-search", { detail: { focus: false } }),
      );
      return;
    }
    if (id === "tabs") {
      triggerHaptic(8);
      setHighlightActive(false);
      setRingOpen(false);
      setRingRotationOffset(0);
      setWheelTargetEl(null);
      closeTypingAssistant(false);
      window.dispatchEvent(
        new CustomEvent("panga-close-overlays", { detail: { except: "orb_tabs" } }),
      );
      setActiveSheet("tabs");
      return;
    }
    if (id === "paste") {
      handleSelectRemoteItem("paste");
      return;
    }
    setWheelTargetEl(null);
    closeTypingAssistant(false);
    handleSelectRemoteItem(id);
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
      const { xFraction, side } = clampOrbX(
        state.originX + dx,
        diameter,
        viewport.w,
        EDGE_MARGIN_PX,
      );
      const { yFraction } = clampOrbY(state.originY + dy, diameter, bounds);
      setOrbPosition(orientation, { side, xFraction, yFraction });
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
    const curXFraction = savedPos.xFraction ?? (savedPos.side === "left" ? 0 : 1);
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
      setOrbPosition(orientation, {
        side: savedPos.side,
        xFraction: curXFraction,
        yFraction: savedPos.yFraction - step,
      });
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOrbPosition(orientation, {
        side: savedPos.side,
        xFraction: curXFraction,
        yFraction: savedPos.yFraction + step,
      });
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      const nextXFrac = Math.max(0, curXFraction - step);
      setOrbPosition(orientation, {
        side: nextXFrac < 0.5 ? "left" : "right",
        xFraction: nextXFrac,
        yFraction: savedPos.yFraction,
      });
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const nextXFrac = Math.min(1, curXFraction + step);
      setOrbPosition(orientation, {
        side: nextXFrac < 0.5 ? "left" : "right",
        xFraction: nextXFrac,
        yFraction: savedPos.yFraction,
      });
    }
  }

  const nearLeftEdge = curX <= EDGE_MARGIN_PX + 8;
  const nearRightEdge = curX >= viewport.w - diameter - EDGE_MARGIN_PX - 8;
  const tuckClass =
    tucked && !dragging
      ? nearLeftEdge
        ? " pg-orb-tucked-left"
        : nearRightEdge
          ? " pg-orb-tucked-right"
          : " pg-orb-tucked-soft"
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

  const pangaKbSlot =
    pangaKb.open && typeof document !== "undefined"
      ? document.getElementById("panga-kb-orb-slot")
      : null;
  const dockTypeBarInKb = Boolean(pangaKbSlot && pangaKb.open && (activeCompose || pangaKb.target));
  const micEligible =
    voiceState.listening || (voiceState.available && (voiceState.hasTarget || Boolean(activeCompose || pangaKb.target)));
  const showMicAbove = !keyboardOpen && !dockTypeBarInKb && micEligible;
  const showTypingBar =
    !dockTypeBarInKb && !ringOpen && activeSheet === null && !highlightActive && typingOpen && Boolean(activeCompose);
  const showKeyboardTrigger = Boolean(activeCompose) && !dockTypeBarInKb;
  const showStaticTools = !dragging && prefs.staticTools.length > 0;
  const showComposeBar =
    !ringOpen &&
    activeSheet === null &&
    (showMicAbove || showKeyboardTrigger || showStaticTools);
  const showThumbControls =
    activeSheet === null && !dragging && (ringOpen || highlightActive || showTypingBar);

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

  // Layer-jump button: sits beside the Execute button, on the side away from Back/Forward.
  const showLayerJump = highlightActive && showThumbControls && layerInfo.count > 1;
  const layerBtnTop = Math.round(
    Math.min(
      Math.max(8, anchors.placement === "below"
        ? anchors.execute.top - anchors.execute.size - 10
        : anchors.execute.top + anchors.execute.size + 10),
      Math.max(8, ringViewportH - anchors.execute.size - 12),
    ),
  );

  const composeGap = 6;
  const composeH = prefs.largeControls ? 44 : 38;
  const aboveNavAnchorTop =
    showThumbControls && anchors.placement === "above" ? anchors.back.top : curY;
  const belowNavAnchorBottom =
    showThumbControls && anchors.placement === "below"
      ? anchors.back.top + anchors.back.height
      : curY + diameter;
  const canComposeAbove = aboveNavAnchorTop - composeH - composeGap >= bounds.minTop;
  const canComposeBelow = belowNavAnchorBottom + composeH + composeGap <= bounds.maxBottom;

  const composeBarTop =
    showThumbControls && anchors.placement === "above"
      ? canComposeBelow
        ? belowNavAnchorBottom + composeGap
        : Math.max(8, aboveNavAnchorTop - composeH - composeGap)
      : canComposeAbove
        ? Math.max(8, aboveNavAnchorTop - composeH - composeGap)
        : Math.min(bounds.maxBottom - composeH, belowNavAnchorBottom + composeGap);

  const floatingBarLeft =
    effectiveSide === "left"
      ? Math.max(EDGE_MARGIN_PX, Math.min(curX, Math.max(EDGE_MARGIN_PX, viewport.w - 220)))
      : undefined;
  const floatingBarRight =
    effectiveSide === "right"
      ? Math.max(
          EDGE_MARGIN_PX,
          Math.min(viewport.w - (curX + diameter), Math.max(EDGE_MARGIN_PX, viewport.w - 220)),
        )
      : undefined;

  // Place original horizontal Type assist bar clear of Orb, compose bar, and Back/Forward/Execute thumb buttons.
  const preventFocusLoss = (e: { preventDefault(): void }) => e.preventDefault();
  const navMinTop = showThumbControls
    ? Math.min(anchors.back.top, anchors.forward.top, anchors.execute.top)
    : curY;
  const navMaxBottom = showThumbControls
    ? Math.max(
        anchors.back.top + anchors.back.height,
        anchors.forward.top + anchors.forward.height,
        anchors.execute.top + anchors.execute.size,
      )
    : curY + diameter;
  const occupiedMinTop = Math.min(
    curY,
    navMinTop,
    showComposeBar ? composeBarTop : curY,
  );
  const occupiedMaxBottom = Math.max(
    curY + diameter,
    navMaxBottom,
    showComposeBar ? composeBarTop + composeH + 4 : curY + diameter,
  );
  const stripHeight = prefs.largeControls ? 54 : 46;
  const aboveOrbTop = occupiedMinTop - stripHeight - 8;
  const belowOrbTop = occupiedMaxBottom + 8;
  const typingToolsDockTop =
    aboveOrbTop >= bounds.minTop
      ? aboveOrbTop
      : belowOrbTop + stripHeight <= bounds.maxBottom
        ? belowOrbTop
        : Math.max(bounds.minTop, Math.min(bounds.maxBottom - stripHeight, bounds.minTop));

  const canUseWheelOnTarget = Boolean(activeCompose && !activeCompose.el.closest(".wt-zone"));
  const isWheelForActive = Boolean(
    canUseWheelOnTarget && activeCompose && wheelTargetEl === activeCompose.el,
  );
  const showWheelTyper = Boolean(
    isWheelForActive && activeCompose && !ringOpen && !highlightActive && activeSheet === null,
  );

  const typingStripItems = useMemo(() => {
    if (!activeCompose) return [];
    const items: Array<{
      id: ComposeActionId | "wheel_typer";
      shortLabel: string;
      ariaLabel: string;
      title: string;
      kind: "save" | "active" | "tool" | "close";
    }> = [
      {
        id: "save",
        shortLabel: "Save",
        ariaLabel: `Save ${activeCompose.label}`,
        title: `Save ${activeCompose.label}`,
        kind: "save",
      },
      ...(canUseWheelOnTarget
        ? [
            {
              id: "wheel_typer" as const,
              shortLabel: isWheelForActive ? "Wheel ✓" : "Wheel",
              ariaLabel: isWheelForActive
                ? `Close Wheel Typer for ${activeCompose.label}`
                : `Use Wheel Typer in ${activeCompose.label}`,
              title: isWheelForActive
                ? `Close Wheel Typer for ${activeCompose.label}`
                : `Use Wheel Typer in ${activeCompose.label}`,
              kind: (isWheelForActive ? "active" : "tool") as "active" | "tool",
            },
          ]
        : []),
      ...prefs.typingAssistantItems.map((toolId) => {
        const def = TYPING_ITEM_DEFS[toolId];
        return {
          id: toolId,
          shortLabel: def.shortLabel,
          ariaLabel: def.ariaLabel,
          title: def.label,
          kind: "tool" as const,
        };
      }),
      {
        id: "close",
        shortLabel: "Close",
        ariaLabel: "Close typing assistant",
        title: "Hide typing assistant bar",
        kind: "close",
      },
    ];
    return items;
  }, [activeCompose, canUseWheelOnTarget, isWheelForActive, prefs.typingAssistantItems]);

  const activeTypingIndex =
    typingStripItems.length > 0 ? Math.min(typingFocusIndex, typingStripItems.length - 1) : 0;
  const focusedTypingBarItem = showTypingBar
    ? typingStripItems[activeTypingIndex] ?? null
    : null;

  const ringBaseItems: RingOptionId[] = activeCompose
    ? [...prefs.remoteItems, "__typing__"]
    : [...prefs.remoteItems];
  const visibleRingItems = getVisibleRingItems(ringBaseItems, ringRotationOffset);
  const focusedRingId = ringOpen
    ? visibleRingItems[getMiddleFocusIndex(visibleRingItems.length)] ?? null
    : null;

  const activeHighlight = highlightActive ? highlightTargets[highlightIndex] ?? null : null;

  const executeTargetLabel = highlightActive
    ? activeHighlight?.label ?? "highlighted item"
    : showTypingBar
      ? focusedTypingBarItem?.title ?? "typing action"
      : focusedRingId === "__typing__"
        ? "Typing assistant"
        : focusedRingId
          ? REMOTE_ITEM_DEFS[focusedRingId].label
          : "focused action";

  const handleStepSelection = (delta: 1 | -1) => {
    wakeOrb();
    triggerHaptic(8);
    if (highlightActive) {
      if (highlightTargets.length === 0) return;
      const n = highlightTargets.length;
      const nextIdx = (highlightIndex + delta + n) % n;
      setHighlightIndex(nextIdx);
      highlightTargets[nextIdx]?.element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      if (highlightScanTimerRef.current !== null) {
        window.clearTimeout(highlightScanTimerRef.current);
      }
      highlightScanTimerRef.current = window.setTimeout(() => {
        highlightScanTimerRef.current = null;
        if (mountedRef.current) refreshHighlightPositions();
      }, 0);
      return;
    }
    if (showTypingBar) {
      const n = typingStripItems.length;
      if (n === 0) return;
      const nextIdx = (activeTypingIndex + delta + n) % n;
      setTypingFocusIndex(nextIdx);
      const targetBtn = typingStripRef.current?.querySelectorAll<HTMLButtonElement>("button")[nextIdx];
      targetBtn?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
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
        focusComposerSync(el);
        return;
      }
      highlightExecutedAtRef.current = Date.now();
      el.focus?.();
      el.click();
      if (highlightScanTimerRef.current !== null) {
        window.clearTimeout(highlightScanTimerRef.current);
      }
      highlightScanTimerRef.current = window.setTimeout(() => {
        highlightScanTimerRef.current = null;
        if (mountedRef.current) refreshHighlightScan(el);
      }, 20);
      return;
    }
    if (showTypingBar && focusedTypingBarItem) {
      if (focusedTypingBarItem.id === "close") {
        setWheelTargetEl(null);
        closeTypingAssistant(true);
      } else if (focusedTypingBarItem.id === "wheel_typer") {
        if (activeCompose) {
          setWheelTargetEl((prev) => (prev === activeCompose.el ? null : activeCompose.el));
        }
      } else {
        applyComposeAction(focusedTypingBarItem.id);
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
            ...(floatingBarLeft !== undefined ? { left: floatingBarLeft } : {}),
            ...(floatingBarRight !== undefined ? { right: floatingBarRight } : {}),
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
          {showStaticTools &&
            prefs.staticTools.map((toolId) => {
              const def = STATIC_TOOL_DEFS[toolId];
              const pillClass =
                toolId === "search"
                  ? "pg-orb-search-pill pg-orb-static-pill clickable"
                  : toolId === "tabs"
                    ? "pg-orb-tabs-pill pg-orb-static-pill clickable"
                    : "pg-orb-static-pill clickable";
              const titleText = toolId === "tabs" ? "Switch tab" : def.ariaLabel;
              return (
                <button
                  key={toolId}
                  type="button"
                  data-orb-ui
                  data-voice-ui
                  data-static-tool={toolId}
                  className={pillClass}
                  aria-label={def.ariaLabel}
                  title={titleText}
                  onMouseDown={preventFocusLoss}
                  onPointerDown={preventFocusLoss}
                  onClick={() => handleSelectStaticTool(toolId)}
                >
                  <OrbToolIcon id={toolId} size={15} />
                  <span className="sr-only">{toolId === "search" ? "Global search" : def.label}</span>
                </button>
              );
            })}
          {showKeyboardTrigger && activeCompose && (
            <button
              type="button"
              data-orb-ui
              data-voice-ui
              className={`pg-orb-type-pill pg-orb-keyboard-btn clickable${showTypingBar ? " pg-orb-type-pill-on" : ""}`}
              aria-label={
                showTypingBar
                  ? `Close typing assistant for ${activeCompose.label}`
                  : `Open keyboard for ${activeCompose.label}`
              }
              aria-pressed={showTypingBar}
              title={
                showTypingBar
                  ? `Hide typing assistant bar for ${activeCompose.label}`
                  : `Open typing assistant bar for ${activeCompose.label}`
              }
              onMouseDown={preventFocusLoss}
              onPointerDown={preventFocusLoss}
              onClick={() => {
                if (showTypingBar) {
                  setWheelTargetEl(null);
                  closeTypingAssistant(false);
                } else {
                  setHighlightActive(false);
                  focusComposerSync(activeCompose.el, { openTypingAssistant: true });
                }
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

      {showTypingBar && activeCompose && (
        <div
          ref={typingStripRef}
          className="pg-orb-typing-strip"
          data-orb-ui
          data-voice-ui
          role="toolbar"
          aria-label="Orb typing assistant"
          style={{
            top: typingToolsDockTop,
            left: EDGE_MARGIN_PX,
            maxWidth: Math.max(180, viewport.w - EDGE_MARGIN_PX * 2),
          }}
        >
          {typingStripItems.map((item, idx) => {
            const isFocused = idx === activeTypingIndex;
            const kindClass =
              item.kind === "save"
                ? " pg-orb-tool-pill-save"
                : item.kind === "active"
                  ? " pg-orb-tool-pill-active"
                  : item.kind === "close"
                    ? " pg-orb-tool-pill-close"
                    : "";
            const focusedClass = isFocused ? " pg-orb-tool-pill-focused" : "";
            return (
              <button
                key={item.id}
                type="button"
                data-orb-ui
                data-voice-ui
                data-typing-focus={isFocused ? "true" : undefined}
                className={`pg-orb-tool-pill${kindClass}${focusedClass} clickable`}
                aria-label={item.ariaLabel}
                aria-pressed={item.id === "wheel_typer" ? isWheelForActive : undefined}
                title={item.title}
                onMouseDown={preventFocusLoss}
                onPointerDown={preventFocusLoss}
                onClick={() => {
                  setTypingFocusIndex(idx);
                  if (item.id === "close") {
                    setWheelTargetEl(null);
                    closeTypingAssistant(true);
                  } else if (item.id === "wheel_typer") {
                    setWheelTargetEl((prev) =>
                      prev === activeCompose.el ? null : activeCompose.el,
                    );
                  } else {
                    applyComposeAction(item.id);
                  }
                }}
              >
                {item.shortLabel}
              </button>
            );
          })}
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
        onMouseDown={preventFocusLoss}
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

      {!prefs.firstRunHintDismissed && !ringOpen && !highlightActive && activeSheet === null && !dragging && !showMicAbove && !showKeyboardTrigger && !showTypingBar && (
        <div
          className="pg-orb-hint"
          data-orb-ui
          role="region"
          aria-label="Orb hint"
          style={{
            top:
              curY - bounds.minTop >= 60
                ? showComposeBar && composeBarTop < curY
                  ? Math.max(bounds.minTop, composeBarTop - 52)
                  : curY - 56
                : Math.min(
                    bounds.maxBottom - 44,
                    showComposeBar && composeBarTop >= curY
                      ? composeBarTop + composeH + 6
                      : curY + diameter + 8,
                  ),
            ...(floatingBarLeft !== undefined ? { left: floatingBarLeft } : {}),
            ...(floatingBarRight !== undefined ? { right: floatingBarRight } : {}),
          }}
        >
          <span>Tap for remote · Drag anywhere · Hold to dictate</span>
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
                : showTypingBar
                  ? "Previous typing assistant button"
                  : "Previous Orb option"
            }
            title={
              highlightActive
                ? "Select previous highlighted item"
                : showTypingBar
                  ? "Select previous typing button"
                  : "Select previous option"
            }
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
                : showTypingBar
                  ? "Next typing assistant button"
                  : "Next Orb option"
            }
            title={
              highlightActive
                ? "Select next highlighted item"
                : showTypingBar
                  ? "Select next typing button"
                  : "Select next option"
            }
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
          {showLayerJump && (
            <button
              type="button"
              data-testid="panga-orb-layer-jump"
              data-orb-ui
              data-voice-ui
              className="pg-orb-execute-btn pg-orb-layer-btn clickable"
              style={{
                left: anchors.execute.left,
                top: layerBtnTop,
                width: anchors.execute.size,
                height: anchors.execute.size,
              }}
              aria-label={`Jump to ${layerInfo.nextLabel}`}
              title={`Jump to ${layerInfo.nextLabel}`}
              onMouseDown={preventFocusLoss}
              onPointerDown={preventFocusLoss}
              onClick={jumpHighlightLayer}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="12 2 2 7 12 12 22 7 12 2" />
                <polyline points="2 17 12 22 22 17" />
                <polyline points="2 12 12 17 22 12" />
              </svg>
            </button>
          )}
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

      {activeSheet === "quick_links" && (
        <Suspense fallback={null}>
          <OrbQuickLinksSheet
            open
            side={effectiveSide}
            onClose={() => setActiveSheet(null)}
            onBack={() => {
              setActiveSheet(null);
              setRingOpen(true);
            }}
          />
        </Suspense>
      )}

      {activeSheet === "go_to" && (
        <Suspense fallback={null}>
          <OrbGoToSheet
            open
            side={effectiveSide}
            onClose={() => setActiveSheet(null)}
            onBack={() => {
              setActiveSheet(null);
              setRingOpen(true);
            }}
          />
        </Suspense>
      )}

      {activeSheet === "tabs" && (
        <Suspense fallback={null}>
          <OrbTabsSheet
            open
            side={effectiveSide}
            onClose={() => setActiveSheet(null)}
          />
        </Suspense>
      )}

      <OrbScreenHighlighter
        open={highlightActive}
        targets={highlightTargets}
        activeIndex={highlightIndex}
        viewportW={viewport.w}
        viewportH={viewport.h}
      />

      {Boolean(globalLinkReq) && (
        <Suspense fallback={null}>
          <ResourceLinkPickerModal
            open={Boolean(globalLinkReq)}
            initialLabel={globalLinkReq?.selectedText ?? ""}
            onClose={() => {
              const req = globalLinkReq;
              setGlobalLinkReq(null);
              if (req?.el && req.el.isConnected) {
                requestAnimationFrame(() => {
                  if (!req.el.isConnected) return;
                  focusComposerSync(req.el, {
                    caretOffset: req.end,
                    openTypingAssistant: req.restoreTyping,
                  });
                });
              }
            }}
            onInsert={(tokenText) => {
              if (!globalLinkReq) return;
              const { el, start, end, restoreTyping } = globalLinkReq;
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
                requestAnimationFrame(() => {
                  if (!el.isConnected) return;
                  focusComposerSync(el, {
                    caretOffset: nextCaret,
                    openTypingAssistant: restoreTyping,
                  });
                });
              }
            }}
          />
        </Suspense>
      )}
      {showWheelTyper && activeCompose && (
        <Suspense fallback={null}>
          <OrbWheelTyper
            target={activeCompose.el}
            label={activeCompose.label}
            minTop={bounds.minTop}
            viewportH={viewport.h}
            onClose={() => setWheelTargetEl(null)}
          />
        </Suspense>
      )}
      {dockTypeBarInKb && pangaKbSlot && createPortal(
        <div
          className="panga-kb-orb-bar"
          data-orb-ui
          data-voice-ui
          role="toolbar"
          aria-label="Orb typing bar"
        >
          <button
            type="button"
            data-orb-ui
            data-voice-ui
            className="pg-orb-tool-pill clickable"
            aria-label="Undo"
            title="Undo"
            onMouseDown={preventFocusLoss}
            onPointerDown={preventFocusLoss}
            onClick={() => applyComposeAction("undo")}
          >
            Undo
          </button>
          <button
            type="button"
            data-orb-ui
            data-voice-ui
            className="pg-orb-tool-pill clickable"
            aria-label="Redo"
            title="Redo"
            onMouseDown={preventFocusLoss}
            onPointerDown={preventFocusLoss}
            onClick={() => applyComposeAction("redo")}
          >
            Redo
          </button>
          <button
            type="button"
            data-orb-ui
            data-voice-ui
            className="pg-orb-tool-pill clickable"
            aria-label="Add link"
            title="Add link"
            onMouseDown={preventFocusLoss}
            onPointerDown={preventFocusLoss}
            onClick={() => applyComposeAction("add_link")}
          >
            Link
          </button>
          {micEligible && (
            <button
              type="button"
              data-voice-ui
              data-orb-ui
              className={`pg-orb-voice-pill panga-kb-orb-mic clickable${voiceState.listening ? " pg-orb-voice-pill-on" : ""}`}
              aria-label={voiceState.listening ? "Stop voice dictation" : "Dictate into active field"}
              aria-pressed={voiceState.listening}
              onMouseDown={preventFocusLoss}
              onPointerDown={preventFocusLoss}
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent("panga-voice-toggle", {
                    detail: { target: activeCompose?.el ?? pangaKb.target ?? undefined },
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
        </div>,
        pangaKbSlot,
      )}
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(orbNode, document.body);
}

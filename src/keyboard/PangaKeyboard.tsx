import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadPack, predict, type Language, type Learned, type Pack } from "../wheel/predict";
import { learnWord, loadLearned } from "../wheel/storage";
import { prevWordOffset } from "../components/thoughtTokens";
import { showToast } from "../components/ui";
import {
  applyComposeAction,
  getComposeTarget,
  publishComposeTarget,
  recordComposeSnapshot,
  setElementValueAndCaret,
  triggerSaveForTarget,
} from "../components/orb/orbCompose";
import { useOrbPrefs } from "../components/orb/orbPrefs";
import { TYPING_ITEM_DEFS } from "../components/orb/remoteItems";
import { getLastVoiceState, type VoiceStateSnapshot } from "../voice/VoiceProvider";
import {
  hasNativeKeyboardOverride,
  isEligibleForPangaKeyboard,
  setKeyboardDockState,
  type EditableTextElement,
} from "./keyboardInputMode";
import {
  ALPHA_ROWS,
  DEV_BRACKET_ROW,
  DEV_CONTROL_ROW,
  DEV_OPERATOR_ROW,
  MORE_SYMBOL_ROWS,
  NUMBER_ROW,
  SYMBOL_ROWS,
  type KeyboardLayer,
} from "./keyboardLayout";
import {
  FLOATING_DOCK_SNAP_PX,
  KEY_HEIGHT_BY_SCALE,
  clampFloatingLayout,
  createDefaultFloatingLayout,
  getKeyboardOrientation,
  resetAllFloatingLayouts,
  saveFloatingLayoutForOrientation,
  useKeyboardPrefs,
  type FloatingKeyboardLayout,
  type KeyboardHeightScale,
  type KeyboardOrientation,
} from "./keyboardPrefs";
import { matchSwipeWord, type SwipeSample } from "./swipe";

type ShiftMode = "off" | "once" | "lock";

interface LastSwipeInfo {
  wordStart: number;
  wordEnd: number;
  word: string;
  alternates: string[];
}

interface TrailPoint {
  x: number;
  y: number;
}

const DOUBLE_TAP_MS = 380;
const BACKSPACE_HOLD_DELAY_MS = 380;
const BACKSPACE_REPEAT_MS = 60;
const SPACE_DRAG_STEP_PX = 12;
const BACKSPACE_SWIPE_PX = 36;
const SWIPE_START_PX = 18;
const SWIPE_NOTICE_MS = 1800;

const packCache = new Map<Language, Pack>();

function vibrateKey(enabled: boolean, ms = 8): void {
  if (!enabled) return;
  try {
    navigator.vibrate?.(ms);
  } catch {
    // ignore unsupported vibration API
  }
}

function getCaretRange(el: EditableTextElement): { start: number; end: number } {
  const len = el.value.length;
  try {
    const s = typeof el.selectionStart === "number" ? el.selectionStart : len;
    const e = typeof el.selectionEnd === "number" ? el.selectionEnd : s;
    return {
      start: Math.max(0, Math.min(s, len)),
      end: Math.max(0, Math.min(Math.max(s, e), len)),
    };
  } catch {
    return { start: len, end: len };
  }
}

function moveCaret(el: EditableTextElement, pos: number): void {
  const clamped = Math.max(0, Math.min(pos, el.value.length));
  try {
    el.focus();
    el.setSelectionRange?.(clamped, clamped);
    el.dispatchEvent(new Event("select", { bubbles: true }));
  } catch {
    // ignore inputs disallowing setSelectionRange
  }
}

function moveCaretVertical(el: EditableTextElement, direction: -1 | 1): void {
  const { start, end } = getCaretRange(el);
  const pos = direction < 0 ? start : end;
  const text = el.value;
  if (!(el instanceof HTMLTextAreaElement)) {
    moveCaret(el, direction < 0 ? 0 : text.length);
    return;
  }
  const lineStart = text.lastIndexOf("\n", Math.max(0, pos - 1)) + 1;
  const col = pos - lineStart;
  if (direction < 0) {
    if (lineStart === 0) {
      moveCaret(el, 0);
      return;
    }
    const prevEnd = lineStart - 1;
    const prevStart = text.lastIndexOf("\n", Math.max(0, prevEnd - 1)) + 1;
    const prevLen = prevEnd - prevStart;
    moveCaret(el, prevStart + Math.min(col, prevLen));
    return;
  }
  const nextBreak = text.indexOf("\n", pos);
  if (nextBreak === -1) {
    moveCaret(el, text.length);
    return;
  }
  const nextStart = nextBreak + 1;
  const nextEndRaw = text.indexOf("\n", nextStart);
  const nextEnd = nextEndRaw === -1 ? text.length : nextEndRaw;
  moveCaret(el, nextStart + Math.min(col, nextEnd - nextStart));
}

function insertText(el: EditableTextElement, text: string): { start: number; end: number } {
  const { start, end } = getCaretRange(el);
  recordComposeSnapshot(el, el.value, end);
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  const caret = start + text.length;
  setElementValueAndCaret(el, next, caret, caret);
  recordComposeSnapshot(el, next, caret);
  return { start, end: caret };
}

function deleteBackward(el: EditableTextElement): void {
  const { start, end } = getCaretRange(el);
  if (start === 0 && end === 0) return;
  recordComposeSnapshot(el, el.value, end);
  if (end > start) {
    const next = el.value.slice(0, start) + el.value.slice(end);
    setElementValueAndCaret(el, next, start, start);
    recordComposeSnapshot(el, next, start);
    return;
  }
  // Delete a full Unicode code point (handles surrogate pairs cleanly).
  const before = el.value.slice(0, start);
  const chars = Array.from(before);
  chars.pop();
  const nextBefore = chars.join("");
  const next = nextBefore + el.value.slice(end);
  const caret = nextBefore.length;
  setElementValueAndCaret(el, next, caret, caret);
  recordComposeSnapshot(el, next, caret);
}

function deletePreviousWord(el: EditableTextElement): void {
  const { start, end } = getCaretRange(el);
  if (end > start) {
    deleteBackward(el);
    return;
  }
  if (start === 0) return;
  const wordStart = prevWordOffset(el.value, start);
  recordComposeSnapshot(el, el.value, end);
  const next = el.value.slice(0, wordStart) + el.value.slice(end);
  setElementValueAndCaret(el, next, wordStart, wordStart);
  recordComposeSnapshot(el, next, wordStart);
}

function dispatchCtrlShortcut(el: EditableTextElement, key: string): void {
  const lower = key.toLowerCase();
  const ev = new KeyboardEvent("keydown", {
    key: lower,
    code: lower.length === 1 ? `Key${lower.toUpperCase()}` : key,
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  const notPrevented = el.dispatchEvent(ev);
  if (!notPrevented) return;
  if (lower === "a") {
    try {
      el.focus();
      el.setSelectionRange?.(0, el.value.length);
    } catch {
      // ignore unsupported inputs
    }
    return;
  }
  if (lower === "z") {
    applyComposeAction("undo");
    return;
  }
  if (lower === "y") {
    applyComposeAction("redo");
  }
}

export default function PangaKeyboard() {
  const { prefs, enabled, updatePrefs } = useKeyboardPrefs();
  const [target, setTarget] = useState<EditableTextElement | null>(null);
  const [hiddenForEl, setHiddenForEl] = useState<EditableTextElement | null>(null);
  const [layer, setLayer] = useState<KeyboardLayer>("alpha");
  const [shift, setShift] = useState<ShiftMode>("off");
  const [pack, setPack] = useState<Pack | null>(() => packCache.get(prefs.language) ?? null);
  const [learned, setLearned] = useState<Learned>(() => loadLearned(prefs.language));
  const [beforeCaret, setBeforeCaret] = useState("");
  const [lastSwipe, setLastSwipe] = useState<LastSwipeInfo | null>(null);
  const [trail, setTrail] = useState<TrailPoint[]>([]);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [devOpen, setDevOpen] = useState(false);
  const [ctrlActive, setCtrlActive] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [swipeNotice, setSwipeNotice] = useState<"No match" | "Loading words" | null>(null);
  const [orientation, setOrientation] = useState<KeyboardOrientation>(() => getKeyboardOrientation());
  const [liveFloat, setLiveFloat] = useState<FloatingKeyboardLayout | null>(null);

  const dockRef = useRef<HTMLDivElement | null>(null);
  const alphaGridRef = useRef<HTMLDivElement | null>(null);
  const lastShiftTapRef = useRef<number>(0);
  const swipeNoticeTimerRef = useRef<number | null>(null);
  const packRetryInFlightRef = useRef<boolean>(false);

  // Backspace hold-repeat + swipe-left delete-word refs
  const bsHoldTimerRef = useRef<number | null>(null);
  const bsRepeatTimerRef = useRef<number | null>(null);
  const bsStartXRef = useRef<number | null>(null);
  const bsSwipedRef = useRef(false);

  // Space drag cursor refs
  const spaceStartXRef = useRef<number | null>(null);
  const spaceAccumPxRef = useRef(0);
  const spaceDraggedRef = useRef(false);

  // Swipe typing gesture refs (with multi-touch commit so fast two-thumb typing drops no letters)
  const swipeActiveRef = useRef(false);
  const swipeMovedRef = useRef(false);
  const swipeStartPxRef = useRef<TrailPoint | null>(null);
  const swipeStartKeyRef = useRef<string | null>(null);
  const swipeSamplesRef = useRef<SwipeSample[]>([]);
  const swipeTrailRef = useRef<TrailPoint[]>([]);
  const swipePointerIdRef = useRef<number | null>(null);

  // Floating drag/resize refs
  const draggingRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const resizingRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originWidth: number;
    originKeyHeight: number;
  } | null>(null);

  const open = Boolean(enabled && target && target.isConnected && target !== hiddenForEl);
  const orbPrefs = useOrbPrefs();
  const [voiceState, setVoiceState] = useState<VoiceStateSnapshot>(() => getLastVoiceState());

  const savedFloatLayout = prefs.floatingLayouts[orientation];
  const activeFloat: FloatingKeyboardLayout | null = useMemo(() => {
    const base = liveFloat ?? (savedFloatLayout?.floating ? savedFloatLayout : null);
    if (!base || !base.floating) return null;
    if (typeof window === "undefined") return base;
    return clampFloatingLayout(
      base,
      window.innerWidth,
      window.innerHeight,
      dockRef.current?.getBoundingClientRect().height || 330,
    );
  }, [liveFloat, savedFloatLayout]);

  const isFloating = Boolean(activeFloat?.floating);
  const effectiveKeyHeight = isFloating
    ? activeFloat!.keyHeight
    : KEY_HEIGHT_BY_SCALE[prefs.heightScale];

  useEffect(() => {
    const onResize = () => {
      const nextOrientation = getKeyboardOrientation();
      setOrientation(nextOrientation);
      setLiveFloat(null);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);

  useEffect(() => {
    const onVoice = (e: Event) => {
      const detail = (e as CustomEvent<Partial<VoiceStateSnapshot>>).detail;
      if (!detail) return;
      setVoiceState({
        listening: Boolean(detail.listening),
        label: detail.label ?? "",
        available: Boolean(detail.available),
        hasTarget: Boolean(detail.hasTarget),
      });
    };
    setVoiceState(getLastVoiceState());
    window.addEventListener("panga-voice-state", onVoice);
    return () => window.removeEventListener("panga-voice-state", onVoice);
  }, []);

  const refreshCaretContext = useCallback((el: EditableTextElement | null) => {
    if (!el || !el.isConnected) {
      setBeforeCaret("");
      return;
    }
    const { start } = getCaretRange(el);
    setBeforeCaret(el.value.slice(0, start));
  }, []);

  const ensureTargetVisible = useCallback((el: EditableTextElement | null) => {
    if (!el || !el.isConnected) return;
    requestAnimationFrame(() => {
      if (!el.isConnected) return;
      try {
        const vv = window.visualViewport;
        const viewTop = vv?.offsetTop ?? 0;
        const viewBottom = viewTop + (vv?.height ?? window.innerHeight);
        const header = document.querySelector<HTMLElement>(".app-header.sk-header, .app-header");
        const headerRect = header?.getBoundingClientRect();
        const headerBottom = headerRect && headerRect.height > 0 && headerRect.top <= viewTop + 8 ? headerRect.bottom : viewTop;
        const safeTop = Math.max(viewTop, headerBottom) + 12;

        const elRect = el.getBoundingClientRect();
        const dockRect = dockRef.current?.getBoundingClientRect();
        let kbTop = viewBottom;
        if (dockRect && dockRect.height > 0) {
          const overlapsHoriz = dockRect.left < elRect.right && dockRect.right > elRect.left;
          if (!isFloating || overlapsHoriz) {
            kbTop = Math.min(kbTop, dockRect.top);
          }
        }
        const safeBottom = Math.max(safeTop + 44, kbTop - 12);

        // If layout hasn't given dimensions (e.g. jsdom), fall back safely.
        if (elRect.height === 0 && elRect.width === 0) {
          el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
          return;
        }

        let targetTop = elRect.top;
        let targetBottom = elRect.bottom;

        // Inside a textarea, keep the exact caret line visible inside the textarea AND the viewport.
        if (el instanceof HTMLTextAreaElement) {
          const style = window.getComputedStyle(el);
          const fontSize = Number.parseFloat(style.fontSize) || 15;
          const rawLh = Number.parseFloat(style.lineHeight);
          const lineHeight = Number.isFinite(rawLh) && rawLh > 0 ? rawLh : fontSize * 1.5;
          const padTop = Number.parseFloat(style.paddingTop) || 0;
          const padX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
          const innerWidth = Math.max(80, el.clientWidth - padX);
          const charsPerLine = Math.max(10, Math.floor(innerWidth / (fontSize * 0.56)));
          const caretEnd = getCaretRange(el).end;
          const lines = el.value.slice(0, caretEnd).split("\n");
          let visualLine = 0;
          for (let i = 0; i < lines.length; i += 1) {
            if (i > 0) visualLine += 1;
            const len = lines[i].length;
            if (len > 0) visualLine += Math.floor(len / charsPerLine);
          }
          const lineTopInEl = padTop + visualLine * lineHeight;
          const lineBottomInEl = lineTopInEl + lineHeight;
          const innerMargin = Math.min(lineHeight * 0.75, Math.max(0, (el.clientHeight - lineHeight) / 2));
          if (el.clientHeight > 0) {
            if (lineTopInEl < el.scrollTop + innerMargin) {
              el.scrollTop = Math.max(0, lineTopInEl - innerMargin);
            } else if (lineBottomInEl > el.scrollTop + el.clientHeight - innerMargin) {
              el.scrollTop = Math.max(0, lineBottomInEl - el.clientHeight + innerMargin);
            }
          }
          targetTop = elRect.top + (lineTopInEl - el.scrollTop);
          targetBottom = elRect.top + (lineBottomInEl - el.scrollTop);
        }

        let delta = 0;
        if (targetBottom > safeBottom) {
          delta = targetBottom - safeBottom;
        } else if (targetTop < safeTop) {
          delta = targetTop - safeTop;
        }
        if (Math.abs(delta) < 2) return;

        // Scroll nearest scrollable ancestor first; only scroll window when target is not inside a fixed overlay.
        let scrolled = false;
        let insideFixed = false;
        let node = el.parentElement;
        while (node && node !== document.body && node !== document.documentElement) {
          const cs = window.getComputedStyle(node);
          if (cs.position === "fixed") {
            insideFixed = true;
          }
          const canScrollY =
            (cs.overflowY === "auto" || cs.overflowY === "scroll") &&
            node.scrollHeight > node.clientHeight + 2;
          if (canScrollY) {
            const before = node.scrollTop;
            node.scrollTop = Math.max(0, before + delta);
            const applied = node.scrollTop - before;
            delta -= applied;
            if (Math.abs(applied) >= 1) scrolled = true;
            if (Math.abs(delta) < 2) break;
          }
          node = node.parentElement;
        }
        if (!insideFixed) {
          if (Math.abs(delta) >= 2 && typeof window.scrollBy === "function") {
            window.scrollBy({ top: delta, behavior: "auto" });
          } else if (!scrolled && (targetBottom > safeBottom || targetTop < safeTop)) {
            el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
          }
        }
      } catch {
        // ignore unsupported layout options
      }
    });
  }, [isFloating]);

  const showSwipeNotice = useCallback((msg: "No match" | "Loading words") => {
    if (swipeNoticeTimerRef.current !== null) {
      window.clearTimeout(swipeNoticeTimerRef.current);
      swipeNoticeTimerRef.current = null;
    }
    setSwipeNotice(msg);
    swipeNoticeTimerRef.current = window.setTimeout(() => {
      swipeNoticeTimerRef.current = null;
      setSwipeNotice(null);
    }, SWIPE_NOTICE_MS);
  }, []);

  const ensurePackLoaded = useCallback((lang: Language) => {
    const cached = packCache.get(lang);
    if (cached) {
      setPack(cached);
      return;
    }
    if (packRetryInFlightRef.current) return;
    packRetryInFlightRef.current = true;
    void loadPack(lang)
      .then((loaded) => {
        packCache.set(lang, loaded);
        setPack(loaded);
        setSwipeNotice((prev) => (prev === "Loading words" ? null : prev));
      })
      .catch(() => {
        // Leave suggestions empty if offline chunk fails to load.
      })
      .finally(() => {
        packRetryInFlightRef.current = false;
      });
  }, []);

  // Load real en/sw word pack lazily only when the keyboard is enabled and opens.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLearned(loadLearned(prefs.language));
    const cached = packCache.get(prefs.language);
    if (cached) {
      setPack(cached);
      return;
    }
    setPack(null);
    void loadPack(prefs.language)
      .then((loaded) => {
        packCache.set(prefs.language, loaded);
        if (!cancelled) {
          setPack(loaded);
          setSwipeNotice((prev) => (prev === "Loading words" ? null : prev));
        }
      })
      .catch(() => {
        // Leave suggestions empty if offline chunk fails to load.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, prefs.language]);

  // Listen for focusin/focusout/input/selection changes to dock to the active eligible field.
  useEffect(() => {
    if (!enabled) {
      setTarget(null);
      setHiddenForEl(null);
      setLastSwipe(null);
      return;
    }

    const active = document.activeElement;
    if (isEligibleForPangaKeyboard(active) && !hasNativeKeyboardOverride(active)) {
      setTarget(active);
      refreshCaretContext(active);
    }

    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as Element | null;
      if (!el || el.closest("[data-panga-kb]") || el.closest("[data-orb-ui]")) return;
      if (isEligibleForPangaKeyboard(el) && !hasNativeKeyboardOverride(el)) {
        setTarget(el);
        setHiddenForEl(null);
        setLastSwipe(null);
        refreshCaretContext(el);
        ensureTargetVisible(el);
      } else {
        setTarget(null);
        setLastSwipe(null);
      }
    };

    const onFocusOut = (e: FocusEvent) => {
      const related = e.relatedTarget as Element | null;
      if (related?.closest?.("[data-panga-kb]") || related?.closest?.("[data-orb-ui]")) {
        return;
      }
      // Small delay so button taps that programmatically refocus don't flicker the keyboard shut.
      window.setTimeout(() => {
        const cur = document.activeElement;
        if (cur?.closest?.("[data-panga-kb]") || cur?.closest?.("[data-orb-ui]")) return;
        if (isEligibleForPangaKeyboard(cur) && !hasNativeKeyboardOverride(cur)) {
          setTarget(cur);
          refreshCaretContext(cur);
        } else {
          setTarget(null);
          setLastSwipe(null);
        }
      }, 60);
    };

    const onInputOrSelect = (e: Event) => {
      const el = e.target;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (isEligibleForPangaKeyboard(el)) {
          refreshCaretContext(el);
          if (el === document.activeElement) {
            ensureTargetVisible(el);
          }
        }
      }
    };

    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("input", onInputOrSelect, true);
    document.addEventListener("select", onInputOrSelect, true);
    document.addEventListener("keyup", onInputOrSelect, true);
    document.addEventListener("click", onInputOrSelect, true);
    return () => {
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      document.removeEventListener("input", onInputOrSelect, true);
      document.removeEventListener("select", onInputOrSelect, true);
      document.removeEventListener("keyup", onInputOrSelect, true);
      document.removeEventListener("click", onInputOrSelect, true);
    };
  }, [enabled, refreshCaretContext, ensureTargetVisible]);

  // Publish exact docked height (or floating flag) so .app-shell, modals, sheets, and Orb behave cleanly.
  useEffect(() => {
    if (!open || !target) {
      setToolsOpen(false);
      setSettingsOpen(false);
      setKeyboardDockState({ open: false, height: 0, target: null, toolsOpen: false, floating: false });
      return;
    }

    const publishHeight = () => {
      const h = dockRef.current?.getBoundingClientRect().height || 312;
      setKeyboardDockState({ open: true, height: h, target, toolsOpen, floating: isFloating });
      ensureTargetVisible(target);
    };

    publishHeight();
    const ro =
      typeof ResizeObserver !== "undefined" && dockRef.current
        ? new ResizeObserver(publishHeight)
        : null;
    if (dockRef.current) ro?.observe(dockRef.current);

    return () => {
      ro?.disconnect();
    };
  }, [open, target, toolsOpen, settingsOpen, devOpen, isFloating, ensureTargetVisible]);

  useEffect(() => {
    return () => {
      if (bsHoldTimerRef.current !== null) window.clearTimeout(bsHoldTimerRef.current);
      if (bsRepeatTimerRef.current !== null) window.clearInterval(bsRepeatTimerRef.current);
      if (swipeNoticeTimerRef.current !== null) window.clearTimeout(swipeNoticeTimerRef.current);
      setKeyboardDockState({ open: false, height: 0, target: null, toolsOpen: false, floating: false });
    };
  }, []);

  const clearBackspaceTimers = useCallback(() => {
    if (bsHoldTimerRef.current !== null) {
      window.clearTimeout(bsHoldTimerRef.current);
      bsHoldTimerRef.current = null;
    }
    if (bsRepeatTimerRef.current !== null) {
      window.clearInterval(bsRepeatTimerRef.current);
      bsRepeatTimerRef.current = null;
    }
  }, []);

  // Compute up to 3 suggestions strictly without autocorrect.
  const suggestions = useMemo(() => {
    if (lastSwipe && lastSwipe.alternates.length > 0) {
      return lastSwipe.alternates.slice(0, 3);
    }
    if (!pack) return [];
    const { words } = predict(pack, beforeCaret, learned);
    return words.slice(0, 3);
  }, [lastSwipe, pack, beforeCaret, learned]);

  const handleCharKey = useCallback(
    (rawChar: string) => {
      if (!target || !target.isConnected) return;
      vibrateKey(prefs.haptics);
      if (ctrlActive && /^[a-z]$/i.test(rawChar)) {
        dispatchCtrlShortcut(target, rawChar);
        setCtrlActive(false);
        refreshCaretContext(target);
        return;
      }
      const isAlpha = /^[a-z]$/i.test(rawChar);
      const out = isAlpha && shift !== "off" ? rawChar.toUpperCase() : rawChar;
      insertText(target, out);
      if (isAlpha && shift === "once") setShift("off");
      lastShiftTapRef.current = 0;
      setLastSwipe(null);
      refreshCaretContext(target);
    },
    [target, prefs.haptics, shift, ctrlActive, refreshCaretContext],
  );

  const handleDevKey = useCallback(
    (key: string) => {
      if (!target || !target.isConnected) return;
      vibrateKey(prefs.haptics);
      if (key === "Ctrl") {
        setCtrlActive((prev) => !prev);
        return;
      }
      if (key === "Tab") {
        insertText(target, "\t");
        setCtrlActive(false);
        refreshCaretContext(target);
        return;
      }
      if (key === "Esc") {
        target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        setCtrlActive(false);
        return;
      }
      if (key === "←" || key === "→") {
        const { start, end } = getCaretRange(target);
        const nextPos = key === "←" ? start - 1 : end + 1;
        moveCaret(target, nextPos);
        setCtrlActive(false);
        refreshCaretContext(target);
        return;
      }
      if (key === "↑" || key === "↓") {
        moveCaretVertical(target, key === "↑" ? -1 : 1);
        setCtrlActive(false);
        refreshCaretContext(target);
        return;
      }
      insertText(target, key);
      setCtrlActive(false);
      refreshCaretContext(target);
    },
    [target, prefs.haptics, refreshCaretContext],
  );

  const handleSuggestionTap = useCallback(
    (word: string) => {
      if (!target || !target.isConnected) return;
      vibrateKey(prefs.haptics, 10);

      if (lastSwipe) {
        const cur = target.value;
        const slice = cur.slice(lastSwipe.wordStart, lastSwipe.wordEnd);
        if (slice === lastSwipe.word || slice.trim() === lastSwipe.word) {
          recordComposeSnapshot(target, cur, lastSwipe.wordEnd);
          const next = cur.slice(0, lastSwipe.wordStart) + word + cur.slice(lastSwipe.wordEnd);
          const caret = lastSwipe.wordStart + word.length;
          const after = cur.slice(lastSwipe.wordEnd);
          const withSpace = after.startsWith(" ") ? next : next.slice(0, caret) + " " + after;
          const finalCaret = caret + 1;
          setElementValueAndCaret(target, withSpace, finalCaret, finalCaret);
          recordComposeSnapshot(target, withSpace, finalCaret);
          learnWord(prefs.language, word.toLowerCase());
          setLearned(loadLearned(prefs.language));
          setLastSwipe(null);
          refreshCaretContext(target);
          return;
        }
      }

      const { start, end } = getCaretRange(target);
      const before = target.value.slice(0, start);
      const partial = before.match(/[\p{L}']+$/u)?.[0] ?? "";
      const replaceStart = start - partial.length;
      const isCapitalized =
        partial.length > 0 &&
        partial[0] === partial[0].toUpperCase() &&
        partial[0] !== partial[0].toLowerCase();
      const formatted = isCapitalized ? word.charAt(0).toUpperCase() + word.slice(1) : word;
      const after = target.value.slice(end);
      const trailSpace = after.startsWith(" ") ? "" : " ";
      recordComposeSnapshot(target, target.value, end);
      const next = target.value.slice(0, replaceStart) + formatted + trailSpace + after;
      const caret = replaceStart + formatted.length + (trailSpace ? 1 : 0);
      setElementValueAndCaret(target, next, caret, caret);
      recordComposeSnapshot(target, next, caret);
      learnWord(prefs.language, word.toLowerCase());
      setLearned(loadLearned(prefs.language));
      setLastSwipe(null);
      refreshCaretContext(target);
    },
    [target, prefs.haptics, prefs.language, lastSwipe, refreshCaretContext],
  );

  const handleShiftTap = useCallback(() => {
    vibrateKey(prefs.haptics);
    const now = Date.now();
    const isDouble = lastShiftTapRef.current > 0 && now - lastShiftTapRef.current < DOUBLE_TAP_MS;
    lastShiftTapRef.current = isDouble ? 0 : now;
    setShift((prev) => {
      if (isDouble && prev !== "lock") return "lock";
      if (prev === "off") return "once";
      return "off";
    });
  }, [prefs.haptics]);

  const handleEnter = useCallback(() => {
    if (!target || !target.isConnected) return;
    vibrateKey(prefs.haptics, 10);
    setLastSwipe(null);
    if (target instanceof HTMLTextAreaElement) {
      insertText(target, "\n");
      refreshCaretContext(target);
      return;
    }
    const saved = triggerSaveForTarget(target);
    if (!saved) {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
    }
  }, [target, prefs.haptics, refreshCaretContext]);

  const handleHide = useCallback(() => {
    vibrateKey(prefs.haptics);
    if (target) {
      setHiddenForEl(target);
      target.blur();
    }
    setToolsOpen(false);
    setSettingsOpen(false);
    setLastSwipe(null);
    setSwipeNotice(null);
    setKeyboardDockState({ open: false, height: 0, target: null, toolsOpen: false, floating: false });
  }, [target, prefs.haptics]);

  const handleSaveFromTools = useCallback(() => {
    if (!target || !target.isConnected) return;
    vibrateKey(prefs.haptics, 10);
    if (getComposeTarget()?.el !== target) {
      publishComposeTarget(
        target,
        target.getAttribute("aria-label") || target.placeholder || "Text field",
      );
    }
    triggerSaveForTarget(target);
    handleHide();
  }, [target, prefs.haptics, handleHide]);

  const handlePasteFromTools = useCallback(async () => {
    if (!target || !target.isConnected) return;
    vibrateKey(prefs.haptics, 8);
    if (!navigator.clipboard?.readText) {
      showToast("Clipboard paste is not available in this browser.", "info");
      return;
    }
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip) {
        showToast("Clipboard is empty.", "info");
        return;
      }
      insertText(target, clip);
      setLastSwipe(null);
      refreshCaretContext(target);
    } catch {
      showToast("Allow clipboard access to paste.", "info");
    }
  }, [target, prefs.haptics, refreshCaretContext]);

  const handleToggleFloat = useCallback(() => {
    vibrateKey(prefs.haptics);
    const curOrientation = getKeyboardOrientation();
    if (isFloating) {
      setLiveFloat(null);
      saveFloatingLayoutForOrientation(curOrientation, null);
      return;
    }
    const nextLayout =
      savedFloatLayout && savedFloatLayout.width > 0
        ? clampFloatingLayout(
            { ...savedFloatLayout, floating: true },
            window.innerWidth,
            window.innerHeight,
            dockRef.current?.getBoundingClientRect().height || 330,
          )
        : createDefaultFloatingLayout(
            window.innerWidth,
            window.innerHeight,
            KEY_HEIGHT_BY_SCALE[prefs.heightScale],
          );
    setLiveFloat(nextLayout);
    saveFloatingLayoutForOrientation(curOrientation, nextLayout);
  }, [prefs.haptics, prefs.heightScale, isFloating, savedFloatLayout]);

  const handleResetFloat = useCallback(() => {
    vibrateKey(prefs.haptics);
    setLiveFloat(null);
    resetAllFloatingLayouts();
  }, [prefs.haptics]);

  // --- Floating drag handle handlers ---
  const onDragHandlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as Element | null)?.closest("button")) return;
      if (!isFloating || !activeFloat) return;
      e.stopPropagation();
      e.preventDefault();
      draggingRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: activeFloat.x,
        originY: activeFloat.y,
      };
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore capture errors in synthetic DOM
      }
    },
    [isFloating, activeFloat],
  );

  const onDragHandlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const drag = draggingRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    const kbH = dockRef.current?.getBoundingClientRect().height || 330;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    setLiveFloat((prev) => {
      const base = prev ?? activeFloat;
      if (!base) return prev;
      return clampFloatingLayout(
        { ...base, floating: true, x: drag.originX + dx, y: drag.originY + dy },
        window.innerWidth,
        window.innerHeight,
        kbH,
      );
    });
  }, [activeFloat]);

  const onDragHandlePointerEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = draggingRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();
      draggingRef.current = null;
      const curOrientation = getKeyboardOrientation();
      const kbH = dockRef.current?.getBoundingClientRect().height || 330;
      const nextRaw = clampFloatingLayout(
        {
          floating: true,
          x: drag.originX + (e.clientX - drag.startX),
          y: drag.originY + (e.clientY - drag.startY),
          width: activeFloat?.width ?? 344,
          keyHeight: activeFloat?.keyHeight ?? KEY_HEIGHT_BY_SCALE[prefs.heightScale],
        },
        window.innerWidth,
        window.innerHeight,
        kbH,
      );
      const distanceFromBottom = window.innerHeight - (nextRaw.y + kbH);
      if (distanceFromBottom >= -12 && distanceFromBottom <= FLOATING_DOCK_SNAP_PX) {
        setLiveFloat(null);
        saveFloatingLayoutForOrientation(curOrientation, null);
        ensureTargetVisible(target);
        return;
      }
      setLiveFloat(nextRaw);
      saveFloatingLayoutForOrientation(curOrientation, nextRaw);
      ensureTargetVisible(target);
    },
    [activeFloat, prefs.heightScale, target, ensureTargetVisible],
  );

  // --- Floating corner resize handle handlers ---
  const onResizeHandlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!isFloating || !activeFloat) return;
      e.stopPropagation();
      e.preventDefault();
      resizingRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originWidth: activeFloat.width,
        originKeyHeight: activeFloat.keyHeight,
      };
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore capture errors in synthetic DOM
      }
    },
    [isFloating, activeFloat],
  );

  const onResizeHandlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const res = resizingRef.current;
      if (!res || res.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();
      const dx = e.clientX - res.startX;
      const dy = e.clientY - res.startY;
      const kbH = dockRef.current?.getBoundingClientRect().height || 330;
      setLiveFloat((prev) => {
        const base = prev ?? activeFloat;
        if (!base) return prev;
        return clampFloatingLayout(
          {
            ...base,
            floating: true,
            width: res.originWidth + dx,
            keyHeight: res.originKeyHeight + Math.round(dy / 4),
          },
          window.innerWidth,
          window.innerHeight,
          kbH,
        );
      });
    },
    [activeFloat],
  );

  const onResizeHandlePointerEnd = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const res = resizingRef.current;
      if (!res || res.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();
      resizingRef.current = null;
      const curOrientation = getKeyboardOrientation();
      const kbH = dockRef.current?.getBoundingClientRect().height || 330;
      const nextLayout = clampFloatingLayout(
        {
          floating: true,
          x: activeFloat?.x ?? 8,
          y: activeFloat?.y ?? 200,
          width: res.originWidth + (e.clientX - res.startX),
          keyHeight: res.originKeyHeight + Math.round((e.clientY - res.startY) / 4),
        },
        window.innerWidth,
        window.innerHeight,
        kbH,
      );
      setLiveFloat(nextLayout);
      saveFloatingLayoutForOrientation(curOrientation, nextLayout);
      ensureTargetVisible(target);
    },
    [activeFloat, target, ensureTargetVisible],
  );

  // --- Backspace handlers (tap, hold-repeat, swipe-left delete word on by default) ---
  const onBackspacePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      if (!target || !target.isConnected) return;
      vibrateKey(prefs.haptics);
      setLastSwipe(null);
      bsStartXRef.current = e.clientX;
      bsSwipedRef.current = false;
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore capture errors in synthetic DOM
      }
      clearBackspaceTimers();
      bsHoldTimerRef.current = window.setTimeout(() => {
        if (bsSwipedRef.current) return;
        bsRepeatTimerRef.current = window.setInterval(() => {
          if (!target.isConnected) {
            clearBackspaceTimers();
            return;
          }
          deleteBackward(target);
          refreshCaretContext(target);
        }, BACKSPACE_REPEAT_MS);
      }, BACKSPACE_HOLD_DELAY_MS);
    },
    [target, prefs.haptics, clearBackspaceTimers, refreshCaretContext],
  );

  const onBackspacePointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!prefs.backspaceSwipeDeleteWord) return;
      if (bsStartXRef.current === null || bsSwipedRef.current) return;
      if (bsStartXRef.current - e.clientX >= BACKSPACE_SWIPE_PX) {
        bsSwipedRef.current = true;
        clearBackspaceTimers();
        if (target && target.isConnected) {
          vibrateKey(prefs.haptics, 14);
          deletePreviousWord(target);
          refreshCaretContext(target);
        }
      }
    },
    [prefs.backspaceSwipeDeleteWord, prefs.haptics, clearBackspaceTimers, target, refreshCaretContext],
  );

  const onBackspacePointerUp = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      const wasSwiped = bsSwipedRef.current;
      bsStartXRef.current = null;
      bsSwipedRef.current = false;
      clearBackspaceTimers();
      if (!wasSwiped && target && target.isConnected) {
        deleteBackward(target);
        refreshCaretContext(target);
      }
    },
    [target, clearBackspaceTimers, refreshCaretContext],
  );

  const onBackspacePointerCancel = useCallback(() => {
    bsStartXRef.current = null;
    bsSwipedRef.current = false;
    clearBackspaceTimers();
  }, [clearBackspaceTimers]);

  // --- Space drag cursor handlers (always on) ---
  const onSpacePointerDown = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    spaceStartXRef.current = e.clientX;
    spaceAccumPxRef.current = 0;
    spaceDraggedRef.current = false;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore capture errors in synthetic DOM
    }
  }, []);

  const onSpacePointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (spaceStartXRef.current === null || !target || !target.isConnected) return;
      const dx = e.clientX - spaceStartXRef.current;
      spaceStartXRef.current = e.clientX;
      spaceAccumPxRef.current += dx;
      const steps = Math.trunc(spaceAccumPxRef.current / SPACE_DRAG_STEP_PX);
      if (steps !== 0) {
        spaceDraggedRef.current = true;
        spaceAccumPxRef.current -= steps * SPACE_DRAG_STEP_PX;
        const { start } = getCaretRange(target);
        moveCaret(target, start + steps);
        setLastSwipe(null);
        refreshCaretContext(target);
      }
    },
    [target, refreshCaretContext],
  );

  const onSpacePointerUp = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      const dragged = spaceDraggedRef.current;
      spaceStartXRef.current = null;
      spaceAccumPxRef.current = 0;
      spaceDraggedRef.current = false;
      if (!dragged && target && target.isConnected) {
        vibrateKey(prefs.haptics);
        insertText(target, " ");
        setLastSwipe(null);
        refreshCaretContext(target);
      }
    },
    [target, prefs.haptics, refreshCaretContext],
  );

  // --- Swipe typing handlers on QWERTY letter grid ---
  const clientToNormalized = useCallback((clientX: number, clientY: number): { norm: SwipeSample; px: TrailPoint } | null => {
    const grid = alphaGridRef.current;
    if (!grid) return null;
    const r = grid.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const pxX = clientX - r.left;
    const pxY = clientY - r.top;
    return {
      norm: {
        x: Math.max(0, Math.min(10, (pxX / r.width) * 10)),
        y: Math.max(0, Math.min(3, (pxY / r.height) * 3)),
      },
      px: { x: pxX, y: pxY },
    };
  }, []);

  const onAlphaGridPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (draggingRef.current || resizingRef.current) return;
      const btn = (e.target as Element | null)?.closest<HTMLButtonElement>("button[data-kb-letter]");
      if (!btn) return;
      e.preventDefault();
      const letter = btn.getAttribute("data-kb-letter");
      if (!letter) return;

      // Fast two-thumb typing: if a previous thumb hasn't lifted yet and wasn't swiping,
      // commit its letter immediately so zero taps are ever dropped.
      if (swipeActiveRef.current && !swipeMovedRef.current && swipeStartKeyRef.current) {
        handleCharKey(swipeStartKeyRef.current);
      }

      const sample = clientToNormalized(e.clientX, e.clientY);
      swipeActiveRef.current = true;
      swipeMovedRef.current = false;
      swipePointerIdRef.current = e.pointerId;
      swipeStartKeyRef.current = letter;
      swipeStartPxRef.current = { x: e.clientX, y: e.clientY };
      swipeSamplesRef.current = sample ? [sample.norm] : [];
      swipeTrailRef.current = sample ? [sample.px] : [];
      setTrail([]);
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore capture errors in synthetic DOM
      }
    },
    [clientToNormalized, handleCharKey],
  );

  const onAlphaGridPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!prefs.swipeTyping) return;
      if (draggingRef.current || resizingRef.current) return;
      if (!swipeActiveRef.current || swipePointerIdRef.current !== e.pointerId) return;
      const startPx = swipeStartPxRef.current;
      if (!startPx) return;
      if (!swipeMovedRef.current) {
        const distPx = Math.hypot(e.clientX - startPx.x, e.clientY - startPx.y);
        if (distPx < SWIPE_START_PX) return;
        swipeMovedRef.current = true;
      }
      e.preventDefault();
      const sample = clientToNormalized(e.clientX, e.clientY);
      if (!sample) return;
      swipeSamplesRef.current.push(sample.norm);
      swipeTrailRef.current.push(sample.px);
      setTrail([...swipeTrailRef.current]);
    },
    [clientToNormalized, prefs.swipeTyping],
  );

  const onAlphaGridPointerEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!swipeActiveRef.current || swipePointerIdRef.current !== e.pointerId) return;
      e.preventDefault();
      const wasSwipe = swipeMovedRef.current;
      const startKey = swipeStartKeyRef.current;
      const samples = swipeSamplesRef.current;
      swipeActiveRef.current = false;
      swipeMovedRef.current = false;
      swipePointerIdRef.current = null;
      swipeStartKeyRef.current = null;
      swipeStartPxRef.current = null;
      swipeSamplesRef.current = [];
      swipeTrailRef.current = [];
      setTrail([]);

      if (!wasSwipe) {
        if (startKey) handleCharKey(startKey);
        return;
      }

      if (!target || !target.isConnected) return;
      if (!pack) {
        showSwipeNotice("Loading words");
        ensurePackLoaded(prefs.language);
        return;
      }
      const matches = matchSwipeWord(samples, pack, learned, 4);
      if (matches.length === 0) {
        showSwipeNotice("No match");
        return;
      }

      setSwipeNotice(null);
      const bestRaw = matches[0];
      const best =
        shift !== "off"
          ? bestRaw.charAt(0).toUpperCase() + bestRaw.slice(1)
          : bestRaw;
      const alternates = matches.slice(1, 4).map((w) =>
        shift !== "off" ? w.charAt(0).toUpperCase() + w.slice(1) : w,
      );

      vibrateKey(prefs.haptics, 12);
      const { start } = getCaretRange(target);
      const before = target.value.slice(0, start);
      const padBefore = before.length > 0 && !/[\s(\n]$/.test(before) ? " " : "";
      const insertion = `${padBefore}${best} `;
      const inserted = insertText(target, insertion);
      if (shift === "once") setShift("off");
      learnWord(prefs.language, bestRaw.toLowerCase());
      setLearned(loadLearned(prefs.language));
      setLastSwipe({
        wordStart: inserted.start + padBefore.length,
        wordEnd: inserted.start + padBefore.length + best.length,
        word: best,
        alternates,
      });
      refreshCaretContext(target);
    },
    [
      handleCharKey,
      target,
      pack,
      learned,
      shift,
      prefs.haptics,
      prefs.language,
      refreshCaretContext,
      showSwipeNotice,
      ensurePackLoaded,
    ],
  );

  if (!open) return null;

  const trailPoints = trail.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const rows = layer === "alpha" ? ALPHA_ROWS : layer === "symbols" ? SYMBOL_ROWS : MORE_SYMBOL_ROWS;
  const showMic = voiceState.listening || (voiceState.available && (voiceState.hasTarget || Boolean(target)));

  const kbStyle: React.CSSProperties = {
    ["--panga-kb-key-h" as string]: `${effectiveKeyHeight}px`,
    ...(isFloating && activeFloat
      ? {
          left: `${activeFloat.x}px`,
          top: `${activeFloat.y}px`,
          width: `${activeFloat.width}px`,
          right: "auto",
          bottom: "auto",
        }
      : {}),
  };

  return (
    <div
      ref={dockRef}
      id="panga-keyboard"
      className={`panga-kb${isFloating ? " panga-kb-floating" : ""}`}
      style={kbStyle}
      data-testid="panga-keyboard"
      data-panga-kb="true"
      data-orb-ui
      data-voice-ui
      data-layer={devOpen ? "dev" : layer}
      data-shift={shift}
      data-floating={isFloating ? "true" : "false"}
      role="region"
      aria-label="Panga keyboard"
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if ((e.target as Element | null)?.closest("[data-kb-allow-default]")) return;
        e.preventDefault();
      }}
    >
      {/* Floating mode drag handle & dock/reset controls */}
      {isFloating && (
        <div
          className="panga-kb-drag-handle"
          data-testid="panga-kb-drag-handle"
          role="group"
          aria-label="Move floating keyboard"
          onPointerDown={onDragHandlePointerDown}
          onPointerMove={onDragHandlePointerMove}
          onPointerUp={onDragHandlePointerEnd}
          onPointerCancel={onDragHandlePointerEnd}
        >
          <span className="panga-kb-drag-grip" aria-hidden="true" />
          <div className="panga-kb-drag-actions">
            <button
              type="button"
              className="panga-kb-mini-btn clickable"
              data-testid="panga-kb-reset-float"
              aria-label="Reset keyboard position"
              title="Reset position"
              onClick={handleResetFloat}
            >
              Reset
            </button>
            <button
              type="button"
              className="panga-kb-mini-btn clickable"
              data-testid="panga-kb-dock-btn"
              aria-label="Dock keyboard to bottom"
              title="Dock to bottom"
              onClick={handleToggleFloat}
            >
              Dock
            </button>
          </div>
        </div>
      )}

      {/* Samsung-style top toolbar: Tools · Dev · Suggest · Settings (+ Mic, Float, Hide). */}
      <div
        className="panga-kb-toolbar"
        data-testid="panga-kb-toolbar"
        role="toolbar"
        aria-label="Keyboard toolbar"
      >
        <button
          type="button"
          className={`panga-kb-tb-btn clickable${toolsOpen ? " panga-kb-tb-btn-on" : ""}`}
          data-testid="panga-kb-tools-toggle"
          aria-label="Toggle keyboard tools"
          aria-pressed={toolsOpen}
          aria-expanded={toolsOpen}
          onClick={() => {
            vibrateKey(prefs.haptics);
            setSettingsOpen(false);
            setToolsOpen((prev) => !prev);
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
          </svg>
          <span>Tools</span>
        </button>

        <button
          type="button"
          className={`panga-kb-tb-btn clickable${devOpen ? " panga-kb-tb-btn-on" : ""}`}
          data-testid="panga-kb-dev-toggle"
          aria-label={devOpen ? "Return to normal keyboard" : "Switch to Dev mode keys"}
          aria-pressed={devOpen}
          onClick={() => {
            vibrateKey(prefs.haptics);
            setDevOpen((prev) => {
              const next = !prev;
              if (!next) setCtrlActive(false);
              return next;
            });
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="8 7 3 12 8 17" />
            <polyline points="16 7 21 12 16 17" />
            <line x1="14" y1="4" x2="10" y2="20" />
          </svg>
          <span>Dev</span>
        </button>

        <button
          type="button"
          className={`panga-kb-tb-btn clickable${prefs.showSuggestions ? " panga-kb-tb-btn-on" : ""}`}
          data-testid="panga-kb-suggest-toggle"
          aria-label="Toggle word suggestions"
          aria-pressed={prefs.showSuggestions}
          onClick={() => {
            vibrateKey(prefs.haptics);
            updatePrefs({ showSuggestions: !prefs.showSuggestions });
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span>Suggest</span>
        </button>

        <button
          type="button"
          className={`panga-kb-tb-btn clickable${settingsOpen ? " panga-kb-tb-btn-on" : ""}`}
          data-testid="panga-kb-settings-toggle"
          aria-label="Keyboard quick settings"
          aria-pressed={settingsOpen}
          onClick={() => {
            vibrateKey(prefs.haptics);
            setToolsOpen(false);
            setSettingsOpen((prev) => !prev);
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>

        {showMic && (
          <button
            type="button"
            data-voice-ui
            data-orb-ui
            data-testid="panga-kb-mic"
            className={`panga-kb-tb-btn clickable${voiceState.listening ? " panga-kb-tb-btn-mic-on" : ""}`}
            aria-label={voiceState.listening ? "Stop voice dictation" : "Dictate into active field"}
            aria-pressed={voiceState.listening}
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("panga-voice-toggle", {
                  detail: { target: target ?? undefined },
                }),
              )
            }
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0" />
              <line x1="12" y1="18" x2="12" y2="22" />
            </svg>
          </button>
        )}

        <button
          type="button"
          className={`panga-kb-tb-btn clickable${isFloating ? " panga-kb-tb-btn-on" : ""}`}
          data-testid="panga-kb-float-toggle"
          aria-label={isFloating ? "Dock keyboard" : "Float keyboard"}
          aria-pressed={isFloating}
          title={isFloating ? "Dock keyboard" : "Float keyboard"}
          onClick={handleToggleFloat}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <rect x="7" y="9" width="10" height="6" rx="1" />
          </svg>
        </button>

        <button
          type="button"
          className="panga-kb-tb-btn clickable"
          data-testid="panga-kb-hide"
          aria-label="Hide keyboard"
          title="Hide keyboard"
          onPointerDown={(e) => {
            e.preventDefault();
            handleHide();
          }}
        >
          <span aria-hidden="true">⌄</span>
        </button>
      </div>

      {/* Inline quick settings panel (never closes keyboard or blurs input) */}
      {settingsOpen && (
        <div
          className="panga-kb-quick-settings"
          data-testid="panga-kb-quick-settings"
          role="group"
          aria-label="Keyboard settings"
        >
          <div className="panga-kb-qs-row">
            <span className="panga-kb-qs-label">Height</span>
            <div className="panga-kb-qs-pills">
              {(["compact", "normal", "tall"] as KeyboardHeightScale[]).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  className={`panga-kb-qs-pill clickable${prefs.heightScale === sc ? " panga-kb-qs-pill-on" : ""}`}
                  aria-pressed={prefs.heightScale === sc}
                  onClick={() => updatePrefs({ heightScale: sc })}
                >
                  {sc === "compact" ? "Compact" : sc === "tall" ? "Tall" : "Normal"}
                </button>
              ))}
            </div>
          </div>
          <div className="panga-kb-qs-row">
            <span className="panga-kb-qs-label">Language</span>
            <div className="panga-kb-qs-pills">
              <button
                type="button"
                className={`panga-kb-qs-pill clickable${prefs.language === "en" ? " panga-kb-qs-pill-on" : ""}`}
                aria-pressed={prefs.language === "en"}
                onClick={() => {
                  setLastSwipe(null);
                  updatePrefs({ language: "en" });
                }}
              >
                English
              </button>
              <button
                type="button"
                className={`panga-kb-qs-pill clickable${prefs.language === "sw" ? " panga-kb-qs-pill-on" : ""}`}
                aria-pressed={prefs.language === "sw"}
                onClick={() => {
                  setLastSwipe(null);
                  updatePrefs({ language: "sw" });
                }}
              >
                Kiswahili
              </button>
            </div>
          </div>
          <div className="panga-kb-qs-toggles">
            <button
              type="button"
              className={`panga-kb-qs-pill clickable${prefs.numberRow ? " panga-kb-qs-pill-on" : ""}`}
              aria-pressed={prefs.numberRow}
              onClick={() => updatePrefs({ numberRow: !prefs.numberRow })}
            >
              Numbers
            </button>
            <button
              type="button"
              className={`panga-kb-qs-pill clickable${prefs.swipeTyping ? " panga-kb-qs-pill-on" : ""}`}
              aria-pressed={prefs.swipeTyping}
              onClick={() => updatePrefs({ swipeTyping: !prefs.swipeTyping })}
            >
              Swipe type
            </button>
            <button
              type="button"
              className={`panga-kb-qs-pill clickable${prefs.backspaceSwipeDeleteWord ? " panga-kb-qs-pill-on" : ""}`}
              aria-pressed={prefs.backspaceSwipeDeleteWord}
              onClick={() => updatePrefs({ backspaceSwipeDeleteWord: !prefs.backspaceSwipeDeleteWord })}
            >
              Swipe delete
            </button>
            <button
              type="button"
              className={`panga-kb-qs-pill clickable${prefs.haptics ? " panga-kb-qs-pill-on" : ""}`}
              aria-pressed={prefs.haptics}
              onClick={() => updatePrefs({ haptics: !prefs.haptics })}
            >
              Haptics
            </button>
          </div>
        </div>
      )}

      {/* Tools row (Orb typing tools + dedicated Save button) OR 3 word suggestions */}
      {toolsOpen ? (
        <div
          className="panga-kb-top-bar panga-kb-tools-row"
          data-testid="panga-kb-tools-row"
          role="toolbar"
          aria-label="Keyboard tools"
        >
          <div
            id="panga-kb-orb-slot"
            className="panga-kb-tools-scroll"
            data-orb-ui
            data-voice-ui
          >
            <div
              className="panga-kb-orb-bar"
              data-orb-ui
              data-voice-ui
              role="group"
              aria-label="Orb typing tools"
            >
              <button
                type="button"
                data-testid="panga-kb-save"
                className="pg-orb-tool-pill panga-kb-orb-tool panga-kb-save-pill clickable"
                aria-label="Save and close keyboard"
                title="Save and close keyboard"
                onClick={handleSaveFromTools}
              >
                Save
              </button>
              <button
                type="button"
                data-testid="panga-kb-paste"
                className="pg-orb-tool-pill panga-kb-orb-tool clickable"
                aria-label="Paste from clipboard"
                title="Paste"
                onClick={() => void handlePasteFromTools()}
              >
                Paste
              </button>
              {orbPrefs.typingAssistantItems.map((toolId) => {
                const def = TYPING_ITEM_DEFS[toolId];
                return (
                  <button
                    key={toolId}
                    type="button"
                    data-orb-ui
                    data-voice-ui
                    className="pg-orb-tool-pill panga-kb-orb-tool clickable"
                    aria-label={def.ariaLabel}
                    title={def.label}
                    onClick={() => {
                      vibrateKey(prefs.haptics);
                      if (target && target.isConnected && getComposeTarget()?.el !== target) {
                        publishComposeTarget(
                          target,
                          target.getAttribute("aria-label") || target.placeholder || "Text field",
                        );
                      }
                      applyComposeAction(toolId);
                      refreshCaretContext(target);
                    }}
                  >
                    {def.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>
          <button
            type="button"
            className="panga-kb-tools-close clickable"
            data-testid="panga-kb-tools-close"
            aria-label="Close tools"
            title="Back to suggestions"
            onClick={() => {
              vibrateKey(prefs.haptics);
              setToolsOpen(false);
            }}
          >
            ×
          </button>
        </div>
      ) : prefs.showSuggestions ? (
        <div
          className="panga-kb-top-bar panga-kb-suggestions"
          role="group"
          aria-label="Word suggestions"
        >
          {swipeNotice ? (
            <div
              className="panga-kb-swipe-notice"
              role="status"
              aria-live="polite"
              data-testid="panga-kb-swipe-notice"
            >
              {swipeNotice}
            </div>
          ) : (
            [0, 1, 2].map((i) => {
              const word = suggestions[i];
              return (
                <button
                  key={i}
                  type="button"
                  className={`panga-kb-suggestion clickable${word ? "" : " panga-kb-suggestion-empty"}`}
                  disabled={!word}
                  data-testid={`panga-kb-suggestion-${i}`}
                  onClick={() => {
                    if (word) handleSuggestionTap(word);
                  }}
                >
                  {word ?? ""}
                </button>
              );
            })
          )}
        </div>
      ) : null}

      {/* Main key area: Dev mode coding keys OR Normal QWERTY (with optional number row) OR Symbol layers */}
      {devOpen ? (
        <div className="panga-kb-dev-wrap" data-testid="panga-kb-dev-panel" role="group" aria-label="Dev mode keys">
          <div className="panga-kb-row panga-kb-row-dev-ctrl">
            {DEV_CONTROL_ROW.map((k) => {
              const active = k === "Ctrl" && ctrlActive;
              return (
                <button
                  key={k}
                  type="button"
                  data-kb-dev-key={k}
                  className={`panga-kb-key panga-kb-key-fn${active ? " panga-kb-key-active" : ""}`}
                  aria-label={k === "←" ? "Arrow left" : k === "→" ? "Arrow right" : k === "↑" ? "Arrow up" : k === "↓" ? "Arrow down" : k}
                  aria-pressed={k === "Ctrl" ? ctrlActive : undefined}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    handleDevKey(k);
                  }}
                >
                  {k}
                </button>
              );
            })}
          </div>
          <div className="panga-kb-row panga-kb-row-10">
            {DEV_BRACKET_ROW.map((k) => (
              <button
                key={k}
                type="button"
                data-kb-dev-key={k}
                className="panga-kb-key panga-kb-key-dev"
                aria-label={k}
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleDevKey(k);
                }}
              >
                {k}
              </button>
            ))}
          </div>
          <div className="panga-kb-row panga-kb-row-dev-ops">
            {DEV_OPERATOR_ROW.map((k) => (
              <button
                key={k}
                type="button"
                data-kb-dev-key={k}
                className="panga-kb-key panga-kb-key-dev"
                aria-label={k}
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleDevKey(k);
                }}
              >
                {k}
              </button>
            ))}
            <button
              type="button"
              className="panga-kb-key panga-kb-key-fn"
              data-testid="panga-kb-backspace"
              aria-label="Backspace"
              onPointerDown={onBackspacePointerDown}
              onPointerMove={onBackspacePointerMove}
              onPointerUp={onBackspacePointerUp}
              onPointerCancel={onBackspacePointerCancel}
            >
              ⌫
            </button>
          </div>
        </div>
      ) : layer === "alpha" ? (
        <div className="panga-kb-alpha-section">
          {prefs.numberRow && (
            <div className="panga-kb-row panga-kb-row-10 panga-kb-row-numbers" data-testid="panga-kb-number-row">
              {NUMBER_ROW.map((num) => (
                <button
                  key={num}
                  type="button"
                  data-kb-num={num}
                  className="panga-kb-key panga-kb-key-num"
                  aria-label={num}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    handleCharKey(num);
                  }}
                >
                  {num}
                </button>
              ))}
            </div>
          )}
          <div
            ref={alphaGridRef}
            className="panga-kb-alpha-wrap"
            onPointerDown={onAlphaGridPointerDown}
            onPointerMove={onAlphaGridPointerMove}
            onPointerUp={onAlphaGridPointerEnd}
            onPointerCancel={onAlphaGridPointerEnd}
          >
            {trailPoints && (
              <svg className="panga-kb-swipe-trail" aria-hidden="true">
                <polyline points={trailPoints} />
              </svg>
            )}
            <div className="panga-kb-row panga-kb-row-10">
              {ALPHA_ROWS[0].map((ch) => {
                const display = shift !== "off" ? ch.toUpperCase() : ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    data-kb-letter={ch}
                    className="panga-kb-key"
                    aria-label={display}
                  >
                    {display}
                  </button>
                );
              })}
            </div>
            <div className="panga-kb-row panga-kb-row-9">
              {ALPHA_ROWS[1].map((ch) => {
                const display = shift !== "off" ? ch.toUpperCase() : ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    data-kb-letter={ch}
                    className="panga-kb-key"
                    aria-label={display}
                  >
                    {display}
                  </button>
                );
              })}
            </div>
            <div className="panga-kb-row panga-kb-row-shift-row">
              <button
                type="button"
                className={`panga-kb-key panga-kb-key-fn${shift !== "off" ? " panga-kb-key-active" : ""}`}
                data-testid="panga-kb-shift"
                aria-label={shift === "lock" ? "Caps Lock" : "Shift"}
                aria-pressed={shift !== "off"}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  handleShiftTap();
                }}
              >
                {shift === "lock" ? "⇪" : "⇧"}
              </button>
              {ALPHA_ROWS[2].map((ch) => {
                const display = shift !== "off" ? ch.toUpperCase() : ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    data-kb-letter={ch}
                    className="panga-kb-key"
                    aria-label={display}
                  >
                    {display}
                  </button>
                );
              })}
              <button
                type="button"
                className="panga-kb-key panga-kb-key-fn"
                data-testid="panga-kb-backspace"
                aria-label="Backspace"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onBackspacePointerDown(e);
                }}
                onPointerMove={(e) => {
                  e.stopPropagation();
                  onBackspacePointerMove(e);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  onBackspacePointerUp(e);
                }}
                onPointerCancel={(e) => {
                  e.stopPropagation();
                  onBackspacePointerCancel();
                }}
              >
                ⌫
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="panga-kb-symbols-wrap">
          <div className="panga-kb-row panga-kb-row-10">
            {rows[0].map((ch) => (
              <button
                key={ch}
                type="button"
                className="panga-kb-key"
                aria-label={ch}
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleCharKey(ch);
                }}
              >
                {ch}
              </button>
            ))}
          </div>
          <div className="panga-kb-row panga-kb-row-10">
            {rows[1].map((ch) => (
              <button
                key={ch}
                type="button"
                className="panga-kb-key"
                aria-label={ch}
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleCharKey(ch);
                }}
              >
                {ch}
              </button>
            ))}
          </div>
          <div className="panga-kb-row panga-kb-row-shift-row">
            <button
              type="button"
              className="panga-kb-key panga-kb-key-fn"
              aria-label={layer === "symbols" ? "More symbols" : "Numbers and symbols"}
              onPointerDown={(e) => {
                e.preventDefault();
                setLayer((prev) => (prev === "symbols" ? "moreSymbols" : "symbols"));
              }}
            >
              {layer === "symbols" ? "#+=" : "123"}
            </button>
            {rows[2].map((ch) => (
              <button
                key={ch}
                type="button"
                className="panga-kb-key"
                aria-label={ch}
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleCharKey(ch);
                }}
              >
                {ch}
              </button>
            ))}
            <button
              type="button"
              className="panga-kb-key panga-kb-key-fn"
              data-testid="panga-kb-backspace"
              aria-label="Backspace"
              onPointerDown={onBackspacePointerDown}
              onPointerMove={onBackspacePointerMove}
              onPointerUp={onBackspacePointerUp}
              onPointerCancel={onBackspacePointerCancel}
            >
              ⌫
            </button>
          </div>
        </div>
      )}

      {/* Samsung bottom row: !#1 · , · Space (language label) · . · Enter */}
      <div className="panga-kb-row panga-kb-row-bottom">
        <button
          type="button"
          className="panga-kb-key panga-kb-key-fn"
          data-testid="panga-kb-layer"
          aria-label={devOpen ? "Return to normal letters" : layer === "alpha" ? "Numbers and symbols" : "Letters"}
          onPointerDown={(e) => {
            e.preventDefault();
            vibrateKey(prefs.haptics);
            if (devOpen) {
              setDevOpen(false);
              setCtrlActive(false);
              setLayer("alpha");
              return;
            }
            setLayer((prev) => (prev === "alpha" ? "symbols" : "alpha"));
          }}
        >
          {devOpen || layer !== "alpha" ? "ABC" : "!#1"}
        </button>
        <button
          type="button"
          className="panga-kb-key panga-kb-key-punct"
          data-testid="panga-kb-comma"
          aria-label="Comma"
          onPointerDown={(e) => {
            e.preventDefault();
            handleCharKey(",");
          }}
        >
          ,
        </button>
        <button
          type="button"
          className="panga-kb-key panga-kb-key-space"
          data-testid="panga-kb-space"
          aria-label="Space (drag to move cursor)"
          onPointerDown={onSpacePointerDown}
          onPointerMove={onSpacePointerMove}
          onPointerUp={onSpacePointerUp}
          onPointerCancel={onSpacePointerUp}
        >
          {prefs.language === "sw" ? "Kiswahili" : "English"}
        </button>
        <button
          type="button"
          className="panga-kb-key panga-kb-key-punct"
          data-testid="panga-kb-period"
          aria-label="Period"
          onPointerDown={(e) => {
            e.preventDefault();
            handleCharKey(".");
          }}
        >
          .
        </button>
        <button
          type="button"
          className="panga-kb-key panga-kb-key-enter"
          data-testid="panga-kb-enter"
          aria-label="Enter"
          onPointerDown={(e) => {
            e.preventDefault();
            handleEnter();
          }}
        >
          ↵
        </button>
      </div>

      {/* Corner resize handle for floating mode */}
      {isFloating && (
        <button
          type="button"
          className="panga-kb-resize-handle"
          data-testid="panga-kb-resize-handle"
          aria-label="Resize floating keyboard"
          title="Drag to resize"
          onPointerDown={onResizeHandlePointerDown}
          onPointerMove={onResizeHandlePointerMove}
          onPointerUp={onResizeHandlePointerEnd}
          onPointerCancel={onResizeHandlePointerEnd}
        >
          ◢
        </button>
      )}
    </div>
  );
}

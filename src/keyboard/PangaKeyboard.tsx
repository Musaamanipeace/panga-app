import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadPack, predict, type Language, type Learned, type Pack } from "../wheel/predict";
import { learnWord, loadLearned } from "../wheel/storage";
import { prevWordOffset } from "../components/thoughtTokens";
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
  MORE_SYMBOL_ROWS,
  SYMBOL_ROWS,
  type KeyboardLayer,
} from "./keyboardLayout";
import { useKeyboardPrefs } from "./keyboardPrefs";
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
  const [swipeNotice, setSwipeNotice] = useState<"No match" | "Loading words" | null>(null);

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

  // Swipe typing gesture refs
  const swipeActiveRef = useRef(false);
  const swipeMovedRef = useRef(false);
  const swipeStartPxRef = useRef<TrailPoint | null>(null);
  const swipeStartKeyRef = useRef<string | null>(null);
  const swipeSamplesRef = useRef<SwipeSample[]>([]);
  const swipeTrailRef = useRef<TrailPoint[]>([]);
  const swipePointerIdRef = useRef<number | null>(null);

  const open = Boolean(enabled && target && target.isConnected && target !== hiddenForEl);

  const orbPrefs = useOrbPrefs();
  const [voiceState, setVoiceState] = useState<VoiceStateSnapshot>(() => getLastVoiceState());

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
        requestAnimationFrame(() => {
          try {
            el.scrollIntoView?.({ block: "center", inline: "nearest" });
          } catch {
            // ignore unsupported options
          }
        });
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
  }, [enabled, refreshCaretContext]);

  // Publish exact docked height so .app-shell, modals, sheets, and Orb sit strictly above the keyboard.
  useEffect(() => {
    if (!open || !target) {
      setToolsOpen(false);
      setKeyboardDockState({ open: false, height: 0, target: null, toolsOpen: false });
      return;
    }

    const publishHeight = () => {
      const h = dockRef.current?.getBoundingClientRect().height || 268;
      setKeyboardDockState({ open: true, height: h, target, toolsOpen });
    };

    publishHeight();
    const ro =
      typeof ResizeObserver !== "undefined" && dockRef.current
        ? new ResizeObserver(publishHeight)
        : null;
    if (dockRef.current) ro?.observe(dockRef.current);

    requestAnimationFrame(() => {
      try {
        target.scrollIntoView?.({ block: "center", inline: "nearest" });
      } catch {
        // ignore unsupported scrollIntoView options
      }
    });

    return () => {
      ro?.disconnect();
    };
  }, [open, target, toolsOpen]);

  useEffect(() => {
    return () => {
      if (bsHoldTimerRef.current !== null) window.clearTimeout(bsHoldTimerRef.current);
      if (bsRepeatTimerRef.current !== null) window.clearInterval(bsRepeatTimerRef.current);
      if (swipeNoticeTimerRef.current !== null) window.clearTimeout(swipeNoticeTimerRef.current);
      setKeyboardDockState({ open: false, height: 0, target: null, toolsOpen: false });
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

  // Compute up to 2 suggestions strictly without autocorrect.
  const suggestions = useMemo(() => {
    if (lastSwipe && lastSwipe.alternates.length > 0) {
      return lastSwipe.alternates.slice(0, 2);
    }
    if (!pack) return [];
    const { words } = predict(pack, beforeCaret, learned);
    return words.slice(0, 2);
  }, [lastSwipe, pack, beforeCaret, learned]);

  const handleCharKey = useCallback(
    (rawChar: string) => {
      if (!target || !target.isConnected) return;
      vibrateKey(prefs.haptics);
      const isAlpha = /^[a-z]$/i.test(rawChar);
      const out = isAlpha && shift !== "off" ? rawChar.toUpperCase() : rawChar;
      insertText(target, out);
      if (isAlpha && shift === "once") setShift("off");
      lastShiftTapRef.current = 0;
      setLastSwipe(null);
      refreshCaretContext(target);
    },
    [target, prefs.haptics, shift, refreshCaretContext],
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
          const finalCaret = after.startsWith(" ") ? caret + 1 : caret + 1;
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
      const isCapitalized = partial.length > 0 && partial[0] === partial[0].toUpperCase() && partial[0] !== partial[0].toLowerCase();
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
      // Fallback: dispatch synthetic Enter keydown so search boxes / single-line forms respond.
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
    setLastSwipe(null);
    setSwipeNotice(null);
    setKeyboardDockState({ open: false, height: 0, target: null, toolsOpen: false });
  }, [target, prefs.haptics]);

  const handleToggleLanguage = useCallback(() => {
    vibrateKey(prefs.haptics);
    setLastSwipe(null);
    const nextLang: Language = prefs.language === "en" ? "sw" : "en";
    updatePrefs({ language: nextLang });
  }, [prefs.haptics, prefs.language, updatePrefs]);

  // --- Backspace handlers (tap, hold-repeat, optional swipe-left delete word) ---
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
        // Never autocorrect on Space; strictly insert a space character.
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
      const btn = (e.target as Element | null)?.closest<HTMLButtonElement>("button[data-kb-letter]");
      if (!btn) return;
      e.preventDefault();
      const letter = btn.getAttribute("data-kb-letter");
      if (!letter) return;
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
    [clientToNormalized],
  );

  const onAlphaGridPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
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
    [clientToNormalized],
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
      const matches = matchSwipeWord(samples, pack, learned, 3);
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
      const alternates = matches.slice(1, 3).map((w) =>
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

  return (
    <div
      ref={dockRef}
      id="panga-keyboard"
      className="panga-kb"
      data-testid="panga-keyboard"
      data-panga-kb="true"
      data-orb-ui
      data-voice-ui
      data-layer={layer}
      data-shift={shift}
      role="region"
      aria-label="Panga keyboard"
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if ((e.target as Element | null)?.closest("[data-kb-allow-default]")) return;
        e.preventDefault();
      }}
    >
      {/* Top row: switches in place between Suggestions (2 words + Tools) and Tools (scrollable Orb tools + Mic + ×). */}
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
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerDown={(e) => e.preventDefault()}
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
              {(voiceState.listening || (voiceState.available && (voiceState.hasTarget || Boolean(target)))) && (
                <button
                  type="button"
                  data-voice-ui
                  data-orb-ui
                  className={`pg-orb-voice-pill panga-kb-orb-mic clickable${voiceState.listening ? " pg-orb-voice-pill-on" : ""}`}
                  aria-label={voiceState.listening ? "Stop voice dictation" : "Dictate into active field"}
                  aria-pressed={voiceState.listening}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent("panga-voice-toggle", {
                        detail: { target: target ?? undefined },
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
            </div>
          </div>
          <button
            type="button"
            className="panga-kb-tools-close clickable"
            data-testid="panga-kb-tools-close"
            aria-label="Close tools"
            title="Back to suggestions"
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              vibrateKey(prefs.haptics);
              setToolsOpen(false);
            }}
          >
            ×
          </button>
        </div>
      ) : (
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
            [0, 1].map((i) => {
              const word = suggestions[i];
              return (
                <button
                  key={i}
                  type="button"
                  className={`panga-kb-suggestion clickable${word ? "" : " panga-kb-suggestion-empty"}`}
                  disabled={!word}
                  data-testid={`panga-kb-suggestion-${i}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (word) handleSuggestionTap(word);
                  }}
                >
                  {word ?? ""}
                </button>
              );
            })
          )}
          <button
            type="button"
            className="panga-kb-tools-btn clickable"
            data-testid="panga-kb-tools-toggle"
            aria-label="Open keyboard tools"
            aria-expanded={false}
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              vibrateKey(prefs.haptics);
              setToolsOpen(true);
            }}
          >
            Tools
          </button>
        </div>
      )}

      {layer === "alpha" ? (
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

      {/* Bottom control row */}
      <div className="panga-kb-row panga-kb-row-bottom">
        <button
          type="button"
          className="panga-kb-key panga-kb-key-fn"
          data-testid="panga-kb-layer"
          aria-label={layer === "alpha" ? "Numbers and symbols" : "Letters"}
          onPointerDown={(e) => {
            e.preventDefault();
            vibrateKey(prefs.haptics);
            setLayer((prev) => (prev === "alpha" ? "symbols" : "alpha"));
          }}
        >
          {layer === "alpha" ? "123" : "ABC"}
        </button>
        <button
          type="button"
          className="panga-kb-key panga-kb-key-fn"
          data-testid="panga-kb-lang"
          aria-label={`Switch language (current: ${prefs.language === "sw" ? "Kiswahili" : "English"})`}
          onPointerDown={(e) => {
            e.preventDefault();
            handleToggleLanguage();
          }}
        >
          {prefs.language.toUpperCase()}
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
        <button
          type="button"
          className="panga-kb-key panga-kb-key-fn panga-kb-key-icon"
          data-testid="panga-kb-hide"
          aria-label="Hide keyboard"
          title="Hide keyboard"
          onPointerDown={(e) => {
            e.preventDefault();
            handleHide();
          }}
        >
          ⌄
        </button>
      </div>
    </div>
  );
}

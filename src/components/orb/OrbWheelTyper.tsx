import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Action, current, initialState, LAYERS, reduce, type State } from "../../wheel/core";
import { isTouchOnly } from "../../wheel/device";
import { loadPack, predict, type Language, type Pack } from "../../wheel/predict";
import {
  clampWheelSpeed,
  HOLD_DELAY_MS,
  holdRepeatMs,
  MAX_WHEEL_SPEED,
  MIN_WHEEL_SPEED,
  normalizeWheelDeltaY,
  SPEED_STEP,
  wheelSpeedLabel,
  wheelSpeedParams,
} from "../../wheel/speed";
import {
  learnWord,
  loadLanguage,
  loadLearned,
  loadWheelSpeed,
  saveLanguage,
  saveWheelSpeed,
} from "../../wheel/storage";
import { type Predict } from "../../wheel/useWheelTyper";
import { recordComposeSnapshot, setElementValueAndCaret } from "./orbCompose";

const OFFSETS = [-2, -1, 0, 1, 2];

export interface OrbWheelTyperProps {
  target: HTMLInputElement | HTMLTextAreaElement;
  label: string;
  minTop: number;
  viewportH: number;
  onClose: () => void;
}

export default function OrbWheelTyper({
  target,
  label,
  minTop,
  viewportH,
  onClose,
}: OrbWheelTyperProps) {
  const [touchOnly] = useState(isTouchOnly);
  const [language, setLanguage] = useState<Language>(loadLanguage);
  const [speed, setSpeed] = useState<number>(loadWheelSpeed);
  const [loaded, setLoaded] = useState<{ language: Language; pack: Pack } | null>(null);
  const dockRef = useRef<HTMLDivElement>(null);

  const isMultiline = target instanceof HTMLTextAreaElement;

  const [dockTop, setDockTop] = useState<number | null>(() => {
    try {
      const rect = target.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > viewportH * 0.6) {
        return Math.max(12, minTop);
      }
    } catch {
      /* ignore synthetic DOM rect errors */
    }
    return null;
  });

  useEffect(() => {
    try {
      const rect = target.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > viewportH * 0.6) {
        setDockTop(Math.max(12, minTop));
      } else {
        setDockTop(null);
      }
    } catch {
      setDockTop(null);
    }
  }, [target, minTop, viewportH]);

  useEffect(() => {
    let cancelled = false;
    loadPack(language).then(
      (pack) => {
        if (!cancelled) setLoaded({ language, pack });
      },
      () => {
        /* Keep typing without predictions if word pack fails to load */
      },
    );
    return () => {
      cancelled = true;
    };
  }, [language]);

  const pack = loaded?.language === language ? loaded.pack : null;
  const suggest = useMemo<Predict>(
    () =>
      pack
        ? (before: string) => predict(pack, before, loadLearned(language))
        : () => ({ words: [] as string[] }),
    [pack, language],
  );

  const suggestRef = useRef(suggest);
  suggestRef.current = suggest;
  const languageRef = useRef(language);
  languageRef.current = language;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const stateRef = useRef<State>(
    initialState(target.value, target.selectionStart ?? target.value.length),
  );
  const [state, setState] = useState<State>(() => stateRef.current);

  const userMovedRef = useRef(false);

  const refreshSuggestions = useCallback((preservePosition = false) => {
    const cur = stateRef.current;
    if (cur.layer !== "abc" && cur.layer !== "ABC") {
      stateRef.current = { ...cur, words: [], pick: 0 };
      return;
    }
    const { words, start } = suggestRef.current(cur.text.slice(0, cur.cursor));
    if (preservePosition) {
      const startIndex = start
        ? LAYERS[cur.layer].findIndex((c) => c.toLowerCase() === start)
        : -1;
      stateRef.current = {
        ...cur,
        words,
        ...(startIndex >= 0 ? { start: startIndex } : {}),
      };
      return;
    }
    stateRef.current = reduce(cur, { type: "suggest", words, ...(start ? { start } : {}) });
  }, []);

  const syncFromTarget = useCallback((): boolean => {
    if (!target.isConnected) return false;
    const text = target.value;
    const cursor = target.selectionStart ?? text.length;
    if (text === stateRef.current.text && cursor === stateRef.current.cursor) return false;
    stateRef.current = { ...stateRef.current, text, cursor };
    return true;
  }, [target]);

  const dispatch = useCallback(
    (action: Action) => {
      if (!target.isConnected) {
        onCloseRef.current();
        return;
      }
      if (syncFromTarget()) refreshSuggestions();
      const before = stateRef.current;
      const next = reduce(before, action);
      stateRef.current = next;
      if (action.type === "move") {
        userMovedRef.current = true;
      }
      if (next.text !== before.text || next.cursor !== before.cursor) {
        userMovedRef.current = false;
        recordComposeSnapshot(target, before.text, before.cursor);
        setElementValueAndCaret(target, next.text, next.cursor, next.cursor);
        recordComposeSnapshot(target, next.text, next.cursor);
        if (target instanceof HTMLTextAreaElement && next.cursor === next.text.length) {
          target.scrollTop = target.scrollHeight;
        }
        const done = next.text.slice(0, next.cursor).match(/([\p{L}']+)[ .,?!]+$/u)?.[1];
        if (done && next.cursor > before.cursor) {
          learnWord(languageRef.current, done.toLowerCase());
        }
        refreshSuggestions();
      } else if (action.type === "layer") {
        userMovedRef.current = false;
        refreshSuggestions();
      }
      setState(stateRef.current);
    },
    [target, syncFromTarget, refreshSuggestions],
  );

  // Re-initialize state whenever the target element changes.
  useEffect(() => {
    userMovedRef.current = false;
    stateRef.current = initialState(target.value, target.selectionStart ?? target.value.length);
    refreshSuggestions();
    setState(stateRef.current);
  }, [target, refreshSuggestions]);

  // Recompute suggestions when language / pack loads without jumping if the user already scrolled.
  useEffect(() => {
    refreshSuggestions(userMovedRef.current);
    setState(stateRef.current);
  }, [suggest, refreshSuggestions]);

  // Sync external edits (keyboard, Orb caret tools, Undo/Redo) from the target text box.
  useEffect(() => {
    const onExternal = () => {
      if (syncFromTarget()) {
        userMovedRef.current = false;
        refreshSuggestions();
        setState(stateRef.current);
      }
    };
    target.addEventListener("input", onExternal);
    target.addEventListener("keyup", onExternal);
    target.addEventListener("select", onExternal);
    return () => {
      target.removeEventListener("input", onExternal);
      target.removeEventListener("keyup", onExternal);
      target.removeEventListener("select", onExternal);
    };
  }, [target, syncFromTarget, refreshSuggestions]);

  // Capture mouse wheel and button gestures over the target text box and the Wheel Typer dock.
  useEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;

    let pointerType = "mouse";
    let left = { down: false, scrolled: false };
    let right = { down: false, scrolled: false };
    let wheelAccum = 0;
    let lastWheelStepAt = 0;
    let lastWheelMode: "move" | "delete" | "layer" = "move";

    const resetWheel = () => {
      wheelAccum = 0;
      lastWheelStepAt = 0;
    };

    const inScope = (node: EventTarget | null) =>
      node instanceof Node && (dock.contains(node) || target.contains(node));

    const onPointerDown = (e: PointerEvent) => {
      pointerType = e.pointerType || "mouse";
    };

    const onMouseDown = (e: MouseEvent) => {
      if (pointerType === "touch") return;
      if (!inScope(e.target)) return;
      if (e.button === 0) {
        if (e.target !== target) return;
        e.preventDefault();
        left = { down: true, scrolled: false };
        return;
      }
      if (e.button === 1) {
        e.preventDefault();
        dispatch({ type: "select" });
      } else if (e.button === 2) {
        e.preventDefault();
        right = { down: true, scrolled: false };
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0 && left.down) {
        left.down = false;
        if (!left.scrolled && inScope(e.target)) dispatch({ type: "select" });
      } else if (e.button === 2 && right.down) {
        e.preventDefault();
        right.down = false;
        if (!right.scrolled && inScope(e.target)) dispatch({ type: "space" });
      } else if (e.button === 1 && inScope(e.target)) {
        e.preventDefault();
      }
    };

    const onAuxClick = (e: MouseEvent) => {
      if (inScope(e.target)) e.preventDefault();
    };

    const onContextMenu = (e: MouseEvent) => {
      if (inScope(e.target) && pointerType !== "touch") e.preventDefault();
    };

    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0 || e.ctrlKey) return;
      if (!inScope(e.target)) return;
      e.preventDefault();

      const mode: "move" | "delete" | "layer" = left.down
        ? "delete"
        : right.down
          ? "layer"
          : "move";
      if (mode === "delete") left.scrolled = true;
      else if (mode === "layer") right.scrolled = true;

      if (mode !== lastWheelMode) {
        lastWheelMode = mode;
        resetWheel();
      }

      const { thresholdPx, cooldownMs } = wheelSpeedParams(speedRef.current);
      const now = performance.now();
      if (cooldownMs > 0 && lastWheelStepAt > 0 && now - lastWheelStepAt < cooldownMs) {
        return;
      }

      const delta = normalizeWheelDeltaY(e);
      if (delta === 0) return;
      if (wheelAccum !== 0 && Math.sign(delta) !== Math.sign(wheelAccum)) {
        wheelAccum = 0;
      }
      wheelAccum += delta;
      if (Math.abs(wheelAccum) < thresholdPx) return;

      const steps = wheelAccum > 0 ? 1 : -1;
      wheelAccum = 0;
      lastWheelStepAt = now;

      if (mode === "delete") {
        dispatch({ type: "delete" });
      } else if (mode === "layer") {
        dispatch({ type: "layer", steps });
      } else {
        dispatch({ type: "move", steps });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
      }
    };

    const targetEl: HTMLElement = target;
    dock.addEventListener("wheel", onWheel, { passive: false });
    targetEl.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("auxclick", onAuxClick);
    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      dock.removeEventListener("wheel", onWheel);
      targetEl.removeEventListener("wheel", onWheel);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("auxclick", onAuxClick);
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [target, dispatch]);

  const updateSpeed = useCallback((next: number) => {
    const clamped = clampWheelSpeed(next);
    saveWheelSpeed(clamped);
    setSpeed(clamped);
  }, []);

  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  const holdDelayRef = useRef<number | null>(null);
  const holdIntervalRef = useRef<number | null>(null);
  const holdActionRef = useRef<{ type: "move" | "cursor"; steps: -1 | 1 } | null>(null);
  const pointerSteppedRef = useRef(false);

  const stopHoldScroll = useCallback(() => {
    if (holdDelayRef.current !== null) {
      window.clearTimeout(holdDelayRef.current);
      holdDelayRef.current = null;
    }
    if (holdIntervalRef.current !== null) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
    holdActionRef.current = null;
    window.removeEventListener("pointerup", stopHoldScroll);
    window.removeEventListener("pointercancel", stopHoldScroll);
  }, []);

  useEffect(() => stopHoldScroll, [stopHoldScroll]);

  useEffect(() => {
    const act = holdActionRef.current;
    if (!act || act.type !== "cursor") return;
    if ((act.steps < 0 && state.cursor <= 0) || (act.steps > 0 && state.cursor >= state.text.length)) {
      stopHoldScroll();
    }
  }, [state.cursor, state.text.length, stopHoldScroll]);

  const startHoldAction = useCallback(
    (action: { type: "move" | "cursor"; steps: -1 | 1 }, e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      stopHoldScroll();
      holdActionRef.current = action;
      pointerSteppedRef.current = true;
      window.addEventListener("pointerup", stopHoldScroll);
      window.addEventListener("pointercancel", stopHoldScroll);
      dispatch(action);
      holdDelayRef.current = window.setTimeout(() => {
        holdDelayRef.current = null;
        dispatch(action);
        holdIntervalRef.current = window.setInterval(() => {
          dispatch(action);
        }, holdRepeatMs(speedRef.current));
      }, HOLD_DELAY_MS);
    },
    [dispatch, stopHoldScroll],
  );

  const onClickHoldAction = useCallback(
    (action: { type: "move" | "cursor"; steps: -1 | 1 }) => {
      if (pointerSteppedRef.current) {
        pointerSteppedRef.current = false;
        return;
      }
      dispatch(action);
    },
    [dispatch],
  );

  if (touchOnly) {
    return (
      <div
        ref={dockRef}
        className="pg-orb-wheel-dock wt-touch-notice"
        data-orb-ui
        data-voice-ui
        role="region"
        aria-label={`Wheel Typer for ${label}`}
        style={dockTop !== null ? { top: dockTop, bottom: "auto" } : undefined}
      >
        <div className="pg-orb-wheel-head">
          <span className="pg-orb-wheel-title">Wheel Typer</span>
        </div>
        <p className="wt-note">
          Wheel Typer is built for computers, where it uses the mouse wheel. Open Panga on a PC to use it.
        </p>
        <button
          type="button"
          className="btn-secondary btn-small clickable"
          data-orb-ui
          onMouseDown={keepFocus}
          onClick={onClose}
        >
          Back
        </button>
      </div>
    );
  }

  return (
    <div
      ref={dockRef}
      className="pg-orb-wheel-dock"
      data-orb-ui
      data-voice-ui
      role="region"
      aria-label={`Wheel Typer for ${label}`}
      style={dockTop !== null ? { top: dockTop, bottom: "auto" } : undefined}
    >
      <div className="pg-orb-wheel-head">
        <span className="pg-orb-wheel-title">Wheel · {label}</span>
        <button
          type="button"
          className="wt-layer clickable"
          data-orb-ui
          aria-label={`Character layer ${state.layer}. Show next layer`}
          onMouseDown={keepFocus}
          onClick={() => dispatch({ type: "layer", steps: 1 })}
        >
          {state.layer}
        </button>
        <select
          className="pg-orb-wheel-lang"
          data-orb-ui
          aria-label="Wheel Typer language"
          value={language}
          onChange={(e) => {
            const next: Language = e.target.value === "sw" ? "sw" : "en";
            saveLanguage(next);
            setLanguage(next);
          }}
        >
          <option value="en">English</option>
          <option value="sw">Kiswahili</option>
        </select>
        <button
          type="button"
          className="modal-close-x clickable"
          data-orb-ui
          aria-label="Close Wheel Typer"
          title="Close Wheel Typer (Esc)"
          onMouseDown={keepFocus}
          onClick={onClose}
        >
          ×
        </button>
      </div>

      {!touchOnly && (
        <div className="wt-speed pg-orb-wheel-speed" role="group" aria-label="Wheel scroll speed">
          <label htmlFor="pg-orb-wheel-speed" className="wt-speed-label">
            Speed
          </label>
          <button
            type="button"
            className="btn-secondary btn-small wt-speed-step clickable"
            data-orb-ui
            aria-label="Slower wheel speed"
            disabled={speed <= MIN_WHEEL_SPEED}
            onMouseDown={keepFocus}
            onClick={() => updateSpeed(speed - SPEED_STEP)}
          >
            −
          </button>
          <input
            id="pg-orb-wheel-speed"
            type="range"
            className="wt-speed-slider"
            data-orb-ui
            aria-label="Wheel speed"
            min={MIN_WHEEL_SPEED}
            max={MAX_WHEEL_SPEED}
            step={1}
            value={speed}
            onChange={(e) => updateSpeed(Number(e.target.value))}
          />
          <button
            type="button"
            className="btn-secondary btn-small wt-speed-step clickable"
            data-orb-ui
            aria-label="Faster wheel speed"
            disabled={speed >= MAX_WHEEL_SPEED}
            onMouseDown={keepFocus}
            onClick={() => updateSpeed(speed + SPEED_STEP)}
          >
            +
          </button>
          <span className="wt-speed-value" aria-live="polite">
            {wheelSpeedLabel(speed)}
          </span>
        </div>
      )}

      {(state.words ?? []).length > 0 && (
        <div className="wt-row" role="group" aria-label="Suggested words">
          {(state.words ?? []).map((word, i) => (
            <button
              key={word}
              type="button"
              data-orb-ui
              className={`wt-word clickable${state.pick === i + 1 ? " wt-current" : ""}`}
              onMouseDown={keepFocus}
              onClick={() => dispatch({ type: "accept", pick: i + 1 })}
            >
              {word}
            </button>
          ))}
        </div>
      )}

      <div className="wt-row" role="group" aria-label="Characters">
        <button
          type="button"
          data-orb-ui
          className="wt-scroll-btn clickable"
          aria-label="Scroll wheel left"
          title="Scroll left (hold to keep scrolling)"
          onMouseDown={keepFocus}
          onPointerDown={(e) => startHoldAction({ type: "move", steps: -1 }, e)}
          onPointerUp={stopHoldScroll}
          onPointerLeave={stopHoldScroll}
          onPointerCancel={stopHoldScroll}
          onBlur={stopHoldScroll}
          onClick={() => onClickHoldAction({ type: "move", steps: -1 })}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        {OFFSETS.map((offset) => (
          <button
            key={offset}
            type="button"
            data-orb-ui
            className={`wt-tile clickable${offset === 0 ? " wt-current" : ""}`}
            data-testid={offset === 0 ? "orb-wheel-current" : undefined}
            onMouseDown={keepFocus}
            onClick={() =>
              dispatch(offset === 0 ? { type: "select" } : { type: "move", steps: offset })
            }
          >
            {current(reduce(state, { type: "move", steps: offset }))}
          </button>
        ))}
        <button
          type="button"
          data-orb-ui
          className="wt-scroll-btn clickable"
          aria-label="Scroll wheel right"
          title="Scroll right (hold to keep scrolling)"
          onMouseDown={keepFocus}
          onPointerDown={(e) => startHoldAction({ type: "move", steps: 1 }, e)}
          onPointerUp={stopHoldScroll}
          onPointerLeave={stopHoldScroll}
          onPointerCancel={stopHoldScroll}
          onBlur={stopHoldScroll}
          onClick={() => onClickHoldAction({ type: "move", steps: 1 })}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>

      <div className="wt-row wt-cursor-row" role="group" aria-label="Cursor position">
        <button
          type="button"
          data-orb-ui
          className="wt-scroll-btn clickable"
          aria-label="Scroll cursor left"
          title="Move cursor left (hold to keep moving)"
          disabled={state.cursor <= 0}
          onMouseDown={keepFocus}
          onPointerDown={(e) => startHoldAction({ type: "cursor", steps: -1 }, e)}
          onPointerUp={stopHoldScroll}
          onPointerLeave={stopHoldScroll}
          onPointerCancel={stopHoldScroll}
          onBlur={stopHoldScroll}
          onClick={() => onClickHoldAction({ type: "cursor", steps: -1 })}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="6" y1="5" x2="6" y2="19" />
            <polyline points="17 17 11 12 17 7" />
          </svg>
        </button>
        <span className="wt-cursor-label">Cursor</span>
        <button
          type="button"
          data-orb-ui
          className="wt-scroll-btn clickable"
          aria-label="Scroll cursor right"
          title="Move cursor right (hold to keep moving)"
          disabled={state.cursor >= state.text.length}
          onMouseDown={keepFocus}
          onPointerDown={(e) => startHoldAction({ type: "cursor", steps: 1 }, e)}
          onPointerUp={stopHoldScroll}
          onPointerLeave={stopHoldScroll}
          onPointerCancel={stopHoldScroll}
          onBlur={stopHoldScroll}
          onClick={() => onClickHoldAction({ type: "cursor", steps: 1 })}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="7 17 13 12 7 7" />
            <line x1="18" y1="5" x2="18" y2="19" />
          </svg>
        </button>
      </div>

      <div className="wt-row">
        <button
          type="button"
          data-orb-ui
          className="btn-secondary btn-small clickable"
          onMouseDown={keepFocus}
          onClick={() => dispatch({ type: "space" })}
        >
          Space
        </button>
        {isMultiline && (
          <button
            type="button"
            data-orb-ui
            className="btn-secondary btn-small clickable"
            onMouseDown={keepFocus}
            onClick={() => dispatch({ type: "newline" })}
          >
            New line
          </button>
        )}
        <button
          type="button"
          data-orb-ui
          className="btn-secondary btn-small clickable"
          onMouseDown={keepFocus}
          onClick={() => dispatch({ type: "delete" })}
        >
          Delete
        </button>
      </div>
    </div>
  );
}

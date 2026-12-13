// React port of Write Swag's controller, scoped to one text area and its panel.
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { isOrbUiTarget } from "../components/orb/orbUi";
import { type Action, initialState, reduce, type State } from "./core";
import { DEFAULT_WHEEL_SPEED, normalizeWheelDeltaY, wheelSpeedParams } from "./speed";

export { wheelSpeedParams };

export type Predict = (before: string) => { words: string[]; start?: string | undefined };

export interface WheelTyperOptions {
  /** Wheel and button gestures are captured only inside this element. */
  zoneRef: RefObject<HTMLElement | null>;
  textRef: RefObject<HTMLTextAreaElement | null>;
  /** The text area's current React value. */
  value: string;
  onText: (text: string) => void;
  predict?: Predict | undefined;
  onWord?: (word: string) => void;
  /** Scroll speed from 1 (ultra-slow) to 100 (instant per wheel event). */
  speed?: number;
}

export function useWheelTyper(options: WheelTyperOptions) {
  const latest = useRef(options);
  latest.current = options;

  const stateRef = useRef<State>(initialState());
  const activeRef = useRef(false);
  const [view, setView] = useState(() => ({ state: stateRef.current, active: false }));

  const publish = useCallback(() => {
    setView({ state: stateRef.current, active: activeRef.current });
  }, []);

  const refresh = useCallback(() => {
    const state = stateRef.current;
    const { predict } = latest.current;
    if (!predict || (state.layer !== "abc" && state.layer !== "ABC")) {
      stateRef.current = { ...state, words: [], pick: 0 };
      return;
    }
    const { words, start } = predict(state.text.slice(0, state.cursor));
    stateRef.current = reduce(state, { type: "suggest", words, ...(start ? { start } : {}) });
  }, []);

  /** Picks up edits made by the keyboard, the Orb toolbar or React. */
  const sync = useCallback((): boolean => {
    const el = latest.current.textRef.current;
    if (!el) return false;
    const text = el.value;
    const cursor = el.selectionStart ?? text.length;
    if (text === stateRef.current.text && cursor === stateRef.current.cursor) return false;
    stateRef.current = { ...stateRef.current, text, cursor };
    return true;
  }, []);

  const activate = useCallback(() => {
    const el = latest.current.textRef.current;
    if (!el) return;
    activeRef.current = true;
    stateRef.current = initialState(el.value, el.selectionStart ?? el.value.length);
    refresh();
    publish();
  }, [publish, refresh]);

  const exit = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    publish();
  }, [publish]);

  const dispatch = useCallback(
    (action: Action) => {
      const el = latest.current.textRef.current;
      if (!el) return;
      if (!activeRef.current) activate();
      if (sync()) refresh();
      const before = stateRef.current;
      const next = reduce(before, action);
      stateRef.current = next;
      if (next.text !== before.text || next.cursor !== before.cursor) {
        if (next.text !== before.text) {
          el.value = next.text;
          latest.current.onText(next.text);
        }
        el.setSelectionRange(next.cursor, next.cursor);
        if (next.cursor === next.text.length) el.scrollTop = el.scrollHeight;
        const done = next.text.slice(0, next.cursor).match(/([\p{L}']+)[ .,?!]+$/u)?.[1];
        if (done && next.cursor > before.cursor) latest.current.onWord?.(done.toLowerCase());
        refresh();
      } else if (action.type === "layer") {
        refresh();
      }
      publish();
    },
    [activate, publish, refresh, sync],
  );

  // New word data or another language: recompute the suggestions.
  useEffect(() => {
    if (!activeRef.current) return;
    refresh();
    publish();
  }, [options.predict, publish, refresh]);

  // Keyboard and Orb edits. This must run after React has taken the new value: a
  // native "input" listener would re-render first and throw the keystroke away.
  useEffect(() => {
    if (!activeRef.current || !sync()) return;
    refresh();
    publish();
  }, [options.value, publish, refresh, sync]);

  useEffect(() => {
    const zone = latest.current.zoneRef.current;
    const textarea = latest.current.textRef.current;
    if (!zone || !textarea) return;

    let pointerType = "mouse";
    let pressToActivate = false;
    let left = { down: false, scrolled: false };
    let right = { down: false, scrolled: false };
    let wheelAccum = 0;
    let lastWheelStepAt = 0;
    let lastWheelMode: "move" | "delete" | "layer" = "move";

    const resetWheel = () => {
      wheelAccum = 0;
      lastWheelStepAt = 0;
    };

    const release = () => {
      pressToActivate = false;
      left = { down: false, scrolled: false };
      right = { down: false, scrolled: false };
      resetWheel();
    };
    const leave = () => {
      release();
      exit();
    };
    const inZone = (target: EventTarget | null) => target instanceof Node && zone.contains(target);

    const onPointerDown = (e: PointerEvent) => {
      pointerType = e.pointerType || "mouse";
    };

    const onMouseDown = (e: MouseEvent) => {
      // Taps send mouse events too; on touch only the panel buttons type.
      if (pointerType === "touch") return;
      if (!inZone(e.target)) {
        if (e.button === 0 && !isOrbUiTarget(e.target as Node | null)) leave();
        return;
      }
      if (e.button === 0) {
        if (e.target !== textarea) return;
        if (activeRef.current) {
          // Keep the caret still: this click types, or starts a delete gesture.
          e.preventDefault();
          left = { down: true, scrolled: false };
        } else {
          // The first click only turns typing on, once the caret is placed.
          pressToActivate = true;
        }
        return;
      }
      if (!activeRef.current) return;
      e.preventDefault();
      if (e.button === 1) dispatch({ type: "select" });
      else if (e.button === 2) right = { down: true, scrolled: false };
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0 && pressToActivate) {
        pressToActivate = false;
        activate();
        return;
      }
      if (e.button === 0 && left.down) {
        left.down = false;
        if (!left.scrolled && inZone(e.target)) dispatch({ type: "select" });
      } else if (e.button === 2 && right.down) {
        e.preventDefault();
        right.down = false;
        if (!right.scrolled && inZone(e.target)) dispatch({ type: "space" });
      } else if (e.button === 1 && activeRef.current && inZone(e.target)) {
        // Stops middle-click paste on Linux.
        e.preventDefault();
      }
    };

    const onAuxClick = (e: MouseEvent) => {
      if (activeRef.current && inZone(e.target)) e.preventDefault();
    };
    const onContextMenu = (e: MouseEvent) => {
      if (activeRef.current && inZone(e.target) && pointerType !== "touch") e.preventDefault();
    };

    const onWheel = (e: WheelEvent) => {
      // ctrlKey means pinch or browser zoom; leave it alone.
      if (!activeRef.current || e.deltaY === 0 || e.ctrlKey) return;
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

      const { thresholdPx, cooldownMs } = wheelSpeedParams(
        latest.current.speed ?? DEFAULT_WHEEL_SPEED,
      );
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
      if (e.key === "Escape") leave();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (e.target === textarea) {
        // Keyboard focus activates at once; a mouse press waits for release.
        if (!pressToActivate && !activeRef.current && pointerType !== "touch") activate();
      } else if (!inZone(e.target) && !isOrbUiTarget(e.target as Node | null)) {
        leave();
      }
    };
    // Tab moves focus by keyboard even after an earlier touch.
    const onTab = (e: KeyboardEvent) => {
      if (e.key === "Tab") pointerType = "mouse";
    };
    // The caret can move without the text changing.
    const onCaret = () => {
      if (!activeRef.current || !sync()) return;
      refresh();
      publish();
    };
    const onVisibility = () => {
      if (document.hidden) leave();
    };

    // wheel needs passive: false to block scrolling, which React's onWheel cannot do.
    zone.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("auxclick", onAuxClick);
    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("keydown", onTab, true);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", leave);
    textarea.addEventListener("keyup", onCaret);
    textarea.addEventListener("select", onCaret);

    return () => {
      zone.removeEventListener("wheel", onWheel);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("auxclick", onAuxClick);
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("keydown", onTab, true);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", leave);
      textarea.removeEventListener("keyup", onCaret);
      textarea.removeEventListener("select", onCaret);
    };
  }, [activate, dispatch, exit, publish, refresh, sync]);

  return { state: view.state, active: view.active, dispatch, exit };
}

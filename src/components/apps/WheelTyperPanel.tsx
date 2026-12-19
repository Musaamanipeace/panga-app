import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canUseApp } from "../../auth/session";
import { getSessionUserId } from "../../auth/sessionUserId";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { current, reduce } from "../../wheel/core";
import { isTouchOnly } from "../../wheel/device";
import { loadPack, predict, type Language, type Pack } from "../../wheel/predict";
import { saveToMain, type SaveKind } from "../../wheel/save";
import {
  clampWheelSpeed,
  HOLD_DELAY_MS,
  holdRepeatMs,
  MAX_WHEEL_SPEED,
  MIN_WHEEL_SPEED,
  SPEED_STEP,
  wheelSpeedLabel,
} from "../../wheel/speed";
import {
  learnWord,
  loadDraft,
  loadLanguage,
  loadLearned,
  loadWheelSpeed,
  saveDraft,
  saveLanguage,
  saveWheelSpeed,
  type DraftSlot,
} from "../../wheel/storage";
import { useWheelTyper } from "../../wheel/useWheelTyper";
import { showToast } from "../ui";
import WheelExtensionModal from "./WheelExtensionModal";

const OFFSETS = [-2, -1, 0, 1, 2];
const SAVE_LABELS: Record<SaveKind, string> = { thought: "Thought", note: "Note", clip: "Clip" };

export default function WheelTyperPanel({
  slot,
  onBack,
}: {
  slot: DraftSlot;
  onBack?: () => void;
}) {
  const [touchOnly] = useState(isTouchOnly);
  const [text, setText] = useState(() => loadDraft(slot));
  const [language, setLanguage] = useState<Language>(loadLanguage);
  const [speed, setSpeed] = useState<number>(loadWheelSpeed);
  const [loaded, setLoaded] = useState<{ language: Language; pack: Pack } | null>(null);
  const [saving, setSaving] = useState(false);
  const [extModalOpen, setExtModalOpen] = useState(false);
  const zoneRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const { enabled: spellCheck } = useSpellCheckEnabled();

  useEffect(() => saveDraft(slot, text), [slot, text]);

  useEffect(() => {
    let cancelled = false;
    loadPack(language).then(
      (pack) => {
        if (!cancelled) setLoaded({ language, pack });
      },
      () => {
        if (!cancelled) showToast("Word suggestions could not load.", "error");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [language]);

  const pack = loaded?.language === language ? loaded.pack : null;
  const suggest = useMemo(
    () =>
      pack
        ? (before: string) => predict(pack, before, loadLearned(language))
        : // Not loaded yet: clear the other language's suggestions.
          () => ({ words: [] as string[] }),
    [pack, language],
  );
  const onWord = useCallback((word: string) => learnWord(language, word), [language]);

  const updateSpeed = useCallback((next: number) => {
    const clamped = clampWheelSpeed(next);
    saveWheelSpeed(clamped);
    setSpeed(clamped);
  }, []);

  const { state, active, dispatch, exit } = useWheelTyper({
    zoneRef,
    textRef,
    value: text,
    onText: setText,
    predict: suggest,
    onWord,
    speed,
  });

  // The window has no app shell, so sign-out in another window must be noticed here.
  useEffect(() => {
    const user = getSessionUserId();
    const onStorage = () => {
      if (!canUseApp() || getSessionUserId() !== user) window.location.reload();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const copy = useCallback(async () => {
    const value = textRef.current?.value ?? "";
    if (!value) return showToast("Nothing to copy yet.", "info");
    try {
      await navigator.clipboard.writeText(value);
      showToast("Copied.", "success");
    } catch {
      showToast("Copy failed. Select the text and copy it by hand.", "error");
    }
  }, []);

  const save = useCallback(async (kind: SaveKind) => {
    const label = SAVE_LABELS[kind];
    setSaving(true);
    try {
      const result = await saveToMain(kind, textRef.current?.value ?? "");
      if (result === "saved") showToast(`Saved as ${label} in Global.`, "success");
      else if (result === "duplicate") showToast("Already the latest Clip.", "info");
      else showToast("Nothing to save yet.", "info");
    } catch (error) {
      console.error("Wheel Typer save failed", error);
      showToast(`Could not save the ${label}.`, "error");
    } finally {
      setSaving(false);
    }
  }, []);

  // Orb "This screen" actions.
  useEffect(() => {
    const onContextAction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ domain?: string; action?: string; actionId?: string }>)
        .detail;
      if (detail?.domain !== "wheel_typer" && detail?.domain !== "panga_apps") return;
      const action = detail.action ?? detail.actionId;
      if (action === "wheel_copy") void copy();
      else if (action === "wheel_save_thought") void save("thought");
      else if (action === "wheel_save_note") void save("note");
      else if (action === "wheel_save_clip") void save("clip");
    };
    window.addEventListener("panga-context-action", onContextAction);
    return () => window.removeEventListener("panga-context-action", onContextAction);
  }, [copy, save]);

  const empty = text.trim().length === 0;
  // Panel buttons must not take focus from the text area.
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  const speedRef = useRef(speed);
  speedRef.current = speed;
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
    if (!act || act.type !== "cursor" || !active) return;
    if ((act.steps < 0 && state.cursor <= 0) || (act.steps > 0 && state.cursor >= state.text.length)) {
      stopHoldScroll();
    }
  }, [active, state.cursor, state.text.length, stopHoldScroll]);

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
      <section aria-label="Wheel Typer" className="wt">
        <div className="wt-zone pg-card wt-touch-notice" role="status">
          <p className="wt-note">
            Wheel Typer is built for computers, where it uses the mouse wheel. Open Panga on a PC to use it.
          </p>
          <button
            type="button"
            className="btn-secondary clickable"
            onClick={() => {
              if (onBack) onBack();
              else if (window.history.length > 1) window.history.back();
              else window.location.assign("/home?tab=Home");
            }}
          >
            Back
          </button>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Wheel Typer" className="wt">
      <div ref={zoneRef} className="wt-zone pg-card">
        <textarea
          ref={textRef}
          className="wt-text"
          aria-label="Wheel Typer text"
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          {...spellCheckInputProps(spellCheck)}
        />

        <div className="wt-status">
          <button
            type="button"
            className="wt-layer clickable"
            aria-label={`Character layer ${state.layer}. Show next layer`}
            onMouseDown={keepFocus}
            onClick={() => dispatch({ type: "layer", steps: 1 })}
          >
            {state.layer}
          </button>
          {!touchOnly && (
            <span role="status" className={active ? "wt-on" : undefined}>
              {active ? "Typing on" : "Click the text to start typing"}
            </span>
          )}
          <select
            aria-label="Suggestion language"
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
        </div>

        {!touchOnly && (
          <div className="wt-speed" role="group" aria-label="Wheel scroll speed">
            <label htmlFor={`wt-speed-${slot}`} className="wt-speed-label">
              Wheel speed
            </label>
            <button
              type="button"
              className="btn-secondary btn-small wt-speed-step clickable"
              aria-label="Slower wheel speed"
              disabled={speed <= MIN_WHEEL_SPEED}
              onMouseDown={keepFocus}
              onClick={() => updateSpeed(speed - SPEED_STEP)}
            >
              −
            </button>
            <input
              id={`wt-speed-${slot}`}
              type="range"
              className="wt-speed-slider"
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

        <div className="wt-row" role="group" aria-label="Suggested words">
          {(state.words ?? []).map((word, i) => (
            <button
              key={word}
              type="button"
              className={`wt-word clickable${state.pick === i + 1 ? " wt-current" : ""}`}
              onMouseDown={keepFocus}
              onClick={() => dispatch({ type: "accept", pick: i + 1 })}
            >
              {word}
            </button>
          ))}
        </div>

        <div className="wt-row" role="group" aria-label="Characters">
          <button
            type="button"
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
              className={`wt-tile clickable${offset === 0 ? " wt-current" : ""}`}
              data-testid={offset === 0 ? "wheel-current" : undefined}
              onMouseDown={keepFocus}
              onClick={() =>
                dispatch(offset === 0 ? { type: "select" } : { type: "move", steps: offset })
              }
            >
              {/* Show exactly what scrolling would reach, including suggested words. */}
              {current(reduce(state, { type: "move", steps: offset }))}
            </button>
          ))}
          <button
            type="button"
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
            className="wt-scroll-btn clickable"
            aria-label="Scroll cursor left"
            title="Move cursor left (hold to keep moving)"
            disabled={text.length === 0 || (active && state.cursor <= 0)}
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
            className="wt-scroll-btn clickable"
            aria-label="Scroll cursor right"
            title="Move cursor right (hold to keep moving)"
            disabled={text.length === 0 || (active && state.cursor >= state.text.length)}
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
          {(["space", "newline", "delete"] as const).map((type) => (
            <button
              key={type}
              type="button"
              className="btn-secondary btn-small clickable"
              onMouseDown={keepFocus}
              onClick={() => dispatch({ type })}
            >
              {type === "space" ? "Space" : type === "newline" ? "New line" : "Delete"}
            </button>
          ))}
          {active && !touchOnly && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onMouseDown={keepFocus}
              onClick={exit}
            >
              Stop (Esc)
            </button>
          )}
        </div>

        {!touchOnly && (
          <ul className="wt-help">
            <li>Scroll: move</li>
            <li>Left or wheel click: type</li>
            <li>Right click: space</li>
            <li>Hold left and scroll: delete</li>
            <li>Hold right and scroll: layer</li>
          </ul>
        )}
      </div>

      <div className="wt-actions">
        <button
          type="button"
          className="btn-primary clickable"
          disabled={!text}
          onClick={() => void copy()}
        >
          Copy
        </button>
        <button
          type="button"
          className="btn-secondary clickable"
          onClick={() => setExtModalOpen(true)}
        >
          Browser extension
        </button>
        <span className="wt-save-label">Save as</span>
        {(Object.keys(SAVE_LABELS) as SaveKind[]).map((kind) => (
          <button
            key={kind}
            type="button"
            className="btn-secondary clickable"
            disabled={empty || saving}
            onClick={() => void save(kind)}
          >
            {SAVE_LABELS[kind]}
          </button>
        ))}
      </div>

      {!touchOnly && <WheelExtensionModal open={extModalOpen} onClose={() => setExtModalOpen(false)} />}
    </section>
  );
}

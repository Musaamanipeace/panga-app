import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isDictatable } from "./eligibility";
import { insertAtCaret, type DictationTarget } from "./insertText";
import { createEngine, probeServerEngine, resolveEngineId } from "./engines";
import { useVoicePrefs } from "./prefs";
import type { EngineEvents, EngineStatus, VoiceEngine } from "./types";
import { confirmAction } from "../components/ui";
import { formatPackSize, getManifestPack, getPackIdForVoiceModelKey } from "../offline/manifest";
import { getPackStatus } from "../offline/store";
import { getComposeTarget } from "../components/orb/orbCompose";
import { isOrbVoiceHosted } from "../components/orb/orbHostState";
import { getKeyboardDockState, KEYBOARD_STATE_EVENT } from "../keyboard/keyboardInputMode";

export interface VoiceStateSnapshot {
  listening: boolean;
  label: string;
  available: boolean;
  hasTarget: boolean;
}

let lastVoiceState: VoiceStateSnapshot = {
  listening: false,
  label: "",
  available: false,
  hasTarget: false,
};

export function getLastVoiceState(): VoiceStateSnapshot {
  return lastVoiceState;
}

interface Props {
  children: ReactNode;
  /** Tests only: use this engine instead of the user's configured one. */
  testEngine?: VoiceEngine;
}

function friendlyError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Microphone access was blocked. Allow it in your browser's site settings.";
  }
  if (name === "NotFoundError") return "No microphone was found.";
  return e instanceof Error && e.message ? e.message : "Voice input failed.";
}

function useAnchorRect(el: HTMLElement | null): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!el) return;
    let raf = 0;
    const measure = () => setRect(el.getBoundingClientRect());
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    ro?.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      ro?.disconnect();
    };
  }, [el]);
  return el ? rect : null;
}

function MicIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <line x1="12" y1="18" x2="12" y2="22" />
    </svg>
  );
}

/**
 * Adds voice dictation to every text field in the app. A small mic appears
 * next to whichever field is focused; dictated phrases are inserted at that
 * field's caret and never overwrite existing text. Mount once, near the root.
 */
export default function VoiceProvider({ children, testEngine }: Props) {
  const prefs = useVoicePrefs();
  const [serverChecked, setServerChecked] = useState(false);
  const [target, setTarget] = useState<DictationTarget | null>(null);
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState<EngineStatus>({ kind: "idle" });
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [orbHosted, setOrbHosted] = useState(() => isOrbVoiceHosted());
  const [kbToolsOpen, setKbToolsOpen] = useState(() => {
    const s = getKeyboardDockState();
    return s.open && s.toolsOpen;
  });

  const listeningRef = useRef(false);
  const engineRef = useRef<VoiceEngine | null>(null);
  const targetRef = useRef<DictationTarget | null>(null);
  const dictationTargetRef = useRef<DictationTarget | null>(null);
  targetRef.current = target;

  useEffect(() => {
    if (testEngine) return;
    void probeServerEngine().then(() => setServerChecked(true));
  }, [testEngine]);

  const engineId = useMemo(
    () => (testEngine ? testEngine.id : resolveEngineId(prefs.engine)),
    // serverChecked: re-resolve once we know whether a server engine exists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [prefs.engine, serverChecked, testEngine],
  );

  const stopDictation = useCallback(async () => {
    if (!listeningRef.current) return;
    listeningRef.current = false;
    setListening(false);
    setInterim("");
    const engine = engineRef.current;
    engineRef.current = null;
    try {
      await engine?.stop(); // waits for already-spoken phrases to be inserted
    } catch {
      /* engine already stopped */
    }
    dictationTargetRef.current = null;
    setStatus({ kind: "idle" });
  }, []);

  const startDictation = useCallback(async (explicitTarget?: Element | null) => {
    let el = targetRef.current && targetRef.current.isConnected ? targetRef.current : null;
    if (explicitTarget && isDictatable(explicitTarget)) {
      el = explicitTarget;
      targetRef.current = explicitTarget;
      setTarget(explicitTarget);
    } else if (!el && isDictatable(document.activeElement)) {
      el = document.activeElement;
      targetRef.current = el;
      setTarget(el);
    } else if (!el) {
      const armed = getComposeTarget()?.el;
      if (armed && armed.isConnected && isDictatable(armed)) {
        el = armed;
        targetRef.current = armed;
        setTarget(armed);
      }
    }
    if (!el || !engineId || listeningRef.current) return;
    if (!testEngine && engineId === "local") {
      const packId = getPackIdForVoiceModelKey(prefs.model);
      if (packId) {
        const packStatus = await getPackStatus(packId);
        if (!packStatus.ready) {
          const pack = getManifestPack(packId);
          const sizeText = pack ? formatPackSize(pack.totalBytes) : "43 MB";
          const go = await confirmAction({
            title: `Voice typing needs a ${sizeText} download`,
            message: "Download Voice typing once to dictate offline in any text box.",
            confirmLabel: "Get voice typing",
            cancelLabel: "Not now",
          });
          if (go && typeof window !== "undefined") {
            window.history.pushState(null, "", "/downloads?tab=models&focus=voice");
            window.dispatchEvent(new PopStateEvent("popstate"));
          }
          return;
        }
      }
    }
    setError(null);
    setInterim("");
    const engine = testEngine ?? createEngine(engineId);
    engineRef.current = engine;
    dictationTargetRef.current = el;
    listeningRef.current = true;
    setListening(true);

    const events: EngineEvents = {
      onInterim: (t) => {
        if (listeningRef.current) setInterim(t);
      },
      onFinal: (text) => {
        const dest = dictationTargetRef.current;
        if (dest && dest.isConnected) insertAtCaret(dest, text);
        setInterim("");
      },
      onStatus: setStatus,
      onError: (message) => {
        setError(message);
        void stopDictation();
      },
    };
    try {
      await engine.start(events, { lang: prefs.lang });
    } catch (e) {
      events.onError(friendlyError(e));
    }
  }, [engineId, testEngine, prefs.lang, prefs.model, stopDictation]);

  const toggle = useCallback((explicitTarget?: Element | null) => {
    if (listeningRef.current) void stopDictation();
    else void startDictation(explicitTarget);
  }, [startDictation, stopDictation]);

  useEffect(() => {
    const onToggle = (e: Event) => {
      const explicit = (e as CustomEvent<{ target?: Element | null }>).detail?.target;
      toggle(explicit);
    };
    const onStart = (e: Event) => {
      const explicit = (e as CustomEvent<{ target?: Element | null }>).detail?.target;
      void startDictation(explicit);
    };
    const onStop = () => {
      void stopDictation();
    };
    const onOrbHost = (e: Event) => {
      const hosted = Boolean((e as CustomEvent<boolean>).detail);
      setOrbHosted(hosted);
    };
    const onKbState = () => {
      const s = getKeyboardDockState();
      setKbToolsOpen(s.open && s.toolsOpen);
    };
    window.addEventListener("panga-voice-toggle", onToggle);
    window.addEventListener("panga-voice-start", onStart);
    window.addEventListener("panga-voice-stop", onStop);
    window.addEventListener("panga-orb-voice-host", onOrbHost);
    window.addEventListener(KEYBOARD_STATE_EVENT, onKbState);
    setOrbHosted(isOrbVoiceHosted());
    onKbState();
    return () => {
      window.removeEventListener("panga-voice-toggle", onToggle);
      window.removeEventListener("panga-voice-start", onStart);
      window.removeEventListener("panga-voice-stop", onStop);
      window.removeEventListener("panga-orb-voice-host", onOrbHost);
      window.removeEventListener(KEYBOARD_STATE_EVENT, onKbState);
    };
  }, [startDictation, stopDictation, toggle]);

  // Follow focus: the mic attaches to the focused text field, and an active
  // dictation moves with the caret when you click into another field.
  useEffect(() => {
    const inVoiceUi = (el: Element | null) => !!el?.closest?.("[data-voice-ui], [data-orb-ui]");

    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as Element | null;
      if (isDictatable(t)) {
        setTarget((prev) => (prev === t ? prev : t));
        setError(null);
        if (listeningRef.current) dictationTargetRef.current = t;
      } else if (!inVoiceUi(t)) {
        if (listeningRef.current) void stopDictation();
        setTarget((prev) => (prev === null ? prev : null));
      }
    };
    let focusOutTimer: ReturnType<typeof setTimeout> | null = null;
    const onFocusOut = (e: FocusEvent) => {
      if (listeningRef.current) return;
      const next = e.relatedTarget as Element | null;
      if (next && (isDictatable(next) || inVoiceUi(next))) return;
      if (focusOutTimer) clearTimeout(focusOutTimer);
      focusOutTimer = setTimeout(() => {
        focusOutTimer = null;
        if (typeof document !== "undefined" && !listeningRef.current && !isDictatable(document.activeElement)) {
          setTarget((prev) => (prev === null ? prev : null));
        }
      }, 150);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && listeningRef.current) {
        void stopDictation();
      }
    };
    const onVisibility = () => {
      if (document.hidden && listeningRef.current) void stopDictation();
    };

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", onVisibility);
    // A field may already be focused when we mount (e.g. autoFocus).
    if (isDictatable(document.activeElement)) {
      const active = document.activeElement;
      setTarget((prev) => (prev === active ? prev : active));
    }
    return () => {
      if (focusOutTimer) clearTimeout(focusOutTimer);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [stopDictation, toggle]);

  useEffect(() => () => void stopDictation(), [stopDictation]);

  const rect = useAnchorRect(orbHosted ? null : target);

  let label = "";
  if (error) label = error;
  else if (status.kind === "loading") {
    const pct = status.progress === null ? "" : ` ${Math.round(status.progress * 100)}%`;
    label = `Loading speech model…${pct}`;
  } else if (status.kind === "transcribing") label = "Transcribing…";
  else if (listening && status.kind === "listening") label = interim || "Listening…";
  else if (listening) label = "Starting…";

  useEffect(() => {
    if (typeof window === "undefined") return;
    lastVoiceState = {
      listening,
      label,
      available: Boolean(engineId),
      hasTarget: Boolean(target),
    };
    window.dispatchEvent(
      new CustomEvent("panga-voice-state", {
        detail: {
          listening,
          status,
          error,
          label,
          available: Boolean(engineId),
          hasTarget: Boolean(target),
        },
      }),
    );
  }, [listening, status, error, label, engineId, target]);

  let overlay: ReactNode = null;
  if (!orbHosted && !kbToolsOpen && engineId && target && rect && rect.bottom >= 0 && rect.top <= window.innerHeight) {
    const inOverlay = !!target.closest(".modal, .drawer-panel, .thought-panel, .thought-editor-sheet, .assistant-sheet");
    const headerRect = !inOverlay ? document.querySelector(".app-header")?.getBoundingClientRect() : null;
    const minTop = headerRect && headerRect.bottom > 0 ? Math.max(8, headerRect.bottom + 6) : 8;
    const below = rect.top - 38 < minTop;
    const rawTop = below ? rect.bottom + 6 : rect.top - 38;
    const top = Math.min(Math.max(minTop, rawTop), Math.max(minTop, window.innerHeight - 40));
    const right = Math.min(Math.max(8, window.innerWidth - rect.right), Math.max(8, window.innerWidth - 44));
    const prevent = (e: { preventDefault(): void }) => e.preventDefault(); // keep focus (and caret) in the field
    overlay = createPortal(
      <div data-voice-ui className="voice-fab" style={{ top, right }} role="group" aria-label="Voice dictation">
        {label && (
          <span className={`voice-fab-label${error ? " voice-fab-error" : ""}`} role="status" aria-live="polite">
            {label}
          </span>
        )}
        <button
          type="button"
          tabIndex={-1}
          className={`voice-fab-btn${listening ? " voice-fab-btn-on" : ""}`}
          aria-pressed={listening}
          aria-label={listening ? "Stop dictation" : "Start dictation"}
          title={listening ? "Stop dictation" : "Dictate into this field"}
          onPointerDown={prevent}
          onMouseDown={prevent}
          onClick={() => toggle()}
        >
          <MicIcon />
        </button>
      </div>,
      document.body,
    );
  }

  return (
    <>
      {children}
      {overlay}
    </>
  );
}

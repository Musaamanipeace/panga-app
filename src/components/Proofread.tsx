import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { chatCompletion, type ChatMessage } from "../ai/chat";
import { ModelNotFoundError } from "../ai/providers";
import { findConfiguredAIProvider, type AIProviderId } from "../data/settings";
import { isLocalAiModeEnabled, setLocalAiModeEnabled } from "../ai/local/models";
import {
  buildLocalProofreadSystemPrompt,
  buildProofreadSystemPrompt,
  parseProofreadReply,
  type ProofreadMode,
} from "../proofread/prompt";
import { copyToClipboard } from "./ui";
import { reportUserError } from "../utils/userMessages";
import {
  correctTextOffline,
  primeOfflineSpellVocabulary,
} from "../data/spellCorrector";
import {
  spellCheckInputProps,
  useSpellCheckEnabled,
} from "../data/useSpellCheck";

interface Props {
  initialText?: string;
  onApply?: (correctedText: string) => void;
  onClose?: () => void;
}

interface ClarifyState {
  question: string;
  options: string[];
  originalText: string;
  mode: ProofreadMode;
  history: ChatMessage[];
}

function isAbortErr(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

export default function Proofread({ initialText = "", onApply, onClose }: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [text, setText] = useState(initialText);
  const [locked, setLocked] = useState(false);
  const [hasResult, setHasResult] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busyMode, setBusyMode] = useState<ProofreadMode | null>(null);
  const [busyUsingLocal, setBusyUsingLocal] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [waitSeconds, setWaitSeconds] = useState<number | null>(null);
  const [lastMode, setLastMode] = useState<ProofreadMode>("grammar");
  const [error, setError] = useState<string | null>(null);
  const [isModelError, setIsModelError] = useState(false);
  const [clarify, setClarify] = useState<ClarifyState | null>(null);
  const [customAnswer, setCustomAnswer] = useState("");
  const [offlineNote, setOfflineNote] = useState<string | null>(null);
  const [localMode, setLocalMode] = useState(() => isLocalAiModeEnabled());
  const [switchedToOnline, setSwitchedToOnline] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const runTokenRef = useRef(0);

  useEffect(() => {
    void primeOfflineSpellVocabulary();
  }, []);

  useEffect(() => {
    const syncLocalMode = () => setLocalMode(isLocalAiModeEnabled());
    window.addEventListener("panga-local-ai-mode-updated", syncLocalMode);
    window.addEventListener("panga-settings-updated", syncLocalMode);
    return () => {
      window.removeEventListener("panga-local-ai-mode-updated", syncLocalMode);
      window.removeEventListener("panga-settings-updated", syncLocalMode);
    };
  }, []);

  useEffect(() => {
    if (busyMode === null) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [busyMode]);

  useEffect(() => {
    return () => {
      runTokenRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  function stopCurrentRun() {
    runTokenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setBusyMode(null);
    setBusyUsingLocal(false);
    setWaitSeconds(null);
  }

  function runOfflineSpellFix() {
    if (!text.trim() || locked) return;
    setError(null);
    setClarify(null);
    const res = correctTextOffline(text);
    if (res.fixedCount > 0) {
      setText(res.correctedText);
      setHasResult(true);
      const summary = res.changes
        .slice(0, 4)
        .map((c) => `${c.from} → ${c.to}`)
        .join(", ");
      setOfflineNote(
        `Fixed ${res.fixedCount} spelling ${res.fixedCount === 1 ? "issue" : "issues"} offline (${summary}${res.changes.length > 4 ? "…" : ""}).`
      );
    } else {
      setOfflineNote("No offline spelling issues detected.");
    }
  }

  async function runProofread(mode: ProofreadMode, opts?: { forceProvider?: AIProviderId }) {
    if (!text.trim() || (busyMode && !opts?.forceProvider)) return;

    const useLocal = !opts?.forceProvider && isLocalAiModeEnabled();
    if (!useLocal && typeof navigator !== "undefined" && navigator.onLine === false) {
      setError("You are offline. Connect to the internet to use the online model, or tap Fix spelling (Offline).");
      return;
    }

    if (opts?.forceProvider && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    const token = ++runTokenRef.current;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    abortRef.current = ctrl;

    setBusyMode(mode);
    setBusyUsingLocal(useLocal);
    setLastMode(mode);
    setWaitSeconds(null);
    setError(null);
    setIsModelError(false);
    setClarify(null);

    const originalText = text;
    const messages: ChatMessage[] = [{ role: "user", content: originalText }];
    const systemPrompt = useLocal
      ? buildLocalProofreadSystemPrompt(mode)
      : buildProofreadSystemPrompt(mode);

    try {
      const res = await chatCompletion(messages, {
        system: systemPrompt,
        task: "proofread",
        inputTokens: Math.ceil(originalText.length / 4),
        cacheKey: useLocal ? undefined : `${mode}:${originalText}`,
        signal: ctrl?.signal,
        ...(opts?.forceProvider ? { provider: opts.forceProvider } : {}),
        onCountdown: (sec) => {
          if (runTokenRef.current === token) setWaitSeconds(sec);
        },
      });
      if (runTokenRef.current !== token) return;
      setWaitSeconds(null);
      if (!res.text.trim()) {
        throw new Error("Empty response returned by the AI model.");
      }
      const parsed = parseProofreadReply(res.text);
      if (parsed.kind === "clarify") {
        setClarify({
          question: parsed.question,
          options: parsed.options,
          originalText,
          mode,
          history: [...messages, { role: "assistant", content: res.text }],
        });
      } else {
        setText(parsed.text);
        setLocked(true);
        setHasResult(true);
      }
    } catch (e) {
      if (runTokenRef.current !== token || isAbortErr(e)) return;
      setWaitSeconds(null);
      setIsModelError(e instanceof ModelNotFoundError);
      setError(reportUserError(e, { action: "proofread this text", area: "ai", scope: "Proofread.run" }));
    } finally {
      if (runTokenRef.current === token) {
        abortRef.current = null;
        setBusyMode(null);
        setBusyUsingLocal(false);
      }
    }
  }

  async function switchToOnlineAndRun(modeToRun: ProofreadMode) {
    const wasRunning = busyMode !== null;
    stopCurrentRun();
    setError(null);
    setIsModelError(false);

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setError("You are offline. Connect to the internet to use the online model.");
      return;
    }

    const configured = await findConfiguredAIProvider().catch(() => null);
    if (!configured) {
      setError("No online AI key is saved yet. Add one in Settings → AI assistant.");
      return;
    }

    setLocalAiModeEnabled(false);
    setLocalMode(false);
    setSwitchedToOnline(true);

    if ((wasRunning || error) && !locked && text.trim()) {
      void runProofread(modeToRun, { forceProvider: configured });
    }
  }

  function switchBackToLocal() {
    stopCurrentRun();
    setError(null);
    setIsModelError(false);
    setLocalAiModeEnabled(true);
    setLocalMode(true);
    setSwitchedToOnline(false);
  }

  async function submitClarification(answer: string) {
    const clean = answer.trim();
    if (!clean || !clarify || busyMode) return;

    const useLocal = isLocalAiModeEnabled();
    if (!useLocal && typeof navigator !== "undefined" && navigator.onLine === false) {
      setError("You are offline. Connect to the internet to use the online model.");
      return;
    }

    const token = ++runTokenRef.current;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    abortRef.current = ctrl;

    setBusyMode(clarify.mode);
    setBusyUsingLocal(useLocal);
    setWaitSeconds(null);
    setError(null);
    setIsModelError(false);

    const messages: ChatMessage[] = [
      ...clarify.history,
      { role: "user", content: `Original text:\n${clarify.originalText}\n\nClarification: ${clean}` },
    ];

    try {
      const res = await chatCompletion(messages, {
        system: useLocal
          ? buildLocalProofreadSystemPrompt(clarify.mode)
          : buildProofreadSystemPrompt(clarify.mode),
        task: "proofread",
        inputTokens: Math.ceil(
          messages.reduce((acc, m) => acc + m.content.length, 0) / 4
        ),
        signal: ctrl?.signal,
        onCountdown: (sec) => {
          if (runTokenRef.current === token) setWaitSeconds(sec);
        },
      });
      if (runTokenRef.current !== token) return;
      setWaitSeconds(null);
      if (!res.text.trim()) {
        throw new Error("Empty response returned by the AI model.");
      }
      const parsed = parseProofreadReply(res.text);
      if (parsed.kind === "clarify") {
        setClarify({
          question: parsed.question,
          options: parsed.options,
          originalText: clarify.originalText,
          mode: clarify.mode,
          history: [...messages, { role: "assistant", content: res.text }],
        });
        setCustomAnswer("");
      } else {
        setText(parsed.text);
        setLocked(true);
        setHasResult(true);
        setClarify(null);
        setCustomAnswer("");
      }
    } catch (e) {
      if (runTokenRef.current !== token || isAbortErr(e)) return;
      setWaitSeconds(null);
      setIsModelError(e instanceof ModelNotFoundError);
      setError(reportUserError(e, { action: "finish proofreading", area: "ai", scope: "Proofread.clarify" }));
    } finally {
      if (runTokenRef.current === token) {
        abortRef.current = null;
        setBusyMode(null);
        setBusyUsingLocal(false);
      }
    }
  }

  async function handleCopy() {
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  const missingKey = error && /API key|AI key|model selected/i.test(error);
  const showChooseModel = Boolean(
    error && (isModelError || /Choose a different model|was not found/i.test(error))
  );
  const showModeBar = localMode || switchedToOnline;

  return (
    <form
      className="proofread-tool"
      onSubmit={(e) => {
        e.preventDefault();
        if (!locked) void runProofread("grammar");
      }}
      style={{ display: "flex", flexDirection: "column", gap: 10 }}
    >
      <textarea
        className="pg-wide"
        rows={8}
        value={text}
        readOnly={locked}
        aria-label="Text to proofread"
        placeholder="Paste or type text to check grammar and spelling…"
        {...spellInput}
        onChange={(e) => {
          setText(e.target.value);
          if (hasResult) setHasResult(false);
          if (offlineNote) setOfflineNote(null);
        }}
        style={{
          margin: 0,
          padding: "10px 12px",
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--color-border)",
          background: locked ? "var(--color-bg-subtle)" : "var(--color-bg)",
          fontFamily: "inherit",
          fontSize: 14,
          lineHeight: 1.55,
          resize: "vertical",
        }}
      />

      {showModeBar && (
        <div className="proofread-mode-bar" role="status" aria-live="polite">
          <span>
            {localMode
              ? busyMode !== null && busyUsingLocal
                ? elapsedSec >= 3
                  ? `On-device model is checking… (${elapsedSec}s)`
                  : "Using on-device model"
                : "Using on-device model"
              : "Using online model"}
          </span>
          <div className="proofread-mode-actions">
            {busyMode !== null && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={stopCurrentRun}
              >
                Stop
              </button>
            )}
            {localMode ? (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => void switchToOnlineAndRun(busyMode ?? lastMode)}
              >
                Switch to online
              </button>
            ) : (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={busyMode !== null}
                onClick={switchBackToLocal}
              >
                Use on-device
              </button>
            )}
          </div>
        </div>
      )}

      {offlineNote && (
        <p className="pg-muted" role="status" style={{ margin: 0, fontSize: 12.5 }}>
          {offlineNote}
        </p>
      )}

      {busyMode !== null && waitSeconds !== null && (
        <p className="pg-muted" role="status" style={{ margin: 0, fontSize: 12.5 }}>
          Rate limit — retrying in {waitSeconds}s…
        </p>
      )}

      {error && (
        <div className="pg-error" role="alert" style={{ margin: 0, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <span>{error}</span>
          {showChooseModel && (
            <Link
              to="/settings?section=ai"
              style={{ color: "var(--color-accent-primary)", fontWeight: 600 }}
              onClick={onClose}
            >
              Choose model
            </Link>
          )}
          {missingKey && !showChooseModel && (
            <Link to="/settings?section=ai" style={{ color: "var(--color-accent-primary)" }} onClick={onClose}>
              Open Settings
            </Link>
          )}
          {localMode && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => void switchToOnlineAndRun(lastMode)}
            >
              Switch to online
            </button>
          )}
          {!locked && text.trim() && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={busyMode !== null}
              onClick={() => void runProofread(lastMode)}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {clarify && (
        <div
          role="region"
          aria-label="Clarification needed"
          style={{
            padding: 12,
            borderRadius: "var(--radius-sm)",
            border: "1px solid var(--color-accent-milestone, #f59e0b)",
            background: "var(--color-tint)",
            color: "var(--color-text)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ fontSize: 13.5, fontWeight: 600, whiteSpace: "pre-wrap" }}>
            {clarify.question}
          </div>
          {clarify.options.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {clarify.options.map((opt, idx) => (
                <button
                  key={`${idx}-${opt}`}
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={busyMode !== null}
                  onClick={() => void submitClarification(opt)}
                >
                  {idx + 1}. {opt}
                </button>
              ))}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input
              type="text"
              value={customAnswer}
              onChange={(e) => setCustomAnswer(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submitClarification(customAnswer);
                }
              }}
              placeholder="Or type your own spelling or answer…"
              aria-label="Custom clarification"
              disabled={busyMode !== null}
              {...spellInput}
              style={{
                flex: "1 1 200px",
                padding: "6px 10px",
                fontSize: 13,
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--color-border)",
              }}
            />
            <button
              type="button"
              className="btn-primary btn-small clickable"
              disabled={busyMode !== null || !customAnswer.trim()}
              onClick={() => void submitClarification(customAnswer)}
            >
              Send answer
            </button>
          </div>
        </div>
      )}

      <div className="pg-actions" style={{ margin: 0 }}>
        <button
          type="button"
          className="btn-secondary clickable"
          disabled={busyMode !== null || !text.trim() || locked}
          onClick={runOfflineSpellFix}
        >
          Fix spelling (Offline)
        </button>
        <button
          type="submit"
          className="btn-primary clickable"
          disabled={busyMode !== null || !text.trim() || locked}
        >
          {busyMode === "grammar" ? "Checking…" : "Grammar & spelling"}
        </button>
        <button
          type="button"
          className="btn-secondary clickable"
          disabled={busyMode !== null || !text.trim() || locked}
          onClick={() => void runProofread("formatting")}
        >
          {busyMode === "formatting" ? "Formatting…" : "Formatting"}
        </button>

        {busyMode !== null && !showModeBar && (
          <button
            type="button"
            className="btn-secondary clickable"
            onClick={stopCurrentRun}
          >
            Stop
          </button>
        )}

        {hasResult && locked && (
          <>
            <button
              type="button"
              className="btn-secondary clickable"
              onClick={() => void handleCopy()}
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              className="btn-secondary clickable"
              onClick={() => setLocked(false)}
            >
              Edit
            </button>
          </>
        )}

        {onApply && (
          <button
            type="button"
            className="btn-primary clickable"
            disabled={!text.trim() || busyMode !== null}
            onClick={() => onApply(text)}
            style={{ marginLeft: "auto" }}
          >
            Use text
          </button>
        )}
      </div>
    </form>
  );
}

export { ProofreadTrigger } from "./ProofreadTrigger";

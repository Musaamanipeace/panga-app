import type { RefObject } from "react";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";

interface Props {
  text: string;
  onChangeText: (next: string) => void;
  composing: boolean;
  clarifying: { question: string; options: string[] } | null;
  onResolveClarify: (option: string) => void;
  onDismissClarify: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onStop: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}

export default function Composer({
  text,
  onChangeText,
  composing,
  clarifying,
  onResolveClarify,
  onDismissClarify,
  onSubmit,
  onStop,
  inputRef,
}: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);

  function handleMicClick() {
    const el = inputRef.current;
    if (el) el.focus();
    window.dispatchEvent(new CustomEvent("panga-voice-toggle", { detail: { target: el ?? undefined } }));
  }

  return (
    <div className="assistant-composer-dock">
      {clarifying && (
        <div className="clarify-box assistant-clarify-dock" role="alertdialog" aria-label="Clarification needed">
          <p className="clarify-prompt">{clarifying.question}</p>
          <div className="clarify-options">
            {clarifying.options.map((opt) => (
              <button
                key={opt}
                type="button"
                className="chip clickable assistant-clarify-chip"
                onClick={() => onResolveClarify(opt)}
              >
                {opt}
              </button>
            ))}
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={onDismissClarify}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <form className="assistant-composer" onSubmit={onSubmit}>
        <button
          type="button"
          className="btn-secondary btn-small clickable assistant-mic-btn"
          aria-label="Dictate message"
          title="Dictate with voice"
          disabled={composing}
          onClick={handleMicClick}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
            <line x1="12" y1="19" x2="12" y2="23" />
            <line x1="8" y1="23" x2="16" y2="23" />
          </svg>
        </button>
        <div className="inline-form" style={{ flex: 1, minWidth: 0, marginBottom: 0 }}>
          <input
            ref={inputRef}
            type="text"
            value={text}
            onChange={(e) => onChangeText(e.target.value)}
            placeholder="Ask Panga anything…"
            disabled={composing}
            aria-label="Your message"
            style={{ fontSize: 16 }}
            {...spellInput}
          />
        </div>
        {composing ? (
          <button
            type="button"
            className="btn-secondary clickable assistant-stop-btn"
            onClick={onStop}
          >
            Stop
          </button>
        ) : (
          <button type="submit" className="btn-primary clickable" disabled={!text.trim()}>
            Send
          </button>
        )}
      </form>
    </div>
  );
}

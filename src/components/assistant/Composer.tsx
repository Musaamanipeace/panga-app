import { useEffect, useMemo, useState, type RefObject } from "react";
import { filterSlashCommands, type SlashCommandMeta } from "../../ai/local/slashCommands";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";

interface Props {
  text: string;
  onChangeText: (next: string) => void;
  composing: boolean;
  clarifying: { question: string; options: string[] } | null;
  onResolveClarify: (option: string) => void;
  onDismissClarify: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onRunCommand?: (command: string) => void;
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
  onRunCommand,
  onStop,
  inputRef,
}: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const slashMatches = useMemo(() => filterSlashCommands(text), [text]);
  const slashMenuOpen = !composing && !slashDismissed && slashMatches.length > 0;

  useEffect(() => {
    setSlashDismissed(false);
    setActiveIndex(0);
  }, [text]);

  useEffect(() => {
    if (!slashMenuOpen) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSlashDismissed(true);
      }
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [slashMenuOpen]);

  function pickSlashCommand(item: SlashCommandMeta) {
    setSlashDismissed(true);
    if (!item.needsArgs && onRunCommand) {
      onChangeText("");
      onRunCommand(item.command);
      return;
    }
    onChangeText(`${item.command} `);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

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

      {slashMenuOpen && (
        <div className="assistant-slash-menu" role="listbox" aria-label="Offline slash commands">
          {slashMatches.map((item, idx) => (
            <button
              key={item.command}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              className={`assistant-slash-item clickable${idx === activeIndex ? " is-active" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pickSlashCommand(item)}
            >
              <span className="assistant-slash-cmd">{item.command}</span>
              <span className="assistant-slash-desc">{item.description}</span>
            </button>
          ))}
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
            onKeyDown={(e) => {
              if (!slashMenuOpen) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) => (i + 1) % slashMatches.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
              } else if (e.key === "Tab") {
                e.preventDefault();
                pickSlashCommand(slashMatches[activeIndex]);
              } else if (e.key === "Enter" && text.trim() === "/") {
                e.preventDefault();
                pickSlashCommand(slashMatches[activeIndex]);
              }
            }}
            placeholder='Ask Panga or type "/" for offline commands…'
            disabled={composing}
            aria-label="Your message"
            aria-expanded={slashMenuOpen}
            aria-autocomplete="list"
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

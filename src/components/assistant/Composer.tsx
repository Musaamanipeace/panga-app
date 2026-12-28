import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from "react";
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
  inputRef: RefObject<HTMLTextAreaElement | null>;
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

  // Grow with the text; CSS max-height caps it, after which it scrolls inside.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [text, inputRef]);

  // Put the keyboard away after sending on phones; desktops keep the cursor.
  function dismissKeyboard() {
    if (window.matchMedia?.("(pointer: fine)").matches) return;
    inputRef.current?.blur();
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || composing) return;
    dismissKeyboard();
    onSubmit(e);
  }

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

      <form className="assistant-composer" onSubmit={handleSubmit}>
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          onChange={(e) => onChangeText(e.target.value)}
          onKeyDown={(e) => {
            if (slashMenuOpen) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((i) => (i + 1) % slashMatches.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
                return;
              }
              if (e.key === "Tab" || (e.key === "Enter" && text.trim() === "/")) {
                e.preventDefault();
                pickSlashCommand(slashMatches[activeIndex]);
                return;
              }
            }
            // Physical keyboards: Enter sends, Shift+Enter is a new line.
            // Touch keyboards: Enter is a new line and the Send button sends.
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              window.matchMedia?.("(pointer: fine)").matches
            ) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder='Ask Panga or type "/" for commands…'
          disabled={composing}
          aria-label="Your message"
          aria-expanded={slashMenuOpen}
          aria-autocomplete="list"
          {...spellInput}
        />
        <div className="assistant-composer-actions">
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
          {composing ? (
            <button type="button" className="btn-secondary clickable assistant-stop-btn" onClick={onStop}>
              Stop
            </button>
          ) : (
            <button
              type="submit"
              className="btn-primary clickable"
              disabled={!text.trim()}
              // Keep the text box focused until the tap lands, so the layout cannot shift under the finger.
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
            >
              Send
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

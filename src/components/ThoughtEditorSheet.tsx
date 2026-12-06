import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ThoughtEntry } from "../data/thoughts";
import { confirmAction } from "./ui";
import { nextWordOffset, prevWordOffset, wordBoundsAt } from "./thoughtTokens";
import { publishComposeTarget, setOverlayOpen } from "./orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../data/useSpellCheck";
import ResourceLinkPickerModal from "./ResourceLinkPickerModal";

const FONT_SIZE_KEY = "panga_thought_editor_font_size";
const DEFAULT_FONT_SIZE = 18;
const MIN_FONT_SIZE = 14;
const MAX_FONT_SIZE = 26;
const DRAFT_PREFIX = "panga_thought_draft_";

interface SnapshotEntry {
  text: string;
  caret: number;
}

interface Props {
  open: boolean;
  mode?: "create" | "edit";
  thought: ThoughtEntry | null;
  initialDraftText?: string;
  initialCaretOffset: number;
  onSave: (thoughtId: string, nextText: string) => Promise<void>;
  onCreateSave?: (nextText: string) => Promise<void>;
  onCreateDraftChange?: (nextText: string) => void;
  onClose: () => void;
}

function readStoredFontSize(): number {
  try {
    const raw = localStorage.getItem(FONT_SIZE_KEY);
    const num = raw ? Number(raw) : NaN;
    if (Number.isFinite(num) && num >= MIN_FONT_SIZE && num <= MAX_FONT_SIZE) {
      return Math.round(num);
    }
  } catch {
    /* ignore storage errors */
  }
  return DEFAULT_FONT_SIZE;
}

function writeStoredFontSize(size: number): void {
  try {
    localStorage.setItem(FONT_SIZE_KEY, String(size));
  } catch {
    /* ignore storage errors */
  }
}

export function getThoughtDraftStorageKey(thoughtId: string): string {
  return `${DRAFT_PREFIX}${thoughtId}`;
}

export function readThoughtDraft(thoughtId: string): string | null {
  try {
    const raw = localStorage.getItem(getThoughtDraftStorageKey(thoughtId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { text?: unknown };
    return typeof parsed?.text === "string" ? parsed.text : null;
  } catch {
    return null;
  }
}

function saveThoughtDraft(thoughtId: string, text: string): void {
  try {
    localStorage.setItem(
      getThoughtDraftStorageKey(thoughtId),
      JSON.stringify({ text, updatedAt: Date.now() }),
    );
  } catch {
    /* ignore storage errors */
  }
}

export function clearThoughtDraft(thoughtId: string): void {
  try {
    localStorage.removeItem(getThoughtDraftStorageKey(thoughtId));
  } catch {
    /* ignore storage errors */
  }
}

function scrollCaretIntoView(textarea: HTMLTextAreaElement, caretPos: number, fontSize: number): number | null {
  const before = textarea.value.slice(0, caretPos);
  const explicitLine = before.split("\n").length - 1;
  const lineHeightPx = fontSize * 1.6;
  const paddingTop = 14;
  let lineTopPx = paddingTop + explicitLine * lineHeightPx;

  // Attempt wrapped-line measurement using a hidden mirror when layout widths exist
  const width = textarea.clientWidth;
  if (width > 0 && typeof document !== "undefined") {
    try {
      const style = window.getComputedStyle(textarea);
      const mirror = document.createElement("div");
      mirror.style.position = "absolute";
      mirror.style.visibility = "hidden";
      mirror.style.pointerEvents = "none";
      mirror.style.whiteSpace = "pre-wrap";
      mirror.style.wordBreak = "break-word";
      mirror.style.overflowWrap = "anywhere";
      mirror.style.boxSizing = "border-box";
      mirror.style.width = `${width}px`;
      mirror.style.fontFamily = style.fontFamily || "inherit";
      mirror.style.fontSize = `${fontSize}px`;
      mirror.style.lineHeight = "1.6";
      mirror.style.padding = style.padding || "14px 16px";
      mirror.textContent = before;
      const marker = document.createElement("span");
      marker.textContent = "\u200b";
      mirror.appendChild(marker);
      document.body.appendChild(mirror);
      const topVal = marker.offsetTop;
      document.body.removeChild(mirror);
      if (Number.isFinite(topVal) && topVal >= 0) {
        lineTopPx = topVal;
      }
    } catch {
      /* fallback to explicitLine calculation */
    }
  }

  const margin = Math.max(36, Math.round(lineHeightPx * 1.5));
  if (textarea.clientHeight > 0) {
    const lineBottom = lineTopPx + lineHeightPx;
    if (lineTopPx < textarea.scrollTop + margin) {
      textarea.scrollTop = Math.max(0, lineTopPx - margin);
    } else if (lineBottom > textarea.scrollTop + textarea.clientHeight - margin) {
      textarea.scrollTop = Math.max(0, lineBottom - textarea.clientHeight + margin);
    }
  }

  return lineTopPx;
}

export default function ThoughtEditorSheet({
  open,
  mode = "edit",
  thought,
  initialDraftText = "",
  initialCaretOffset,
  onSave,
  onCreateSave,
  onCreateDraftChange,
  onClose,
}: Props) {
  const isCreateMode = mode === "create";
  const hasTarget = open && (isCreateMode || Boolean(thought));
  const { enabled: spellCheckEnabled, toggle: toggleSpellCheck } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [draft, setDraft] = useState("");
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fontSize, setFontSize] = useState<number>(() => readStoredFontSize());
  const [caret, setCaret] = useState(0);
  const [activeLineTop, setActiveLineTop] = useState<number | null>(null);
  const [scrollOffset, setScrollOffset] = useState(0);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceAvailable, setVoiceAvailable] = useState(true);
  const [viewportStyle, setViewportStyle] = useState<{ height?: string; top?: string } | null>(null);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [linkSelection, setLinkSelection] = useState<{
    start: number;
    end: number;
    selectedText: string;
  }>({ start: 0, end: 0, selectedText: "" });

  const historyRef = useRef<SnapshotEntry[]>([]);
  const historyIdxRef = useRef(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdIntervalRef = useRef<number | null>(null);
  const didPointerStepRef = useRef(false);
  const pendingInitialCaretRef = useRef<number | null>(null);
  const expectedTextRef = useRef<string | null>(null);

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(historyIdxRef.current > 0);
    setCanRedo(historyIdxRef.current < historyRef.current.length - 1);
  }, []);

  const pushHistory = useCallback(
    (nextText: string, nextCaret: number) => {
      const current = historyRef.current[historyIdxRef.current];
      if (current && current.text === nextText) return;
      const sliced = historyRef.current.slice(0, historyIdxRef.current + 1);
      sliced.push({ text: nextText, caret: nextCaret });
      if (sliced.length > 80) sliced.shift();
      historyRef.current = sliced;
      historyIdxRef.current = sliced.length - 1;
      syncHistoryFlags();
    },
    [syncHistoryFlags],
  );

  // Initialize editor state & restore draft when opened for a thought (or new draft in create mode).
  useLayoutEffect(() => {
    if (!hasTarget) {
      pendingInitialCaretRef.current = null;
      expectedTextRef.current = null;
      setLinkPickerOpen(false);
      return;
    }
    const existingDraft = !isCreateMode && thought ? readThoughtDraft(thought.id) : null;
    const baseText = isCreateMode ? initialDraftText : thought!.text;
    const initialText =
      existingDraft !== null && existingDraft !== baseText ? existingDraft : baseText;
    const restored = existingDraft !== null && existingDraft !== baseText;
    const clampedCaret = Math.max(0, Math.min(initialCaretOffset, initialText.length));

    expectedTextRef.current = initialText;
    pendingInitialCaretRef.current = clampedCaret;
    setDraft(initialText);
    setRestoredFromDraft(restored);
    setSaveError(null);
    setCaret(clampedCaret);
    historyRef.current = [{ text: initialText, caret: clampedCaret }];
    historyIdxRef.current = 0;
    syncHistoryFlags();
  }, [hasTarget, isCreateMode, thought?.id, thought?.text, initialDraftText, initialCaretOffset, syncHistoryFlags]);

  // Apply initial caret selection & focus once textarea has the initialized draft value.
  useLayoutEffect(() => {
    if (!hasTarget) return;
    const targetCaret = pendingInitialCaretRef.current;
    const expectedText = expectedTextRef.current;
    if (targetCaret === null || expectedText === null) return;
    const el = textareaRef.current;
    if (!el || el.value !== expectedText) return;
    pendingInitialCaretRef.current = null;
    expectedTextRef.current = null;
    const targetPos = Math.max(0, Math.min(targetCaret, el.value.length));
    el.focus();
    el.setSelectionRange(targetPos, targetPos);
    setCaret(targetPos);
    const lineTop = scrollCaretIntoView(el, targetPos, fontSize);
    setActiveLineTop(lineTop);
    setScrollOffset(el.scrollTop);
  }, [hasTarget, draft, fontSize]);

  // Track visualViewport for mobile keyboard avoidance.
  useEffect(() => {
    if (!open) return;
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv) {
      setViewportStyle(null);
      return;
    }
    const update = () => {
      setViewportStyle({
        height: `${Math.max(260, Math.round(vv.height))}px`,
        top: `${Math.max(0, Math.round(vv.offsetTop))}px`,
      });
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [open]);

  // Sync voice dictation state from VoiceProvider.
  useEffect(() => {
    if (!open) return;
    const onVoiceState = (e: Event) => {
      const d = (e as CustomEvent<{ listening?: boolean; available?: boolean }>).detail;
      if (typeof d?.listening === "boolean") setVoiceListening(d.listening);
      if (typeof d?.available === "boolean") setVoiceAvailable(d.available);
    };
    window.addEventListener("panga-voice-state", onVoiceState);
    return () => window.removeEventListener("panga-voice-state", onVoiceState);
  }, [open]);

  const stopHoldRepeat = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdIntervalRef.current !== null) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  }, []);

  useEffect(() => () => stopHoldRepeat(), [stopHoldRepeat]);

  const setCaretWithRange = useCallback(
    (start: number, end = start) => {
      const el = textareaRef.current;
      if (!el) return;
      const len = el.value.length;
      const s = Math.max(0, Math.min(start, len));
      const e = Math.max(s, Math.min(end, len));
      el.focus();
      el.setSelectionRange(s, e);
      setCaret(e);
      const lineTop = scrollCaretIntoView(el, e, fontSize);
      setActiveLineTop(lineTop);
      setScrollOffset(el.scrollTop);
    },
    [fontSize],
  );

  const stepWordBack = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const next = prevWordOffset(el.value, el.selectionStart ?? caret);
    setCaretWithRange(next, next);
  }, [caret, setCaretWithRange]);

  const stepWordForward = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const next = nextWordOffset(el.value, el.selectionEnd ?? caret);
    setCaretWithRange(next, next);
  }, [caret, setCaretWithRange]);

  const stepCharBack = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const pos = Math.max(0, (el.selectionStart ?? caret) - 1);
    setCaretWithRange(pos, pos);
  }, [caret, setCaretWithRange]);

  const stepCharForward = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const pos = Math.min(el.value.length, (el.selectionEnd ?? caret) + 1);
    setCaretWithRange(pos, pos);
  }, [caret, setCaretWithRange]);

  const handleSave = useCallback(async () => {
    if (!hasTarget || saving) return;
    const trimmed = draft.trim();
    if (!trimmed) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (isCreateMode) {
        if (onCreateSave) {
          await onCreateSave(trimmed);
        }
        onClose();
      } else if (thought) {
        await onSave(thought.id, trimmed);
        clearThoughtDraft(thought.id);
        onClose();
      }
    } catch (err: unknown) {
      setSaveError(err instanceof Error && err.message ? err.message : "Could not save changes.");
    } finally {
      setSaving(false);
    }
  }, [hasTarget, isCreateMode, thought, saving, draft, onSave, onCreateSave, onClose]);

  const handleCancel = useCallback(async () => {
    if (!hasTarget || saving) return;
    if (isCreateMode) {
      onCreateDraftChange?.(draft);
      if (voiceListening) {
        window.dispatchEvent(new CustomEvent("panga-voice-stop"));
      }
      onClose();
      return;
    }
    if (!thought) return;
    const changed = draft !== thought.text;
    if (changed) {
      const discard = await confirmAction({
        title: "Discard edits?",
        message: "You have unsaved changes to this thought.",
        confirmLabel: "Discard",
        cancelLabel: "Keep editing",
        danger: true,
      });
      if (!discard) return;
    }
    clearThoughtDraft(thought.id);
    if (voiceListening) {
      window.dispatchEvent(new CustomEvent("panga-voice-stop"));
    }
    onClose();
  }, [hasTarget, isCreateMode, thought, saving, draft, voiceListening, onCreateDraftChange, onClose]);

  // Listen to remote context commands ("This screen": Dictate, Word back/forward, Save, Close).
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("panga-thought-editor-state", { detail: { open: hasTarget } }));
    setOverlayOpen("thoughtEditor", hasTarget);
    if (hasTarget && textareaRef.current) {
      publishComposeTarget(textareaRef.current, isCreateMode ? "New thought" : "Edit thought");
    }
    if (!hasTarget) return;
    const onCmd = (e: Event) => {
      const cmd = (e as CustomEvent<{ action?: string }>).detail?.action;
      if (cmd === "word_back") stepWordBack();
      else if (cmd === "word_forward") stepWordForward();
      else if (cmd === "save") void handleSave();
      else if (cmd === "close") void handleCancel();
      else if (cmd === "dictate") {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          publishComposeTarget(el, isCreateMode ? "New thought" : "Edit thought");
        }
        window.dispatchEvent(new CustomEvent("panga-voice-toggle", { detail: { target: el } }));
      }
    };
    window.addEventListener("panga-thought-editor-command", onCmd);
    return () => {
      window.removeEventListener("panga-thought-editor-command", onCmd);
      window.dispatchEvent(new CustomEvent("panga-thought-editor-state", { detail: { open: false } }));
      setOverlayOpen("thoughtEditor", false);
    };
  }, [hasTarget, isCreateMode, stepWordBack, stepWordForward, handleSave, handleCancel]);

  // Escape cancels edit without closing the parent drawer.
  useEffect(() => {
    if (!open || linkPickerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        void handleCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, linkPickerOpen, handleCancel]);

  if (!hasTarget) return null;

  function applyDraftChange(nextValue: string, nextCaret: number, recordHistory = true) {
    setDraft(nextValue);
    setCaret(nextCaret);
    if (isCreateMode) {
      onCreateDraftChange?.(nextValue);
    } else if (thought) {
      if (nextValue === thought.text) {
        clearThoughtDraft(thought.id);
      } else {
        saveThoughtDraft(thought.id, nextValue);
      }
    }
    if (recordHistory) {
      pushHistory(nextValue, nextCaret);
    }
  }

  function handleUndo() {
    if (historyIdxRef.current <= 0) return;
    historyIdxRef.current -= 1;
    const entry = historyRef.current[historyIdxRef.current];
    syncHistoryFlags();
    applyDraftChange(entry.text, entry.caret, false);
    requestAnimationFrame(() => setCaretWithRange(entry.caret, entry.caret));
  }

  function handleRedo() {
    if (historyIdxRef.current >= historyRef.current.length - 1) return;
    historyIdxRef.current += 1;
    const entry = historyRef.current[historyIdxRef.current];
    syncHistoryFlags();
    applyDraftChange(entry.text, entry.caret, false);
    requestAnimationFrame(() => setCaretWithRange(entry.caret, entry.caret));
  }

  function adjustFont(delta: number) {
    setFontSize((cur) => {
      const next = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, cur + delta));
      writeStoredFontSize(next);
      return next;
    });
  }

  function makeHoldProps(stepFn: () => void, label: string, display: string) {
    return {
      type: "button" as const,
      className: "thought-caret-btn clickable",
      "aria-label": label,
      title: label,
      onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
        e.preventDefault();
        didPointerStepRef.current = true;
        stepFn();
        stopHoldRepeat();
        holdTimerRef.current = window.setTimeout(() => {
          holdIntervalRef.current = window.setInterval(stepFn, 95);
        }, 360);
      },
      onMouseDown: (e: React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
      },
      onPointerUp: () => stopHoldRepeat(),
      onPointerCancel: () => stopHoldRepeat(),
      onPointerLeave: () => stopHoldRepeat(),
      onClick: () => {
        if (didPointerStepRef.current) {
          didPointerStepRef.current = false;
          return;
        }
        stepFn();
      },
      children: display,
    };
  }

  const preventFocusLoss = (e: { preventDefault(): void }) => e.preventDefault();
  const currentLineNumber = draft.slice(0, caret).split("\n").length;
  const lineHighlightTop =
    activeLineTop !== null ? activeLineTop - scrollOffset : null;

  return (
    <div
      className="thought-editor-backdrop"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
      }}
    >
      <section
        className="thought-editor-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={isCreateMode ? "New thought" : "Edit thought"}
        style={viewportStyle ?? undefined}
      >
        <header className="thought-editor-header">
          <div className="thought-editor-title-wrap">
            <h2>{isCreateMode ? "New thought" : "Edit thought"}</h2>
            <span className="thought-editor-meta">
              Line {currentLineNumber}
              {restoredFromDraft ? " · Draft restored" : ""}
            </span>
          </div>
          <div className="thought-editor-header-actions">
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={saving}
              onClick={() => void handleCancel()}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              disabled={saving || !draft.trim()}
              onClick={() => void handleSave()}
            >
              {saving ? (isCreateMode ? "Adding…" : "Saving…") : isCreateMode ? "Add thought" : "Save"}
            </button>
          </div>
        </header>

        {saveError && (
          <div className="error-banner thought-editor-error" role="alert">
            <span>{saveError}</span>
          </div>
        )}

        <div className="thought-editor-body">
          <div className="thought-editor-stage" style={{ fontSize }}>
            {lineHighlightTop !== null && lineHighlightTop >= 0 && (
              <div
                aria-hidden="true"
                className="thought-editor-active-line"
                style={{
                  top: `${lineHighlightTop}px`,
                  height: `${Math.round(fontSize * 1.6)}px`,
                }}
              />
            )}
            <textarea
              ref={textareaRef}
              className="thought-editor-textarea"
              aria-label="Edit thought text"
              style={{ fontSize }}
              value={draft}
              {...spellInput}
              onChange={(e) => {
                const el = e.currentTarget;
                const pos = el.selectionEnd ?? el.value.length;
                applyDraftChange(el.value, pos, true);
                const top = scrollCaretIntoView(el, pos, fontSize);
                setActiveLineTop(top);
                setScrollOffset(el.scrollTop);
              }}
              onSelect={(e) => {
                const el = e.currentTarget;
                const pos = el.selectionEnd ?? 0;
                setCaret(pos);
                const top = scrollCaretIntoView(el, pos, fontSize);
                setActiveLineTop(top);
                setScrollOffset(el.scrollTop);
              }}
              onScroll={(e) => {
                setScrollOffset(e.currentTarget.scrollTop);
              }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleSave();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  void handleCancel();
                }
              }}
            />
          </div>
        </div>

        <div
          className="thought-caret-toolbar"
          role="toolbar"
          aria-label="Caret and editing tools"
        >
          <button {...makeHoldProps(stepWordBack, "Word back", "← Word")} />
          <button {...makeHoldProps(stepWordForward, "Word forward", "Word →")} />
          <button {...makeHoldProps(stepCharBack, "Character back", "‹")} />
          <button {...makeHoldProps(stepCharForward, "Character forward", "›")} />
          <button
            type="button"
            className="thought-caret-btn clickable"
            aria-label="Start of text"
            title="Start of text"
            onPointerDown={preventFocusLoss}
            onMouseDown={preventFocusLoss}
            onClick={() => setCaretWithRange(0, 0)}
          >
            Start
          </button>
          <button
            type="button"
            className="thought-caret-btn clickable"
            aria-label="End of text"
            title="End of text"
            onPointerDown={preventFocusLoss}
            onMouseDown={preventFocusLoss}
            onClick={() => setCaretWithRange(draft.length, draft.length)}
          >
            End
          </button>
          <button
            type="button"
            className="thought-caret-btn clickable"
            aria-label="Select word"
            title="Select word"
            onPointerDown={preventFocusLoss}
            onMouseDown={preventFocusLoss}
            onClick={() => {
              const el = textareaRef.current;
              const bounds = wordBoundsAt(draft, el?.selectionStart ?? caret);
              setCaretWithRange(bounds.start, bounds.end);
            }}
          >
            Select word
          </button>
          <button
            type="button"
            className="thought-caret-btn clickable"
            aria-label="Undo edit"
            title="Undo"
            disabled={!canUndo}
            onPointerDown={preventFocusLoss}
            onMouseDown={preventFocusLoss}
            onClick={handleUndo}
          >
            Undo
          </button>
          <button
            type="button"
            className="thought-caret-btn clickable"
            aria-label="Redo edit"
            title="Redo"
            disabled={!canRedo}
            onPointerDown={preventFocusLoss}
            onMouseDown={preventFocusLoss}
            onClick={handleRedo}
          >
            Redo
          </button>
          {voiceAvailable && (
            <button
              type="button"
              className={`thought-caret-btn clickable${voiceListening ? " thought-caret-btn-active" : ""}`}
              aria-label={voiceListening ? "Stop dictation" : "Dictate"}
              aria-pressed={voiceListening}
              title={voiceListening ? "Stop dictation" : "Dictate"}
              onPointerDown={preventFocusLoss}
              onMouseDown={preventFocusLoss}
              onClick={() => {
                const el = textareaRef.current;
                el?.focus();
                window.dispatchEvent(
                  new CustomEvent("panga-voice-toggle", { detail: { target: el } }),
                );
              }}
            >
              {voiceListening ? "Listening…" : "Dictate"}
            </button>
          )}
          <button
            type="button"
            className="thought-caret-btn clickable"
            aria-label="Decrease font size"
            title="Smaller text"
            disabled={fontSize <= MIN_FONT_SIZE}
            onPointerDown={preventFocusLoss}
            onMouseDown={preventFocusLoss}
            onClick={() => adjustFont(-2)}
          >
            A-
          </button>
          <button
            type="button"
            className="thought-caret-btn clickable"
            aria-label="Increase font size"
            title="Larger text"
            disabled={fontSize >= MAX_FONT_SIZE}
            onPointerDown={preventFocusLoss}
            onMouseDown={preventFocusLoss}
            onClick={() => adjustFont(2)}
          >
            A+
          </button>
          <button
            type="button"
            className="thought-caret-btn clickable"
            aria-label="Add link"
            title="Insert link to a Panga resource or URL"
            onPointerDown={preventFocusLoss}
            onMouseDown={preventFocusLoss}
            onClick={() => {
              const el = textareaRef.current;
              const start = el?.selectionStart ?? caret;
              const end = el?.selectionEnd ?? start;
              setLinkSelection({
                start,
                end,
                selectedText: draft.slice(start, end),
              });
              setLinkPickerOpen(true);
            }}
          >
            Add link
          </button>
          <button
            type="button"
            className={`thought-caret-btn clickable${spellCheckEnabled ? " thought-caret-btn-active" : ""}`}
            aria-label={`Spellcheck: ${spellCheckEnabled ? "On" : "Off"}`}
            aria-pressed={spellCheckEnabled}
            title="Toggle inline browser spellcheck"
            onPointerDown={preventFocusLoss}
            onMouseDown={preventFocusLoss}
            onClick={() => toggleSpellCheck()}
          >
            {spellCheckEnabled ? "Spell: On" : "Spell: Off"}
          </button>
        </div>

        <ResourceLinkPickerModal
          open={linkPickerOpen}
          initialLabel={linkSelection.selectedText}
          onClose={() => setLinkPickerOpen(false)}
          onInsert={(tokenText) => {
            const { start, end } = linkSelection;
            const before = draft.slice(0, start);
            const after = draft.slice(end);
            const padBefore = before && !/[\s(\n]$/.test(before) ? " " : "";
            const padAfter = after && !/^[\s.,;:!?\n)]/.test(after) ? " " : "";
            const insertion = `${padBefore}${tokenText}${padAfter}`;
            const nextValue = `${before}${insertion}${after}`;
            const nextCaret = before.length + insertion.length;
            applyDraftChange(nextValue, nextCaret, true);
            setLinkPickerOpen(false);
            requestAnimationFrame(() => setCaretWithRange(nextCaret, nextCaret));
          }}
        />
      </section>
    </div>
  );
}

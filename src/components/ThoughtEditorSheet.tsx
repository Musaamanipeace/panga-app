import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ThoughtEntry } from "../data/thoughts";
import { confirmAction } from "./ui";
import { reportUserError } from "../utils/userMessages";
import { nextWordOffset, prevWordOffset } from "./thoughtTokens";
import {
  clearComposeTarget,
  publishComposeTarget,
  recordComposeSnapshot,
  registerComposeHandlers,
  setOverlayOpen,
  unregisterComposeHandlers,
} from "./orb/orbCompose";
import { isScreenLinkExtractActive } from "../data/routeLinkExtractor";
import ResourceLinkPickerModal from "./ResourceLinkPickerModal";
import { ProofreadTrigger } from "./ProofreadTrigger";
import { NoteRichEditor, type NoteEditorMode } from "./home/NoteRichEditor";
import { useModalScrollLock } from "../utils/modalScrollLock";
import { KEYBOARD_STATE_EVENT } from "../keyboard/keyboardInputMode";

const FONT_SIZE_KEY = "panga_thought_editor_font_size";
const DEFAULT_FONT_SIZE = 18;
const MIN_FONT_SIZE = 14;
const MAX_FONT_SIZE = 26;
const DRAFT_PREFIX = "panga_thought_draft_";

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

function estimateLineTop(
  value: string,
  caretPos: number,
  fontSize: number,
  clientWidth: number,
): number {
  const before = value.slice(0, caretPos);
  const lineHeightPx = fontSize * 1.6;
  const paddingTop = 14;
  const segments = before.split("\n");
  const charsPerLine =
    clientWidth > 48 ? Math.max(12, Math.floor((clientWidth - 32) / (fontSize * 0.56))) : Infinity;

  let visualLine = 0;
  for (let i = 0; i < segments.length; i++) {
    const segLen = segments[i].length;
    if (i > 0) visualLine += 1;
    if (Number.isFinite(charsPerLine) && segLen > 0) {
      visualLine += Math.floor(segLen / charsPerLine);
    }
  }
  return paddingTop + visualLine * lineHeightPx;
}

function scrollCaretIntoView(
  textarea: HTMLTextAreaElement,
  caretPos: number,
  fontSize: number,
): number {
  const lineHeightPx = fontSize * 1.6;
  const lineTopPx = estimateLineTop(textarea.value, caretPos, fontSize, textarea.clientWidth);

  const margin = Math.max(36, Math.round(lineHeightPx * 1.5));
  if (textarea.clientHeight > 0 && textarea.scrollHeight > textarea.clientHeight + 2) {
    const lineBottom = lineTopPx + lineHeightPx;
    const maxScroll = Math.max(0, textarea.scrollHeight - textarea.clientHeight);
    if (lineTopPx < textarea.scrollTop + margin) {
      textarea.scrollTop = Math.max(0, Math.min(maxScroll, lineTopPx - margin));
    } else if (lineBottom > textarea.scrollTop + textarea.clientHeight - margin) {
      textarea.scrollTop = Math.max(0, Math.min(maxScroll, lineBottom - textarea.clientHeight + margin));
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
  useModalScrollLock(hasTarget);
  const [draft, setDraft] = useState("");
  const [editorMode, setEditorMode] = useState<NoteEditorMode>("edit");
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fontSize, setFontSize] = useState<number>(() => readStoredFontSize());
  const [caret, setCaret] = useState(0);
  const [activeLineTop, setActiveLineTop] = useState<number | null>(null);
  const [scrollOffset, setScrollOffset] = useState(0);
  const [voiceListening, setVoiceListening] = useState(false);
  const [viewportStyle, setViewportStyle] = useState<{ height?: string; top?: string } | null>(null);
  const [proofreadOpen, setProofreadOpen] = useState(false);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [linkSelection, setLinkSelection] = useState<{
    start: number;
    end: number;
    selectedText: string;
  }>({ start: 0, end: 0, selectedText: "" });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingInitialCaretRef = useRef<number | null>(null);
  const expectedTextRef = useRef<string | null>(null);
  const initializedSessionRef = useRef<string>("");
  const scrollRafRef = useRef<number | null>(null);

  // Initialize editor state & restore draft ONLY once when a session opens or thought switches.
  const sessionKey = hasTarget ? (isCreateMode ? "__create__" : thought!.id) : "";
  useLayoutEffect(() => {
    if (!hasTarget) {
      initializedSessionRef.current = "";
      pendingInitialCaretRef.current = null;
      expectedTextRef.current = null;
      setLinkPickerOpen(false);
      setProofreadOpen(false);
      return;
    }
    if (initializedSessionRef.current === sessionKey) {
      return;
    }
    initializedSessionRef.current = sessionKey;
    const existingDraft = !isCreateMode && thought ? readThoughtDraft(thought.id) : null;
    const baseText = isCreateMode ? initialDraftText : thought!.text;
    const initialText =
      existingDraft !== null && existingDraft !== baseText ? existingDraft : baseText;
    const restored = existingDraft !== null && existingDraft !== baseText;
    const clampedCaret = Math.max(0, Math.min(initialCaretOffset, initialText.length));

    expectedTextRef.current = initialText;
    pendingInitialCaretRef.current = clampedCaret;
    setDraft(initialText);
    setEditorMode("edit");
    setRestoredFromDraft(restored);
    setSaveError(null);
    setCaret(clampedCaret);
  }, [hasTarget, sessionKey, isCreateMode, thought, initialDraftText, initialCaretOffset]);

  // Position caret WITHOUT calling el.focus() on mount so opening a thought never auto-pops mobile keyboard.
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
    try {
      el.setSelectionRange(targetPos, targetPos);
    } catch {
      /* ignore unsupported selection */
    }
    setCaret(targetPos);
    registerComposeHandlers(el, { preferredCaret: targetPos });
    recordComposeSnapshot(el, expectedText, targetPos);
    const lineTop = scrollCaretIntoView(el, targetPos, fontSize);
    setActiveLineTop((prev) => (prev === lineTop ? prev : lineTop));
    setScrollOffset((prev) => (prev === el.scrollTop ? prev : el.scrollTop));
  }, [hasTarget, draft, fontSize]);

  // Track visualViewport for native mobile keyboard avoidance without fighting Panga keyboard's CSS bottom inset.
  useEffect(() => {
    if (!open) return;
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv) {
      setViewportStyle(null);
      return;
    }
    const update = () => {
      const pangaKbOpen = document.documentElement.hasAttribute("data-panga-kb-open");
      if (pangaKbOpen) {
        setViewportStyle(null);
        return;
      }
      const shrunk = vv.height < window.innerHeight - 40 || vv.offsetTop > 0;
      if (!shrunk) {
        setViewportStyle(null);
        return;
      }
      setViewportStyle({
        height: `${Math.max(260, Math.round(vv.height))}px`,
        top: `${Math.max(0, Math.round(vv.offsetTop))}px`,
      });
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    window.addEventListener(KEYBOARD_STATE_EVENT, update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      window.removeEventListener(KEYBOARD_STATE_EVENT, update);
    };
  }, [open]);

  // Sync voice dictation state from VoiceProvider.
  useEffect(() => {
    if (!open) return;
    const onVoiceState = (e: Event) => {
      const d = (e as CustomEvent<{ listening?: boolean }>).detail;
      if (typeof d?.listening === "boolean") setVoiceListening(d.listening);
    };
    window.addEventListener("panga-voice-state", onVoiceState);
    return () => window.removeEventListener("panga-voice-state", onVoiceState);
  }, [open]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  const scheduleCaretHighlight = useCallback(
    (el: HTMLTextAreaElement, pos: number) => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        if (!el.isConnected) return;
        const lineTop = scrollCaretIntoView(el, pos, fontSize);
        const scrollTop = el.scrollTop;
        setActiveLineTop((prev) => (prev === lineTop ? prev : lineTop));
        setScrollOffset((prev) => (prev === scrollTop ? prev : scrollTop));
      });
    },
    [fontSize],
  );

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
      setActiveLineTop((prev) => (prev === lineTop ? prev : lineTop));
      setScrollOffset((prev) => (prev === el.scrollTop ? prev : el.scrollTop));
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
      setSaveError(reportUserError(err, { action: "save your changes", area: "storage", scope: "ThoughtEditor.save" }));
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

  const handlersRef = useRef({
    handleSave,
    handleCancel,
    stepWordBack,
    stepWordForward,
    openAddLink: () => {},
  });
  handlersRef.current = {
    handleSave,
    handleCancel,
    stepWordBack,
    stepWordForward,
    openAddLink: () => {
      const el = textareaRef.current;
      const start = el?.selectionStart ?? caret;
      const end = el?.selectionEnd ?? start;
      setLinkSelection({
        start,
        end,
        selectedText: (el?.value ?? draft).slice(start, end),
      });
      setLinkPickerOpen(true);
    },
  };

  // Publish target to Orb Typing Assistant and listen to context commands cleanly without dropping on keystrokes.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("panga-thought-editor-state", { detail: { open: hasTarget } }));
    setOverlayOpen("thoughtEditor", hasTarget);
    if (!hasTarget) return;
    const el = textareaRef.current;
    if (el) {
      publishComposeTarget(el, isCreateMode ? "New thought" : "Edit thought", {
        onSave: () => handlersRef.current.handleSave(),
        onClose: () => handlersRef.current.handleCancel(),
        onAddLink: () => handlersRef.current.openAddLink(),
      });
    }
    const onCmd = (e: Event) => {
      const cmd = (e as CustomEvent<{ action?: string }>).detail?.action;
      if (cmd === "word_back") handlersRef.current.stepWordBack();
      else if (cmd === "word_forward") handlersRef.current.stepWordForward();
      else if (cmd === "save") void handlersRef.current.handleSave();
      else if (cmd === "close") void handlersRef.current.handleCancel();
      else if (cmd === "dictate") {
        const curEl = textareaRef.current;
        if (curEl) {
          curEl.focus();
          publishComposeTarget(curEl, isCreateMode ? "New thought" : "Edit thought");
        }
        window.dispatchEvent(new CustomEvent("panga-voice-toggle", { detail: { target: curEl } }));
      }
    };
    window.addEventListener("panga-thought-editor-command", onCmd);
    return () => {
      window.removeEventListener("panga-thought-editor-command", onCmd);
      window.dispatchEvent(new CustomEvent("panga-thought-editor-state", { detail: { open: false } }));
      setOverlayOpen("thoughtEditor", false);
      if (el) {
        unregisterComposeHandlers(el);
        clearComposeTarget(el);
      }
    };
  }, [hasTarget, isCreateMode]);

  // Escape cancels edit without closing the parent drawer.
  useEffect(() => {
    if (!open || linkPickerOpen || proofreadOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isScreenLinkExtractActive()) return;
        e.preventDefault();
        e.stopPropagation();
        void handleCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, linkPickerOpen, proofreadOpen, handleCancel]);

  if (!hasTarget) return null;

  function applyDraftChange(nextValue: string, nextCaret: number) {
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
  }

  function adjustFont(delta: number) {
    setFontSize((cur) => {
      const next = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, cur + delta));
      writeStoredFontSize(next);
      return next;
    });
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
              className="btn-secondary btn-small clickable thought-font-btn"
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
              className="btn-secondary btn-small clickable thought-font-btn"
              aria-label="Increase font size"
              title="Larger text"
              disabled={fontSize >= MAX_FONT_SIZE}
              onPointerDown={preventFocusLoss}
              onMouseDown={preventFocusLoss}
              onClick={() => adjustFont(2)}
            >
              A+
            </button>
            <ProofreadTrigger
              value={draft}
              disabled={saving || !draft.trim()}
              onOpenChange={setProofreadOpen}
              onApply={(next) => {
                const nextCaret = next.length;
                const el = textareaRef.current;
                if (el) {
                  recordComposeSnapshot(el, next, nextCaret);
                  if (document.activeElement === el) {
                    try {
                      el.setSelectionRange(nextCaret, nextCaret);
                    } catch {
                      /* ignore unsupported selection */
                    }
                  }
                  scheduleCaretHighlight(el, nextCaret);
                }
                applyDraftChange(next, nextCaret);
              }}
            />
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={saving}
              onClick={() => void handleCancel()}
            >
              Close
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
          <NoteRichEditor
            value={draft}
            mode={editorMode}
            onModeChange={setEditorMode}
            textareaRef={textareaRef}
            textareaClassName="thought-editor-textarea"
            textareaStyle={{ fontSize }}
            ariaLabel="Edit thought text"
            placeholder="Write your thought"
            previewAriaLabel="Thought preview"
            showProofread={false}
            stageClassName="thought-editor-stage"
            stageStyle={{ fontSize }}
            beforeTextarea={
              lineHighlightTop !== null && lineHighlightTop >= 0 ? (
                <div
                  aria-hidden="true"
                  className="thought-editor-active-line"
                  style={{
                    top: `${lineHighlightTop}px`,
                    height: `${Math.round(fontSize * 1.6)}px`,
                  }}
                />
              ) : null
            }
            onFormatEdit={(res) => {
              const el = textareaRef.current;
              if (el) recordComposeSnapshot(el, res.value, res.selEnd);
              applyDraftChange(res.value, res.selEnd);
              requestAnimationFrame(() => setCaretWithRange(res.selStart, res.selEnd));
            }}
            onRequestLink={(sel) => {
              setLinkSelection(sel);
              setLinkPickerOpen(true);
            }}
            onChange={(nextValue, _selStart, selEnd) => {
              const el = textareaRef.current;
              if (el) recordComposeSnapshot(el, nextValue, selEnd);
              applyDraftChange(nextValue, selEnd);
              if (el) scheduleCaretHighlight(el, selEnd);
            }}
            onSelect={(e) => {
              const el = e.currentTarget;
              const pos = el.selectionEnd ?? 0;
              setCaret(pos);
              registerComposeHandlers(el, { preferredCaret: pos });
              scheduleCaretHighlight(el, pos);
            }}
            onScroll={(e) => {
              const top = e.currentTarget.scrollTop;
              setScrollOffset((prev) => (prev === top ? prev : top));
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
            const el = textareaRef.current;
            if (el) recordComposeSnapshot(el, nextValue, nextCaret);
            applyDraftChange(nextValue, nextCaret);
            setLinkPickerOpen(false);
            requestAnimationFrame(() => setCaretWithRange(nextCaret, nextCaret));
          }}
        />
      </section>
    </div>
  );
}

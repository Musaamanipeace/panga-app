import { Fragment, useEffect, useId, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  extractExplicitHypertextSegments,
  loadReferenceIndex,
  navigateToReference,
  resolveExplicitTargetOnDemand,
  type ReferenceIndex,
  type ReferenceRouteTarget,
} from "../../data/referenceRoutes";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { ProofreadTrigger } from "../ProofreadTrigger";
import {
  toggleLinePrefix,
  wrapSelection,
  type EditResult,
  type LineFormat,
} from "./noteFormat";

export type NoteEditorMode = "edit" | "preview";

export const NOTE_TOOLBAR_COLLAPSED_STORAGE_KEY = "panga_note_toolbar_collapsed_v1";

function readInitialToolbarCollapsed(): boolean {
  if (typeof window === "undefined" || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(NOTE_TOOLBAR_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function useSafeNavigate(): (to: string) => void {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return () => {};
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useNavigate();
}

export function renderInlineFormatted(
  text: string,
  refIndex: ReferenceIndex | null,
  onOpenTarget: (target: ReferenceRouteTarget) => void,
) {
  const segments = extractExplicitHypertextSegments(text, refIndex);
  return segments.map((seg, sIdx) => {
    if (seg.kind === "ref") {
      return (
        <button
          key={`r-${sIdx}`}
          type="button"
          className="ref-inline-link clickable"
          title={
            seg.target.workspaceName
              ? `Open in ${seg.target.workspaceName}`
              : `Open ${seg.target.targetTab ?? "resource"}`
          }
          onClick={() => onOpenTarget(seg.target)}
        >
          {seg.label}
        </button>
      );
    }
    if (seg.kind === "url") {
      return (
        <a
          key={`u-${sIdx}`}
          href={seg.url}
          target="_blank"
          rel="noreferrer noopener"
          className="ref-inline-link clickable"
        >
          {seg.label}
        </a>
      );
    }
    const inlineParts = seg.text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
    return (
      <Fragment key={`t-${sIdx}`}>
        {inlineParts.map((part, pIdx) => {
          if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
            return <strong key={pIdx}>{part.slice(2, -2)}</strong>;
          }
          if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
            return <em key={pIdx}>{part.slice(1, -1)}</em>;
          }
          if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
            return <code key={pIdx}>{part.slice(1, -1)}</code>;
          }
          return <Fragment key={pIdx}>{part}</Fragment>;
        })}
      </Fragment>
    );
  });
}

export function NoteMarkdownPreview({
  body,
  refIndex,
  onOpenTarget,
  emptyText = "Nothing written yet.",
  ariaLabel = "Note preview",
}: {
  body: string;
  refIndex: ReferenceIndex | null;
  onOpenTarget: (target: ReferenceRouteTarget) => void;
  emptyText?: string;
  ariaLabel?: string;
}) {
  if (!body.trim()) {
    return (
      <div className="notes-preview-pane" aria-label={ariaLabel}>
        <p className="tl-empty">{emptyText}</p>
      </div>
    );
  }
  const lines = body.split("\n");
  return (
    <div className="notes-preview-pane" aria-label={ariaLabel}>
      {lines.map((line, i) => {
        if (!line.trim()) {
          return <div key={i} className="notes-preview-spacer" />;
        }
        const hMatch = /^(#{1,3})\s+(.*)$/.exec(line);
        if (hMatch) {
          const level = hMatch[1].length;
          const Tag = level === 1 ? "h3" : level === 2 ? "h4" : "h5";
          return (
            <Tag key={i} className="notes-preview-heading">
              {renderInlineFormatted(hMatch[2], refIndex, onOpenTarget)}
            </Tag>
          );
        }
        if (line.startsWith("> ")) {
          return (
            <blockquote key={i} className="notes-preview-quote">
              {renderInlineFormatted(line.slice(2), refIndex, onOpenTarget)}
            </blockquote>
          );
        }
        const checkMatch = /^- \[([ xX])\]\s+(.*)$/.exec(line);
        if (checkMatch) {
          const checked = checkMatch[1].toLowerCase() === "x";
          return (
            <div key={i} className="notes-preview-list-line">
              <span aria-hidden="true">{checked ? "☑" : "☐"}</span>{" "}
              <span style={checked ? { textDecoration: "line-through", opacity: 0.7 } : undefined}>
                {renderInlineFormatted(checkMatch[2], refIndex, onOpenTarget)}
              </span>
            </div>
          );
        }
        const bulletMatch = /^[-*]\s+(.*)$/.exec(line);
        if (bulletMatch) {
          return (
            <div key={i} className="notes-preview-list-line">
              <span aria-hidden="true">•</span>{" "}
              {renderInlineFormatted(bulletMatch[1], refIndex, onOpenTarget)}
            </div>
          );
        }
        const numMatch = /^(\d+\.)\s+(.*)$/.exec(line);
        if (numMatch) {
          return (
            <div key={i} className="notes-preview-list-line">
              <span>{numMatch[1]}</span>{" "}
              {renderInlineFormatted(numMatch[2], refIndex, onOpenTarget)}
            </div>
          );
        }
        return (
          <p key={i} className="notes-preview-para">
            {renderInlineFormatted(line, refIndex, onOpenTarget)}
          </p>
        );
      })}
    </div>
  );
}

export interface NoteRichEditorProps {
  value: string;
  onChange: (nextValue: string, selStart: number, selEnd: number) => void;
  onFormatEdit?: (res: EditResult) => void;
  mode: NoteEditorMode;
  onModeChange: (mode: NoteEditorMode) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  textareaClassName?: string;
  textareaStyle?: CSSProperties;
  ariaLabel?: string;
  placeholder?: string;
  previewAriaLabel?: string;
  refIndex?: ReferenceIndex | null;
  onOpenTarget?: (target: ReferenceRouteTarget) => void;
  onRequestLink?: (sel: { start: number; end: number; selectedText: string }) => void;
  onFocus?: React.FocusEventHandler<HTMLTextAreaElement>;
  onSelect?: React.ReactEventHandler<HTMLTextAreaElement>;
  onScroll?: React.UIEventHandler<HTMLTextAreaElement>;
  onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
  showProofread?: boolean;
  onProofreadOpenChange?: (open: boolean) => void;
  onProofreadApply?: (next: string) => void;
  beforeTextarea?: ReactNode;
  stageClassName?: string;
  stageStyle?: CSSProperties;
  disableToolbar?: boolean;
}

/**
 * Shared Notes rich-text markdown editor reused across NotesPanel and Thoughts
 * (single source of truth for formatting toolbar, Edit/Preview, Spellcheck, and Proofread).
 */
export function NoteRichEditor({
  value,
  onChange,
  onFormatEdit,
  mode,
  onModeChange,
  textareaRef,
  textareaClassName = "notes-body-input",
  textareaStyle,
  ariaLabel = "Note text",
  placeholder = "Write your note",
  previewAriaLabel = "Note preview",
  refIndex: externalRefIndex,
  onOpenTarget: externalOpenTarget,
  onRequestLink,
  onFocus,
  onSelect,
  onScroll,
  onKeyDown,
  showProofread = true,
  onProofreadOpenChange,
  onProofreadApply,
  beforeTextarea,
  stageClassName,
  stageStyle,
  disableToolbar = false,
}: NoteRichEditorProps) {
  const navigate = useSafeNavigate();
  const { enabled: spellCheckEnabled, toggle: toggleSpellCheck } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [loadedRefIndex, setLoadedRefIndex] = useState<ReferenceIndex | null>(null);
  const [toolbarCollapsed, setToolbarCollapsed] = useState<boolean>(readInitialToolbarCollapsed);
  const toolsPanelId = useId();

  function toggleToolbarCollapsed() {
    setToolbarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(NOTE_TOOLBAR_COLLAPSED_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }

  useEffect(() => {
    if (externalRefIndex !== undefined || mode !== "preview") return;
    let cancelled = false;
    void loadReferenceIndex().then((idx) => {
      if (!cancelled) setLoadedRefIndex(idx);
    });
    return () => {
      cancelled = true;
    };
  }, [externalRefIndex, mode]);

  const effectiveRefIndex = externalRefIndex !== undefined ? externalRefIndex : loadedRefIndex;
  const handleOpenTarget =
    externalOpenTarget ??
    ((target: ReferenceRouteTarget) => {
      void resolveExplicitTargetOnDemand(target).then((resolved) =>
        navigateToReference(resolved, navigate),
      );
    });

  const toolbarBtn = "notes-tool clickable";

  function applyFormat(fn: (v: string, start: number, end: number) => EditResult) {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const res = fn(value, start, end);
    if (onFormatEdit) {
      onFormatEdit(res);
    } else {
      onChange(res.value, res.selStart, res.selEnd);
      requestAnimationFrame(() => {
        const cur = textareaRef.current;
        if (!cur) return;
        cur.focus();
        try {
          cur.setSelectionRange(res.selStart, res.selEnd);
        } catch {
          // ignore unsupported selection
        }
      });
    }
  }

  const wrap = (marker: string) => applyFormat((v, s, e) => wrapSelection(v, s, e, marker));
  const line = (kind: LineFormat) => applyFormat((v, s, e) => toggleLinePrefix(v, s, e, kind));

  return (
    <>
      <div
        className={`notes-toolbar${toolbarCollapsed ? " is-collapsed" : ""}`}
        role="toolbar"
        aria-label="Text formatting"
      >
        <div className="notes-toolbar-head">
          <button
            type="button"
            className="notes-tool notes-toolbar-toggle clickable"
            aria-expanded={!toolbarCollapsed}
            aria-controls={toolsPanelId}
            onClick={toggleToolbarCollapsed}
          >
            <span>Format</span>
            <span aria-hidden="true">{toolbarCollapsed ? "▸" : "▾"}</span>
          </button>
          <div className="notes-mode-switch" role="tablist" aria-label="Editor view mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "edit"}
              className={`notes-tool clickable${mode === "edit" ? " chip-active" : ""}`}
              onClick={() => onModeChange("edit")}
            >
              Edit
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "preview"}
              className={`notes-tool clickable${mode === "preview" ? " chip-active" : ""}`}
              onClick={() => onModeChange("preview")}
            >
              Preview
            </button>
          </div>
        </div>
        <div id={toolsPanelId} className="notes-toolbar-tools" hidden={toolbarCollapsed}>
          <button
            type="button"
            className={toolbarBtn}
            disabled={disableToolbar}
            onClick={() => {
              onModeChange("edit");
              wrap("**");
            }}
            aria-label="Bold"
          >
            <b>B</b>
          </button>
          <button
            type="button"
            className={toolbarBtn}
            disabled={disableToolbar}
            onClick={() => {
              onModeChange("edit");
              wrap("*");
            }}
            aria-label="Italic"
          >
            <i>I</i>
          </button>
          <button
            type="button"
            className={toolbarBtn}
            disabled={disableToolbar}
            onClick={() => {
              onModeChange("edit");
              line("heading");
            }}
          >
            Heading
          </button>
          <button
            type="button"
            className={toolbarBtn}
            disabled={disableToolbar}
            onClick={() => {
              onModeChange("edit");
              line("bullet");
            }}
          >
            Bullets
          </button>
          <button
            type="button"
            className={toolbarBtn}
            disabled={disableToolbar}
            onClick={() => {
              onModeChange("edit");
              line("numbered");
            }}
          >
            Numbered
          </button>
          <button
            type="button"
            className={toolbarBtn}
            disabled={disableToolbar}
            onClick={() => {
              onModeChange("edit");
              line("checklist");
            }}
          >
            Checklist
          </button>
          <button
            type="button"
            className={toolbarBtn}
            disabled={disableToolbar}
            onClick={() => {
              onModeChange("edit");
              line("quote");
            }}
          >
            Quote
          </button>
          {onRequestLink && (
            <button
              type="button"
              className={toolbarBtn}
              disabled={disableToolbar}
              aria-label="Insert link"
              onClick={() => {
                const el = textareaRef.current;
                const start = mode === "edit" && el ? (el.selectionStart ?? value.length) : value.length;
                const end = mode === "edit" && el ? (el.selectionEnd ?? start) : start;
                onRequestLink({ start, end, selectedText: value.slice(start, end) });
              }}
            >
              Link
            </button>
          )}
          <button
            type="button"
            className={`btn-secondary btn-small clickable${spellCheckEnabled ? " chip-active" : ""}`}
            aria-pressed={spellCheckEnabled}
            onClick={() => toggleSpellCheck()}
            data-tip="Toggle inline browser spellcheck across inputs"
          >
            Spellcheck: {spellCheckEnabled ? "On" : "Off"}
          </button>
          {showProofread && (
            <ProofreadTrigger
              value={value}
              disabled={disableToolbar || !value.trim()}
              onOpenChange={onProofreadOpenChange}
              onApply={(next) => {
                if (onProofreadApply) onProofreadApply(next);
                else onChange(next, next.length, next.length);
              }}
            />
          )}
        </div>
      </div>

      {mode === "preview" ? (
        <NoteMarkdownPreview
          body={value}
          refIndex={effectiveRefIndex}
          onOpenTarget={handleOpenTarget}
          ariaLabel={previewAriaLabel}
        />
      ) : stageClassName ? (
        <div className={stageClassName} style={stageStyle}>
          {beforeTextarea}
          <textarea
            ref={textareaRef}
            className={textareaClassName}
            style={textareaStyle}
            placeholder={placeholder}
            aria-label={ariaLabel}
            value={value}
            onFocus={onFocus}
            onSelect={onSelect}
            onScroll={onScroll}
            onKeyDown={onKeyDown}
            onChange={(e) => {
              const el = e.currentTarget;
              const s = el.selectionStart ?? el.value.length;
              const end = el.selectionEnd ?? s;
              onChange(el.value, s, end);
            }}
            {...spellInput}
          />
        </div>
      ) : (
        <textarea
          ref={textareaRef}
          className={textareaClassName}
          style={textareaStyle}
          placeholder={placeholder}
          aria-label={ariaLabel}
          value={value}
          onFocus={onFocus}
          onSelect={onSelect}
          onScroll={onScroll}
          onKeyDown={onKeyDown}
          onChange={(e) => {
            const el = e.currentTarget;
            const s = el.selectionStart ?? el.value.length;
            const end = el.selectionEnd ?? s;
            onChange(el.value, s, end);
          }}
          {...spellInput}
        />
      )}
    </>
  );
}

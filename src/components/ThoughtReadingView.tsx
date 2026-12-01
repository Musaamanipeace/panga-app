import { useMemo, useRef, useState } from "react";
import {
  caretOffsetAfterWord,
  countWords,
  findWordOffsetAtIndex,
  MAX_TOKENIZED_THOUGHT_WORDS,
  tokenizeWords,
} from "./thoughtTokens";

interface Props {
  thoughtId: string;
  text: string;
  isEditing: boolean;
  onOpenEditor: (caretOffset: number) => void;
}

function resolvePointOffset(
  container: HTMLElement,
  clientX: number,
  clientY: number,
): number | null {
  try {
    const doc = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };
    let node: Node | null = null;
    let offset = 0;
    if (typeof doc.caretPositionFromPoint === "function") {
      const pos = doc.caretPositionFromPoint(clientX, clientY);
      if (pos) {
        node = pos.offsetNode;
        offset = pos.offset;
      }
    } else if (typeof doc.caretRangeFromPoint === "function") {
      const range = doc.caretRangeFromPoint(clientX, clientY);
      if (range) {
        node = range.startContainer;
        offset = range.startOffset;
      }
    }
    if (!node || !container.contains(node)) return null;
    const hostEl =
      node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    const span = hostEl?.closest<HTMLElement>("[data-token-start]");
    if (!span || !container.contains(span)) return null;
    const base = Number(span.dataset.tokenStart);
    if (Number.isNaN(base)) return null;
    return base + offset;
  } catch {
    return null;
  }
}

export default function ThoughtReadingView({
  thoughtId,
  text,
  isEditing,
  onOpenEditor,
}: Props) {
  const [highlightedStart, setHighlightedStart] = useState<number | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const overWordLimit = useMemo(
    () => countWords(text) > MAX_TOKENIZED_THOUGHT_WORDS,
    [text],
  );

  const tokens = useMemo(
    () => (overWordLimit ? [] : tokenizeWords(text)),
    [overWordLimit, text],
  );

  function openWithOffset(offset: number, tokenStart: number | null) {
    setHighlightedStart(tokenStart);
    onOpenEditor(offset);
    if (tokenStart !== null) {
      window.setTimeout(() => {
        setHighlightedStart((cur) => (cur === tokenStart ? null : cur));
      }, 650);
    }
  }

  function handleClick(e: React.MouseEvent<HTMLDivElement>) {
    // Respect native long-press text selection.
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
      return;
    }

    const down = pointerDownRef.current;
    pointerDownRef.current = null;
    if (down) {
      const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const elapsed = Date.now() - down.time;
      if (dist > 10 || elapsed > 500) {
        return;
      }
    }

    if (overWordLimit) {
      openWithOffset(text.length, null);
      return;
    }

    const container = containerRef.current;
    const directSpan = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-token-start]");

    if (directSpan && container?.contains(directSpan)) {
      const start = Number(directSpan.dataset.tokenStart);
      const end = Number(directSpan.dataset.tokenEnd);
      if (directSpan.dataset.wordToken === "1" && !Number.isNaN(start) && !Number.isNaN(end)) {
        openWithOffset(caretOffsetAfterWord({ end }), start);
        return;
      }
    }

    if (container && e.clientX > 0 && e.clientY > 0) {
      const idx = resolvePointOffset(container, e.clientX, e.clientY);
      if (idx !== null) {
        const offset = findWordOffsetAtIndex(text, idx, tokens);
        const matched = tokens.find((t) => t.isWord && offset === t.end);
        openWithOffset(offset, matched ? matched.start : null);
        return;
      }
    }

    // Empty area or past last word puts caret at the end.
    openWithOffset(text.length, null);
  }

  if (overWordLimit) {
    return (
      <div
        ref={containerRef}
        className="thought-reading-text thought-reading-plain"
        data-thought-id={thoughtId}
        onPointerDown={(e) => {
          pointerDownRef.current = { x: e.clientX, y: e.clientY, time: Date.now() };
        }}
        onClick={handleClick}
      >
        {text}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="thought-reading-text"
      data-thought-id={thoughtId}
      onPointerDown={(e) => {
        pointerDownRef.current = { x: e.clientX, y: e.clientY, time: Date.now() };
      }}
      onClick={handleClick}
    >
      {tokens.map((tok) => {
        const isActive = isEditing && highlightedStart === tok.start;
        const isFreshTap = highlightedStart === tok.start;
        return (
          <span
            key={tok.start}
            data-token-start={tok.start}
            data-token-end={tok.end}
            data-word-token={tok.isWord ? "1" : undefined}
            className={
              tok.isWord
                ? `thought-word-token${isActive || isFreshTap ? " thought-word-active" : ""}`
                : undefined
            }
          >
            {tok.text}
          </span>
        );
      })}
    </div>
  );
}

import { Fragment, memo, useEffect, useMemo, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  extractExplicitHypertextSegments,
  loadReferenceIndex,
  navigateToReference,
  resolveExplicitTargetOnDemand,
  type ReferenceIndex,
  type ReferenceRouteTarget,
} from "../data/referenceRoutes";
import {
  caretOffsetAfterWord,
  countWords,
  findWordOffsetAtIndex,
  MAX_TOKENIZED_THOUGHT_WORDS,
  tokenizeWords,
} from "./thoughtTokens";
import { findKeywordMatch, openDictionaryFromCard } from "../utils/keywordLinks";

interface Props {
  thoughtId: string;
  text: string;
  isEditing: boolean;
  refIndex?: ReferenceIndex | null;
  onOpenEditor: (caretOffset: number) => void;
  onNavigateClose?: () => void;
}

function useSafeNavigate(): (to: string) => void {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return () => {};
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useNavigate();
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

function ThoughtReadingViewInner({
  thoughtId,
  text,
  isEditing,
  refIndex: externalRefIndex,
  onOpenEditor,
  onNavigateClose,
}: Props) {
  const navigate = useSafeNavigate();
  const [highlightedStart, setHighlightedStart] = useState<number | null>(null);
  const [loadedRefIndex, setLoadedRefIndex] = useState<ReferenceIndex | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const hasExplicitMarkup = useMemo(
    () => /\[\[ref:|\]\(https?:\/\//i.test(text),
    [text],
  );

  useEffect(() => {
    if (!hasExplicitMarkup || externalRefIndex !== undefined) return;
    let cancelled = false;
    void loadReferenceIndex().then((idx) => {
      if (!cancelled) setLoadedRefIndex(idx);
    });
    return () => {
      cancelled = true;
    };
  }, [hasExplicitMarkup, externalRefIndex]);

  const refIndex = externalRefIndex !== undefined ? externalRefIndex : loadedRefIndex;

  const overWordLimit = useMemo(
    () => !hasExplicitMarkup && countWords(text) > MAX_TOKENIZED_THOUGHT_WORDS,
    [hasExplicitMarkup, text],
  );

  const tokens = useMemo(
    () => (overWordLimit || hasExplicitMarkup ? [] : tokenizeWords(text)),
    [overWordLimit, hasExplicitMarkup, text],
  );

  const segments = useMemo(
    () => (hasExplicitMarkup ? extractExplicitHypertextSegments(text, refIndex) : null),
    [hasExplicitMarkup, text, refIndex],
  );

  const segmentTokens = useMemo(() => {
    if (!segments) return [];
    return segments.map((seg) => {
      if (seg.kind !== "text") return { seg, words: [] };
      const words = tokenizeWords(seg.text).map((tok) => ({
        ...tok,
        start: tok.start + seg.start,
        end: tok.end + seg.start,
      }));
      return { seg, words };
    });
  }, [segments]);

  const flatTokens = useMemo(() => {
    if (!hasExplicitMarkup) return tokens;
    return segmentTokens.flatMap((entry) => entry.words);
  }, [hasExplicitMarkup, tokens, segmentTokens]);

  function openWithOffset(offset: number, tokenStart: number | null) {
    setHighlightedStart(tokenStart);
    onOpenEditor(offset);
    if (tokenStart !== null) {
      window.setTimeout(() => {
        setHighlightedStart((cur) => (cur === tokenStart ? null : cur));
      }, 650);
    }
  }

  async function handleRefClick(e: React.MouseEvent, target: ReferenceRouteTarget) {
    e.stopPropagation();
    const resolved = await resolveExplicitTargetOnDemand(target);
    await navigateToReference(resolved, navigate, {
      onBeforeNavigate: () => {
        if (resolved.action !== "open_thoughts") {
          onNavigateClose?.();
        }
      },
    });
  }

  function handleClick(e: React.MouseEvent<HTMLDivElement>) {
    // Respect clicks inside explicit links or keyword Dictionary links
    if ((e.target as HTMLElement | null)?.closest("a, button.ref-inline-link, button.kw-link")) {
      return;
    }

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
        const offset = findWordOffsetAtIndex(text, idx, flatTokens);
        const matched = flatTokens.find((t) => t.isWord && offset === t.end);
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

  if (segments) {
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
        {segmentTokens.map(({ seg, words }, idx) => {
          if (seg.kind === "ref") {
            return (
              <button
                key={`ref-${seg.start}-${idx}`}
                type="button"
                className="ref-inline-link clickable"
                title={
                  seg.target.workspaceName
                    ? `Open in ${seg.target.workspaceName}`
                    : `Open ${seg.target.targetTab ?? "resource"}`
                }
                onClick={(e) => void handleRefClick(e, seg.target)}
              >
                {seg.label}
              </button>
            );
          }
          if (seg.kind === "url") {
            return (
              <a
                key={`url-${seg.start}-${idx}`}
                href={seg.url}
                target="_blank"
                rel="noreferrer noopener"
                className="ref-inline-link clickable"
                onClick={(e) => e.stopPropagation()}
              >
                {seg.label}
              </a>
            );
          }
          return (
            <Fragment key={`txt-${seg.start}-${idx}`}>
              {words.map((tok) => {
                const isActive = isEditing && highlightedStart === tok.start;
                const isFreshTap = highlightedStart === tok.start;
                const kw = tok.isWord ? findKeywordMatch(tok.text) : null;
                if (kw) {
                  return (
                    <button
                      key={tok.start}
                      type="button"
                      className="kw-link clickable"
                      data-keyword={kw.word}
                      aria-label={`Look up ${kw.word} in Dictionary`}
                      title={`Look up "${kw.word}" in Dictionary`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openDictionaryFromCard(
                          kw.word,
                          navigate,
                          `/home?tab=Thoughts&thought=${encodeURIComponent(thoughtId)}`
                        );
                        onNavigateClose?.();
                      }}
                    >
                      {tok.text}
                    </button>
                  );
                }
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
            </Fragment>
          );
        })}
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
        const kw = tok.isWord ? findKeywordMatch(tok.text) : null;
        if (kw) {
          return (
            <button
              key={tok.start}
              type="button"
              className="kw-link clickable"
              data-keyword={kw.word}
              aria-label={`Look up ${kw.word} in Dictionary`}
              title={`Look up "${kw.word}" in Dictionary`}
              onClick={(e) => {
                e.stopPropagation();
                openDictionaryFromCard(
                  kw.word,
                  navigate,
                  `/home?tab=Thoughts&thought=${encodeURIComponent(thoughtId)}`
                );
                onNavigateClose?.();
              }}
            >
              {tok.text}
            </button>
          );
        }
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

export default memo(ThoughtReadingViewInner);

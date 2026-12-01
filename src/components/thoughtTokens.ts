// Pure word-segmentation and caret-navigation helpers for thought reading & editing.

export const MAX_TOKENIZED_THOUGHT_WORDS = 5000;

export interface ThoughtToken {
  text: string;
  start: number;
  end: number;
  isWord: boolean;
}

type WordSegment = { segment: string; index: number; isWordLike?: boolean };
type SegmenterCtor = new (
  locales?: string | string[],
  options?: { granularity: "grapheme" | "word" | "sentence" }
) => { segment(input: string): Iterable<WordSegment> };

function getWordSegmenter(): InstanceType<SegmenterCtor> | null {
  const ctor = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  if (typeof ctor !== "function") return null;
  try {
    return new ctor(undefined, { granularity: "word" });
  } catch {
    return null;
  }
}

const FALLBACK_SPLIT_RE = /(\s+|[^\p{L}\p{N}_']+)/u;
const FALLBACK_WORD_RE = /^[\p{L}\p{N}_']+$/u;

export function countWords(text: string): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const seg = getWordSegmenter();
  if (seg) {
    let n = 0;
    for (const part of seg.segment(text)) {
      if (part.isWordLike) n++;
    }
    return n;
  }
  let n = 0;
  for (const chunk of text.split(FALLBACK_SPLIT_RE)) {
    if (chunk && FALLBACK_WORD_RE.test(chunk)) n++;
  }
  return n;
}

export function tokenizeWords(text: string): ThoughtToken[] {
  if (!text) return [];
  const seg = getWordSegmenter();
  if (seg) {
    const tokens: ThoughtToken[] = [];
    for (const part of seg.segment(text)) {
      if (!part.segment) continue;
      tokens.push({
        text: part.segment,
        start: part.index,
        end: part.index + part.segment.length,
        isWord: Boolean(part.isWordLike),
      });
    }
    return tokens;
  }

  const tokens: ThoughtToken[] = [];
  let offset = 0;
  for (const chunk of text.split(FALLBACK_SPLIT_RE)) {
    if (!chunk) continue;
    tokens.push({
      text: chunk,
      start: offset,
      end: offset + chunk.length,
      isWord: FALLBACK_WORD_RE.test(chunk),
    });
    offset += chunk.length;
  }
  return tokens;
}

/** Caret goes right after the tapped word. */
export function caretOffsetAfterWord(token: Pick<ThoughtToken, "end">): number {
  return Math.max(0, token.end);
}

/** Resolve a character index within `text` to the word-end caret offset (or end of text if past last word). */
export function findWordOffsetAtIndex(text: string, index: number, tokens = tokenizeWords(text)): number {
  if (!text) return 0;
  if (index >= text.length) return text.length;
  const clamped = Math.max(0, index);

  // Check if clamped sits inside or right at the boundary of a word token.
  for (const tok of tokens) {
    if (tok.isWord && clamped >= tok.start && clamped <= tok.end) {
      return caretOffsetAfterWord(tok);
    }
  }

  // If tapped on punctuation immediately following a word, snap to that word's end if same non-space run,
  // or if tapped on whitespace/empty area after the last word, put caret at end.
  let lastWord: ThoughtToken | null = null;
  for (const tok of tokens) {
    if (tok.isWord && tok.end <= clamped) lastWord = tok;
  }
  const containing = tokens.find((tok) => clamped >= tok.start && clamped < tok.end);
  if (containing && !containing.isWord) {
    // Tapped whitespace: if no word follows, go to end of text; otherwise go to previous word end (or 0).
    const hasWordAfter = tokens.some((tok) => tok.isWord && tok.start >= containing.end);
    if (!hasWordAfter) return text.length;
    if (lastWord && !/\s/.test(containing.text)) {
      return caretOffsetAfterWord(lastWord);
    }
    // Find nearest word touching or just before/after within same line.
    const nextWord = tokens.find((tok) => tok.isWord && tok.start >= containing.end);
    if (lastWord && nextWord) {
      return clamped - lastWord.end <= nextWord.start - clamped
        ? caretOffsetAfterWord(lastWord)
        : caretOffsetAfterWord(nextWord);
    }
    if (nextWord) return caretOffsetAfterWord(nextWord);
  }

  return lastWord ? caretOffsetAfterWord(lastWord) : text.length;
}

/** Move caret backward by one word boundary. */
export function prevWordOffset(text: string, caret: number, tokens = tokenizeWords(text)): number {
  const pos = Math.max(0, Math.min(caret, text.length));
  const words = tokens.filter((t) => t.isWord);
  if (words.length === 0) return 0;

  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i];
    if (pos > w.start && pos <= w.end) {
      return w.start;
    }
    if (w.end <= pos) {
      return w.start;
    }
  }
  return 0;
}

/** Move caret forward by one word boundary (placing caret after the next word). */
export function nextWordOffset(text: string, caret: number, tokens = tokenizeWords(text)): number {
  const pos = Math.max(0, Math.min(caret, text.length));
  const words = tokens.filter((t) => t.isWord);
  if (words.length === 0) return text.length;

  for (const w of words) {
    if (w.end > pos) {
      return w.end;
    }
  }
  return text.length;
}

/** Find the word range to select around the caret (for "Select word"). */
export function wordBoundsAt(text: string, caret: number, tokens = tokenizeWords(text)): { start: number; end: number } {
  const pos = Math.max(0, Math.min(caret, text.length));
  const inside = tokens.find((t) => t.isWord && pos >= t.start && pos <= t.end);
  if (inside) return { start: inside.start, end: inside.end };

  let prevWord: ThoughtToken | null = null;
  let nextWord: ThoughtToken | null = null;
  for (const t of tokens) {
    if (!t.isWord) continue;
    if (t.end <= pos) prevWord = t;
    else if (!nextWord && t.start >= pos) nextWord = t;
  }
  if (prevWord && (!nextWord || pos - prevWord.end <= nextWord.start - pos)) {
    return { start: prevWord.start, end: prevWord.end };
  }
  if (nextWord) return { start: nextWord.start, end: nextWord.end };
  return { start: pos, end: pos };
}

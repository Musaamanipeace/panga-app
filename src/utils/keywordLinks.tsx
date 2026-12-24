import type { ReactNode } from "react";
import {
  OFFLINE_LEXICON,
  candidateStems,
  normalizeDictWord,
  type OfflineLexiconEntry,
} from "../data/pangaAppsLexicon";

const LEXICON_BY_KEY = new Map<string, OfflineLexiconEntry>(
  OFFLINE_LEXICON.map((entry) => [entry.word.toLowerCase(), entry])
);

const STOP_WORDS = new Set([
  "about",
  "after",
  "again",
  "against",
  "also",
  "always",
  "among",
  "another",
  "around",
  "away",
  "back",
  "because",
  "been",
  "before",
  "being",
  "below",
  "between",
  "both",
  "came",
  "cannot",
  "come",
  "could",
  "does",
  "doing",
  "done",
  "down",
  "during",
  "each",
  "even",
  "ever",
  "every",
  "find",
  "first",
  "found",
  "from",
  "give",
  "going",
  "good",
  "great",
  "have",
  "having",
  "here",
  "high",
  "home",
  "into",
  "just",
  "keep",
  "know",
  "last",
  "late",
  "left",
  "less",
  "life",
  "like",
  "line",
  "list",
  "long",
  "look",
  "made",
  "make",
  "many",
  "more",
  "most",
  "much",
  "must",
  "name",
  "near",
  "need",
  "never",
  "next",
  "note",
  "notes",
  "only",
  "open",
  "other",
  "over",
  "part",
  "plan",
  "read",
  "real",
  "right",
  "same",
  "save",
  "said",
  "seen",
  "send",
  "show",
  "side",
  "some",
  "soon",
  "still",
  "such",
  "sure",
  "take",
  "talk",
  "task",
  "tasks",
  "tell",
  "than",
  "that",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "thing",
  "think",
  "this",
  "those",
  "thought",
  "through",
  "time",
  "today",
  "told",
  "took",
  "turn",
  "under",
  "until",
  "upon",
  "used",
  "very",
  "want",
  "well",
  "went",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "will",
  "with",
  "without",
  "word",
  "work",
  "would",
  "year",
  "your",
]);

const WORD_TOKEN_RE = /([A-Za-z][A-Za-z'-]{3,})/g;

/**
 * Look up a single word token in the offline lexicon, skipping short tokens and
 * common filler words so only meaningful dictionary keywords are highlighted.
 */
export function findKeywordMatch(rawWord: string): OfflineLexiconEntry | null {
  const key = normalizeDictWord(rawWord);
  if (!key || key.length < 4 || STOP_WORDS.has(key)) return null;
  for (const stem of candidateStems(key)) {
    if (stem.length < 4 || STOP_WORDS.has(stem)) continue;
    const hit = LEXICON_BY_KEY.get(stem);
    if (hit) return hit;
  }
  return null;
}

/**
 * Route that opens the Vocabulary Dictionary pre-filled for `word`.
 * Navigating with normal router history ensures header Back returns to the exact card.
 */
export function dictionaryLookupRoute(word: string): string {
  return `/home?tab=Vocabulary&lookup=${encodeURIComponent(word.trim())}`;
}

/**
 * Open Vocabulary Dictionary for `word` while stamping `returnRoute` onto the
 * current history entry so pressing Back returns directly to the same card.
 */
export function openDictionaryFromCard(
  word: string,
  navigate: (to: string) => void,
  returnRoute?: string
): void {
  if (returnRoute && typeof window !== "undefined" && window.history?.replaceState) {
    try {
      const target = returnRoute.startsWith("#") ? returnRoute : returnRoute;
      window.history.replaceState(window.history.state, "", target);
    } catch {
      // Ignore restricted history frames
    }
  }
  navigate(dictionaryLookupRoute(word));
}

/**
 * Render plain text safely with React elements where recognized dictionary
 * keywords become tappable `<button className="kw-link">` links.
 */
export function renderTextWithKeywords(
  text: string,
  onOpenWord: (word: string) => void,
  keyPrefix = "kw"
): ReactNode {
  if (!text) return text;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let matchCount = 0;
  WORD_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = WORD_TOKEN_RE.exec(text)) !== null) {
    const token = match[0];
    const start = match.index;
    const entry = findKeywordMatch(token);
    if (!entry) continue;

    if (start > lastIndex) {
      parts.push(text.slice(lastIndex, start));
    }
    matchCount += 1;
    parts.push(
      <button
        key={`${keyPrefix}-${start}-${matchCount}`}
        type="button"
        className="kw-link clickable"
        data-keyword={entry.word}
        aria-label={`Look up ${entry.word} in Dictionary`}
        title={`Look up "${entry.word}" in Dictionary`}
        onClick={(e) => {
          e.stopPropagation();
          onOpenWord(entry.word);
        }}
      >
        {token}
      </button>
    );
    lastIndex = start + token.length;
  }

  if (matchCount === 0) return text;
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { VocabEntry } from "../../data/db";
import {
  lookupDictionary,
  searchDictionary,
  type DictionaryLookupResult,
} from "../../data/pangaApps";
import { normalizeDictWord } from "../../data/pangaAppsLexicon";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { ModelNotFoundError } from "../../ai/providers";
import { getInstalledPackIds } from "../../dict/PangaDictDB";
import { DICT_DOMAINS, DICT_DOMAIN_LABEL, type DictDomain } from "../../dict/packTypes";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { showToast } from "../ui";
import { reportUserError } from "../../utils/userMessages";

const DictionaryPanel = lazy(() => import("../DictionaryPanel"));

interface Props {
  savedEntries: VocabEntry[];
  busySave: boolean;
  onSaveResult: (item: DictionaryLookupResult, context?: string) => Promise<void>;
  onOpenCustom: (prefill: {
    word: string;
    partOfSpeech?: string;
    meaning?: string;
    examples?: string[];
    synonyms?: string[];
    notes?: string;
  }) => void;
  focusSearchSignal?: number;
  initialQuery?: string | null;
}

function formatSourceLabel(item: DictionaryLookupResult): string {
  if (item.source === "pack") {
    const domLabel =
      item.packDomain && item.packDomain in DICT_DOMAIN_LABEL
        ? DICT_DOMAIN_LABEL[item.packDomain as DictDomain]
        : item.packDomain || "Offline pack";
    const title = item.packTitle || item.packId || "Dictionary pack";
    return item.packVersion ? `${domLabel} · ${title} ${item.packVersion}` : `${domLabel} · ${title}`;
  }
  if (item.source === "user") return "Custom";
  if (item.source === "ai") return "AI · cached offline";
  if (item.source === "local_cache") return "Saved offline";
  return "Built-in offline";
}

export default function DictionarySearchTool({
  savedEntries,
  busySave,
  onSaveResult,
  onOpenCustom,
  focusSearchSignal,
  initialQuery,
}: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [query, setQuery] = useState(() => (initialQuery ?? "").trim());
  const [context, setContext] = useState("");
  const [domainFilter, setDomainFilter] = useState<DictDomain | "all">("all");
  const [installedCount, setInstalledCount] = useState(() => getInstalledPackIds().length);
  const [packsOpen, setPacksOpen] = useState(false);
  const [packsMounted, setPacksMounted] = useState(false);
  const [localResults, setLocalResults] = useState<DictionaryLookupResult[]>([]);
  const [aiResult, setAiResult] = useState<DictionaryLookupResult | null>(null);
  const [busyLookup, setBusyLookup] = useState(false);
  const [lookupError, setLookupError] = useState<{ message: string; isModelError: boolean } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onDictUpdated = () => setInstalledCount(getInstalledPackIds().length);
    window.addEventListener("panga-dict-updated", onDictUpdated);
    return () => window.removeEventListener("panga-dict-updated", onDictUpdated);
  }, []);

  useEffect(() => {
    if (focusSearchSignal && focusSearchSignal > 0) {
      focusComposerSync(searchInputRef.current, { label: "Dictionary search" });
    }
  }, [focusSearchSignal]);

  useEffect(() => {
    const next = (initialQuery ?? "").trim();
    if (!next) return;
    setQuery(next);
    setAiResult(null);
    setLookupError(null);
  }, [initialQuery]);

  const savedWordKeys = useMemo(
    () => new Set(savedEntries.map((e) => e.normalizedWord || normalizeDictWord(e.word))),
    [savedEntries]
  );

  const trimmedQuery = query.trim();

  useEffect(() => {
    if (!trimmedQuery && domainFilter === "all") {
      setLocalResults([]);
      return;
    }
    let cancelled = false;
    void searchDictionary(trimmedQuery, 12, { domain: domainFilter }).then((rows) => {
      if (!cancelled) setLocalResults(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [trimmedQuery, savedEntries, domainFilter, installedCount]);

  async function handleAiLookup() {
    if (!trimmedQuery) return;
    setBusyLookup(true);
    setLookupError(null);
    try {
      const res = await lookupDictionary(trimmedQuery, {
        allowAi: true,
        forceAi: true,
        context: context.trim() || undefined,
      });
      if (res) {
        setAiResult(res);
        const refreshed = await searchDictionary(trimmedQuery, 12, { domain: domainFilter });
        setLocalResults(refreshed);
      } else {
        showToast("Offline — add a custom meaning or connect to define with AI.", "info");
      }
    } catch (err) {
      const msg = reportUserError(err, { action: "look up that word with AI", area: "ai", scope: "Dictionary.lookup" });
      setLookupError({ message: msg, isModelError: err instanceof ModelNotFoundError });
      showToast(msg, "error", 5200);
    } finally {
      setBusyLookup(false);
    }
  }

  return (
    <section className="pg-card pa-dict-tool" aria-label="Dictionary search tool">
      <div className="pa-dict-tool-head">
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>Dictionary search</h2>
          <span className="pa-meta-line">
            Search saved terms &amp; offline dictionary
            {installedCount > 0 ? ` (${installedCount} pack${installedCount === 1 ? "" : "s"} installed)` : ""}
            , or look up acronyms, trends, coined words, and new meanings with AI.
          </span>
        </div>
        <button
          type="button"
          className="btn-secondary btn-small clickable"
          data-testid="open-offline-dictionaries-btn"
          onClick={() => {
            setPacksMounted(true);
            setPacksOpen(true);
          }}
        >
          Get offline dictionaries
        </button>
      </div>

      {installedCount > 0 && (
        <div className="dict-domain-chips" role="tablist" aria-label="Filter dictionary by domain">
          <button
            type="button"
            role="tab"
            aria-selected={domainFilter === "all"}
            className={`dict-domain-chip clickable${domainFilter === "all" ? " active" : ""}`}
            onClick={() => setDomainFilter("all")}
          >
            All
          </button>
          {DICT_DOMAINS.map((d) => (
            <button
              key={d.id}
              type="button"
              role="tab"
              aria-selected={domainFilter === d.id}
              className={`dict-domain-chip clickable${domainFilter === d.id ? " active" : ""}`}
              onClick={() => setDomainFilter(d.id)}
            >
              {d.shortLabel}
            </button>
          ))}
        </div>
      )}

      <form
        className="pa-form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void handleAiLookup();
        }}
      >
        <div className="pa-form-row">
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Dictionary search")}
            onChange={(e) => {
              setQuery(e.target.value);
              setAiResult(null);
            }}
            placeholder="Search or define a word, acronym, trend, or new term…"
            aria-label="Dictionary search"
            {...spellInput}
          />
          {trimmedQuery && (
            <>
              <button
                type="submit"
                className="btn-secondary btn-small clickable"
                disabled={busyLookup}
              >
                {busyLookup ? "Defining…" : "Define with AI"}
              </button>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() =>
                  onOpenCustom({
                    word: trimmedQuery,
                    notes: context.trim() || undefined,
                  })
                }
              >
                + Custom meaning
              </button>
            </>
          )}
        </div>

        {trimmedQuery && (
          <input
            type="text"
            value={context}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Dictionary context")}
            onChange={(e) => setContext(e.target.value)}
            placeholder="Optional context for AI (e.g. slang meaning, tech acronym, industry trend)…"
            aria-label="Dictionary lookup context"
            {...spellInput}
          />
        )}
      </form>

      {lookupError && (
        <p className="pg-error" role="alert" style={{ margin: "6px 0 0", fontSize: 13 }}>
          {lookupError.message}{" "}
          {lookupError.isModelError && (
            <Link to="/settings?section=ai" style={{ color: "var(--color-accent-primary)", fontWeight: 600 }}>
              Choose model
            </Link>
          )}
        </p>
      )}

      {(trimmedQuery || aiResult || domainFilter !== "all") && (
        <div className="pa-dict-results">
          {aiResult && (
            <article className="pa-word-card pa-word-card-accent">
              <div className="pa-word-head">
                <div>
                  <span className="pa-word-title">{aiResult.word}</span>
                  <span className="pa-meta-line" style={{ marginLeft: 8 }}>
                    {aiResult.partOfSpeech} · {formatSourceLabel(aiResult)}
                  </span>
                </div>
                <div className="pa-form-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={() =>
                      onOpenCustom({
                        word: aiResult.word,
                        partOfSpeech: aiResult.partOfSpeech,
                        meaning: aiResult.meaning,
                        examples: aiResult.examples,
                        synonyms: aiResult.synonyms,
                        notes: context.trim() || undefined,
                      })
                    }
                  >
                    Edit &amp; save
                  </button>
                  <button
                    type="button"
                    className="btn-primary btn-small clickable"
                    disabled={busySave}
                    onClick={() => void onSaveResult(aiResult, context)}
                  >
                    {savedWordKeys.has(aiResult.wordKey) ? "+ Save new sense" : "+ Save to log"}
                  </button>
                </div>
              </div>
              <p style={{ margin: 0, fontSize: 13.5 }}>{aiResult.meaning}</p>
              {aiResult.examples[0] && (
                <p style={{ margin: 0, fontSize: 12.5, color: "var(--color-text-muted)", fontStyle: "italic" }}>
                  “{aiResult.examples[0]}”
                </p>
              )}
              {aiResult.synonyms.length > 0 && (
                <div className="pa-meta-line">Related: {aiResult.synonyms.join(", ")}</div>
              )}
            </article>
          )}

          {localResults.length === 0 && !aiResult ? (
            <p className="pg-muted" style={{ margin: 0, fontSize: 13 }}>
              {trimmedQuery
                ? `No local match for “${trimmedQuery}”. Click “Define with AI” to look it up and cache it offline, or “+ Custom meaning” to write your own.`
                : "No entries installed for this domain yet."}
            </p>
          ) : (
            localResults
              .filter(
                (item) =>
                  !aiResult ||
                  item.wordKey !== aiResult.wordKey ||
                  item.meaning !== aiResult.meaning
              )
              .map((item, idx) => (
                <article key={`${item.wordKey}-${item.source}-${item.packId ?? ""}-${idx}`} className="pa-word-card">
                  <div className="pa-word-head">
                    <div>
                      <span className="pa-word-title">{item.word}</span>
                      <span className="pa-meta-line" style={{ marginLeft: 8 }}>
                        {item.partOfSpeech} · {formatSourceLabel(item)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={busySave}
                      onClick={() => void onSaveResult(item, context)}
                    >
                      {savedWordKeys.has(item.wordKey) ? "+ Save sense" : "+ Save word"}
                    </button>
                  </div>
                  <p style={{ margin: 0, fontSize: 13.5 }}>{item.meaning}</p>
                  {item.synonyms.length > 0 && (
                    <div className="pa-meta-line">Related: {item.synonyms.join(", ")}</div>
                  )}
                </article>
              ))
          )}
        </div>
      )}

      {packsMounted && (
        <Suspense fallback={null}>
          <DictionaryPanel open={packsOpen} onClose={() => setPacksOpen(false)} />
        </Suspense>
      )}
    </section>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import type { VocabEntry } from "../../data/db";
import {
  deleteVocabEntry,
  retryVocabDefinition,
  saveVocabWord,
  syncPendingVocabMeanings,
  updateVocabEntry,
  type DictionaryLookupResult,
} from "../../data/pangaApps";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { showToast, confirmAction } from "../ui";
import { BulkActionBar, useMultiSelect } from "../skeleton";
import { buildRefToken, extractAttr } from "../../data/routeLinkExtractor";
import DictionarySearchTool from "./DictionarySearchTool";

interface Props {
  entries: VocabEntry[];
  selectedId?: string | null;
  focusWordSignal?: number;
  focusDictSearchSignal?: number;
}

const CATEGORY_SUGGESTIONS = [
  "noun",
  "verb",
  "adjective",
  "adverb",
  "acronym",
  "slang",
  "trend",
  "neologism",
  "phrase",
  "idiom",
];

function formatEntrySource(entry: VocabEntry): string {
  if (entry.definitionStatus === "pending") return "Pending";
  if (entry.source === "user") return "custom";
  if (entry.source === "offline_lexicon") return "offline";
  if (entry.source === "local_cache") return "cached";
  return "AI";
}

export default function VocabDictionaryPanel({
  entries,
  selectedId = null,
  focusWordSignal,
  focusDictSearchSignal,
}: Props) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [newWord, setNewWord] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [showCustom, setShowCustom] = useState(false);
  const [customPos, setCustomPos] = useState("");
  const [customMeaning, setCustomMeaning] = useState("");
  const [customExample, setCustomExample] = useState("");
  const [customSynonyms, setCustomSynonyms] = useState("");

  const [vocabFilter, setVocabFilter] = useState("");
  const [busySave, setBusySave] = useState(false);
  const [busySync, setBusySync] = useState(false);
  const [busyEntryId, setBusyEntryId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editWord, setEditWord] = useState("");
  const [editPos, setEditPos] = useState("");
  const [editMeaning, setEditMeaning] = useState("");
  const [editExample, setEditExample] = useState("");
  const [editSynonyms, setEditSynonyms] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const {
    selectMode,
    selectedKeys,
    enterSelectMode,
    exitSelectMode,
    toggleKey,
    selectAllKeys,
    clearSelection,
    isSelected,
  } = useMultiSelect();
  const [bulkBusy, setBulkBusy] = useState(false);

  const customMeaningRef = useRef<HTMLTextAreaElement | null>(null);
  const newWordInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (focusWordSignal && focusWordSignal > 0) {
      newWordInputRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      focusComposerSync(newWordInputRef.current, { label: "Vocabulary word" });
    }
  }, [focusWordSignal]);

  const pendingCount = useMemo(
    () => entries.filter((e) => e.definitionStatus === "pending").length,
    [entries]
  );

  const filteredVocab = useMemo(() => {
    const q = vocabFilter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.word.toLowerCase().includes(q) ||
        e.meaning.toLowerCase().includes(q) ||
        e.partOfSpeech.toLowerCase().includes(q) ||
        (e.notes ?? "").toLowerCase().includes(q) ||
        e.synonyms.some((s) => s.toLowerCase().includes(q))
    );
  }, [entries, vocabFilter]);

  const visibleSelectKeys = useMemo(() => filteredVocab.map((e) => e.id), [filteredVocab]);
  const selectedEntries = useMemo(
    () => filteredVocab.filter((e) => selectedKeys.has(e.id)),
    [filteredVocab, selectedKeys]
  );
  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  async function handleBulkDeleteVocab() {
    if (selectedEntries.length === 0 || bulkBusy) return;
    const count = selectedEntries.length;
    if (
      !(await confirmAction({
        title: `Delete ${count} selected vocabulary ${count === 1 ? "word" : "words"}?`,
        message: "Selected entries will be removed from your vocabulary log.",
        confirmLabel: "Delete all",
        danger: true,
      }))
    ) {
      return;
    }
    setBulkBusy(true);
    try {
      for (const entry of selectedEntries) {
        await deleteVocabEntry(entry.id);
      }
      exitSelectMode();
      showToast(`Deleted ${count} vocabulary ${count === 1 ? "word" : "words"}`, "info");
    } finally {
      setBulkBusy(false);
    }
  }

  function openCustomComposer(prefill: {
    word: string;
    partOfSpeech?: string;
    meaning?: string;
    examples?: string[];
    synonyms?: string[];
    notes?: string;
  }) {
    setNewWord(prefill.word);
    if (prefill.partOfSpeech !== undefined) setCustomPos(prefill.partOfSpeech);
    if (prefill.meaning !== undefined) setCustomMeaning(prefill.meaning);
    if (prefill.examples?.length) setCustomExample(prefill.examples.join("\n"));
    if (prefill.synonyms?.length) setCustomSynonyms(prefill.synonyms.join(", "));
    if (prefill.notes !== undefined) setNewNotes(prefill.notes);
    setShowCustom(true);
    setTimeout(() => customMeaningRef.current?.focus(), 0);
  }

  async function handleSaveWord(e: React.FormEvent) {
    e.preventDefault();
    if (!newWord.trim()) return;
    setBusySave(true);
    try {
      const parsedExamples = customExample
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedSynonyms = customSynonyms
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const saved = await saveVocabWord({
        word: newWord,
        notes: newNotes,
        meaning: showCustom ? customMeaning : undefined,
        partOfSpeech: showCustom ? customPos : undefined,
        examples: showCustom ? parsedExamples : undefined,
        synonyms: showCustom ? parsedSynonyms : undefined,
      });

      setNewWord("");
      setNewNotes("");
      setCustomPos("");
      setCustomMeaning("");
      setCustomExample("");
      setCustomSynonyms("");
      setShowCustom(false);

      if (saved.definitionStatus === "ready") {
        showToast(`Saved "${saved.word}" to vocabulary & offline dictionary.`, "success");
      } else {
        showToast(`Saved "${saved.word}" — meaning pending, or click Edit to write your own.`, "info");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save vocabulary word.", "error");
    } finally {
      setBusySave(false);
    }
  }

  async function handleSyncPending() {
    setBusySync(true);
    try {
      const count = await syncPendingVocabMeanings();
      showToast(
        count > 0
          ? `Updated ${count} pending definition${count === 1 ? "" : "s"}.`
          : "No pending definitions resolved.",
        count > 0 ? "success" : "info"
      );
    } finally {
      setBusySync(false);
    }
  }

  async function handleQuickSaveFromDict(item: DictionaryLookupResult, context?: string) {
    setBusySave(true);
    try {
      const saved = await saveVocabWord({
        word: item.word,
        notes: context?.trim() || undefined,
        meaning: item.source === "user" ? item.meaning : undefined,
        partOfSpeech: item.source === "user" ? item.partOfSpeech : undefined,
        examples: item.source === "user" ? item.examples : undefined,
        synonyms: item.source === "user" ? item.synonyms : undefined,
      });
      showToast(`Saved "${saved.word}" to your daily vocabulary.`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save word.", "error");
    } finally {
      setBusySave(false);
    }
  }

  function startEditing(entry: VocabEntry) {
    setEditingId(entry.id);
    setEditWord(entry.word);
    setEditPos(entry.partOfSpeech);
    setEditMeaning(entry.definitionStatus === "pending" ? "" : entry.meaning);
    setEditExample(entry.examples.join("\n"));
    setEditSynonyms(entry.synonyms.join(", "));
    setEditNotes(entry.notes ?? "");
  }

  function cancelEditing() {
    setEditingId(null);
  }

  async function handleSaveEdit(entry: VocabEntry) {
    if (!editWord.trim() || !editMeaning.trim()) {
      showToast("Term and meaning cannot be empty.", "error");
      return;
    }
    setBusyEntryId(entry.id);
    try {
      const updated = await updateVocabEntry(entry.id, {
        word: editWord,
        partOfSpeech: editPos || "term",
        meaning: editMeaning,
        examples: editExample
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean),
        synonyms: editSynonyms
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        notes: editNotes,
      });
      if (updated) {
        setEditingId(null);
        showToast(`Updated "${updated.word}" in vocabulary & offline dictionary.`, "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update word.", "error");
    } finally {
      setBusyEntryId(null);
    }
  }

  async function handleRedefineWithAi(entry: VocabEntry, contextOverride?: string) {
    setBusyEntryId(entry.id);
    try {
      if (editingId === entry.id && editWord.trim() && editWord.trim() !== entry.word) {
        await updateVocabEntry(entry.id, { word: editWord.trim(), notes: contextOverride ?? entry.notes });
      }
      const updated = await retryVocabDefinition(entry.id, {
        forceAi: true,
        context: contextOverride ?? entry.notes,
      });
      if (editingId === entry.id) {
        setEditPos(updated.partOfSpeech);
        setEditMeaning(updated.meaning);
        setEditExample(updated.examples.join("\n"));
        setEditSynonyms(updated.synonyms.join(", "));
      }
      showToast(`Updated "${updated.word}" with AI meaning.`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not redefine with AI.", "error");
    } finally {
      setBusyEntryId(null);
    }
  }

  return (
    <section aria-label="Panga Vocabulary and Dictionary" className="pa-vocab-stack">
      <datalist id="pa-pos-options">
        {CATEGORY_SUGGESTIONS.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>

      <DictionarySearchTool
        savedEntries={entries}
        busySave={busySave}
        onSaveResult={handleQuickSaveFromDict}
        onOpenCustom={openCustomComposer}
        focusSearchSignal={focusDictSearchSignal}
      />

      <div className="pg-card pa-form-stack">
        <div className="pa-form-row" style={{ justifyContent: "space-between" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 17 }}>Daily vocabulary log</h2>
            <span className="pa-meta-line">
              {entries.length} word{entries.length === 1 ? "" : "s"} saved
              {pendingCount > 0 ? ` · ${pendingCount} pending meaning` : ""}
            </span>
          </div>
          <div className="pa-form-row" style={{ gap: 6 }}>
            {filteredVocab.length > 0 && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => (selectMode ? exitSelectMode() : enterSelectMode())}
              >
                {selectMode ? "Done selecting" : "Select"}
              </button>
            )}
            {pendingCount > 0 && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={busySync}
                onClick={() => void handleSyncPending()}
              >
                Sync pending
              </button>
            )}
          </div>
        </div>

        <form className="pa-form-stack" onSubmit={(e) => void handleSaveWord(e)}>
          <div className="pa-form-row">
            <input
              ref={newWordInputRef}
              type="text"
              value={newWord}
              onFocus={(e) => publishComposeTarget(e.currentTarget, "Vocabulary word")}
              onChange={(e) => setNewWord(e.target.value)}
              placeholder="Word, acronym, trend, or coined term…"
              aria-label="New vocabulary word"
              required
              {...spellInput}
            />
            <button
              type="submit"
              className="btn-primary btn-small clickable"
              disabled={busySave || !newWord.trim()}
            >
              {busySave ? "Saving…" : "Save word"}
            </button>
          </div>
          <div className="pa-form-row">
            <input
              type="text"
              value={newNotes}
              onFocus={(e) => publishComposeTarget(e.currentTarget, "Vocabulary context")}
              onChange={(e) => setNewNotes(e.target.value)}
              placeholder="Optional context (e.g. slang, AI acronym, where you heard it)…"
              aria-label="Vocabulary context note"
              {...spellInput}
            />
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              aria-expanded={showCustom}
              onClick={() => setShowCustom((v) => !v)}
            >
              {showCustom ? "Hide custom meaning" : "+ Custom meaning"}
            </button>
          </div>

          {showCustom && (
            <div className="pa-custom-meaning-box">
              <div className="panel-head-row">
                <strong className="panel-head-title">Custom meaning</strong>
                <button
                  type="button"
                  className="modal-close-x clickable"
                  aria-label="Close custom meaning"
                  onClick={() => setShowCustom(false)}
                >
                  ×
                </button>
              </div>
              <div className="pa-form-row">
                <input
                  type="text"
                  list="pa-pos-options"
                  value={customPos}
                  onFocus={(e) => publishComposeTarget(e.currentTarget, "Part of speech")}
                  onChange={(e) => setCustomPos(e.target.value)}
                  placeholder="Type (e.g. acronym, slang, trend, noun, verb)…"
                  aria-label="Custom part of speech"
                  {...spellInput}
                />
              </div>
              <textarea
                ref={customMeaningRef}
                rows={2}
                value={customMeaning}
                onFocus={(e) => publishComposeTarget(e.currentTarget, "Custom meaning")}
                onChange={(e) => setCustomMeaning(e.target.value)}
                placeholder="Write your own meaning, acronym expansion, or new sense (leave blank to auto-fill)…"
                aria-label="Custom meaning"
                {...spellInput}
              />
              <div className="pa-form-row">
                <input
                  type="text"
                  value={customExample}
                  onFocus={(e) => publishComposeTarget(e.currentTarget, "Custom example")}
                  onChange={(e) => setCustomExample(e.target.value)}
                  placeholder="Example usage (optional)…"
                  aria-label="Custom example"
                  {...spellInput}
                />
                <input
                  type="text"
                  value={customSynonyms}
                  onFocus={(e) => publishComposeTarget(e.currentTarget, "Custom synonyms")}
                  onChange={(e) => setCustomSynonyms(e.target.value)}
                  placeholder="Synonyms / related, comma-separated (optional)…"
                  aria-label="Custom synonyms"
                  {...spellInput}
                />
              </div>
            </div>
          )}
        </form>

        <input
          type="search"
          value={vocabFilter}
          onFocus={(e) => publishComposeTarget(e.currentTarget, "Filter vocabulary")}
          onChange={(e) => setVocabFilter(e.target.value)}
          placeholder="Filter your saved words…"
          aria-label="Filter vocabulary log"
          {...spellInput}
        />

        {filteredVocab.length === 0 ? (
          <p className="pg-muted" style={{ margin: 0, fontSize: 13 }}>
            Save any word, acronym, trend, or coined term you learn — meanings fill automatically or you can write and edit your own.
          </p>
        ) : (
          <div className="pa-form-stack">
            {filteredVocab.map((entry) => {
              const isEditing = editingId === entry.id;
              const isBusy = busyEntryId === entry.id;
              const token = buildRefToken("vocab", entry.id, entry.word);
              const route = `/home?tab=Vocabulary&id=${encodeURIComponent(entry.id)}`;
              return (
                <article
                  key={entry.id}
                  className={`pa-word-card${selectedId === entry.id ? " sk-card-highlighted" : ""}`}
                  {...extractAttr(token, entry.word, route)}
                >
                  {isEditing ? (
                    <form
                      className="pa-form-stack"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSaveEdit(entry);
                      }}
                    >
                      <div className="pa-form-row">
                        <input
                          type="text"
                          value={editWord}
                          onFocus={(e) => publishComposeTarget(e.currentTarget, "Edit word", { onSave: () => void handleSaveEdit(entry) })}
                          onChange={(e) => setEditWord(e.target.value)}
                          placeholder="Term"
                          aria-label="Edit word"
                          required
                          {...spellInput}
                        />
                        <input
                          type="text"
                          list="pa-pos-options"
                          value={editPos}
                          onFocus={(e) => publishComposeTarget(e.currentTarget, "Edit part of speech", { onSave: () => void handleSaveEdit(entry) })}
                          onChange={(e) => setEditPos(e.target.value)}
                          placeholder="Type (acronym, slang, noun…)"
                          aria-label="Edit part of speech"
                          {...spellInput}
                        />
                      </div>
                      <textarea
                        rows={3}
                        value={editMeaning}
                        onFocus={(e) => publishComposeTarget(e.currentTarget, "Edit meaning", { onSave: () => void handleSaveEdit(entry) })}
                        onChange={(e) => setEditMeaning(e.target.value)}
                        placeholder="Edit meaning or add new senses…"
                        aria-label="Edit meaning"
                        required
                        {...spellInput}
                      />
                      <input
                        type="text"
                        value={editExample}
                        onFocus={(e) => publishComposeTarget(e.currentTarget, "Edit example", { onSave: () => void handleSaveEdit(entry) })}
                        onChange={(e) => setEditExample(e.target.value)}
                        placeholder="Example sentence(s)…"
                        aria-label="Edit example"
                        {...spellInput}
                      />
                      <input
                        type="text"
                        value={editSynonyms}
                        onFocus={(e) => publishComposeTarget(e.currentTarget, "Edit synonyms", { onSave: () => void handleSaveEdit(entry) })}
                        onChange={(e) => setEditSynonyms(e.target.value)}
                        placeholder="Synonyms / related terms (comma-separated)…"
                        aria-label="Edit synonyms"
                        {...spellInput}
                      />
                      <input
                        type="text"
                        value={editNotes}
                        onFocus={(e) => publishComposeTarget(e.currentTarget, "Edit context", { onSave: () => void handleSaveEdit(entry) })}
                        onChange={(e) => setEditNotes(e.target.value)}
                        placeholder="Context note…"
                        aria-label="Edit context note"
                        {...spellInput}
                      />
                      <div className="pa-form-row">
                        <button
                          type="submit"
                          className="btn-primary btn-small clickable"
                          disabled={isBusy}
                        >
                          {isBusy ? "Saving…" : "Save changes"}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          disabled={isBusy}
                          onClick={() => void handleRedefineWithAi(entry, editNotes)}
                        >
                          Redefine with AI
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          onClick={cancelEditing}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="pa-word-head">
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          {selectMode && (
                            <input
                              type="checkbox"
                              className="sk-select-checkbox"
                              checked={isSelected(entry.id)}
                              aria-label={`Select ${entry.word}`}
                              onChange={() => toggleKey(entry.id)}
                            />
                          )}
                          <div>
                            <span className="pa-word-title">{entry.word}</span>
                            <span className="pa-meta-line" style={{ marginLeft: 8 }}>
                              {[entry.partOfSpeech, entry.learnedDate, formatEntrySource(entry)]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </div>
                        </div>
                        <div className="pa-form-row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable"
                            aria-label={`Edit ${entry.word}`}
                            onClick={() => startEditing(entry)}
                          >
                            Edit
                          </button>
                          {entry.definitionStatus === "pending" ? (
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              disabled={isBusy}
                              onClick={() =>
                                void retryVocabDefinition(entry.id).catch((err) =>
                                  showToast(err instanceof Error ? err.message : "Could not define.", "error")
                                )
                              }
                            >
                              Retry
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              disabled={isBusy}
                              aria-label={`Redefine ${entry.word} with AI`}
                              onClick={() => void handleRedefineWithAi(entry)}
                            >
                              {isBusy ? "Updating…" : "AI sense"}
                            </button>
                          )}
                          <button
                            type="button"
                            className="task-delete-btn"
                            aria-label={`Delete ${entry.word}`}
                            onClick={() => void deleteVocabEntry(entry.id)}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                      <p style={{ margin: 0, fontSize: 13.5 }}>{entry.meaning}</p>
                      {entry.examples.length > 0 && (
                        <p style={{ margin: 0, fontSize: 12.5, color: "var(--color-text-muted)", fontStyle: "italic" }}>
                          “{entry.examples[0]}”
                        </p>
                      )}
                      {entry.synonyms.length > 0 && (
                        <div className="pa-meta-line">Related: {entry.synonyms.join(", ")}</div>
                      )}
                      {entry.notes && <div className="pa-meta-line">Note: {entry.notes}</div>}
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      <BulkActionBar
        open={selectMode}
        selectedCount={selectedEntries.length}
        totalVisibleCount={visibleSelectKeys.length}
        allSelected={allVisibleSelected}
        hasBottomBar={false}
        busy={bulkBusy}
        onToggleSelectAll={() =>
          allVisibleSelected ? clearSelection() : selectAllKeys(visibleSelectKeys)
        }
        onDone={exitSelectMode}
        primaryActions={[
          {
            id: "delete",
            label: "Delete",
            danger: true,
            onSelect: handleBulkDeleteVocab,
          },
        ]}
      />
    </section>
  );
}

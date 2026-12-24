import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { VocabEntry } from "../../data/db";
import { ModelNotFoundError } from "../../ai/providers";
import {
  deleteVocabEntryInWorkspace,
  retryVocabDefinitionInWorkspace,
  saveVocabWordInWorkspace,
  syncPendingVocabMeaningsAcrossWorkspaces,
  updateVocabEntryInWorkspace,
  type GlobalVocabGroup,
} from "../../data/globalWorkspace";
import {
  syncPendingVocabMeanings,
  type DictionaryLookupResult,
} from "../../data/pangaApps";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import {
  DEFAULT_WORKSPACE_ID,
  formatWorkspaceLabel,
  getActiveWorkspace,
  getActiveWorkspaceId,
  listActiveWorkspaces,
} from "../../data/workspaceState";
import { switchWorkspace } from "../../data/workspaces";
import { compareByDateTimeDesc, formatDateTime, getResourceTimestamp } from "../../utils/formatDateTime";
import {
  MoveMultipleWorkspacesModal,
  MoveWorkspaceModal,
  canMoveAcrossWorkspaces,
} from "../MoveToWorkspaceButton";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { showErrorToast, showToast } from "../ui";
import { reportUserError } from "../../utils/userMessages";
import { withHistory } from "../../data/history";
import { BulkActionBar, useMultiSelect, type BulkActionItem } from "../skeleton";
import { buildRefToken, extractAttr } from "../../data/routeLinkExtractor";
import { openResourceQuickTask } from "../../data/resourceQuickTask";
import DictionarySearchTool from "./DictionarySearchTool";

interface Props {
  entries?: VocabEntry[];
  groups?: GlobalVocabGroup[];
  godMode?: boolean;
  selectedId?: string | null;
  initialLookupWord?: string | null;
  focusWordSignal?: number;
  focusDictSearchSignal?: number;
  onChanged?: () => void | Promise<void>;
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
  groups,
  godMode = false,
  selectedId = null,
  initialLookupWord = null,
  focusWordSignal,
  focusDictSearchSignal,
  onChanged,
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

  const activeWorkspaces = listActiveWorkspaces();
  const activeWsId = getActiveWorkspaceId();
  const [saveWorkspaceId, setSaveWorkspaceId] = useState<string>(activeWsId);

  const [vocabFilter, setVocabFilter] = useState("");
  const [busySave, setBusySave] = useState(false);
  const [busySync, setBusySync] = useState(false);
  const [busyEntryKey, setBusyEntryKey] = useState<string | null>(null);
  const [aiActionError, setAiActionError] = useState<{ message: string; isModelError: boolean } | null>(null);

  const [editingTarget, setEditingTarget] = useState<{ workspaceId: string; id: string } | null>(null);
  const [editWord, setEditWord] = useState("");
  const [editPos, setEditPos] = useState("");
  const [editMeaning, setEditMeaning] = useState("");
  const [editExample, setEditExample] = useState("");
  const [editSynonyms, setEditSynonyms] = useState("");
  const [editNotes, setEditNotes] = useState("");

  const [moveTarget, setMoveTarget] = useState<{ workspaceId: string; entry: VocabEntry } | null>(null);
  const [bulkMoveWsOpen, setBulkMoveWsOpen] = useState(false);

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

  const resolvedGroups = useMemo<GlobalVocabGroup[]>(() => {
    if (groups) return groups;
    const active = getActiveWorkspace();
    return [
      {
        workspace: active,
        label: formatWorkspaceLabel(active, activeWorkspaces),
        isMain: active.id === DEFAULT_WORKSPACE_ID,
        entries: entries ?? [],
      },
    ];
  }, [groups, entries, activeWorkspaces]);

  useEffect(() => {
    setSaveWorkspaceId((prev) => {
      if (!godMode) return activeWsId;
      return activeWorkspaces.some((w) => w.id === prev) ? prev : activeWsId;
    });
  }, [godMode, activeWsId, activeWorkspaces]);

  useEffect(() => {
    exitSelectMode();
  }, [activeWsId, godMode, exitSelectMode]);

  useEffect(() => {
    if (focusWordSignal && focusWordSignal > 0) {
      newWordInputRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      focusComposerSync(newWordInputRef.current, { label: "Vocabulary word" });
    }
  }, [focusWordSignal]);

  const allEntries = useMemo(
    () => resolvedGroups.flatMap((g) => g.entries).slice().sort(compareByDateTimeDesc),
    [resolvedGroups]
  );

  const pendingCount = useMemo(
    () => allEntries.filter((e) => e.definitionStatus === "pending").length,
    [allEntries]
  );

  const filteredGroups = useMemo(() => {
    const q = vocabFilter.trim().toLowerCase();
    return resolvedGroups.map((g) => {
      const sorted = g.entries.slice().sort(compareByDateTimeDesc);
      if (!q) return { ...g, entries: sorted };
      return {
        ...g,
        entries: sorted.filter(
          (e) =>
            e.word.toLowerCase().includes(q) ||
            e.meaning.toLowerCase().includes(q) ||
            e.partOfSpeech.toLowerCase().includes(q) ||
            (e.notes ?? "").toLowerCase().includes(q) ||
            e.synonyms.some((s) => s.toLowerCase().includes(q))
        ),
      };
    });
  }, [resolvedGroups, vocabFilter]);

  const visibleGroups = useMemo(
    () => (godMode ? filteredGroups.filter((g) => g.entries.length > 0) : filteredGroups),
    [filteredGroups, godMode]
  );

  const { visibleSelectKeys, visibleItemMap } = useMemo(() => {
    const keys: string[] = [];
    const map = new Map<string, { workspaceId: string; entry: VocabEntry }>();
    for (const g of visibleGroups) {
      for (const entry of g.entries) {
        const key = `${g.workspace.id}::${entry.id}`;
        keys.push(key);
        map.set(key, { workspaceId: g.workspace.id, entry });
      }
    }
    return { visibleSelectKeys: keys, visibleItemMap: map };
  }, [visibleGroups]);

  const selectedItems = useMemo(() => {
    const items: Array<{ workspaceId: string; entry: VocabEntry }> = [];
    for (const key of selectedKeys) {
      const found = visibleItemMap.get(key);
      if (found) items.push(found);
    }
    return items;
  }, [selectedKeys, visibleItemMap]);

  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  const canMoveWs = canMoveAcrossWorkspaces();

  async function handleBulkDeleteVocab() {
    if (selectedItems.length === 0 || bulkBusy) return;
    const count = selectedItems.length;
    setBulkBusy(true);
    try {
      await withHistory(
        `delete ${count} vocabulary ${count === 1 ? "word" : "words"}`,
        async () => {
          for (const item of selectedItems) {
            await deleteVocabEntryInWorkspace(item.workspaceId, item.entry.id);
          }
        }
      );
      exitSelectMode();
      await onChanged?.();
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

  function resolveSaveTargetWorkspace(): { id: string; label: string } {
    const targetId = godMode ? saveWorkspaceId : activeWsId;
    const ws = activeWorkspaces.find((w) => w.id === targetId);
    const label = ws ? formatWorkspaceLabel(ws, activeWorkspaces) : "Main";
    return { id: targetId, label };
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

      const target = resolveSaveTargetWorkspace();
      const saved = await saveVocabWordInWorkspace(target.id, {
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
      await onChanged?.();

      const destSuffix =
        godMode && target.id !== DEFAULT_WORKSPACE_ID ? ` in ${target.label}` : "";
      if (saved.definitionStatus === "ready") {
        showToast(`Saved "${saved.word}"${destSuffix} to vocabulary & offline dictionary.`, "success");
      } else {
        showToast(
          `Saved "${saved.word}"${destSuffix} — meaning pending, or click Edit to write your own.`,
          "info"
        );
      }
    } catch (err) {
      showErrorToast(err, { action: "save that vocabulary word", area: "storage", scope: "Vocab.save" });
    } finally {
      setBusySave(false);
    }
  }

  async function handleSyncPending() {
    setBusySync(true);
    try {
      const count = godMode
        ? await syncPendingVocabMeaningsAcrossWorkspaces()
        : await syncPendingVocabMeanings();
      await onChanged?.();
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
      const target = resolveSaveTargetWorkspace();
      const saved = await saveVocabWordInWorkspace(target.id, {
        word: item.word,
        notes: context?.trim() || undefined,
        meaning: item.source === "user" ? item.meaning : undefined,
        partOfSpeech: item.source === "user" ? item.partOfSpeech : undefined,
        examples: item.source === "user" ? item.examples : undefined,
        synonyms: item.source === "user" ? item.synonyms : undefined,
      });
      await onChanged?.();
      const destLabel =
        godMode && target.id !== DEFAULT_WORKSPACE_ID
          ? `${target.label} vocabulary`
          : "your daily vocabulary";
      showToast(`Saved "${saved.word}" to ${destLabel}.`, "success");
    } catch (err) {
      showErrorToast(err, { action: "save that word", area: "storage", scope: "Vocab.quickSave" });
    } finally {
      setBusySave(false);
    }
  }

  function startEditing(workspaceId: string, entry: VocabEntry) {
    setEditingTarget({ workspaceId, id: entry.id });
    setEditWord(entry.word);
    setEditPos(entry.partOfSpeech);
    setEditMeaning(entry.definitionStatus === "pending" ? "" : entry.meaning);
    setEditExample(entry.examples.join("\n"));
    setEditSynonyms(entry.synonyms.join(", "));
    setEditNotes(entry.notes ?? "");
  }

  function cancelEditing() {
    setEditingTarget(null);
  }

  async function handleSaveEdit(workspaceId: string, entry: VocabEntry) {
    if (!editWord.trim() || !editMeaning.trim()) {
      showToast("Term and meaning cannot be empty.", "error");
      return;
    }
    const key = `${workspaceId}::${entry.id}`;
    setBusyEntryKey(key);
    try {
      const updated = await updateVocabEntryInWorkspace(workspaceId, entry.id, {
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
        setEditingTarget(null);
        await onChanged?.();
        showToast(`Updated "${updated.word}" in vocabulary & offline dictionary.`, "success");
      }
    } catch (err) {
      showErrorToast(err, { action: "update that word", area: "storage", scope: "Vocab.update" });
    } finally {
      setBusyEntryKey(null);
    }
  }

  async function handleRedefineWithAi(
    workspaceId: string,
    entry: VocabEntry,
    contextOverride?: string
  ) {
    const key = `${workspaceId}::${entry.id}`;
    setBusyEntryKey(key);
    setAiActionError(null);
    try {
      const isEditingThis =
        editingTarget?.workspaceId === workspaceId && editingTarget.id === entry.id;
      if (isEditingThis && editWord.trim() && editWord.trim() !== entry.word) {
        await updateVocabEntryInWorkspace(workspaceId, entry.id, {
          word: editWord.trim(),
          notes: contextOverride ?? entry.notes,
        });
      }
      const updated = await retryVocabDefinitionInWorkspace(workspaceId, entry.id, {
        forceAi: true,
        context: contextOverride ?? entry.notes,
      });
      if (isEditingThis) {
        setEditPos(updated.partOfSpeech);
        setEditMeaning(updated.meaning);
        setEditExample(updated.examples.join("\n"));
        setEditSynonyms(updated.synonyms.join(", "));
      }
      await onChanged?.();
      showToast(`Updated "${updated.word}" with AI meaning.`, "success");
    } catch (err) {
      const msg = reportUserError(err, { action: "redefine that word with AI", area: "ai", scope: "Vocab.redefineAi" });
      setAiActionError({ message: msg, isModelError: err instanceof ModelNotFoundError });
      showToast(msg, "error", 5200);
    } finally {
      setBusyEntryKey(null);
    }
  }

  async function handleRetryEntry(workspaceId: string, entry: VocabEntry) {
    const key = `${workspaceId}::${entry.id}`;
    setBusyEntryKey(key);
    setAiActionError(null);
    try {
      await retryVocabDefinitionInWorkspace(workspaceId, entry.id);
      await onChanged?.();
    } catch (err) {
      const msg = reportUserError(err, { action: "define that word", area: "ai", scope: "Vocab.retryDefine" });
      setAiActionError({ message: msg, isModelError: err instanceof ModelNotFoundError });
      showToast(msg, "error", 5200);
    } finally {
      setBusyEntryKey(null);
    }
  }

  async function handleDeleteEntry(workspaceId: string, entry: VocabEntry) {
    await deleteVocabEntryInWorkspace(workspaceId, entry.id);
    await onChanged?.();
  }

  function renderEntryCard(workspaceId: string, entry: VocabEntry) {
    const entryKey = `${workspaceId}::${entry.id}`;
    const isEditing =
      editingTarget?.workspaceId === workspaceId && editingTarget.id === entry.id;
    const isBusy = busyEntryKey === entryKey;
    const token = buildRefToken("vocab", entry.id, entry.word);
    const route = `/home?tab=Vocabulary&id=${encodeURIComponent(entry.id)}`;
    const dateLabel = formatDateTime(getResourceTimestamp(entry)) || entry.learnedDate;
    const sourceLabel = formatEntrySource(entry);
    const metaParts: Array<{ key: string; node: React.ReactNode }> = [];
    if (entry.partOfSpeech) metaParts.push({ key: "pos", node: <span>{entry.partOfSpeech}</span> });
    if (dateLabel) metaParts.push({ key: "date", node: <span className="sk-meta-date">{dateLabel}</span> });
    if (sourceLabel) metaParts.push({ key: "src", node: <span>{sourceLabel}</span> });

    return (
      <article
        key={entryKey}
        className={`sk-card pa-word-card${selectedId === entry.id ? " sk-card-highlight sk-card-highlighted" : ""}`}
        {...extractAttr(token, entry.word, route)}
      >
        {isEditing ? (
          <form
            className="pa-form-stack pa-word-edit-form"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveEdit(workspaceId, entry);
            }}
          >
            <div className="pa-form-row">
              <input
                type="text"
                value={editWord}
                onFocus={(e) =>
                  publishComposeTarget(e.currentTarget, "Edit word", {
                    onSave: () => void handleSaveEdit(workspaceId, entry),
                  })
                }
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
                onFocus={(e) =>
                  publishComposeTarget(e.currentTarget, "Edit part of speech", {
                    onSave: () => void handleSaveEdit(workspaceId, entry),
                  })
                }
                onChange={(e) => setEditPos(e.target.value)}
                placeholder="Type (acronym, slang, noun…)"
                aria-label="Edit part of speech"
                {...spellInput}
              />
            </div>
            <textarea
              rows={3}
              value={editMeaning}
              onFocus={(e) =>
                publishComposeTarget(e.currentTarget, "Edit meaning", {
                  onSave: () => void handleSaveEdit(workspaceId, entry),
                })
              }
              onChange={(e) => setEditMeaning(e.target.value)}
              placeholder="Edit meaning or add new senses…"
              aria-label="Edit meaning"
              required
              {...spellInput}
            />
            <input
              type="text"
              value={editExample}
              onFocus={(e) =>
                publishComposeTarget(e.currentTarget, "Edit example", {
                  onSave: () => void handleSaveEdit(workspaceId, entry),
                })
              }
              onChange={(e) => setEditExample(e.target.value)}
              placeholder="Example sentence(s)…"
              aria-label="Edit example"
              {...spellInput}
            />
            <input
              type="text"
              value={editSynonyms}
              onFocus={(e) =>
                publishComposeTarget(e.currentTarget, "Edit synonyms", {
                  onSave: () => void handleSaveEdit(workspaceId, entry),
                })
              }
              onChange={(e) => setEditSynonyms(e.target.value)}
              placeholder="Synonyms / related terms (comma-separated)…"
              aria-label="Edit synonyms"
              {...spellInput}
            />
            <input
              type="text"
              value={editNotes}
              onFocus={(e) =>
                publishComposeTarget(e.currentTarget, "Edit context", {
                  onSave: () => void handleSaveEdit(workspaceId, entry),
                })
              }
              onChange={(e) => setEditNotes(e.target.value)}
              placeholder="Context note…"
              aria-label="Edit context note"
              {...spellInput}
            />
            <div className="pa-form-row">
              <button type="submit" className="btn-primary btn-small clickable" disabled={isBusy}>
                {isBusy ? "Saving…" : "Save changes"}
              </button>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={isBusy}
                onClick={() => void handleRedefineWithAi(workspaceId, entry, editNotes)}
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
            {selectMode && (
              <div className="sk-card-leading">
                <input
                  type="checkbox"
                  className="sk-select-checkbox sk-card-checkbox"
                  checked={isSelected(entryKey)}
                  aria-label={`Select ${entry.word}`}
                  onChange={() => toggleKey(entryKey)}
                />
              </div>
            )}
            <div className="sk-card-body">
              <div className="pa-word-title-row">
                <span className="pa-word-title">{entry.word}</span>
                {metaParts.length > 0 && (
                  <span className="pa-meta-line">
                    {metaParts.map((part, idx) => (
                      <Fragment key={part.key}>
                        {idx > 0 && " · "}
                        {part.node}
                      </Fragment>
                    ))}
                  </span>
                )}
              </div>
              <p className="pa-word-meaning">{entry.meaning}</p>
              {entry.examples.length > 0 && (
                <p className="pa-word-example">“{entry.examples[0]}”</p>
              )}
              {entry.synonyms.length > 0 && (
                <div className="pa-meta-line">Related: {entry.synonyms.join(", ")}</div>
              )}
              {entry.notes && <div className="pa-meta-line">Note: {entry.notes}</div>}
            </div>
            <div className="sk-card-trailing pa-word-actions">
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                aria-label={`Quick task for ${entry.word}`}
                title="Create a task from this word"
                onClick={() => {
                  const detail = [entry.meaning, entry.notes].filter(Boolean).join("\n");
                  openResourceQuickTask({
                    title: entry.word,
                    notes: [detail, token].filter(Boolean).join("\n\n"),
                    workspaceId,
                    sourceKind: "vocab",
                  });
                }}
              >
                Quick task
              </button>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                aria-label={`Edit ${entry.word}`}
                onClick={() => startEditing(workspaceId, entry)}
              >
                Edit
              </button>
              {entry.definitionStatus === "pending" ? (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={isBusy}
                  onClick={() => void handleRetryEntry(workspaceId, entry)}
                >
                  Retry
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={isBusy}
                  aria-label={`Redefine ${entry.word} with AI`}
                  onClick={() => void handleRedefineWithAi(workspaceId, entry)}
                >
                  {isBusy ? "Updating…" : "AI sense"}
                </button>
              )}
              {canMoveWs && (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  aria-label={`Move ${entry.word}`}
                  onClick={() => setMoveTarget({ workspaceId, entry })}
                >
                  Move
                </button>
              )}
              <button
                type="button"
                className="task-delete-btn"
                aria-label={`Delete ${entry.word}`}
                onClick={() => void handleDeleteEntry(workspaceId, entry)}
              >
                ×
              </button>
            </div>
          </>
        )}
      </article>
    );
  }

  const bulkPrimaryActions: BulkActionItem[] = [
    ...(canMoveWs
      ? [
          {
            id: "move",
            label: "Move",
            onSelect: () => setBulkMoveWsOpen(true),
          },
        ]
      : []),
    {
      id: "delete",
      label: "Delete",
      danger: true,
      onSelect: handleBulkDeleteVocab,
    },
  ];

  return (
    <section aria-label="Panga Vocabulary and Dictionary" className="pa-vocab-stack">
      <datalist id="pa-pos-options">
        {CATEGORY_SUGGESTIONS.map((opt) => (
          <option key={opt} value={opt} />
        ))}
      </datalist>

      <DictionarySearchTool
        savedEntries={allEntries}
        busySave={busySave}
        onSaveResult={handleQuickSaveFromDict}
        onOpenCustom={openCustomComposer}
        focusSearchSignal={focusDictSearchSignal}
        initialQuery={initialLookupWord}
      />

      <div className="pg-card pa-form-stack">
        <div className="pa-form-row" style={{ justifyContent: "space-between" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 17 }}>Daily vocabulary log</h2>
            <span className="pa-meta-line">
              {allEntries.length} word{allEntries.length === 1 ? "" : "s"} saved
              {pendingCount > 0 ? ` · ${pendingCount} pending meaning` : ""}
            </span>
          </div>
          <div className="pa-form-row" style={{ gap: 6 }}>
            {visibleSelectKeys.length > 0 && (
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
          {godMode && (
            <div className="pa-form-row" style={{ alignItems: "center" }}>
              <label htmlFor="vocab-save-workspace" className="pa-meta-line" style={{ whiteSpace: "nowrap" }}>
                Save to workspace
              </label>
              <select
                id="vocab-save-workspace"
                aria-label="Save vocabulary to workspace"
                value={saveWorkspaceId}
                onChange={(e) => setSaveWorkspaceId(e.target.value)}
              >
                {activeWorkspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {formatWorkspaceLabel(ws, activeWorkspaces)}
                  </option>
                ))}
              </select>
            </div>
          )}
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

        {aiActionError && (
          <div className="error-text" role="alert" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span>{aiActionError.message}</span>
            {aiActionError.isModelError && (
              <Link to="/settings?section=ai" className="btn-secondary btn-small clickable">
                Choose model
              </Link>
            )}
          </div>
        )}

        {visibleSelectKeys.length === 0 ? (
          <p className="pg-muted" style={{ margin: 0, fontSize: 13 }}>
            Save any word, acronym, trend, or coined term you learn — meanings fill automatically or you can write and edit your own.
          </p>
        ) : godMode ? (
          <div className="pa-form-stack">
            {visibleGroups.map((g) => (
              <div key={g.workspace.id} className="pa-form-stack">
                <div className="sk-group-header">
                  <span>{g.label}</span>
                  {!g.isMain && (
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => void switchWorkspace(g.workspace.id)}
                    >
                      Open workspace
                    </button>
                  )}
                </div>
                {g.entries.map((entry) => renderEntryCard(g.workspace.id, entry))}
              </div>
            ))}
          </div>
        ) : (
          <div className="pa-form-stack">
            {(visibleGroups[0]?.entries ?? []).map((entry) =>
              renderEntryCard(visibleGroups[0]?.workspace.id ?? activeWsId, entry)
            )}
          </div>
        )}
      </div>

      <BulkActionBar
        open={selectMode}
        selectedCount={selectedItems.length}
        totalVisibleCount={visibleSelectKeys.length}
        allSelected={allVisibleSelected}
        hasBottomBar={false}
        busy={bulkBusy}
        onToggleSelectAll={() =>
          allVisibleSelected ? clearSelection() : selectAllKeys(visibleSelectKeys)
        }
        onDone={exitSelectMode}
        primaryActions={bulkPrimaryActions}
      />

      <MoveWorkspaceModal
        open={Boolean(moveTarget)}
        kind="vocab"
        id={moveTarget?.entry.id ?? ""}
        itemLabel={moveTarget?.entry.word}
        sourceWorkspaceId={moveTarget?.workspaceId}
        onMoved={() => onChanged?.()}
        onClose={() => setMoveTarget(null)}
      />

      <MoveMultipleWorkspacesModal
        open={bulkMoveWsOpen}
        kind="vocab"
        itemTypeLabel="words"
        items={selectedItems.map((item) => ({
          id: item.entry.id,
          sourceWorkspaceId: item.workspaceId,
        }))}
        onMoved={() => {
          exitSelectMode();
          return onChanged?.();
        }}
        onClose={() => setBulkMoveWsOpen(false)}
      />
    </section>
  );
}

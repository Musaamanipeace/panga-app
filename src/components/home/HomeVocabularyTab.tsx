import { useCallback, useEffect, useMemo, useState } from "react";
import type { VocabEntry } from "../../data/db";
import { listVocabEntries, PANGA_APPS_UPDATED_EVENT } from "../../data/pangaApps";
import {
  buildRefToken,
  descriptorForHomeTabRoute,
  useRouteReference,
} from "../../data/routeLinkExtractor";
import VocabDictionaryPanel from "../apps/VocabDictionaryPanel";
import { SectionShell, type SkeletonMenuItem } from "../skeleton";

interface Props {
  initialVocabId?: string | null;
}

export default function HomeVocabularyTab({ initialVocabId = null }: Props) {
  const [entries, setEntries] = useState<VocabEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [focusWordSignal, setFocusWordSignal] = useState(0);
  const [focusDictSearchSignal, setFocusDictSearchSignal] = useState(0);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const list = await listVocabEntries();
    setEntries(list);
    setLoading(false);
  }, []);

  useEffect(() => {
    void reload();
    const onUpdated = () => void reload();
    window.addEventListener(PANGA_APPS_UPDATED_EVENT, onUpdated);
    window.addEventListener("panga-data-updated", onUpdated);
    return () => {
      window.removeEventListener(PANGA_APPS_UPDATED_EVENT, onUpdated);
      window.removeEventListener("panga-data-updated", onUpdated);
    };
  }, [reload]);

  useEffect(() => {
    const onContextAction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ domain?: string; action?: string; actionId?: string }>)
        .detail;
      if (!detail || (detail.domain !== "vocabulary" && detail.domain !== "panga_apps")) return;
      const act = detail.action ?? detail.actionId;
      if (act === "new_vocab") {
        setFocusWordSignal((n) => n + 1);
      } else if (act === "focus_dict_search") {
        setFocusDictSearchSignal((n) => n + 1);
      }
    };
    window.addEventListener("panga-context-action", onContextAction);
    return () => window.removeEventListener("panga-context-action", onContextAction);
  }, []);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.word.toLowerCase().includes(q) ||
        e.meaning.toLowerCase().includes(q) ||
        e.partOfSpeech.toLowerCase().includes(q) ||
        (e.notes ?? "").toLowerCase().includes(q) ||
        e.synonyms.some((s) => s.toLowerCase().includes(q)),
    );
  }, [entries, searchQuery]);

  const activeRouteDescriptor = useMemo(() => {
    if (initialVocabId) {
      const match = entries.find((e) => e.id === initialVocabId);
      if (match) {
        return {
          token: buildRefToken("vocab", match.id, match.word),
          label: match.word,
          route: `/home?tab=Vocabulary&id=${encodeURIComponent(match.id)}`,
        };
      }
    }
    return descriptorForHomeTabRoute("Vocabulary");
  }, [entries, initialVocabId]);

  useRouteReference("page:vocabulary", activeRouteDescriptor, 1);

  const pageActions: SkeletonMenuItem[] = [
    {
      id: "focus-dict",
      label: "Dictionary search",
      onSelect: () => setFocusDictSearchSignal((n) => n + 1),
    },
    { id: "cancel", label: "Cancel", onSelect: () => {} },
  ];

  return (
    <SectionShell
      sectionName="Vocabulary"
      showWorkspaceSwitcher={false}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder="Filter vocabulary…"
      pageTitle="Vocabulary"
      addAction={{
        ariaLabel: "Add vocabulary word",
        onClick: () => setFocusWordSignal((n) => n + 1),
      }}
      pageActions={pageActions}
      pencilAriaLabel="Vocabulary actions"
    >
      {loading ? (
        <p className="empty-state">Loading vocabulary…</p>
      ) : (
        <VocabDictionaryPanel
          entries={filteredEntries}
          selectedId={initialVocabId}
          focusWordSignal={focusWordSignal}
          focusDictSearchSignal={focusDictSearchSignal}
        />
      )}
    </SectionShell>
  );
}

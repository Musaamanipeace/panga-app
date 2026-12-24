import { useCallback, useEffect, useMemo, useState } from "react";
import {
  collectGlobalVocabGroups,
  isGodWorkspaceMode,
  type GlobalVocabGroup,
} from "../../data/globalWorkspace";
import { listVocabEntries, PANGA_APPS_UPDATED_EVENT } from "../../data/pangaApps";
import {
  buildRefToken,
  descriptorForHomeTabRoute,
  useRouteReference,
} from "../../data/routeLinkExtractor";
import {
  DEFAULT_WORKSPACE_ID,
  formatWorkspaceLabel,
  getActiveWorkspace,
  listActiveWorkspaces,
} from "../../data/workspaceState";
import VocabDictionaryPanel from "../apps/VocabDictionaryPanel";
import { SectionShell, type SkeletonMenuItem } from "../skeleton";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";
import { useLoadingBorderSignal } from "../ui";

interface Props {
  initialVocabId?: string | null;
  initialLookupWord?: string | null;
}

export default function HomeVocabularyTab({ initialVocabId = null, initialLookupWord = null }: Props) {
  const [godMode, setGodMode] = useState(false);
  const [groups, setGroups] = useState<GlobalVocabGroup[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [focusWordSignal, setFocusWordSignal] = useState(0);
  const [focusDictSearchSignal, setFocusDictSearchSignal] = useState(0);
  const [loading, setLoading] = useState(true);
  useLoadingBorderSignal(loading);

  const reload = useCallback(async () => {
    if (isGodWorkspaceMode()) {
      const globalGroups = await collectGlobalVocabGroups();
      setGodMode(true);
      setGroups(globalGroups);
    } else {
      const list = await listVocabEntries();
      const active = getActiveWorkspace();
      const all = listActiveWorkspaces();
      setGodMode(false);
      setGroups([
        {
          workspace: active,
          label: formatWorkspaceLabel(active, all),
          isMain: active.id === DEFAULT_WORKSPACE_ID,
          entries: list,
        },
      ]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void reload();
    const onUpdated = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["vocabEntries", "dictionaryCache"] })) {
        void reload();
      }
    };
    window.addEventListener(PANGA_APPS_UPDATED_EVENT, onUpdated);
    window.addEventListener("panga-data-updated", onUpdated);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-workspace-switched", onUpdated);
    window.addEventListener("panga-workspaces-updated", onUpdated);
    return () => {
      window.removeEventListener(PANGA_APPS_UPDATED_EVENT, onUpdated);
      window.removeEventListener("panga-data-updated", onUpdated);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
      window.removeEventListener("panga-workspace-switched", onUpdated);
      window.removeEventListener("panga-workspaces-updated", onUpdated);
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

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return groups;
    return groups.map((g) => ({
      ...g,
      entries: g.entries.filter(
        (e) =>
          e.word.toLowerCase().includes(q) ||
          e.meaning.toLowerCase().includes(q) ||
          e.partOfSpeech.toLowerCase().includes(q) ||
          (e.notes ?? "").toLowerCase().includes(q) ||
          e.synonyms.some((s) => s.toLowerCase().includes(q)),
      ),
    }));
  }, [groups, searchQuery]);

  const activeRouteDescriptor = useMemo(() => {
    if (initialVocabId) {
      for (const g of groups) {
        const match = g.entries.find((e) => e.id === initialVocabId);
        if (match) {
          return {
            token: buildRefToken("vocab", match.id, match.word),
            label: match.word,
            route: `/home?tab=Vocabulary&id=${encodeURIComponent(match.id)}`,
          };
        }
      }
    }
    return descriptorForHomeTabRoute("Vocabulary");
  }, [groups, initialVocabId]);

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
      onWorkspaceChanged={() => void reload()}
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
          groups={filteredGroups}
          godMode={godMode}
          selectedId={initialVocabId}
          initialLookupWord={initialLookupWord}
          focusWordSignal={focusWordSignal}
          focusDictSearchSignal={focusDictSearchSignal}
          onChanged={reload}
        />
      )}
    </SectionShell>
  );
}

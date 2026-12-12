import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import GreengoPanel from "../components/apps/GreengoPanel";
import SusAppPanel from "../components/apps/SusAppPanel";
import VocabDictionaryPanel from "../components/apps/VocabDictionaryPanel";
import OffendedPanel from "../components/apps/OffendedPanel";
import WheelTyperPanel from "../components/apps/WheelTyperPanel";
import TabGuideModal, { type TabGuideItem } from "../components/TabGuideModal";
import type { GreengoProblem, OffendedEntry, OffendedStatus, SusCase, VocabEntry } from "../data/db";
import {
  listGreengoProblems,
  listOffendedEntries,
  listSusCases,
  listVocabEntries,
  PANGA_APPS_UPDATED_EVENT,
} from "../data/pangaApps";
import {
  AddFab,
  BottomNavBar,
  IconBell,
  IconNotes,
  IconPencil,
  IconOverview,
  IconPriority,
  SectionShell,
  type SkeletonMenuItem,
} from "../components/skeleton";
import { descriptorForPangaApp, useRouteReference } from "../data/routeLinkExtractor";

export type PangaAppTab = "greengo" | "sus" | "vocabulary" | "offended" | "wheel";

const APP_TABS: ReadonlyArray<{
  id: PangaAppTab;
  shortLabel: string;
  label: string;
  description: string;
}> = [
  {
    id: "greengo",
    shortLabel: "Greengo",
    label: "Greengo",
    description:
      "Frame a problem statement with Green (Go) and Red (Cut it) option cards across Yes/No, Entire solutions, or Pick-one modes. Open any option to weigh supporting and denouncing cases and ask AI for suggestions and an overall verdict.",
  },
  {
    id: "sus",
    shortLabel: "Sus-app",
    label: "Sus-app",
    description:
      "Put a suspect person, product, or situation on record with supporting (sus) and mitigating (not-sus) arguments, then run AI to score it from 0 (blue, low concern) to 100 (red flag).",
  },
  {
    id: "vocabulary",
    shortLabel: "Vocabulary",
    label: "Vocabulary & Dictionary",
    description:
      "Log words, acronyms, trends, coined terms, and new meanings each day, edit definitions anytime, and search or expand your offline dictionary with AI.",
  },
  {
    id: "offended",
    shortLabel: "Offended",
    label: "Offended",
    description:
      "Record people who offended you, what they did, severity, and boundaries, and track whether each incident is unresolved, addressed, or let go.",
  },
  {
    id: "wheel",
    shortLabel: "Wheel",
    label: "Wheel Typer",
    description:
      "Type with a mouse wheel: scroll to pick a character or suggested word and click to enter it. Copy the text, or save it as a Thought, Note or Clip.",
  },
];

export default function PangaApps() {
  const [params, setParams] = useSearchParams();

  const rawApp = params.get("app");
  const activeTab: PangaAppTab =
    rawApp === "sus" || rawApp === "vocabulary" || rawApp === "offended" || rawApp === "wheel"
      ? rawApp
      : "greengo";

  const [problems, setProblems] = useState<GreengoProblem[]>([]);
  const [susCases, setSusCases] = useState<SusCase[]>([]);
  const [vocabEntries, setVocabEntries] = useState<VocabEntry[]>([]);
  const [offendedEntries, setOffendedEntries] = useState<OffendedEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedProblemId, setSelectedProblemId] = useState<string | null>(params.get("id"));
  const [selectedSusId, setSelectedSusId] = useState<string | null>(params.get("id"));
  const [selectedOffendedId, setSelectedOffendedId] = useState<string | null>(params.get("id"));
  const [greengoComposeSignal, setGreengoComposeSignal] = useState(0);
  const [greengoAddOptionSignal, setGreengoAddOptionSignal] = useState(0);
  const [greengoAnalyzeSignal, setGreengoAnalyzeSignal] = useState(0);
  const [greengoShareSignal, setGreengoShareSignal] = useState(0);
  const [susComposeSignal, setSusComposeSignal] = useState(0);
  const [susAnalyzeSignal, setSusAnalyzeSignal] = useState(0);
  const [vocabFocusSignal, setVocabFocusSignal] = useState(0);
  const [dictSearchFocusSignal, setDictSearchFocusSignal] = useState(0);
  const [offendedComposeSignal, setOffendedComposeSignal] = useState(0);
  const [offendedExternalFilter, setOffendedExternalFilter] = useState<
    "all" | OffendedStatus | undefined
  >(undefined);
  const [guideOpen, setGuideOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const [g, s, v, o] = await Promise.all([
      listGreengoProblems(),
      listSusCases(),
      listVocabEntries(),
      listOffendedEntries(),
    ]);
    setProblems(g);
    setSusCases(s);
    setVocabEntries(v);
    setOffendedEntries(o);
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
    const itemId = params.get("id");
    if (itemId) {
      if (activeTab === "greengo") setSelectedProblemId(itemId);
      if (activeTab === "sus") setSelectedSusId(itemId);
      if (activeTab === "offended") setSelectedOffendedId(itemId);
    }
  }, [params, activeTab]);

  const selectedVocabId = activeTab === "vocabulary" ? params.get("id") : null;

  useEffect(() => {
    const onContextAction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ domain?: string; action?: string; actionId?: string }>)
        .detail;
      if (!detail || detail.domain !== "panga_apps") return;
      const act = detail.action ?? detail.actionId;
      if (act === "switch_greengo") setParams({}, { replace: true });
      else if (act === "switch_sus") setParams({ app: "sus" }, { replace: true });
      else if (act === "switch_vocabulary") setParams({ app: "vocabulary" }, { replace: true });
      else if (act === "switch_offended") setParams({ app: "offended" }, { replace: true });
      else if (act === "switch_wheel") setParams({ app: "wheel" }, { replace: true });
      else if (act === "new_greengo") {
        setParams({}, { replace: true });
        setSelectedProblemId(null);
        setGreengoComposeSignal((n) => n + 1);
      } else if (act === "add_option") {
        setParams({}, { replace: true });
        setGreengoAddOptionSignal((n) => n + 1);
      } else if (act === "analyze_greengo") {
        setGreengoAnalyzeSignal((n) => n + 1);
      } else if (act === "share_greengo") {
        setGreengoShareSignal((n) => n + 1);
      } else if (act === "new_sus") {
        setParams({ app: "sus" }, { replace: true });
        setSelectedSusId(null);
        setSusComposeSignal((n) => n + 1);
      } else if (act === "analyze_sus") {
        setSusAnalyzeSignal((n) => n + 1);
      } else if (act === "new_vocab") {
        setParams({ app: "vocabulary" }, { replace: true });
        setVocabFocusSignal((n) => n + 1);
      } else if (act === "focus_dict_search") {
        setParams({ app: "vocabulary" }, { replace: true });
        setDictSearchFocusSignal((n) => n + 1);
      } else if (act === "new_offended") {
        setParams({ app: "offended" }, { replace: true });
        setSelectedOffendedId(null);
        setOffendedComposeSignal((n) => n + 1);
      } else if (act === "filter_unresolved") {
        setParams({ app: "offended" }, { replace: true });
        setOffendedExternalFilter("unresolved");
      } else if (act === "filter_all") {
        setParams({ app: "offended" }, { replace: true });
        setOffendedExternalFilter("all");
      }
    };
    window.addEventListener("panga-context-action", onContextAction);
    return () => window.removeEventListener("panga-context-action", onContextAction);
  }, [setParams]);

  const q = searchQuery.trim().toLowerCase();

  const filteredProblems = useMemo(() => {
    if (!q) return problems;
    return problems.filter(
      (p) =>
        p.statement.toLowerCase().includes(q) ||
        (p.context ?? "").toLowerCase().includes(q) ||
        p.options.some((o) => o.title.toLowerCase().includes(q))
    );
  }, [problems, q]);

  const filteredSusCases = useMemo(() => {
    if (!q) return susCases;
    return susCases.filter(
      (c) =>
        c.subject.toLowerCase().includes(q) ||
        c.claim.toLowerCase().includes(q) ||
        c.subjectType.toLowerCase().includes(q)
    );
  }, [susCases, q]);

  const filteredVocab = useMemo(() => {
    if (!q) return vocabEntries;
    return vocabEntries.filter(
      (e) =>
        e.word.toLowerCase().includes(q) ||
        e.meaning.toLowerCase().includes(q) ||
        (e.notes ?? "").toLowerCase().includes(q)
    );
  }, [vocabEntries, q]);

  const filteredOffended = useMemo(() => {
    if (!q) return offendedEntries;
    return offendedEntries.filter(
      (e) =>
        e.person.toLowerCase().includes(q) ||
        e.whatHappened.toLowerCase().includes(q) ||
        (e.relationship ?? "").toLowerCase().includes(q)
    );
  }, [offendedEntries, q]);

  const activeTabMeta = APP_TABS.find((t) => t.id === activeTab) ?? APP_TABS[0];

  const activeRouteDescriptor = useMemo(() => {
    if (activeTab === "greengo" && selectedProblemId) {
      const p = problems.find((x) => x.id === selectedProblemId);
      if (p) return descriptorForPangaApp("greengo", { id: p.id, label: p.statement });
    } else if (activeTab === "sus" && selectedSusId) {
      const s = susCases.find((x) => x.id === selectedSusId);
      if (s) return descriptorForPangaApp("sus", { id: s.id, label: s.subject });
    } else if (activeTab === "vocabulary" && selectedVocabId) {
      const v = vocabEntries.find((x) => x.id === selectedVocabId);
      if (v) return descriptorForPangaApp("vocabulary", { id: v.id, label: v.word });
    } else if (activeTab === "offended" && selectedOffendedId) {
      const o = offendedEntries.find((x) => x.id === selectedOffendedId);
      if (o) return descriptorForPangaApp("offended", { id: o.id, label: o.person });
    }
    return descriptorForPangaApp(activeTab);
  }, [
    activeTab,
    offendedEntries,
    problems,
    selectedOffendedId,
    selectedProblemId,
    selectedSusId,
    selectedVocabId,
    susCases,
    vocabEntries,
  ]);

  useRouteReference("page:panga-apps", activeRouteDescriptor, 1);

  const pageActions: SkeletonMenuItem[] = [
    ...(activeTab === "greengo"
      ? [
          {
            id: "analyze-greengo",
            label: "Evaluate with AI",
            disabled: filteredProblems.length === 0,
            onSelect: () => setGreengoAnalyzeSignal((n) => n + 1),
          },
          {
            id: "share-greengo",
            label: "Share & vote",
            disabled: filteredProblems.length === 0,
            onSelect: () => setGreengoShareSignal((n) => n + 1),
          },
        ]
      : activeTab === "sus"
        ? [
            {
              id: "analyze-sus",
              label: "Run Sus-score AI",
              disabled: filteredSusCases.length === 0,
              onSelect: () => setSusAnalyzeSignal((n) => n + 1),
            },
          ]
        : activeTab === "vocabulary"
          ? [
              {
                id: "focus-dict",
                label: "Dictionary search",
                onSelect: () => setDictSearchFocusSignal((n) => n + 1),
              },
            ]
          : activeTab === "wheel"
            ? []
            : [
                {
                  id: "filter-unresolved",
                  label: "Show unresolved",
                  onSelect: () => setOffendedExternalFilter("unresolved"),
                },
                {
                  id: "filter-all",
                  label: "Show all",
                  onSelect: () => setOffendedExternalFilter("all"),
                },
              ]),
    {
      id: "what-tabs-do",
      label: "What each tab does",
      onSelect: () => setGuideOpen(true),
    },
    { id: "cancel", label: "Cancel", onSelect: () => {} },
  ];

  function handleFabClick() {
    if (activeTab === "greengo") {
      setGreengoComposeSignal((n) => n + 1);
    } else if (activeTab === "sus") {
      setSusComposeSignal((n) => n + 1);
    } else if (activeTab === "vocabulary") {
      setVocabFocusSignal((n) => n + 1);
    } else if (activeTab === "offended") {
      setOffendedComposeSignal((n) => n + 1);
    }
  }

  const fabLabel =
    activeTab === "greengo"
      ? "New Greengo problem"
      : activeTab === "sus"
        ? "New Sus case"
        : activeTab === "vocabulary"
          ? "Add vocabulary word"
          : "Log offended entry";

  function appIcon(id: PangaAppTab) {
    switch (id) {
      case "greengo":
        return <IconPriority />;
      case "sus":
        return <IconOverview />;
      case "vocabulary":
        return <IconNotes />;
      case "offended":
        return <IconBell />;
      case "wheel":
        return <IconPencil />;
    }
  }

  return (
    <div className="page pa-page sk-home-shell" data-testid="panga-apps-page">
      <SectionShell
        sectionName="Panga apps"
        showWorkspaceSwitcher={false}
        searchQuery={searchQuery}
        onSearchChange={activeTab === "wheel" ? undefined : setSearchQuery}
        searchPlaceholder={`Filter ${activeTabMeta.shortLabel.toLowerCase()}…`}
        pageTitle={activeTabMeta.label}
        pageActions={pageActions}
        pencilAriaLabel="Panga apps actions"
        hasAddFab={activeTab !== "wheel"}
        hasBottomBar
        viewBar={
          <BottomNavBar
            ariaLabel="Panga apps"
            items={APP_TABS.map((t) => {
              const d = descriptorForPangaApp(t.id);
              return {
                id: t.id,
                label: t.shortLabel,
                ariaLabel: t.label,
                className: "pa-tab-btn",
                icon: appIcon(t.id),
                active: activeTab === t.id,
                onClick: () => setParams(t.id === "greengo" ? {} : { app: t.id }, { replace: true }),
                extractToken: d.token,
                extractLabel: d.label,
                extractRoute: d.route,
              };
            })}
          />
        }
      >
        {activeTab === "wheel" ? (
          <WheelTyperPanel slot="tab" />
        ) : loading ? (
          <p className="empty-state">Loading Panga apps…</p>
        ) : activeTab === "greengo" ? (
          <GreengoPanel
            problems={filteredProblems}
            selectedId={selectedProblemId}
            onSelectProblem={setSelectedProblemId}
            composeSignal={greengoComposeSignal}
            addOptionSignal={greengoAddOptionSignal}
            analyzeSignal={greengoAnalyzeSignal}
            shareSignal={greengoShareSignal}
          />
        ) : activeTab === "sus" ? (
          <SusAppPanel
            cases={filteredSusCases}
            selectedId={selectedSusId}
            onSelectCase={setSelectedSusId}
            composeSignal={susComposeSignal}
            analyzeSignal={susAnalyzeSignal}
          />
        ) : activeTab === "vocabulary" ? (
          <VocabDictionaryPanel
            entries={filteredVocab}
            selectedId={selectedVocabId}
            focusWordSignal={vocabFocusSignal}
            focusDictSearchSignal={dictSearchFocusSignal}
          />
        ) : (
          <OffendedPanel
            entries={filteredOffended}
            selectedId={selectedOffendedId}
            onSelectEntry={setSelectedOffendedId}
            composeSignal={offendedComposeSignal}
            externalFilter={offendedExternalFilter}
          />
        )}
      </SectionShell>

      {activeTab !== "wheel" && (
        <AddFab ariaLabel={fabLabel} hasBottomBar onClick={handleFabClick} />
      )}

      <TabGuideModal
        open={guideOpen}
        title="What each Panga app does"
        subtitle="Global tools available across all your workspaces."
        items={APP_TABS.map<TabGuideItem>((t) => ({
          id: t.id,
          title: t.label,
          description: t.description,
          active: activeTab === t.id,
          onOpen: () => setParams(t.id === "greengo" ? {} : { app: t.id }, { replace: true }),
        }))}
        onClose={() => setGuideOpen(false)}
      />
    </div>
  );
}

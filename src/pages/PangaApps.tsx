import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import GreengoPanel from "../components/apps/GreengoPanel";
import SusAppPanel from "../components/apps/SusAppPanel";
import VocabDictionaryPanel from "../components/apps/VocabDictionaryPanel";
import TabGuideModal, { type TabGuideItem } from "../components/TabGuideModal";
import type { GreengoProblem, SusCase, VocabEntry } from "../data/db";
import {
  listGreengoProblems,
  listSusCases,
  listVocabEntries,
  PANGA_APPS_UPDATED_EVENT,
} from "../data/pangaApps";

export type PangaAppTab = "greengo" | "sus" | "vocabulary";

const APP_TABS: ReadonlyArray<{ id: PangaAppTab; label: string; description: string }> = [
  {
    id: "greengo",
    label: "Greengo",
    description:
      "Frame a problem statement with Green (Go) and Red (Cut it) option cards across Yes/No, Entire solutions, or Pick-one modes. Open any option to weigh supporting and denouncing cases and ask AI for suggestions and an overall verdict.",
  },
  {
    id: "sus",
    label: "Sus-app",
    description:
      "Put a suspect person, product, or situation on record with supporting (sus) and mitigating (not-sus) arguments, then run AI to score it from 0 (blue, low concern) to 100 (red flag).",
  },
  {
    id: "vocabulary",
    label: "Vocabulary & Dictionary",
    description:
      "Log words, acronyms, trends, coined terms, and new meanings each day, edit definitions anytime, and search or expand your offline dictionary with AI.",
  },
];

export default function PangaApps() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  const rawApp = params.get("app");
  const activeTab: PangaAppTab =
    rawApp === "sus" || rawApp === "vocabulary" ? rawApp : "greengo";

  const [problems, setProblems] = useState<GreengoProblem[]>([]);
  const [susCases, setSusCases] = useState<SusCase[]>([]);
  const [vocabEntries, setVocabEntries] = useState<VocabEntry[]>([]);
  const [selectedProblemId, setSelectedProblemId] = useState<string | null>(params.get("id"));
  const [selectedSusId, setSelectedSusId] = useState<string | null>(params.get("id"));
  const [greengoComposeSignal, setGreengoComposeSignal] = useState(0);
  const [susComposeSignal, setSusComposeSignal] = useState(0);
  const [guideOpen, setGuideOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const [g, s, v] = await Promise.all([
      listGreengoProblems(),
      listSusCases(),
      listVocabEntries(),
    ]);
    setProblems(g);
    setSusCases(s);
    setVocabEntries(v);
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
    }
  }, [params, activeTab]);

  useEffect(() => {
    const onContextAction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ domain?: string; action?: string; actionId?: string }>).detail;
      if (!detail || detail.domain !== "panga_apps") return;
      const act = detail.action ?? detail.actionId;
      if (act === "switch_greengo") setParams({ app: "greengo" }, { replace: true });
      else if (act === "switch_sus") setParams({ app: "sus" }, { replace: true });
      else if (act === "switch_vocabulary") setParams({ app: "vocabulary" }, { replace: true });
      else if (act === "new_greengo") {
        setParams({ app: "greengo" }, { replace: true });
        setSelectedProblemId(null);
        setGreengoComposeSignal((n) => n + 1);
      } else if (act === "new_sus") {
        setParams({ app: "sus" }, { replace: true });
        setSelectedSusId(null);
        setSusComposeSignal((n) => n + 1);
      }
    };
    window.addEventListener("panga-context-action", onContextAction);
    return () => window.removeEventListener("panga-context-action", onContextAction);
  }, [setParams]);

  return (
    <div className="page pa-page" data-testid="panga-apps-page">
      <header className="pa-top-header">
        <div className="pa-title-block">
          <h1>Panga apps</h1>
          <p>AI-assisted tools for clear decisions, skepticism checks, and daily vocabulary.</p>
        </div>
        <div className="pg-actions">
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => setGuideOpen(true)}
            aria-label="What each tab does"
          >
            ? What tabs do
          </button>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => navigate("/home")}
          >
            ← Back to Home
          </button>
        </div>
      </header>

      <nav className="pa-suite-tabs" role="tablist" aria-label="Panga apps">
        {APP_TABS.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`pa-suite-tab clickable${active ? " pa-suite-tab-active" : ""}`}
              onClick={() => setParams(t.id === "greengo" ? {} : { app: t.id }, { replace: true })}
            >
              {t.label}
            </button>
          );
        })}
      </nav>

      {loading ? (
        <div className="pg-card">
          <p className="pg-muted" style={{ margin: 0 }}>Loading Panga apps…</p>
        </div>
      ) : activeTab === "greengo" ? (
        <GreengoPanel
          problems={problems}
          selectedId={selectedProblemId}
          onSelectProblem={setSelectedProblemId}
          composeSignal={greengoComposeSignal}
        />
      ) : activeTab === "sus" ? (
        <SusAppPanel
          cases={susCases}
          selectedId={selectedSusId}
          onSelectCase={setSelectedSusId}
          composeSignal={susComposeSignal}
        />
      ) : (
        <VocabDictionaryPanel entries={vocabEntries} />
      )}

      <TabGuideModal
        open={guideOpen}
        title="What each Panga app does"
        subtitle="Global AI-assisted tools available across all your workspaces."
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

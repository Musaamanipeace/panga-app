import { lazy, Suspense, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import ShortcutsBar from "../components/home/ShortcutsBar";
import TaskListsHome from "../components/home/TaskListsHome";
import { HOME_TABS, homeTabRoute, resolveHomeTab, type HomeTabId } from "../shortcuts";
import TabGuideModal, { type TabGuideItem } from "../components/TabGuideModal";
import { getVoiceStatus } from "../speech/tts";
import { useInstallState } from "../pwa/install";
import {
  evaluateOfflineChecklist,
  shouldShowOfflineSetupReminder,
  useOfflineSetupPrefs,
  type OfflineChecklistSummary,
} from "../pwa/offlineSetup";
import { getAllManifestPacks } from "../offline/manifest";
import { getAllPackStatuses } from "../offline/store";
import {
  getAllPackDownloadSnapshots,
  subscribePackDownloads,
} from "../offline/download";
import { isDownloadInDownloadingSection } from "../offline/strings";
import { getDictStoreState, refreshInstalledPacksState, subscribeDictStore } from "../dict/packs";
import { useSyncIndicator } from "../sync/syncStatus";
import { SectionShell, SkeletonCard } from "../components/skeleton";
import { Loading } from "../components/ui";
import {
  descriptorForHomeTabRoute,
  descriptorForSettingsSection,
  useRouteReference,
} from "../data/routeLinkExtractor";
import { collectHomeTabCounts, type HomeTabCounts } from "../data/homeTabCounts";
import { PANGA_APPS_UPDATED_EVENT } from "../data/events";
import { PANGA_REMOTE_APPLIED_EVENT } from "../sync/remoteEvents";
import { skipTutorial, startTutorial, TUTORIAL_STEPS, useTutorialState } from "../tutorial/tutorialState";

const HomeAssistantTab = lazy(() => import("../components/home/HomeAssistantTab"));
const HomeLinksTab = lazy(() => import("../components/home/HomeLinksTab"));
const NotesPanel = lazy(() => import("../components/home/NotesPanel"));
const HomeThoughtsTab = lazy(() => import("../components/home/HomeThoughtsTab"));
const ListsHome = lazy(() => import("../components/home/ListsHome"));
const ClipboardPanel = lazy(() => import("../components/home/ClipboardPanel"));
const HomeMediaTab = lazy(() => import("../components/home/HomeMediaTab"));
const HomeVocabularyTab = lazy(() => import("../components/home/HomeVocabularyTab"));
const HomeWheelTyperTab = lazy(() => import("../components/home/HomeWheelTyperTab"));
const HomeDailyInsightsTab = lazy(() => import("../components/home/HomeDailyInsightsTab"));
const HomeTrackRecordTab = lazy(() => import("../components/home/HomeTrackRecordTab"));
const PeopleTab = lazy(() => import("../cloud/PeopleTab"));

const HOME_TAB_DESCRIPTIONS: Record<HomeTabId, string> = {
  Assistant: "Chat with Panga AI, run commands, and review actions.",
  TaskFlow: "Tasks, calendar, and reminders in one place.",
  Notes: "Notes, folders, proofreading, read-aloud, and export.",
  Thoughts: "Capture, edit, link, and organize quick thoughts.",
  Lists: "Reusable plain lists and quick-copy items.",
  Links: "Saved bookmarks and web references by folder.",
  Clipboard: "Captured clipboard snippets to copy or convert.",
  Media: "Images, audio, and text files with Drive backup.",
  Vocabulary: "Daily words, custom meanings, and offline dictionary.",
  "Wheel Typer": "Type with a mouse wheel and save as Thought, Note, or Clip.",
  "Daily insights": "Daily activity briefings across workspaces.",
  "Track record": "Completion trends and finished task history.",
  People: "Discover people, browse public workspaces, save copies, and comment.",
};

interface HomeDestination {
  id: string;
  label: string;
  description: string;
  route: string;
}

const HOME_DESTINATIONS: HomeDestination[] = [
  ...HOME_TABS.map((t) => ({
    id: t.id,
    label: t.id,
    description: HOME_TAB_DESCRIPTIONS[t.id] ?? t.description,
    route: homeTabRoute(t.id),
  })),
  {
    id: "settings",
    label: "Settings",
    description: "AI assistant, themes, Orb, voice, sync, and backups.",
    route: "/settings",
  },
];

export default function PangaHome() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const raw = params.get("tab");
  const resolvedTab = resolveHomeTab(params);
  const isHomeOverview = resolvedTab === "Home";
  const tab: HomeTabId = isHomeOverview ? "TaskFlow" : resolvedTab;
  const isLegacyReminders = raw?.trim().toLowerCase() === "reminders";

  const folderId = params.get("folder") ?? null;
  const listId = params.get("list") ?? null;
  const taskId = params.get("task") ?? null;
  const noteId = params.get("note") ?? null;
  const linkId = params.get("link") ?? null;
  const reminderId = params.get("reminder") ?? null;
  const viewParam = params.get("view") ?? null;
  const rviewParam = params.get("rview") ?? null;
  const mediaId = params.get("media") ?? null;
  const clipId = params.get("clip") ?? null;
  const vocabId = params.get("vocab") ?? params.get("id") ?? null;
  const lookupParam = params.get("lookup") ?? null;
  const thoughtId = params.get("thought") ?? null;
  const isRemindersTarget =
    isLegacyReminders ||
    Boolean(reminderId) ||
    viewParam === "reminders" ||
    viewParam === "today" ||
    viewParam === "overdue" ||
    viewParam === "upcoming";
  const [tabGuideOpen, setTabGuideOpen] = useState(false);
  const [homeQuery, setHomeQuery] = useState("");
  const [tabCounts, setTabCounts] = useState<HomeTabCounts | null>(null);
  const sync = useSyncIndicator();

  useRouteReference(
    "page:home-overview",
    isHomeOverview ? descriptorForHomeTabRoute("Home") : null,
    1
  );

  // Launched from the "Quick capture" app shortcut.
  useEffect(() => {
    if (params.get("capture") === "1") {
      const t = window.setTimeout(() => {
        window.dispatchEvent(new Event("panga-open-thoughts"));
      }, 150);
      return () => window.clearTimeout(t);
    }
  }, [params]);

  // Redirect legacy /home?tab=Notes&view=lists bookmarks to the standalone Lists tab.
  useEffect(() => {
    if (tab === "Notes" && viewParam === "lists") {
      navigate(`/home?tab=Lists${listId ? `&list=${encodeURIComponent(listId)}` : ""}`, {
        replace: true,
      });
    }
  }, [tab, viewParam, listId, navigate]);

  const installState = useInstallState();
  const { prefs: offlinePrefs, snooze: snoozeOffline } = useOfflineSetupPrefs();
  const [offlineSummary, setOfflineSummary] = useState<OfflineChecklistSummary | null>(null);
  const tutorial = useTutorialState();

  // Check real offline workspace readiness on /home; honor "Later" and Settings mute.
  useEffect(() => {
    let cancelled = false;
    const computeSummary = async () => {
      const [statuses, voiceRes] = await Promise.all([
        getAllPackStatuses(),
        getVoiceStatus(false),
      ]);
      if (cancelled) return;
      const packs = getAllManifestPacks();
      const assistantReady = packs.some(
        (p) => p.capability === "assistant" && statuses[p.id]?.ready,
      );
      const voiceModelReady = packs.some(
        (p) => p.capability === "voice" && statuses[p.id]?.ready,
      );
      const snaps = getAllPackDownloadSnapshots();
      const assistantDownloading = snaps.some(
        (s) => s.capability === "assistant" && isDownloadInDownloadingSection(s.state),
      );
      const voiceModelDownloading = snaps.some(
        (s) => s.capability === "voice" && isDownloadInDownloadingSection(s.state),
      );
      const dictState = getDictStoreState();
      const dictPacksReady = Object.values(dictState.installed).filter(
        (p) => p.status === "ready",
      ).length;
      const dictDownloading = Object.values(dictState.activeDownloads).some((d) =>
        isDownloadInDownloadingSection(d.state),
      );
      setOfflineSummary(
        evaluateOfflineChecklist({
          assistantReady,
          voiceModelReady,
          readAloudReady: voiceRes.status.kind === "ready",
          dictPacksReady,
          assistantDownloading,
          voiceModelDownloading,
          dictDownloading,
        }),
      );
    };
    void refreshInstalledPacksState()
      .catch(() => {})
      .finally(() => void computeSummary());
    const unsubDict = subscribeDictStore(() => void computeSummary());
    const unsubPacks = subscribePackDownloads(() => void computeSummary());
    return () => {
      cancelled = true;
      unsubDict();
      unsubPacks();
    };
  }, [installState.installed]);

  useEffect(() => {
    if (!isHomeOverview) return;
    let cancelled = false;
    const refreshCounts = () => {
      void collectHomeTabCounts()
        .then((counts) => {
          if (!cancelled) setTabCounts(counts);
        })
        .catch(() => {});
    };
    refreshCounts();
    const events = [
      "panga-data-updated",
      "panga-local-mutated",
      "panga-workspace-switched",
      "panga-workspaces-updated",
      "panga-insights-updated",
      "panga-clips-updated",
      PANGA_APPS_UPDATED_EVENT,
      PANGA_REMOTE_APPLIED_EVENT,
    ];
    for (const ev of events) window.addEventListener(ev, refreshCounts);
    return () => {
      cancelled = true;
      for (const ev of events) window.removeEventListener(ev, refreshCounts);
    };
  }, [isHomeOverview]);

  const browseParam = viewParam === "browse" || params.get("browse") === "1";
  const filteredDestinations = HOME_DESTINATIONS.filter((d) => {
    const q = homeQuery.trim().toLowerCase();
    if (!q) return true;
    return d.label.toLowerCase().includes(q) || d.description.toLowerCase().includes(q);
  });

  return (
    <div className="page pg-home sk-home-shell">
      {sync.finishingStartupBackup && (
        <section
          className="pg-card"
          role="status"
          aria-label="Finishing your last backup"
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingBlock: 10, marginTop: 10 }}
        >
          <span style={{ fontSize: 13 }}>Finishing your last backup...</span>
        </section>
      )}

      {sync.state === "conflict" && (
        <section
          className="pg-card"
          role="region"
          aria-label="Sync needs review"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
            borderColor: "var(--color-accent-milestone)",
            marginTop: 10,
          }}
        >
          <div style={{ fontSize: 13 }}>
            <strong>Sync needs review:</strong>{" "}
            <span>Both this device and Google Drive have newer edits.</span>
          </div>
          <button
            type="button"
            className="btn-primary btn-small clickable"
            onClick={() => window.dispatchEvent(new Event("panga-drive-sync-review"))}
          >
            Review &amp; resolve
          </button>
        </section>
      )}

      {offlineSummary &&
        offlineSummary.nextItem &&
        shouldShowOfflineSetupReminder(offlineSummary, offlinePrefs) && (
          <section
            className="pg-card offline-banner"
            role="status"
            aria-label="Offline workspace setup reminder"
            data-testid="offline-home-banner"
          >
            <div className="offline-banner-body">
              <strong className="offline-banner-text">
                Offline setup: {offlineSummary.readyCount} of {offlineSummary.totalCount} ready
              </strong>
              <span className="offline-banner-text">
                Next: {offlineSummary.nextItem.label}
                {offlineSummary.nextItem.sizeLabel ? `, ${offlineSummary.nextItem.sizeLabel}` : ""}
              </span>
            </div>
            <div className="offline-banner-actions">
              <button
                type="button"
                className="btn-primary btn-small clickable"
                onClick={() => navigate(offlineSummary.nextItem!.route)}
              >
                {offlineSummary.nextItem.buttonLabel}
              </button>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => snoozeOffline()}
              >
                Later
              </button>
            </div>
          </section>
        )}

      {isHomeOverview && tutorial.status === "idle" && (
        <section
          className="pg-card tutorial-home-banner"
          role="region"
          aria-label="Quick start guide"
          data-testid="tutorial-home-banner"
        >
          <span className="tutorial-home-banner-text">
            <strong>New to Panga?</strong>{" "}
            <span>Try the quick interactive guide to capture a thought, make a task, and tick it off.</span>
          </span>
          <div className="tutorial-home-banner-actions">
            <button
              type="button"
              className="btn-primary btn-small clickable"
              onClick={() => {
                void startTutorial().then((next) => {
                  const target = TUTORIAL_STEPS[next.currentStepIndex] ?? TUTORIAL_STEPS[0];
                  navigate(target.route);
                });
              }}
            >
              Start guide
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => skipTutorial()}
            >
              Skip
            </button>
          </div>
        </section>
      )}

      {isHomeOverview ? (
        <SectionShell
          sectionName="Home"
          searchQuery={homeQuery}
          onSearchChange={setHomeQuery}
          searchPlaceholder="Filter sections…"
          pageTitle="Home"
          pageActions={[
            {
              id: "tab-guide",
              label: "What each tab does",
              onSelect: () => setTabGuideOpen(true),
            },
            {
              id: "settings",
              label: "Settings",
              onSelect: () => navigate("/settings"),
            },
            { id: "cancel", label: "Cancel", onSelect: () => {} },
          ]}
        >
          <div className="sk-home-grid" role="navigation" aria-label="All sections">
            {filteredDestinations.map((dest) => {
              const desc =
                dest.id === "settings"
                  ? descriptorForSettingsSection(null)
                  : descriptorForHomeTabRoute(dest.id);
              const count =
                dest.id === "settings"
                  ? undefined
                  : tabCounts?.[dest.id as HomeTabId];
              return (
                <SkeletonCard
                  key={dest.id}
                  testId={`home-tab-card-${dest.id}`}
                  title={
                    typeof count === "number" ? (
                      <span className="sk-home-card-head">
                        <span className="sk-home-card-label">{dest.label}</span>
                        <span
                          className={`sk-home-card-count${count === 0 ? " sk-home-card-count-zero" : ""}`}
                          aria-label={`${count} saved ${count === 1 ? "item" : "items"}`}
                        >
                          {count}
                        </span>
                      </span>
                    ) : (
                      dest.label
                    )
                  }
                  subtitle={dest.description}
                  onPress={() => navigate(dest.route)}
                  extractToken={desc.token}
                  extractLabel={desc.label}
                  extractRoute={desc.route}
                />
              );
            })}
          </div>

          <ShortcutsBar />
        </SectionShell>
      ) : (
        <div key={tab}>
          <Suspense fallback={<Loading label="Loading…" />}>
            {tab === "Assistant" && <HomeAssistantTab />}
            {tab === "TaskFlow" && (
              <TaskListsHome
                initialFolderId={isRemindersTarget ? null : folderId}
                initialListId={listId}
                initialTaskId={taskId}
                initialView={isRemindersTarget ? (isLegacyReminders ? "reminders" : viewParam ?? "reminders") : viewParam}
                initialReminderId={reminderId}
                initialReminderFolderId={isRemindersTarget ? folderId : null}
                initialReminderView={
                  rviewParam ??
                  (viewParam === "today" || viewParam === "overdue" || viewParam === "upcoming"
                    ? viewParam
                    : isLegacyReminders && viewParam === "all"
                      ? "all"
                      : null)
                }
              />
            )}
            {tab === "Links" && (
              <HomeLinksTab
                initialFolderId={folderId}
                initialLinkId={linkId}
                initialView={viewParam}
              />
            )}
            {tab === "Notes" && (
              <NotesPanel
                initialFolderId={folderId}
                initialNoteId={noteId}
                initialView={viewParam}
                initialBrowse={browseParam}
              />
            )}
            {tab === "Thoughts" && <HomeThoughtsTab initialThoughtId={thoughtId} />}
            {tab === "Lists" && <ListsHome initialListId={listId} />}
            {tab === "Clipboard" && <ClipboardPanel initialView={viewParam} initialClipId={clipId} />}
            {tab === "Media" && <HomeMediaTab initialMediaId={mediaId} initialView={viewParam} />}
            {tab === "Vocabulary" && <HomeVocabularyTab initialVocabId={vocabId} initialLookupWord={lookupParam} />}
            {tab === "Wheel Typer" && <HomeWheelTyperTab />}
            {tab === "Daily insights" && <HomeDailyInsightsTab />}
            {tab === "Track record" && <HomeTrackRecordTab initialView={viewParam} />}
            {tab === "People" && <PeopleTab />}
          </Suspense>
        </div>
      )}

      <TabGuideModal
        open={tabGuideOpen}
        title="What each tab does"
        subtitle="A quick overview of every section in Panga and how to jump straight to it."
        items={HOME_TABS.map<TabGuideItem>((t) => ({
          id: t.id,
          title: t.id,
          description: HOME_TAB_DESCRIPTIONS[t.id] ?? t.description,
          active: !isHomeOverview && tab === t.id,
          onOpen: () => navigate(homeTabRoute(t.id)),
        }))}
        onClose={() => setTabGuideOpen(false)}
      />
    </div>
  );
}

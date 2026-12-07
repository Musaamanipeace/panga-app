import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import ShortcutsBar from "../components/home/ShortcutsBar";
import TaskListsHome from "../components/home/TaskListsHome";
import ListsHome from "../components/home/ListsHome";
import HomeLinksTab from "../components/home/HomeLinksTab";
import NotesPanel from "../components/home/NotesPanel";
import ClipboardPanel from "../components/home/ClipboardPanel";
import HomeMediaTab from "../components/home/HomeMediaTab";
import HomeDailyInsightsTab from "../components/home/HomeDailyInsightsTab";
import HomeTrackRecordTab from "../components/home/HomeTrackRecordTab";
import { HOME_TABS, homeTabRoute, normalizeHomeTabId, type HomeTabId } from "../shortcuts";
import TabGuideModal, { type TabGuideItem } from "../components/TabGuideModal";
import {
  dismissReadAloudNotice,
  getVoiceStatus,
  isReadAloudNoticeDismissed,
  type VoiceStatus,
} from "../speech/tts";
import { useSyncIndicator } from "../sync/syncStatus";
import { SectionShell, SkeletonCard } from "../components/skeleton";

const HOME_TAB_DESCRIPTIONS: Record<HomeTabId, string> = {
  TaskFlow: "Tasks, calendar, reminders, and priority in one place.",
  Notes: "Long-form notes, proofreading, read-aloud, and export.",
  Lists: "Reusable copy-ready lists without checkboxes.",
  Links: "Saved bookmarks and web references by folder.",
  Clipboard: "Captured clipboard snippets to copy or convert.",
  Media: "Images, audio, and text files with Drive backup.",
  "Daily insights": "Daily activity briefings across workspaces.",
  "Track record": "Completion trends and finished task history.",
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
    id: "apps",
    label: "Panga apps",
    description: "Greengo, Sus-app, Vocabulary, and Offended tools.",
    route: "/apps",
  },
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
  const isHomeOverview = raw === "Home";
  const tab: HomeTabId = normalizeHomeTabId(raw) ?? "TaskFlow";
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
  const isRemindersTarget =
    isLegacyReminders ||
    Boolean(reminderId) ||
    viewParam === "reminders" ||
    viewParam === "today" ||
    viewParam === "overdue" ||
    viewParam === "upcoming";
  const [voiceNotice, setVoiceNotice] = useState<VoiceStatus | null>(null);
  const [tabGuideOpen, setTabGuideOpen] = useState(false);
  const [homeQuery, setHomeQuery] = useState("");
  const sync = useSyncIndicator();

  // Launched from the "Quick capture" app shortcut: open the Thought train drawer.
  useEffect(() => {
    if (params.get("capture") === "1") {
      const t = window.setTimeout(() => {
        window.dispatchEvent(new Event("panga-open-thoughts"));
      }, 150);
      return () => window.clearTimeout(t);
    }
  }, [params]);

  // First arrival at /home: one-time dismissible notice when Read aloud is not Ready offline.
  useEffect(() => {
    if (isReadAloudNoticeDismissed()) return;
    let cancelled = false;
    void getVoiceStatus(true).then(({ status }) => {
      if (!cancelled && status.kind !== "ready") {
        setVoiceNotice(status);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function dismissVoiceNotice() {
    dismissReadAloudNotice();
    setVoiceNotice(null);
  }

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

      {voiceNotice && (
        <section
          className="pg-card"
          role="status"
          aria-label="Read aloud status notice"
          style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 10 }}
        >
          <span style={{ fontSize: 13 }}>
            <strong>Read aloud:</strong>{" "}
            {voiceNotice.kind === "online-only"
              ? "Only online voices found. Install a local voice for offline reading."
              : voiceNotice.kind === "no-voices"
                ? "No voices found on this device for read-aloud."
                : "Read-aloud speech synthesis is not supported in this browser."}
          </span>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {voiceNotice.kind !== "not-supported" && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => {
                  dismissVoiceNotice();
                  navigate("/settings#read-aloud");
                }}
              >
                Set up offline voice
              </button>
            )}
            <button type="button" className="btn-secondary btn-small clickable" onClick={dismissVoiceNotice}>
              Dismiss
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
            {filteredDestinations.map((dest) => (
              <SkeletonCard
                key={dest.id}
                title={dest.label}
                subtitle={dest.description}
                onPress={() => navigate(dest.route)}
              />
            ))}
          </div>

          <ShortcutsBar />

          <SkeletonCard
            leading={
              <span
                className="pg-status-dot"
                data-sync={sync.state}
                style={{ width: 10, height: 10, borderRadius: "50%", display: "inline-block" }}
                aria-hidden="true"
              />
            }
            title={`Sync: ${sync.label}`}
            subtitle={sync.detail}
            onPress={() => {
              if (sync.state === "conflict") {
                window.dispatchEvent(new Event("panga-drive-sync-review"));
              } else {
                window.dispatchEvent(new Event("panga-drive-sync-request"));
              }
            }}
          />
        </SectionShell>
      ) : (
        <div className="sweep-on-mount" key={tab}>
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
          {tab === "Lists" && <ListsHome initialListId={listId} />}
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
              initialBrowse={browseParam}
            />
          )}
          {tab === "Clipboard" && <ClipboardPanel initialView={viewParam} />}
          {tab === "Media" && <HomeMediaTab initialMediaId={mediaId} initialView={viewParam} />}
          {tab === "Daily insights" && <HomeDailyInsightsTab />}
          {tab === "Track record" && <HomeTrackRecordTab />}
        </div>
      )}

      <TabGuideModal
        open={tabGuideOpen}
        title="What each tab does"
        subtitle="A quick overview of every section in Panga and how to jump straight to it."
        items={[
          ...HOME_TABS.map<TabGuideItem>((t) => ({
            id: t.id,
            title: t.id,
            description: HOME_TAB_DESCRIPTIONS[t.id] ?? t.description,
            active: !isHomeOverview && tab === t.id,
            onOpen: () => navigate(homeTabRoute(t.id)),
          })),
          {
            id: "panga-apps",
            title: "Panga apps",
            meta: "Global suite",
            description:
              "AI-assisted tools across workspaces: Greengo (Green/Red decisions), Sus-app (Red-flag Sus-Score), and Vocabulary & offline Dictionary.",
            onOpen: () => navigate("/apps"),
          },
        ]}
        onClose={() => setTabGuideOpen(false)}
      />
    </div>
  );
}

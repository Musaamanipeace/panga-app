import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import ShortcutsBar from "../components/home/ShortcutsBar";
import TaskListsHome from "../components/home/TaskListsHome";
import ListsHome from "../components/home/ListsHome";
import HomeLinksTab from "../components/home/HomeLinksTab";
import NotesPanel from "../components/home/NotesPanel";
import HomeRemindersTab from "../components/home/HomeRemindersTab";
import ClipboardPanel from "../components/home/ClipboardPanel";
import HomeMediaTab from "../components/home/HomeMediaTab";
import HomeDailyInsightsTab from "../components/home/HomeDailyInsightsTab";
import HomeTrackRecordTab from "../components/home/HomeTrackRecordTab";
import { HOME_TABS, homeTabRoute, type HomeTabId } from "../shortcuts";
import TabGuideModal, { type TabGuideItem } from "../components/TabGuideModal";
import {
  dismissReadAloudNotice,
  getVoiceStatus,
  isReadAloudNoticeDismissed,
  type VoiceStatus,
} from "../speech/tts";
import { useSyncIndicator } from "../sync/syncStatus";

const HOME_TAB_DESCRIPTIONS: Record<HomeTabId, string> = {
  "Task lists": "Organize actionable tasks, subtasks, due dates, and checklists inside flat or nested folders.",
  Lists: "Keep reusable, copy-ready lists without checkboxes (packing lists, addresses, templates).",
  Links: "Save important bookmarks and web references organized cleanly by folder.",
  Notes: "Write long-form notes with markdown formatting, grammar/spelling proofreading, read-aloud, and export.",
  Reminders: "Schedule account-wide dated alerts, recurring reminders, and .ics calendar imports across workspaces.",
  Clipboard: "Capture snippets pasted from your clipboard and turn any clip into a note, task, or link.",
  Media: "Store images, audio, and text files locally with optional Google Drive upload.",
  "Daily insights": "Review daily activity summaries and AI-generated briefings across your workspaces.",
  "Track record": "Inspect completion trends over time and audit finished tasks against open gaps.",
};

export default function PangaHome() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const raw = params.get("tab");
  const tab: HomeTabId = HOME_TABS.some((t) => t.id === raw) ? (raw as HomeTabId) : "Task lists";
  // Optional folder/list/item/view selection from header search, shortcuts, or reference routes.
  const folderId = params.get("folder") ?? null;
  const listId = params.get("list") ?? null;
  const taskId = params.get("task") ?? null;
  const noteId = params.get("note") ?? null;
  const linkId = params.get("link") ?? null;
  const reminderId = params.get("reminder") ?? null;
  const viewParam = params.get("view") ?? null;
  const mediaId = params.get("media") ?? null;
  const [voiceNotice, setVoiceNotice] = useState<VoiceStatus | null>(null);
  const [tabGuideOpen, setTabGuideOpen] = useState(false);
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

  return (
    <div className="page pg-home">
      <header className="pg-head">
        <button
          type="button"
          className="pg-connection-status clickable"
          aria-live="polite"
          aria-label={`${sync.label} — sync with Google Drive`}
          data-sync={sync.state}
          title={`${sync.detail} Click to continue syncing.`}
          disabled={sync.state === "syncing"}
          onClick={() => window.dispatchEvent(new Event("panga-drive-sync-request"))}
        >
          <span className="pg-status-dot" aria-hidden="true" />
          <span>{sync.label}</span>
        </button>
        <div className="pg-actions">
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => setTabGuideOpen(true)}
            aria-label="What each tab does"
          >
            ? Tab guide
          </button>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => setParams(tab === "Task lists" ? {} : { tab: "Task lists" }, { replace: true })}
            title="Home"
          >
            Home
          </button>
        </div>
      </header>

      <ShortcutsBar />

      {sync.finishingStartupBackup && (
        <section
          className="pg-card"
          role="status"
          aria-label="Finishing your last backup"
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingBlock: 10 }}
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
        <section className="pg-card" role="status" aria-label="Read aloud status notice" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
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

      <nav className="pg-chips" aria-label="Sections">
        {HOME_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`chip ${tab === t.id ? "chip-active" : ""}`}
            title={`Shortcut: ${t.shortcut}`}
            onClick={() => setParams(t.id === "Task lists" ? {} : { tab: t.id }, { replace: true })}
          >
            {t.id}
          </button>
        ))}
      </nav>

      <section className="pg-card sweep-on-mount" key={tab}>
        {tab === "Task lists" && (
          <TaskListsHome
            initialFolderId={folderId}
            initialListId={listId}
            initialTaskId={taskId}
            initialView={viewParam}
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
        {tab === "Reminders" && (
          <HomeRemindersTab
            initialFolderId={folderId}
            initialReminderId={reminderId}
            initialView={viewParam}
          />
        )}
        {tab === "Clipboard" && <ClipboardPanel initialView={viewParam} />}
        {tab === "Media" && <HomeMediaTab initialMediaId={mediaId} initialView={viewParam} />}
        {tab === "Daily insights" && <HomeDailyInsightsTab />}
        {tab === "Track record" && <HomeTrackRecordTab />}
      </section>

      <TabGuideModal
        open={tabGuideOpen}
        title="What each tab does"
        subtitle="A quick overview of every section in Panga and how to jump straight to it."
        items={[
          ...HOME_TABS.map<TabGuideItem>((t) => ({
            id: t.id,
            title: t.id,
            meta: t.shortcut,
            description: HOME_TAB_DESCRIPTIONS[t.id] ?? t.description,
            active: tab === t.id,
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

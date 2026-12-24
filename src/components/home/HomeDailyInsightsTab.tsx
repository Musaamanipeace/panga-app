import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  deleteDailyInsight,
  generateDailyInsights,
  getDailyInsightsWindow,
  listDailyInsights,
} from "../../data/dailyInsights";
import type { DailyInsightAction, DailyInsightReport, DailyInsightTakeaway } from "../../data/db";
import {
  loadReferenceIndex,
  navigateToReference,
  resolveReferenceTargetFromIndex,
  type ReferenceIndex,
  type ReferenceRouteTarget,
} from "../../data/referenceRoutes";
import {
  collectGlobalWorkspaceSnapshot,
  type GlobalWorkspaceSnapshot,
} from "../../data/globalWorkspace";
import { getActiveWorkspaceId, switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../data/workspaceState";
import { showToast, useLoadingBorderSignal } from "../ui";
import { reportUserError } from "../../utils/userMessages";
import { SectionShell, SkeletonCard, type SkeletonMenuItem } from "../skeleton";
import { descriptorForHomeTabRoute, useRouteReference } from "../../data/routeLinkExtractor";
import { ModelNotFoundError } from "../../ai/providers";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";

function formatNext10Am(nextUpdateAt: number): string {
  const target = new Date(nextUpdateAt);
  const now = new Date();
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  return sameDay ? "Today at 10:00 AM" : "Tomorrow at 10:00 AM";
}

function urgencyLabel(urgency: DailyInsightAction["urgency"]): string {
  if (urgency === "now") return "Do now";
  if (urgency === "soon") return "Next up";
  return "Today";
}

export default function HomeDailyInsightsTab() {
  const navigate = useNavigate();
  useRouteReference("home:insights", descriptorForHomeTabRoute("Daily insights"), 2);
  const [reports, setReports] = useState<DailyInsightReport[]>([]);
  const [refIndex, setRefIndex] = useState<ReferenceIndex | null>(null);
  const [snapshot, setSnapshot] = useState<GlobalWorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  useLoadingBorderSignal(loading);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isModelError, setIsModelError] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [online, setOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));

  const reload = useCallback(async () => {
    // The briefing cards only need the saved reports and the reference index. The
    // cross-workspace totals scan every workspace database and are much slower, so
    // they must not hold the cards back.
    const snapshotPromise = collectGlobalWorkspaceSnapshot(Date.now(), { allWorkspaces: true }).catch(() => null);
    try {
      const [list, index] = await Promise.all([listDailyInsights(), loadReferenceIndex()]);
      setReports(list);
      setRefIndex(index);
    } finally {
      setLoading(false);
    }
    // Totals are optional; the briefing falls back to its own stats when they fail.
    const globalSnap = await snapshotPromise;
    if (globalSnap) setSnapshot(globalSnap);
  }, []);

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "refresh") {
      if (!refreshing) void handleRefresh();
      return;
    }
    if (action === "toggle_history") {
      if (reports.length <= 1) {
        showToast("No past daily briefings yet.", "info");
        return;
      }
      setHistoryOpen((o) => !o);
    }
  };

  useEffect(() => {
    void reload();
    const onUpdate = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["dailyInsights", "tasks", "taskLists", "reminders"] })) {
        void reload();
      }
    };
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "insights" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-insights-updated", onUpdate);
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-insights-updated", onUpdate);
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("panga-context-action", onContextAction);
    };
  }, [reload]);

  async function handleRefresh() {
    setError(null);
    setIsModelError(false);
    setRefreshing(true);
    try {
      await generateDailyInsights();
      await reload();
      showToast("Daily insights updated.", "success");
    } catch (err: unknown) {
      const msg = reportUserError(err, { action: "generate daily insights", area: "ai", scope: "DailyInsights.refresh" });
      setIsModelError(err instanceof ModelNotFoundError);
      setError(msg);
      showToast(msg, "error", 5200);
    } finally {
      setRefreshing(false);
    }
  }

  async function openReference(target: ReferenceRouteTarget) {
    if (target.missingItemLabel) {
      showToast("Opening parent section — the referenced item was moved or removed.", "info");
    }
    await navigateToReference(target, navigate);
  }

  async function openInGlobalWorkspace(route: string) {
    if (getActiveWorkspaceId() !== DEFAULT_WORKSPACE_ID) {
      await switchWorkspace(DEFAULT_WORKSPACE_ID);
    }
    navigate(route);
  }

  function resolveTakeawayTarget(item: DailyInsightTakeaway): ReferenceRouteTarget {
    return resolveReferenceTargetFromIndex(refIndex, {
      workspaceId: item.workspaceId,
      workspaceName: item.workspaceName,
      targetTab: item.targetTab,
      folderId: item.folderId,
      listId: item.listId,
      itemId: item.itemId,
      itemType: item.itemType,
      view: item.view,
      text: item.title,
      detail: item.detail,
    });
  }

  function resolveActionTarget(action: DailyInsightAction): ReferenceRouteTarget {
    return resolveReferenceTargetFromIndex(refIndex, {
      workspaceId: action.workspaceId,
      workspaceName: action.workspaceName,
      targetTab: action.targetTab,
      folderId: action.folderId,
      listId: action.listId,
      itemId: action.itemId,
      itemType: action.itemType,
      view: action.view,
      text: action.action,
      detail: action.reason,
    });
  }

  async function handleDeleteReport(id: string, _cycleKey: string) {
    await deleteDailyInsight(id);
    await reload();
  }

  const latest = reports[0] ?? null;
  const past = reports.slice(1);
  const nextWindow = getDailyInsightsWindow();
  const headlineTarget = latest
    ? resolveReferenceTargetFromIndex(refIndex, {
        ...(latest.headlineRef ?? {}),
        text: latest.headline,
      })
    : null;

  const q = searchQuery.trim().toLowerCase();
  const visibleTakeaways = useMemo(() => {
    if (!latest) return [];
    if (!q) return latest.keyTakeaways;
    return latest.keyTakeaways.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        (i.detail ?? "").toLowerCase().includes(q) ||
        i.workspaceName.toLowerCase().includes(q)
    );
  }, [latest, q]);

  const visibleActions = useMemo(() => {
    if (!latest) return [];
    if (!q) return latest.doRightNow;
    return latest.doRightNow.filter(
      (a) =>
        a.action.toLowerCase().includes(q) ||
        (a.reason ?? "").toLowerCase().includes(q) ||
        a.workspaceName.toLowerCase().includes(q)
    );
  }, [latest, q]);

  const totals = snapshot?.totals;
  const workspacesCount = totals?.workspaces ?? latest?.stats.workspacesAnalyzed ?? 0;
  const openTasksCount = totals?.openTasks ?? latest?.stats.openTasks ?? 0;
  const notesCount = totals?.notes ?? 0;
  const linksCount = totals?.links ?? 0;
  const clipsCount = totals?.clips ?? 0;
  const mediaCount = totals?.media ?? 0;
  const dueTodayCount = totals?.dueTodayReminders ?? latest?.stats.dueTodayReminders ?? 0;
  const overdueCount = totals?.overdueReminders ?? latest?.stats.overdueReminders ?? 0;

  const pageActions: SkeletonMenuItem[] = [
    {
      id: "refresh",
      label: refreshing ? "Analyzing..." : latest ? "Refresh now" : "Generate insights",
      disabled: refreshing,
      onSelect: () => void handleRefresh(),
    },
    ...(past.length > 0
      ? [
          {
            id: "history",
            label: historyOpen ? "Hide past briefings" : `Past briefings (${past.length})`,
            onSelect: () => setHistoryOpen((o) => !o),
          },
        ]
      : []),
    { id: "cancel", label: "Cancel", onSelect: () => {} },
  ];

  const pageSubtitle = latest
    ? `Updated ${new Date(latest.generatedAt).toLocaleString()} · Next 10 AM: ${formatNext10Am(nextWindow.nextUpdateAt)}`
    : `Auto-updates daily at 10:00 AM · Next: ${formatNext10Am(nextWindow.nextUpdateAt)}`;

  return (
    <SectionShell
      sectionName="Daily insights"
      onWorkspaceChanged={reload}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder="Filter insights…"
      pageTitle="Daily insights"
      pageSubtitle={pageSubtitle}
      pageActions={pageActions}
      pencilAriaLabel="Refresh daily insights"
      hasAddFab={false}
      hasBottomBar={false}
    >
      {!online && (
        <div className="insights-banner insights-banner-warn" role="status">
          You are offline. Reconnect to refresh Daily insights with AI.
        </div>
      )}

      {error && (
        <div className="insights-banner insights-banner-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => navigate("/settings?section=ai")}
          >
            {isModelError ? "Choose model" : "Open AI Settings"}
          </button>
        </div>
      )}

      {!loading && (snapshot || latest) && (
        <div className="insights-stats-grid" aria-label="Cross-workspace snapshot metrics">
          <button
            type="button"
            className="insights-stat-card insights-stat-button insights-stat-link clickable"
            aria-label={`Workspaces: ${workspacesCount}. Open workspace switcher`}
            onClick={() => void openReference({ action: "open_workspaces" })}
          >
            <span className="insights-stat-label">Workspaces</span>
            <span className="insights-stat-foot">
              <strong className="insights-stat-value">{workspacesCount}</strong>
              <span className="insights-stat-arrow" aria-hidden="true">→</span>
            </span>
          </button>
          <button
            type="button"
            className="insights-stat-card insights-stat-button insights-stat-link clickable"
            aria-label={`Open tasks: ${openTasksCount}. Open all tasks across workspaces in Global`}
            onClick={() => void openInGlobalWorkspace("/home?tab=TaskFlow&view=all")}
          >
            <span className="insights-stat-label">Open tasks</span>
            <span className="insights-stat-foot">
              <strong className="insights-stat-value">{openTasksCount}</strong>
              <span className="insights-stat-arrow" aria-hidden="true">→</span>
            </span>
          </button>
          <button
            type="button"
            className="insights-stat-card insights-stat-button insights-stat-link clickable"
            aria-label={`Notes: ${notesCount}. Open all notes across workspaces in Global`}
            onClick={() => void openInGlobalWorkspace("/home?tab=Notes&browse=1")}
          >
            <span className="insights-stat-label">Notes</span>
            <span className="insights-stat-foot">
              <strong className="insights-stat-value">{notesCount}</strong>
              <span className="insights-stat-arrow" aria-hidden="true">→</span>
            </span>
          </button>
          <button
            type="button"
            className="insights-stat-card insights-stat-button insights-stat-link clickable"
            aria-label={`Links: ${linksCount}. Open all links across workspaces in Global`}
            onClick={() => void openInGlobalWorkspace("/home?tab=Links&view=all")}
          >
            <span className="insights-stat-label">Links</span>
            <span className="insights-stat-foot">
              <strong className="insights-stat-value">{linksCount}</strong>
              <span className="insights-stat-arrow" aria-hidden="true">→</span>
            </span>
          </button>
          <button
            type="button"
            className="insights-stat-card insights-stat-button insights-stat-link clickable"
            aria-label={`Clipboard: ${clipsCount}. Open all clipboard items across workspaces in Global`}
            onClick={() => void openInGlobalWorkspace("/home?tab=Clipboard&view=all")}
          >
            <span className="insights-stat-label">Clipboard</span>
            <span className="insights-stat-foot">
              <strong className="insights-stat-value">{clipsCount}</strong>
              <span className="insights-stat-arrow" aria-hidden="true">→</span>
            </span>
          </button>
          <button
            type="button"
            className="insights-stat-card insights-stat-button insights-stat-link clickable"
            aria-label={`Media: ${mediaCount}. Open all media across workspaces in Global`}
            onClick={() => void openInGlobalWorkspace("/home?tab=Media&view=all")}
          >
            <span className="insights-stat-label">Media</span>
            <span className="insights-stat-foot">
              <strong className="insights-stat-value">{mediaCount}</strong>
              <span className="insights-stat-arrow" aria-hidden="true">→</span>
            </span>
          </button>
          <button
            type="button"
            className="insights-stat-card insights-stat-button insights-stat-link clickable"
            aria-label={`Reminders today: ${dueTodayCount}. Go to Today reminders in Global`}
            onClick={() => void openInGlobalWorkspace("/home?tab=TaskFlow&view=today")}
          >
            <span className="insights-stat-label">Reminders today</span>
            <span className="insights-stat-foot">
              <strong className="insights-stat-value">{dueTodayCount}</strong>
              <span className="insights-stat-arrow" aria-hidden="true">→</span>
            </span>
          </button>
          <button
            type="button"
            className="insights-stat-card insights-stat-button insights-stat-link clickable"
            aria-label={`Overdue reminders: ${overdueCount}. Go to Overdue reminders in Global`}
            onClick={() => void openInGlobalWorkspace("/home?tab=TaskFlow&view=overdue")}
          >
            <span className="insights-stat-label">Overdue reminders</span>
            <span className="insights-stat-foot">
              <strong className="insights-stat-value">{overdueCount}</strong>
              <span className="insights-stat-arrow" aria-hidden="true">→</span>
            </span>
          </button>
        </div>
      )}

      {loading ? (
        <p className="empty-state">Loading daily insights...</p>
      ) : !latest ? (
        <div className="insights-empty">
          <p className="tl-empty">
            No briefing generated for today yet. Use the pencil menu or tap below for a cross-workspace summary.
          </p>
          <button
            type="button"
            className="btn-primary clickable"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
          >
            {refreshing ? "Analyzing workspaces..." : "Generate daily insights"}
          </button>
        </div>
      ) : (
        <div className="sk-cards-stack">
          <SkeletonCard
            highlighted
            title={latest.headline}
            subtitle="Today's focus"
            onPress={headlineTarget ? () => void openReference(headlineTarget) : undefined}
          />

          <div className="sk-cards-stack" role="region" aria-label="Key takeaways">
            <div className="sk-group-header">
              <span>Key takeaways</span>
              <span>{visibleTakeaways.length}</span>
            </div>
            {visibleTakeaways.length === 0 ? (
              <p className="empty-state">
                {q ? "No takeaways match your filter." : "No takeaways returned for this briefing."}
              </p>
            ) : (
              visibleTakeaways.map((item, idx) => {
                const target = resolveTakeawayTarget(item);
                const meta = [item.workspaceName, item.detail].filter(Boolean).join(" · ");
                return (
                  <SkeletonCard
                    key={`${item.title}-${idx}`}
                    title={item.title}
                    subtitle={meta || undefined}
                    onPress={() => void openReference(target)}
                  />
                );
              })
            )}
          </div>

          <div className="sk-cards-stack" role="region" aria-label="What to do right now">
            <div className="sk-group-header">
              <span>What to do right now</span>
              <span>{visibleActions.length}</span>
            </div>
            {visibleActions.length === 0 ? (
              <p className="empty-state">
                {q ? "No actions match your filter." : "No immediate action items suggested."}
              </p>
            ) : (
              visibleActions.map((act, idx) => {
                const target = resolveActionTarget(act);
                const meta = [
                  urgencyLabel(act.urgency),
                  act.workspaceName,
                  target.targetTab ?? act.targetTab,
                  act.reason,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <SkeletonCard
                    key={`${act.action}-${idx}`}
                    title={act.action}
                    subtitle={meta || undefined}
                    onPress={() => void openReference(target)}
                  />
                );
              })
            )}
          </div>

          <div className="sk-group-header">
            <span>
              Cycle {latest.cycleKey} · {latest.provider} / {latest.model}
            </span>
          </div>

          {historyOpen && past.length > 0 && (
            <div className="sk-cards-stack" role="region" aria-label="Past daily briefings">
              <div className="sk-group-header">
                <span>Past briefings</span>
                <span>{past.length}</span>
              </div>
              {past.map((rep) => (
                <SkeletonCard
                  key={rep.id}
                  title={rep.cycleKey}
                  subtitle={`${new Date(rep.generatedAt).toLocaleString()} · ${rep.headline}`}
                  menuTriggerMode="dots"
                  menuAriaLabel={`Briefing ${rep.cycleKey} actions`}
                  menuItems={[
                    {
                      id: "delete",
                      label: "Delete",
                      danger: true,
                      onSelect: () => void handleDeleteReport(rep.id, rep.cycleKey),
                    },
                    { id: "cancel", label: "Cancel", onSelect: () => {} },
                  ]}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </SectionShell>
  );
}

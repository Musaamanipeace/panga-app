import { useCallback, useEffect, useRef, useState } from "react";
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
import ReferenceText from "../ReferenceText";
import { confirmDelete, showToast } from "../ui";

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
  const [reports, setReports] = useState<DailyInsightReport[]>([]);
  const [refIndex, setRefIndex] = useState<ReferenceIndex | null>(null);
  const [snapshot, setSnapshot] = useState<GlobalWorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));
  const activeWorkspaceId = getActiveWorkspaceId();

  const reload = useCallback(async () => {
    try {
      const [list, index, globalSnap] = await Promise.all([
        listDailyInsights(),
        loadReferenceIndex(),
        collectGlobalWorkspaceSnapshot(),
      ]);
      setReports(list);
      setRefIndex(index);
      setSnapshot(globalSnap);
    } finally {
      setLoading(false);
    }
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
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "insights" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-insights-updated", onUpdate);
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-insights-updated", onUpdate);
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("panga-context-action", onContextAction);
    };
  }, [reload]);

  async function handleRefresh() {
    setError(null);
    setRefreshing(true);
    try {
      await generateDailyInsights();
      await reload();
      showToast("Daily insights updated.", "success");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not generate daily insights.";
      setError(msg);
      showToast(msg, "error");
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

  async function handleDeleteReport(id: string, cycleKey: string) {
    const ok = await confirmDelete({ kind: "daily briefing", name: cycleKey });
    if (!ok) return;
    await deleteDailyInsight(id);
    await reload();
    showToast("Briefing removed.", "info");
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

  const totals = snapshot?.totals;
  const workspacesCount = totals?.workspaces ?? latest?.stats.workspacesAnalyzed ?? 0;
  const openTasksCount = totals?.openTasks ?? latest?.stats.openTasks ?? 0;
  const notesCount = totals?.notes ?? 0;
  const linksCount = totals?.links ?? 0;
  const clipsCount = totals?.clips ?? 0;
  const mediaCount = totals?.media ?? 0;
  const dueTodayCount = totals?.dueTodayReminders ?? latest?.stats.dueTodayReminders ?? 0;
  const overdueCount = totals?.overdueReminders ?? latest?.stats.overdueReminders ?? 0;

  return (
    <div className="insights-tab">
      <div className="tl-pane-head">
        <div className="insights-title-block">
          <h2>Daily insights</h2>
          <p className="insights-subtitle">
            {latest
              ? `Updated ${new Date(latest.generatedAt).toLocaleString()} · Next 10 AM update: ${formatNext10Am(nextWindow.nextUpdateAt)}`
              : `Auto-updates daily at 10:00 AM across all workspaces · Next: ${formatNext10Am(nextWindow.nextUpdateAt)}`}
          </p>
        </div>
        <div className="tl-head-actions">
          <button
            type="button"
            className="btn-primary btn-small clickable"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
          >
            {refreshing ? "Analyzing..." : latest ? "Refresh now" : "Generate insights"}
          </button>
        </div>
      </div>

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
            onClick={() => navigate("/settings")}
          >
            Open AI Settings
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
            aria-label={`Open tasks: ${openTasksCount}. Open all tasks across workspaces in Main (Global)`}
            onClick={() => void openInGlobalWorkspace("/home?tab=Task+lists&view=all")}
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
            aria-label={`Notes: ${notesCount}. Open all notes across workspaces in Main (Global)`}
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
            aria-label={`Links: ${linksCount}. Open all links across workspaces in Main (Global)`}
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
            aria-label={`Clipboard: ${clipsCount}. Open all clipboard items across workspaces in Main (Global)`}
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
            aria-label={`Media: ${mediaCount}. Open all media across workspaces in Main (Global)`}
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
            aria-label={`Reminders today: ${dueTodayCount}. Go to Today reminders in Main (Global)`}
            onClick={() => void openInGlobalWorkspace("/home?tab=Reminders&view=today")}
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
            aria-label={`Overdue reminders: ${overdueCount}. Go to Overdue reminders in Main (Global)`}
            onClick={() => void openInGlobalWorkspace("/home?tab=Reminders&view=overdue")}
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
        <p className="tl-empty">Loading daily insights...</p>
      ) : !latest ? (
        <div className="insights-empty">
          <p className="tl-empty">
            No briefing generated for today yet. Generate a cross-workspace summary to get key takeaways and concrete next actions.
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
        <>

          <section className="insights-headline" aria-label="Daily focus">
            <div className="insights-row-head">
              <span className="insights-kicker">Today's focus</span>
              {headlineTarget && (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => void openReference(headlineTarget)}
                >
                  Open
                </button>
              )}
            </div>
            <p className="insights-headline-text">
              <ReferenceText
                text={latest.headline}
                index={refIndex}
                activeWorkspaceId={activeWorkspaceId}
                onOpenReference={openReference}
              />
            </p>
          </section>

          <section className="insights-section" aria-label="Key takeaways">
            <h3 className="insights-section-title">Key takeaways</h3>
            {latest.keyTakeaways.length === 0 ? (
              <p className="tl-empty">No takeaways returned for this briefing.</p>
            ) : (
              <ul className="insights-list">
                {latest.keyTakeaways.map((item, idx) => {
                  const target = resolveTakeawayTarget(item);
                  return (
                    <li key={`${item.title}-${idx}`} className="insights-row insights-action-row">
                      <div className="insights-row-main">
                        <div className="insights-row-head">
                          <strong className="insights-row-title">
                            <ReferenceText
                              text={item.title}
                              index={refIndex}
                              activeWorkspaceId={target.workspaceId ?? activeWorkspaceId}
                              onOpenReference={openReference}
                            />
                          </strong>
                          <span className="insights-meta-label">{item.workspaceName}</span>
                        </div>
                        {item.detail && (
                          <p className="insights-row-detail">
                            <ReferenceText
                              text={item.detail}
                              index={refIndex}
                              activeWorkspaceId={target.workspaceId ?? activeWorkspaceId}
                              onOpenReference={openReference}
                            />
                          </p>
                        )}
                      </div>
                      <div className="insights-row-actions">
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          aria-label={`Open ${item.title}`}
                          onClick={() => void openReference(target)}
                        >
                          Open
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="insights-section" aria-label="What to do right now">
            <h3 className="insights-section-title">What to do right now</h3>
            {latest.doRightNow.length === 0 ? (
              <p className="tl-empty">No immediate action items suggested.</p>
            ) : (
              <ul className="insights-list">
                {latest.doRightNow.map((act, idx) => {
                  const target = resolveActionTarget(act);
                  return (
                    <li key={`${act.action}-${idx}`} className="insights-row insights-action-row">
                      <div className="insights-row-main">
                        <div className="insights-row-head">
                          <span className={`insights-urgency insights-urgency-${act.urgency}`}>
                            {urgencyLabel(act.urgency)}
                          </span>
                          <span className="insights-meta-label">
                            {act.workspaceName} · {target.targetTab ?? act.targetTab}
                          </span>
                        </div>
                        <strong className="insights-row-title">
                          <ReferenceText
                            text={act.action}
                            index={refIndex}
                            activeWorkspaceId={target.workspaceId ?? activeWorkspaceId}
                            onOpenReference={openReference}
                          />
                        </strong>
                        {act.reason && (
                          <p className="insights-row-detail">
                            <ReferenceText
                              text={act.reason}
                              index={refIndex}
                              activeWorkspaceId={target.workspaceId ?? activeWorkspaceId}
                              onOpenReference={openReference}
                            />
                          </p>
                        )}
                      </div>
                      <div className="insights-row-actions">
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          aria-label={`Open ${act.action}`}
                          onClick={() => void openReference(target)}
                        >
                          Open
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <div className="insights-footer-row">
            <span className="insights-meta-quiet">
              Cycle {latest.cycleKey} · {latest.provider} / {latest.model}
            </span>
            {past.length > 0 && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((o) => !o)}
              >
                {historyOpen ? "Hide past briefings" : `Past briefings (${past.length})`}
              </button>
            )}
          </div>

          {historyOpen && past.length > 0 && (
            <section className="insights-section" aria-label="Past daily briefings">
              <ul className="insights-list">
                {past.map((rep) => (
                  <li key={rep.id} className="insights-row insights-action-row">
                    <div className="insights-row-main">
                      <div className="insights-row-head">
                        <strong className="insights-row-title">{rep.cycleKey}</strong>
                        <span className="insights-meta-label">
                          {new Date(rep.generatedAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="insights-row-detail">{rep.headline}</p>
                    </div>
                    <div className="insights-row-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-small tl-danger clickable"
                        onClick={() => void handleDeleteReport(rep.id, rep.cycleKey)}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

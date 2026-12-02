import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  deleteDailyInsight,
  generateDailyInsights,
  getDailyInsightsWindow,
  listDailyInsights,
} from "../../data/dailyInsights";
import type { DailyInsightAction, DailyInsightReport } from "../../data/db";
import { getActiveWorkspaceId, switchWorkspace } from "../../data/workspaces";
import { homeTabRoute } from "../../shortcuts";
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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));

  const reload = useCallback(async () => {
    try {
      const list = await listDailyInsights();
      setReports(list);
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
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-insights-updated", onUpdate);
      window.removeEventListener("panga-data-updated", onUpdate);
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

  async function handleOpenAction(action: DailyInsightAction) {
    if (action.workspaceId && action.workspaceId !== getActiveWorkspaceId()) {
      await switchWorkspace(action.workspaceId);
    }
    navigate(homeTabRoute(action.targetTab));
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
          <div className="insights-stats-grid" aria-label="Cross-workspace snapshot metrics">
            <div className="insights-stat-card">
              <span className="insights-stat-label">Workspaces</span>
              <strong className="insights-stat-value">{latest.stats.workspacesAnalyzed}</strong>
            </div>
            <div className="insights-stat-card">
              <span className="insights-stat-label">Open tasks</span>
              <strong className="insights-stat-value">{latest.stats.openTasks}</strong>
            </div>
            <div className="insights-stat-card">
              <span className="insights-stat-label">Reminders today</span>
              <strong className="insights-stat-value">{latest.stats.dueTodayReminders}</strong>
            </div>
            <div className="insights-stat-card">
              <span className="insights-stat-label">Overdue reminders</span>
              <strong className="insights-stat-value">{latest.stats.overdueReminders}</strong>
            </div>
          </div>

          <section className="insights-headline" aria-label="Daily focus">
            <span className="insights-kicker">Today's focus</span>
            <p className="insights-headline-text">{latest.headline}</p>
          </section>

          <section className="insights-section" aria-label="Key takeaways">
            <h3 className="insights-section-title">Key takeaways</h3>
            {latest.keyTakeaways.length === 0 ? (
              <p className="tl-empty">No takeaways returned for this briefing.</p>
            ) : (
              <ul className="insights-list">
                {latest.keyTakeaways.map((item, idx) => (
                  <li key={`${item.title}-${idx}`} className="insights-row">
                    <div className="insights-row-main">
                      <div className="insights-row-head">
                        <strong className="insights-row-title">{item.title}</strong>
                        <span className="insights-meta-label">{item.workspaceName}</span>
                      </div>
                      {item.detail && <p className="insights-row-detail">{item.detail}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="insights-section" aria-label="What to do right now">
            <h3 className="insights-section-title">What to do right now</h3>
            {latest.doRightNow.length === 0 ? (
              <p className="tl-empty">No immediate action items suggested.</p>
            ) : (
              <ul className="insights-list">
                {latest.doRightNow.map((act, idx) => (
                  <li key={`${act.action}-${idx}`} className="insights-row insights-action-row">
                    <div className="insights-row-main">
                      <div className="insights-row-head">
                        <span className={`insights-urgency insights-urgency-${act.urgency}`}>
                          {urgencyLabel(act.urgency)}
                        </span>
                        <span className="insights-meta-label">
                          {act.workspaceName} · {act.targetTab}
                        </span>
                      </div>
                      <strong className="insights-row-title">{act.action}</strong>
                      {act.reason && <p className="insights-row-detail">{act.reason}</p>}
                    </div>
                    <div className="insights-row-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => void handleOpenAction(act)}
                      >
                        Open
                      </button>
                    </div>
                  </li>
                ))}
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

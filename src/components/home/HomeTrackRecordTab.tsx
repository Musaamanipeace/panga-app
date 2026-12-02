import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { DailyInsightAction } from "../../data/db";
import {
  buildTrackRecord,
  runTrackRecordAiCheck,
  toggleTaskInWorkspace,
  type TrackRecordAiAudit,
  type TrackRecordPeriod,
  type TrackRecordReport,
} from "../../data/trackRecord";
import {
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listWorkspaces,
  switchWorkspace,
  type WorkspaceInfo,
} from "../../data/workspaces";
import { homeTabRoute } from "../../shortcuts";
import { showToast } from "../ui";

const PERIODS: Array<{ id: TrackRecordPeriod; label: string }> = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "all", label: "All time" },
];

export default function HomeTrackRecordTab() {
  const navigate = useNavigate();
  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>(() => listWorkspaces());
  const [workspaceFilter, setWorkspaceFilter] = useState<string>("__all__");
  const [period, setPeriod] = useState<TrackRecordPeriod>("all");
  const [search, setSearch] = useState("");
  const [report, setReport] = useState<TrackRecordReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [aiAudit, setAiAudit] = useState<TrackRecordAiAudit | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setWorkspaces(listWorkspaces());
    try {
      const next = await buildTrackRecord({
        workspaceId: workspaceFilter,
        period,
        query: search,
      });
      setReport(next);
    } finally {
      setLoading(false);
    }
  }, [workspaceFilter, period, search]);

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "ai_check") {
      if (!report) {
        showToast("Calculating track record… try again in a moment.", "info");
        return;
      }
      if (!aiLoading) void handleRunAiCheck();
      return;
    }
    if (action === "cycle_period") {
      const idx = PERIODS.findIndex((p) => p.id === period);
      const next = PERIODS[(idx + 1) % PERIODS.length];
      setPeriod(next.id);
      showToast(`Track record window: ${next.label}`, "info");
    }
  };

  useEffect(() => {
    void reload();
    const onUpdate = () => void reload();
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "track_record" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener("panga-insights-updated", onUpdate);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener("panga-insights-updated", onUpdate);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("panga-context-action", onContextAction);
    };
  }, [reload]);

  async function handleToggleTask(workspaceId: string, taskId: string, reopen: boolean) {
    setBusyTaskId(taskId);
    try {
      await toggleTaskInWorkspace(workspaceId, taskId);
      await reload();
      showToast(reopen ? "Task reopened." : "Task completed.", "success");
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Could not update task.", "error");
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleOpenWorkspaceList(workspaceId: string, listId?: string) {
    if (workspaceId && workspaceId !== getActiveWorkspaceId()) {
      await switchWorkspace(workspaceId);
    }
    navigate(listId ? `/home?list=${encodeURIComponent(listId)}` : "/home");
  }

  async function handleOpenInsightAction(action: DailyInsightAction) {
    if (action.workspaceId && action.workspaceId !== getActiveWorkspaceId()) {
      await switchWorkspace(action.workspaceId);
    }
    navigate(homeTabRoute(action.targetTab));
  }

  async function handleRunAiCheck() {
    if (!report) return;
    setAiError(null);
    setAiLoading(true);
    try {
      const audit = await runTrackRecordAiCheck(report);
      setAiAudit(audit);
      showToast("AI track record check complete.", "success");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not run AI track record check.";
      setAiError(msg);
      showToast(msg, "error");
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <div className="track-record-tab">
      <div className="tl-pane-head">
        <div className="insights-title-block">
          <h2>Track record</h2>
          <p className="insights-subtitle">
            Progress and daily suggestions verified against completed tasks across workspaces
          </p>
        </div>
        <div className="tl-head-actions">
          <select
            aria-label="Filter by workspace"
            value={workspaceFilter}
            onChange={(e) => {
              setWorkspaceFilter(e.target.value);
              setAiAudit(null);
            }}
          >
            <option value="__all__">All workspaces</option>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {formatWorkspaceLabel(w, workspaces)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-primary btn-small clickable"
            onClick={() => void handleRunAiCheck()}
            disabled={aiLoading || !report}
          >
            {aiLoading ? "Checking..." : "AI check"}
          </button>
        </div>
      </div>

      <div className="tr-controls-row">
        <div className="rem-view-tabs" role="tablist" aria-label="Completed tasks window">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={period === p.id}
              className={`rem-view-tab clickable ${period === p.id ? "rem-view-tab-active" : ""}`}
              onClick={() => setPeriod(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {aiError && (
        <div className="insights-banner insights-banner-error" role="alert">
          <span>{aiError}</span>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => navigate("/settings")}
          >
            Open AI Settings
          </button>
        </div>
      )}

      {aiAudit && (
        <section className="insights-headline tr-audit-card" aria-label="AI track record audit">
          <div className="insights-row-head">
            <span className="insights-kicker">AI track record check</span>
            <span className="insights-meta-quiet">
              {aiAudit.provider} / {aiAudit.model}
            </span>
          </div>
          <p className="insights-headline-text">{aiAudit.verdict}</p>
          <div className="tr-audit-columns">
            {aiAudit.wins.length > 0 && (
              <div>
                <strong className="tr-audit-heading">Verified wins</strong>
                <ul className="tr-compact-list">
                  {aiAudit.wins.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
            {aiAudit.gaps.length > 0 && (
              <div>
                <strong className="tr-audit-heading">Unfinished gaps</strong>
                <ul className="tr-compact-list">
                  {aiAudit.gaps.map((g, i) => (
                    <li key={i}>{g}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {aiAudit.nextMove && (
            <p className="insights-row-detail">
              <strong>Next move:</strong> {aiAudit.nextMove}
            </p>
          )}
        </section>
      )}

      {loading || !report ? (
        <p className="tl-empty">Calculating track record...</p>
      ) : (
        <>
          <div className="insights-stats-grid" aria-label="Completion metrics">
            <div className="insights-stat-card">
              <span className="insights-stat-label">Completed</span>
              <strong className="insights-stat-value">
                {report.summary.completedTasks} / {report.summary.totalTasks}
              </strong>
            </div>
            <div className="insights-stat-card">
              <span className="insights-stat-label">Completion rate</span>
              <strong className="insights-stat-value">{report.summary.completionRate}%</strong>
            </div>
            <div className="insights-stat-card">
              <span className="insights-stat-label">Streak</span>
              <strong className="insights-stat-value">{report.summary.currentStreakDays}d</strong>
            </div>
            <div className="insights-stat-card">
              <span className="insights-stat-label">Overdue</span>
              <strong className="insights-stat-value">{report.summary.overdueActive}</strong>
            </div>
          </div>

          {report.insightChecks.length > 0 && (
            <section className="insights-section" aria-label="Daily insights check against completed tasks">
              <h3 className="insights-section-title">
                Check against Daily Insights {report.insightCycleKey ? `(${report.insightCycleKey})` : ""}
              </h3>
              <ul className="insights-list">
                {report.insightChecks.map((check, idx) => (
                  <li key={`${check.action.action}-${idx}`} className="insights-row insights-action-row">
                    <div className="insights-row-main">
                      <div className="insights-row-head">
                        <span
                          className={`tr-status ${
                            check.status === "completed" ? "tr-status-done" : "tr-status-open"
                          }`}
                        >
                          {check.status === "completed" ? "Completed" : "Still open"}
                        </span>
                        <span className="insights-meta-label">{check.action.workspaceName}</span>
                      </div>
                      <strong className="insights-row-title">{check.action.action}</strong>
                      {check.matchedTaskTitle && (
                        <p className="insights-row-detail">
                          Matched completed task: "{check.matchedTaskTitle}"
                          {check.matchedWorkspaceName ? ` in ${check.matchedWorkspaceName}` : ""}
                        </p>
                      )}
                    </div>
                    <div className="insights-row-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => void handleOpenInsightAction(check.action)}
                      >
                        Open
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {workspaceFilter === "__all__" && report.workspaceBreakdown.length > 0 && (
            <section className="insights-section" aria-label="Workspace completion breakdown">
              <h3 className="insights-section-title">Workspaces</h3>
              <ul className="insights-list">
                {report.workspaceBreakdown.map((ws) => (
                  <li key={ws.workspaceId} className="insights-row insights-action-row">
                    <div className="insights-row-main">
                      <div className="insights-row-head">
                        <strong className="insights-row-title">{ws.workspaceName}</strong>
                        <span className="insights-meta-label tr-nums">
                          {ws.completedTasks}/{ws.totalTasks} ({ws.completionRate}%)
                          {ws.overdueActive > 0 ? ` · ${ws.overdueActive} overdue` : ""}
                        </span>
                      </div>
                      <div className="tr-progress-track" aria-hidden="true">
                        <div className="tr-progress-fill" style={{ width: `${ws.completionRate}%` }} />
                      </div>
                    </div>
                    <div className="insights-row-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => setWorkspaceFilter(ws.workspaceId)}
                      >
                        Filter
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {report.listChecks.length > 0 && (
            <section className="insights-section" aria-label="Task list completion checks">
              <h3 className="insights-section-title">Task lists</h3>
              <ul className="insights-list">
                {report.listChecks.map((lc) => (
                  <li key={`${lc.workspaceId}:${lc.listId || "inbox"}`} className="insights-row insights-action-row">
                    <div className="insights-row-main">
                      <div className="insights-row-head">
                        <strong className="insights-row-title">{lc.listTitle}</strong>
                        <span className="insights-meta-label tr-nums">
                          {lc.workspaceName} · {lc.completedTasks}/{lc.totalTasks} ({lc.completionRate}%)
                          {lc.stalled ? " · Stalled" : ""}
                        </span>
                      </div>
                      <div className="tr-progress-track" aria-hidden="true">
                        <div className="tr-progress-fill" style={{ width: `${lc.completionRate}%` }} />
                      </div>
                    </div>
                    <div className="insights-row-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => void handleOpenWorkspaceList(lc.workspaceId, lc.listId)}
                      >
                        Open list
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {report.openOverdueTasks.length > 0 && (
            <section className="insights-section" aria-label="Overdue tasks still open">
              <h3 className="insights-section-title">Overdue tasks still open</h3>
              <ul className="insights-list">
                {report.openOverdueTasks.slice(0, 10).map((item) => (
                  <li key={`${item.workspaceId}:${item.task.id}`} className="insights-row insights-action-row">
                    <div className="insights-row-main">
                      <strong className="insights-row-title">{item.task.title}</strong>
                      <p className="insights-row-detail">
                        {item.workspaceName} · {item.listTitle}
                        {item.task.dueDate ? ` · Due ${new Date(item.task.dueDate).toLocaleDateString()}` : ""}
                      </p>
                    </div>
                    <div className="insights-row-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={busyTaskId === item.task.id}
                        onClick={() => void handleToggleTask(item.workspaceId, item.task.id, false)}
                      >
                        Tick off
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="insights-section" aria-label="Completed tasks log">
            <div className="tr-log-head">
              <h3 className="insights-section-title">Completed tasks ({report.completedLog.length})</h3>
              <input
                type="search"
                className="tr-search-input"
                placeholder="Search completed tasks..."
                aria-label="Search completed tasks"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            {report.completedLog.length === 0 ? (
              <p className="tl-empty">
                No completed tasks match this workspace and time window yet.
              </p>
            ) : (
              <ul className="insights-list">
                {report.completedLog.map((entry) => (
                  <li key={`${entry.workspaceId}:${entry.task.id}`} className="insights-row insights-action-row">
                    <div className="insights-row-main">
                      <strong className="insights-row-title">{entry.task.title}</strong>
                      <p className="insights-row-detail tr-nums">
                        {entry.workspaceName} · {entry.listTitle} · Completed{" "}
                        {new Date(entry.completedAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="insights-row-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={busyTaskId === entry.task.id}
                        onClick={() => void handleToggleTask(entry.workspaceId, entry.task.id, true)}
                      >
                        Reopen
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() =>
                          void handleOpenWorkspaceList(entry.workspaceId, entry.task.listId ?? undefined)
                        }
                      >
                        Open
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

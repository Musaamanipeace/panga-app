import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { DailyInsightAction } from "../../data/db";
import {
  loadReferenceIndex,
  navigateToReference,
  resolveReferenceTargetFromIndex,
  type ReferenceIndex,
  type ReferenceRouteTarget,
} from "../../data/referenceRoutes";
import { collectGlobalActivityLog, type GlobalActivityEntry } from "../../data/globalWorkspace";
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
  type WorkspaceInfo,
} from "../../data/workspaces";
import ReferenceText from "../ReferenceText";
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
  const [activityLog, setActivityLog] = useState<GlobalActivityEntry[]>([]);
  const [refIndex, setRefIndex] = useState<ReferenceIndex | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [aiAudit, setAiAudit] = useState<TrackRecordAiAudit | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const overdueSectionRef = useRef<HTMLElement>(null);
  const completedSectionRef = useRef<HTMLElement>(null);
  const listChecksSectionRef = useRef<HTMLElement>(null);
  const workspaceSectionRef = useRef<HTMLElement>(null);
  const activeWorkspaceId = getActiveWorkspaceId();

  const reload = useCallback(async () => {
    setWorkspaces(listWorkspaces());
    try {
      const [next, index, history] = await Promise.all([
        buildTrackRecord({
          workspaceId: workspaceFilter,
          period,
          query: search,
        }),
        loadReferenceIndex(),
        collectGlobalActivityLog(100, workspaceFilter),
      ]);
      setReport(next);
      setRefIndex(index);
      setActivityLog(history);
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

  function scrollSectionIntoView(el: HTMLElement | null | undefined) {
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  async function openReference(target: ReferenceRouteTarget) {
    if (target.missingItemLabel) {
      showToast("Opening parent section — the referenced item was moved or removed.", "info");
    }
    await navigateToReference(target, navigate);
  }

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

  async function handleOpenWorkspaceList(workspaceId: string, listId?: string, taskId?: string) {
    await openReference({
      workspaceId,
      targetTab: "Task lists",
      listId: listId || null,
      taskId: taskId || null,
    });
  }

  async function handleOpenInsightAction(action: DailyInsightAction, matchedTaskTitle?: string | null) {
    const resolved = resolveReferenceTargetFromIndex(refIndex, {
      workspaceId: action.workspaceId,
      workspaceName: action.workspaceName,
      targetTab: action.targetTab,
      folderId: action.folderId,
      listId: action.listId,
      itemId: action.itemId,
      itemType: action.itemType,
      view: action.view,
      text: matchedTaskTitle || action.action,
      detail: action.reason,
    });
    await openReference(resolved);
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

  const scopedAuditWsId = workspaceFilter !== "__all__" ? workspaceFilter : activeWorkspaceId;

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
          <p className="insights-headline-text">
            <ReferenceText
              text={aiAudit.verdict}
              index={refIndex}
              activeWorkspaceId={scopedAuditWsId}
              onOpenReference={openReference}
            />
          </p>
          <div className="tr-audit-columns">
            {aiAudit.wins.length > 0 && (
              <div>
                <strong className="tr-audit-heading">Verified wins</strong>
                <ul className="tr-compact-list">
                  {aiAudit.wins.map((w, i) => (
                    <li key={i}>
                      <ReferenceText
                        text={w}
                        index={refIndex}
                        activeWorkspaceId={scopedAuditWsId}
                        onOpenReference={openReference}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {aiAudit.gaps.length > 0 && (
              <div>
                <strong className="tr-audit-heading">Unfinished gaps</strong>
                <ul className="tr-compact-list">
                  {aiAudit.gaps.map((g, i) => (
                    <li key={i}>
                      <ReferenceText
                        text={g}
                        index={refIndex}
                        activeWorkspaceId={scopedAuditWsId}
                        onOpenReference={openReference}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {aiAudit.nextMove && (
            <p className="insights-row-detail">
              <strong>Next move:</strong>{" "}
              <ReferenceText
                text={aiAudit.nextMove}
                index={refIndex}
                activeWorkspaceId={scopedAuditWsId}
                onOpenReference={openReference}
              />
            </p>
          )}
        </section>
      )}

      {loading || !report ? (
        <p className="tl-empty">Calculating track record...</p>
      ) : (
        <>
          <div className="insights-stats-grid" aria-label="Completion metrics">
            <button
              type="button"
              className="insights-stat-card insights-stat-button clickable"
              aria-label={`Completed ${report.summary.completedTasks} of ${report.summary.totalTasks} tasks. Jump to Completed tasks`}
              onClick={() => scrollSectionIntoView(completedSectionRef.current)}
            >
              <span className="insights-stat-head">
                <span className="insights-stat-label">Completed</span>
                <span className="insights-stat-arrow" aria-hidden="true">→</span>
              </span>
              <strong className="insights-stat-value">
                {report.summary.completedTasks} / {report.summary.totalTasks}
              </strong>
            </button>
            <button
              type="button"
              className="insights-stat-card insights-stat-button clickable"
              aria-label={`Completion rate ${report.summary.completionRate}%. Jump to Task lists or Workspaces breakdown`}
              onClick={() =>
                scrollSectionIntoView(
                  listChecksSectionRef.current ?? workspaceSectionRef.current ?? completedSectionRef.current
                )
              }
            >
              <span className="insights-stat-head">
                <span className="insights-stat-label">Completion rate</span>
                <span className="insights-stat-arrow" aria-hidden="true">→</span>
              </span>
              <strong className="insights-stat-value">{report.summary.completionRate}%</strong>
            </button>
            <button
              type="button"
              className="insights-stat-card insights-stat-button clickable"
              aria-label={`Streak ${report.summary.currentStreakDays} days. Show today's completions`}
              onClick={() => {
                setPeriod("today");
                scrollSectionIntoView(completedSectionRef.current);
              }}
            >
              <span className="insights-stat-head">
                <span className="insights-stat-label">Streak</span>
                <span className="insights-stat-arrow" aria-hidden="true">→</span>
              </span>
              <strong className="insights-stat-value">{report.summary.currentStreakDays}d</strong>
            </button>
            <button
              type="button"
              className="insights-stat-card insights-stat-button clickable"
              aria-label={`Overdue tasks: ${report.summary.overdueActive}. Jump to overdue items`}
              onClick={() => {
                if (report.openOverdueTasks.length > 0) {
                  scrollSectionIntoView(overdueSectionRef.current);
                } else {
                  void openReference({ targetTab: "Reminders", view: "overdue" });
                }
              }}
            >
              <span className="insights-stat-head">
                <span className="insights-stat-label">Overdue</span>
                <span className="insights-stat-arrow" aria-hidden="true">→</span>
              </span>
              <strong className="insights-stat-value">{report.summary.overdueActive}</strong>
            </button>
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
                        onClick={() => void handleOpenInsightAction(check.action, check.matchedTaskTitle)}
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
            <section
              ref={workspaceSectionRef}
              className="insights-section"
              aria-label="Workspace completion breakdown"
            >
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
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        aria-label={`Open ${ws.workspaceName}`}
                        onClick={() => void handleOpenWorkspaceList(ws.workspaceId)}
                      >
                        Open
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {report.listChecks.length > 0 && (
            <section
              ref={listChecksSectionRef}
              className="insights-section"
              aria-label="Task list completion checks"
            >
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
            <section
              ref={overdueSectionRef}
              className="insights-section"
              aria-label="Overdue tasks still open"
            >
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
                        onClick={() =>
                          void handleOpenWorkspaceList(
                            item.workspaceId,
                            item.task.listId ?? undefined,
                            item.task.id
                          )
                        }
                      >
                        Open
                      </button>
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

          <section
            ref={completedSectionRef}
            className="insights-section"
            aria-label="Completed tasks log"
          >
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
                          void handleOpenWorkspaceList(
                            entry.workspaceId,
                            entry.task.listId ?? undefined,
                            entry.task.id
                          )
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

          <section className="insights-section" aria-label="Workspace history">
            <h3 className="insights-section-title">Workspace history</h3>
            {(() => {
              const q = search.trim().toLowerCase();
              const filteredHistory = activityLog.filter(({ entry, workspaceLabel }) => {
                if (!q) return true;
                return (
                  entry.description.toLowerCase().includes(q) ||
                  entry.entityType.toLowerCase().includes(q) ||
                  workspaceLabel.toLowerCase().includes(q)
                );
              });
              if (filteredHistory.length === 0) {
                return (
                  <p className="tl-empty">
                    No activity recorded for this workspace filter yet.
                  </p>
                );
              }
              return (
                <ul className="insights-list">
                  {filteredHistory.slice(0, 60).map(({ entry, workspaceId: wsId, workspaceLabel }) => (
                    <li key={`${wsId}:${entry.id}`} className="insights-row insights-action-row">
                      <div className="insights-row-main">
                        <strong className="insights-row-title">{entry.description}</strong>
                        <p className="insights-row-detail tr-nums">
                          {workspaceLabel} · {entry.entityType} · {new Date(entry.timestamp).toLocaleString()}
                        </p>
                      </div>
                      <div className="insights-row-actions">
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          onClick={() => {
                            const resolved = resolveReferenceTargetFromIndex(refIndex, {
                              workspaceId: wsId,
                              workspaceName: workspaceLabel,
                              itemId: entry.entityId ?? null,
                              text: entry.description,
                            });
                            void openReference(resolved);
                          }}
                        >
                          Open
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              );
            })()}
          </section>
        </>
      )}
    </div>
  );
}

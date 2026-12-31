import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { DailyInsightAction } from "../../data/db";
import {
  loadReferenceIndex,
  navigateToReference,
  resolveReferenceTargetFromIndex,
  type ReferenceIndex,
  type ReferenceRouteTarget,
} from "../../data/referenceRoutes";
import {
  collectGlobalActivityLog,
  deleteTaskInWorkspace,
  updateTaskInWorkspace,
  type GlobalActivityEntry,
} from "../../data/globalWorkspace";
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
import ReferenceText from "../ReferenceText";
import { MoveMultipleWorkspacesModal, canMoveAcrossWorkspaces } from "../MoveToWorkspaceButton";
import { copyToClipboard, showErrorToast, showToast } from "../ui";
import { reportUserError } from "../../utils/userMessages";
import { withHistory } from "../../data/history";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";
import {
  BottomNavBar,
  BottomPanel,
  BulkActionBar,
  IconCheckCircle,
  IconOverview,
  SectionShell,
  SkeletonCard,
  useMultiSelect,
  type BulkActionItem,
  type SkeletonMenuItem,
} from "../skeleton";
import { buildRefToken, descriptorForHomeTabRoute, useRouteReference } from "../../data/routeLinkExtractor";
import { ModelNotFoundError } from "../../ai/providers";

const PERIODS: Array<{ id: TrackRecordPeriod; label: string }> = [
  { id: "today", label: "Today" },
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "all", label: "All time" },
];

export default function HomeTrackRecordTab({
  initialView,
}: {
  initialView?: string | null;
} = {}) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<"overview" | "completed">(() =>
    initialView === "completed" ? "completed" : "overview"
  );
  useEffect(() => {
    if (initialView === "completed") setTab("completed");
    else if (initialView === "overview") setTab("overview");
  }, [initialView]);
  useRouteReference(
    "home:track-record",
    tab === "completed"
      ? descriptorForHomeTabRoute("TrackRecordCompleted")
      : descriptorForHomeTabRoute("Track record"),
    2
  );
  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>(() => listWorkspaces());
  const [workspaceFilter, setWorkspaceFilter] = useState<string>("__all__");
  const [period, setPeriod] = useState<TrackRecordPeriod>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [report, setReport] = useState<TrackRecordReport | null>(null);
  const [activityLog, setActivityLog] = useState<GlobalActivityEntry[]>([]);
  const [refIndex, setRefIndex] = useState<ReferenceIndex | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [aiAudit, setAiAudit] = useState<TrackRecordAiAudit | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiModelError, setAiModelError] = useState(false);
  const {
    selectMode,
    selectedKeys,
    enterSelectMode,
    exitSelectMode,
    toggleKey,
    selectAllKeys,
    clearSelection,
    isSelected,
  } = useMultiSelect();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMoveWsOpen, setBulkMoveWsOpen] = useState(false);

  const overdueSectionRef = useRef<HTMLDivElement>(null);
  const listChecksSectionRef = useRef<HTMLDivElement>(null);
  const workspaceSectionRef = useRef<HTMLDivElement>(null);
  const activeWorkspaceId = getActiveWorkspaceId();

  const reload = useCallback(async () => {
    setWorkspaces(listWorkspaces());
    try {
      const [next, index, history] = await Promise.all([
        buildTrackRecord({
          workspaceId: workspaceFilter,
          period,
          query: searchQuery,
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
  }, [workspaceFilter, period, searchQuery]);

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
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["tasks", "taskLists", "reminders", "dailyInsights"] })) {
        void reload();
      }
    };
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "track_record" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-insights-updated", onUpdate);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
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
      showErrorToast(err, { action: "update that task", area: "storage", scope: "TrackRecord.toggleTask" });
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleOpenWorkspaceList(workspaceId: string, listId?: string, taskId?: string) {
    await openReference({
      workspaceId,
      targetTab: "TaskFlow",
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
    setAiModelError(false);
    setAiLoading(true);
    try {
      const audit = await runTrackRecordAiCheck(report);
      setAiAudit(audit);
      showToast("AI track record check complete.", "success");
    } catch (err: unknown) {
      const msg = reportUserError(err, { action: "run the AI track record check", area: "ai", scope: "TrackRecord.aiCheck" });
      setAiModelError(err instanceof ModelNotFoundError);
      setAiError(msg);
      showToast(msg, "error", 5200);
    } finally {
      setAiLoading(false);
    }
  }

  const scopedAuditWsId = workspaceFilter !== "__all__" ? workspaceFilter : activeWorkspaceId;
  const periodLabel = PERIODS.find((p) => p.id === period)?.label ?? "All time";
  const wsFilterLabel =
    workspaceFilter === "__all__"
      ? "All workspaces"
      : formatWorkspaceLabel(
          workspaces.find((w) => w.id === workspaceFilter) ?? { id: workspaceFilter, name: workspaceFilter },
          workspaces
        );

  const renderedOverdueTasks = useMemo(
    () => (report?.openOverdueTasks ?? []).slice(0, 10),
    [report]
  );

  const { visibleSelectKeys, visibleTaskMap } = useMemo(() => {
    const keys: string[] = [];
    const map = new Map<
      string,
      { workspaceId: string; taskId: string; title: string; completed: boolean }
    >();
    const source =
      tab === "overview"
        ? renderedOverdueTasks.map((item) => ({
            workspaceId: item.workspaceId,
            taskId: item.task.id,
            title: item.task.title,
            completed: item.task.completed,
          }))
        : (report?.completedLog ?? []).map((entry) => ({
            workspaceId: entry.workspaceId,
            taskId: entry.task.id,
            title: entry.task.title,
            completed: entry.task.completed,
          }));
    for (const row of source) {
      const key = `tr-task::${row.workspaceId}::${row.taskId}`;
      keys.push(key);
      map.set(key, row);
    }
    return { visibleSelectKeys: keys, visibleTaskMap: map };
  }, [tab, renderedOverdueTasks, report]);

  const selectedTasks = useMemo(
    () =>
      Array.from(selectedKeys)
        .map((k) => visibleTaskMap.get(k))
        .filter(
          (row): row is { workspaceId: string; taskId: string; title: string; completed: boolean } =>
            Boolean(row)
        ),
    [selectedKeys, visibleTaskMap]
  );

  const selectedVisibleCount = selectedTasks.length;
  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  useEffect(() => {
    exitSelectMode();
  }, [tab, workspaceFilter, period, exitSelectMode]);

  async function handleBulkDeleteTasks() {
    if (selectedTasks.length === 0 || bulkBusy) return;
    const count = selectedTasks.length;
    setBulkBusy(true);
    try {
      await withHistory(`delete ${count} ${count === 1 ? "task" : "tasks"}`, async () => {
        for (const row of selectedTasks) {
          await deleteTaskInWorkspace(row.workspaceId, row.taskId);
        }
      });
      exitSelectMode();
      await reload();
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkSetCompleted(completed: boolean) {
    if (selectedTasks.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const timestamp = Date.now();
      for (const row of selectedTasks) {
        await updateTaskInWorkspace(row.workspaceId, row.taskId, {
          completed,
          status: completed ? "completed" : "active",
          completedAt: completed ? timestamp : null,
        });
      }
      const count = selectedTasks.length;
      exitSelectMode();
      await reload();
      showToast(
        completed
          ? `Completed ${count} ${count === 1 ? "task" : "tasks"}`
          : `Reopened ${count} ${count === 1 ? "task" : "tasks"}`,
        "success"
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkCopyTasks() {
    if (selectedTasks.length === 0) return;
    const text = selectedTasks.map((t) => t.title).filter(Boolean).join("\n");
    if (text) await copyToClipboard(text);
  }

  const pageActions: SkeletonMenuItem[] = [
    {
      id: "select-mode",
      label: selectMode ? "Done selecting" : "Select",
      disabled: visibleSelectKeys.length === 0 && !selectMode,
      onSelect: () => (selectMode ? exitSelectMode() : enterSelectMode()),
    },
    {
      id: "ai-check",
      label: aiLoading ? "Checking..." : "AI check",
      disabled: aiLoading || !report,
      onSelect: () => void handleRunAiCheck(),
    },
    {
      id: "filters",
      label: "Filter workspace & window",
      onSelect: () => setFiltersOpen(true),
    },
    { id: "cancel", label: "Cancel", onSelect: () => {} },
  ];

  const q = searchQuery.trim().toLowerCase();
  const filteredHistory = useMemo(() => {
    if (!q) return activityLog;
    return activityLog.filter(
      ({ entry, workspaceLabel }) =>
        entry.description.toLowerCase().includes(q) ||
        entry.entityType.toLowerCase().includes(q) ||
        workspaceLabel.toLowerCase().includes(q)
    );
  }, [activityLog, q]);

  const canMoveWs = canMoveAcrossWorkspaces();
  const toggleTargetCompleted = tab === "overview";
  const bulkPrimaryActions: BulkActionItem[] = canMoveWs
    ? [
        {
          id: "move-ws",
          label: "Move",
          onSelect: () => setBulkMoveWsOpen(true),
        },
        {
          id: "delete",
          label: "Delete",
          danger: true,
          onSelect: handleBulkDeleteTasks,
        },
      ]
    : [
        {
          id: "toggle-complete",
          label: toggleTargetCompleted ? "Mark done" : "Reopen",
          onSelect: () => handleBulkSetCompleted(toggleTargetCompleted),
        },
        {
          id: "delete",
          label: "Delete",
          danger: true,
          onSelect: handleBulkDeleteTasks,
        },
      ];

  const bulkMoreActions: BulkActionItem[] = [
    ...(canMoveWs
      ? [
          {
            id: "toggle-complete",
            label: toggleTargetCompleted ? "Mark done" : "Reopen",
            onSelect: () => handleBulkSetCompleted(toggleTargetCompleted),
          },
        ]
      : []),
    {
      id: "copy",
      label: "Copy titles",
      onSelect: handleBulkCopyTasks,
    },
  ];

  return (
    <>
      <SectionShell
        sectionName="Track record"
        onWorkspaceChanged={async () => {
          exitSelectMode();
          await reload();
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Filter track record…"
        pageTitle="Track record"
        pageSubtitle={`${wsFilterLabel} · ${periodLabel}`}
        pageActions={pageActions}
        pencilAriaLabel="Track record options"
        hasAddFab={false}
        hasBottomBar
        viewBar={
          <BottomNavBar
            ariaLabel="Track record views"
            items={[
              (() => {
                const d = descriptorForHomeTabRoute("Track record");
                return {
                  id: "overview",
                  label: "Overview",
                  icon: <IconOverview />,
                  active: tab === "overview",
                  onClick: () => setTab("overview"),
                  extractToken: d.token,
                  extractLabel: d.label,
                  extractRoute: d.route,
                };
              })(),
              (() => {
                const d = descriptorForHomeTabRoute("TrackRecordCompleted");
                return {
                  id: "completed",
                  label: "Completed",
                  icon: <IconCheckCircle />,
                  active: tab === "completed",
                  onClick: () => setTab("completed"),
                  extractToken: d.token,
                  extractLabel: d.label,
                  extractRoute: d.route,
                };
              })(),
            ]}
          />
        }
      >
        {aiError && (
          <div className="insights-banner insights-banner-error" role="alert">
            <span>{aiError}</span>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => navigate("/settings?section=ai")}
            >
              {aiModelError ? "Choose model" : "Open AI Settings"}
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
          <p className="empty-state">Calculating track record...</p>
        ) : tab === "overview" ? (
          <div className="sk-cards-stack">
            <div className="insights-stats-grid" aria-label="Completion metrics">
              <button
                type="button"
                className="insights-stat-card insights-stat-button clickable"
                aria-label={`Completed ${report.summary.completedTasks} of ${report.summary.totalTasks} tasks. Jump to Completed tasks`}
                onClick={() => setTab("completed")}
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
                aria-label={`Completion rate ${report.summary.completionRate}%. Jump to TaskFlow or Workspaces breakdown`}
                onClick={() =>
                  scrollSectionIntoView(listChecksSectionRef.current ?? workspaceSectionRef.current)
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
                  setTab("completed");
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
                    void openReference({ targetTab: "TaskFlow", itemType: "reminder", view: "overdue" });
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
              <div
                className="sk-cards-stack"
                role="region"
                aria-label="Daily insights check against completed tasks"
              >
                <div className="sk-group-header">
                  <span>
                    Daily Insights check {report.insightCycleKey ? `(${report.insightCycleKey})` : ""}
                  </span>
                  <span>{report.insightChecks.length}</span>
                </div>
                {report.insightChecks.map((check, idx) => {
                  const meta = [
                    check.status === "completed" ? "Completed" : "Still open",
                    check.action.workspaceName,
                    check.matchedTaskTitle ? `Matched: "${check.matchedTaskTitle}"` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <SkeletonCard
                      key={`${check.action.action}-${idx}`}
                      title={check.action.action}
                      subtitle={meta}
                      onPress={() => void handleOpenInsightAction(check.action, check.matchedTaskTitle)}
                    />
                  );
                })}
              </div>
            )}

            {workspaceFilter === "__all__" && report.workspaceBreakdown.length > 0 && (
              <div
                ref={workspaceSectionRef}
                className="sk-cards-stack"
                role="region"
                aria-label="Workspace completion breakdown"
              >
                <div className="sk-group-header">
                  <span>Workspaces</span>
                  <span>{report.workspaceBreakdown.length}</span>
                </div>
                {report.workspaceBreakdown.map((ws) => (
                  <SkeletonCard
                    key={ws.workspaceId}
                    title={
                      <button
                        type="button"
                        className="sk-group-ws-link clickable"
                        aria-label={`Open ${ws.workspaceName} workspace`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void switchWorkspace(ws.workspaceId);
                        }}
                      >
                        {ws.workspaceName}
                      </button>
                    }
                    subtitle={`${ws.completedTasks}/${ws.totalTasks} (${ws.completionRate}%)${ws.overdueActive > 0 ? ` · ${ws.overdueActive} overdue` : ""}`}
                    menuTriggerMode="card"
                    menuAriaLabel={`Actions for ${ws.workspaceName}`}
                    menuItems={[
                      {
                        id: "open",
                        label: "Open tasks",
                        onSelect: () => void handleOpenWorkspaceList(ws.workspaceId),
                      },
                      {
                        id: "filter",
                        label: "Filter by workspace",
                        onSelect: () => setWorkspaceFilter(ws.workspaceId),
                      },
                      { id: "cancel", label: "Cancel", onSelect: () => {} },
                    ]}
                  />
                ))}
              </div>
            )}

            {report.listChecks.length > 0 && (
              <div
                ref={listChecksSectionRef}
                className="sk-cards-stack"
                role="region"
                aria-label="Task list completion checks"
              >
                <div className="sk-group-header">
                  <span>Task lists</span>
                  <span>{report.listChecks.length}</span>
                </div>
                {report.listChecks.map((lc) => {
                  const tabDesc = descriptorForHomeTabRoute("TaskFlow");
                  return (
                    <SkeletonCard
                      key={`${lc.workspaceId}:${lc.listId || "inbox"}`}
                      title={lc.listTitle}
                      subtitle={`${lc.workspaceName} · ${lc.completedTasks}/${lc.totalTasks} (${lc.completionRate}%)${lc.stalled ? " · Stalled" : ""}`}
                      onPress={() => void handleOpenWorkspaceList(lc.workspaceId, lc.listId)}
                      extractToken={
                        lc.listId ? buildRefToken("task_list", lc.listId, lc.listTitle) : tabDesc.token
                      }
                      extractLabel={lc.listTitle}
                      extractRoute={
                        lc.listId
                          ? `/home?tab=TaskFlow&list=${encodeURIComponent(lc.listId)}`
                          : tabDesc.route
                      }
                    />
                  );
                })}
              </div>
            )}

            {report.openOverdueTasks.length > 0 && (
              <div
                ref={overdueSectionRef}
                className="sk-cards-stack"
                role="region"
                aria-label="Overdue tasks still open"
              >
                <div className="sk-group-header">
                  <span className="sk-meta-overdue">Overdue tasks still open</span>
                  <span>{report.openOverdueTasks.length}</span>
                </div>
                {renderedOverdueTasks.map((item) => {
                  const selectKey = `tr-task::${item.workspaceId}::${item.task.id}`;
                  return (
                    <SkeletonCard
                      key={`${item.workspaceId}:${item.task.id}`}
                      selectable={selectMode}
                      selected={isSelected(selectKey)}
                      selectAriaLabel={`Select ${item.task.title}`}
                      onToggleSelect={() => toggleKey(selectKey)}
                      title={item.task.title}
                      subtitle={`${item.workspaceName} · ${item.listTitle}${item.task.dueDate ? ` · Due ${new Date(item.task.dueDate).toLocaleDateString()}` : ""}`}
                      onCopy={() => void copyToClipboard(item.task.title)}
                      copyAriaLabel={`Copy ${item.task.title}`}
                      extractToken={buildRefToken("task", item.task.id, item.task.title)}
                      extractLabel={item.task.title}
                      extractRoute={`/home?tab=TaskFlow&task=${encodeURIComponent(item.task.id)}`}
                      menuTriggerMode="card"
                      menuAriaLabel={`Actions for ${item.task.title}`}
                      menuItems={[
                        {
                          id: "select-multiple",
                          label: "Select multiple",
                          onSelect: () => enterSelectMode(selectKey),
                        },
                        {
                          id: "open",
                          label: "Open",
                          onSelect: () =>
                            void handleOpenWorkspaceList(
                              item.workspaceId,
                              item.task.listId ?? undefined,
                              item.task.id
                            ),
                        },
                        {
                          id: "tick",
                          label: "Tick off",
                          disabled: busyTaskId === item.task.id,
                          onSelect: () => void handleToggleTask(item.workspaceId, item.task.id, false),
                        },
                        { id: "cancel", label: "Cancel", onSelect: () => {} },
                      ]}
                    />
                  );
                })}
              </div>
            )}

            <div className="sk-cards-stack" role="region" aria-label="Workspace history">
              <div className="sk-group-header">
                <span>Workspace history</span>
                <span>{filteredHistory.length}</span>
              </div>
              {filteredHistory.length === 0 ? (
                <p className="empty-state">No activity recorded for this workspace filter yet.</p>
              ) : (
                filteredHistory.slice(0, 60).map(({ entry, workspaceId: wsId, workspaceLabel }) => (
                  <SkeletonCard
                    key={`${wsId}:${entry.id}`}
                    title={entry.description}
                    subtitle={`${workspaceLabel} · ${entry.entityType} · ${new Date(entry.timestamp).toLocaleString()}`}
                    onPress={() => {
                      const resolved = resolveReferenceTargetFromIndex(refIndex, {
                        workspaceId: wsId,
                        workspaceName: workspaceLabel,
                        itemId: entry.entityId ?? null,
                        text: entry.description,
                      });
                      void openReference(resolved);
                    }}
                  />
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="sk-cards-stack" role="region" aria-label="Completed tasks log">
            <div className="sk-group-header">
              <span>Completed tasks</span>
              <span>{report.completedLog.length}</span>
            </div>
            {report.completedLog.length === 0 ? (
              <p className="empty-state">
                No completed tasks match this workspace and time window yet.
              </p>
            ) : (
              report.completedLog.map((entry) => {
                const selectKey = `tr-task::${entry.workspaceId}::${entry.task.id}`;
                return (
                  <SkeletonCard
                    key={`${entry.workspaceId}:${entry.task.id}`}
                    selectable={selectMode}
                    selected={isSelected(selectKey)}
                    selectAriaLabel={`Select ${entry.task.title}`}
                    onToggleSelect={() => toggleKey(selectKey)}
                    title={entry.task.title}
                    subtitle={`${entry.workspaceName} · ${entry.listTitle} · Completed ${new Date(entry.completedAt).toLocaleString()}`}
                    onCopy={() => void copyToClipboard(entry.task.title)}
                    copyAriaLabel={`Copy ${entry.task.title}`}
                    extractToken={buildRefToken("task", entry.task.id, entry.task.title)}
                    extractLabel={entry.task.title}
                    extractRoute={`/home?tab=TaskFlow&task=${encodeURIComponent(entry.task.id)}`}
                    menuTriggerMode="card"
                    menuAriaLabel={`Actions for ${entry.task.title}`}
                    menuItems={[
                      {
                        id: "select-multiple",
                        label: "Select multiple",
                        onSelect: () => enterSelectMode(selectKey),
                      },
                      {
                        id: "open",
                        label: "Open",
                        onSelect: () =>
                          void handleOpenWorkspaceList(
                            entry.workspaceId,
                            entry.task.listId ?? undefined,
                            entry.task.id
                          ),
                      },
                      {
                        id: "reopen",
                        label: "Reopen",
                        disabled: busyTaskId === entry.task.id,
                        onSelect: () => void handleToggleTask(entry.workspaceId, entry.task.id, true),
                      },
                      { id: "cancel", label: "Cancel", onSelect: () => {} },
                    ]}
                  />
                );
              })
            )}
          </div>
        )}
      </SectionShell>

      <BottomPanel
        open={filtersOpen}
        title="Filter track record"
        onClose={() => setFiltersOpen(false)}
      >
        <div className="sk-cards-stack">
          <div>
            <label htmlFor="tr-workspace-filter" className="sk-field-label">
              Workspace
            </label>
            <select
              id="tr-workspace-filter"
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
          </div>

          <div>
            <span className="sk-field-label">Time window</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {PERIODS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={period === p.id}
                  className={`chip clickable${period === p.id ? " chip-active" : ""}`}
                  onClick={() => setPeriod(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="panel-foot-row">
            <button
              type="button"
              className="btn-primary btn-small clickable"
              onClick={() => setFiltersOpen(false)}
            >
              Done
            </button>
          </div>
        </div>
      </BottomPanel>
      <BulkActionBar
        open={selectMode}
        selectedCount={selectedVisibleCount}
        totalVisibleCount={visibleSelectKeys.length}
        allSelected={allVisibleSelected}
        hasBottomBar
        busy={bulkBusy}
        onToggleSelectAll={() =>
          allVisibleSelected ? clearSelection() : selectAllKeys(visibleSelectKeys)
        }
        onDone={exitSelectMode}
        primaryActions={bulkPrimaryActions}
        moreActions={bulkMoreActions}
      />

      <MoveMultipleWorkspacesModal
        open={bulkMoveWsOpen}
        kind="task"
        items={selectedTasks.map((t) => ({ id: t.taskId, sourceWorkspaceId: t.workspaceId }))}
        itemTypeLabel="tasks"
        onMoved={async () => {
          setBulkMoveWsOpen(false);
          exitSelectMode();
          await reload();
        }}
        onClose={() => setBulkMoveWsOpen(false)}
      />
    </>
  );
}

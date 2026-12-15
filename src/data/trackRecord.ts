// src/data/trackRecord.ts
// Cross-workspace execution tracker that verifies progress and daily suggestions
// against actually completed tasks across every workspace.

import { chatCompletion } from "../ai/chat";
import { getLatestDailyInsight, toLocalDateKey } from "./dailyInsights";
import {
  isTaskArchived,
  isTaskListArchived,
  readWorkspaceTablesForSearch,
  toggleTaskCompletionInWorkspace,
  type DailyInsightAction,
  type Task,
} from "./db";
import { startOfLocalDay } from "./reminders";
import { findConfiguredAIProvider, getAIApiKey, getAIProvider } from "./settings";
import { formatWorkspaceLabel, listWorkspaces } from "./workspaceState";

export type TrackRecordPeriod = "today" | "7d" | "30d" | "all";

export interface TrackRecordCompletedEntry {
  task: Task;
  workspaceId: string;
  workspaceName: string;
  listTitle: string;
  completedAt: number;
}

export interface TrackRecordWorkspaceStat {
  workspaceId: string;
  workspaceName: string;
  totalTasks: number;
  completedTasks: number;
  activeTasks: number;
  overdueActive: number;
  completionRate: number;
  lastCompletedAt: number | null;
}

export interface TrackRecordListCheck {
  workspaceId: string;
  workspaceName: string;
  listId: string;
  listTitle: string;
  totalTasks: number;
  completedTasks: number;
  activeTasks: number;
  completionRate: number;
  lastCompletedAt: number | null;
  stalled: boolean;
}

export interface TrackRecordInsightCheck {
  action: DailyInsightAction;
  status: "completed" | "open";
  matchedTaskTitle: string | null;
  matchedWorkspaceName: string | null;
  matchedCompletedAt: number | null;
}

export interface TrackRecordSummary {
  totalTasks: number;
  completedTasks: number;
  activeTasks: number;
  overdueActive: number;
  completionRate: number;
  completedToday: number;
  completedThisWeek: number;
  currentStreakDays: number;
}

export interface TrackRecordReport {
  summary: TrackRecordSummary;
  workspaceBreakdown: TrackRecordWorkspaceStat[];
  listChecks: TrackRecordListCheck[];
  completedLog: TrackRecordCompletedEntry[];
  openOverdueTasks: Array<{
    task: Task;
    workspaceId: string;
    workspaceName: string;
    listTitle: string;
  }>;
  insightChecks: TrackRecordInsightCheck[];
  insightCycleKey: string | null;
}

export interface TrackRecordAiAudit {
  verdict: string;
  wins: string[];
  gaps: string[];
  nextMove: string;
  provider: string;
  model: string;
}

export function effectiveCompletedAt(task: Pick<Task, "completedAt" | "updatedAt" | "createdAt">): number {
  return task.completedAt ?? task.updatedAt ?? task.createdAt;
}

/**
 * Consecutive local calendar days with >= 1 completed task.
 * Counts backwards from today (or yesterday if today hasn't had a completion yet).
 */
export function computeCompletionStreak(completedTimestamps: number[], nowMs = Date.now()): number {
  if (completedTimestamps.length === 0) return 0;
  const days = new Set(completedTimestamps.map((ts) => toLocalDateKey(ts)));
  const cursor = new Date(startOfLocalDay(nowMs));
  if (!days.has(toLocalDateKey(cursor.getTime()))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!days.has(toLocalDateKey(cursor.getTime()))) {
      return 0;
    }
  }
  let streak = 0;
  while (days.has(toLocalDateKey(cursor.getTime()))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

function matchesSuggestionToTask(action: DailyInsightAction, entry: TrackRecordCompletedEntry): boolean {
  const titleLower = entry.task.title.toLowerCase();
  const actionLower = action.action.toLowerCase();
  if (titleLower.includes(actionLower) || actionLower.includes(titleLower)) return true;

  const actionTokens = new Set(tokenize(action.action));
  const taskTokens = tokenize(entry.task.title);
  if (actionTokens.size === 0 || taskTokens.length === 0) return false;

  let overlap = 0;
  for (const tok of taskTokens) {
    if (actionTokens.has(tok)) overlap++;
  }
  const minRequired = Math.min(2, Math.max(1, Math.min(actionTokens.size, taskTokens.length)));
  const sameWorkspaceBonus =
    action.workspaceId && action.workspaceId === entry.workspaceId ? 0 : 1;
  return overlap >= minRequired + sameWorkspaceBonus;
}

function periodCutoff(period: TrackRecordPeriod, nowMs: number): number {
  const todayStart = startOfLocalDay(nowMs);
  if (period === "today") return todayStart;
  if (period === "7d") return todayStart - 6 * 24 * 60 * 60 * 1000;
  if (period === "30d") return todayStart - 29 * 24 * 60 * 60 * 1000;
  return 0;
}

export async function buildTrackRecord(options?: {
  workspaceId?: string;
  period?: TrackRecordPeriod;
  query?: string;
  nowMs?: number;
}): Promise<TrackRecordReport> {
  const nowMs = options?.nowMs ?? Date.now();
  const workspaceFilter = options?.workspaceId && options.workspaceId !== "__all__" ? options.workspaceId : null;
  const period: TrackRecordPeriod = options?.period ?? "all";
  const q = (options?.query ?? "").trim().toLowerCase();

  const allWorkspaces = listWorkspaces();
  const [datasets, latestInsight] = await Promise.all([
    Promise.all(
      allWorkspaces.map(async (w) => ({
        workspace: w,
        label: formatWorkspaceLabel(w, allWorkspaces),
        tables: await readWorkspaceTablesForSearch(w.id),
      }))
    ),
    getLatestDailyInsight(),
  ]);

  const todayStart = startOfLocalDay(nowMs);
  const weekCutoff = todayStart - 6 * 24 * 60 * 60 * 1000;
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

  const workspaceBreakdown: TrackRecordWorkspaceStat[] = [];
  const allListChecks: TrackRecordListCheck[] = [];
  const allCompletedEntries: TrackRecordCompletedEntry[] = [];
  const openOverdueTasks: TrackRecordReport["openOverdueTasks"] = [];

  for (const { workspace, label, tables } of datasets) {
    const archivedListIds = new Set(tables.taskLists.filter(isTaskListArchived).map((l) => l.id));
    const listTitleById = new Map(tables.taskLists.map((l) => [l.id, l.title]));
    let wsTotal = 0;
    let wsDone = 0;
    let wsActive = 0;
    let wsOverdue = 0;
    let wsLastCompleted: number | null = null;

    const listStatsMap = new Map<
      string,
      { listTitle: string; total: number; done: number; active: number; lastCompletedAt: number | null }
    >();
    for (const tl of tables.taskLists) {
      if (isTaskListArchived(tl)) continue;
      listStatsMap.set(tl.id, {
        listTitle: tl.title,
        total: 0,
        done: 0,
        active: 0,
        lastCompletedAt: null,
      });
    }

    for (const t of tables.tasks) {
      const archived = isTaskArchived(t, archivedListIds);
      // Open/incomplete archived tasks stay out of active, stalled, and overdue totals;
      // completed archived tasks still count toward the finished record.
      if (!t.completed && archived) continue;

      wsTotal++;
      const listId = t.listId ?? "__inbox__";
      const listTitle = t.listId ? listTitleById.get(t.listId) ?? "Task list" : "Inbox";
      const listArchived = Boolean(t.listId && archivedListIds.has(t.listId));
      if (!listArchived && !listStatsMap.has(listId)) {
        listStatsMap.set(listId, {
          listTitle,
          total: 0,
          done: 0,
          active: 0,
          lastCompletedAt: null,
        });
      }
      const ls = !listArchived ? listStatsMap.get(listId) : undefined;
      if (ls) ls.total++;

      if (t.completed) {
        wsDone++;
        if (ls) ls.done++;
        const doneAt = effectiveCompletedAt(t);
        if (wsLastCompleted === null || doneAt > wsLastCompleted) wsLastCompleted = doneAt;
        if (ls && (ls.lastCompletedAt === null || doneAt > ls.lastCompletedAt)) ls.lastCompletedAt = doneAt;
        allCompletedEntries.push({
          task: t,
          workspaceId: workspace.id,
          workspaceName: label,
          listTitle,
          completedAt: doneAt,
        });
      } else {
        wsActive++;
        if (ls) ls.active++;
        if (t.dueDate && t.dueDate < todayStart) {
          wsOverdue++;
          if (!workspaceFilter || workspace.id === workspaceFilter) {
            openOverdueTasks.push({
              task: t,
              workspaceId: workspace.id,
              workspaceName: label,
              listTitle,
            });
          }
        }
      }
    }

    workspaceBreakdown.push({
      workspaceId: workspace.id,
      workspaceName: label,
      totalTasks: wsTotal,
      completedTasks: wsDone,
      activeTasks: wsActive,
      overdueActive: wsOverdue,
      completionRate: wsTotal > 0 ? Math.round((wsDone / wsTotal) * 100) : 0,
      lastCompletedAt: wsLastCompleted,
    });

    if (!workspaceFilter || workspace.id === workspaceFilter) {
      for (const [listId, ls] of listStatsMap.entries()) {
        if (ls.total === 0) continue;
        allListChecks.push({
          workspaceId: workspace.id,
          workspaceName: label,
          listId: listId === "__inbox__" ? "" : listId,
          listTitle: ls.listTitle,
          totalTasks: ls.total,
          completedTasks: ls.done,
          activeTasks: ls.active,
          completionRate: Math.round((ls.done / ls.total) * 100),
          lastCompletedAt: ls.lastCompletedAt,
          stalled:
            ls.active > 0 &&
            (ls.lastCompletedAt === null || nowMs - ls.lastCompletedAt > sevenDaysMs),
        });
      }
    }
  }

  const scopedWorkspaces = workspaceFilter
    ? workspaceBreakdown.filter((w) => w.workspaceId === workspaceFilter)
    : workspaceBreakdown;

  const scopedCompletedAll = workspaceFilter
    ? allCompletedEntries.filter((e) => e.workspaceId === workspaceFilter)
    : allCompletedEntries;

  const totalTasks = scopedWorkspaces.reduce((acc, w) => acc + w.totalTasks, 0);
  const completedTasks = scopedWorkspaces.reduce((acc, w) => acc + w.completedTasks, 0);
  const activeTasks = scopedWorkspaces.reduce((acc, w) => acc + w.activeTasks, 0);
  const overdueActive = scopedWorkspaces.reduce((acc, w) => acc + w.overdueActive, 0);
  const completedToday = scopedCompletedAll.filter((e) => e.completedAt >= todayStart).length;
  const completedThisWeek = scopedCompletedAll.filter((e) => e.completedAt >= weekCutoff).length;
  const currentStreakDays = computeCompletionStreak(
    scopedCompletedAll.map((e) => e.completedAt),
    nowMs
  );

  const cutoff = periodCutoff(period, nowMs);
  const completedLog = [...scopedCompletedAll]
    .filter((entry) => entry.completedAt >= cutoff)
    .filter((entry) => {
      if (!q) return true;
      return (
        entry.task.title.toLowerCase().includes(q) ||
        entry.listTitle.toLowerCase().includes(q) ||
        entry.workspaceName.toLowerCase().includes(q) ||
        entry.task.notes.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => b.completedAt - a.completedAt);

  allListChecks.sort((a, b) => b.completedTasks - a.completedTasks || b.activeTasks - a.activeTasks);
  openOverdueTasks.sort((a, b) => (a.task.dueDate ?? 0) - (b.task.dueDate ?? 0));

  const insightChecks: TrackRecordInsightCheck[] = (latestInsight?.doRightNow ?? [])
    .filter((act) => !workspaceFilter || !act.workspaceId || act.workspaceId === workspaceFilter)
    .map((act) => {
      const matched =
        allCompletedEntries
          .filter((entry) => matchesSuggestionToTask(act, entry))
          .sort((a, b) => b.completedAt - a.completedAt)[0] ?? null;
      return {
        action: act,
        status: matched ? "completed" : "open",
        matchedTaskTitle: matched?.task.title ?? null,
        matchedWorkspaceName: matched?.workspaceName ?? null,
        matchedCompletedAt: matched?.completedAt ?? null,
      };
    });

  return {
    summary: {
      totalTasks,
      completedTasks,
      activeTasks,
      overdueActive,
      completionRate: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
      completedToday,
      completedThisWeek,
      currentStreakDays,
    },
    workspaceBreakdown: [...workspaceBreakdown].sort(
      (a, b) => b.completedTasks - a.completedTasks || b.totalTasks - a.totalTasks
    ),
    listChecks: allListChecks,
    completedLog,
    openOverdueTasks,
    insightChecks,
    insightCycleKey: latestInsight?.cycleKey ?? null,
  };
}

async function hasConfiguredByokKey(): Promise<boolean> {
  const active = await getAIProvider();
  if (await getAIApiKey(active)) return true;
  return (await findConfiguredAIProvider()) !== null;
}

function parseAiAuditJson(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("AI response did not return valid JSON.");
  }
  return parsed as Record<string, unknown>;
}

export async function runTrackRecordAiCheck(
  report: TrackRecordReport,
  options?: { background?: boolean }
): Promise<TrackRecordAiAudit> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new Error("You are offline. Connect to the internet to run an AI track record check.");
  }

  const payload = {
    summary: report.summary,
    recentCompletedTasks: report.completedLog.slice(0, 25).map((e) => ({
      title: e.task.title,
      workspace: e.workspaceName,
      list: e.listTitle,
      completedAt: new Date(e.completedAt).toISOString().slice(0, 10),
    })),
    openOverdueTasks: report.openOverdueTasks.slice(0, 20).map((e) => ({
      title: e.task.title,
      workspace: e.workspaceName,
      list: e.listTitle,
      dueDate: e.task.dueDate ? new Date(e.task.dueDate).toISOString().slice(0, 10) : null,
    })),
    dailyInsightFollowThrough: report.insightChecks.map((c) => ({
      suggestion: c.action.action,
      workspace: c.action.workspaceName,
      status: c.status,
      matchedTaskTitle: c.matchedTaskTitle,
    })),
  };

  let rawAudit: Record<string, unknown>;
  let providerLabel = "gemini";
  let modelLabel = "gemini-4-hydrogen";

  if (await hasConfiguredByokKey()) {
    const prompt = [
      "Audit the user's execution track record strictly against their completed tasks, open/overdue tasks, and daily suggestions.",
      "Return strict JSON ONLY with keys:",
      `- "verdict": string (1-2 factual sentences)`,
      `- "wins": string[] (up to 3 concrete wins backed by completed tasks)`,
      `- "gaps": string[] (up to 3 concrete uncompleted or stalled items)`,
      `- "nextMove": string (1 concrete action to tick off next)`,
      "",
      JSON.stringify(payload),
    ].join("\n");

    const res = await chatCompletion([{ role: "user", content: prompt }], {
      system:
        "You are Panga's Track Record reviewer. Output strictly valid JSON with no markdown or extra commentary.",
      task: "track_record",
      background: Boolean(options?.background),
      cacheKey: JSON.stringify(payload),
    });
    rawAudit = parseAiAuditJson(res.text);
    providerLabel = res.provider;
    modelLabel = res.model;
  } else {
    const res = await fetch("/api/insights/track-record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ summary: payload }),
    });
    const contentType = res.headers?.get?.("content-type") ?? "";
    if (contentType && !contentType.includes("application/json")) {
      throw new Error("Add an AI API key in Settings → AI assistant to run the AI Track Record check.");
    }
    if (!res.ok) {
      let message = `Failed to run track record check (${res.status})`;
      try {
        const err = (await res.json()) as { error?: string };
        if (err?.error) message = err.error;
      } catch {
        const txt = await res.text().catch(() => "");
        if (txt && !txt.trimStart().startsWith("<")) message = txt;
      }
      throw new Error(message);
    }
    const data = (await res.json()) as {
      audit?: Record<string, unknown>;
      provider?: string;
      model?: string;
    };
    if (!data.audit || typeof data.audit !== "object") {
      throw new Error("Invalid track record audit payload received from server.");
    }
    rawAudit = data.audit;
    providerLabel = data.provider || "gemini";
    modelLabel = data.model || "gemini-4-hydrogen";
  }

  return {
    verdict: String(rawAudit.verdict ?? "").trim(),
    wins: Array.isArray(rawAudit.wins) ? rawAudit.wins.map((x) => String(x)).filter(Boolean).slice(0, 3) : [],
    gaps: Array.isArray(rawAudit.gaps) ? rawAudit.gaps.map((x) => String(x)).filter(Boolean).slice(0, 3) : [],
    nextMove: String(rawAudit.nextMove ?? "").trim(),
    provider: providerLabel,
    model: modelLabel,
  };
}

export async function toggleTaskInWorkspace(workspaceId: string, taskId: string): Promise<Task | null> {
  return toggleTaskCompletionInWorkspace(workspaceId, taskId);
}

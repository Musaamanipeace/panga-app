// src/data/dailyInsights.ts
// Cross-workspace AI Daily Insights that refresh each day at 10:00 AM local time.

import { chatCompletion } from "../ai/chat";
import { accountDb, ensureAccountDbReady } from "./accountDb";
import {
  isTaskArchived,
  isTaskListArchived,
  notifyLocalDataMutated,
  readWorkspaceTablesForSearch,
  type DailyInsightAction,
  type DailyInsightReport,
  type DailyInsightStats,
  type DailyInsightTakeaway,
} from "./db";
import { isReminderOpen, listReminders, startOfLocalDay, viewOf } from "./reminders";
import { findConfiguredAIProvider, getAIApiKey, getAIProvider } from "./settings";
import { formatWorkspaceLabel, listActiveWorkspaces } from "./workspaceState";

import { normalizeHomeTabId } from "../shortcuts";

export const DAILY_INSIGHTS_HOUR = 10;

const VALID_TABS = new Set([
  "TaskFlow",
  "Task lists",
  "Notes",
  "Lists",
  "Links",
  "Reminders",
  "Clipboard",
  "Media",
  "Daily insights",
  "Track record",
]);

const VALID_ITEM_TYPES = new Set([
  "task",
  "task_list",
  "list",
  "note",
  "link",
  "reminder",
  "media",
  "thought",
]);

const VALID_REMINDER_VIEWS = new Set(["today", "overdue", "upcoming", "all"]);

export interface DailyInsightsWindow {
  cycleKey: string;
  windowStartAt: number;
  nextUpdateAt: number;
}

export function toLocalDateKey(epochMs: number): string {
  const d = new Date(epochMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Computes the active 10:00 AM daily cycle.
 * - From 10:00:00.000 local today onward, the cycle belongs to today (`YYYY-MM-DD`).
 * - Before 10:00:00.000 local today, the cycle still belongs to yesterday until 10:00 AM arrives.
 */
export function getDailyInsightsWindow(nowMs = Date.now()): DailyInsightsWindow {
  const today10 = new Date(nowMs);
  today10.setHours(DAILY_INSIGHTS_HOUR, 0, 0, 0);
  const today10Ms = today10.getTime();

  if (nowMs >= today10Ms) {
    const tomorrow10 = new Date(today10Ms);
    tomorrow10.setDate(tomorrow10.getDate() + 1);
    tomorrow10.setHours(DAILY_INSIGHTS_HOUR, 0, 0, 0);
    return {
      cycleKey: toLocalDateKey(nowMs),
      windowStartAt: today10Ms,
      nextUpdateAt: tomorrow10.getTime(),
    };
  }

  const yesterday10 = new Date(today10Ms);
  yesterday10.setDate(yesterday10.getDate() - 1);
  yesterday10.setHours(DAILY_INSIGHTS_HOUR, 0, 0, 0);
  return {
    cycleKey: toLocalDateKey(yesterday10.getTime()),
    windowStartAt: yesterday10.getTime(),
    nextUpdateAt: today10Ms,
  };
}

export function needsDailyInsightsRefresh(
  latest: DailyInsightReport | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!latest) return true;
  return latest.cycleKey !== getDailyInsightsWindow(nowMs).cycleKey;
}

export interface CrossWorkspaceDigest {
  generatedForTime: string;
  cycleKey: string;
  stats: DailyInsightStats;
  workspaces: Array<{
    id: string;
    name: string;
    openTasksCount: number;
    completedTasksCount: number;
    openTasks: Array<{ id: string; listId: string | null; title: string; listName: string; dueDate: string | null; priority?: "high" | "medium" | "low" | null; overdue: boolean }>;
    recentlyCompleted: Array<{ id: string; listId: string | null; title: string; listName: string }>;
    recentNotes: Array<{ id: string; folderId: string | null; title: string; preview: string }>;
    lists: Array<{ id: string; title: string }>;
    recentThoughts: string[];
    linksCount: number;
    mediaCount: number;
  }>;
  reminders: {
    overdue: Array<{ id: string; folderId: string | null; message: string; when: string; workspaceId?: string }>;
    today: Array<{ id: string; folderId: string | null; message: string; when: string; workspaceId?: string }>;
    upcomingCount: number;
  };
}

export async function collectAllWorkspacesDigest(nowMs = Date.now()): Promise<CrossWorkspaceDigest> {
  const allWorkspaces = listActiveWorkspaces();
  const win = getDailyInsightsWindow(nowMs);
  const todayStart = startOfLocalDay(nowMs);

  const [workspaceRows, openReminders] = await Promise.all([
    Promise.all(
      allWorkspaces.map(async (w) => ({
        workspace: w,
        label: formatWorkspaceLabel(w, allWorkspaces),
        tables: await readWorkspaceTablesForSearch(w.id),
      }))
    ),
    listReminders().then((rows) => rows.filter(isReminderOpen)),
  ]);

  let totalOpenTasks = 0;
  let totalCompletedTasks = 0;
  let totalThoughts = 0;

  const workspaces = workspaceRows.map(({ workspace, label, tables }) => {
    const archivedListIds = new Set(tables.taskLists.filter(isTaskListArchived).map((l) => l.id));
    const listNameById = new Map(tables.taskLists.filter((l) => !isTaskListArchived(l)).map((l) => [l.id, l.title]));
    const visibleTasks = tables.tasks.filter((t) => !isTaskArchived(t, archivedListIds));
    const active = visibleTasks.filter((t) => !t.completed);
    const done = visibleTasks
      .filter((t) => t.completed)
      .sort((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt));

    totalOpenTasks += active.length;
    totalCompletedTasks += done.length;
    totalThoughts += tables.thoughts.length;

    const sortedActive = [...active].sort((a, b) => {
      const ad = a.dueDate ?? Number.MAX_SAFE_INTEGER;
      const bd = b.dueDate ?? Number.MAX_SAFE_INTEGER;
      return ad - bd || b.updatedAt - a.updatedAt;
    });

    const sortedNotes = [...tables.notes].sort((a, b) => b.updatedAt - a.updatedAt);
    const sortedThoughts = [...tables.thoughts]
      .filter((th) => !th.taskId)
      .sort((a, b) => b.createdAt - a.createdAt);

    return {
      id: workspace.id,
      name: label,
      openTasksCount: active.length,
      completedTasksCount: done.length,
      openTasks: sortedActive.slice(0, 12).map((t) => ({
        id: t.id,
        listId: t.listId ?? null,
        title: t.title,
        listName: t.listId ? listNameById.get(t.listId) ?? "Task list" : "Inbox",
        dueDate: t.dueDate ? toLocalDateKey(t.dueDate) : null,
        ...(t.priority ? { priority: t.priority } : {}),
        overdue: Boolean(t.dueDate && t.dueDate < todayStart),
      })),
      recentlyCompleted: done.slice(0, 6).map((t) => ({
        id: t.id,
        listId: t.listId ?? null,
        title: t.title,
        listName: t.listId ? listNameById.get(t.listId) ?? "Task list" : "Inbox",
      })),
      recentNotes: sortedNotes.slice(0, 5).map((n) => ({
        id: n.id,
        folderId: n.folderId ?? null,
        title: n.title,
        preview: n.body.replace(/\s+/g, " ").trim().slice(0, 140),
      })),
      lists: tables.lists.slice(0, 6).map((l) => ({
        id: l.id,
        title: l.title,
      })),
      recentThoughts: sortedThoughts.slice(0, 5).map((th) => th.text.replace(/\s+/g, " ").trim().slice(0, 160)),
      linksCount: tables.links.length,
      mediaCount: tables.mediaItems.length,
    };
  });

  const overdueReminders = openReminders.filter((r) => viewOf(r, nowMs) === "overdue");
  const todayReminders = openReminders.filter((r) => viewOf(r, nowMs) === "today");
  const upcomingReminders = openReminders.filter((r) => viewOf(r, nowMs) === "upcoming");

  return {
    generatedForTime: new Date(nowMs).toLocaleString(),
    cycleKey: win.cycleKey,
    stats: {
      workspacesAnalyzed: workspaces.length,
      openTasks: totalOpenTasks,
      completedTasks: totalCompletedTasks,
      dueTodayReminders: todayReminders.length,
      overdueReminders: overdueReminders.length,
      thoughtsCount: totalThoughts,
    },
    workspaces,
    reminders: {
      overdue: overdueReminders.slice(0, 10).map((r) => ({
        id: r.id,
        folderId: r.folderId ?? null,
        message: r.message,
        when: new Date(r.triggerAt).toLocaleString(),
        workspaceId: r.workspaceId,
      })),
      today: todayReminders.slice(0, 10).map((r) => ({
        id: r.id,
        folderId: r.folderId ?? null,
        message: r.message,
        when: new Date(r.triggerAt).toLocaleString(),
        workspaceId: r.workspaceId,
      })),
      upcomingCount: upcomingReminders.length,
    },
  };
}

function parseJsonPayload(raw: string): Record<string, unknown> {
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

function extractOptionalRefFields(
  obj: Record<string, unknown>,
  workspaces: CrossWorkspaceDigest["workspaces"]
): Partial<DailyInsightTakeaway> {
  const rawWsId = typeof obj.workspaceId === "string" ? obj.workspaceId.trim() : "";
  const rawWsName = typeof obj.workspaceName === "string" ? obj.workspaceName.trim() : "";
  const matchedWs =
    workspaces.find((w) => w.id === rawWsId) ??
    workspaces.find((w) => w.name.toLowerCase() === rawWsName.toLowerCase()) ??
    null;

  const rawTab = typeof obj.targetTab === "string" ? obj.targetTab.trim() : "";
  const targetTab = rawTab && VALID_TABS.has(rawTab) ? (normalizeHomeTabId(rawTab) ?? rawTab) : null;
  const folderId = typeof obj.folderId === "string" && obj.folderId.trim() ? obj.folderId.trim() : null;
  const listId = typeof obj.listId === "string" && obj.listId.trim() ? obj.listId.trim() : null;
  const itemId = typeof obj.itemId === "string" && obj.itemId.trim() ? obj.itemId.trim() : null;
  const rawItemType = typeof obj.itemType === "string" ? obj.itemType.trim().toLowerCase() : "";
  const itemType = VALID_ITEM_TYPES.has(rawItemType)
    ? (rawItemType as DailyInsightTakeaway["itemType"])
    : null;
  const rawView = typeof obj.view === "string" ? obj.view.trim().toLowerCase() : "";
  const view = VALID_REMINDER_VIEWS.has(rawView)
    ? (rawView as DailyInsightTakeaway["view"])
    : null;

  return {
    workspaceId: matchedWs?.id ?? (rawWsId || null),
    ...(targetTab ? { targetTab } : {}),
    ...(folderId ? { folderId } : {}),
    ...(listId ? { listId } : {}),
    ...(itemId ? { itemId } : {}),
    ...(itemType ? { itemType } : {}),
    ...(view ? { view } : {}),
  };
}

function normalizeTakeaways(
  raw: unknown,
  workspaces: CrossWorkspaceDigest["workspaces"]
): DailyInsightTakeaway[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const obj = item as Record<string, unknown>;
      const title = String(obj.title ?? "").trim();
      const detail = String(obj.detail ?? "").trim();
      const workspaceName = String(obj.workspaceName ?? "All workspaces").trim();
      if (!title && !detail) return null;
      const refs = extractOptionalRefFields(obj, workspaces);
      return {
        title: title || "Workspace highlight",
        detail,
        workspaceName: workspaceName || "All workspaces",
        ...refs,
      };
    })
    .filter((x): x is DailyInsightTakeaway => x !== null)
    .slice(0, 6);
}

function normalizeActions(
  raw: unknown,
  workspaces: CrossWorkspaceDigest["workspaces"]
): DailyInsightAction[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const obj = item as Record<string, unknown>;
      const action = String(obj.action ?? "").trim();
      const reason = String(obj.reason ?? "").trim();
      if (!action) return null;

      const rawWsId = typeof obj.workspaceId === "string" ? obj.workspaceId.trim() : "";
      const rawWsName = typeof obj.workspaceName === "string" ? obj.workspaceName.trim() : "";
      const matchedWs =
        workspaces.find((w) => w.id === rawWsId) ??
        workspaces.find((w) => w.name.toLowerCase() === rawWsName.toLowerCase()) ??
        null;

      const rawTab = typeof obj.targetTab === "string" ? obj.targetTab.trim() : "TaskFlow";
      const targetTab = VALID_TABS.has(rawTab)
        ? (normalizeHomeTabId(rawTab) ?? "TaskFlow")
        : "TaskFlow";
      const rawUrgency = typeof obj.urgency === "string" ? obj.urgency.trim().toLowerCase() : "today";
      const urgency: DailyInsightAction["urgency"] =
        rawUrgency === "now" || rawUrgency === "soon" ? rawUrgency : "today";
      const refs = extractOptionalRefFields(obj, workspaces);

      return {
        ...refs,
        action,
        reason,
        workspaceId: matchedWs?.id ?? (rawWsId || null),
        workspaceName: matchedWs?.name ?? (rawWsName || "Main (Global)"),
        targetTab,
        urgency,
      };
    })
    .filter((x): x is DailyInsightAction => x !== null)
    .slice(0, 6);
}

async function hasConfiguredByokKey(): Promise<boolean> {
  const active = await getAIProvider();
  if (await getAIApiKey(active)) return true;
  return (await findConfiguredAIProvider()) !== null;
}

function emitInsightsUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-insights-updated"));
  }
}

export async function listDailyInsights(): Promise<DailyInsightReport[]> {
  await ensureAccountDbReady();
  const rows = await accountDb.dailyInsights.orderBy("generatedAt").reverse().toArray();
  return rows;
}

export async function getLatestDailyInsight(): Promise<DailyInsightReport | null> {
  const rows = await listDailyInsights();
  return rows[0] ?? null;
}

let inFlightGeneration: Promise<DailyInsightReport> | null = null;
let lastAutoAttemptCycleKey: string | null = null;
let serverInsightsEndpointMissing = false;

export async function generateDailyInsights(options?: {
  nowMs?: number;
  background?: boolean;
}): Promise<DailyInsightReport> {
  if (inFlightGeneration) return inFlightGeneration;

  const run = (async () => {
    const nowMs = options?.nowMs ?? Date.now();
    const win = getDailyInsightsWindow(nowMs);
    lastAutoAttemptCycleKey = win.cycleKey;

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new Error("You are offline. Connect to the internet to refresh Daily insights.");
    }

    const digest = await collectAllWorkspacesDigest(nowMs);

    let rawReport: Record<string, unknown>;
    let providerLabel = "gemini";
    let modelLabel = "gemini-4-hydrogen";

    if (await hasConfiguredByokKey()) {
      serverInsightsEndpointMissing = false;
      const prompt = [
        "Generate today's 10:00 AM Daily Insights JSON from this cross-workspace digest.",
        "Return strict JSON ONLY with keys:",
        `- "headline": string (1 concise sentence summarizing focus across workspaces)`,
        `- "keyTakeaways": array of 3-5 { "title": string, "detail": string, "workspaceId": string|null, "workspaceName": string, "targetTab": "TaskFlow"|"Notes"|"Lists"|"Links"|"Clipboard"|"Media", "listId": string|null, "folderId": string|null, "itemId": string|null, "itemType": "task"|"task_list"|"list"|"note"|"link"|"reminder"|"media"|null, "view": "today"|"overdue"|null }`,
        `- "doRightNow": array of 3-5 { "action": string, "reason": string, "workspaceId": string|null, "workspaceName": string, "targetTab": "TaskFlow"|"Notes"|"Lists"|"Links"|"Clipboard"|"Media", "listId": string|null, "folderId": string|null, "itemId": string|null, "itemType": "task"|"task_list"|"list"|"note"|"link"|"reminder"|"media"|null, "view": "today"|"overdue"|null, "urgency": "now"|"today"|"soon" }`,
        "Only reference real tasks, lists, reminders, notes, thoughts, and workspaces from the digest and copy their exact ids (id, listId, folderId) when targeting an item.",
        "",
        JSON.stringify(digest),
      ].join("\n");

      const res = await chatCompletion([{ role: "user", content: prompt }], {
        system:
          "You are Panga's cross-workspace daily briefing analyst. Output strictly valid JSON with no markdown or extra commentary.",
        task: "insights",
        background: Boolean(options?.background),
        cacheKey: JSON.stringify(digest),
      });
      rawReport = parseJsonPayload(res.text);
      providerLabel = res.provider;
      modelLabel = res.model;
    } else {
      const res = await fetch("/api/insights/daily", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ digest }),
      });
      const contentType = res.headers?.get?.("content-type") ?? "";
      if (contentType && !contentType.includes("application/json")) {
        serverInsightsEndpointMissing = true;
        throw new Error("Add an AI API key in Settings → AI assistant to generate Daily insights.");
      }
      if (!res.ok) {
        if (res.status === 404 || res.status === 405) {
          serverInsightsEndpointMissing = true;
        }
        let message = `Failed to generate daily insights (${res.status})`;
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
        report?: Record<string, unknown>;
        provider?: string;
        model?: string;
      };
      if (!data.report || typeof data.report !== "object") {
        throw new Error("Invalid daily insights payload received from server.");
      }
      serverInsightsEndpointMissing = false;
      rawReport = data.report;
      providerLabel = data.provider || "gemini";
      modelLabel = data.model || "gemini-4-hydrogen";
    }

    const headlineRefObj =
      rawReport.headlineRef && typeof rawReport.headlineRef === "object"
        ? extractOptionalRefFields(rawReport.headlineRef as Record<string, unknown>, digest.workspaces)
        : null;

    const report: DailyInsightReport = {
      id: `insight_${win.cycleKey}`,
      cycleKey: win.cycleKey,
      headline: String(rawReport.headline ?? "Daily overview across your workspaces.").trim(),
      ...(headlineRefObj ? { headlineRef: headlineRefObj } : {}),
      keyTakeaways: normalizeTakeaways(rawReport.keyTakeaways, digest.workspaces),
      doRightNow: normalizeActions(rawReport.doRightNow, digest.workspaces),
      stats: digest.stats,
      provider: providerLabel,
      model: modelLabel,
      generatedAt: nowMs,
      updatedAt: nowMs,
    };

    await ensureAccountDbReady();
    // Replace any existing record with the same cycleKey so a cycle stays singular cleanly.
    const existingSameCycle = await accountDb.dailyInsights.where("cycleKey").equals(win.cycleKey).toArray();
    const staleIds = existingSameCycle.map((r) => r.id).filter((id) => id !== report.id);
    if (staleIds.length > 0) {
      await accountDb.dailyInsights.bulkDelete(staleIds);
    }
    await accountDb.dailyInsights.put(report);

    notifyLocalDataMutated();
    emitInsightsUpdated();
    return report;
  })();

  inFlightGeneration = run;
  try {
    return await run;
  } finally {
    inFlightGeneration = null;
  }
}

export async function deleteDailyInsight(id: string): Promise<void> {
  await ensureAccountDbReady();
  await accountDb.dailyInsights.delete(id);
  notifyLocalDataMutated();
  emitInsightsUpdated();
}

let schedulerStarted = false;
let startupTimer: number | undefined;
let intervalTimer: number | undefined;
let boundaryTimer: number | undefined;
let visibilityHandler: (() => void) | null = null;
let onlineHandler: (() => void) | null = null;

function isVitestEnv(): boolean {
  return typeof process !== "undefined" && Boolean(process.env?.VITEST);
}

/**
 * Checks if the 10:00 AM cycle requires a new report and triggers generation once per cycle.
 * Returns the new report if generated, or null if up to date / offline / skipped.
 */
export async function runDailyInsightsTick(nowMs = Date.now()): Promise<DailyInsightReport | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  if (serverInsightsEndpointMissing && !(await hasConfiguredByokKey())) return null;
  const win = getDailyInsightsWindow(nowMs);
  if (lastAutoAttemptCycleKey === win.cycleKey) return null;
  const latest = await getLatestDailyInsight();
  if (!needsDailyInsightsRefresh(latest, nowMs)) return null;

  lastAutoAttemptCycleKey = win.cycleKey;
  try {
    return await generateDailyInsights({ nowMs, background: true });
  } catch {
    return null;
  }
}

function scheduleNext10AmBoundary(nowMs = Date.now()) {
  if (boundaryTimer !== undefined) {
    window.clearTimeout(boundaryTimer);
    boundaryTimer = undefined;
  }
  const { nextUpdateAt } = getDailyInsightsWindow(nowMs);
  const delay = Math.min(24 * 60 * 60 * 1000, Math.max(1_000, nextUpdateAt - nowMs + 500));
  boundaryTimer = window.setTimeout(() => {
    lastAutoAttemptCycleKey = null;
    void runDailyInsightsTick().finally(() => scheduleNext10AmBoundary());
  }, delay);
}

/** Starts the 10:00 AM Daily Insights scheduler while the app is open. */
export function startDailyInsightsScheduler(): void {
  if (schedulerStarted || typeof window === "undefined") return;
  if (isVitestEnv()) return;
  schedulerStarted = true;

  const check = () => {
    void runDailyInsightsTick();
  };
  startupTimer = window.setTimeout(check, 4_000);
  scheduleNext10AmBoundary();
  intervalTimer = window.setInterval(check, 60_000);

  if (typeof document !== "undefined") {
    visibilityHandler = () => {
      if (!document.hidden) check();
    };
    document.addEventListener("visibilitychange", visibilityHandler);
  }
  onlineHandler = () => {
    lastAutoAttemptCycleKey = null;
    check();
  };
  window.addEventListener("online", onlineHandler);
}

export function stopDailyInsightsScheduler(): void {
  if (startupTimer !== undefined) {
    window.clearTimeout(startupTimer);
    startupTimer = undefined;
  }
  if (intervalTimer !== undefined) {
    window.clearInterval(intervalTimer);
    intervalTimer = undefined;
  }
  if (boundaryTimer !== undefined) {
    window.clearTimeout(boundaryTimer);
    boundaryTimer = undefined;
  }
  if (visibilityHandler && typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", visibilityHandler);
    visibilityHandler = null;
  }
  if (onlineHandler && typeof window !== "undefined") {
    window.removeEventListener("online", onlineHandler);
    onlineHandler = null;
  }
  lastAutoAttemptCycleKey = null;
  schedulerStarted = false;
}

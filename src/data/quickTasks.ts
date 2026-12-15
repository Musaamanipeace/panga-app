// src/data/quickTasks.ts
// Instant task capture: line/subtask/token parser, device-local drafts & preferences,
// workspace-aware task list creation, learned local destination weights, and single-Undo batch commit.

import { useEffect, useState } from "react";
import {
  isTaskListArchived,
  runInWorkspaceDb,
  type Task,
  type TaskList,
  type TaskPriority,
} from "./db";
import { createTaskInWorkspace } from "./globalWorkspace";
import { withHistory } from "./history";
import { withGlobalPromptSuppressed } from "./workspaceMove";
import {
  DEFAULT_WORKSPACE_ID,
  formatWorkspaceLabel,
  listActiveWorkspaces,
  listWorkspaces,
  type WorkspaceInfo,
} from "./workspaceState";
import { newId, now } from "./utils";

export const QUICK_TASK_DRAFTS_KEY = "panga_quick_task_drafts_v1";
export const QUICK_TASK_PREFS_KEY = "panga_quick_task_prefs_v1";
export const QUICK_TASK_LEARNED_KEY = "panga_quick_task_learned_v1";
export const QUICK_TASK_UPDATED_EVENT = "panga-quick-tasks-updated";
export const OPEN_QUICK_TASK_EVENT = "panga-open-quick-task";

export type QuickTaskMode = "ask" | "suggest";
export type QuickTaskConfidence = "sure" | "likely" | "unsure";

export interface QuickTaskSubtaskDraft {
  id: string;
  title: string;
  priority: TaskPriority | null;
}

export interface QuickTaskDraft {
  id: string;
  title: string;
  notes: string;
  dueDate: number | null;
  priority: TaskPriority | null;
  subtasks: QuickTaskSubtaskDraft[];
  /** Raw `#Workspace` or `#Workspace/List` token parsed from input, if any. */
  destinationToken: string | null;
  workspaceId: string;
  listId: string | null;
  /** Non-null only when the user explicitly chose "New list…" and typed a name. */
  newListTitle: string | null;
  confidence: QuickTaskConfidence;
  reason: string;
  createdAt: number;
}

export interface QuickTaskPrefs {
  mode: QuickTaskMode;
  aiRankingEnabled: boolean;
  lastWorkspaceId: string;
  lastListId: string | null;
}

export interface WorkspaceDestinationInfo {
  workspace: WorkspaceInfo;
  label: string;
  lists: TaskList[];
}

export interface ParsedQuickTaskItem {
  title: string;
  priority: TaskPriority | null;
  destinationToken: string | null;
  subtasks: Array<{ title: string; priority: TaskPriority | null }>;
}

export interface QuickTaskCommitResult {
  totalTasks: number;
  rootTasks: number;
  subtasks: number;
  createdTaskIds: string[];
  byWorkspace: Array<{ workspaceId: string; workspaceName: string; count: number }>;
  summaryText: string;
}

export type LearnedDestinationMap = Record<string, Record<string, number>>;

const DEFAULT_PREFS: QuickTaskPrefs = {
  mode: "ask",
  aiRankingEnabled: true,
  lastWorkspaceId: DEFAULT_WORKSPACE_ID,
  lastListId: null,
};

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "do", "for", "from", "get",
  "in", "into", "is", "it", "my", "of", "on", "or", "our", "out", "so", "the",
  "this", "that", "to", "up", "with", "your",
]);

const MAX_LEARNED_TOKENS = 150;

function hasStorage(): boolean {
  return typeof window !== "undefined" && !!window.localStorage;
}

function notifyQuickTasksUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(QUICK_TASK_UPDATED_EVENT));
  }
}

export function extractPriorityToken(line: string): { text: string; priority: TaskPriority | null } {
  let priority: TaskPriority | null = null;
  const cleaned = line.replace(/(?:^|\s)!(high|med|medium|low)(?=\s|$|[.,;:])/gi, (match, raw: string) => {
    const lower = raw.toLowerCase();
    if (lower === "high") priority = "high";
    else if (lower === "med" || lower === "medium") priority = "medium";
    else if (lower === "low") priority = "low";
    return match.startsWith(" ") || match.startsWith("\t") ? " " : "";
  });
  return { text: cleaned.replace(/\s+/g, " ").trim(), priority };
}

export function extractDestinationToken(line: string): { text: string; token: string | null } {
  let token: string | null = null;
  const cleaned = line.replace(/(?:^|\s)#([^\s#]+)/g, (match, raw: string) => {
    const stripped = raw.replace(/[.,;:!?]+$/, "").trim();
    if (!stripped) return match;
    if (!token) token = stripped;
    return match.startsWith(" ") || match.startsWith("\t") ? " " : "";
  });
  return { text: cleaned.replace(/\s+/g, " ").trim(), token };
}

/**
 * Parse multi-line quick-task input.
 * - Each non-empty line creates a task.
 * - Indented lines or lines starting with `-` / `*` / `•` under a task become its subtasks.
 * - Supports `#Workspace`, `#Workspace/List`, and `!high` / `!med` / `!low`.
 */
export function parseQuickTaskInput(raw: string): ParsedQuickTaskItem[] {
  const lines = raw.split(/\r?\n/);
  const items: ParsedQuickTaskItem[] = [];

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    const isIndented = /^[\t ]+\S/.test(rawLine);
    const trimmedStart = rawLine.trimStart();
    const isBullet = /^[-*•]\s+/.test(trimmedStart);
    const body = isBullet ? trimmedStart.replace(/^[-*•]\s+/, "") : trimmedStart;

    const { text: withoutPriority, priority } = extractPriorityToken(body);
    const { text: title, token: destinationToken } = extractDestinationToken(withoutPriority);
    if (!title) continue;

    if ((isIndented || isBullet) && items.length > 0) {
      items[items.length - 1].subtasks.push({ title, priority });
    } else {
      items.push({
        title,
        priority,
        destinationToken,
        subtasks: [],
      });
    }
  }

  return items;
}

export function getQuickTaskPrefs(): QuickTaskPrefs {
  if (!hasStorage()) return { ...DEFAULT_PREFS };
  try {
    const raw = localStorage.getItem(QUICK_TASK_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<QuickTaskPrefs>;
    return {
      mode: parsed.mode === "suggest" ? "suggest" : "ask",
      aiRankingEnabled: parsed.aiRankingEnabled !== false,
      lastWorkspaceId:
        typeof parsed.lastWorkspaceId === "string" && parsed.lastWorkspaceId
          ? parsed.lastWorkspaceId
          : DEFAULT_WORKSPACE_ID,
      lastListId: typeof parsed.lastListId === "string" && parsed.lastListId ? parsed.lastListId : null,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function setQuickTaskPrefs(patch: Partial<QuickTaskPrefs>): QuickTaskPrefs {
  const next: QuickTaskPrefs = {
    ...getQuickTaskPrefs(),
    ...patch,
  };
  if (hasStorage()) {
    localStorage.setItem(QUICK_TASK_PREFS_KEY, JSON.stringify(next));
  }
  notifyQuickTasksUpdated();
  return next;
}

function normalizeDraft(raw: unknown): QuickTaskDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Partial<QuickTaskDraft>;
  if (typeof d.id !== "string" || typeof d.title !== "string" || !d.title.trim()) return null;
  const confidence: QuickTaskConfidence =
    d.confidence === "sure" || d.confidence === "likely" || d.confidence === "unsure"
      ? d.confidence
      : "unsure";
  const subtasks: QuickTaskSubtaskDraft[] = Array.isArray(d.subtasks)
    ? d.subtasks
        .filter(
          (s): s is QuickTaskSubtaskDraft =>
            Boolean(s && typeof s === "object" && typeof (s as QuickTaskSubtaskDraft).title === "string")
        )
        .map((s) => ({
          id: typeof s.id === "string" && s.id ? s.id : newId(),
          title: s.title.trim(),
          priority:
            s.priority === "high" || s.priority === "medium" || s.priority === "low"
              ? s.priority
              : null,
        }))
        .filter((s) => s.title.length > 0)
    : [];

  return {
    id: d.id,
    title: d.title.trim(),
    notes: typeof d.notes === "string" ? d.notes : "",
    dueDate: typeof d.dueDate === "number" && Number.isFinite(d.dueDate) ? d.dueDate : null,
    priority:
      d.priority === "high" || d.priority === "medium" || d.priority === "low" ? d.priority : null,
    subtasks,
    destinationToken: typeof d.destinationToken === "string" ? d.destinationToken : null,
    workspaceId:
      typeof d.workspaceId === "string" && d.workspaceId ? d.workspaceId : DEFAULT_WORKSPACE_ID,
    listId: typeof d.listId === "string" && d.listId ? d.listId : null,
    newListTitle: typeof d.newListTitle === "string" && d.newListTitle.trim() ? d.newListTitle.trim() : null,
    confidence,
    reason: typeof d.reason === "string" ? d.reason : "",
    createdAt: typeof d.createdAt === "number" && Number.isFinite(d.createdAt) ? d.createdAt : now(),
  };
}

export function getQuickTaskDrafts(): QuickTaskDraft[] {
  if (!hasStorage()) return [];
  try {
    const raw = localStorage.getItem(QUICK_TASK_DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeDraft).filter((d): d is QuickTaskDraft => d !== null);
  } catch {
    return [];
  }
}

export function saveQuickTaskDrafts(drafts: QuickTaskDraft[]): void {
  if (hasStorage()) {
    if (drafts.length === 0) {
      localStorage.removeItem(QUICK_TASK_DRAFTS_KEY);
    } else {
      localStorage.setItem(QUICK_TASK_DRAFTS_KEY, JSON.stringify(drafts));
    }
  }
  notifyQuickTasksUpdated();
}

export function useQuickTaskDraftCount(): number {
  const [count, setCount] = useState<number>(() => getQuickTaskDrafts().length);
  useEffect(() => {
    const refresh = () => setCount(getQuickTaskDrafts().length);
    window.addEventListener(QUICK_TASK_UPDATED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(QUICK_TASK_UPDATED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return count;
}

export function tokenizeForDestination(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

export function encodeLearnedDestinationKey(workspaceId: string, listId: string | null): string {
  return `${workspaceId}::${listId ?? ""}`;
}

export function decodeLearnedDestinationKey(
  key: string
): { workspaceId: string; listId: string | null } | null {
  const idx = key.indexOf("::");
  if (idx <= 0) return null;
  const workspaceId = key.slice(0, idx);
  const listPart = key.slice(idx + 2);
  return { workspaceId, listId: listPart || null };
}

export function getLearnedDestinations(): LearnedDestinationMap {
  if (!hasStorage()) return {};
  try {
    const raw = localStorage.getItem(QUICK_TASK_LEARNED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as LearnedDestinationMap;
  } catch {
    return {};
  }
}

export function recordLearnedDestination(
  title: string,
  workspaceId: string,
  listId: string | null
): void {
  if (!hasStorage()) return;
  const tokens = [...new Set(tokenizeForDestination(title))];
  if (tokens.length === 0) return;

  const map = getLearnedDestinations();
  const destKey = encodeLearnedDestinationKey(workspaceId, listId);
  for (const token of tokens) {
    const entry = map[token] ?? {};
    entry[destKey] = (entry[destKey] ?? 0) + 1;
    map[token] = entry;
  }

  // Keep storage small by trimming least-used tokens past MAX_LEARNED_TOKENS.
  const keys = Object.keys(map);
  if (keys.length > MAX_LEARNED_TOKENS) {
    const ranked = keys
      .map((k) => ({
        k,
        total: Object.values(map[k] ?? {}).reduce((a, b) => a + b, 0),
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, MAX_LEARNED_TOKENS);
    const trimmed: LearnedDestinationMap = {};
    for (const item of ranked) {
      trimmed[item.k] = map[item.k];
    }
    localStorage.setItem(QUICK_TASK_LEARNED_KEY, JSON.stringify(trimmed));
  } else {
    localStorage.setItem(QUICK_TASK_LEARNED_KEY, JSON.stringify(map));
  }
}

/**
 * Load all active (non-archived) workspaces and their non-archived task lists
 * without switching the currently active workspace DB.
 */
export async function loadWorkspaceDestinations(): Promise<WorkspaceDestinationInfo[]> {
  const allWorkspaces = listWorkspaces();
  const active = listActiveWorkspaces();
  const ordered = [
    ...active.filter((w) => w.id === DEFAULT_WORKSPACE_ID),
    ...active.filter((w) => w.id !== DEFAULT_WORKSPACE_ID),
  ];

  const results = await Promise.all(
    ordered.map(async (workspace): Promise<WorkspaceDestinationInfo> => {
      const lists =
        (await runInWorkspaceDb(workspace.id, async (conn) => {
          const rows = await conn.taskLists.orderBy("order").toArray();
          return rows.filter((l) => !isTaskListArchived(l));
        })) ?? [];
      return {
        workspace,
        label: formatWorkspaceLabel(workspace, allWorkspaces),
        lists,
      };
    })
  );

  return results;
}

/**
 * Workspace-aware task list creator that writes directly to `workspaceId`
 * (compatible with `withHistory` batch undo) without firing `emitGlobalItemPrompt`.
 */
export async function createTaskListInWorkspace(
  workspaceId: string,
  input: { title: string; description?: string; folderId?: string | null }
): Promise<TaskList> {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) {
    throw new Error("Task list title cannot be empty.");
  }
  const created = await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      const t = now();
      const existing = await conn.taskLists.toArray();
      const order = existing.length ? Math.max(...existing.map((l) => l.order)) + 1 : 0;
      const list: TaskList = {
        id: newId(),
        folderId: input.folderId ?? null,
        title: cleanTitle,
        description: input.description?.trim() ?? "",
        order,
        createdAt: t,
        updatedAt: t,
        syncStatus: "pending",
      };
      await conn.taskLists.add(list);
      return list;
    },
    { mutate: true, ensureExists: true }
  );
  if (!created) {
    throw new Error(`Could not create task list in workspace ${workspaceId}.`);
  }
  return created;
}

/**
 * Create draft rows from parsed quick-task lines using the chosen default destination.
 */
export function buildDraftsFromInput(
  raw: string,
  defaults: { workspaceId: string; listId: string | null }
): QuickTaskDraft[] {
  const parsed = parseQuickTaskInput(raw);
  const ts = now();
  return parsed.map((item) => ({
    id: newId(),
    title: item.title,
    notes: "",
    dueDate: null,
    priority: item.priority,
    subtasks: item.subtasks.map((s) => ({
      id: newId(),
      title: s.title,
      priority: s.priority,
    })),
    destinationToken: item.destinationToken,
    workspaceId: defaults.workspaceId,
    listId: defaults.listId,
    newListTitle: null,
    confidence: "unsure",
    reason: "",
    createdAt: ts,
  }));
}

/**
 * Commit one or more quick-task drafts as a single Undoable history step across any workspaces.
 * Suppresses `panga-global-prompt` throughout the batch and removes committed drafts from storage.
 */
export async function commitQuickTasks(
  draftsToCommit: QuickTaskDraft[]
): Promise<QuickTaskCommitResult> {
  const validDrafts = draftsToCommit.filter((d) => d.title.trim().length > 0);
  if (validDrafts.length === 0) {
    return {
      totalTasks: 0,
      rootTasks: 0,
      subtasks: 0,
      createdTaskIds: [],
      byWorkspace: [],
      summaryText: "",
    };
  }

  const allWorkspaces = listWorkspaces();
  const validWorkspaceIds = new Set(allWorkspaces.map((w) => w.id));
  const totalCountEstimate = validDrafts.reduce((sum, d) => sum + 1 + d.subtasks.length, 0);
  const historyLabel =
    totalCountEstimate === 1 ? "Add 1 task" : `Add ${totalCountEstimate} tasks`;

  const createdTaskIds: string[] = [];
  const countsByWorkspace = new Map<string, number>();
  let rootCount = 0;
  let subtaskCount = 0;

  // Deduplicate newly requested lists by (workspaceId, normalized title) within a single batch.
  const createdListsByKey = new Map<string, TaskList>();

  await withGlobalPromptSuppressed(async () => {
    await withHistory(historyLabel, async () => {
      for (const draft of validDrafts) {
        const targetWorkspaceId = validWorkspaceIds.has(draft.workspaceId)
          ? draft.workspaceId
          : DEFAULT_WORKSPACE_ID;

        let targetListId = draft.listId;
        const requestedNewList = draft.newListTitle?.trim() || null;
        if (requestedNewList) {
          const listKey = `${targetWorkspaceId}::${requestedNewList.toLowerCase()}`;
          let createdList = createdListsByKey.get(listKey);
          if (!createdList) {
            createdList = await createTaskListInWorkspace(targetWorkspaceId, {
              title: requestedNewList,
            });
            createdListsByKey.set(listKey, createdList);
          }
          targetListId = createdList.id;
        }

        const createdRoot: Task | null = await createTaskInWorkspace(targetWorkspaceId, {
          listId: targetListId,
          parentId: null,
          title: draft.title.trim(),
          notes: draft.notes,
          dueDate: draft.dueDate,
          priority: draft.priority,
        });

        if (createdRoot) {
          createdTaskIds.push(createdRoot.id);
          rootCount++;
          countsByWorkspace.set(
            targetWorkspaceId,
            (countsByWorkspace.get(targetWorkspaceId) ?? 0) + 1
          );

          for (const sub of draft.subtasks) {
            if (!sub.title.trim()) continue;
            const createdSub = await createTaskInWorkspace(targetWorkspaceId, {
              listId: targetListId,
              parentId: createdRoot.id,
              title: sub.title.trim(),
              priority: sub.priority,
            });
            if (createdSub) {
              createdTaskIds.push(createdSub.id);
              subtaskCount++;
              countsByWorkspace.set(
                targetWorkspaceId,
                (countsByWorkspace.get(targetWorkspaceId) ?? 0) + 1
              );
            }
          }

          recordLearnedDestination(draft.title, targetWorkspaceId, targetListId);
          setQuickTaskPrefs({
            lastWorkspaceId: targetWorkspaceId,
            lastListId: targetListId,
          });
        }
      }
    });
  });

  // Remove committed drafts from device-local tray while keeping any remaining drafts.
  const committedIds = new Set(validDrafts.map((d) => d.id));
  const remaining = getQuickTaskDrafts().filter((d) => !committedIds.has(d.id));
  saveQuickTaskDrafts(remaining);

  const byWorkspace = [...countsByWorkspace.entries()].map(([workspaceId, count]) => {
    const ws = allWorkspaces.find((w) => w.id === workspaceId);
    const workspaceName = ws ? ws.name : "Main";
    return { workspaceId, workspaceName, count };
  });

  const totalTasks = rootCount + subtaskCount;
  const breakdown = byWorkspace.map((b) => `${b.workspaceName} ${b.count}`).join(", ");
  const summaryText =
    totalTasks === 1
      ? `1 task added: ${breakdown}`
      : `${totalTasks} tasks added: ${breakdown}`;

  return {
    totalTasks,
    rootTasks: rootCount,
    subtasks: subtaskCount,
    createdTaskIds,
    byWorkspace,
    summaryText,
  };
}

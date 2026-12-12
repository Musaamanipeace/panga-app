// Shared reference route resolver, entity indexer, and deep-link navigator.
// Used across Daily insights, Track record, and AI Assistant mentions so any
// cited count, takeaway, overdue task, audit bullet, or item name jumps cleanly
// to the right workspace, tab, filter view, and exact item.

import { homeTabRoute, normalizeHomeTabId, type HomeTabId } from "../shortcuts";
import { APP_TAB_ROUTES, PANGA_APP_ROUTES, SETTINGS_GROUPS } from "./appRoutes";
import { clipTitle } from "./clips";
import {
  readWorkspaceTablesForSearch,
  type DailyInsightItemType,
  type DailyInsightReferenceFields,
} from "./db";
import {
  listGreengoProblems,
  listOffendedEntries,
  listSusCases,
  listVocabEntries,
} from "./pangaApps";
import { listReminderFolders } from "./reminderFolders";
import { isReminderOpen, listReminders, viewOf, type ReminderView } from "./reminders";
import {
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listActiveWorkspaces,
  switchWorkspace,
} from "./workspaces";

export type ReferenceEntityType =
  | DailyInsightItemType
  | "workspace"
  | "folder"
  | "clip"
  | "app"
  | "greengo"
  | "sus"
  | "vocab"
  | "offended"
  | "tab"
  | "settings"
  | "customize";

export interface ReferenceRouteTarget {
  workspaceId?: string | null;
  workspaceName?: string | null;
  targetTab?: HomeTabId | string | null;
  view?: ReminderView | null;
  folderId?: string | null;
  listId?: string | null;
  taskId?: string | null;
  noteId?: string | null;
  linkId?: string | null;
  reminderId?: string | null;
  mediaId?: string | null;
  itemId?: string | null;
  itemType?: ReferenceEntityType | null;
  route?: string | null;
  action?: "open_workspaces" | "open_thoughts" | null;
  missingItemLabel?: string | null;
}

export interface IndexedEntity {
  id: string;
  type: ReferenceEntityType;
  label: string;
  workspaceId: string | null;
  workspaceName: string;
  targetTab: string;
  route?: string | null;
  folderId?: string | null;
  listId?: string | null;
  view?: ReminderView | null;
  secondaryText?: string;
  timestamp?: number;
}

export interface ReferenceIndex {
  workspaces: Array<{
    id: string;
    name: string;
    label: string;
    openTasksCount: number;
    firstOpenListId: string | null;
  }>;
  entities: IndexedEntity[];
  byKey: Map<string, IndexedEntity>;
}

const COMMON_STOP_WORDS = new Set([
  "all",
  "and",
  "add",
  "clip",
  "clips",
  "daily",
  "done",
  "due",
  "edit",
  "for",
  "home",
  "idea",
  "ideas",
  "item",
  "items",
  "link",
  "links",
  "list",
  "lists",
  "main",
  "media",
  "new",
  "note",
  "notes",
  "open",
  "plan",
  "read",
  "reminder",
  "reminders",
  "save",
  "task",
  "tasks",
  "test",
  "text",
  "that",
  "the",
  "this",
  "today",
  "todo",
  "with",
  "work",
  "workspace",
  "workspaces",
]);

function entityKey(type: string, id: string): string {
  return `${type}:${id}`;
}

function normalizeTabId(raw?: string | null): HomeTabId | null {
  return normalizeHomeTabId(raw);
}

function inferTabFromType(type?: ReferenceEntityType | null): HomeTabId {
  switch (type) {
    case "task":
    case "task_list":
    case "reminder":
    case "thought":
      return "TaskFlow";
    case "list":
      return "Lists";
    case "note":
      return "Notes";
    case "link":
      return "Links";
    case "clip":
      return "Clipboard";
    case "media":
      return "Media";
    default:
      return "TaskFlow";
  }
}

export function resolveStaticReferenceTarget(
  rawType: ReferenceEntityType,
  rawId: string,
  explicitLabel?: string
): ReferenceRouteTarget | null {
  if (rawType === "app") {
    if (rawId === "suite") {
      return { itemType: "app", itemId: "suite", route: "/apps" };
    }
    const foundApp = PANGA_APP_ROUTES.find((a) => a.id === rawId);
    if (foundApp) {
      return { itemType: "app", itemId: foundApp.id, route: foundApp.route };
    }
  }
  if (rawType === "greengo") {
    return {
      itemType: "greengo",
      itemId: rawId,
      route: `/apps?app=greengo&id=${encodeURIComponent(rawId)}`,
    };
  }
  if (rawType === "sus") {
    return {
      itemType: "sus",
      itemId: rawId,
      route: `/apps?app=sus&id=${encodeURIComponent(rawId)}`,
    };
  }
  if (rawType === "vocab") {
    return {
      itemType: "vocab",
      itemId: rawId,
      route: `/apps?app=vocabulary&id=${encodeURIComponent(rawId)}`,
    };
  }
  if (rawType === "offended") {
    return {
      itemType: "offended",
      itemId: rawId,
      route: `/apps?app=offended&id=${encodeURIComponent(rawId)}`,
    };
  }
  if (rawType === "settings") {
    if (rawId === "root") {
      return { itemType: "settings", itemId: "root", route: "/settings" };
    }
    return {
      itemType: "settings",
      itemId: rawId,
      route: `/settings?section=${encodeURIComponent(rawId)}`,
    };
  }
  if (rawType === "customize") {
    return { itemType: "customize", itemId: rawId, route: "/customize" };
  }
  if (rawType === "tab") {
    const matchedTab = APP_TAB_ROUTES.find(
      (t) => t.id.toLowerCase() === rawId.toLowerCase() || t.label.toLowerCase() === rawId.toLowerCase()
    );
    if (matchedTab) {
      return {
        itemType: "tab",
        itemId: matchedTab.id,
        targetTab: matchedTab.targetTab,
        route: matchedTab.route,
      };
    }
    const normalized = normalizeTabId(rawId);
    if (normalized) {
      return {
        itemType: "tab",
        itemId: normalized,
        targetTab: normalized,
        route: homeTabRoute(normalized),
      };
    }
  }
  if (rawType === "clip") {
    return {
      itemType: "clip",
      itemId: rawId,
      targetTab: "Clipboard",
      route: `/home?tab=Clipboard&clip=${encodeURIComponent(rawId)}`,
      missingItemLabel: explicitLabel ? undefined : undefined,
    };
  }
  return null;
}

export function buildHomeReferenceRoute(target: ReferenceRouteTarget): string {
  if (target.route) {
    return target.route;
  }

  const rawTabLower = target.targetTab?.trim().toLowerCase() ?? "";
  if (rawTabLower === "home" && !target.itemId && !target.taskId && !target.noteId && !target.listId && !target.linkId && !target.reminderId && !target.mediaId) {
    return "/home?tab=Home";
  }

  const isReminderTarget =
    target.itemType === "reminder" ||
    Boolean(target.reminderId) ||
    rawTabLower === "reminders" ||
    target.view === "today" ||
    target.view === "overdue" ||
    target.view === "upcoming";
  const isSavedListTarget =
    target.itemType === "list" || rawTabLower === "lists";

  const tabId =
    normalizeTabId(target.targetTab) ??
    inferTabFromType(target.itemType);

  const params = new URLSearchParams();
  const hasDetailParams = Boolean(
    target.view ||
      target.folderId ||
      target.listId ||
      target.taskId ||
      target.noteId ||
      target.linkId ||
      target.reminderId ||
      target.mediaId ||
      target.itemId
  );

  if (tabId !== "TaskFlow" || hasDetailParams || isReminderTarget || isSavedListTarget) {
    params.set("tab", tabId);
  }

  if (isReminderTarget && tabId === "TaskFlow") {
    if (target.view === "today" || target.view === "overdue" || target.view === "upcoming") {
      params.set("view", target.view);
    } else if (target.view === "all") {
      params.set("view", "reminders");
      params.set("rview", "all");
    } else {
      params.set("view", "reminders");
    }
  }
  if (target.folderId) params.set("folder", target.folderId);
  if (target.listId && (!isSavedListTarget ? tabId !== "TaskFlow" : true)) {
    params.set("list", target.listId);
  }
  if (target.taskId) params.set("task", target.taskId);
  if (target.noteId) params.set("note", target.noteId);
  if (target.linkId) params.set("link", target.linkId);
  if (target.reminderId) params.set("reminder", target.reminderId);
  if (target.mediaId) params.set("media", target.mediaId);

  if (target.itemId && target.itemType) {
    if (target.itemType === "task" && !params.has("task")) {
      params.set("task", target.itemId);
    } else if ((target.itemType === "task_list" || target.itemType === "list") && !params.has("list")) {
      params.set("list", target.itemId);
    } else if (target.itemType === "note" && !params.has("note")) {
      params.set("note", target.itemId);
    } else if (target.itemType === "link" && !params.has("link")) {
      params.set("link", target.itemId);
    } else if (target.itemType === "reminder" && !params.has("reminder")) {
      params.set("reminder", target.itemId);
    } else if (target.itemType === "media" && !params.has("media")) {
      params.set("media", target.itemId);
    } else if (target.itemType === "folder" && !params.has("folder")) {
      params.set("folder", target.itemId);
    } else if (target.itemType === "clip" && !params.has("clip")) {
      params.set("clip", target.itemId);
    }
  }

  const qs = params.toString();
  return qs ? `/home?${qs}` : homeTabRoute(tabId);
}

export async function loadReferenceIndex(nowMs = Date.now()): Promise<ReferenceIndex> {
  const workspacesList = listActiveWorkspaces();
  const [
    workspaceDatasets,
    allReminders,
    reminderFolders,
    greengoProblems,
    susCases,
    vocabEntries,
    offendedEntries,
  ] = await Promise.all([
    Promise.all(
      workspacesList.map(async (w) => ({
        workspace: w,
        label: formatWorkspaceLabel(w, workspacesList),
        tables: await readWorkspaceTablesForSearch(w.id),
      }))
    ),
    listReminders(),
    listReminderFolders().catch(() => []),
    listGreengoProblems().catch(() => []),
    listSusCases().catch(() => []),
    listVocabEntries().catch(() => []),
    listOffendedEntries().catch(() => []),
  ]);

  const entities: IndexedEntity[] = [];
  const byKey = new Map<string, IndexedEntity>();
  const workspaces: ReferenceIndex["workspaces"] = [];

  const push = (entity: IndexedEntity) => {
    const label = entity.label.trim();
    if (!label) return;
    const normalized = { ...entity, label };
    entities.push(normalized);
    byKey.set(entityKey(normalized.type, normalized.id), normalized);
  };

  for (const { workspace, label, tables } of workspaceDatasets) {
    const openTasks = tables.tasks.filter((t) => !t.completed);
    const firstListWithOpen =
      openTasks.find((t) => Boolean(t.listId))?.listId ??
      tables.taskLists[0]?.id ??
      null;

    workspaces.push({
      id: workspace.id,
      name: workspace.name,
      label,
      openTasksCount: openTasks.length,
      firstOpenListId: firstListWithOpen,
    });

    push({
      id: workspace.id,
      type: "workspace",
      label: workspace.name,
      workspaceId: workspace.id,
      workspaceName: label,
      targetTab: "TaskFlow",
      listId: firstListWithOpen,
    });
    if (label !== workspace.name) {
      push({
        id: workspace.id,
        type: "workspace",
        label,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "TaskFlow",
        listId: firstListWithOpen,
      });
    }

    for (const tf of tables.taskListFolders) {
      push({
        id: tf.id,
        type: "folder",
        label: tf.title,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "TaskFlow",
        folderId: tf.id,
        route: `/home?tab=TaskFlow&folder=${encodeURIComponent(tf.id)}`,
        timestamp: tf.updatedAt || tf.createdAt,
      });
    }

    for (const tl of tables.taskLists) {
      push({
        id: tl.id,
        type: "task_list",
        label: tl.title,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "TaskFlow",
        folderId: tl.folderId,
        listId: tl.id,
        timestamp: tl.updatedAt || tl.createdAt,
      });
    }

    for (const t of tables.tasks) {
      push({
        id: t.id,
        type: "task",
        label: t.title,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "TaskFlow",
        listId: t.listId,
        timestamp: t.updatedAt || t.createdAt,
      });
    }

    for (const sl of tables.lists) {
      push({
        id: sl.id,
        type: "list",
        label: sl.title,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "Lists",
        listId: sl.id,
        timestamp: sl.updatedAt || sl.createdAt,
      });
    }

    for (const n of tables.notes) {
      push({
        id: n.id,
        type: "note",
        label: n.title,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "Notes",
        folderId: n.folderId,
        timestamp: n.updatedAt || n.createdAt,
      });
    }

    for (const nf of tables.noteFolders) {
      push({
        id: nf.id,
        type: "folder",
        label: nf.title,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "Notes",
        folderId: nf.id,
        timestamp: nf.updatedAt || nf.createdAt,
      });
    }

    for (const lf of tables.linkFolders) {
      push({
        id: lf.id,
        type: "folder",
        label: lf.title,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "Links",
        folderId: lf.id,
        timestamp: lf.updatedAt || lf.createdAt,
      });
    }

    for (const l of tables.links) {
      push({
        id: l.id,
        type: "link",
        label: l.title,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "Links",
        folderId: l.folderId,
        timestamp: l.updatedAt || l.createdAt,
      });
    }

    for (const m of tables.mediaItems) {
      push({
        id: m.id,
        type: "media",
        label: m.title,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "Media",
        timestamp: m.updatedAt || m.createdAt,
      });
    }

    for (const c of tables.clips) {
      const resolvedTitle = (c.title ?? "").trim() || clipTitle(c.body ?? "");
      if (!resolvedTitle) continue;
      push({
        id: c.id,
        type: "clip",
        label: resolvedTitle,
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "Clipboard",
        route: `/home?tab=Clipboard&clip=${encodeURIComponent(c.id)}`,
        secondaryText: c.body ?? undefined,
        timestamp: c.updatedAt || c.createdAt,
      });
    }

    for (const th of tables.thoughts) {
      const firstLine = th.text.trim().split("\n")[0]?.trim() ?? "";
      if (!firstLine) continue;
      push({
        id: th.id,
        type: "thought",
        label: firstLine.slice(0, 80),
        workspaceId: workspace.id,
        workspaceName: label,
        targetTab: "TaskFlow",
        secondaryText: th.text,
        timestamp: th.updatedAt || th.createdAt,
      });
    }
  }

  for (const r of allReminders.filter(isReminderOpen)) {
    const ws = workspaces.find((w) => w.id === r.workspaceId) ?? null;
    push({
      id: r.id,
      type: "reminder",
      label: r.message,
      workspaceId: r.workspaceId ?? null,
      workspaceName: ws?.label ?? "Reminders",
      targetTab: "TaskFlow",
      folderId: r.folderId,
      view: viewOf(r, nowMs),
      timestamp: r.updatedAt || r.createdAt || r.triggerAt,
    });
  }

  for (const rf of reminderFolders) {
    push({
      id: rf.id,
      type: "folder",
      label: rf.title,
      workspaceId: null,
      workspaceName: "Account · Reminders",
      targetTab: "TaskFlow",
      folderId: rf.id,
      route: `/home?tab=TaskFlow&view=reminders&folder=${encodeURIComponent(rf.id)}`,
    });
  }

  push({
    id: "suite",
    type: "app",
    label: "Panga apps",
    workspaceId: null,
    workspaceName: "Panga apps",
    targetTab: "Home",
    route: "/apps",
    secondaryText: "Greengo, Sus-app, Vocabulary & Offended",
  });
  for (const app of PANGA_APP_ROUTES) {
    push({
      id: app.id,
      type: "app",
      label: app.label,
      workspaceId: null,
      workspaceName: "Panga apps",
      targetTab: "Home",
      route: app.route,
      secondaryText: app.sub,
    });
  }

  for (const g of greengoProblems) {
    push({
      id: g.id,
      type: "greengo",
      label: g.statement,
      workspaceId: null,
      workspaceName: "Greengo · Panga app",
      targetTab: "Home",
      route: `/apps?app=greengo&id=${encodeURIComponent(g.id)}`,
      secondaryText: g.context || undefined,
      timestamp: g.updatedAt || g.createdAt,
    });
  }
  for (const s of susCases) {
    push({
      id: s.id,
      type: "sus",
      label: s.subject,
      workspaceId: null,
      workspaceName: "Sus-app · Panga app",
      targetTab: "Home",
      route: `/apps?app=sus&id=${encodeURIComponent(s.id)}`,
      secondaryText: s.claim || undefined,
      timestamp: s.updatedAt || s.createdAt,
    });
  }
  for (const v of vocabEntries) {
    push({
      id: v.id,
      type: "vocab",
      label: v.word,
      workspaceId: null,
      workspaceName: "Vocabulary · Panga app",
      targetTab: "Home",
      route: `/apps?app=vocabulary&id=${encodeURIComponent(v.id)}`,
      secondaryText: v.meaning || undefined,
      timestamp: v.updatedAt || v.createdAt,
    });
  }
  for (const o of offendedEntries) {
    push({
      id: o.id,
      type: "offended",
      label: o.person,
      workspaceId: null,
      workspaceName: "Offended · Panga app",
      targetTab: "Home",
      route: `/apps?app=offended&id=${encodeURIComponent(o.id)}`,
      secondaryText: o.whatHappened || undefined,
      timestamp: o.updatedAt || o.createdAt,
    });
  }

  for (const t of APP_TAB_ROUTES) {
    push({
      id: t.id,
      type: "tab",
      label: t.label,
      workspaceId: null,
      workspaceName: "Tab",
      targetTab: t.targetTab,
      route: t.route,
      secondaryText: t.description,
    });
  }

  push({
    id: "root",
    type: "settings",
    label: "Settings",
    workspaceId: null,
    workspaceName: "Preferences",
    targetTab: "Home",
    route: "/settings",
    secondaryText: "AI assistant, themes, Orb, voice, sync, and backups",
  });
  for (const sec of SETTINGS_GROUPS) {
    push({
      id: sec.id,
      type: "settings",
      label: `${sec.label} (Settings)`,
      workspaceId: null,
      workspaceName: "Settings",
      targetTab: "Home",
      route: `/settings?section=${encodeURIComponent(sec.id)}`,
      secondaryText: sec.description,
    });
  }
  push({
    id: "orb",
    type: "customize",
    label: "Customize Orb",
    workspaceId: null,
    workspaceName: "Preferences",
    targetTab: "Home",
    route: "/customize",
    secondaryText: "Reorder and toggle Orb remote controls",
  });

  return { workspaces, entities, byKey };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholePhrase(haystackLower: string, needleLower: string): boolean {
  if (!needleLower || needleLower.length < 3) return false;
  const escaped = escapeRegExp(needleLower);
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "iu");
  return re.test(haystackLower);
}

function entityToTarget(entity: IndexedEntity): ReferenceRouteTarget {
  const base: ReferenceRouteTarget = {
    workspaceId: entity.workspaceId,
    workspaceName: entity.workspaceName,
    targetTab: entity.targetTab,
    route: entity.route ?? null,
    folderId: entity.folderId ?? null,
    listId: entity.listId ?? null,
    view: entity.view ?? null,
    itemId: entity.id,
    itemType: entity.type,
  };
  if (entity.type === "task") base.taskId = entity.id;
  if (entity.type === "note") base.noteId = entity.id;
  if (entity.type === "link") base.linkId = entity.id;
  if (entity.type === "reminder") base.reminderId = entity.id;
  if (entity.type === "media") base.mediaId = entity.id;
  if (entity.type === "task_list" || entity.type === "list") base.listId = entity.id;
  if (entity.type === "folder") base.folderId = entity.id;
  if (entity.type === "thought") base.action = "open_thoughts";
  return base;
}

const TYPE_PRIORITY: Record<ReferenceEntityType, number> = {
  task: 7,
  reminder: 6,
  note: 5,
  task_list: 4,
  list: 4,
  link: 3,
  media: 3,
  greengo: 3,
  sus: 3,
  vocab: 3,
  offended: 3,
  clip: 2,
  folder: 2,
  thought: 2,
  app: 1,
  tab: 1,
  settings: 1,
  customize: 1,
  workspace: 1,
};

const SKIP_PROSE_AUTO_MATCH_TYPES = new Set<ReferenceEntityType>([
  "workspace",
  "app",
  "tab",
  "settings",
  "customize",
  "clip",
]);

export function resolveReferenceTargetFromIndex(
  index: ReferenceIndex | null | undefined,
  hint: DailyInsightReferenceFields & {
    workspaceName?: string | null;
    text?: string | null;
    detail?: string | null;
  }
): ReferenceRouteTarget {
  const combinedText = [hint.text ?? "", hint.detail ?? ""].filter(Boolean).join(" ").trim();
  const combinedLower = combinedText.toLowerCase();

  if (!index) {
    return {
      workspaceId: hint.workspaceId ?? null,
      workspaceName: hint.workspaceName ?? null,
      targetTab: normalizeTabId(hint.targetTab) ?? "TaskFlow",
      view: hint.view ?? null,
      folderId: hint.folderId ?? null,
      listId: hint.listId ?? null,
      itemId: hint.itemId ?? null,
      itemType: hint.itemType ?? null,
    };
  }

  // 1. Resolve workspaceId explicitly or by name.
  let workspaceId = hint.workspaceId && index.workspaces.some((w) => w.id === hint.workspaceId)
    ? hint.workspaceId
    : null;

  if (!workspaceId && hint.workspaceName) {
    const wsLower = hint.workspaceName.trim().toLowerCase();
    if (wsLower && wsLower !== "all workspaces") {
      const matchedWs =
        index.workspaces.find((w) => w.label.toLowerCase() === wsLower) ??
        index.workspaces.find((w) => w.name.toLowerCase() === wsLower) ??
        index.workspaces.find((w) => wsLower.includes(w.name.toLowerCase()));
      if (matchedWs) workspaceId = matchedWs.id;
    }
  }

  if (!workspaceId && combinedLower) {
    const sortedWs = [...index.workspaces].sort((a, b) => b.name.length - a.name.length);
    for (const ws of sortedWs) {
      if (ws.name.length >= 4 && !COMMON_STOP_WORDS.has(ws.name.toLowerCase())) {
        if (containsWholePhrase(combinedLower, ws.name.toLowerCase())) {
          workspaceId = ws.id;
          break;
        }
      }
    }
  }

  // 2. Validate explicit itemId if supplied.
  if (hint.itemId && hint.itemType) {
    const exact = index.byKey.get(entityKey(hint.itemType, hint.itemId));
    if (exact) {
      return {
        ...entityToTarget(exact),
        targetTab: normalizeTabId(hint.targetTab) ?? exact.targetTab,
        view: hint.view ?? exact.view ?? null,
      };
    }
  }
  if (hint.listId) {
    const tl =
      index.byKey.get(entityKey("task_list", hint.listId)) ??
      index.byKey.get(entityKey("list", hint.listId));
    if (tl) return entityToTarget(tl);
  }
  if (hint.folderId) {
    const folder = index.byKey.get(entityKey("folder", hint.folderId));
    if (folder) return entityToTarget(folder);
  }

  // 3. Deterministic fallback matching against real entities using text + detail.
  if (combinedLower) {
    const candidates = index.entities.filter((e) => {
      if (SKIP_PROSE_AUTO_MATCH_TYPES.has(e.type)) return false;
      if (workspaceId && e.workspaceId && e.workspaceId !== workspaceId) return false;
      const lower = e.label.toLowerCase();
      if (lower.length < 3 || COMMON_STOP_WORDS.has(lower)) return false;
      return containsWholePhrase(combinedLower, lower);
    });

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const lenDiff = b.label.length - a.label.length;
        if (lenDiff !== 0) return lenDiff;
        return (TYPE_PRIORITY[b.type] ?? 0) - (TYPE_PRIORITY[a.type] ?? 0);
      });
      const best = candidates[0];
      return entityToTarget(best);
    }
  }

  // 4. Contextual reminders / thoughts / tab fallbacks.
  let inferredTab = normalizeTabId(hint.targetTab);
  let inferredView: ReminderView | null = hint.view ?? null;

  if (!inferredTab && combinedLower) {
    if (combinedLower.includes("overdue reminder")) {
      inferredTab = "TaskFlow";
      inferredView = inferredView ?? "overdue";
    } else if (combinedLower.includes("reminder")) {
      inferredTab = "TaskFlow";
      if (combinedLower.includes("overdue")) inferredView = inferredView ?? "overdue";
      else if (combinedLower.includes("today")) inferredView = inferredView ?? "today";
      else inferredView = inferredView ?? "today";
    } else if (combinedLower.includes("note")) {
      inferredTab = "Notes";
    } else if (combinedLower.includes("track record")) {
      inferredTab = "Track record";
    } else if (combinedLower.includes("link")) {
      inferredTab = "Links";
    } else if (combinedLower.includes("media")) {
      inferredTab = "Media";
    } else if (combinedLower.includes("clipboard")) {
      inferredTab = "Clipboard";
    } else if (/\blists?\b/.test(combinedLower) && !combinedLower.includes("task list")) {
      inferredTab = "Lists";
    }
  }

  if (hint.itemId && !index.entities.some((e) => e.id === hint.itemId)) {
    return {
      workspaceId,
      targetTab: inferredTab ?? "TaskFlow",
      view: inferredView,
      missingItemLabel: hint.text ?? "Referenced item",
    };
  }

  return {
    workspaceId,
    targetTab: inferredTab ?? "TaskFlow",
    view: inferredView,
    folderId: hint.folderId ?? null,
    listId: hint.listId ?? null,
  };
}

export async function resolveExplicitTargetOnDemand(
  target: ReferenceRouteTarget
): Promise<ReferenceRouteTarget> {
  if (!target.missingItemLabel || !target.itemId || !target.itemType) {
    return target;
  }
  const idx = await loadReferenceIndex();
  const matched = idx.byKey.get(entityKey(target.itemType, target.itemId));
  return matched ? entityToTarget(matched) : target;
}

export async function navigateToReference(
  target: ReferenceRouteTarget,
  navigate: (to: string) => void,
  options?: { onBeforeNavigate?: () => void }
): Promise<"opened_workspaces" | "opened_thoughts" | "navigated"> {
  if (target.action === "open_workspaces") {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-open-workspaces"));
    }
    return "opened_workspaces";
  }

  if (target.action === "open_thoughts") {
    if (target.workspaceId && target.workspaceId !== getActiveWorkspaceId()) {
      await switchWorkspace(target.workspaceId);
    }
    options?.onBeforeNavigate?.();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-open-thoughts"));
    }
    return "opened_thoughts";
  }

  if (target.workspaceId && target.workspaceId !== getActiveWorkspaceId()) {
    await switchWorkspace(target.workspaceId);
  }
  const route = buildHomeReferenceRoute(target);
  options?.onBeforeNavigate?.();
  navigate(route);
  return "navigated";
}

export type ReferenceTextSegment =
  | { kind: "text"; text: string }
  | { kind: "ref"; label: string; target: ReferenceRouteTarget };

interface SpanMatch {
  start: number;
  end: number;
  label: string;
  target: ReferenceRouteTarget;
  weight: number;
}

const TAB_PHRASES: Array<{ phrase: string; target: ReferenceRouteTarget }> = [
  { phrase: "Overdue reminders", target: { targetTab: "TaskFlow", view: "overdue" } },
  { phrase: "Reminders today", target: { targetTab: "TaskFlow", view: "today" } },
  { phrase: "Daily insights", target: { targetTab: "Daily insights" } },
  { phrase: "Track record", target: { targetTab: "Track record" } },
  { phrase: "TaskFlow", target: { targetTab: "TaskFlow" } },
  { phrase: "Task lists", target: { targetTab: "TaskFlow" } },
];

/**
 * Splits a plain text snippet (after markdown inline formatting) into plain text and
 * verified inline reference links pointing to real Panga items/tabs.
 */
export function extractReferenceSegments(
  text: string,
  index: ReferenceIndex | null | undefined,
  activeWorkspaceId?: string
): ReferenceTextSegment[] {
  if (!text) return [];
  const spans: SpanMatch[] = [];

  // 1. Explicit semantic reference tokens: [[ref:type:id|Label]] or [[ref:type:id]]
  const tokenRe = /\[\[ref:([a-z_]+):([^|\]]+)(?:\|([^\]]+))?\]\]/gi;
  let tm: RegExpExecArray | null;
  while ((tm = tokenRe.exec(text)) !== null) {
    const rawType = tm[1].toLowerCase() as ReferenceEntityType;
    const rawId = tm[2].trim();
    const explicitLabel = tm[3]?.trim();
    const matched = index?.byKey.get(entityKey(rawType, rawId));
    if (matched) {
      spans.push({
        start: tm.index,
        end: tokenRe.lastIndex,
        label: explicitLabel || matched.label,
        target: entityToTarget(matched),
        weight: 1000 + tm[0].length,
      });
    } else if (rawType === "workspace" && index) {
      const ws = index.workspaces.find((w) => w.id === rawId);
      if (ws) {
        spans.push({
          start: tm.index,
          end: tokenRe.lastIndex,
          label: explicitLabel || ws.label,
          target: { workspaceId: ws.id, workspaceName: ws.label, targetTab: "TaskFlow", listId: ws.firstOpenListId },
          weight: 1000 + tm[0].length,
        });
      }
    } else {
      const staticTarget = resolveStaticReferenceTarget(rawType, rawId, explicitLabel);
      if (staticTarget) {
        spans.push({
          start: tm.index,
          end: tokenRe.lastIndex,
          label: explicitLabel || rawId,
          target: staticTarget,
          weight: 1000 + tm[0].length,
        });
      }
    }
  }

  // Strip explicit [[ref:...]] token brackets from fallback matching regions by checking overlap later.
  // 2. Match explicit tab phrases
  for (const tp of TAB_PHRASES) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(tp.phrase)}(?![\\p{L}\\p{N}_])`, "giu");
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      spans.push({
        start: m.index,
        end: re.lastIndex,
        label: m[0],
        target: tp.target,
        weight: 200 + m[0].length,
      });
    }
  }

  // 3. Match real entities from index (prefer active workspace when ambiguous).
  if (index && index.entities.length > 0) {
    // Deduplicate labels preferring active workspace & higher entity priority
    const bestByLabelLower = new Map<string, IndexedEntity>();
    for (const ent of index.entities) {
      if (SKIP_PROSE_AUTO_MATCH_TYPES.has(ent.type)) continue;
      const lower = ent.label.toLowerCase();
      if (lower.length < 4 || COMMON_STOP_WORDS.has(lower)) {
        // Allow 3-char matches only if non-alpha chars exist (e.g. "#42", "Q1!")
        if (!(ent.label.length >= 3 && /[^a-zA-Z]/.test(ent.label))) continue;
      }
      const prev = bestByLabelLower.get(lower);
      if (!prev) {
        bestByLabelLower.set(lower, ent);
        continue;
      }
      const entActive = ent.workspaceId === activeWorkspaceId ? 1 : 0;
      const prevActive = prev.workspaceId === activeWorkspaceId ? 1 : 0;
      if (entActive !== prevActive) {
        if (entActive > prevActive) bestByLabelLower.set(lower, ent);
      } else if ((TYPE_PRIORITY[ent.type] ?? 0) > (TYPE_PRIORITY[prev.type] ?? 0)) {
        bestByLabelLower.set(lower, ent);
      }
    }

    for (const ent of bestByLabelLower.values()) {
      const re = new RegExp(
        `(?<![\\p{L}\\p{N}_])${escapeRegExp(ent.label)}(?![\\p{L}\\p{N}_])`,
        "giu"
      );
      let m: RegExpExecArray | null;
      let count = 0;
      while ((m = re.exec(text)) !== null && count < 4) {
        count++;
        spans.push({
          start: m.index,
          end: re.lastIndex,
          label: m[0],
          target: entityToTarget(ent),
          weight: (TYPE_PRIORITY[ent.type] ?? 1) * 10 + m[0].length,
        });
      }
    }
  }

  if (spans.length === 0) {
    return [{ kind: "text", text }];
  }

  // Resolve overlaps: highest weight first, then earliest start.
  spans.sort((a, b) => b.weight - a.weight || a.start - b.start);
  const chosen: SpanMatch[] = [];
  for (const s of spans) {
    if (chosen.some((c) => s.start < c.end && s.end > c.start)) continue;
    chosen.push(s);
    if (chosen.length >= 8) break;
  }
  chosen.sort((a, b) => a.start - b.start);

  const out: ReferenceTextSegment[] = [];
  let cursor = 0;
  for (const s of chosen) {
    if (s.start > cursor) {
      out.push({ kind: "text", text: text.slice(cursor, s.start) });
    }
    out.push({ kind: "ref", label: s.label, target: s.target });
    cursor = s.end;
  }
  if (cursor < text.length) {
    out.push({ kind: "text", text: text.slice(cursor) });
  }
  return out;
}

export type ExplicitHypertextSegment =
  | { kind: "text"; text: string; start: number; end: number }
  | { kind: "ref"; label: string; target: ReferenceRouteTarget; start: number; end: number }
  | { kind: "url"; label: string; url: string; start: number; end: number };

export function sanitizeExternalHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    /* invalid url */
  }
  return null;
}

/**
 * Splits text into plain text spans and ONLY explicit hypertext links:
 * `[[ref:type:id|Label]]` / `[[ref:type:id]]` and Markdown `[Label](https://...)`.
 * Exact character offsets are preserved so inline word click-to-edit still aligns.
 */
export function extractExplicitHypertextSegments(
  text: string,
  index: ReferenceIndex | null | undefined
): ExplicitHypertextSegment[] {
  if (!text) return [];
  const matches: Array<
    | { kind: "ref"; start: number; end: number; label: string; target: ReferenceRouteTarget }
    | { kind: "url"; start: number; end: number; label: string; url: string }
  > = [];

  const refRe = /\[\[ref:([a-z_]+):([^|\]]+)(?:\|([^\]]+))?\]\]/gi;
  let rm: RegExpExecArray | null;
  while ((rm = refRe.exec(text)) !== null) {
    const rawType = rm[1].toLowerCase() as ReferenceEntityType;
    const rawId = rm[2].trim();
    const explicitLabel = rm[3]?.trim();
    const matched = index?.byKey.get(entityKey(rawType, rawId));
    let target: ReferenceRouteTarget;
    if (matched) {
      target = entityToTarget(matched);
    } else if (rawType === "workspace") {
      const ws = index?.workspaces.find((w) => w.id === rawId);
      target = ws
        ? { workspaceId: ws.id, workspaceName: ws.label, targetTab: "TaskFlow", listId: ws.firstOpenListId }
        : { workspaceId: rawId, targetTab: "TaskFlow" };
    } else if (rawType === "thought") {
      target = { action: "open_thoughts", itemId: rawId, itemType: "thought" };
    } else {
      const staticTarget = resolveStaticReferenceTarget(rawType, rawId, explicitLabel);
      target = staticTarget ?? {
        targetTab: inferTabFromType(rawType),
        itemId: rawId,
        itemType: rawType,
        missingItemLabel: explicitLabel || rawId,
      };
    }
    matches.push({
      kind: "ref",
      start: rm.index,
      end: refRe.lastIndex,
      label: explicitLabel || matched?.label || rawId,
      target,
    });
  }

  const mdLinkRe = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi;
  let lm: RegExpExecArray | null;
  while ((lm = mdLinkRe.exec(text)) !== null) {
    const safeUrl = sanitizeExternalHttpUrl(lm[2]);
    if (!safeUrl) continue;
    matches.push({
      kind: "url",
      start: lm.index,
      end: mdLinkRe.lastIndex,
      label: lm[1].trim() || safeUrl,
      url: safeUrl,
    });
  }

  if (matches.length === 0) {
    return [{ kind: "text", text, start: 0, end: text.length }];
  }

  matches.sort((a, b) => a.start - b.start);
  const chosen: typeof matches = [];
  for (const m of matches) {
    if (chosen.some((c) => m.start < c.end && m.end > c.start)) continue;
    chosen.push(m);
  }

  const out: ExplicitHypertextSegment[] = [];
  let cursor = 0;
  for (const m of chosen) {
    if (m.start > cursor) {
      out.push({ kind: "text", text: text.slice(cursor, m.start), start: cursor, end: m.start });
    }
    out.push(m);
    cursor = m.end;
  }
  if (cursor < text.length) {
    out.push({ kind: "text", text: text.slice(cursor), start: cursor, end: text.length });
  }
  return out;
}

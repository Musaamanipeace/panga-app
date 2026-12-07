import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { isTaskArchived, isTaskListArchived, type TaskPriority } from "../../data/db";
import {
  addSubtaskInWorkspace,
  archiveTaskInWorkspace,
  archiveTaskListInWorkspace,
  collectGlobalWorkspaceSnapshot,
  createTaskInWorkspace,
  deleteTaskInWorkspace,
  deleteTaskListInWorkspace,
  getTaskTreeInWorkspace,
  isGodWorkspaceMode,
  renameTaskListInWorkspace,
  toggleTaskCompletionInWorkspace,
  updateTaskInWorkspace,
} from "../../data/globalWorkspace";
import {
  listAllTasks,
  moveTask,
  normalizeTaskPriority,
  toggleTaskCompleted,
  type Task,
  type TaskNode,
} from "../../data/tasks";
import {
  createTaskList,
  listTaskLists,
  type TaskList,
} from "../../data/taskLists";
import {
  TONE_PRESETS,
  completeReminder,
  createReminder,
  deleteReminder,
  isReminderTimed,
  listReminders,
  startOfLocalDay,
  viewOf,
  type Reminder,
  type ReminderRecurrence,
} from "../../data/reminders";
import { describeRecurrence, occurrencesBetween } from "../../data/recurrence";
import { switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, getActiveWorkspaceId } from "../../data/workspaceState";
import { ProofreadTrigger } from "../Proofread";
import {
  confirmAction,
  confirmDelete,
  copyToClipboard,
  showToast,
  useAsync,
} from "../ui";
import {
  MoveMultipleWorkspacesModal,
  MoveWorkspaceModal,
  canMoveAcrossWorkspaces,
} from "../MoveToWorkspaceButton";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import {
  AddFab,
  BottomNavBar,
  BottomPanel,
  BulkActionBar,
  IconBell,
  IconCalendar,
  IconPriority,
  IconTasks,
  SectionShell,
  SkeletonCard,
  useMultiSelect,
  type BulkActionItem,
  type SkeletonMenuItem,
} from "../skeleton";
import HomeRemindersTab, { type EmbeddedRemindersMeta } from "./HomeRemindersTab";

interface WorkspaceTaskGroup {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  lists: TaskList[];
  archivedLists: TaskList[];
  tasks: Task[];
  archivedTasks: Task[];
}

interface SelectedListRef {
  workspaceId: string;
  listId: string;
}

function formatPriorityLabel(priority?: TaskPriority | null): string {
  if (priority === "high") return "High";
  if (priority === "medium") return "Medium";
  if (priority === "low") return "Low";
  return "";
}

function priorityMetaClass(priority?: TaskPriority | null): string | undefined {
  if (priority === "high") return "sk-meta-priority-high";
  if (priority === "medium") return "sk-meta-priority-medium";
  return undefined;
}

function splitWorkspaceTaskRows(
  workspaceId: string,
  workspaceName: string,
  isMain: boolean,
  rawLists: TaskList[],
  rawTasks: Task[]
): WorkspaceTaskGroup {
  const archivedLists = rawLists.filter((l) => isTaskListArchived(l));
  const lists = rawLists.filter((l) => !isTaskListArchived(l));
  const archivedListIds = new Set(archivedLists.map((l) => l.id));
  const tasks = rawTasks.filter((t) => !isTaskArchived(t, archivedListIds));
  const directlyArchived = rawTasks.filter((t) => Boolean(t.archivedAt) && !archivedListIds.has(t.listId ?? ""));
  const archivedIdsSet = new Set(directlyArchived.map((t) => t.id));
  const archivedTasks = directlyArchived.filter((t) => !t.parentId || !archivedIdsSet.has(t.parentId));
  return {
    workspaceId,
    workspaceName,
    isMain,
    lists,
    archivedLists,
    tasks,
    archivedTasks,
  };
}

interface RemindersSummary {
  total: number;
  today: number;
  overdue: number;
}

type RepeatChoice = "none" | ReminderRecurrence["freq"];

function toDateInputValue(epochMs: number | null | undefined): string {
  if (!epochMs) return "";
  const d = new Date(epochMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function fromDateInputValue(val: string): number | null {
  if (!val) return null;
  const [y, m, d] = val.split("-").map(Number);
  if (!y || !m || !d) return null;
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  return Number.isFinite(dt.getTime()) ? dt.getTime() : null;
}

function combineDateAndTime(dateStr: string, timeStr: string): number {
  const baseDate = dateStr || toDateInputValue(Date.now());
  const [y, m, d] = baseDate.split("-").map(Number);
  const [hh, mm] = (timeStr || "09:00").split(":").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1, Number.isFinite(hh) ? hh : 9, Number.isFinite(mm) ? mm : 0, 0, 0);
  return dt.getTime();
}

function formatShortDate(epochMs: number): string {
  const today = startOfLocalDay(Date.now());
  const day = startOfLocalDay(epochMs);
  if (day === today) return "Today";
  if (day === today + 86_400_000) return "Tomorrow";
  if (day === today - 86_400_000) return "Yesterday";
  return new Date(epochMs).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatTaskTreeLines(nodes: TaskNode[], depth = 0): string[] {
  const lines: string[] = [];
  const indent = "  ".repeat(depth);
  for (const node of nodes) {
    const box = node.task.completed ? "[x]" : "[ ]";
    lines.push(`${indent}- ${box} ${node.task.title}`);
    if (node.children.length > 0) {
      lines.push(...formatTaskTreeLines(node.children, depth + 1));
    }
  }
  return lines;
}

function formatTaskListForCopy(title: string, listTasks: Task[]): string {
  const byId = new Map<string, TaskNode>();
  const roots: TaskNode[] = [];
  for (const t of listTasks) byId.set(t.id, { task: t, children: [] });
  for (const t of listTasks) {
    const n = byId.get(t.id)!;
    if (t.parentId && byId.has(t.parentId)) byId.get(t.parentId)!.children.push(n);
    else roots.push(n);
  }
  const sortNodes = (nodes: TaskNode[]) => {
    nodes.sort((a, b) => a.task.order - b.task.order || a.task.createdAt - b.task.createdAt);
    for (const child of nodes) sortNodes(child.children);
  };
  sortNodes(roots);
  const lines = formatTaskTreeLines(roots);
  return lines.length > 0 ? `# ${title}\n${lines.join("\n")}` : title;
}

function formatTaskNodeForCopy(node: TaskNode): string {
  if (node.children.length === 0) return node.task.title;
  return [node.task.title, ...formatTaskTreeLines(node.children, 1)].join("\n");
}

function countSubtasksStats(children: TaskNode[]): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const c of children) {
    total += 1;
    if (c.task.completed) done += 1;
    if (c.children.length > 0) {
      const nested = countSubtasksStats(c.children);
      done += nested.done;
      total += nested.total;
    }
  }
  return { done, total };
}

function nodeContainsTask(node: TaskNode, targetId: string | null | undefined): boolean {
  if (!targetId) return false;
  if (node.task.id === targetId) return true;
  return node.children.some((c) => nodeContainsTask(c, targetId));
}

function nodeMatchesQuery(node: TaskNode, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (
    node.task.title.toLowerCase().includes(q) ||
    node.task.notes.toLowerCase().includes(q)
  ) {
    return true;
  }
  return node.children.some((c) => nodeMatchesQuery(c, q));
}

function buildNodesFromFlatTasks(tasks: Task[]): TaskNode[] {
  const byId = new Map<string, TaskNode>();
  const roots: TaskNode[] = [];
  for (const t of tasks) byId.set(t.id, { task: t, children: [] });
  for (const t of tasks) {
    const node = byId.get(t.id)!;
    if (t.parentId && byId.has(t.parentId)) byId.get(t.parentId)!.children.push(node);
    else roots.push(node);
  }
  return roots;
}

function collectNodeTasks(nodes: TaskNode[], out: Task[] = []): Task[] {
  for (const n of nodes) {
    out.push(n.task);
    if (n.children.length > 0) collectNodeTasks(n.children, out);
  }
  return out;
}

function makeScopedTaskKey(kind: "list" | "task" | "arch-list" | "arch-task" | "cal-task" | "cal-rem", workspaceId: string, id: string): string {
  return `${kind}::${workspaceId}::${id}`;
}

function isRemindersViewParam(v?: string | null): boolean {
  return v === "reminders" || v === "today" || v === "overdue" || v === "upcoming";
}

/** TaskFlow section: Tasks, Calendar, Reminders, and Priority unified under one bottom bar. */
export default function TaskListsHome({
  initialListId,
  initialTaskId,
  initialView,
  initialReminderId,
  initialReminderFolderId,
  initialReminderView,
}: {
  /** Legacy search deep links may still pass a folder id; folders no longer exist here. */
  initialFolderId?: string | null;
  initialListId?: string | null;
  initialTaskId?: string | null;
  initialView?: string | null;
  initialReminderId?: string | null;
  initialReminderFolderId?: string | null;
  initialReminderView?: string | null;
}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);

  const loader = useCallback(async () => {
    const [reminders, workspacePayload] = await Promise.all([
      listReminders(),
      (async () => {
        if (isGodWorkspaceMode()) {
          const snap = await collectGlobalWorkspaceSnapshot();
          const groups: WorkspaceTaskGroup[] = snap.groups.map((g) =>
            splitWorkspaceTaskRows(
              g.workspace.id,
              g.label,
              g.isMain,
              g.tables.taskLists,
              g.tables.tasks
            )
          );
          return { godMode: true, groups };
        }
        const [lists, tasks] = await Promise.all([
          listTaskLists({ includeArchived: true }),
          listAllTasks({ includeArchived: true }),
        ]);
        return {
          godMode: false,
          groups: [
            splitWorkspaceTaskRows(
              getActiveWorkspaceId(),
              "Main",
              true,
              lists,
              tasks
            ),
          ],
        };
      })(),
    ]);

    const nowMs = Date.now();
    const remindersSummary: RemindersSummary = {
      total: reminders.length,
      today: reminders.filter((r) => viewOf(r, nowMs) === "today").length,
      overdue: reminders.filter((r) => viewOf(r, nowMs) === "overdue").length,
    };

    return {
      godMode: workspacePayload.godMode,
      groups: workspacePayload.groups,
      reminders,
      remindersSummary,
    };
  }, []);

  const { data, error, loading, reload } = useAsync(loader, [loader]);

  useEffect(() => {
    const onUpdate = () => void reload();
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-workspaces-updated", onUpdate);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("panga-workspaces-updated", onUpdate);
    };
  }, [reload]);

  const [tasksTab, setTasksTab] = useState<"tasks" | "calendar" | "reminders" | "priority">(() => {
    if (initialReminderId || isRemindersViewParam(initialView)) return "reminders";
    if (initialView === "calendar") return "calendar";
    if (initialView === "priority") return "priority";
    return "tasks";
  });
  const [activeReminderId, setActiveReminderId] = useState<string | null>(() => initialReminderId ?? null);
  const [remAddNonce, setRemAddNonce] = useState(0);
  const [remFoldersNonce, setRemFoldersNonce] = useState(0);
  const [remImportIcsNonce, setRemImportIcsNonce] = useState(0);
  const [remClearFolderNonce, setRemClearFolderNonce] = useState(0);
  const [remSelectNonce, setRemSelectNonce] = useState(0);
  const [remMeta, setRemMeta] = useState<EmbeddedRemindersMeta>({
    pageTitle: "Reminders",
    foldersCount: 0,
    importingIcs: false,
    inFolderFilter: false,
    selectMode: false,
    visibleCount: 0,
  });
  const [calSelectedDay, setCalSelectedDay] = useState<number>(() => startOfLocalDay(Date.now()));
  const [calExpandedMonth, setCalExpandedMonth] = useState(false);
  const [priorityNoPriorityOpen, setPriorityNoPriorityOpen] = useState(false);

  const [sel, setSel] = useState<SelectedListRef | null>(null);
  const [viewAllTasks, setViewAllTasks] = useState<boolean>(() => initialView === "all");
  const [viewArchived, setViewArchived] = useState<boolean>(() => initialView === "archived");
  const [showCompletedInAll, setShowCompletedInAll] = useState(false);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Multi-select management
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
  const [bulkMoveTarget, setBulkMoveTarget] = useState<"tasks" | "lists" | "reminders" | null>(null);
  const [bulkMoveWsKind, setBulkMoveWsKind] = useState<"task" | "taskList" | "reminder" | null>(null);
  const [bulkDueOpen, setBulkDueOpen] = useState(false);
  const [bulkDueDate, setBulkDueDate] = useState(() => toDateInputValue(Date.now()));
  const [bulkPriorityOpen, setBulkPriorityOpen] = useState(false);

  // Add bottom panel state
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState<"task" | "list">("task");
  const [addTitle, setAddTitle] = useState("");
  const [addDueDate, setAddDueDate] = useState("");
  const [addPriority, setAddPriority] = useState<TaskPriority | "">("");
  const [addTargetListKey, setAddTargetListKey] = useState("");
  const [addRemindMe, setAddRemindMe] = useState(false);
  const [addRemindTime, setAddRemindTime] = useState("09:00");
  const [addRemindRepeat, setAddRemindRepeat] = useState<RepeatChoice>("none");
  const [addRemindTone, setAddRemindTone] = useState("default");
  const addInputRef = useRef<HTMLInputElement>(null);

  // List rename & workspace move
  const [renameTarget, setRenameTarget] = useState<{ workspaceId: string; list: TaskList } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [moveWorkspaceTarget, setMoveWorkspaceTarget] = useState<{
    kind: "task" | "taskList";
    id: string;
    label: string;
    workspaceId: string;
  } | null>(null);

  // Task editing / due-date / priority / subtask / move sheets
  const [editTaskTarget, setEditTaskTarget] = useState<{ workspaceId: string; task: Task } | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState("");
  const [editTaskNotes, setEditTaskNotes] = useState("");
  const [editTaskDueDate, setEditTaskDueDate] = useState("");
  const [editTaskPriority, setEditTaskPriority] = useState<TaskPriority | "">("");

  const [dueTaskTarget, setDueTaskTarget] = useState<{ workspaceId: string; task: Task } | null>(null);
  const [dueTaskDate, setDueTaskDate] = useState("");

  const [priorityTaskTarget, setPriorityTaskTarget] = useState<{ workspaceId: string; task: Task } | null>(null);

  const [subtaskParent, setSubtaskParent] = useState<{ workspaceId: string; parentTask: Task } | null>(null);
  const [subtaskDraft, setSubtaskDraft] = useState("");
  const subtaskInputRef = useRef<HTMLInputElement>(null);

  const [moveTaskTarget, setMoveTaskTarget] = useState<{ workspaceId: string; task: Task } | null>(null);

  const godMode = data?.godMode ?? false;
  const groups: WorkspaceTaskGroup[] = useMemo(() => data?.groups ?? [], [data]);
  const reminders: Reminder[] = useMemo(() => data?.reminders ?? [], [data]);
  const mainGroup = groups.find((g) => g.isMain) ?? groups[0] ?? null;
  const remindersSummary: RemindersSummary = data?.remindersSummary ?? { total: 0, today: 0, overdue: 0 };

  useEffect(() => {
    exitSelectMode();
  }, [tasksTab, sel?.workspaceId, sel?.listId, viewAllTasks, viewArchived, calSelectedDay, exitSelectMode]);

  const prevNavRef = useRef<{ view: string | null | undefined; remId: string | null | undefined }>({
    view: initialView,
    remId: initialReminderId,
  });

  useEffect(() => {
    const prev = prevNavRef.current;
    prevNavRef.current = { view: initialView, remId: initialReminderId };

    if (initialReminderId || isRemindersViewParam(initialView)) {
      setTasksTab("reminders");
      setActiveReminderId(initialReminderId ?? null);
      setViewAllTasks(false);
      setViewArchived(false);
      setSel(null);
      setHighlightedTaskId(null);
    } else if (initialView === "all") {
      setTasksTab("tasks");
      setViewAllTasks(true);
      setViewArchived(false);
      setSel(null);
      setHighlightedTaskId(null);
    } else if (initialView === "archived") {
      setTasksTab("tasks");
      setViewArchived(true);
      setViewAllTasks(false);
      setSel(null);
      setHighlightedTaskId(null);
    } else if (initialView === "calendar") {
      setTasksTab("calendar");
      setViewAllTasks(false);
      setViewArchived(false);
      setSel(null);
      setHighlightedTaskId(null);
    } else if (initialView === "priority") {
      setTasksTab("priority");
      setViewAllTasks(false);
      setViewArchived(false);
      setSel(null);
      setHighlightedTaskId(null);
    } else if (prev.view || prev.remId) {
      setTasksTab("tasks");
      setActiveReminderId(null);
      setViewAllTasks(false);
      setViewArchived(false);
      setSel(null);
      setHighlightedTaskId(null);
    }
  }, [initialReminderId, initialView]);

  const appliedInitialTargetRef = useRef<string | null>(null);

  // Search results or reference links select a list / highlight a specific task directly.
  useEffect(() => {
    if (!initialListId && !initialTaskId) {
      appliedInitialTargetRef.current = null;
      return;
    }
    if (!data) return;
    const targetKey = `${initialListId ?? ""}::${initialTaskId ?? ""}`;
    if (appliedInitialTargetRef.current === targetKey) return;

    if (initialTaskId) {
      for (const g of data.groups) {
        const allTasks = [...g.tasks, ...g.archivedTasks];
        const allLists = [...g.lists, ...g.archivedLists];
        const targetTask = allTasks.find((t) => t.id === initialTaskId);
        if (targetTask) {
          appliedInitialTargetRef.current = targetKey;
          setTasksTab("tasks");
          setViewAllTasks(false);
          setViewArchived(false);
          if (targetTask.listId && allLists.some((l) => l.id === targetTask.listId)) {
            setSel({ workspaceId: g.workspaceId, listId: targetTask.listId });
          } else if (initialListId && allLists.some((l) => l.id === initialListId)) {
            setSel({ workspaceId: g.workspaceId, listId: initialListId });
          } else if (targetTask.archivedAt) {
            setViewArchived(true);
            setSel(null);
          } else if (g.lists[0]) {
            setSel({ workspaceId: g.workspaceId, listId: g.lists[0].id });
          }
          setHighlightedTaskId(targetTask.id);
          return;
        }
      }
    }
    if (initialListId) {
      for (const g of data.groups) {
        if ([...g.lists, ...g.archivedLists].some((l) => l.id === initialListId)) {
          appliedInitialTargetRef.current = targetKey;
          setTasksTab("tasks");
          setViewAllTasks(false);
          setViewArchived(false);
          setSel({ workspaceId: g.workspaceId, listId: initialListId });
          setHighlightedTaskId(null);
          return;
        }
      }
    }
  }, [data, initialListId, initialTaskId]);

  const countsByKey = useMemo(() => {
    const map: Record<string, { active: number; completed: number }> = {};
    for (const g of groups) {
      for (const t of g.tasks) {
        const key = `${g.workspaceId}:${t.listId ?? ""}`;
        if (!map[key]) map[key] = { active: 0, completed: 0 };
        map[key][t.completed ? "completed" : "active"]++;
      }
    }
    return map;
  }, [groups]);

  const totalOpenTasks = useMemo(
    () => groups.reduce((sum, g) => sum + g.tasks.filter((t) => !t.completed).length, 0),
    [groups]
  );

  const allListOptions = useMemo(() => {
    const opts: { key: string; workspaceId: string; listId: string; label: string }[] = [];
    for (const g of groups) {
      for (const l of g.lists) {
        opts.push({
          key: `${g.workspaceId}:${l.id}`,
          workspaceId: g.workspaceId,
          listId: l.id,
          label: godMode ? `${l.title} (${g.workspaceName})` : l.title,
        });
      }
    }
    return opts;
  }, [groups, godMode]);

  const selectedGroup = sel ? groups.find((g) => g.workspaceId === sel.workspaceId) ?? null : null;
  const selectedList = sel && selectedGroup
    ? selectedGroup.lists.find((l) => l.id === sel.listId) ??
      selectedGroup.archivedLists.find((l) => l.id === sel.listId) ??
      null
    : null;

  const openAddPanel = useCallback(
    (mode: "task" | "list" = "task") => {
      setAddMode(mode);
      setAddTitle("");
      setAddPriority("");
      if (tasksTab === "calendar") {
        setAddDueDate(toDateInputValue(calSelectedDay));
      }
      if (selectedList && selectedGroup && !isTaskListArchived(selectedList)) {
        setAddTargetListKey(`${selectedGroup.workspaceId}:${selectedList.id}`);
      } else if (allListOptions[0]) {
        setAddTargetListKey((prev) => prev && allListOptions.some((o) => o.key === prev) ? prev : allListOptions[0].key);
      } else {
        setAddTargetListKey("");
      }
      setAddOpen(true);
      window.setTimeout(() => {
        focusComposerSync(addInputRef.current, {
          label: mode === "list" ? "Task list" : "Task",
        });
      }, 20);
    },
    [allListOptions, calSelectedDay, selectedGroup, selectedList, tasksTab]
  );

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    const title = addTitle.trim();
    if (!title) return;

    if (addMode === "list") {
      const created = await createTaskList({ title });
      setAddTitle("");
      setAddOpen(false);
      await reload();
      if (created?.id) {
        setViewAllTasks(false);
        setSel({ workspaceId: getActiveWorkspaceId(), listId: created.id });
      }
      showToast(`Created list "${title}"`, "success");
      return;
    }

    if (addRemindMe) {
      const triggerAt = combineDateAndTime(addDueDate, addRemindTime);
      const recurrence: ReminderRecurrence | null =
        addRemindRepeat === "none"
          ? null
          : { freq: addRemindRepeat, interval: 1, anchorAt: triggerAt };
      await createReminder({
        message: title,
        triggerAt,
        timed: true,
        toneId: addRemindTone,
        recurrence,
        linkedEntityType: null,
        linkedEntityId: null,
      });
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      await reload();
      setAddTitle("");
      showToast(`Reminder saved for ${formatShortDate(triggerAt)}`, "success");
      window.setTimeout(() => {
        focusComposerSync(addInputRef.current, { label: "Task" });
      }, 10);
      return;
    }

    let targetWorkspaceId = selectedGroup?.workspaceId ?? getActiveWorkspaceId();
    let targetListId: string | null = selectedList?.id ?? null;

    if (!targetListId) {
      const picked = allListOptions.find((o) => o.key === addTargetListKey) ?? allListOptions[0];
      if (picked) {
        targetWorkspaceId = picked.workspaceId;
        targetListId = picked.listId;
      } else {
        const createdList = await createTaskList({ title: "General" });
        targetWorkspaceId = getActiveWorkspaceId();
        targetListId = createdList.id;
      }
    }

    await createTaskInWorkspace(targetWorkspaceId, {
      listId: targetListId,
      title,
      dueDate: fromDateInputValue(addDueDate),
      priority: normalizeTaskPriority(addPriority),
    });
    setAddTitle("");
    await reload();
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
    showToast(`Added "${title}"`, "success");
    window.setTimeout(() => {
      focusComposerSync(addInputRef.current, { label: "Task" });
    }, 10);
  }

  async function commitListRename(e: React.FormEvent) {
    e.preventDefault();
    if (!renameTarget) return;
    const next = renameDraft.trim();
    const target = renameTarget;
    setRenameTarget(null);
    if (!next || next === target.list.title) return;
    await renameTaskListInWorkspace(target.workspaceId, target.list.id, next);
    await reload();
  }

  async function handleArchiveList(workspaceId: string, list: TaskList, archived: boolean) {
    await archiveTaskListInWorkspace(workspaceId, list.id, archived);
    if (archived && sel?.workspaceId === workspaceId && sel.listId === list.id) {
      setSel(null);
    }
    await reload();
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
    showToast(
      archived ? `Archived "${list.title}"` : `Restored "${list.title}"`,
      "info",
      5500,
      {
        label: "Undo",
        onClick: () => {
          void archiveTaskListInWorkspace(workspaceId, list.id, !archived).then(async () => {
            await reload();
            window.dispatchEvent(new CustomEvent("panga-data-updated"));
          });
        },
      }
    );
  }

  async function handleArchiveTask(workspaceId: string, task: Task, archived: boolean) {
    await archiveTaskInWorkspace(workspaceId, task.id, archived);
    await reload();
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
    showToast(
      archived ? `Archived "${task.title}"` : `Restored "${task.title}"`,
      "info",
      5500,
      {
        label: "Undo",
        onClick: () => {
          void archiveTaskInWorkspace(workspaceId, task.id, !archived).then(async () => {
            await reload();
            window.dispatchEvent(new CustomEvent("panga-data-updated"));
          });
        },
      }
    );
  }

  async function handleDeleteList(workspaceId: string, list: TaskList) {
    if (!(await confirmDelete({ kind: "task list", name: list.title }))) return;
    await deleteTaskListInWorkspace(workspaceId, list.id);
    if (sel?.workspaceId === workspaceId && sel.listId === list.id) setSel(null);
    await reload();
  }

  function openEditTaskSheet(workspaceId: string, task: Task) {
    setEditTaskTarget({ workspaceId, task });
    setEditTaskTitle(task.title);
    setEditTaskNotes(task.notes ?? "");
    setEditTaskDueDate(toDateInputValue(task.dueDate));
    setEditTaskPriority(task.priority ?? "");
  }

  async function commitEditTask(e: React.FormEvent) {
    e.preventDefault();
    if (!editTaskTarget) return;
    const nextTitle = editTaskTitle.trim();
    if (!nextTitle) return;
    await updateTaskInWorkspace(editTaskTarget.workspaceId, editTaskTarget.task.id, {
      title: nextTitle,
      notes: editTaskNotes,
      dueDate: fromDateInputValue(editTaskDueDate),
      priority: normalizeTaskPriority(editTaskPriority),
    });
    setEditTaskTarget(null);
    await reload();
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }

  function openDueDateSheet(workspaceId: string, task: Task) {
    setDueTaskTarget({ workspaceId, task });
    setDueTaskDate(toDateInputValue(task.dueDate));
  }

  async function commitDueDate(nextDateStr: string) {
    if (!dueTaskTarget) return;
    await updateTaskInWorkspace(dueTaskTarget.workspaceId, dueTaskTarget.task.id, {
      dueDate: fromDateInputValue(nextDateStr),
    });
    setDueTaskTarget(null);
    await reload();
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }

  function openPrioritySheet(workspaceId: string, task: Task) {
    setPriorityTaskTarget({ workspaceId, task });
  }

  async function commitPriority(nextPriority: TaskPriority | null) {
    if (!priorityTaskTarget) return;
    await updateTaskInWorkspace(priorityTaskTarget.workspaceId, priorityTaskTarget.task.id, {
      priority: normalizeTaskPriority(nextPriority),
    });
    setPriorityTaskTarget(null);
    await reload();
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }

  function openSubtaskSheet(workspaceId: string, parentTask: Task) {
    setSubtaskParent({ workspaceId, parentTask });
    setSubtaskDraft("");
    window.setTimeout(() => {
      focusComposerSync(subtaskInputRef.current, { label: "Subtask" });
    }, 20);
  }

  async function commitSubtask(e: React.FormEvent) {
    e.preventDefault();
    if (!subtaskParent) return;
    const title = subtaskDraft.trim();
    if (!title) return;
    await addSubtaskInWorkspace(subtaskParent.workspaceId, subtaskParent.parentTask.id, title);
    setSubtaskDraft("");
    setSubtaskParent(null);
    await reload();
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }

  async function moveTaskToList(workspaceId: string, task: Task, targetListId: string) {
    if (workspaceId === getActiveWorkspaceId()) {
      await moveTask(task.id, { listId: targetListId, parentId: null });
    } else {
      await deleteTaskInWorkspace(workspaceId, task.id);
      await createTaskInWorkspace(workspaceId, {
        listId: targetListId,
        title: task.title,
        notes: task.notes,
        dueDate: task.dueDate,
        priority: task.priority ?? null,
        tags: task.tags,
      });
    }
    setMoveTaskTarget(null);
    await reload();
    showToast("Task moved", "success");
  }

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_task") {
      openAddPanel("task");
      return;
    }
    if (action === "new_list") {
      openAddPanel("list");
      return;
    }
    if (action === "copy_list") {
      if (!selectedList || !selectedGroup) {
        showToast("Select a task list first to copy it.", "info");
        return;
      }
      const md = formatTaskListForCopy(
        selectedList.title,
        selectedGroup.tasks.filter((t) => t.listId === selectedList.id)
      );
      void copyToClipboard(md);
      return;
    }
    if (action === "back_to_lists") {
      if (selectedList || viewAllTasks) {
        setSel(null);
        setViewAllTasks(false);
      } else {
        showToast("Already viewing all task lists.", "info");
      }
      return;
    }
    if (action === "tick_next") {
      if (selectedList && selectedGroup) {
        const candidates = selectedGroup.tasks
          .filter((t) => t.listId === selectedList.id && !t.completed)
          .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
        const next = candidates[0];
        if (!next) {
          showToast("No active tasks to tick off.", "info");
          return;
        }
        void toggleTaskCompletionInWorkspace(selectedGroup.workspaceId, next.id).then(async () => {
          await reload();
          showToast(`Ticked off: ${next.title}`, "success");
        });
        return;
      }
      const fallbackTasks = (mainGroup?.tasks ?? []).filter((t) => !t.completed);
      fallbackTasks.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
      const next = fallbackTasks[0];
      if (!next) {
        showToast("No active tasks to tick off.", "info");
        return;
      }
      void toggleTaskCompleted(next.id).then(async () => {
        await reload();
        window.dispatchEvent(new CustomEvent("panga-data-updated"));
        showToast(`Ticked off: ${next.title}`, "success");
      });
    }
  };

  const tasksTabRef = useRef(tasksTab);
  tasksTabRef.current = tasksTab;

  useEffect(() => {
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (!detail?.action) return;
      if (detail.domain === "reminders") {
        if (tasksTabRef.current !== "reminders") {
          setTasksTab("reminders");
          setSel(null);
          setViewAllTasks(false);
          setViewArchived(false);
          if (detail.action === "add_reminder") {
            setRemAddNonce((n) => n + 1);
          }
        }
        return;
      }
      if (detail.domain !== "tasks") return;
      if (tasksTabRef.current === "reminders") {
        setTasksTab("tasks");
      }
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-context-action", onContextAction);
    return () => window.removeEventListener("panga-context-action", onContextAction);
  }, []);

  const totalLists = groups.reduce((s, g) => s + g.lists.length, 0);
  const archivedTotal = groups.reduce((s, g) => s + g.archivedLists.length + g.archivedTasks.length, 0);
  const q = searchQuery.trim().toLowerCase();
  const selectedListArchived = Boolean(selectedList && isTaskListArchived(selectedList));

  // Build maps & visible selection keys for the active TaskFlow view
  const { visibleSelectKeys, taskByScopedKey, listByScopedKey, reminderByScopedKey } = useMemo(() => {
    const taskMap = new Map<string, { workspaceId: string; task: Task }>();
    const listMap = new Map<string, { workspaceId: string; list: TaskList }>();
    const remMap = new Map<string, { workspaceId: string; reminder: Reminder }>();
    const keys: string[] = [];

    if (selectedList && selectedGroup) {
      const pool = (selectedListArchived ? selectedGroup.archivedTasks : selectedGroup.tasks).filter(
        (t) => t.listId === selectedList.id
      );
      const matchingRoots = buildNodesFromFlatTasks(pool).filter((n) => nodeMatchesQuery(n, searchQuery));
      const matchingTasks = collectNodeTasks(matchingRoots);
      for (const t of matchingTasks) {
        const k = makeScopedTaskKey("task", selectedGroup.workspaceId, t.id);
        keys.push(k);
        taskMap.set(k, { workspaceId: selectedGroup.workspaceId, task: t });
      }
    } else if (tasksTab === "calendar") {
      const todayStart = startOfLocalDay(Date.now());
      const isToday = calSelectedDay === todayStart;
      const selectedDayEnd = calSelectedDay + 86_400_000 - 1;
      for (const g of groups) {
        for (const t of g.tasks) {
          if (!t.dueDate) continue;
          if (q && !t.title.toLowerCase().includes(q) && !t.notes.toLowerCase().includes(q)) continue;
          const dueDay = startOfLocalDay(t.dueDate);
          const inOverdue = isToday && !t.completed && dueDay < todayStart;
          const inDay = dueDay === calSelectedDay;
          if (inOverdue || inDay) {
            const k = makeScopedTaskKey("cal-task", g.workspaceId, t.id);
            keys.push(k);
            taskMap.set(k, { workspaceId: g.workspaceId, task: t });
          }
        }
      }
      const nowMs = Date.now();
      for (const r of reminders) {
        if (q && !r.message.toLowerCase().includes(q) && !(r.notes ?? "").toLowerCase().includes(q)) continue;
        const inOverdue = isToday && viewOf(r, nowMs) === "overdue";
        const inDay =
          startOfLocalDay(r.triggerAt) === calSelectedDay ||
          Boolean(
            r.recurrence &&
              calSelectedDay > todayStart &&
              occurrencesBetween(
                r.recurrence,
                r.recurrence.anchorAt || r.triggerAt,
                calSelectedDay,
                selectedDayEnd,
                3
              ).length > 0
          );
        if (inOverdue || inDay) {
          const wsId = r.workspaceId ?? getActiveWorkspaceId();
          const k = makeScopedTaskKey("cal-rem", wsId, r.id);
          keys.push(k);
          remMap.set(k, { workspaceId: wsId, reminder: r });
        }
      }
    } else if (tasksTab === "priority") {
      const todayStart = startOfLocalDay(Date.now());
      for (const g of groups) {
        const listById = new Map(g.lists.map((l) => [l.id, l.title]));
        for (const t of g.tasks) {
          if (t.completed) continue;
          const listTitle = t.listId ? listById.get(t.listId) ?? "" : "";
          if (q && !t.title.toLowerCase().includes(q) && !t.notes.toLowerCase().includes(q) && !listTitle.toLowerCase().includes(q)) {
            continue;
          }
          const isOver = t.dueDate !== null && startOfLocalDay(t.dueDate) < todayStart;
          const isNoPrio = !isOver && t.priority !== "high" && t.priority !== "medium" && t.priority !== "low";
          if (isNoPrio && !priorityNoPriorityOpen) continue;
          const k = makeScopedTaskKey("task", g.workspaceId, t.id);
          keys.push(k);
          taskMap.set(k, { workspaceId: g.workspaceId, task: t });
        }
      }
    } else if (viewArchived) {
      for (const g of groups) {
        for (const l of g.archivedLists) {
          if (q && !l.title.toLowerCase().includes(q)) continue;
          const k = makeScopedTaskKey("arch-list", g.workspaceId, l.id);
          keys.push(k);
          listMap.set(k, { workspaceId: g.workspaceId, list: l });
        }
        for (const t of g.archivedTasks) {
          if (q && !t.title.toLowerCase().includes(q)) continue;
          const k = makeScopedTaskKey("arch-task", g.workspaceId, t.id);
          keys.push(k);
          taskMap.set(k, { workspaceId: g.workspaceId, task: t });
        }
      }
    } else if (viewAllTasks) {
      for (const g of groups) {
        const listTitleById = new Map(g.lists.map((l) => [l.id, l.title]));
        for (const t of g.tasks) {
          if (!showCompletedInAll && t.completed) continue;
          if (
            q &&
            !t.title.toLowerCase().includes(q) &&
            !(t.listId && (listTitleById.get(t.listId) ?? "").toLowerCase().includes(q))
          ) {
            continue;
          }
          const k = makeScopedTaskKey("task", g.workspaceId, t.id);
          keys.push(k);
          taskMap.set(k, { workspaceId: g.workspaceId, task: t });
        }
      }
    } else if (tasksTab === "tasks") {
      for (const g of groups) {
        for (const l of g.lists) {
          if (q && !l.title.toLowerCase().includes(q)) continue;
          const k = makeScopedTaskKey("list", g.workspaceId, l.id);
          keys.push(k);
          listMap.set(k, { workspaceId: g.workspaceId, list: l });
        }
      }
    }

    return {
      visibleSelectKeys: Array.from(new Set(keys)),
      taskByScopedKey: taskMap,
      listByScopedKey: listMap,
      reminderByScopedKey: remMap,
    };
  }, [
    calSelectedDay,
    groups,
    priorityNoPriorityOpen,
    q,
    reminders,
    searchQuery,
    selectedGroup,
    selectedList,
    selectedListArchived,
    showCompletedInAll,
    tasksTab,
    viewAllTasks,
    viewArchived,
  ]);

  const selectedTaskRows = useMemo(() => {
    const out: Array<{ workspaceId: string; task: Task }> = [];
    for (const key of selectedKeys) {
      const hit = taskByScopedKey.get(key);
      if (hit) out.push(hit);
    }
    return out;
  }, [selectedKeys, taskByScopedKey]);

  const selectedListRows = useMemo(() => {
    const out: Array<{ workspaceId: string; list: TaskList }> = [];
    for (const key of selectedKeys) {
      const hit = listByScopedKey.get(key);
      if (hit) out.push(hit);
    }
    return out;
  }, [listByScopedKey, selectedKeys]);

  const selectedReminderRows = useMemo(() => {
    const out: Array<{ workspaceId: string; reminder: Reminder }> = [];
    for (const key of selectedKeys) {
      const hit = reminderByScopedKey.get(key);
      if (hit) out.push(hit);
    }
    return out;
  }, [reminderByScopedKey, selectedKeys]);

  const activeSelectedCount =
    selectedTaskRows.length + selectedListRows.length + selectedReminderRows.length;
  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  if (error) return <div className="error-banner" role="alert">{String(error)}</div>;
  if (loading && !data && tasksTab !== "reminders") return <div className="empty-state">Loading task lists…</div>;

  async function moveSingleTaskWithChildren(workspaceId: string, task: Task, targetListId: string) {
    if (workspaceId === getActiveWorkspaceId()) {
      await moveTask(task.id, { listId: targetListId, parentId: null });
      // Ensure any child tasks in this tree also point to targetListId
      const wsTasks = await listAllTasks({ includeArchived: true });
      const byParent = new Map<string, Task[]>();
      for (const candidate of wsTasks) {
        if (!candidate.parentId) continue;
        const arr = byParent.get(candidate.parentId) ?? [];
        arr.push(candidate);
        byParent.set(candidate.parentId, arr);
      }
      const queue = [...(byParent.get(task.id) ?? [])];
      while (queue.length > 0) {
        const child = queue.shift()!;
        await moveTask(child.id, { listId: targetListId });
        for (const grand of byParent.get(child.id) ?? []) queue.push(grand);
      }
    } else {
      await deleteTaskInWorkspace(workspaceId, task.id);
      await createTaskInWorkspace(workspaceId, {
        listId: targetListId,
        title: task.title,
        notes: task.notes,
        dueDate: task.dueDate,
        priority: task.priority ?? null,
        tags: task.tags,
      });
    }
  }

  async function handleBulkDelete() {
    if (activeSelectedCount === 0 || bulkBusy) return;
    const total = activeSelectedCount;
    const repeatingReminders = selectedReminderRows.filter((r) => r.reminder.recurrence).length;
    const ok = await confirmAction({
      title: `Delete ${total} selected item${total === 1 ? "" : "s"}?`,
      message:
        repeatingReminders > 0
          ? `Includes ${repeatingReminders} repeating reminder${repeatingReminders === 1 ? "" : "s"} and all future repeats. Lists delete all tasks inside them. This cannot be undone.`
          : selectedListRows.length > 0
            ? "Deleting task lists removes all tasks inside them. This cannot be undone."
            : "This cannot be undone.",
      confirmLabel: "Yes, Delete",
      danger: true,
    });
    if (!ok) return;

    setBulkBusy(true);
    try {
      const selectedListIds = new Set(selectedListRows.map((r) => `${r.workspaceId}:${r.list.id}`));
      for (const row of selectedListRows) {
        await deleteTaskListInWorkspace(row.workspaceId, row.list.id);
        if (sel?.workspaceId === row.workspaceId && sel.listId === row.list.id) {
          setSel(null);
        }
      }
      // Deduplicate ancestor/descendant tasks so deleting a parent doesn't double-delete children
      const selectedTaskIdSet = new Set(
        selectedTaskRows.map((r) => `${r.workspaceId}:${r.task.id}`)
      );
      for (const row of selectedTaskRows) {
        if (row.task.listId && selectedListIds.has(`${row.workspaceId}:${row.task.listId}`)) continue;
        if (row.task.parentId && selectedTaskIdSet.has(`${row.workspaceId}:${row.task.parentId}`)) continue;
        await deleteTaskInWorkspace(row.workspaceId, row.task.id);
      }
      for (const row of selectedReminderRows) {
        await deleteReminder(row.reminder.id);
      }
      exitSelectMode();
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      showToast(`Deleted ${total} item${total === 1 ? "" : "s"}.`, "info");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkArchive(archived: boolean) {
    if (activeSelectedCount === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      for (const row of selectedListRows) {
        await archiveTaskListInWorkspace(row.workspaceId, row.list.id, archived);
        if (archived && sel?.workspaceId === row.workspaceId && sel.listId === row.list.id) {
          setSel(null);
        }
      }
      const selectedListIds = new Set(selectedListRows.map((r) => `${r.workspaceId}:${r.list.id}`));
      for (const row of selectedTaskRows) {
        if (row.task.listId && selectedListIds.has(`${row.workspaceId}:${row.task.listId}`)) continue;
        await archiveTaskInWorkspace(row.workspaceId, row.task.id, archived);
      }
      const total = selectedListRows.length + selectedTaskRows.length;
      exitSelectMode();
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      showToast(`${archived ? "Archived" : "Restored"} ${total} item${total === 1 ? "" : "s"}`, "info");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkComplete(completed: boolean) {
    if (activeSelectedCount === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      let changedTasks = 0;
      for (const row of selectedTaskRows) {
        if (row.task.completed !== completed) {
          await updateTaskInWorkspace(row.workspaceId, row.task.id, {
            completed,
            status: completed ? "completed" : "active",
            completedAt: completed ? Date.now() : null,
          });
          changedTasks += 1;
        }
      }
      const remUndos: Array<() => Promise<void>> = [];
      if (completed) {
        for (const row of selectedReminderRows) {
          const res = await completeReminder(row.reminder.id);
          remUndos.push(res.undo);
        }
      }
      const count = changedTasks + remUndos.length;
      exitSelectMode();
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      if (remUndos.length > 0) {
        showToast(`Done: ${count} item${count === 1 ? "" : "s"}`, "success", 6000, {
          label: "Undo",
          onClick: () => {
            void Promise.all(remUndos.map((fn) => fn())).then(() => reload());
          },
        });
      } else if (count > 0) {
        showToast(`${completed ? "Completed" : "Reopened"} ${count} task${count === 1 ? "" : "s"}`, "success");
      }
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkDueDate(dateValue: string) {
    if (selectedTaskRows.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const nextDue = fromDateInputValue(dateValue);
      for (const row of selectedTaskRows) {
        await updateTaskInWorkspace(row.workspaceId, row.task.id, { dueDate: nextDue });
      }
      setBulkDueOpen(false);
      exitSelectMode();
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      showToast(`Updated due date for ${selectedTaskRows.length} task${selectedTaskRows.length === 1 ? "" : "s"}`, "success");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkPriority(level: TaskPriority | null) {
    if (selectedTaskRows.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const normalized = normalizeTaskPriority(level);
      for (const row of selectedTaskRows) {
        await updateTaskInWorkspace(row.workspaceId, row.task.id, { priority: normalized });
      }
      setBulkPriorityOpen(false);
      exitSelectMode();
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      showToast(`Updated priority for ${selectedTaskRows.length} task${selectedTaskRows.length === 1 ? "" : "s"}`, "success");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkMoveTasksToList(workspaceId: string, targetListId: string) {
    const movable = selectedTaskRows.filter((r) => r.workspaceId === workspaceId && r.task.listId !== targetListId);
    if (movable.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const selectedIds = new Set(movable.map((r) => r.task.id));
      for (const row of movable) {
        if (row.task.parentId && selectedIds.has(row.task.parentId)) continue;
        await moveSingleTaskWithChildren(workspaceId, row.task, targetListId);
      }
      setBulkMoveTarget(null);
      exitSelectMode();
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      showToast(`Moved ${movable.length} task${movable.length === 1 ? "" : "s"}`, "success");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkCopy() {
    if (activeSelectedCount === 0) return;
    const chunks: string[] = [];
    for (const row of selectedListRows) {
      const g = groups.find((grp) => grp.workspaceId === row.workspaceId);
      const tasksInList = (g ? [...g.tasks, ...g.archivedTasks] : []).filter((t) => t.listId === row.list.id);
      chunks.push(formatTaskListForCopy(row.list.title, tasksInList));
    }
    for (const row of selectedTaskRows) chunks.push(row.task.title);
    for (const row of selectedReminderRows) chunks.push(row.reminder.message);
    if (chunks.length > 0) {
      await copyToClipboard(chunks.join("\n"));
    }
  }

  let pageTitle = "Lists & Tasks";
  let pageSubtitle: string | undefined;
  let onPageBack: (() => void) | undefined;
  let pageActions: SkeletonMenuItem[] = [];

  const selectMenuItem: SkeletonMenuItem | null =
    tasksTab === "reminders" && !selectedList
      ? remMeta.visibleCount || remMeta.selectMode
        ? {
            id: "select",
            label: remMeta.selectMode ? "Done selecting" : "Select",
            onSelect: () => setRemSelectNonce((n) => n + 1),
          }
        : null
      : visibleSelectKeys.length > 0 || selectMode
        ? {
            id: "select",
            label: selectMode ? "Done selecting" : "Select",
            onSelect: () => {
              if (selectMode) exitSelectMode();
              else enterSelectMode();
            },
          }
        : null;

  if (tasksTab === "calendar" && !selectedList) {
    pageTitle = "Calendar";
    pageActions = [
      ...(selectMenuItem ? [selectMenuItem] : []),
      {
        id: "cal-today",
        label: "Jump to today",
        onSelect: () => setCalSelectedDay(startOfLocalDay(Date.now())),
      },
      {
        id: "cal-mode",
        label: calExpandedMonth ? "Show week strip" : "Expand month",
        onSelect: () => setCalExpandedMonth((v) => !v),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  } else if (tasksTab === "reminders" && !selectedList) {
    pageTitle = remMeta.pageTitle || "Reminders";
    pageSubtitle = remMeta.pageSubtitle;
    onPageBack = remMeta.inFolderFilter ? () => setRemClearFolderNonce((n) => n + 1) : undefined;
    pageActions = [
      ...(selectMenuItem ? [selectMenuItem] : []),
      {
        id: "folders",
        label: remMeta.foldersCount > 0 ? `Folders (${remMeta.foldersCount})` : "Folders",
        onSelect: () => setRemFoldersNonce((n) => n + 1),
      },
      {
        id: "import",
        label: remMeta.importingIcs ? "Importing…" : "Import .ics / .zip",
        onSelect: () => setRemImportIcsNonce((n) => n + 1),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  } else if (tasksTab === "priority" && !selectedList) {
    pageTitle = "Priority";
    pageActions = [
      ...(selectMenuItem ? [selectMenuItem] : []),
      {
        id: "new-task",
        label: "Add task",
        onSelect: () => openAddPanel("task"),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  } else if (viewArchived && !selectedList) {
    pageTitle = "Archived";
    onPageBack = () => {
      setViewArchived(false);
      setViewAllTasks(false);
      setSel(null);
      setHighlightedTaskId(null);
    };
    pageActions = [
      ...(selectMenuItem ? [selectMenuItem] : []),
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  } else if (viewAllTasks && !selectedList) {
    pageTitle = "All tasks";
    onPageBack = () => {
      setViewAllTasks(false);
      setSel(null);
      setHighlightedTaskId(null);
    };
    pageActions = [
      ...(selectMenuItem ? [selectMenuItem] : []),
      {
        id: "toggle-completed",
        label: showCompletedInAll ? "Hide completed" : "Show completed",
        onSelect: () => setShowCompletedInAll((v) => !v),
      },
      {
        id: "new-list",
        label: "New list",
        onSelect: () => openAddPanel("list"),
      },
      {
        id: "archived",
        label: archivedTotal > 0 ? `Archived (${archivedTotal})` : "Archived",
        onSelect: () => {
          setViewAllTasks(false);
          setViewArchived(true);
        },
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  } else if (selectedList && selectedGroup) {
    pageTitle = selectedList.title;
    pageSubtitle = [
      selectedListArchived ? "Archived" : null,
      godMode ? selectedGroup.workspaceName : null,
    ]
      .filter(Boolean)
      .join(" · ") || undefined;
    onPageBack = () => {
      setSel(null);
      setViewAllTasks(false);
      setHighlightedTaskId(null);
    };
    const items: SkeletonMenuItem[] = [
      ...(selectMenuItem ? [selectMenuItem] : []),
      {
        id: "rename",
        label: "Rename",
        onSelect: () => {
          setRenameDraft(selectedList.title);
          setRenameTarget({ workspaceId: selectedGroup.workspaceId, list: selectedList });
        },
      },
      {
        id: "copy",
        label: "Copy",
        onSelect: () => {
          const pool = selectedListArchived ? selectedGroup.archivedTasks : selectedGroup.tasks;
          const md = formatTaskListForCopy(
            selectedList.title,
            pool.filter((t) => t.listId === selectedList.id)
          );
          void copyToClipboard(md);
        },
      },
    ];
    if (canMoveAcrossWorkspaces()) {
      items.push({
        id: "move",
        label: "Move",
        onSelect: () =>
          setMoveWorkspaceTarget({
            kind: "taskList",
            id: selectedList.id,
            label: selectedList.title,
            workspaceId: selectedGroup.workspaceId,
          }),
      });
    }
    items.push({
      id: selectedListArchived ? "restore" : "archive",
      label: selectedListArchived ? "Restore" : "Archive",
      onSelect: () => void handleArchiveList(selectedGroup.workspaceId, selectedList, !selectedListArchived),
    });
    if (godMode && !selectedGroup.isMain && selectedGroup.workspaceId !== DEFAULT_WORKSPACE_ID) {
      items.push({
        id: "open-ws",
        label: `Switch to ${selectedGroup.workspaceName}`,
        onSelect: () => void switchWorkspace(selectedGroup.workspaceId),
      });
    }
    items.push(
      {
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleDeleteList(selectedGroup.workspaceId, selectedList),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} }
    );
    pageActions = items;
  } else {
    pageActions = [
      ...(selectMenuItem ? [selectMenuItem] : []),
      {
        id: "new-list",
        label: "New list",
        onSelect: () => openAddPanel("list"),
      },
      {
        id: "archived",
        label: archivedTotal > 0 ? `Archived (${archivedTotal})` : "Archived",
        onSelect: () => {
          setViewAllTasks(false);
          setViewArchived(true);
        },
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  }

  const anySelectActive = selectMode || (tasksTab === "reminders" && !selectedList && Boolean(remMeta.selectMode));

  const openTaskMoveSheet = () => {
    const distinctWs = new Set(selectedTaskRows.map((r) => r.workspaceId));
    const singleWsId = distinctWs.size === 1 ? Array.from(distinctWs)[0] : null;
    const singleWsGroup = singleWsId ? groups.find((g) => g.workspaceId === singleWsId) ?? null : null;
    const hasDestListInSameWs = Boolean(
      singleWsGroup && singleWsGroup.lists.some((l) => selectedTaskRows.some((r) => r.task.listId !== l.id))
    );
    if (hasDestListInSameWs) {
      setBulkMoveTarget("tasks");
    } else if (canMoveAcrossWorkspaces()) {
      setBulkMoveWsKind("task");
    } else {
      showToast("Create another list or workspace first to move tasks.", "info");
    }
  };

  let bulkPrimaryActions: BulkActionItem[] = [];
  let bulkMoreActions: BulkActionItem[] = [];

  if (viewArchived && !selectedList) {
    bulkPrimaryActions = [
      {
        id: "bulk-restore",
        label: "Restore",
        onSelect: () => void handleBulkArchive(false),
      },
      {
        id: "bulk-delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleBulkDelete(),
      },
    ];
    bulkMoreActions = [{ id: "bulk-copy", label: "Copy", onSelect: () => void handleBulkCopy() }];
  } else if (selectedListArchived && selectedList) {
    bulkPrimaryActions = [
      {
        id: "bulk-restore",
        label: "Restore",
        onSelect: () => void handleBulkArchive(false),
      },
      {
        id: "bulk-delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleBulkDelete(),
      },
    ];
    bulkMoreActions = [{ id: "bulk-copy", label: "Copy", onSelect: () => void handleBulkCopy() }];
  } else if (tasksTab === "tasks" && !selectedList && !viewAllTasks) {
    // Task lists overview
    bulkPrimaryActions = [
      ...(canMoveAcrossWorkspaces()
        ? [
            {
              id: "bulk-move-ws",
              label: "Move",
              onSelect: () => setBulkMoveWsKind("taskList"),
            },
          ]
        : [
            {
              id: "bulk-archive",
              label: "Archive",
              onSelect: () => void handleBulkArchive(true),
            },
          ]),
      {
        id: "bulk-delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleBulkDelete(),
      },
    ];
    bulkMoreActions = [
      ...(canMoveAcrossWorkspaces()
        ? [
            {
              id: "bulk-archive",
              label: "Archive",
              onSelect: () => void handleBulkArchive(true),
            },
          ]
        : []),
      { id: "bulk-copy", label: "Copy", onSelect: () => void handleBulkCopy() },
    ];
  } else {
    // Tasks views (inside a list, All tasks, Priority, Calendar)
    const hasOpenTask =
      selectedTaskRows.some((r) => !r.task.completed) || selectedReminderRows.length > 0;
    const hasCompletedTask = selectedTaskRows.some((r) => r.task.completed);
    const hasTasks = selectedTaskRows.length > 0;
    const hasRemindersOnly = selectedReminderRows.length > 0 && !hasTasks;

    const canMoveTasks =
      hasTasks && (allListOptions.length > 1 || canMoveAcrossWorkspaces());
    const canMoveReminders = selectedReminderRows.length > 0 && canMoveAcrossWorkspaces();

    bulkPrimaryActions = [
      ...(canMoveTasks || canMoveReminders
        ? [
            {
              id: "bulk-move",
              label: "Move",
              onSelect: () => {
                if (hasRemindersOnly) {
                  setBulkMoveWsKind("reminder");
                } else if (hasTasks && selectedReminderRows.length > 0) {
                  setBulkMoveTarget("tasks");
                } else {
                  openTaskMoveSheet();
                }
              },
            },
          ]
        : []),
      {
        id: "bulk-delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleBulkDelete(),
      },
    ];

    bulkMoreActions = [
      ...(hasOpenTask
        ? [
            {
              id: "bulk-done",
              label: "Mark complete",
              onSelect: () => void handleBulkComplete(true),
            },
          ]
        : []),
      ...(hasCompletedTask
        ? [
            {
              id: "bulk-reopen",
              label: "Reopen",
              onSelect: () => void handleBulkComplete(false),
            },
          ]
        : []),
      ...(hasTasks
        ? [
            {
              id: "bulk-due",
              label: "Set due date",
              onSelect: () => {
                setBulkDueDate(toDateInputValue(Date.now()));
                setBulkDueOpen(true);
              },
            },
            {
              id: "bulk-priority",
              label: "Set priority",
              onSelect: () => setBulkPriorityOpen(true),
            },
            {
              id: "bulk-archive",
              label: "Archive",
              onSelect: () => void handleBulkArchive(true),
            },
          ]
        : []),
      { id: "bulk-copy", label: "Copy", onSelect: () => void handleBulkCopy() },
    ];
  }

  const reminderMetaParts: string[] = [];
  if (remindersSummary.overdue > 0) reminderMetaParts.push(`${remindersSummary.overdue} overdue`);
  if (remindersSummary.today > 0) reminderMetaParts.push(`${remindersSummary.today} today`);
  const reminderMeta =
    reminderMetaParts.length > 0
      ? reminderMetaParts.join(" · ")
      : remindersSummary.total > 0
      ? `${remindersSummary.total} scheduled`
      : "No open reminders";

  const showAllCard = !q || "all tasks".includes(q);
  const showRemindersCard = !q || "reminders".includes(q);
  const nowDayStart = startOfLocalDay(Date.now());

  return (
    <>
      <SectionShell
        sectionName="TaskFlow"
        onWorkspaceChanged={() => {
          exitSelectMode();
          void reload();
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder={tasksTab === "reminders" ? "Filter reminders…" : "Filter tasks & lists…"}
        pageTitle={pageTitle}
        pageSubtitle={pageSubtitle}
        onPageBack={onPageBack}
        pageActions={pageActions}
        pencilAriaLabel={
          selectedList
            ? `Actions for ${selectedList.title}`
            : tasksTab === "reminders"
              ? "Reminders actions"
              : "TaskFlow actions"
        }
        hasAddFab={!viewArchived && !selectedListArchived}
        hasBottomBar
      >
        {selectedList && selectedGroup ? (
          <TaskTree
            workspaceId={selectedGroup.workspaceId}
            listId={selectedList.id}
            includeArchived={selectedListArchived}
            searchQuery={searchQuery}
            highlightedTaskId={highlightedTaskId}
            selectMode={selectMode}
            selectedKeys={selectedKeys}
            onToggleSelect={(t) => toggleKey(makeScopedTaskKey("task", selectedGroup.workspaceId, t.id))}
            onEnterSelect={(t) => enterSelectMode(makeScopedTaskKey("task", selectedGroup.workspaceId, t.id))}
            onChanged={reload}
            onEditTask={(t) => openEditTaskSheet(selectedGroup.workspaceId, t)}
            onDueTask={(t) => openDueDateSheet(selectedGroup.workspaceId, t)}
            onPriorityTask={(t) => openPrioritySheet(selectedGroup.workspaceId, t)}
            onArchiveTask={(t) => void handleArchiveTask(selectedGroup.workspaceId, t, !t.archivedAt)}
            onAddSubtask={(t) => openSubtaskSheet(selectedGroup.workspaceId, t)}
            onMoveTask={(t) => setMoveTaskTarget({ workspaceId: selectedGroup.workspaceId, task: t })}
          />
        ) : tasksTab === "calendar" ? (
          <TasksCalendarView
            groups={groups}
            godMode={godMode}
            reminders={reminders}
            searchQuery={searchQuery}
            selectedDay={calSelectedDay}
            onSelectDay={setCalSelectedDay}
            expandedMonth={calExpandedMonth}
            onToggleExpandedMonth={() => setCalExpandedMonth((v) => !v)}
            selectMode={selectMode}
            selectedKeys={selectedKeys}
            onToggleTaskSelect={(wsId, t) => toggleKey(makeScopedTaskKey("cal-task", wsId, t.id))}
            onEnterTaskSelect={(wsId, t) => enterSelectMode(makeScopedTaskKey("cal-task", wsId, t.id))}
            onToggleReminderSelect={(wsId, r) => toggleKey(makeScopedTaskKey("cal-rem", wsId, r.id))}
            onEnterReminderSelect={(wsId, r) => enterSelectMode(makeScopedTaskKey("cal-rem", wsId, r.id))}
            onToggleTask={async (wsId, t) => {
              await toggleTaskCompletionInWorkspace(wsId, t.id);
              await reload();
            }}
            onEditTask={openEditTaskSheet}
            onDueTask={openDueDateSheet}
            onPriorityTask={openPrioritySheet}
            onArchiveTask={(wsId, t) => void handleArchiveTask(wsId, t, true)}
            onMoveTask={(wsId, t) => setMoveTaskTarget({ workspaceId: wsId, task: t })}
            onDeleteTask={async (wsId, t) => {
              if (!(await confirmDelete({ kind: "task", name: t.title }))) return;
              await deleteTaskInWorkspace(wsId, t.id);
              await reload();
            }}
            onCompleteReminder={async (r) => {
              const { undo } = await completeReminder(r.id);
              showToast(`Done: ${r.message}`, "success", 5500, {
                label: "Undo",
                onClick: () => {
                  void undo().then(() => reload());
                },
              });
              await reload();
              window.dispatchEvent(new CustomEvent("panga-data-updated"));
            }}
            onOpenReminder={(r) => {
              setActiveReminderId(r.id);
              setTasksTab("reminders");
              setSel(null);
              setViewAllTasks(false);
              setViewArchived(false);
            }}
          />
        ) : tasksTab === "reminders" ? (
          <HomeRemindersTab
            embedded
            initialFolderId={initialReminderFolderId}
            initialReminderId={activeReminderId}
            initialView={
              initialReminderView ??
              (initialView === "today" || initialView === "overdue" || initialView === "upcoming"
                ? initialView
                : null)
            }
            externalSearchQuery={searchQuery}
            openAddNonce={remAddNonce}
            openFoldersNonce={remFoldersNonce}
            importIcsNonce={remImportIcsNonce}
            clearFolderNonce={remClearFolderNonce}
            toggleSelectNonce={remSelectNonce}
            onEmbeddedMetaChange={setRemMeta}
            onRemindersChanged={() => void reload()}
          />
        ) : tasksTab === "priority" ? (
          <TasksPriorityView
            groups={groups}
            godMode={godMode}
            searchQuery={searchQuery}
            noPriorityOpen={priorityNoPriorityOpen}
            onToggleNoPriority={() => setPriorityNoPriorityOpen((v) => !v)}
            selectMode={selectMode}
            selectedKeys={selectedKeys}
            onToggleTaskSelect={(wsId, t) => toggleKey(makeScopedTaskKey("task", wsId, t.id))}
            onEnterTaskSelect={(wsId, t) => enterSelectMode(makeScopedTaskKey("task", wsId, t.id))}
            onToggleTask={async (wsId, t) => {
              await toggleTaskCompletionInWorkspace(wsId, t.id);
              await reload();
            }}
            onEditTask={openEditTaskSheet}
            onDueTask={openDueDateSheet}
            onPriorityTask={openPrioritySheet}
            onArchiveTask={(wsId, t) => void handleArchiveTask(wsId, t, true)}
            onMoveTask={(wsId, t) => setMoveTaskTarget({ workspaceId: wsId, task: t })}
            onOpenList={(wsId, listId, taskId) => {
              setTasksTab("tasks");
              setViewAllTasks(false);
              setSel({ workspaceId: wsId, listId });
              setHighlightedTaskId(taskId);
            }}
            onDeleteTask={async (wsId, t) => {
              if (!(await confirmDelete({ kind: "task", name: t.title }))) return;
              await deleteTaskInWorkspace(wsId, t.id);
              await reload();
            }}
          />
        ) : viewArchived ? (
          <div className="sk-cards-stack">
            {archivedTotal === 0 ? (
              <p className="tl-empty">No archived tasks or lists.</p>
            ) : (
              groups.map((g) => {
                const matchLists = g.archivedLists.filter((l) => !q || l.title.toLowerCase().includes(q));
                const matchTasks = g.archivedTasks.filter((t) => !q || t.title.toLowerCase().includes(q));
                if (matchLists.length === 0 && matchTasks.length === 0) return null;
                const listTitleById = new Map([...g.lists, ...g.archivedLists].map((l) => [l.id, l.title]));
                return (
                  <div key={g.workspaceId} className="sk-cards-stack">
                    {godMode && (
                      <div className="sk-group-header">
                        <span>{g.workspaceName}</span>
                        <span>{matchLists.length + matchTasks.length}</span>
                      </div>
                    )}
                    {matchLists.map((l) => {
                      const listKey = makeScopedTaskKey("arch-list", g.workspaceId, l.id);
                      return (
                        <SkeletonCard
                          key={`arch-list-${l.id}`}
                          muted
                          selectable={selectMode}
                          selected={isSelected(listKey)}
                          selectAriaLabel={`Select archived list ${l.title}`}
                          onToggleSelect={() => toggleKey(listKey)}
                          title={l.title}
                          subtitle="Archived list"
                          menuTriggerMode="card"
                          menuAriaLabel={`Actions for archived list ${l.title}`}
                          menuItems={[
                            {
                              id: "open",
                              label: "Open",
                              onSelect: () => {
                                setViewArchived(false);
                                setSel({ workspaceId: g.workspaceId, listId: l.id });
                              },
                            },
                            {
                              id: "select",
                              label: "Select multiple",
                              onSelect: () => enterSelectMode(listKey),
                            },
                            {
                              id: "restore",
                              label: "Restore",
                              onSelect: () => void handleArchiveList(g.workspaceId, l, false),
                            },
                            {
                              id: "delete",
                              label: "Delete",
                              danger: true,
                              onSelect: () => void handleDeleteList(g.workspaceId, l),
                            },
                            { id: "cancel", label: "Cancel", onSelect: () => {} },
                          ]}
                        />
                      );
                    })}
                    {matchTasks.map((t) => {
                      const listName = t.listId ? listTitleById.get(t.listId) : null;
                      const prioLabel = formatPriorityLabel(t.priority);
                      const taskKey = makeScopedTaskKey("arch-task", g.workspaceId, t.id);
                      return (
                        <SkeletonCard
                          key={`arch-task-${t.id}`}
                          muted
                          selectable={selectMode}
                          selected={isSelected(taskKey)}
                          selectAriaLabel={`Select archived task ${t.title}`}
                          onToggleSelect={() => toggleKey(taskKey)}
                          title={<span className={t.completed ? "sk-card-title-done" : undefined}>{t.title}</span>}
                          subtitle={
                            [
                              listName,
                              t.dueDate ? `Due ${formatShortDate(t.dueDate)}` : null,
                              prioLabel || null,
                            ]
                              .filter(Boolean)
                              .join(" · ") || "Archived task"
                          }
                          menuTriggerMode="card"
                          menuAriaLabel={`Actions for archived task ${t.title}`}
                          menuItems={[
                            {
                              id: "select",
                              label: "Select multiple",
                              onSelect: () => enterSelectMode(taskKey),
                            },
                            {
                              id: "restore",
                              label: "Restore",
                              onSelect: () => void handleArchiveTask(g.workspaceId, t, false),
                            },
                            {
                              id: "delete",
                              label: "Delete",
                              danger: true,
                              onSelect: async () => {
                                if (!(await confirmDelete({ kind: "task", name: t.title }))) return;
                                await deleteTaskInWorkspace(g.workspaceId, t.id);
                                await reload();
                                window.dispatchEvent(new CustomEvent("panga-data-updated"));
                              },
                            },
                            { id: "cancel", label: "Cancel", onSelect: () => {} },
                          ]}
                        />
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        ) : viewAllTasks ? (
          <div className="sk-cards-stack">
            {groups.map((g) => {
              const listTitleById = new Map(g.lists.map((l) => [l.id, l.title]));
              const visibleTasks = g.tasks
                .filter((t) => showCompletedInAll || !t.completed)
                .filter(
                  (t) =>
                    !q ||
                    t.title.toLowerCase().includes(q) ||
                    (t.listId && (listTitleById.get(t.listId) ?? "").toLowerCase().includes(q))
                )
                .slice()
                .sort(
                  (a, b) =>
                    Number(a.completed) - Number(b.completed) ||
                    (a.dueDate ?? Infinity) - (b.dueDate ?? Infinity) ||
                    b.updatedAt - a.updatedAt
                );

              if (visibleTasks.length === 0) {
                return godMode ? null : (
                  <p key={g.workspaceId} className="tl-empty">
                    {q ? "No matching tasks." : g.tasks.length === 0 ? "No tasks yet. Tap + to add one." : "All tasks completed."}
                  </p>
                );
              }

              return (
                <div key={g.workspaceId} className="sk-cards-stack">
                  {godMode && (
                    <div className="sk-group-header">
                      <span>{g.workspaceName}</span>
                      <span>{visibleTasks.length}</span>
                    </div>
                  )}
                  {visibleTasks.map((t) => {
                    const listName = t.listId ? listTitleById.get(t.listId) : null;
                    const isOverdue = Boolean(!t.completed && t.dueDate && startOfLocalDay(t.dueDate) < nowDayStart);
                    const prioLabel = formatPriorityLabel(t.priority);
                    const hasMeta = Boolean(listName || t.dueDate || prioLabel || t.notes.trim());
                    const taskKey = makeScopedTaskKey("task", g.workspaceId, t.id);
                    const menuItems: SkeletonMenuItem[] = [
                      {
                        id: "copy",
                        label: "Copy",
                        onSelect: () => void copyToClipboard(t.title),
                      },
                      {
                        id: "edit",
                        label: "Edit",
                        onSelect: () => openEditTaskSheet(g.workspaceId, t),
                      },
                      {
                        id: "due",
                        label: "Due date",
                        onSelect: () => openDueDateSheet(g.workspaceId, t),
                      },
                      {
                        id: "priority",
                        label: "Priority",
                        onSelect: () => openPrioritySheet(g.workspaceId, t),
                      },
                    ];
                    if (!t.parentId && (allListOptions.length > 1 || canMoveAcrossWorkspaces())) {
                      menuItems.push({
                        id: "move",
                        label: "Move",
                        onSelect: () => setMoveTaskTarget({ workspaceId: g.workspaceId, task: t }),
                      });
                    }
                    if (listName && t.listId) {
                      menuItems.push({
                        id: "open-list",
                        label: `Open ${listName}`,
                        onSelect: () => {
                          setViewAllTasks(false);
                          setSel({ workspaceId: g.workspaceId, listId: t.listId! });
                          setHighlightedTaskId(t.id);
                        },
                      });
                    }
                    menuItems.push(
                      {
                        id: "select",
                        label: "Select multiple",
                        onSelect: () => enterSelectMode(taskKey),
                      },
                      {
                        id: "archive",
                        label: "Archive",
                        onSelect: () => void handleArchiveTask(g.workspaceId, t, true),
                      },
                      {
                        id: "delete",
                        label: "Delete",
                        danger: true,
                        onSelect: async () => {
                          if (!(await confirmDelete({ kind: "task", name: t.title }))) return;
                          await deleteTaskInWorkspace(g.workspaceId, t.id);
                          await reload();
                        },
                      },
                      { id: "cancel", label: "Cancel", onSelect: () => {} }
                    );

                    const metaNodes: Array<ReactElement> = [];
                    if (listName) metaNodes.push(<span key="list">{listName}</span>);
                    if (t.dueDate) {
                      metaNodes.push(
                        <span key="due" className={isOverdue ? "sk-meta-overdue" : undefined}>
                          Due {formatShortDate(t.dueDate)}
                        </span>
                      );
                    }
                    if (prioLabel) {
                      metaNodes.push(
                        <span key="prio" className={priorityMetaClass(t.priority)}>
                          {prioLabel}
                        </span>
                      );
                    }
                    if (t.notes.trim()) metaNodes.push(<span key="note">Note</span>);

                    return (
                      <SkeletonCard
                        key={t.id}
                        muted={t.completed}
                        selectable={selectMode}
                        selected={isSelected(taskKey)}
                        selectAriaLabel={`Select ${t.title}`}
                        onToggleSelect={() => toggleKey(taskKey)}
                        leading={
                          <label className="sk-card-checkbox-wrap">
                            <input
                              type="checkbox"
                              className="sk-card-checkbox"
                              checked={t.completed}
                              aria-label={`Tick off ${t.title}`}
                              onChange={() => {
                                void toggleTaskCompletionInWorkspace(g.workspaceId, t.id).then(() => reload());
                              }}
                            />
                          </label>
                        }
                        title={<span className={t.completed ? "sk-card-title-done" : undefined}>{t.title}</span>}
                        subtitle={
                          hasMeta ? (
                            <>
                              {metaNodes.map((node, idx) => (
                                <span key={node.key} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                                  {idx > 0 && <span aria-hidden="true">·</span>}
                                  {node}
                                </span>
                              ))}
                            </>
                          ) : undefined
                        }
                        menuTriggerMode="card"
                        menuAriaLabel={`Actions for ${t.title}`}
                        menuItems={menuItems}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="sk-cards-stack">
            {showAllCard && (
              <SkeletonCard
                title="All tasks"
                subtitle={`${totalOpenTasks} open`}
                onPress={
                  selectMode
                    ? undefined
                    : () => {
                        setViewAllTasks(true);
                        setSel(null);
                        setHighlightedTaskId(null);
                      }
                }
              />
            )}

            {showRemindersCard && (
              <SkeletonCard
                title="Reminders"
                subtitle={
                  <span className={remindersSummary.overdue > 0 ? "sk-meta-overdue" : undefined}>
                    {reminderMeta}
                  </span>
                }
                onPress={
                  selectMode
                    ? undefined
                    : () => {
                        setActiveReminderId(null);
                        setTasksTab("reminders");
                        setSel(null);
                        setViewAllTasks(false);
                        setViewArchived(false);
                        setHighlightedTaskId(null);
                      }
                }
              />
            )}

            {totalLists === 0 ? (
              <p className="tl-empty">No task lists yet. Tap + to create one.</p>
            ) : (
              groups.map((g) => {
                const matchingLists = g.lists.filter((l) => !q || l.title.toLowerCase().includes(q));
                if (matchingLists.length === 0) return null;
                return (
                  <div key={g.workspaceId} className="sk-cards-stack">
                    {godMode && (
                      <div className="sk-group-header">
                        <span>{g.workspaceName}</span>
                        <span>{matchingLists.length}</span>
                      </div>
                    )}
                    {matchingLists.map((l) => {
                      const c = countsByKey[`${g.workspaceId}:${l.id}`] ?? { active: 0, completed: 0 };
                      const countText =
                        c.active > 0
                          ? `${c.active} open${c.completed > 0 ? ` · ${c.completed} done` : ""}`
                          : c.completed > 0
                          ? `All done (${c.completed})`
                          : "No tasks yet";
                      const listKey = makeScopedTaskKey("list", g.workspaceId, l.id);
                      return (
                        <SkeletonCard
                          key={l.id}
                          title={l.title}
                          subtitle={countText}
                          selectable={selectMode}
                          selected={isSelected(listKey)}
                          selectAriaLabel={`Select list ${l.title}`}
                          onToggleSelect={() => toggleKey(listKey)}
                          onPress={() => {
                            setViewAllTasks(false);
                            setSel({ workspaceId: g.workspaceId, listId: l.id });
                            setHighlightedTaskId(null);
                          }}
                        />
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        )}
      </SectionShell>

      {!viewArchived && !selectedListArchived && !anySelectActive && (
        <AddFab
          ariaLabel={
            tasksTab === "reminders"
              ? "Add a reminder"
              : selectedList
                ? "Add a task"
                : "Add task or list"
          }
          hasBottomBar
          onClick={() => {
            if (tasksTab === "reminders") {
              setRemAddNonce((n) => n + 1);
            } else {
              openAddPanel("task");
            }
          }}
        />
      )}

      {tasksTab !== "reminders" && (
        <BulkActionBar
          open={selectMode}
          selectedCount={activeSelectedCount}
          totalVisibleCount={visibleSelectKeys.length}
          allSelected={allVisibleSelected}
          hasBottomBar
          busy={bulkBusy}
          onToggleSelectAll={() => {
            if (allVisibleSelected) clearSelection();
            else selectAllKeys(visibleSelectKeys);
          }}
          onDone={exitSelectMode}
          primaryActions={bulkPrimaryActions}
          moreActions={bulkMoreActions}
        />
      )}

      <BottomNavBar
        ariaLabel="TaskFlow views"
        items={[
          {
            id: "tasks",
            label: "Tasks",
            icon: <IconTasks />,
            active: tasksTab === "tasks",
            onClick: () => {
              setTasksTab("tasks");
              setSel(null);
              setViewAllTasks(false);
              setViewArchived(false);
              setHighlightedTaskId(null);
            },
          },
          {
            id: "calendar",
            label: "Calendar",
            icon: <IconCalendar />,
            active: tasksTab === "calendar",
            onClick: () => {
              setTasksTab("calendar");
              setSel(null);
              setViewAllTasks(false);
              setViewArchived(false);
              setHighlightedTaskId(null);
            },
          },
          {
            id: "reminders",
            label: "Reminders",
            icon: <IconBell width={20} height={20} />,
            active: tasksTab === "reminders",
            onClick: () => {
              setTasksTab("reminders");
              setSel(null);
              setViewAllTasks(false);
              setViewArchived(false);
              setHighlightedTaskId(null);
            },
          },
          {
            id: "priority",
            label: "Priority",
            icon: <IconPriority />,
            active: tasksTab === "priority",
            onClick: () => {
              setTasksTab("priority");
              setSel(null);
              setViewAllTasks(false);
              setViewArchived(false);
              setHighlightedTaskId(null);
            },
          },
        ]}
      />

      {/* Add Task / List / Reminder Bottom Panel */}
      <BottomPanel
        open={addOpen}
        title={addMode === "list" ? "New task list" : addRemindMe ? "New reminder" : "Add a task"}
        onClose={() => setAddOpen(false)}
      >
        <form className="sk-cards-stack" onSubmit={(e) => void handleAddSubmit(e)}>
          {!selectedList && (
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className={`btn-secondary btn-small clickable${addMode === "task" ? " chip-active" : ""}`}
                onClick={() => {
                  setAddMode("task");
                  window.setTimeout(() => focusComposerSync(addInputRef.current, { label: "Task" }), 10);
                }}
              >
                Task
              </button>
              <button
                type="button"
                className={`btn-secondary btn-small clickable${addMode === "list" ? " chip-active" : ""}`}
                onClick={() => {
                  setAddMode("list");
                  setAddRemindMe(false);
                  window.setTimeout(() => focusComposerSync(addInputRef.current, { label: "Task list" }), 10);
                }}
              >
                New list
              </button>
            </div>
          )}

          <input
            ref={addInputRef}
            autoFocus
            type="text"
            value={addTitle}
            onFocus={(e) =>
              publishComposeTarget(e.currentTarget, addMode === "list" ? "Task list" : "Task")
            }
            onChange={(e) => setAddTitle(e.target.value)}
            placeholder={addMode === "list" ? "New task list name" : addRemindMe ? "What should Panga remind you?" : "Add a task"}
            aria-label={addMode === "list" ? "New task list name" : "Add a task"}
            {...spellInput}
          />

          {addMode === "task" && (
            <>
              {!selectedList && !addRemindMe && allListOptions.length > 0 && (
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                  <span>List</span>
                  <select
                    aria-label="Task list"
                    value={addTargetListKey}
                    onChange={(e) => setAddTargetListKey(e.target.value)}
                  >
                    {allListOptions.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 140px" }}>
                  <span>{addRemindMe ? "Date" : "Due date"}</span>
                  <input
                    type="date"
                    aria-label="Due date"
                    value={addDueDate}
                    onChange={(e) => setAddDueDate(e.target.value)}
                  />
                </label>

                {!addRemindMe && (
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 110px" }}>
                    <span>Priority</span>
                    <select
                      aria-label="Priority"
                      value={addPriority}
                      onChange={(e) => setAddPriority(e.target.value as TaskPriority | "")}
                    >
                      <option value="">None</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  </label>
                )}

                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    minHeight: 44,
                    fontSize: 14,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={addRemindMe}
                    onChange={(e) => setAddRemindMe(e.target.checked)}
                  />
                  <span>Remind me</span>
                </label>
              </div>

              {addRemindMe && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 120px" }}>
                    <span>Time</span>
                    <input
                      type="time"
                      aria-label="Reminder time"
                      value={addRemindTime}
                      onChange={(e) => setAddRemindTime(e.target.value)}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 120px" }}>
                    <span>Repeat</span>
                    <select
                      aria-label="Reminder repeat"
                      value={addRemindRepeat}
                      onChange={(e) => setAddRemindRepeat(e.target.value as RepeatChoice)}
                    >
                      <option value="none">Once</option>
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 120px" }}>
                    <span>Alert tone</span>
                    <select
                      aria-label="Reminder tone"
                      value={addRemindTone}
                      onChange={(e) => setAddRemindTone(e.target.value)}
                    >
                      {TONE_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </>
          )}

          <div className="panel-foot-row">
            {addTitle.trim() && <ProofreadTrigger value={addTitle} onApply={setAddTitle} />}
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setAddOpen(false)}>
              Done
            </button>
            <button type="submit" className="btn-primary btn-small clickable" disabled={!addTitle.trim()}>
              {addMode === "list" ? "Create list" : addRemindMe ? "Save reminder" : "Add"}
            </button>
          </div>
        </form>
      </BottomPanel>

      {/* Edit Task Bottom Panel */}
      <BottomPanel
        open={Boolean(editTaskTarget)}
        title="Edit task"
        onClose={() => setEditTaskTarget(null)}
      >
        <form className="sk-cards-stack" onSubmit={(e) => void commitEditTask(e)}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            <span>Title</span>
            <input
              autoFocus
              type="text"
              value={editTaskTitle}
              aria-label="Task title"
              onChange={(e) => setEditTaskTitle(e.target.value)}
              {...spellInput}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            <span>Notes</span>
            <textarea
              rows={3}
              value={editTaskNotes}
              aria-label="Task notes"
              onChange={(e) => setEditTaskNotes(e.target.value)}
              {...spellInput}
            />
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 150px" }}>
              <span>Due date</span>
              <input
                type="date"
                aria-label="Edit due date"
                value={editTaskDueDate}
                onChange={(e) => setEditTaskDueDate(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 120px" }}>
              <span>Priority</span>
              <select
                aria-label="Edit priority"
                value={editTaskPriority}
                onChange={(e) => setEditTaskPriority(e.target.value as TaskPriority | "")}
              >
                <option value="">None</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </label>
          </div>
          <div className="panel-foot-row">
            {editTaskDueDate && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => setEditTaskDueDate("")}
              >
                Clear date
              </button>
            )}
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setEditTaskTarget(null)}>
              Cancel
            </button>
            <button type="submit" className="btn-primary btn-small clickable" disabled={!editTaskTitle.trim()}>
              Save
            </button>
          </div>
        </form>
      </BottomPanel>

      {/* Due Date Bottom Panel */}
      <BottomPanel
        open={Boolean(dueTaskTarget)}
        title="Due date"
        onClose={() => setDueTaskTarget(null)}
      >
        <div className="sk-cards-stack">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => void commitDueDate(toDateInputValue(Date.now()))}
            >
              Today
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => void commitDueDate(toDateInputValue(Date.now() + 86_400_000))}
            >
              Tomorrow
            </button>
            {dueTaskTarget?.task.dueDate && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => void commitDueDate("")}
              >
                Clear date
              </button>
            )}
          </div>
          <input
            type="date"
            aria-label="Pick due date"
            value={dueTaskDate}
            onChange={(e) => setDueTaskDate(e.target.value)}
          />
          <div className="panel-foot-row">
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setDueTaskTarget(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              onClick={() => void commitDueDate(dueTaskDate)}
            >
              Save
            </button>
          </div>
        </div>
      </BottomPanel>

      {/* Priority Bottom Panel */}
      <BottomPanel
        open={Boolean(priorityTaskTarget)}
        title="Priority"
        onClose={() => setPriorityTaskTarget(null)}
      >
        <div className="sk-cards-stack">
          {(["high", "medium", "low"] as const).map((level) => {
            const active = priorityTaskTarget?.task.priority === level;
            return (
              <button
                key={level}
                type="button"
                className={`btn-secondary clickable${active ? " chip-active" : ""}`}
                style={{ justifyContent: "space-between" }}
                onClick={() => void commitPriority(level)}
              >
                <span className={priorityMetaClass(level)}>{formatPriorityLabel(level)}</span>
                {active && <span>Current</span>}
              </button>
            );
          })}
          <button
            type="button"
            className={`btn-secondary clickable${!priorityTaskTarget?.task.priority ? " chip-active" : ""}`}
            style={{ justifyContent: "space-between" }}
            onClick={() => void commitPriority(null)}
          >
            <span>No priority</span>
            {!priorityTaskTarget?.task.priority && <span>Current</span>}
          </button>
          <div className="panel-foot-row">
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setPriorityTaskTarget(null)}>
              Cancel
            </button>
          </div>
        </div>
      </BottomPanel>

      {/* Add Subtask Bottom Panel */}
      <BottomPanel
        open={Boolean(subtaskParent)}
        title={subtaskParent ? `Subtask for "${subtaskParent.parentTask.title}"` : "Add subtask"}
        onClose={() => setSubtaskParent(null)}
      >
        <form className="sk-cards-stack" onSubmit={(e) => void commitSubtask(e)}>
          <input
            ref={subtaskInputRef}
            autoFocus
            type="text"
            value={subtaskDraft}
            aria-label="Subtask title"
            placeholder="Subtask title"
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Subtask")}
            onChange={(e) => setSubtaskDraft(e.target.value)}
            {...spellInput}
          />
          <div className="panel-foot-row">
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setSubtaskParent(null)}>
              Cancel
            </button>
            <button type="submit" className="btn-primary btn-small clickable" disabled={!subtaskDraft.trim()}>
              Add subtask
            </button>
          </div>
        </form>
      </BottomPanel>

      {/* Rename Task List Bottom Panel */}
      <BottomPanel
        open={Boolean(renameTarget)}
        title="Rename list"
        onClose={() => setRenameTarget(null)}
      >
        <form className="sk-cards-stack" onSubmit={(e) => void commitListRename(e)}>
          <input
            autoFocus
            type="text"
            value={renameDraft}
            aria-label="List name"
            onChange={(e) => setRenameDraft(e.target.value)}
            {...spellInput}
          />
          <div className="panel-foot-row">
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setRenameTarget(null)}>
              Cancel
            </button>
            <button type="submit" className="btn-primary btn-small clickable" disabled={!renameDraft.trim()}>
              Save
            </button>
          </div>
        </form>
      </BottomPanel>

      {/* Move Task Bottom Panel (another list or workspace) */}
      <BottomPanel
        open={Boolean(moveTaskTarget)}
        title="Move task"
        onClose={() => setMoveTaskTarget(null)}
      >
        {moveTaskTarget && (
          <div className="sk-cards-stack">
            {groups
              .find((g) => g.workspaceId === moveTaskTarget.workspaceId)
              ?.lists.filter((l) => l.id !== moveTaskTarget.task.listId)
              .map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className="btn-secondary clickable"
                  style={{ justifyContent: "flex-start" }}
                  onClick={() => void moveTaskToList(moveTaskTarget.workspaceId, moveTaskTarget.task, l.id)}
                >
                  Move to {l.title}
                </button>
              ))}
            {canMoveAcrossWorkspaces() && (
              <button
                type="button"
                className="btn-secondary clickable"
                onClick={() => {
                  const t = moveTaskTarget;
                  setMoveTaskTarget(null);
                  setMoveWorkspaceTarget({
                    kind: "task",
                    id: t.task.id,
                    label: t.task.title,
                    workspaceId: t.workspaceId,
                  });
                }}
              >
                Move to another workspace…
              </button>
            )}
            <div className="panel-foot-row">
              <button type="button" className="btn-secondary btn-small clickable" onClick={() => setMoveTaskTarget(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </BottomPanel>

      {moveWorkspaceTarget && (
        <MoveWorkspaceModal
          open
          kind={moveWorkspaceTarget.kind}
          id={moveWorkspaceTarget.id}
          itemLabel={moveWorkspaceTarget.label}
          sourceWorkspaceId={moveWorkspaceTarget.workspaceId}
          onMoved={async (targetWsId) => {
            const wasTaskList = moveWorkspaceTarget.kind === "taskList";
            const movedId = moveWorkspaceTarget.id;
            setMoveWorkspaceTarget(null);
            await reload();
            if (wasTaskList) {
              if (godMode) {
                setSel({ workspaceId: targetWsId, listId: movedId });
              } else {
                setSel(null);
              }
            }
          }}
          onClose={() => setMoveWorkspaceTarget(null)}
        />
      )}

      {/* Bulk Move Tasks / Reminders Bottom Panel */}
      <BottomPanel
        open={Boolean(bulkMoveTarget)}
        title={`Move ${activeSelectedCount} selected`}
        onClose={() => setBulkMoveTarget(null)}
      >
        <div className="sk-cards-stack">
          {(() => {
            const distinctWs = new Set(selectedTaskRows.map((r) => r.workspaceId));
            const singleWsId = distinctWs.size === 1 ? Array.from(distinctWs)[0] : null;
            const singleWsGroup = singleWsId ? groups.find((g) => g.workspaceId === singleWsId) ?? null : null;
            const destLists = singleWsGroup
              ? singleWsGroup.lists.filter((l) => selectedTaskRows.some((r) => r.task.listId !== l.id))
              : [];
            return (
              <>
                {singleWsGroup &&
                  destLists.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      className="btn-secondary clickable"
                      style={{ justifyContent: "flex-start" }}
                      onClick={() => void handleBulkMoveTasksToList(singleWsGroup.workspaceId, l.id)}
                    >
                      Move tasks to {l.title}
                    </button>
                  ))}
              </>
            );
          })()}
          {selectedTaskRows.length > 0 && canMoveAcrossWorkspaces() && (
            <button
              type="button"
              className="btn-secondary clickable"
              onClick={() => {
                setBulkMoveTarget(null);
                setBulkMoveWsKind("task");
              }}
            >
              Move selected tasks to another workspace…
            </button>
          )}
          {selectedReminderRows.length > 0 && canMoveAcrossWorkspaces() && (
            <button
              type="button"
              className="btn-secondary clickable"
              onClick={() => {
                setBulkMoveTarget(null);
                setBulkMoveWsKind("reminder");
              }}
            >
              Move selected reminders to workspace…
            </button>
          )}
          <div className="panel-foot-row">
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setBulkMoveTarget(null)}>
              Cancel
            </button>
          </div>
        </div>
      </BottomPanel>

      {/* Bulk Set Due Date Bottom Panel */}
      <BottomPanel
        open={bulkDueOpen}
        title={`Due date for ${selectedTaskRows.length} task${selectedTaskRows.length === 1 ? "" : "s"}`}
        onClose={() => setBulkDueOpen(false)}
      >
        <div className="sk-cards-stack">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => void handleBulkDueDate(toDateInputValue(Date.now()))}
            >
              Today
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => void handleBulkDueDate(toDateInputValue(Date.now() + 86_400_000))}
            >
              Tomorrow
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => void handleBulkDueDate("")}
            >
              Clear due date
            </button>
          </div>
          <input
            type="date"
            aria-label="Pick bulk due date"
            value={bulkDueDate}
            onChange={(e) => setBulkDueDate(e.target.value)}
          />
          <div className="panel-foot-row">
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setBulkDueOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              onClick={() => void handleBulkDueDate(bulkDueDate)}
            >
              Save
            </button>
          </div>
        </div>
      </BottomPanel>

      {/* Bulk Set Priority Bottom Panel */}
      <BottomPanel
        open={bulkPriorityOpen}
        title={`Priority for ${selectedTaskRows.length} task${selectedTaskRows.length === 1 ? "" : "s"}`}
        onClose={() => setBulkPriorityOpen(false)}
      >
        <div className="sk-cards-stack">
          {(["high", "medium", "low"] as const).map((level) => (
            <button
              key={level}
              type="button"
              className="btn-secondary clickable"
              style={{ justifyContent: "flex-start" }}
              onClick={() => void handleBulkPriority(level)}
            >
              <span className={priorityMetaClass(level)}>{formatPriorityLabel(level)}</span>
            </button>
          ))}
          <button
            type="button"
            className="btn-secondary clickable"
            style={{ justifyContent: "flex-start" }}
            onClick={() => void handleBulkPriority(null)}
          >
            <span>No priority</span>
          </button>
          <div className="panel-foot-row">
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setBulkPriorityOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      </BottomPanel>

      {bulkMoveWsKind && (
        <MoveMultipleWorkspacesModal
          open
          kind={bulkMoveWsKind}
          items={
            bulkMoveWsKind === "taskList"
              ? selectedListRows.map((r) => ({ id: r.list.id, sourceWorkspaceId: r.workspaceId }))
              : bulkMoveWsKind === "task"
                ? (() => {
                    const idSet = new Set(selectedTaskRows.map((r) => `${r.workspaceId}:${r.task.id}`));
                    return selectedTaskRows
                      .filter((r) => !r.task.parentId || !idSet.has(`${r.workspaceId}:${r.task.parentId}`))
                      .map((r) => ({ id: r.task.id, sourceWorkspaceId: r.workspaceId }));
                  })()
                : selectedReminderRows.map((r) => ({
                    id: r.reminder.id,
                    sourceWorkspaceId: r.workspaceId,
                  }))
          }
          itemTypeLabel={
            bulkMoveWsKind === "taskList"
              ? "task lists"
              : bulkMoveWsKind === "task"
                ? "tasks"
                : "reminders"
          }
          onMoved={async () => {
            setBulkMoveWsKind(null);
            exitSelectMode();
            await reload();
          }}
          onClose={() => setBulkMoveWsKind(null)}
        />
      )}
    </>
  );
}

function TaskTree({
  workspaceId,
  listId,
  includeArchived = false,
  searchQuery,
  highlightedTaskId,
  selectMode,
  selectedKeys,
  onToggleSelect,
  onEnterSelect,
  onChanged,
  onEditTask,
  onDueTask,
  onPriorityTask,
  onArchiveTask,
  onAddSubtask,
  onMoveTask,
}: {
  workspaceId: string;
  listId: string;
  includeArchived?: boolean;
  searchQuery: string;
  highlightedTaskId?: string | null;
  selectMode: boolean;
  selectedKeys: Set<string>;
  onToggleSelect: (task: Task) => void;
  onEnterSelect: (task: Task) => void;
  onChanged: () => void | Promise<unknown>;
  onEditTask: (task: Task) => void;
  onDueTask: (task: Task) => void;
  onPriorityTask: (task: Task) => void;
  onArchiveTask: (task: Task) => void;
  onAddSubtask: (parentTask: Task) => void;
  onMoveTask: (task: Task) => void;
}) {
  const { data, error, loading, reload } = useAsync(
    async () => getTaskTreeInWorkspace(workspaceId, listId, { includeArchived }),
    [workspaceId, listId, includeArchived]
  );

  useEffect(() => {
    const onUpdate = () => void reload();
    window.addEventListener("panga-data-updated", onUpdate);
    return () => window.removeEventListener("panga-data-updated", onUpdate);
  }, [reload]);

  async function refresh() {
    await Promise.all([reload(), onChanged()]);
  }

  if (error) return <div className="error-banner" role="alert">{String(error)}</div>;
  if (loading && !data) return <div className="empty-state">Loading tasks…</div>;

  const roots: TaskNode[] = (data ?? []).filter((n) => nodeMatchesQuery(n, searchQuery));

  if (roots.length === 0) {
    return (
      <p className="tl-empty">
        {searchQuery.trim() ? "No matching tasks in this list." : "No tasks yet. Tap + to add one."}
      </p>
    );
  }

  return (
    <div className="sk-cards-stack">
      {roots.map((node) => (
        <TaskTreeNode
          key={node.task.id}
          workspaceId={workspaceId}
          node={node}
          highlightedTaskId={highlightedTaskId}
          selectMode={selectMode}
          selectedKeys={selectedKeys}
          onToggleSelect={onToggleSelect}
          onEnterSelect={onEnterSelect}
          onToggle={async (t) => {
            await toggleTaskCompletionInWorkspace(workspaceId, t.id);
            await refresh();
          }}
          onCopy={async (n) => {
            await copyToClipboard(formatTaskNodeForCopy(n));
          }}
          onEdit={onEditTask}
          onDue={onDueTask}
          onPriority={onPriorityTask}
          onArchive={onArchiveTask}
          onAddSubtask={onAddSubtask}
          onMove={onMoveTask}
          onDelete={async (t) => {
            if (!(await confirmDelete({ kind: "task", name: t.title }))) return;
            await deleteTaskInWorkspace(workspaceId, t.id);
            await refresh();
          }}
        />
      ))}
    </div>
  );
}

function TaskTreeNode({
  workspaceId,
  node,
  highlightedTaskId,
  selectMode,
  selectedKeys,
  onToggleSelect,
  onEnterSelect,
  onToggle,
  onCopy,
  onEdit,
  onDue,
  onPriority,
  onArchive,
  onAddSubtask,
  onMove,
  onDelete,
}: {
  workspaceId: string;
  node: TaskNode;
  highlightedTaskId?: string | null;
  selectMode: boolean;
  selectedKeys: Set<string>;
  onToggleSelect: (task: Task) => void;
  onEnterSelect: (task: Task) => void;
  onToggle: (task: Task) => void | Promise<void>;
  onCopy: (node: TaskNode) => void | Promise<void>;
  onEdit: (task: Task) => void;
  onDue: (task: Task) => void;
  onPriority: (task: Task) => void;
  onArchive: (task: Task) => void;
  onAddSubtask: (parentTask: Task) => void;
  onMove: (task: Task) => void;
  onDelete: (task: Task) => void | Promise<void>;
}) {
  const task = node.task;
  const isHighlighted = highlightedTaskId === task.id;
  const [open, setOpen] = useState(() => Boolean(highlightedTaskId && nodeContainsTask(node, highlightedTaskId)));
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (highlightedTaskId && nodeContainsTask(node, highlightedTaskId) && node.children.length > 0) {
      setOpen(true);
    }
  }, [highlightedTaskId, node]);

  useEffect(() => {
    if (isHighlighted && wrapRef.current && typeof wrapRef.current.scrollIntoView === "function") {
      wrapRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [isHighlighted]);

  const subtaskStats = node.children.length > 0 ? countSubtasksStats(node.children) : null;
  const isOverdue = Boolean(!task.completed && task.dueDate && startOfLocalDay(task.dueDate) < startOfLocalDay(Date.now()));
  const prioLabel = formatPriorityLabel(task.priority);
  const hasMeta = Boolean(task.dueDate || prioLabel || task.notes.trim());
  const taskKey = makeScopedTaskKey("task", workspaceId, task.id);

  const menuItems: SkeletonMenuItem[] = [
    { id: "copy", label: "Copy", onSelect: () => void onCopy(node) },
    { id: "edit", label: "Edit", onSelect: () => onEdit(task) },
    { id: "due", label: "Due date", onSelect: () => onDue(task) },
    { id: "priority", label: "Priority", onSelect: () => onPriority(task) },
    { id: "subtask", label: "Add subtask", onSelect: () => onAddSubtask(task) },
  ];

  if (!task.parentId) {
    menuItems.push({ id: "move", label: "Move", onSelect: () => onMove(task) });
  }

  menuItems.push(
    { id: "select", label: "Select multiple", onSelect: () => onEnterSelect(task) },
    {
      id: task.archivedAt ? "restore" : "archive",
      label: task.archivedAt ? "Restore" : "Archive",
      onSelect: () => onArchive(task),
    },
    { id: "delete", label: "Delete", danger: true, onSelect: () => void onDelete(task) },
    { id: "cancel", label: "Cancel", onSelect: () => {} }
  );

  const metaNodes: Array<ReactElement> = [];
  if (task.dueDate) {
    metaNodes.push(
      <span key="due" className={isOverdue ? "sk-meta-overdue" : undefined}>
        Due {formatShortDate(task.dueDate)}
      </span>
    );
  }
  if (prioLabel) {
    metaNodes.push(
      <span key="prio" className={priorityMetaClass(task.priority)}>
        {prioLabel}
      </span>
    );
  }
  if (task.notes.trim()) {
    metaNodes.push(<span key="note">Note</span>);
  }

  return (
    <div ref={wrapRef} className="sk-cards-stack">
      <SkeletonCard
        highlighted={isHighlighted}
        muted={task.completed}
        selectable={selectMode}
        selected={selectedKeys.has(taskKey)}
        selectAriaLabel={`Select ${task.title}`}
        onToggleSelect={() => onToggleSelect(task)}
        leading={
          <label className="sk-card-checkbox-wrap">
            <input
              type="checkbox"
              className="sk-card-checkbox"
              checked={task.completed}
              aria-label={`Tick off ${task.title}`}
              onChange={() => void onToggle(task)}
            />
          </label>
        }
        title={<span className={task.completed ? "sk-card-title-done" : undefined}>{task.title}</span>}
        subtitle={
          hasMeta ? (
            <>
              {metaNodes.map((n, idx) => (
                <span key={n.key} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  {n}
                </span>
              ))}
            </>
          ) : undefined
        }
        trailing={
          subtaskStats ? (
            <button
              type="button"
              className="sk-subtask-toggle clickable"
              aria-expanded={open}
              aria-label={`${subtaskStats.done} of ${subtaskStats.total} subtasks`}
              onClick={() => setOpen((v) => !v)}
            >
              {subtaskStats.done} of {subtaskStats.total}
            </button>
          ) : undefined
        }
        menuTriggerMode="card"
        menuAriaLabel={`Actions for ${task.title}`}
        menuItems={menuItems}
      />

      {open && node.children.length > 0 && (
        <div className="sk-subtask-group">
          {node.children.map((child) => (
            <TaskTreeNode
              key={child.task.id}
              workspaceId={workspaceId}
              node={child}
              highlightedTaskId={highlightedTaskId}
              selectMode={selectMode}
              selectedKeys={selectedKeys}
              onToggleSelect={onToggleSelect}
              onEnterSelect={onEnterSelect}
              onToggle={onToggle}
              onCopy={onCopy}
              onEdit={onEdit}
              onDue={onDue}
              onPriority={onPriority}
              onArchive={onArchive}
              onAddSubtask={onAddSubtask}
              onMove={onMove}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function addLocalDays(dayStartMs: number, deltaDays: number): number {
  const d = new Date(dayStartMs);
  d.setDate(d.getDate() + deltaDays);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function mondayOfWeek(dayStartMs: number): number {
  const d = new Date(dayStartMs);
  const diff = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - diff);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const CAL_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

interface TaggedTaskRow {
  workspaceId: string;
  workspaceName: string;
  listTitle: string | null;
  task: Task;
}

function TasksCalendarView({
  groups,
  godMode,
  reminders,
  searchQuery,
  selectedDay,
  onSelectDay,
  expandedMonth,
  onToggleExpandedMonth,
  selectMode,
  selectedKeys,
  onToggleTaskSelect,
  onEnterTaskSelect,
  onToggleReminderSelect,
  onEnterReminderSelect,
  onToggleTask,
  onEditTask,
  onDueTask,
  onPriorityTask,
  onArchiveTask,
  onMoveTask,
  onDeleteTask,
  onCompleteReminder,
  onOpenReminder,
}: {
  groups: WorkspaceTaskGroup[];
  godMode: boolean;
  reminders: Reminder[];
  searchQuery: string;
  selectedDay: number;
  onSelectDay: (dayStartMs: number) => void;
  expandedMonth: boolean;
  onToggleExpandedMonth: () => void;
  selectMode: boolean;
  selectedKeys: Set<string>;
  onToggleTaskSelect: (wsId: string, task: Task) => void;
  onEnterTaskSelect: (wsId: string, task: Task) => void;
  onToggleReminderSelect: (wsId: string, reminder: Reminder) => void;
  onEnterReminderSelect: (wsId: string, reminder: Reminder) => void;
  onToggleTask: (wsId: string, task: Task) => Promise<void>;
  onEditTask: (wsId: string, task: Task) => void;
  onDueTask: (wsId: string, task: Task) => void;
  onPriorityTask: (wsId: string, task: Task) => void;
  onArchiveTask: (wsId: string, task: Task) => void;
  onMoveTask: (wsId: string, task: Task) => void;
  onDeleteTask: (wsId: string, task: Task) => Promise<void>;
  onCompleteReminder: (reminder: Reminder) => Promise<void>;
  onOpenReminder: (reminder: Reminder) => void;
}) {
  const nowMs = Date.now();
  const todayStart = startOfLocalDay(nowMs);
  const selDate = new Date(selectedDay);
  const activeMonth = selDate.getMonth();
  const q = searchQuery.trim().toLowerCase();

  const { gridDays, rangeStart, rangeEnd } = useMemo(() => {
    const days: Array<{ dayStart: number; dayNum: number; outside: boolean }> = [];
    if (!expandedMonth) {
      const start = mondayOfWeek(selectedDay);
      for (let i = 0; i < 7; i++) {
        const ms = addLocalDays(start, i);
        const dt = new Date(ms);
        days.push({ dayStart: ms, dayNum: dt.getDate(), outside: false });
      }
      return { gridDays: days, rangeStart: days[0].dayStart, rangeEnd: days[days.length - 1].dayStart };
    }
    const first = new Date(selDate.getFullYear(), selDate.getMonth(), 1, 0, 0, 0, 0).getTime();
    const last = new Date(selDate.getFullYear(), selDate.getMonth() + 1, 0, 0, 0, 0, 0).getTime();
    const start = mondayOfWeek(first);
    const endDow = (new Date(last).getDay() + 6) % 7;
    const end = addLocalDays(last, 6 - endDow);
    for (let cur = start; cur <= end; cur = addLocalDays(cur, 1)) {
      const dt = new Date(cur);
      days.push({ dayStart: cur, dayNum: dt.getDate(), outside: dt.getMonth() !== activeMonth });
    }
    return { gridDays: days, rangeStart: start, rangeEnd: end };
  }, [activeMonth, expandedMonth, selDate, selectedDay]);

  const allDueTasks = useMemo(() => {
    const rows: TaggedTaskRow[] = [];
    for (const g of groups) {
      const listById = new Map(g.lists.map((l) => [l.id, l.title]));
      for (const t of g.tasks) {
        if (!t.dueDate) continue;
        if (q && !t.title.toLowerCase().includes(q) && !t.notes.toLowerCase().includes(q)) continue;
        rows.push({
          workspaceId: g.workspaceId,
          workspaceName: g.workspaceName,
          listTitle: t.listId ? listById.get(t.listId) ?? null : null,
          task: t,
        });
      }
    }
    return rows;
  }, [groups, q]);

  const matchingReminders = useMemo(
    () =>
      reminders.filter(
        (r) => !q || r.message.toLowerCase().includes(q) || (r.notes ?? "").toLowerCase().includes(q)
      ),
    [q, reminders]
  );

  const eventDays = useMemo(() => {
    const set = new Set<number>();
    for (const row of allDueTasks) {
      if (row.task.dueDate) set.add(startOfLocalDay(row.task.dueDate));
    }
    const rangeEndInclusive = addLocalDays(rangeEnd, 1) - 1;
    for (const r of matchingReminders) {
      set.add(startOfLocalDay(r.triggerAt));
      if (r.recurrence) {
        const occs = occurrencesBetween(
          r.recurrence,
          r.recurrence.anchorAt || r.triggerAt,
          rangeStart,
          rangeEndInclusive,
          120
        );
        for (const occ of occs) set.add(startOfLocalDay(occ));
      }
    }
    return set;
  }, [allDueTasks, matchingReminders, rangeEnd, rangeStart]);

  const stepPeriod = (dir: -1 | 1) => {
    if (expandedMonth) {
      const next = new Date(selDate.getFullYear(), selDate.getMonth() + dir, 1, 0, 0, 0, 0);
      const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
      next.setDate(Math.min(selDate.getDate(), maxDay));
      onSelectDay(next.getTime());
    } else {
      onSelectDay(addLocalDays(selectedDay, dir * 7));
    }
  };

  const monthLabel = selDate.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const isToday = selectedDay === todayStart;
  const selectedDayEnd = addLocalDays(selectedDay, 1) - 1;

  const overdueTasks = isToday
    ? allDueTasks.filter((r) => !r.task.completed && r.task.dueDate !== null && startOfLocalDay(r.task.dueDate) < todayStart)
    : [];
  const overdueReminders = isToday
    ? matchingReminders.filter((r) => viewOf(r, nowMs) === "overdue")
    : [];

  const dayTasks = allDueTasks
    .filter((r) => r.task.dueDate !== null && startOfLocalDay(r.task.dueDate) === selectedDay)
    .sort((a, b) => Number(a.task.completed) - Number(b.task.completed) || a.task.order - b.task.order);

  const dayReminders = matchingReminders.filter((r) => {
    if (startOfLocalDay(r.triggerAt) === selectedDay) return true;
    if (r.recurrence && selectedDay > todayStart) {
      return (
        occurrencesBetween(
          r.recurrence,
          r.recurrence.anchorAt || r.triggerAt,
          selectedDay,
          selectedDayEnd,
          3
        ).length > 0
      );
    }
    return false;
  });

  const renderTaskRow = (row: TaggedTaskRow, keyPrefix: string) => {
    const { task, workspaceId, workspaceName, listTitle } = row;
    const isOver = Boolean(!task.completed && task.dueDate && startOfLocalDay(task.dueDate) < todayStart);
    const prioLabel = formatPriorityLabel(task.priority);
    const metaNodes: ReactElement[] = [];
    if (listTitle) metaNodes.push(<span key="list">{listTitle}</span>);
    if (godMode) metaNodes.push(<span key="ws">{workspaceName}</span>);
    if (isOver && task.dueDate) {
      metaNodes.push(
        <span key="due" className="sk-meta-overdue">
          Due {formatShortDate(task.dueDate)}
        </span>
      );
    }
    if (prioLabel) {
      metaNodes.push(
        <span key="prio" className={priorityMetaClass(task.priority)}>
          {prioLabel}
        </span>
      );
    }
    const taskKey = makeScopedTaskKey("cal-task", workspaceId, task.id);
    const menuItems: SkeletonMenuItem[] = [
      { id: "copy", label: "Copy", onSelect: () => void copyToClipboard(task.title) },
      { id: "edit", label: "Edit", onSelect: () => onEditTask(workspaceId, task) },
      { id: "due", label: "Due date", onSelect: () => onDueTask(workspaceId, task) },
      { id: "priority", label: "Priority", onSelect: () => onPriorityTask(workspaceId, task) },
      ...(task.parentId ? [] : [{ id: "move", label: "Move", onSelect: () => onMoveTask(workspaceId, task) }]),
      { id: "select", label: "Select multiple", onSelect: () => onEnterTaskSelect(workspaceId, task) },
      { id: "archive", label: "Archive", onSelect: () => onArchiveTask(workspaceId, task) },
      { id: "delete", label: "Delete", danger: true, onSelect: () => void onDeleteTask(workspaceId, task) },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
    return (
      <SkeletonCard
        key={`${keyPrefix}-${task.id}`}
        muted={task.completed}
        selectable={selectMode}
        selected={selectedKeys.has(taskKey)}
        selectAriaLabel={`Select ${task.title}`}
        onToggleSelect={() => onToggleTaskSelect(workspaceId, task)}
        leading={
          <label className="sk-card-checkbox-wrap">
            <input
              type="checkbox"
              className="sk-card-checkbox"
              checked={task.completed}
              aria-label={`Tick off ${task.title}`}
              onChange={() => void onToggleTask(workspaceId, task)}
            />
          </label>
        }
        title={<span className={task.completed ? "sk-card-title-done" : undefined}>{task.title}</span>}
        subtitle={
          metaNodes.length > 0 ? (
            <>
              {metaNodes.map((node, idx) => (
                <span key={node.key} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  {node}
                </span>
              ))}
            </>
          ) : undefined
        }
        menuTriggerMode="card"
        menuAriaLabel={`Actions for ${task.title}`}
        menuItems={menuItems}
      />
    );
  };

  const renderReminderCard = (r: Reminder, keyPrefix: string) => {
    const rTimed = isReminderTimed(r);
    const isOver = viewOf(r, nowMs) === "overdue";
    const metaNodes: ReactElement[] = [];
    if (rTimed) {
      metaNodes.push(
        <span key="time">
          {new Date(r.triggerAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
        </span>
      );
    }
    if (isOver) {
      metaNodes.push(
        <span key="over" className="sk-meta-overdue">
          Due {formatShortDate(r.triggerAt)}
        </span>
      );
    }
    if (r.recurrence) metaNodes.push(<span key="rec">{describeRecurrence(r.recurrence)}</span>);
    if (r.source === "ics") metaNodes.push(<span key="ics">Imported</span>);

    const remWsId = r.workspaceId ?? getActiveWorkspaceId();
    const remKey = makeScopedTaskKey("cal-rem", remWsId, r.id);

    return (
      <SkeletonCard
        key={`${keyPrefix}-${r.id}`}
        selectable={selectMode}
        selected={selectedKeys.has(remKey)}
        selectAriaLabel={`Select reminder ${r.message}`}
        onToggleSelect={() => onToggleReminderSelect(remWsId, r)}
        leading={
          <span
            style={{
              width: 22,
              height: 24,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: isOver ? "#dc2626" : "var(--color-accent-primary)",
            }}
            aria-hidden="true"
          >
            <IconBell />
          </span>
        }
        title={r.message}
        subtitle={
          metaNodes.length > 0 ? (
            <>
              {metaNodes.map((node, idx) => (
                <span key={node.key} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  {node}
                </span>
              ))}
            </>
          ) : (
            "Reminder"
          )
        }
        menuTriggerMode="card"
        menuAriaLabel={`Actions for reminder ${r.message}`}
        menuItems={[
          { id: "done", label: "Mark done", onSelect: () => void onCompleteReminder(r) },
          { id: "open", label: "Open in Reminders", onSelect: () => onOpenReminder(r) },
          { id: "select", label: "Select multiple", onSelect: () => onEnterReminderSelect(remWsId, r) },
          { id: "cancel", label: "Cancel", onSelect: () => {} },
        ]}
      />
    );
  };

  const dayHeading =
    selectedDay === todayStart
      ? "Today"
      : selectedDay === addLocalDays(todayStart, 1)
      ? "Tomorrow"
      : selectedDay === addLocalDays(todayStart, -1)
      ? "Yesterday"
      : selDate.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

  return (
    <div className="sk-cards-stack">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            aria-label={expandedMonth ? "Previous month" : "Previous week"}
            onClick={() => stepPeriod(-1)}
          >
            ‹
          </button>
          <span style={{ fontSize: 15, fontWeight: 700, padding: "0 4px" }}>{monthLabel}</span>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            aria-label={expandedMonth ? "Next month" : "Next week"}
            onClick={() => stepPeriod(1)}
          >
            ›
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {!isToday && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => onSelectDay(todayStart)}
            >
              Today
            </button>
          )}
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            aria-expanded={expandedMonth}
            onClick={onToggleExpandedMonth}
          >
            {expandedMonth ? "Week" : "Month"}
          </button>
        </div>
      </div>

      <div className="sk-cal-strip" role="row">
        {CAL_WEEKDAYS.map((wd) => (
          <div
            key={wd}
            style={{
              textAlign: "center",
              fontSize: 11,
              fontWeight: 600,
              color: "var(--color-text-muted)",
              padding: "2px 0",
            }}
          >
            {wd}
          </div>
        ))}
      </div>

      <div className="sk-cal-strip" role="grid" aria-label={monthLabel}>
        {gridDays.map((cell) => {
          const active = cell.dayStart === selectedDay;
          const hasItems = eventDays.has(cell.dayStart);
          const cellLabel = new Date(cell.dayStart).toLocaleDateString(undefined, {
            weekday: "long",
            month: "short",
            day: "numeric",
          });
          return (
            <button
              key={cell.dayStart}
              type="button"
              className={`sk-cal-day clickable${active ? " sk-cal-day-active" : ""}${cell.outside ? " sk-cal-day-outside" : ""}`}
              aria-label={cellLabel}
              aria-pressed={active}
              onClick={() => onSelectDay(cell.dayStart)}
            >
              <span>{cell.dayNum}</span>
              {hasItems && <span className="sk-cal-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      {isToday && (overdueTasks.length > 0 || overdueReminders.length > 0) && (
        <div className="sk-cards-stack">
          <div className="sk-group-header">
            <span className="sk-meta-overdue">Overdue</span>
            <span>{overdueTasks.length + overdueReminders.length}</span>
          </div>
          {overdueTasks.map((row) => renderTaskRow(row, "cal-over-task"))}
          {overdueReminders.map((r) => renderReminderCard(r, "cal-over-rem"))}
        </div>
      )}

      <div className="sk-cards-stack">
        <div className="sk-group-header">
          <span>{dayHeading}</span>
          <span>{dayTasks.length + dayReminders.length}</span>
        </div>
        {dayTasks.length === 0 && dayReminders.length === 0 ? (
          <p className="tl-empty">Nothing due on {dayHeading.toLowerCase()}.</p>
        ) : (
          <>
            {dayTasks.map((row) => renderTaskRow(row, "cal-day-task"))}
            {dayReminders.map((r) => renderReminderCard(r, "cal-day-rem"))}
          </>
        )}
      </div>
    </div>
  );
}

function TasksPriorityView({
  groups,
  godMode,
  searchQuery,
  noPriorityOpen,
  onToggleNoPriority,
  selectMode,
  selectedKeys,
  onToggleTaskSelect,
  onEnterTaskSelect,
  onToggleTask,
  onEditTask,
  onDueTask,
  onPriorityTask,
  onArchiveTask,
  onMoveTask,
  onOpenList,
  onDeleteTask,
}: {
  groups: WorkspaceTaskGroup[];
  godMode: boolean;
  searchQuery: string;
  noPriorityOpen: boolean;
  onToggleNoPriority: () => void;
  selectMode: boolean;
  selectedKeys: Set<string>;
  onToggleTaskSelect: (wsId: string, task: Task) => void;
  onEnterTaskSelect: (wsId: string, task: Task) => void;
  onToggleTask: (wsId: string, task: Task) => Promise<void>;
  onEditTask: (wsId: string, task: Task) => void;
  onDueTask: (wsId: string, task: Task) => void;
  onPriorityTask: (wsId: string, task: Task) => void;
  onArchiveTask: (wsId: string, task: Task) => void;
  onMoveTask: (wsId: string, task: Task) => void;
  onOpenList: (wsId: string, listId: string, taskId: string) => void;
  onDeleteTask: (wsId: string, task: Task) => Promise<void>;
}) {
  const todayStart = startOfLocalDay(Date.now());
  const q = searchQuery.trim().toLowerCase();

  const buckets = useMemo(() => {
    const overdue: TaggedTaskRow[] = [];
    const high: TaggedTaskRow[] = [];
    const medium: TaggedTaskRow[] = [];
    const low: TaggedTaskRow[] = [];
    const none: TaggedTaskRow[] = [];

    for (const g of groups) {
      const listById = new Map(g.lists.map((l) => [l.id, l.title]));
      for (const t of g.tasks) {
        if (t.completed) continue;
        const listTitle = t.listId ? listById.get(t.listId) ?? null : null;
        if (
          q &&
          !t.title.toLowerCase().includes(q) &&
          !t.notes.toLowerCase().includes(q) &&
          !(listTitle ?? "").toLowerCase().includes(q)
        ) {
          continue;
        }
        const row: TaggedTaskRow = {
          workspaceId: g.workspaceId,
          workspaceName: g.workspaceName,
          listTitle,
          task: t,
        };
        if (t.dueDate !== null && startOfLocalDay(t.dueDate) < todayStart) {
          overdue.push(row);
        } else if (t.priority === "high") {
          high.push(row);
        } else if (t.priority === "medium") {
          medium.push(row);
        } else if (t.priority === "low") {
          low.push(row);
        } else {
          none.push(row);
        }
      }
    }

    const byDueAsc = (a: TaggedTaskRow, b: TaggedTaskRow) =>
      (a.task.dueDate ?? Infinity) - (b.task.dueDate ?? Infinity) ||
      a.task.order - b.task.order ||
      a.task.createdAt - b.task.createdAt;

    overdue.sort(byDueAsc);
    high.sort(byDueAsc);
    medium.sort(byDueAsc);
    low.sort(byDueAsc);
    none.sort(byDueAsc);

    return { overdue, high, medium, low, none };
  }, [groups, q, todayStart]);

  const totalOpen =
    buckets.overdue.length +
    buckets.high.length +
    buckets.medium.length +
    buckets.low.length +
    buckets.none.length;

  if (totalOpen === 0) {
    return (
      <p className="tl-empty">
        {q ? "No matching open tasks." : "No open tasks. Tap + to add one."}
      </p>
    );
  }

  const renderPriorityRow = (row: TaggedTaskRow) => {
    const { task, workspaceId, workspaceName, listTitle } = row;
    const isOver = Boolean(task.dueDate && startOfLocalDay(task.dueDate) < todayStart);
    const metaNodes: ReactElement[] = [];
    if (listTitle) metaNodes.push(<span key="list">{listTitle}</span>);
    if (godMode) metaNodes.push(<span key="ws">{workspaceName}</span>);
    if (task.dueDate) {
      metaNodes.push(
        <span key="due" className={isOver ? "sk-meta-overdue" : undefined}>
          Due {formatShortDate(task.dueDate)}
        </span>
      );
    }
    if (isOver && task.priority) {
      metaNodes.push(
        <span key="prio" className={priorityMetaClass(task.priority)}>
          {formatPriorityLabel(task.priority)}
        </span>
      );
    }
    if (task.notes.trim()) metaNodes.push(<span key="note">Note</span>);

    const taskKey = makeScopedTaskKey("task", workspaceId, task.id);
    const menuItems: SkeletonMenuItem[] = [
      { id: "copy", label: "Copy", onSelect: () => void copyToClipboard(task.title) },
      { id: "edit", label: "Edit", onSelect: () => onEditTask(workspaceId, task) },
      { id: "due", label: "Due date", onSelect: () => onDueTask(workspaceId, task) },
      { id: "priority", label: "Priority", onSelect: () => onPriorityTask(workspaceId, task) },
      ...(task.parentId ? [] : [{ id: "move", label: "Move", onSelect: () => onMoveTask(workspaceId, task) }]),
      ...(listTitle && task.listId
        ? [
            {
              id: "open-list",
              label: `Open ${listTitle}`,
              onSelect: () => onOpenList(workspaceId, task.listId!, task.id),
            },
          ]
        : []),
      { id: "select", label: "Select multiple", onSelect: () => onEnterTaskSelect(workspaceId, task) },
      { id: "archive", label: "Archive", onSelect: () => onArchiveTask(workspaceId, task) },
      { id: "delete", label: "Delete", danger: true, onSelect: () => void onDeleteTask(workspaceId, task) },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];

    return (
      <SkeletonCard
        key={task.id}
        selectable={selectMode}
        selected={selectedKeys.has(taskKey)}
        selectAriaLabel={`Select ${task.title}`}
        onToggleSelect={() => onToggleTaskSelect(workspaceId, task)}
        leading={
          <label className="sk-card-checkbox-wrap">
            <input
              type="checkbox"
              className="sk-card-checkbox"
              checked={task.completed}
              aria-label={`Tick off ${task.title}`}
              onChange={() => void onToggleTask(workspaceId, task)}
            />
          </label>
        }
        title={task.title}
        subtitle={
          metaNodes.length > 0 ? (
            <>
              {metaNodes.map((node, idx) => (
                <span key={node.key} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  {node}
                </span>
              ))}
            </>
          ) : undefined
        }
        menuTriggerMode="card"
        menuAriaLabel={`Actions for ${task.title}`}
        menuItems={menuItems}
      />
    );
  };

  const primaryGroups: Array<{ id: string; label: string; rows: TaggedTaskRow[]; danger?: boolean }> = [
    { id: "overdue", label: "Overdue", rows: buckets.overdue, danger: true },
    { id: "high", label: "High", rows: buckets.high },
    { id: "medium", label: "Medium", rows: buckets.medium },
    { id: "low", label: "Low", rows: buckets.low },
  ];

  return (
    <div className="sk-cards-stack">
      {primaryGroups.map((grp) =>
        grp.rows.length === 0 ? null : (
          <div key={grp.id} className="sk-cards-stack">
            <div className="sk-group-header">
              <span className={grp.danger ? "sk-meta-overdue" : undefined}>{grp.label}</span>
              <span>{grp.rows.length}</span>
            </div>
            {grp.rows.map(renderPriorityRow)}
          </div>
        )
      )}

      {buckets.none.length > 0 && (
        <div className="sk-cards-stack">
          <button
            type="button"
            className="sk-group-toggle-btn clickable"
            aria-expanded={noPriorityOpen}
            onClick={onToggleNoPriority}
          >
            <span>No priority ({buckets.none.length})</span>
            <span>{noPriorityOpen ? "▾" : "▸"}</span>
          </button>
          {noPriorityOpen && buckets.none.map(renderPriorityRow)}
        </div>
      )}
    </div>
  );
}

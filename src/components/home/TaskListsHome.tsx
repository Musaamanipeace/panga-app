import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { isTaskArchived, type TaskList, type TaskPriority } from "../../data/db";
import { listTaskLists } from "../../data/taskLists";
import {
  addSubtaskInWorkspace,
  archiveTaskInWorkspace,
  collectGlobalWorkspaceSnapshot,
  createTaskInWorkspace,
  deleteTaskInWorkspace,
  deleteTaskWithRemindersInWorkspace,
  isGodWorkspaceMode,
  toggleTaskCompletionInWorkspace,
  updateTaskInWorkspace,
} from "../../data/globalWorkspace";
import {
  listAllTasks,
  normalizeTaskPriority,
  type Task,
  type TaskNode,
} from "../../data/tasks";
import {
  TONE_PRESETS,
  completeReminder,
  createReminder,
  deleteReminder,
  isReminderOpen,
  isReminderTimed,
  listReminders,
  resolveLinkedRemindersForCompletedTask,
  startOfLocalDay,
  tomorrowMorning9Epoch,
  updateReminder,
  viewOf,
  type Reminder,
  type ReminderRecurrence,
} from "../../data/reminders";
import { describeRecurrence, occurrencesBetween } from "../../data/recurrence";
import { getActiveWorkspaceId } from "../../data/workspaceState";
import { switchWorkspace } from "../../data/workspaces";
import { ProofreadTrigger } from "../ProofreadTrigger";
import {
  Loading,
  copyToClipboard,
  showErrorToast,
  showToast,
  useAsync,
} from "../ui";
import { undo, withHistory } from "../../data/history";
import {
  MoveMultipleWorkspacesModal,
  MoveWorkspaceModal,
  canMoveAcrossWorkspaces,
} from "../MoveToWorkspaceButton";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { registerOpenEditor } from "../../sync/openEditorHold";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";
import {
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
import type { EmbeddedRemindersMeta } from "./HomeRemindersTab";

const HomeRemindersTab = lazy(() => import("./HomeRemindersTab"));
import {
  buildRefToken,
  descriptorForHomeTabRoute,
  extractTargetToClipboard,
  useRouteReference,
} from "../../data/routeLinkExtractor";
import { compareByDateTimeDesc, formatDateTime, getResourceTimestamp } from "../../utils/formatDateTime";

const TASK_COMPLETE_SORT_DELAY_MS = 550;

interface WorkspaceTaskGroup {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  tasks: Task[];
  archivedTasks: Task[];
  taskLists: TaskList[];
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

function renderTaskStarButton(task: Task, onToggleStar: (task: Task) => void): ReactElement {
  const starred = Boolean(task.starred);
  return (
    <button
      type="button"
      className={`sk-plain-icon-btn task-star-btn clickable${starred ? " task-star-btn-active" : ""}`}
      aria-label={starred ? `Unstar ${task.title}` : `Star ${task.title}`}
      aria-pressed={starred}
      title={starred ? "Starred" : "Star task"}
      onClick={(e) => {
        e.stopPropagation();
        onToggleStar(task);
      }}
    >
      {starred ? "★" : "☆"}
    </button>
  );
}

function splitWorkspaceTaskRows(
  workspaceId: string,
  workspaceName: string,
  isMain: boolean,
  rawTasks: Task[],
  rawTaskLists: TaskList[] = []
): WorkspaceTaskGroup {
  const tasks = rawTasks.filter((t) => !isTaskArchived(t));
  const directlyArchived = rawTasks.filter((t) => Boolean(t.archivedAt));
  const archivedIdsSet = new Set(directlyArchived.map((t) => t.id));
  const archivedTasks = directlyArchived.filter((t) => !t.parentId || !archivedIdsSet.has(t.parentId));
  const taskLists = rawTaskLists.filter((l) => !l.archivedAt);
  return {
    workspaceId,
    workspaceName,
    isMain,
    tasks,
    archivedTasks,
    taskLists,
  };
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

function formatTaskNodeForCopy(node: TaskNode): string {
  if (node.children.length === 0) return node.task.title;
  return [node.task.title, ...formatTaskTreeLines(node.children, 1)].join("\n");
}

function countSubtasksStats(
  children: TaskNode[],
  isDone: (t: Task) => boolean
): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const c of children) {
    total += 1;
    if (isDone(c.task)) done += 1;
    if (c.children.length > 0) {
      const nested = countSubtasksStats(c.children, isDone);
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

function sortAndFilterTaskNodes(
  nodes: TaskNode[],
  showCompleted: boolean,
  isDone: (t: Task) => boolean,
  getSortDone: (t: Task) => boolean,
  settlingIds: Record<string, true>
): TaskNode[] {
  const out: TaskNode[] = [];
  for (const n of nodes) {
    if (!showCompleted && isDone(n.task) && !settlingIds[n.task.id]) {
      continue;
    }
    const children = sortAndFilterTaskNodes(
      n.children,
      showCompleted,
      isDone,
      getSortDone,
      settlingIds
    );
    out.push({ task: n.task, children });
  }
  out.sort(
    (a, b) =>
      Number(getSortDone(a.task)) - Number(getSortDone(b.task)) ||
      compareByDateTimeDesc(a.task, b.task)
  );
  return out;
}

function collectNodeTasks(nodes: TaskNode[], out: Task[] = []): Task[] {
  for (const n of nodes) {
    out.push(n.task);
    if (n.children.length > 0) collectNodeTasks(n.children, out);
  }
  return out;
}

function makeScopedTaskKey(kind: "task" | "arch-task" | "cal-task" | "cal-rem", workspaceId: string, id: string): string {
  return `${kind}::${workspaceId}::${id}`;
}

function isRemindersViewParam(v?: string | null): boolean {
  return v === "reminders" || v === "today" || v === "overdue" || v === "upcoming";
}

/** TaskFlow section: Tasks, Calendar, Reminders, and Priority unified under one bottom bar. */
export default function TaskListsHome({
  initialTaskId,
  initialView,
  initialReminderId,
  initialReminderFolderId,
  initialReminderView,
}: {
  /** Legacy search deep links may still pass a folder or list id; task lists no longer exist here. */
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
            splitWorkspaceTaskRows(g.workspace.id, g.label, g.isMain, g.tables.tasks, g.tables.taskLists)
          );
          return { godMode: true, groups };
        }
        const [tasks, taskLists] = await Promise.all([
          listAllTasks({ includeArchived: true }),
          listTaskLists(),
        ]);
        return {
          godMode: false,
          groups: [splitWorkspaceTaskRows(getActiveWorkspaceId(), "Main", true, tasks, taskLists)],
        };
      })(),
    ]);

    return {
      godMode: workspacePayload.godMode,
      groups: workspacePayload.groups,
      reminders,
    };
  }, []);

  const { data, error, loading, reload } = useAsync(loader, [loader]);

  useEffect(() => {
    const onUpdate = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (
        matchesRemoteApplied(ev, {
          stores: ["tasks", "taskLists", "taskListFolders", "reminders", "reminderFolders"],
        })
      ) {
        void reload();
      }
    };
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-workspaces-updated", onUpdate);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("panga-workspaces-updated", onUpdate);
    };
  }, [reload]);

  const [tasksTab, setTasksTab] = useState<"tasks" | "calendar" | "reminders">(() => {
    if (initialReminderId || isRemindersViewParam(initialView)) return "reminders";
    if (initialView === "calendar") return "calendar";
    return "tasks";
  });
  const [priorityMode, setPriorityMode] = useState<boolean>(() => initialView === "priority");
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

  const [viewArchived, setViewArchived] = useState<boolean>(() => initialView === "archived");
  const [showCompleted, setShowCompleted] = useState(true);
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Instant completion feedback: tick + strikethrough appear immediately at 0ms,
  // hold position briefly (550ms), and then sort to the bottom.
  const [optimisticCompleted, setOptimisticCompleted] = useState<Record<string, boolean>>({});
  const [settlingCompletedOrder, setSettlingCompletedOrder] = useState<Record<string, true>>({});
  const settleTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = settleTimersRef.current;
    return () => {
      for (const timerId of timers.values()) window.clearTimeout(timerId);
      timers.clear();
    };
  }, []);

  const isTaskDone = useCallback(
    (t: Task) => optimisticCompleted[t.id] ?? t.completed,
    [optimisticCompleted]
  );

  const getSortDone = useCallback(
    (t: Task) => isTaskDone(t) && !settlingCompletedOrder[t.id],
    [isTaskDone, settlingCompletedOrder]
  );

  const handleToggleTaskInstant = useCallback(
    async (workspaceId: string, task: Task) => {
      const currentDone = optimisticCompleted[task.id] ?? task.completed;
      const nextDone = !currentDone;

      const existingTimer = settleTimersRef.current.get(task.id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        settleTimersRef.current.delete(task.id);
      }

      setOptimisticCompleted((prev) => ({ ...prev, [task.id]: nextDone }));

      if (nextDone) {
        setSettlingCompletedOrder((prev) => ({ ...prev, [task.id]: true }));
        const timerId = window.setTimeout(() => {
          settleTimersRef.current.delete(task.id);
          setSettlingCompletedOrder((prev) => {
            if (!prev[task.id]) return prev;
            const next = { ...prev };
            delete next[task.id];
            return next;
          });
        }, TASK_COMPLETE_SORT_DELAY_MS);
        settleTimersRef.current.set(task.id, timerId);
      } else {
        setSettlingCompletedOrder((prev) => {
          if (!prev[task.id]) return prev;
          const next = { ...prev };
          delete next[task.id];
          return next;
        });
      }

      try {
        await toggleTaskCompletionInWorkspace(workspaceId, task.id);
        if (nextDone) {
          await resolveLinkedRemindersForCompletedTask(task.id);
        }
        await reload();
      } finally {
        setOptimisticCompleted((prev) => {
          if (prev[task.id] !== nextDone) return prev;
          const next = { ...prev };
          delete next[task.id];
          return next;
        });
      }
    },
    [optimisticCompleted, reload]
  );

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
  const [bulkMoveTarget, setBulkMoveTarget] = useState<"tasks" | "reminders" | null>(null);
  const [bulkMoveWsKind, setBulkMoveWsKind] = useState<"task" | "reminder" | null>(null);
  const [bulkDueOpen, setBulkDueOpen] = useState(false);
  const [bulkDueDate, setBulkDueDate] = useState(() => toDateInputValue(Date.now()));
  const [bulkPriorityOpen, setBulkPriorityOpen] = useState(false);

  // Add bottom panel state
  const [addOpen, setAddOpen] = useState(false);
  const [addTitle, setAddTitle] = useState("");
  const [addDueDate, setAddDueDate] = useState("");
  const [addPriority, setAddPriority] = useState<TaskPriority | "">("");
  const [addRemindMe, setAddRemindMe] = useState(false);
  const [addRemindTime, setAddRemindTime] = useState("09:00");
  const [addRemindRepeat, setAddRemindRepeat] = useState<RepeatChoice>("none");
  const [addRemindTone, setAddRemindTone] = useState("default");
  const addInputRef = useRef<HTMLInputElement>(null);

  const [moveWorkspaceTarget, setMoveWorkspaceTarget] = useState<{
    kind: "task";
    id: string;
    label: string;
    workspaceId: string;
  } | null>(null);

  // Task editing / due-date / priority / subtask sheets
  const [editTaskTarget, setEditTaskTarget] = useState<{ workspaceId: string; task: Task } | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState("");
  const [editTaskNotes, setEditTaskNotes] = useState("");
  const [editTaskDueDate, setEditTaskDueDate] = useState("");
  const [editTaskDueTime, setEditTaskDueTime] = useState("");
  const [editTaskRepeat, setEditTaskRepeat] = useState<RepeatChoice>("none");
  const [editTaskListId, setEditTaskListId] = useState("");
  const [editTaskStarred, setEditTaskStarred] = useState(false);
  const [editTaskPriority, setEditTaskPriority] = useState<TaskPriority | "">("");
  const [editSubtaskDraft, setEditSubtaskDraft] = useState("");

  useEffect(() => {
    if (!editTaskTarget) return;
    return registerOpenEditor({
      scope: "workspace",
      workspaceId: editTaskTarget.workspaceId,
      store: "tasks",
      id: editTaskTarget.task.id,
    });
  }, [editTaskTarget]);

  const [dueTaskTarget, setDueTaskTarget] = useState<{ workspaceId: string; task: Task } | null>(null);
  const [dueTaskDate, setDueTaskDate] = useState("");

  const [priorityTaskTarget, setPriorityTaskTarget] = useState<{ workspaceId: string; task: Task } | null>(null);

  const [subtaskParent, setSubtaskParent] = useState<{ workspaceId: string; parentTask: Task } | null>(null);
  const [subtaskDraft, setSubtaskDraft] = useState("");
  const subtaskInputRef = useRef<HTMLInputElement>(null);

  const godMode = data?.godMode ?? false;
  const groups: WorkspaceTaskGroup[] = useMemo(() => data?.groups ?? [], [data]);
  const reminders: Reminder[] = useMemo(() => data?.reminders ?? [], [data]);
  const linkedReminderByTaskId = useMemo(() => {
    const map = new Map<string, Reminder>();
    for (const r of reminders) {
      if (r.linkedEntityType === "task" && r.linkedEntityId && isReminderOpen(r)) {
        const existing = map.get(r.linkedEntityId);
        if (!existing || r.triggerAt < existing.triggerAt) {
          map.set(r.linkedEntityId, r);
        }
      }
    }
    return map;
  }, [reminders]);

  const [bellTarget, setBellTarget] = useState<{ workspaceId: string; task: Task } | null>(null);
  const [bellCustomOpen, setBellCustomOpen] = useState(false);
  const [bellCustomDate, setBellCustomDate] = useState(() => toDateInputValue(Date.now()));
  const [bellCustomTime, setBellCustomTime] = useState("09:00");
  const [bellBusy, setBellBusy] = useState(false);

  useEffect(() => {
    exitSelectMode();
  }, [tasksTab, viewArchived, calSelectedDay, exitSelectMode]);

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
      setViewArchived(false);
      setHighlightedTaskId(null);
    } else if (initialView === "archived") {
      setTasksTab("tasks");
      setPriorityMode(false);
      setViewArchived(true);
      setHighlightedTaskId(null);
    } else if (initialView === "calendar") {
      setTasksTab("calendar");
      setPriorityMode(false);
      setViewArchived(false);
      setHighlightedTaskId(null);
    } else if (initialView === "priority") {
      setTasksTab("tasks");
      setPriorityMode(true);
      setViewArchived(false);
      setHighlightedTaskId(null);
    } else if (prev.view || prev.remId) {
      setTasksTab("tasks");
      setPriorityMode(false);
      setActiveReminderId(null);
      setViewArchived(false);
      setHighlightedTaskId(null);
    }
  }, [initialReminderId, initialView]);

  const appliedInitialTargetRef = useRef<string | null>(null);

  // Search results or reference links highlight a specific task directly.
  useEffect(() => {
    if (!initialTaskId) {
      appliedInitialTargetRef.current = null;
      return;
    }
    if (!data) return;
    if (appliedInitialTargetRef.current === initialTaskId) return;

    for (const g of data.groups) {
      const allTasks = [...g.tasks, ...g.archivedTasks];
      const targetTask = allTasks.find((t) => t.id === initialTaskId);
      if (targetTask) {
        appliedInitialTargetRef.current = initialTaskId;
        setTasksTab("tasks");
        setViewArchived(Boolean(targetTask.archivedAt));
        setHighlightedTaskId(targetTask.id);
        return;
      }
    }
  }, [data, initialTaskId]);

  const openAddPanel = useCallback(() => {
    setAddTitle("");
    setAddPriority("");
    if (tasksTab === "calendar") {
      setAddDueDate(toDateInputValue(calSelectedDay));
    } else {
      setAddDueDate("");
    }
    setAddOpen(true);
    window.setTimeout(() => {
      focusComposerSync(addInputRef.current, { label: "Task" });
    }, 20);
  }, [calSelectedDay, tasksTab]);

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    const title = addTitle.trim();
    if (!title) return;

    try {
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
        setAddOpen(false);
        showToast(`Reminder saved for ${formatShortDate(triggerAt)}`, "success");
        return;
      }

      const activeWsId = getActiveWorkspaceId();
      const dueDate = fromDateInputValue(addDueDate);
      const created = await createTaskInWorkspace(activeWsId, {
        listId: null,
        title,
        dueDate,
        priority: normalizeTaskPriority(addPriority),
      });
      setAddTitle("");
      setAddOpen(false);
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      const destLabel =
        dueDate !== null && startOfLocalDay(dueDate) === startOfLocalDay(Date.now())
          ? "Today"
          : dueDate !== null
            ? formatShortDate(dueDate)
            : "TaskFlow";
      showToast(
        `Task added to ${destLabel}`,
        "success",
        5000,
        created
          ? {
              label: "Undo",
              onClick: () => {
                void deleteTaskInWorkspace(activeWsId, created.id).then(async () => {
                  await reload();
                  window.dispatchEvent(new CustomEvent("panga-data-updated"));
                });
              },
            }
          : undefined
      );
    } catch (err) {
      showErrorToast(err, { action: "save that task", area: "storage", scope: "TaskListsHome.add" });
    }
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

  function openEditTaskSheet(workspaceId: string, task: Task) {
    setEditTaskTarget({ workspaceId, task });
    setEditTaskTitle(task.title);
    setEditTaskNotes(task.notes ?? "");
    setEditTaskDueDate(toDateInputValue(task.dueDate));
    setEditTaskDueTime(task.dueTime ?? "");
    setEditTaskRepeat(task.recurrence?.freq ?? "none");
    setEditTaskListId(task.listId ?? "");
    setEditTaskStarred(Boolean(task.starred));
    setEditTaskPriority(task.priority ?? "");
    setEditSubtaskDraft("");
  }

  async function handleToggleTaskStar(workspaceId: string, task: Task) {
    try {
      await updateTaskInWorkspace(workspaceId, task.id, { starred: !task.starred });
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    } catch (err) {
      showErrorToast(err, { action: "update that task", area: "storage", scope: "TaskListsHome.star" });
    }
  }

  async function handleAddInlineSubtask() {
    if (!editTaskTarget) return;
    const clean = editSubtaskDraft.trim();
    if (!clean) return;
    try {
      await addSubtaskInWorkspace(editTaskTarget.workspaceId, editTaskTarget.task.id, clean);
      setEditSubtaskDraft("");
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    } catch (err) {
      showErrorToast(err, { action: "add that subtask", area: "storage", scope: "TaskListsHome.inlineSubtask" });
    }
  }

  async function commitEditTask(e: React.FormEvent) {
    e.preventDefault();
    if (!editTaskTarget) return;
    const nextTitle = editTaskTitle.trim();
    if (!nextTitle) return;
    const nextDueDate = fromDateInputValue(editTaskDueDate);
    const nextRecurrence: ReminderRecurrence | null =
      editTaskRepeat === "none"
        ? null
        : {
            freq: editTaskRepeat,
            interval: editTaskTarget.task.recurrence?.freq === editTaskRepeat
              ? editTaskTarget.task.recurrence.interval || 1
              : 1,
            anchorAt: nextDueDate ?? editTaskTarget.task.dueDate ?? startOfLocalDay(Date.now()),
          };
    try {
      await updateTaskInWorkspace(editTaskTarget.workspaceId, editTaskTarget.task.id, {
        title: nextTitle,
        notes: editTaskNotes,
        dueDate: nextDueDate,
        dueTime: editTaskDueTime.trim() || null,
        recurrence: nextRecurrence,
        listId: editTaskListId || null,
        starred: editTaskStarred,
        priority: normalizeTaskPriority(editTaskPriority),
      });
      setEditTaskTarget(null);
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    } catch (err) {
      showErrorToast(err, { action: "save that task", area: "storage", scope: "TaskListsHome.edit" });
    }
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
    try {
      await addSubtaskInWorkspace(subtaskParent.workspaceId, subtaskParent.parentTask.id, title);
      setSubtaskDraft("");
      setSubtaskParent(null);
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    } catch (err) {
      showErrorToast(err, { action: "add that subtask", area: "storage", scope: "TaskListsHome.subtask" });
    }
  }

  const handleDeleteTaskWithUndo = useCallback(
    async (workspaceId: string, task: Task) => {
      const { deletedSubtaskCount, deletedReminderCount } =
        await deleteTaskWithRemindersInWorkspace(workspaceId, task.id, task.title);
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));

      const extras: string[] = [];
      if (deletedSubtaskCount > 0) {
        extras.push(`${deletedSubtaskCount} subtask${deletedSubtaskCount === 1 ? "" : "s"}`);
      }
      if (deletedReminderCount > 0) {
        extras.push(`${deletedReminderCount} reminder${deletedReminderCount === 1 ? "" : "s"}`);
      }
      const message =
        extras.length > 0
          ? `Deleted "${task.title}" and ${extras.join(" and ")}`
          : `Deleted "${task.title}"`;
      showToast(message, "info", 6500, {
        label: "Undo",
        onClick: () => {
          void undo().then(async () => {
            await reload();
            window.dispatchEvent(new CustomEvent("panga-data-updated"));
          });
        },
      });
    },
    [reload]
  );

  const openBellSheet = useCallback(
    (workspaceId: string, task: Task) => {
      const existing = linkedReminderByTaskId.get(task.id);
      if (existing) {
        const dt = new Date(existing.triggerAt);
        setBellCustomDate(toDateInputValue(existing.triggerAt));
        setBellCustomTime(
          `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`
        );
      } else {
        setBellCustomDate(toDateInputValue(Date.now()));
        setBellCustomTime("09:00");
      }
      setBellCustomOpen(false);
      setBellTarget({ workspaceId, task });
    },
    [linkedReminderByTaskId]
  );

  async function saveBellReminderAt(triggerAt: number) {
    if (!bellTarget || bellBusy) return;
    setBellBusy(true);
    try {
      const existing = linkedReminderByTaskId.get(bellTarget.task.id);
      if (existing) {
        await updateReminder(existing.id, {
          message: bellTarget.task.title,
          triggerAt,
          timed: true,
          status: "pending",
          lastAlertedAt: null,
          linkedEntityType: "task",
          linkedEntityId: bellTarget.task.id,
        });
        showToast(`Reminder updated for ${formatShortDate(triggerAt)}`, "success");
      } else {
        await createReminder({
          message: bellTarget.task.title,
          triggerAt,
          timed: true,
          linkedEntityType: "task",
          linkedEntityId: bellTarget.task.id,
          workspaceId: bellTarget.workspaceId,
        });
        showToast(`Reminder set for ${formatShortDate(triggerAt)}`, "success");
      }
      setBellTarget(null);
      setBellCustomOpen(false);
      await reload();
    } catch (err) {
      showErrorToast(err, { action: "save that reminder", area: "storage", scope: "TaskListsHome.saveBell" });
    } finally {
      setBellBusy(false);
    }
  }

  async function removeBellReminder() {
    if (!bellTarget || bellBusy) return;
    const existing = linkedReminderByTaskId.get(bellTarget.task.id);
    if (!existing) {
      setBellTarget(null);
      return;
    }
    setBellBusy(true);
    try {
      await deleteReminder(existing.id);
      showToast("Reminder removed", "info");
      setBellTarget(null);
      setBellCustomOpen(false);
      await reload();
    } catch (err) {
      showErrorToast(err, { action: "remove that reminder", area: "storage", scope: "TaskListsHome.removeBell" });
    } finally {
      setBellBusy(false);
    }
  }

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_task") {
      openAddPanel();
      return;
    }
    if (action === "tick_next") {
      const candidates: Array<{ workspaceId: string; task: Task }> = [];
      for (const g of groups) {
        for (const t of g.tasks) {
          if (!isTaskDone(t)) candidates.push({ workspaceId: g.workspaceId, task: t });
        }
      }
      candidates.sort(
        (a, b) => a.task.order - b.task.order || a.task.createdAt - b.task.createdAt
      );
      const next = candidates[0];
      if (!next) {
        showToast("No active tasks to tick off.", "info");
        return;
      }
      void handleToggleTaskInstant(next.workspaceId, next.task).then(() => {
        window.dispatchEvent(new CustomEvent("panga-data-updated"));
        showToast(`Ticked off: ${next.task.title}`, "success");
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

  const archivedTotal = groups.reduce((s, g) => s + g.archivedTasks.length, 0);
  const q = searchQuery.trim().toLowerCase();

  // Build maps & visible selection keys for the active TaskFlow view
  const { visibleSelectKeys, taskByScopedKey, reminderByScopedKey } = useMemo(() => {
    const taskMap = new Map<string, { workspaceId: string; task: Task }>();
    const remMap = new Map<string, { workspaceId: string; reminder: Reminder }>();
    const keys: string[] = [];

    if (tasksTab === "calendar") {
      const todayStart = startOfLocalDay(Date.now());
      const isToday = calSelectedDay === todayStart;
      const selectedDayEnd = calSelectedDay + 86_400_000 - 1;
      for (const g of groups) {
        for (const t of g.tasks) {
          if (!t.dueDate) continue;
          if (q && !t.title.toLowerCase().includes(q) && !t.notes.toLowerCase().includes(q)) continue;
          const dueDay = startOfLocalDay(t.dueDate);
          const done = isTaskDone(t);
          const inOverdue = isToday && (!done || Boolean(settlingCompletedOrder[t.id])) && dueDay < todayStart;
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
    } else if (priorityMode) {
      for (const g of groups) {
        for (const t of g.tasks) {
          if (isTaskDone(t) && !settlingCompletedOrder[t.id]) continue;
          if (q && !t.title.toLowerCase().includes(q) && !t.notes.toLowerCase().includes(q)) {
            continue;
          }
          const k = makeScopedTaskKey("task", g.workspaceId, t.id);
          keys.push(k);
          taskMap.set(k, { workspaceId: g.workspaceId, task: t });
        }
      }
    } else if (viewArchived) {
      for (const g of groups) {
        for (const t of g.archivedTasks) {
          if (q && !t.title.toLowerCase().includes(q)) continue;
          const k = makeScopedTaskKey("arch-task", g.workspaceId, t.id);
          keys.push(k);
          taskMap.set(k, { workspaceId: g.workspaceId, task: t });
        }
      }
    } else if (tasksTab === "tasks") {
      for (const g of groups) {
        const roots = sortAndFilterTaskNodes(
          buildNodesFromFlatTasks(g.tasks),
          showCompleted,
          isTaskDone,
          getSortDone,
          settlingCompletedOrder
        ).filter((n) => nodeMatchesQuery(n, searchQuery));
        const visibleTasks = collectNodeTasks(roots);
        for (const t of visibleTasks) {
          const k = makeScopedTaskKey("task", g.workspaceId, t.id);
          keys.push(k);
          taskMap.set(k, { workspaceId: g.workspaceId, task: t });
        }
      }
    }

    return {
      visibleSelectKeys: Array.from(new Set(keys)),
      taskByScopedKey: taskMap,
      reminderByScopedKey: remMap,
    };
  }, [
    calSelectedDay,
    getSortDone,
    groups,
    isTaskDone,
    priorityMode,
    q,
    reminders,
    searchQuery,
    settlingCompletedOrder,
    showCompleted,
    tasksTab,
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

  const selectedReminderRows = useMemo(() => {
    const out: Array<{ workspaceId: string; reminder: Reminder }> = [];
    for (const key of selectedKeys) {
      const hit = reminderByScopedKey.get(key);
      if (hit) out.push(hit);
    }
    return out;
  }, [reminderByScopedKey, selectedKeys]);

  const activeSelectedCount = selectedTaskRows.length + selectedReminderRows.length;
  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  const taskFlowDescriptor =
    tasksTab === "reminders"
      ? null
      : tasksTab === "calendar"
        ? descriptorForHomeTabRoute("Calendar")
        : priorityMode
          ? descriptorForHomeTabRoute("Priority")
          : viewArchived
            ? descriptorForHomeTabRoute("Archived")
            : descriptorForHomeTabRoute("TaskFlow");
  useRouteReference("home:taskflow", taskFlowDescriptor, 2);

  if (error) return <div className="error-banner" role="alert">{String(error)}</div>;
  if (loading && !data && tasksTab !== "reminders") return <div className="empty-state">Loading tasks…</div>;

  async function handleBulkDelete() {
    if (activeSelectedCount === 0 || bulkBusy) return;
    const total = activeSelectedCount;

    setBulkBusy(true);
    try {
      await withHistory(`delete ${total} item${total === 1 ? "" : "s"}`, async () => {
        // Deduplicate ancestor/descendant tasks so deleting a parent doesn't double-delete children
        const selectedTaskIdSet = new Set(
          selectedTaskRows.map((r) => `${r.workspaceId}:${r.task.id}`)
        );
        for (const row of selectedTaskRows) {
          if (row.task.parentId && selectedTaskIdSet.has(`${row.workspaceId}:${row.task.parentId}`)) continue;
          await deleteTaskInWorkspace(row.workspaceId, row.task.id);
        }
        for (const row of selectedReminderRows) {
          await deleteReminder(row.reminder.id);
        }
      });
      exitSelectMode();
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkArchive(archived: boolean) {
    if (selectedTaskRows.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      for (const row of selectedTaskRows) {
        await archiveTaskInWorkspace(row.workspaceId, row.task.id, archived);
      }
      const total = selectedTaskRows.length;
      exitSelectMode();
      await reload();
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      showToast(`${archived ? "Archived" : "Restored"} ${total} task${total === 1 ? "" : "s"}`, "info");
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

  async function handleBulkCopy() {
    if (activeSelectedCount === 0) return;
    const chunks: string[] = [];
    for (const row of selectedTaskRows) chunks.push(row.task.title);
    for (const row of selectedReminderRows) chunks.push(row.reminder.message);
    if (chunks.length > 0) {
      await copyToClipboard(chunks.join("\n"));
    }
  }

  let pageTitle = "Tasks";
  let pageSubtitle: string | undefined;
  let onPageBack: (() => void) | undefined;
  let pageActions: SkeletonMenuItem[] = [];

  const selectMenuItem: SkeletonMenuItem | null =
    tasksTab === "reminders"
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

  if (tasksTab === "calendar") {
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
  } else if (tasksTab === "reminders") {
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
  } else if (priorityMode && !viewArchived) {
    pageTitle = "Priority";
    onPageBack = () => setPriorityMode(false);
    pageActions = [
      ...(selectMenuItem ? [selectMenuItem] : []),
      {
        id: "new-task",
        label: "Add task",
        onSelect: () => openAddPanel(),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  } else if (viewArchived) {
    pageTitle = "Archived";
    onPageBack = () => {
      setViewArchived(false);
      setHighlightedTaskId(null);
    };
    pageActions = [
      ...(selectMenuItem ? [selectMenuItem] : []),
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  } else {
    const allActiveTasks = groups.flatMap((g) => g.tasks);
    const doneCount = allActiveTasks.filter(isTaskDone).length;
    const totalCount = allActiveTasks.length;
    pageSubtitle =
      doneCount > 0
        ? `${totalCount} ${totalCount === 1 ? "task" : "tasks"}, ${doneCount} done`
        : `${totalCount} ${totalCount === 1 ? "task" : "tasks"}`;
    pageActions = [
      ...(selectMenuItem ? [selectMenuItem] : []),
      {
        id: "toggle-completed",
        label: showCompleted ? "Hide completed" : "Show completed",
        onSelect: () => setShowCompleted((v) => !v),
      },
      {
        id: "archived",
        label: archivedTotal > 0 ? `Archived (${archivedTotal})` : "Archived",
        onSelect: () => setViewArchived(true),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  }

  const anySelectActive = selectMode || (tasksTab === "reminders" && Boolean(remMeta.selectMode));

  let bulkPrimaryActions: BulkActionItem[] = [];
  let bulkMoreActions: BulkActionItem[] = [];

  if (viewArchived) {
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
  } else {
    const hasOpenTask =
      selectedTaskRows.some((r) => !isTaskDone(r.task)) || selectedReminderRows.length > 0;
    const hasCompletedTask = selectedTaskRows.some((r) => isTaskDone(r.task));
    const hasTasks = selectedTaskRows.length > 0;
    const canMoveAcross = canMoveAcrossWorkspaces() && (hasTasks || selectedReminderRows.length > 0);

    bulkPrimaryActions = [
      ...(canMoveAcross
        ? [
            {
              id: "bulk-move",
              label: "Move",
              onSelect: () => {
                if (hasTasks && selectedReminderRows.length > 0) {
                  setBulkMoveTarget("tasks");
                } else if (hasTasks) {
                  setBulkMoveWsKind("task");
                } else {
                  setBulkMoveWsKind("reminder");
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
        searchPlaceholder={tasksTab === "reminders" ? "Filter reminders…" : "Filter tasks…"}
        pageTitle={pageTitle}
        pageSubtitle={pageSubtitle}
        onPageBack={onPageBack}
        pageActions={pageActions}
        pencilAriaLabel={tasksTab === "reminders" ? "Reminders actions" : "TaskFlow actions"}
        addAction={
          !viewArchived && !anySelectActive
            ? {
                ariaLabel: tasksTab === "reminders" ? "Add a reminder" : "Add a task",
                onClick: () => {
                  if (tasksTab === "reminders") {
                    setRemAddNonce((n) => n + 1);
                  } else {
                    openAddPanel();
                  }
                },
              }
            : null
        }
        hasBottomBar
        viewBar={
          <BottomNavBar
            ariaLabel="TaskFlow views"
            items={[
              (() => {
                const d = descriptorForHomeTabRoute("TaskFlow");
                return {
                  id: "tasks",
                  label: "Tasks",
                  icon: <IconTasks />,
                  active: tasksTab === "tasks",
                  onClick: () => {
                    setTasksTab("tasks");
                    setViewArchived(false);
                    setHighlightedTaskId(null);
                  },
                  extractToken: d.token,
                  extractLabel: d.label,
                  extractRoute: d.route,
                };
              })(),
              (() => {
                const d = descriptorForHomeTabRoute("Calendar");
                return {
                  id: "calendar",
                  label: "Calendar",
                  icon: <IconCalendar />,
                  active: tasksTab === "calendar",
                  onClick: () => {
                    setTasksTab("calendar");
                    setViewArchived(false);
                    setHighlightedTaskId(null);
                  },
                  extractToken: d.token,
                  extractLabel: d.label,
                  extractRoute: d.route,
                };
              })(),
              (() => {
                const d = descriptorForHomeTabRoute("Reminders");
                return {
                  id: "reminders",
                  label: "Reminders",
                  icon: <IconBell width={20} height={20} />,
                  active: tasksTab === "reminders",
                  onClick: () => {
                    setTasksTab("reminders");
                    setViewArchived(false);
                    setHighlightedTaskId(null);
                  },
                  extractToken: d.token,
                  extractLabel: d.label,
                  extractRoute: d.route,
                };
              })(),
            ]}
          />
        }
      >
        {tasksTab === "calendar" ? (
          <TasksCalendarView
            groups={groups}
            godMode={godMode}
            reminders={reminders}
            searchQuery={searchQuery}
            selectedDay={calSelectedDay}
            onSelectDay={setCalSelectedDay}
            expandedMonth={calExpandedMonth}
            onToggleExpandedMonth={() => setCalExpandedMonth((v) => !v)}
            isTaskDone={isTaskDone}
            getSortDone={getSortDone}
            settlingCompletedOrder={settlingCompletedOrder}
            selectMode={selectMode}
            selectedKeys={selectedKeys}
            onToggleTaskSelect={(wsId, t) => toggleKey(makeScopedTaskKey("cal-task", wsId, t.id))}
            onEnterTaskSelect={(wsId, t) => enterSelectMode(makeScopedTaskKey("cal-task", wsId, t.id))}
            onToggleReminderSelect={(wsId, r) => toggleKey(makeScopedTaskKey("cal-rem", wsId, r.id))}
            onEnterReminderSelect={(wsId, r) => enterSelectMode(makeScopedTaskKey("cal-rem", wsId, r.id))}
            onToggleTask={(wsId, t) => void handleToggleTaskInstant(wsId, t)}
            onToggleStar={(wsId, t) => void handleToggleTaskStar(wsId, t)}
            onEditTask={openEditTaskSheet}
            onDueTask={openDueDateSheet}
            onPriorityTask={openPrioritySheet}
            onAddSubtask={openSubtaskSheet}
            onArchiveTask={(wsId, t) => void handleArchiveTask(wsId, t, true)}
            onMoveTask={(wsId, t) =>
              setMoveWorkspaceTarget({ kind: "task", id: t.id, label: t.title, workspaceId: wsId })
            }
            linkedReminderByTaskId={linkedReminderByTaskId}
            onRemindTask={openBellSheet}
            onDeleteTask={(wsId, t) => handleDeleteTaskWithUndo(wsId, t)}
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
              setViewArchived(false);
            }}
          />
        ) : tasksTab === "reminders" ? (
          <Suspense fallback={<Loading label="Loading reminders…" />}>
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
          </Suspense>
        ) : viewArchived ? (
          <div className="sk-cards-stack">
            {archivedTotal === 0 ? (
              <p className="tl-empty">No archived tasks.</p>
            ) : (
              groups.map((g) => {
                const matchTasks = g.archivedTasks
                  .filter((t) => !q || t.title.toLowerCase().includes(q))
                  .slice()
                  .sort(compareByDateTimeDesc);
                if (matchTasks.length === 0) return null;
                return (
                  <div key={g.workspaceId} className="sk-cards-stack">
                    {godMode && (
                      <div className="sk-group-header">
                        <button
                          type="button"
                          className="sk-group-ws-link clickable"
                          aria-label={`Open ${g.workspaceName} workspace`}
                          onClick={() => void switchWorkspace(g.workspaceId)}
                        >
                          {g.workspaceName}
                        </button>
                        <span>{matchTasks.length}</span>
                      </div>
                    )}
                    {matchTasks.map((t) => {
                      const prioLabel = formatPriorityLabel(t.priority);
                      const taskKey = makeScopedTaskKey("arch-task", g.workspaceId, t.id);
                      const done = isTaskDone(t);
                      const stamp = formatDateTime(getResourceTimestamp(t));
                      return (
                        <SkeletonCard
                          key={`arch-task-${t.id}`}
                          muted
                          selectable={selectMode}
                          selected={isSelected(taskKey)}
                          selectAriaLabel={`Select archived task ${t.title}`}
                          onToggleSelect={() => toggleKey(taskKey)}
                          title={<span className={done ? "sk-card-title-done" : undefined}>{t.title}</span>}
                          subtitle={(() => {
                            const parts: ReactElement[] = [];
                            if (t.dueDate) parts.push(<span key="due">Due {formatShortDate(t.dueDate)}</span>);
                            if (prioLabel) parts.push(<span key="prio">{prioLabel}</span>);
                            if (stamp) parts.push(<span key="stamp" className="sk-meta-date">{stamp}</span>);
                            if (parts.length === 0) return "Archived task";
                            return (
                              <>
                                {parts.map((p, idx) => (
                                  <span key={p.key} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                                    {idx > 0 && <span aria-hidden="true">·</span>}
                                    {p}
                                  </span>
                                ))}
                              </>
                            );
                          })()}
                          onCopy={() => void copyToClipboard(t.title)}
                          copyAriaLabel={`Copy ${t.title}`}
                          extractToken={buildRefToken("task", t.id, t.title)}
                          extractLabel={t.title}
                          extractRoute={`/home?tab=TaskFlow&view=archived&task=${encodeURIComponent(t.id)}`}
                          menuTriggerMode="card"
                          quickDelete
                          reminderActive={linkedReminderByTaskId.has(t.id)}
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
                              id: "remind",
                              label: linkedReminderByTaskId.has(t.id) ? "Edit reminder" : "Set reminder",
                              onSelect: () => openBellSheet(g.workspaceId, t),
                            },
                            {
                              id: "extract-link",
                              label: "Extract link to clipboard",
                              onSelect: () =>
                                void extractTargetToClipboard(
                                  buildRefToken("task", t.id, t.title),
                                  t.title
                                ),
                            },
                            {
                              id: "delete",
                              label: "Delete",
                              danger: true,
                              onSelect: () => void handleDeleteTaskWithUndo(g.workspaceId, t),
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
        ) : (
          <div className="sk-cards-stack">
            <div className="tasks-mode-bar">
              <button
                type="button"
                className={`btn-secondary btn-small clickable tasks-priority-btn${priorityMode ? " is-active" : ""}`}
                aria-pressed={priorityMode}
                onClick={() => setPriorityMode((v) => !v)}
              >
                <IconPriority />
                <span>{priorityMode ? "Done arranging" : "Priority"}</span>
              </button>
              {priorityMode && (
                <span className="tasks-priority-hint">
                  Drag ≡ to rank tasks. Top is highest priority.
                </span>
              )}
            </div>
            {priorityMode ? (
              <TasksPriorityView
                groups={groups}
                godMode={godMode}
                searchQuery={searchQuery}
                isTaskDone={isTaskDone}
                settlingCompletedOrder={settlingCompletedOrder}
                selectMode={selectMode}
                selectedKeys={selectedKeys}
                onToggleTaskSelect={(wsId, t) => toggleKey(makeScopedTaskKey("task", wsId, t.id))}
                onEnterTaskSelect={(wsId, t) => enterSelectMode(makeScopedTaskKey("task", wsId, t.id))}
                onToggleTask={(wsId, t) => void handleToggleTaskInstant(wsId, t)}
                onToggleStar={(wsId, t) => void handleToggleTaskStar(wsId, t)}
                onEditTask={openEditTaskSheet}
                onDueTask={openDueDateSheet}
                onPriorityTask={openPrioritySheet}
                onAddSubtask={openSubtaskSheet}
                onArchiveTask={(wsId, t) => void handleArchiveTask(wsId, t, true)}
                onMoveTask={(wsId, t) =>
                  setMoveWorkspaceTarget({ kind: "task", id: t.id, label: t.title, workspaceId: wsId })
                }
                onReorderTasks={async (ordered) => {
                  await Promise.all(
                    ordered.map((row, idx) =>
                      updateTaskInWorkspace(row.workspaceId, row.task.id, { priorityRank: idx })
                    )
                  );
                  await reload();
                }}
                linkedReminderByTaskId={linkedReminderByTaskId}
                onRemindTask={openBellSheet}
                onDeleteTask={(wsId, t) => handleDeleteTaskWithUndo(wsId, t)}
              />
            ) : (
              <TaskTree
                groups={groups}
                godMode={godMode}
                showCompleted={showCompleted}
                searchQuery={searchQuery}
                highlightedTaskId={highlightedTaskId}
                isTaskDone={isTaskDone}
                getSortDone={getSortDone}
                settlingCompletedOrder={settlingCompletedOrder}
                selectMode={selectMode}
                selectedKeys={selectedKeys}
                onToggleSelect={(wsId, t) => toggleKey(makeScopedTaskKey("task", wsId, t.id))}
                onEnterSelect={(wsId, t) => enterSelectMode(makeScopedTaskKey("task", wsId, t.id))}
                onToggleTask={(wsId, t) => void handleToggleTaskInstant(wsId, t)}
                onToggleStar={(wsId, t) => void handleToggleTaskStar(wsId, t)}
                onEditTask={openEditTaskSheet}
                onDueTask={openDueDateSheet}
                onPriorityTask={openPrioritySheet}
                onArchiveTask={(wsId, t) => void handleArchiveTask(wsId, t, !t.archivedAt)}
                onAddSubtask={openSubtaskSheet}
                onMoveTask={(wsId, t) =>
                  setMoveWorkspaceTarget({ kind: "task", id: t.id, label: t.title, workspaceId: wsId })
                }
                linkedReminderByTaskId={linkedReminderByTaskId}
                onRemindTask={openBellSheet}
                onDeleteTask={(wsId, t) => handleDeleteTaskWithUndo(wsId, t)}
              />
            )}
          </div>
        )}
      </SectionShell>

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

      {/* Add Task / Reminder Bottom Panel */}
      <BottomPanel
        open={addOpen}
        title={addRemindMe ? "New reminder" : "Add a task"}
        onClose={() => setAddOpen(false)}
      >
        <form className="sk-cards-stack" onSubmit={(e) => void handleAddSubmit(e)}>
          <input
            ref={addInputRef}
            autoFocus
            type="text"
            value={addTitle}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Task")}
            onChange={(e) => setAddTitle(e.target.value)}
            placeholder={addRemindMe ? "What should Panga remind you?" : "Add a task"}
            aria-label="Add a task"
            {...spellInput}
          />

          <>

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

          <div className="panel-foot-row">
            {addTitle.trim() && <ProofreadTrigger value={addTitle} onApply={setAddTitle} />}
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setAddOpen(false)}>
              Done
            </button>
            <button type="submit" className="btn-primary btn-small clickable" disabled={!addTitle.trim()}>
              {addRemindMe ? "Save reminder" : "Add"}
            </button>
          </div>
        </form>
      </BottomPanel>

      {/* Edit Task Bottom Panel (Google Tasks parity: single-screen editor) */}
      <BottomPanel
        open={Boolean(editTaskTarget)}
        title="Edit task"
        onClose={() => setEditTaskTarget(null)}
      >
        {(() => {
          const targetGroup = editTaskTarget
            ? groups.find((g) => g.workspaceId === editTaskTarget.workspaceId)
            : undefined;
          const targetLists = targetGroup?.taskLists ?? [];
          const targetSubtasks = editTaskTarget && targetGroup
            ? targetGroup.tasks.filter((t) => t.parentId === editTaskTarget.task.id)
            : [];
          return (
            <form className="sk-cards-stack" onSubmit={(e) => void commitEditTask(e)}>
              <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 auto" }}>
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
                <button
                  type="button"
                  className={`sk-plain-icon-btn task-star-btn clickable${editTaskStarred ? " task-star-btn-active" : ""}`}
                  aria-label={editTaskStarred ? "Unstar task" : "Star task"}
                  aria-pressed={editTaskStarred}
                  title={editTaskStarred ? "Starred" : "Star task"}
                  onClick={() => setEditTaskStarred((v) => !v)}
                >
                  {editTaskStarred ? "★" : "☆"}
                </button>
              </div>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                <span>Details</span>
                <textarea
                  rows={3}
                  value={editTaskNotes}
                  aria-label="Task notes"
                  placeholder="Add details"
                  onChange={(e) => setEditTaskNotes(e.target.value)}
                  {...spellInput}
                />
              </label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 140px" }}>
                  <span>Date</span>
                  <input
                    type="date"
                    aria-label="Edit due date"
                    value={editTaskDueDate}
                    onChange={(e) => setEditTaskDueDate(e.target.value)}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 110px" }}>
                  <span>Time</span>
                  <input
                    type="time"
                    aria-label="Edit due time"
                    value={editTaskDueTime}
                    onChange={(e) => setEditTaskDueTime(e.target.value)}
                  />
                </label>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 130px" }}>
                  <span>Repeat</span>
                  <select
                    aria-label="Edit repeat rule"
                    value={editTaskRepeat}
                    onChange={(e) => setEditTaskRepeat(e.target.value as RepeatChoice)}
                  >
                    <option value="none">Does not repeat</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 130px" }}>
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
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                <span>List</span>
                <select
                  aria-label="Task list"
                  value={editTaskListId}
                  onChange={(e) => setEditTaskListId(e.target.value)}
                >
                  <option value="">No list (Inbox)</option>
                  {targetLists.map((list) => (
                    <option key={list.id} value={list.id}>
                      {list.title}
                    </option>
                  ))}
                </select>
              </label>

              {editTaskTarget && !editTaskTarget.task.parentId && (
                <div className="task-edit-subtasks" aria-label="Subtasks">
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Subtasks</span>
                  {targetSubtasks.map((sub) => {
                    const subDone = isTaskDone(sub);
                    return (
                      <label key={sub.id} className="task-edit-subtask-row">
                        <input
                          type="checkbox"
                          className="sk-card-checkbox"
                          checked={subDone}
                          aria-label={`Tick off subtask ${sub.title}`}
                          onChange={() => void handleToggleTaskInstant(editTaskTarget.workspaceId, sub)}
                        />
                        <span className={subDone ? "sk-card-title-done" : undefined}>{sub.title}</span>
                      </label>
                    );
                  })}
                  <div className="task-edit-subtask-add">
                    <input
                      type="text"
                      value={editSubtaskDraft}
                      aria-label="Add subtask"
                      placeholder="Add subtask…"
                      onChange={(e) => setEditSubtaskDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleAddInlineSubtask();
                        }
                      }}
                      {...spellInput}
                    />
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={!editSubtaskDraft.trim()}
                      onClick={() => void handleAddInlineSubtask()}
                    >
                      Add
                    </button>
                  </div>
                </div>
              )}

              <div className="panel-foot-row">
                {(editTaskDueDate || editTaskDueTime) && (
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={() => {
                      setEditTaskDueDate("");
                      setEditTaskDueTime("");
                    }}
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
          );
        })()}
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

      {moveWorkspaceTarget && (
        <MoveWorkspaceModal
          open
          kind={moveWorkspaceTarget.kind}
          id={moveWorkspaceTarget.id}
          itemLabel={moveWorkspaceTarget.label}
          sourceWorkspaceId={moveWorkspaceTarget.workspaceId}
          onMoved={async () => {
            setMoveWorkspaceTarget(null);
            await reload();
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

      {/* Task Bell Reminder Bottom Panel */}
      <BottomPanel
        open={Boolean(bellTarget)}
        title={
          bellTarget
            ? linkedReminderByTaskId.has(bellTarget.task.id)
              ? `Reminder: ${bellTarget.task.title}`
              : `Remind me: ${bellTarget.task.title}`
            : "Set reminder"
        }
        onClose={() => {
          setBellTarget(null);
          setBellCustomOpen(false);
        }}
      >
        {bellTarget && (() => {
          const existing = linkedReminderByTaskId.get(bellTarget.task.id);
          const nowDate = new Date();
          const showEvening = nowDate.getHours() < 18;
          const eveningEpoch = () => {
            const d = new Date();
            d.setHours(18, 0, 0, 0);
            return d.getTime();
          };
          return (
            <div className="sk-cards-stack">
              {existing && (
                <p style={{ fontSize: 13, color: "var(--color-text-muted)", margin: 0 }}>
                  Currently set for{" "}
                  <strong>
                    {new Intl.DateTimeFormat(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(existing.triggerAt)}
                  </strong>
                </p>
              )}

              <button
                type="button"
                className="btn-secondary clickable"
                style={{ justifyContent: "flex-start", minHeight: 44 }}
                disabled={bellBusy}
                onClick={() => void saveBellReminderAt(Date.now() + 60 * 60 * 1000)}
              >
                In 1 hour
              </button>

              {showEvening && (
                <button
                  type="button"
                  className="btn-secondary clickable"
                  style={{ justifyContent: "flex-start", minHeight: 44 }}
                  disabled={bellBusy}
                  onClick={() => void saveBellReminderAt(eveningEpoch())}
                >
                  This evening (18:00)
                </button>
              )}

              <button
                type="button"
                className="btn-secondary clickable"
                style={{ justifyContent: "flex-start", minHeight: 44 }}
                disabled={bellBusy}
                onClick={() => void saveBellReminderAt(tomorrowMorning9Epoch())}
              >
                Tomorrow (09:00)
              </button>

              <button
                type="button"
                className="btn-secondary clickable"
                style={{ justifyContent: "flex-start", minHeight: 44 }}
                disabled={bellBusy}
                onClick={() => setBellCustomOpen((v) => !v)}
              >
                Pick date and time
              </button>

              {bellCustomOpen && (
                <form
                  className="sk-cards-stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const ts = combineDateAndTime(bellCustomDate, bellCustomTime);
                    void saveBellReminderAt(ts);
                  }}
                >
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 140px" }}>
                      <span>Date</span>
                      <input
                        type="date"
                        aria-label="Reminder date"
                        value={bellCustomDate}
                        onChange={(e) => setBellCustomDate(e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, flex: "1 1 110px" }}>
                      <span>Time</span>
                      <input
                        type="time"
                        aria-label="Reminder time"
                        value={bellCustomTime}
                        onChange={(e) => setBellCustomTime(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="panel-foot-row">
                    <button type="submit" className="btn-primary btn-small clickable" disabled={bellBusy}>
                      Save reminder
                    </button>
                  </div>
                </form>
              )}

              {existing && (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  style={{ color: "#dc2626", justifyContent: "center", minHeight: 44 }}
                  disabled={bellBusy}
                  onClick={() => void removeBellReminder()}
                >
                  Remove reminder
                </button>
              )}

              <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: "4px 0 0" }}>
                Reminders alert only while Panga is open.
              </p>
            </div>
          );
        })()}
      </BottomPanel>

      {bulkMoveWsKind && (
        <MoveMultipleWorkspacesModal
          open
          kind={bulkMoveWsKind}
          items={
            bulkMoveWsKind === "task"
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
          itemTypeLabel={bulkMoveWsKind === "task" ? "tasks" : "reminders"}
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
  groups,
  godMode,
  showCompleted,
  searchQuery,
  highlightedTaskId,
  isTaskDone,
  getSortDone,
  settlingCompletedOrder,
  selectMode,
  selectedKeys,
  onToggleSelect,
  onEnterSelect,
  onToggleTask,
  onToggleStar,
  onEditTask,
  onDueTask,
  onPriorityTask,
  onArchiveTask,
  onAddSubtask,
  onMoveTask,
  linkedReminderByTaskId,
  onRemindTask,
  onDeleteTask,
}: {
  groups: WorkspaceTaskGroup[];
  godMode: boolean;
  showCompleted: boolean;
  searchQuery: string;
  highlightedTaskId?: string | null;
  isTaskDone: (t: Task) => boolean;
  getSortDone: (t: Task) => boolean;
  settlingCompletedOrder: Record<string, true>;
  selectMode: boolean;
  selectedKeys: Set<string>;
  onToggleSelect: (wsId: string, task: Task) => void;
  onEnterSelect: (wsId: string, task: Task) => void;
  onToggleTask: (wsId: string, task: Task) => void;
  onToggleStar: (wsId: string, task: Task) => void;
  onEditTask: (wsId: string, task: Task) => void;
  onDueTask: (wsId: string, task: Task) => void;
  onPriorityTask: (wsId: string, task: Task) => void;
  onArchiveTask: (wsId: string, task: Task) => void;
  onAddSubtask: (wsId: string, parentTask: Task) => void;
  onMoveTask: (wsId: string, task: Task) => void;
  linkedReminderByTaskId: Map<string, Reminder>;
  onRemindTask: (wsId: string, task: Task) => void;
  onDeleteTask: (wsId: string, task: Task) => void | Promise<void>;
}) {
  const renderedGroups = useMemo(
    () =>
      groups.map((g) => {
        const roots = sortAndFilterTaskNodes(
          buildNodesFromFlatTasks(g.tasks),
          showCompleted,
          isTaskDone,
          getSortDone,
          settlingCompletedOrder
        ).filter((n) => nodeMatchesQuery(n, searchQuery));
        return { group: g, roots };
      }),
    [getSortDone, groups, isTaskDone, searchQuery, settlingCompletedOrder, showCompleted]
  );

  const totalVisibleRoots = renderedGroups.reduce((sum, entry) => sum + entry.roots.length, 0);
  const hasAnyTasks = groups.some((g) => g.tasks.length > 0);

  if (totalVisibleRoots === 0) {
    return (
      <p className="tl-empty">
        {searchQuery.trim()
          ? "No matching tasks."
          : hasAnyTasks && !showCompleted
            ? "All tasks completed."
            : "No tasks yet. Tap + to add one."}
      </p>
    );
  }

  return (
    <div className="sk-cards-stack">
      {renderedGroups.map(({ group, roots }) => {
        if (roots.length === 0) return null;
        return (
          <div key={group.workspaceId} className="sk-cards-stack">
            {godMode && (
              <div className="sk-group-header">
                <button
                  type="button"
                  className="sk-group-ws-link clickable"
                  aria-label={`Open ${group.workspaceName} workspace`}
                  onClick={() => void switchWorkspace(group.workspaceId)}
                >
                  {group.workspaceName}
                </button>
                <span>{roots.length}</span>
              </div>
            )}
            {roots.map((node) => (
              <TaskTreeNode
                key={node.task.id}
                workspaceId={group.workspaceId}
                node={node}
                highlightedTaskId={highlightedTaskId}
                isTaskDone={isTaskDone}
                selectMode={selectMode}
                selectedKeys={selectedKeys}
                onToggleSelect={(t) => onToggleSelect(group.workspaceId, t)}
                onEnterSelect={(t) => onEnterSelect(group.workspaceId, t)}
                onToggle={(t) => onToggleTask(group.workspaceId, t)}
                onToggleStar={(t) => onToggleStar(group.workspaceId, t)}
                onCopy={async (n) => {
                  await copyToClipboard(formatTaskNodeForCopy(n));
                }}
                onEdit={(t) => onEditTask(group.workspaceId, t)}
                onDue={(t) => onDueTask(group.workspaceId, t)}
                onPriority={(t) => onPriorityTask(group.workspaceId, t)}
                onArchive={(t) => onArchiveTask(group.workspaceId, t)}
                onAddSubtask={(t) => onAddSubtask(group.workspaceId, t)}
                onMove={(t) => onMoveTask(group.workspaceId, t)}
                linkedReminderByTaskId={linkedReminderByTaskId}
                onRemind={(t) => onRemindTask(group.workspaceId, t)}
                onDelete={(t) => onDeleteTask(group.workspaceId, t)}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function TaskTreeNode({
  workspaceId,
  node,
  highlightedTaskId,
  isTaskDone,
  selectMode,
  selectedKeys,
  onToggleSelect,
  onEnterSelect,
  onToggle,
  onToggleStar,
  onCopy,
  onEdit,
  onDue,
  onPriority,
  onArchive,
  onAddSubtask,
  onMove,
  linkedReminderByTaskId,
  onRemind,
  onDelete,
}: {
  workspaceId: string;
  node: TaskNode;
  highlightedTaskId?: string | null;
  isTaskDone: (t: Task) => boolean;
  selectMode: boolean;
  selectedKeys: Set<string>;
  onToggleSelect: (task: Task) => void;
  onEnterSelect: (task: Task) => void;
  onToggle: (task: Task) => void;
  onToggleStar: (task: Task) => void;
  onCopy: (node: TaskNode) => void | Promise<void>;
  onEdit: (task: Task) => void;
  onDue: (task: Task) => void;
  onPriority: (task: Task) => void;
  onArchive: (task: Task) => void;
  onAddSubtask: (parentTask: Task) => void;
  onMove: (task: Task) => void;
  linkedReminderByTaskId: Map<string, Reminder>;
  onRemind: (task: Task) => void;
  onDelete: (task: Task) => void | Promise<void>;
}) {
  const task = node.task;
  const done = isTaskDone(task);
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

  const subtaskStats = node.children.length > 0 ? countSubtasksStats(node.children, isTaskDone) : null;
  const isOverdue = Boolean(!done && task.dueDate && startOfLocalDay(task.dueDate) < startOfLocalDay(Date.now()));
  const prioLabel = formatPriorityLabel(task.priority);
  const stamp = formatDateTime(getResourceTimestamp(task));
  const hasMeta = Boolean(task.dueDate || task.dueTime || task.recurrence || prioLabel || task.notes.trim() || stamp);
  const taskKey = makeScopedTaskKey("task", workspaceId, task.id);

  const hasReminder = linkedReminderByTaskId.has(task.id);
  const menuItems: SkeletonMenuItem[] = [
    { id: "copy", label: "Copy", onSelect: () => void onCopy(node) },
    { id: "edit", label: "Edit", onSelect: () => onEdit(task) },
    { id: "due", label: "Due date", onSelect: () => onDue(task) },
    { id: "priority", label: "Priority", onSelect: () => onPriority(task) },
    { id: "subtask", label: "Add subtask", onSelect: () => onAddSubtask(task) },
    { id: "remind", label: hasReminder ? "Edit reminder" : "Set reminder", onSelect: () => onRemind(task) },
  ];

  if (!task.parentId && canMoveAcrossWorkspaces()) {
    menuItems.push({ id: "move", label: "Move", onSelect: () => onMove(task) });
  }

  menuItems.push(
    {
      id: "extract-link",
      label: "Extract link to clipboard",
      onSelect: () => void extractTargetToClipboard(buildRefToken("task", task.id, task.title), task.title),
    },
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
        Due {formatShortDate(task.dueDate)}{task.dueTime ? ` ${task.dueTime}` : ""}
      </span>
    );
  } else if (task.dueTime) {
    metaNodes.push(<span key="time">{task.dueTime}</span>);
  }
  if (task.recurrence) {
    metaNodes.push(<span key="repeat">{describeRecurrence(task.recurrence)}</span>);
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
  if (stamp) {
    metaNodes.push(<span key="stamp" className="sk-meta-date">{stamp}</span>);
  }

  return (
    <div ref={wrapRef} className="sk-cards-stack">
      <SkeletonCard
        highlighted={isHighlighted}
        muted={done}
        selectable={selectMode}
        selected={selectedKeys.has(taskKey)}
        selectAriaLabel={`Select ${task.title}`}
        onToggleSelect={() => onToggleSelect(task)}
        leading={
          <label className="sk-card-checkbox-wrap">
            <input
              type="checkbox"
              className="sk-card-checkbox"
              checked={done}
              aria-label={`Tick off ${task.title}`}
              onChange={() => onToggle(task)}
            />
          </label>
        }
        title={<span className={done ? "sk-card-title-done" : undefined}>{task.title}</span>}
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
        titleTrailing={renderTaskStarButton(task, onToggleStar)}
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
        onCopy={() => void onCopy(node)}
        copyAriaLabel={`Copy ${task.title}`}
        extractToken={buildRefToken("task", task.id, task.title)}
        extractLabel={task.title}
        extractRoute={`/home?tab=TaskFlow&task=${encodeURIComponent(task.id)}`}
        menuTriggerMode="card"
        quickDelete
        reminderActive={hasReminder}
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
              isTaskDone={isTaskDone}
              selectMode={selectMode}
              selectedKeys={selectedKeys}
              onToggleSelect={onToggleSelect}
              onEnterSelect={onEnterSelect}
              onToggle={onToggle}
              onToggleStar={onToggleStar}
              onCopy={onCopy}
              onEdit={onEdit}
              onDue={onDue}
              onPriority={onPriority}
              onArchive={onArchive}
              onAddSubtask={onAddSubtask}
              onMove={onMove}
              linkedReminderByTaskId={linkedReminderByTaskId}
              onRemind={onRemind}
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
  isTaskDone,
  getSortDone,
  settlingCompletedOrder,
  selectMode,
  selectedKeys,
  onToggleTaskSelect,
  onEnterTaskSelect,
  onToggleReminderSelect,
  onEnterReminderSelect,
  onToggleTask,
  onToggleStar,
  onEditTask,
  onDueTask,
  onPriorityTask,
  onAddSubtask,
  onArchiveTask,
  onMoveTask,
  linkedReminderByTaskId,
  onRemindTask,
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
  isTaskDone: (t: Task) => boolean;
  getSortDone: (t: Task) => boolean;
  settlingCompletedOrder: Record<string, true>;
  selectMode: boolean;
  selectedKeys: Set<string>;
  onToggleTaskSelect: (wsId: string, task: Task) => void;
  onEnterTaskSelect: (wsId: string, task: Task) => void;
  onToggleReminderSelect: (wsId: string, reminder: Reminder) => void;
  onEnterReminderSelect: (wsId: string, reminder: Reminder) => void;
  onToggleTask: (wsId: string, task: Task) => void;
  onToggleStar: (wsId: string, task: Task) => void;
  onEditTask: (wsId: string, task: Task) => void;
  onDueTask: (wsId: string, task: Task) => void;
  onPriorityTask: (wsId: string, task: Task) => void;
  onAddSubtask: (wsId: string, parentTask: Task) => void;
  onArchiveTask: (wsId: string, task: Task) => void;
  onMoveTask: (wsId: string, task: Task) => void;
  linkedReminderByTaskId: Map<string, Reminder>;
  onRemindTask: (wsId: string, task: Task) => void;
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
      for (const t of g.tasks) {
        if (!t.dueDate) continue;
        if (q && !t.title.toLowerCase().includes(q) && !t.notes.toLowerCase().includes(q)) continue;
        rows.push({
          workspaceId: g.workspaceId,
          workspaceName: g.workspaceName,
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
    ? allDueTasks.filter(
        (r) =>
          (!isTaskDone(r.task) || Boolean(settlingCompletedOrder[r.task.id])) &&
          r.task.dueDate !== null &&
          startOfLocalDay(r.task.dueDate) < todayStart
      )
    : [];
  const overdueReminders = isToday
    ? matchingReminders.filter((r) => viewOf(r, nowMs) === "overdue")
    : [];

  const dayTasks = allDueTasks
    .filter((r) => r.task.dueDate !== null && startOfLocalDay(r.task.dueDate) === selectedDay)
    .sort(
      (a, b) =>
        Number(getSortDone(a.task)) - Number(getSortDone(b.task)) ||
        a.task.order - b.task.order ||
        a.task.createdAt - b.task.createdAt
    );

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
    const { task, workspaceId, workspaceName } = row;
    const done = isTaskDone(task);
    const isOver = Boolean(!done && task.dueDate && startOfLocalDay(task.dueDate) < todayStart);
    const prioLabel = formatPriorityLabel(task.priority);
    const metaNodes: ReactElement[] = [];
    if (godMode) {
      metaNodes.push(
        <button
          key="ws"
          type="button"
          className="sk-meta-ws-link clickable"
          aria-label={`Open ${workspaceName} workspace`}
          onClick={(e) => {
            e.stopPropagation();
            void switchWorkspace(workspaceId);
          }}
        >
          {workspaceName}
        </button>
      );
    }
    if (isOver && task.dueDate) {
      metaNodes.push(
        <span key="due" className="sk-meta-overdue">
          Due {formatShortDate(task.dueDate)}{task.dueTime ? ` ${task.dueTime}` : ""}
        </span>
      );
    } else if (task.dueTime) {
      metaNodes.push(<span key="time">{task.dueTime}</span>);
    }
    if (task.recurrence) {
      metaNodes.push(<span key="repeat">{describeRecurrence(task.recurrence)}</span>);
    }
    if (prioLabel) {
      metaNodes.push(
        <span key="prio" className={priorityMetaClass(task.priority)}>
          {prioLabel}
        </span>
      );
    }
    const stamp = formatDateTime(getResourceTimestamp(task));
    if (stamp) {
      metaNodes.push(<span key="stamp" className="sk-meta-date">{stamp}</span>);
    }
    const taskKey = makeScopedTaskKey("cal-task", workspaceId, task.id);
    const menuItems: SkeletonMenuItem[] = [
      { id: "copy", label: "Copy", onSelect: () => void copyToClipboard(task.title) },
      {
        id: "extract-link",
        label: "Extract link to clipboard",
        onSelect: () => void extractTargetToClipboard(buildRefToken("task", task.id, task.title), task.title),
      },
      { id: "edit", label: "Edit", onSelect: () => onEditTask(workspaceId, task) },
      { id: "due", label: "Due date", onSelect: () => onDueTask(workspaceId, task) },
      { id: "priority", label: "Priority", onSelect: () => onPriorityTask(workspaceId, task) },
      { id: "subtask", label: "Add subtask", onSelect: () => onAddSubtask(workspaceId, task) },
      { id: "remind", label: linkedReminderByTaskId.has(task.id) ? "Edit reminder" : "Set reminder", onSelect: () => onRemindTask(workspaceId, task) },
      ...(!task.parentId && canMoveAcrossWorkspaces()
        ? [{ id: "move", label: "Move", onSelect: () => onMoveTask(workspaceId, task) }]
        : []),
      { id: "select", label: "Select multiple", onSelect: () => onEnterTaskSelect(workspaceId, task) },
      { id: "archive", label: "Archive", onSelect: () => onArchiveTask(workspaceId, task) },
      { id: "delete", label: "Delete", danger: true, onSelect: () => void onDeleteTask(workspaceId, task) },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
    return (
      <SkeletonCard
        key={`${keyPrefix}-${task.id}`}
        muted={done}
        selectable={selectMode}
        selected={selectedKeys.has(taskKey)}
        selectAriaLabel={`Select ${task.title}`}
        onToggleSelect={() => onToggleTaskSelect(workspaceId, task)}
        leading={
          <label className="sk-card-checkbox-wrap">
            <input
              type="checkbox"
              className="sk-card-checkbox"
              checked={done}
              aria-label={`Tick off ${task.title}`}
              onChange={() => onToggleTask(workspaceId, task)}
            />
          </label>
        }
        title={<span className={done ? "sk-card-title-done" : undefined}>{task.title}</span>}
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
        titleTrailing={renderTaskStarButton(task, (t) => onToggleStar(workspaceId, t))}
        onCopy={() => void copyToClipboard(task.title)}
        copyAriaLabel={`Copy ${task.title}`}
        extractToken={buildRefToken("task", task.id, task.title)}
        extractLabel={task.title}
        extractRoute={`/home?tab=TaskFlow&view=calendar&task=${encodeURIComponent(task.id)}`}
        menuTriggerMode="card"
        quickDelete
        reminderActive={linkedReminderByTaskId.has(task.id)}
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
        onCopy={() => void copyToClipboard(r.message)}
        copyAriaLabel={`Copy ${r.message}`}
        extractToken={buildRefToken("reminder", r.id, r.message)}
        extractLabel={r.message}
        extractRoute={`/home?tab=TaskFlow&view=reminders&reminder=${encodeURIComponent(r.id)}`}
        menuTriggerMode="card"
        menuAriaLabel={`Actions for reminder ${r.message}`}
        menuItems={[
          { id: "done", label: "Mark done", onSelect: () => void onCompleteReminder(r) },
          { id: "open", label: "Open in Reminders", onSelect: () => onOpenReminder(r) },
          {
            id: "extract-link",
            label: "Extract link to clipboard",
            onSelect: () =>
              void extractTargetToClipboard(buildRefToken("reminder", r.id, r.message), r.message),
          },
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

function priorityTierScore(priority?: TaskPriority | null): number {
  if (priority === "high") return 0;
  if (priority === "medium") return 1;
  if (priority === "low") return 2;
  return 3;
}

function TasksPriorityView({
  groups,
  godMode,
  searchQuery,
  isTaskDone,
  settlingCompletedOrder,
  selectMode,
  selectedKeys,
  onToggleTaskSelect,
  onEnterTaskSelect,
  onToggleTask,
  onToggleStar,
  onEditTask,
  onDueTask,
  onPriorityTask,
  onAddSubtask,
  onArchiveTask,
  onMoveTask,
  onReorderTasks,
  linkedReminderByTaskId,
  onRemindTask,
  onDeleteTask,
}: {
  groups: WorkspaceTaskGroup[];
  godMode: boolean;
  searchQuery: string;
  isTaskDone: (t: Task) => boolean;
  settlingCompletedOrder: Record<string, true>;
  selectMode: boolean;
  selectedKeys: Set<string>;
  onToggleTaskSelect: (wsId: string, task: Task) => void;
  onEnterTaskSelect: (wsId: string, task: Task) => void;
  onToggleTask: (wsId: string, task: Task) => void;
  onToggleStar: (wsId: string, task: Task) => void;
  onEditTask: (wsId: string, task: Task) => void;
  onDueTask: (wsId: string, task: Task) => void;
  onPriorityTask: (wsId: string, task: Task) => void;
  onAddSubtask: (wsId: string, parentTask: Task) => void;
  onArchiveTask: (wsId: string, task: Task) => void;
  onMoveTask: (wsId: string, task: Task) => void;
  onReorderTasks: (ordered: TaggedTaskRow[]) => Promise<void>;
  linkedReminderByTaskId: Map<string, Reminder>;
  onRemindTask: (wsId: string, task: Task) => void;
  onDeleteTask: (wsId: string, task: Task) => Promise<void>;
}) {
  const todayStart = startOfLocalDay(Date.now());
  const q = searchQuery.trim().toLowerCase();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const sortedRows = useMemo(() => {
    const out: TaggedTaskRow[] = [];
    for (const g of groups) {
      for (const t of g.tasks) {
        if (isTaskDone(t) && !settlingCompletedOrder[t.id]) continue;
        if (q && !t.title.toLowerCase().includes(q) && !t.notes.toLowerCase().includes(q)) {
          continue;
        }
        out.push({
          workspaceId: g.workspaceId,
          workspaceName: g.workspaceName,
          task: t,
        });
      }
    }

    out.sort((a, b) => {
      const rankA = typeof a.task.priorityRank === "number" ? a.task.priorityRank : Infinity;
      const rankB = typeof b.task.priorityRank === "number" ? b.task.priorityRank : Infinity;
      if (rankA !== rankB) return rankA - rankB;
      const tierDiff = priorityTierScore(a.task.priority) - priorityTierScore(b.task.priority);
      if (tierDiff !== 0) return tierDiff;
      return (
        (a.task.dueDate ?? Infinity) - (b.task.dueDate ?? Infinity) ||
        a.task.order - b.task.order ||
        a.task.createdAt - b.task.createdAt
      );
    });
    return out;
  }, [groups, isTaskDone, q, settlingCompletedOrder]);

  const [optimisticOrder, setOptimisticOrder] = useState<string[] | null>(null);

  const orderedRows = useMemo(() => {
    if (!optimisticOrder) return sortedRows;
    const byId = new Map(sortedRows.map((r) => [r.task.id, r]));
    const next: TaggedTaskRow[] = [];
    for (const id of optimisticOrder) {
      const row = byId.get(id);
      if (row) {
        next.push(row);
        byId.delete(id);
      }
    }
    for (const row of byId.values()) next.push(row);
    return next;
  }, [optimisticOrder, sortedRows]);

  const commitReorder = useCallback(
    async (fromIdx: number, toIdx: number) => {
      if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= orderedRows.length || toIdx >= orderedRows.length) {
        return;
      }
      const next = orderedRows.slice();
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      setOptimisticOrder(next.map((r) => r.task.id));
      try {
        await onReorderTasks(next);
      } finally {
        setOptimisticOrder(null);
      }
    },
    [onReorderTasks, orderedRows]
  );

  if (orderedRows.length === 0) {
    return (
      <p className="tl-empty">
        {q ? "No matching open tasks." : "No open tasks. Tap + to add one."}
      </p>
    );
  }

  const computeDropIndex = (clientY: number): number => {
    const container = listRef.current;
    if (!container) return 0;
    const children = [...container.querySelectorAll<HTMLElement>("[data-priority-row]")];
    for (let i = 0; i < children.length; i += 1) {
      const rect = children[i].getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return i;
    }
    return Math.max(0, children.length - 1);
  };

  return (
    <div ref={listRef} className="sk-cards-stack tasks-priority-list" role="list" aria-label="Priority order">
      {orderedRows.map((row, idx) => {
        const { task, workspaceId, workspaceName } = row;
        const done = isTaskDone(task);
        const isOver = Boolean(!done && task.dueDate && startOfLocalDay(task.dueDate) < todayStart);
        const heat = orderedRows.length <= 1 ? 1 : 1 - idx / (orderedRows.length - 1);
        const heatPct = Math.round(heat * 100);
        const metaNodes: ReactElement[] = [];
        metaNodes.push(
          <span key="rank" className="tasks-priority-rank">#{idx + 1}</span>
        );
        if (godMode) {
          metaNodes.push(
            <button
              key="ws"
              type="button"
              className="sk-meta-ws-link clickable"
              aria-label={`Open ${workspaceName} workspace`}
              onClick={(e) => {
                e.stopPropagation();
                void switchWorkspace(workspaceId);
              }}
            >
              {workspaceName}
            </button>
          );
        }
        if (task.priority) {
          metaNodes.push(
            <span key="prio" className={priorityMetaClass(task.priority)}>
              {formatPriorityLabel(task.priority)}
            </span>
          );
        }
        if (task.dueDate) {
          metaNodes.push(
            <span key="due" className={isOver ? "sk-meta-overdue" : undefined}>
              Due {formatShortDate(task.dueDate)}{task.dueTime ? ` ${task.dueTime}` : ""}
            </span>
          );
        } else if (task.dueTime) {
          metaNodes.push(<span key="time">{task.dueTime}</span>);
        }
        if (task.recurrence) {
          metaNodes.push(<span key="repeat">{describeRecurrence(task.recurrence)}</span>);
        }
        if (task.notes.trim()) metaNodes.push(<span key="note">Note</span>);
        const stamp = formatDateTime(getResourceTimestamp(task));
        if (stamp) metaNodes.push(<span key="stamp" className="sk-meta-date">{stamp}</span>);

        const taskKey = makeScopedTaskKey("task", workspaceId, task.id);
        const menuItems: SkeletonMenuItem[] = [
          { id: "copy", label: "Copy", onSelect: () => void copyToClipboard(task.title) },
          {
            id: "extract-link",
            label: "Extract link to clipboard",
            onSelect: () => void extractTargetToClipboard(buildRefToken("task", task.id, task.title), task.title),
          },
          { id: "edit", label: "Edit", onSelect: () => onEditTask(workspaceId, task) },
          { id: "due", label: "Due date", onSelect: () => onDueTask(workspaceId, task) },
          { id: "priority", label: "Priority", onSelect: () => onPriorityTask(workspaceId, task) },
          { id: "subtask", label: "Add subtask", onSelect: () => onAddSubtask(workspaceId, task) },
          { id: "remind", label: linkedReminderByTaskId.has(task.id) ? "Edit reminder" : "Set reminder", onSelect: () => onRemindTask(workspaceId, task) },
          ...(!task.parentId && canMoveAcrossWorkspaces()
            ? [{ id: "move", label: "Move", onSelect: () => onMoveTask(workspaceId, task) }]
            : []),
          { id: "select", label: "Select multiple", onSelect: () => onEnterTaskSelect(workspaceId, task) },
          { id: "archive", label: "Archive", onSelect: () => onArchiveTask(workspaceId, task) },
          { id: "delete", label: "Delete", danger: true, onSelect: () => void onDeleteTask(workspaceId, task) },
          { id: "cancel", label: "Cancel", onSelect: () => {} },
        ];

        const isDragging = draggingId === task.id;
        const isDropTarget = draggingId !== null && overIndex === idx && !isDragging;

        return (
          <div
            key={task.id}
            role="listitem"
            data-priority-row={task.id}
            className={`priority-rank-row${isDragging ? " is-dragging" : ""}${isDropTarget ? " is-drop-target" : ""}`}
            style={{ "--priority-heat": `${heatPct}%` } as React.CSSProperties}
          >
            <SkeletonCard
              muted={done}
              selectable={selectMode}
              selected={selectedKeys.has(taskKey)}
              selectAriaLabel={`Select ${task.title}`}
              onToggleSelect={() => onToggleTaskSelect(workspaceId, task)}
              leading={
                <div className="priority-row-leading">
                  <button
                    type="button"
                    className="priority-drag-handle clickable"
                    aria-label={`Drag to reorder ${task.title}`}
                    title="Drag up or down to rank priority"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                      setDraggingId(task.id);
                      setOverIndex(idx);
                    }}
                    onPointerMove={(e) => {
                      if (draggingId !== task.id) return;
                      e.preventDefault();
                      setOverIndex(computeDropIndex(e.clientY));
                    }}
                    onPointerUp={(e) => {
                      if (draggingId !== task.id) return;
                      const dropIdx = computeDropIndex(e.clientY);
                      setDraggingId(null);
                      setOverIndex(null);
                      void commitReorder(idx, dropIdx);
                    }}
                    onPointerCancel={() => {
                      setDraggingId(null);
                      setOverIndex(null);
                    }}
                  >
                    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                      <line x1="2" y1="4" x2="14" y2="4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      <line x1="2" y1="8" x2="14" y2="8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                      <line x1="2" y1="12" x2="14" y2="12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    </svg>
                  </button>
                  <label className="sk-card-checkbox-wrap">
                    <input
                      type="checkbox"
                      className="sk-card-checkbox"
                      checked={done}
                      aria-label={`Tick off ${task.title}`}
                      onChange={() => onToggleTask(workspaceId, task)}
                    />
                  </label>
                </div>
              }
              title={<span className={done ? "sk-card-title-done" : undefined}>{task.title}</span>}
              subtitle={
                metaNodes.length > 0 ? (
                  <>
                    {metaNodes.map((node, i) => (
                      <span key={node.key} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        {i > 0 && <span aria-hidden="true">·</span>}
                        {node}
                      </span>
                    ))}
                  </>
                ) : undefined
              }
              titleTrailing={
                <div className="priority-row-trailing">
                  <div className="priority-step-btns">
                    <button
                      type="button"
                      className="btn-icon btn-small clickable priority-step-btn"
                      aria-label={`Move ${task.title} up`}
                      disabled={idx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        void commitReorder(idx, idx - 1);
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn-icon btn-small clickable priority-step-btn"
                      aria-label={`Move ${task.title} down`}
                      disabled={idx === orderedRows.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        void commitReorder(idx, idx + 1);
                      }}
                    >
                      ↓
                    </button>
                  </div>
                  {renderTaskStarButton(task, (t) => onToggleStar(workspaceId, t))}
                </div>
              }
              onCopy={() => void copyToClipboard(task.title)}
              copyAriaLabel={`Copy ${task.title}`}
              extractToken={buildRefToken("task", task.id, task.title)}
              extractLabel={task.title}
              extractRoute={`/home?tab=TaskFlow&view=priority&task=${encodeURIComponent(task.id)}`}
              menuTriggerMode="card"
              quickDelete
              reminderActive={linkedReminderByTaskId.has(task.id)}
              menuAriaLabel={`Actions for ${task.title}`}
              menuItems={menuItems}
            />
          </div>
        );
      })}
    </div>
  );
}

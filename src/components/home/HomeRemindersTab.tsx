import { useEffect, useMemo, useRef, useState } from "react";
import { ProofreadTrigger } from "../ProofreadTrigger";
import {
  completeReminder,
  createReminder,
  deleteReminder,
  filterRemindersForView,
  isReminderTimed,
  listReminders,
  startOfLocalDay,
  startReminderScheduler,
  TONE_PRESETS,
  updateReminder,
  viewOf,
  type Reminder,
  type ReminderDayBucket,
  type ReminderRecurrence,
  type ReminderView,
} from "../../data/reminders";
import type { ReminderRepeatFreq } from "../../data/db";
import { describeRecurrence } from "../../data/recurrence";
import {
  createReminderFolder,
  deleteReminderFolder,
  listReminderFolders,
  updateReminderFolder,
  type ReminderFolder,
} from "../../data/reminderFolders";
import { getActiveWorkspaceId, listWorkspaces, switchWorkspace } from "../../data/workspaces";
import {
  MoveMultipleWorkspacesModal,
  MoveWorkspaceModal,
  canMoveAcrossWorkspaces,
} from "../MoveToWorkspaceButton";
import {
  copyToClipboard,
  ErrorNote,
  Loading,
  showErrorToast,
  showToast,
  useAsync,
} from "../../components/ui";
import { withHistory } from "../../data/history";
import { importCalendarFiles } from "../../data/icsImport";
import { registerOpenEditor } from "../../sync/openEditorHold";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";
import {
  buildRefToken,
  descriptorForHomeTabRoute,
  extractAttr,
  extractTargetToClipboard,
  useRouteReference,
} from "../../data/routeLinkExtractor";
import { openResourceQuickTask } from "../../data/resourceQuickTask";
import FolderTree from "./FolderTree";
import { MoveNewFolderForm, collectDescendantFolderIds } from "./MoveNewFolderForm";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import {
  BottomNavBar,
  BottomPanel,
  BulkActionBar,
  IconBell,
  IconCalendar,
  IconCheckCircle,
  IconOverview,
  SectionShell,
  SkeletonCard,
  useMultiSelect,
  type BulkActionItem,
  type SkeletonMenuItem,
} from "../skeleton";

const DAY_MS = 86_400_000;

const VIEW_TABS: { id: ReminderView; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "overdue", label: "Overdue" },
  { id: "upcoming", label: "Upcoming" },
  { id: "all", label: "All" },
];

const WEEKDAY_CHIPS: { day: number; label: string }[] = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
];

type RepeatPreset =
  | "none"
  | "daily_1"
  | "daily_2"
  | "daily_3"
  | "weekly_1"
  | "monthly_1"
  | "yearly_1"
  | "custom";

type EndMode = "never" | "until" | "count";

function toLocalDateInput(epochMs: number): string {
  const d = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toLocalTimeInput(epochMs: number): string {
  const d = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** datetime-local helper preserved for callers/tests that import it. */
export function toLocalInput(ts: number): string {
  return `${toLocalDateInput(ts)}T${toLocalTimeInput(ts)}`;
}

function parseLocalDate(dateStr: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const probe = new Date(year, month - 1, day);
  if (
    probe.getFullYear() !== year ||
    probe.getMonth() !== month - 1 ||
    probe.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function parseLocalDateTime(dateStr: string, timeStr: string | null): number | null {
  const parsedDate = parseLocalDate(dateStr);
  if (!parsedDate) return null;
  if (!timeStr) {
    return new Date(parsedDate.year, parsedDate.month - 1, parsedDate.day, 0, 0, 0, 0).getTime();
  }
  const tm = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!tm) return null;
  const hour = Number(tm[1]);
  const minute = Number(tm[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return new Date(parsedDate.year, parsedDate.month - 1, parsedDate.day, hour, minute, 0, 0).getTime();
}

function formatDayHeading(epochMs: number): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(epochMs);
}

function formatTimeOnly(epochMs: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(epochMs);
}

function formatDueOverdue(triggerAt: number, nowMs: number): string {
  const diffDays = Math.max(
    1,
    Math.round((startOfLocalDay(nowMs) - startOfLocalDay(triggerAt)) / DAY_MS)
  );
  return `Due ${formatDayHeading(triggerAt)}, ${diffDays} ${diffDays === 1 ? "day" : "days"} ago`;
}

function formatNextDate(epochMs: number): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(epochMs);
}

function presetFromRecurrence(rec: ReminderRecurrence | null | undefined): {
  preset: RepeatPreset;
  freq: ReminderRepeatFreq;
  interval: string;
  weekdays: number[];
  endMode: EndMode;
  endDate: string;
  endCount: string;
} {
  if (!rec) {
    return {
      preset: "none",
      freq: "daily",
      interval: "2",
      weekdays: [],
      endMode: "never",
      endDate: "",
      endCount: "5",
    };
  }

  let preset: RepeatPreset = "custom";
  if (rec.freq === "daily" && rec.interval === 1) preset = "daily_1";
  else if (rec.freq === "daily" && rec.interval === 2) preset = "daily_2";
  else if (rec.freq === "daily" && rec.interval === 3) preset = "daily_3";
  else if (rec.freq === "weekly" && rec.interval === 1) {
    const anchorDay = new Date(rec.anchorAt).getDay();
    const wds = rec.byWeekday ?? [];
    if (wds.length === 0 || (wds.length === 1 && wds[0] === anchorDay)) {
      preset = "weekly_1";
    }
  } else if (rec.freq === "monthly" && rec.interval === 1) preset = "monthly_1";
  else if (rec.freq === "yearly" && rec.interval === 1) preset = "yearly_1";

  let endMode: EndMode = "never";
  let endDate = "";
  let endCount = "5";
  if (typeof rec.until === "number") {
    endMode = "until";
    endDate = toLocalDateInput(rec.until);
  } else if (typeof rec.count === "number") {
    endMode = "count";
    endCount = String(rec.count);
  }

  return {
    preset,
    freq: rec.freq,
    interval: String(rec.interval || 1),
    weekdays: rec.byWeekday?.length ? [...rec.byWeekday] : [new Date(rec.anchorAt).getDay()],
    endMode,
    endDate,
    endCount,
  };
}

function emptyStateText(view: ReminderView): string {
  switch (view) {
    case "today":
      return "Nothing on for today.";
    case "overdue":
      return "Nothing left over from earlier days.";
    case "upcoming":
      return "Nothing coming up.";
    case "all":
      return "Nothing scheduled.";
  }
}

function parseReminderView(raw?: string | null): ReminderView | null {
  if (raw === "today" || raw === "overdue" || raw === "upcoming" || raw === "all") {
    return raw;
  }
  return null;
}

export interface EmbeddedRemindersMeta {
  pageTitle: string;
  pageSubtitle?: string;
  foldersCount: number;
  importingIcs: boolean;
  inFolderFilter: boolean;
  selectMode?: boolean;
  visibleCount?: number;
}

export default function HomeRemindersTab({
  initialFolderId,
  initialReminderId,
  initialView,
  embedded = false,
  externalSearchQuery,
  openAddNonce = 0,
  openFoldersNonce = 0,
  importIcsNonce = 0,
  clearFolderNonce = 0,
  toggleSelectNonce = 0,
  onEmbeddedMetaChange,
  onRemindersChanged,
}: {
  initialFolderId?: string | null;
  initialReminderId?: string | null;
  initialView?: string | null;
  embedded?: boolean;
  externalSearchQuery?: string;
  openAddNonce?: number;
  openFoldersNonce?: number;
  importIcsNonce?: number;
  clearFolderNonce?: number;
  toggleSelectNonce?: number;
  onEmbeddedMetaChange?: (meta: EmbeddedRemindersMeta) => void;
  onRemindersChanged?: () => void;
}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const { data, error, loading, reload } = useAsync(async () => {
    const [reminders, folders] = await Promise.all([listReminders(), listReminderFolders()]);
    return { reminders, folders };
  }, []);

  const validInitialView = parseReminderView(initialView);
  const [view, setView] = useState<ReminderView>(() => validInitialView ?? "today");
  const [folderFilter, setFolderFilter] = useState<string>("__all__");
  const [selFolderId, setSelFolderId] = useState<string | null>(null);
  const [foldersPanelOpen, setFoldersPanelOpen] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const effectiveSearchQuery = embedded ? (externalSearchQuery ?? "") : searchQuery;

  // Add / Edit BottomPanel state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [message, setMessage] = useState("");
  const [dateStr, setDateStr] = useState(() => toLocalDateInput(Date.now()));
  const [timed, setTimed] = useState(false);
  const [timeStr, setTimeStr] = useState("09:00");
  const [toneId, setToneId] = useState("default");
  const [repeatPreset, setRepeatPreset] = useState<RepeatPreset>("none");
  const [customFreq, setCustomFreq] = useState<ReminderRepeatFreq>("daily");
  const [customInterval, setCustomInterval] = useState("2");
  const [customWeekdays, setCustomWeekdays] = useState<number[]>(() => [new Date().getDay()]);
  const [endMode, setEndMode] = useState<EndMode>("never");
  const [endDateStr, setEndDateStr] = useState("");
  const [endCountStr, setEndCountStr] = useState("5");
  const [formFolderId, setFormFolderId] = useState<string | null>(null);
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [importingIcs, setImportingIcs] = useState(false);

  // Move sheet & cross-workspace modal
  const [moveTarget, setMoveTarget] = useState<Reminder | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<ReminderFolder | null>(null);
  const [reopenFoldersOnMoveClose, setReopenFoldersOnMoveClose] = useState(false);
  const [moveWorkspaceTarget, setMoveWorkspaceTarget] = useState<Reminder | null>(null);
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
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkMoveWsOpen, setBulkMoveWsOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const icsInputRef = useRef<HTMLInputElement>(null);

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_reminder") {
      resetForm(false);
      setFormOpen(true);
      window.setTimeout(() => {
        focusComposerSync(inputRef.current, { caretToEnd: true, label: "Reminder" });
      }, 20);
      return;
    }
    if (action === "toggle_more") {
      setFormOpen(true);
      if (editingId) {
        showToast("Reminder details are already expanded while editing.", "info");
        return;
      }
      setShowMore((v) => !v);
      setFormError(null);
      return;
    }
    if (action === "add_folder") {
      setFoldersPanelOpen(true);
      window.setTimeout(() => {
        const folderInput = document.getElementById("new-reminder-folder-input") as HTMLInputElement | null;
        focusComposerSync(folderInput, { label: "Reminder folder" });
      }, 30);
      return;
    }
    if (action === "cycle_view") {
      const idx = VIEW_TABS.findIndex((t) => t.id === view);
      const nextTab = VIEW_TABS[(idx + 1) % VIEW_TABS.length];
      setView(nextTab.id);
      showToast(`Reminders view: ${nextTab.label}`, "info");
      return;
    }
    if (action === "import_ics") {
      icsInputRef.current?.click();
    }
  };

  useEffect(() => {
    if (!editingId) return;
    return registerOpenEditor({
      scope: "account",
      store: "reminders",
      id: editingId,
    });
  }, [editingId]);

  useEffect(() => {
    void startReminderScheduler();
    const onUpdate = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["reminders", "reminderFolders"] })) {
        void reload();
      }
    };
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "reminders" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
      window.removeEventListener("panga-context-action", onContextAction);
    };
  }, [reload]);

  const folders: ReminderFolder[] = useMemo(() => data?.folders ?? [], [data]);
  const openReminders: Reminder[] = useMemo(() => data?.reminders ?? [], [data]);
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f.title])), [folders]);

  const workspaces = listWorkspaces();
  const workspaceNames = {
    count: workspaces.length,
    map: new Map(workspaces.map((w) => [w.id, w.name])),
  };

  // Deep link from header Search, Quick links, Calendar, or Daily insights
  useEffect(() => {
    if (initialReminderId) {
      const target = openReminders.find((r) => r.id === initialReminderId);
      if (target) {
        setView(viewOf(target));
        setFolderFilter("__all__");
        setSelFolderId(target.folderId);
        setHighlightedId(target.id);
        return;
      }
    }
    if (validInitialView) {
      setView(validInitialView);
      setHighlightedId(null);
      if (!initialFolderId) {
        setFolderFilter("__all__");
        setSelFolderId(null);
      }
    }
    if (initialFolderId) {
      const targetFolder = folders.find((f) => f.id === initialFolderId);
      if (targetFolder) {
        setFolderFilter(targetFolder.id);
        setSelFolderId(targetFolder.id);
        if (!validInitialView) setView("all");
      }
    }
  }, [initialFolderId, initialReminderId, validInitialView, folders, openReminders]);

  const resolvedFolderArg =
    folderFilter === "__all__"
      ? "__all__"
      : folderFilter === "__unfiled__"
        ? null
        : folderFilter;

  const counts = useMemo(() => {
    const t = Date.now();
    const today = filterRemindersForView(openReminders, "today", resolvedFolderArg, t);
    const overdue = filterRemindersForView(openReminders, "overdue", resolvedFolderArg, t);
    const upcoming = filterRemindersForView(openReminders, "upcoming", resolvedFolderArg, t);
    return {
      today: today.length,
      overdue: overdue.length,
      upcoming: upcoming.length,
      all: today.length + overdue.length + upcoming.length,
    };
  }, [openReminders, resolvedFolderArg]);

  const q = effectiveSearchQuery.trim().toLowerCase();
  const visibleItems = useMemo(() => {
    const base = filterRemindersForView(openReminders, view, resolvedFolderArg, Date.now());
    if (!q) return base;
    return base.filter(
      (r) =>
        r.message.toLowerCase().includes(q) ||
        (r.notes ?? "").toLowerCase().includes(q) ||
        (r.location ?? "").toLowerCase().includes(q) ||
        (r.folderId ? (folderById.get(r.folderId) ?? "").toLowerCase().includes(q) : false)
    );
  }, [folderById, openReminders, q, resolvedFolderArg, view]);

  const upcomingGroups = useMemo(() => {
    if (view !== "upcoming" && view !== "all") return [];
    const t = Date.now();
    const list =
      view === "upcoming"
        ? visibleItems
        : visibleItems.filter((r) => viewOf(r, t) === "upcoming");
    const groups: { dayKey: number; heading: string; items: Reminder[] }[] = [];
    for (const r of list) {
      const dayKey = startOfLocalDay(r.triggerAt);
      const last = groups[groups.length - 1];
      if (!last || last.dayKey !== dayKey) {
        groups.push({ dayKey, heading: formatDayHeading(r.triggerAt), items: [r] });
      } else {
        last.items.push(r);
      }
    }
    return groups;
  }, [view, visibleItems]);

  const selectedFolderObj = useMemo(
    () => (folderFilter !== "__all__" && folderFilter !== "__unfiled__" ? folders.find((f) => f.id === folderFilter) ?? null : null),
    [folderFilter, folders]
  );

  const reminderRouteDescriptor = selectedFolderObj
    ? {
        token: buildRefToken("folder", selectedFolderObj.id, selectedFolderObj.title),
        label: selectedFolderObj.title,
        route: `/home?tab=TaskFlow&view=reminders&folder=${encodeURIComponent(selectedFolderObj.id)}`,
      }
    : descriptorForHomeTabRoute(
        view === "today"
          ? "RemindersToday"
          : view === "overdue"
            ? "RemindersOverdue"
            : view === "upcoming"
              ? "RemindersUpcoming"
              : "Reminders"
      );
  useRouteReference("home:reminders", reminderRouteDescriptor, 2);

  const nowMs = Date.now();

  function resetForm(collapse = true) {
    setEditingId(null);
    setMessage("");
    setDateStr(toLocalDateInput(Date.now()));
    setTimed(false);
    setTimeStr("09:00");
    setToneId("default");
    setRepeatPreset("none");
    setCustomFreq("daily");
    setCustomInterval("2");
    setCustomWeekdays([new Date().getDay()]);
    setEndMode("never");
    setEndDateStr("");
    setEndCountStr("5");
    setFormFolderId(
      folderFilter !== "__all__" && folderFilter !== "__unfiled__" ? folderFilter : null
    );
    setLocation("");
    setNotes("");
    setFormError(null);
    if (collapse) setShowMore(false);
  }

  function openAddPanel() {
    resetForm(false);
    setFormOpen(true);
    window.setTimeout(() => {
      focusComposerSync(inputRef.current, { label: "Reminder" });
    }, 20);
  }

  function startEdit(r: Reminder) {
    const rTimed = isReminderTimed(r);
    const parsed = presetFromRecurrence(r.recurrence);
    setEditingId(r.id);
    setShowMore(true);
    setMessage(r.message);
    setDateStr(toLocalDateInput(r.triggerAt));
    setTimed(rTimed);
    setTimeStr(rTimed ? toLocalTimeInput(r.triggerAt) : "09:00");
    setToneId(r.toneId ?? "default");
    setRepeatPreset(parsed.preset);
    setCustomFreq(parsed.freq);
    setCustomInterval(parsed.interval);
    setCustomWeekdays(parsed.weekdays);
    setEndMode(parsed.endMode);
    setEndDateStr(parsed.endDate);
    setEndCountStr(parsed.endCount);
    setFormFolderId(r.folderId ?? null);
    setLocation(r.location ?? "");
    setNotes(r.notes ?? "");
    setFormError(null);
    setFormOpen(true);
    window.setTimeout(() => {
      focusComposerSync(inputRef.current, { caretToEnd: true, label: "Reminder" });
    }, 20);
  }

  function handlePresetChange(nextPreset: RepeatPreset) {
    setRepeatPreset(nextPreset);
    setFormError(null);
    if (nextPreset === "custom") {
      const parsedDate = parseLocalDate(dateStr);
      const fallbackDay = parsedDate
        ? new Date(parsedDate.year, parsedDate.month - 1, parsedDate.day).getDay()
        : new Date().getDay();
      if (customWeekdays.length === 0) {
        setCustomWeekdays([fallbackDay]);
      }
    }
    if (nextPreset === "none") {
      setEndMode("never");
    }
  }

  function handleCustomFreqChange(nextFreq: ReminderRepeatFreq) {
    setCustomFreq(nextFreq);
    setFormError(null);
    if (nextFreq === "weekly" && customWeekdays.length === 0) {
      const parsedDate = parseLocalDate(dateStr);
      const fallbackDay = parsedDate
        ? new Date(parsedDate.year, parsedDate.month - 1, parsedDate.day).getDay()
        : new Date().getDay();
      setCustomWeekdays([fallbackDay]);
    }
  }

  function toggleWeekday(day: number) {
    setFormError(null);
    setCustomWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  }

  function buildRecurrence(anchorAt: number, existing?: ReminderRecurrence | null): ReminderRecurrence | null | "error" {
    if (repeatPreset === "none") return null;

    let freq: ReminderRepeatFreq = "daily";
    let interval = 1;
    let byWeekday: number[] | undefined;

    switch (repeatPreset) {
      case "daily_1":
        freq = "daily";
        interval = 1;
        break;
      case "daily_2":
        freq = "daily";
        interval = 2;
        break;
      case "daily_3":
        freq = "daily";
        interval = 3;
        break;
      case "weekly_1":
        freq = "weekly";
        interval = 1;
        byWeekday = [new Date(anchorAt).getDay()];
        break;
      case "monthly_1":
        freq = "monthly";
        interval = 1;
        break;
      case "yearly_1":
        freq = "yearly";
        interval = 1;
        break;
      case "custom": {
        freq = customFreq;
        const parsedInt = Number(customInterval);
        if (!Number.isInteger(parsedInt) || parsedInt < 1) {
          setFormError("Enter a number of 1 or more.");
          return "error";
        }
        interval = parsedInt;
        if (freq === "weekly") {
          if (customWeekdays.length === 0) {
            setFormError("Choose at least one weekday.");
            return "error";
          }
          byWeekday = [...customWeekdays];
        }
        break;
      }
    }

    let until: number | undefined;
    let count: number | undefined;
    if (endMode === "until") {
      const parsedEnd = parseLocalDate(endDateStr);
      if (!parsedEnd) {
        setFormError("Choose an end date.");
        return "error";
      }
      until = new Date(parsedEnd.year, parsedEnd.month - 1, parsedEnd.day, 23, 59, 59, 999).getTime();
    } else if (endMode === "count") {
      const parsedCount = Number(endCountStr);
      if (!Number.isInteger(parsedCount) || parsedCount < 1) {
        setFormError("Enter a number of 1 or more.");
        return "error";
      }
      count = parsedCount;
    }

    return {
      freq,
      interval,
      anchorAt,
      ...(byWeekday ? { byWeekday } : {}),
      ...(freq === "monthly" ? { byMonthDay: new Date(anchorAt).getDate() } : {}),
      ...(until !== undefined ? { until } : {}),
      ...(count !== undefined ? { count } : {}),
      ...(existing?.exdates?.length ? { exdates: existing.exdates } : {}),
    };
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = message.trim();
    if (!trimmed) {
      setFormError("Enter a reminder.");
      return;
    }

    try {
      // Collapsed quick-add creates a plain reminder for today with no repeat.
      if (!showMore && !editingId) {
        const todayTrigger = startOfLocalDay(Date.now());
        const defaultFolder =
          folderFilter !== "__all__" && folderFilter !== "__unfiled__" ? folderFilter : null;
        await createReminder({
          message: trimmed,
          triggerAt: todayTrigger,
          timed: false,
          linkedEntityType: null,
          linkedEntityId: null,
          folderId: defaultFolder,
        });
        resetForm(false);
        setFormOpen(false);
        await reload();
        onRemindersChanged?.();
        showToast("Reminder added", "success");
        return;
      }

      const parsedTrigger = parseLocalDateTime(dateStr, timed ? timeStr : null);
      if (parsedTrigger === null) {
        setFormError(timed ? "Choose a valid date and time." : "Choose a valid date.");
        return;
      }

      if (editingId) {
        const existing = openReminders.find((r) => r.id === editingId);
        if (!existing) {
          resetForm(true);
          setFormOpen(false);
          return;
        }
        const dateOrTimeChanged =
          parsedTrigger !== existing.triggerAt || timed !== isReminderTimed(existing);
        const baseAnchor =
          dateOrTimeChanged || !existing.recurrence
            ? parsedTrigger
            : existing.recurrence.anchorAt || parsedTrigger;
        const rec = buildRecurrence(baseAnchor, existing.recurrence);
        if (rec === "error") return;

        const recurrenceChanged =
          JSON.stringify(rec ?? null) !== JSON.stringify(existing.recurrence ?? null);
        const finalRec =
          rec && (dateOrTimeChanged || recurrenceChanged)
            ? { ...rec, anchorAt: parsedTrigger }
            : rec;

        await updateReminder(editingId, {
          message: trimmed,
          triggerAt: parsedTrigger,
          timed,
          toneId: timed ? toneId : undefined,
          folderId: formFolderId ?? null,
          location,
          notes,
          recurrence: finalRec,
          ...(dateOrTimeChanged ? { lastAlertedAt: null } : {}),
        });
        resetForm(true);
        setFormOpen(false);
        await reload();
        onRemindersChanged?.();
        return;
      }

      const rec = buildRecurrence(parsedTrigger);
      if (rec === "error") return;

      await createReminder({
        message: trimmed,
        triggerAt: parsedTrigger,
        timed,
        toneId: timed ? toneId : undefined,
        folderId: formFolderId ?? null,
        location,
        notes,
        recurrence: rec,
        linkedEntityType: null,
        linkedEntityId: null,
      });
      resetForm(false);
      setFormOpen(false);
      await reload();
      onRemindersChanged?.();
      showToast("Reminder added", "success");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save reminder.");
    }
  }

  async function handleTick(r: Reminder) {
    const { undo, nextAt } = await completeReminder(r.id);
    if (nextAt !== null) {
      showToast(
        `Done: ${r.message}. Next: ${formatNextDate(nextAt)}`,
        "success",
        6000,
        {
          label: "Undo",
          onClick: () => {
            void undo();
          },
        }
      );
    } else {
      showToast(`Done: ${r.message}`, "success", 6000, {
        label: "Undo",
        onClick: () => {
          void undo();
        },
      });
    }
    if (editingId === r.id) {
      resetForm(true);
      setFormOpen(false);
    }
    await reload();
    onRemindersChanged?.();
  }

  async function handleDelete(r: Reminder) {
    await withHistory(
      r.message ? `delete reminder "${r.message}"` : "delete reminder",
      async () => {
        await deleteReminder(r.id);
      }
    );
    if (editingId === r.id) {
      resetForm(true);
      setFormOpen(false);
    }
    await reload();
    onRemindersChanged?.();
  }

  async function handleMoveToFolder(r: Reminder, nextFolderId: string | null) {
    await updateReminder(r.id, { folderId: nextFolderId });
    setMoveTarget(null);
    await reload();
    onRemindersChanged?.();
    showToast("Reminder moved", "success");
  }

  const visibleIds = useMemo(() => visibleItems.map((r) => r.id), [visibleItems]);
  const selectedReminders = useMemo(
    () => visibleItems.filter((r) => selectedKeys.has(r.id)),
    [selectedKeys, visibleItems]
  );
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedKeys.has(id));

  function handleSwitchView(nextView: ReminderView) {
    setView(nextView);
    exitSelectMode();
  }

  async function handleBulkComplete() {
    if (selectedReminders.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      const undos: Array<() => Promise<void>> = [];
      for (const r of selectedReminders) {
        const res = await completeReminder(r.id);
        undos.push(res.undo);
      }
      const count = selectedReminders.length;
      exitSelectMode();
      await reload();
      onRemindersChanged?.();
      showToast(`Done: ${count} reminder${count === 1 ? "" : "s"}`, "success", 6000, {
        label: "Undo",
        onClick: () => {
          void Promise.all(undos.map((fn) => fn())).then(async () => {
            await reload();
            onRemindersChanged?.();
          });
        },
      });
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkDelete() {
    if (selectedReminders.length === 0 || bulkBusy) return;
    const count = selectedReminders.length;
    setBulkBusy(true);
    try {
      await withHistory(`delete ${count} reminder${count === 1 ? "" : "s"}`, async () => {
        for (const r of selectedReminders) {
          await deleteReminder(r.id);
        }
      });
      exitSelectMode();
      await reload();
      onRemindersChanged?.();
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkMoveFolder(nextFolderId: string | null) {
    if (selectedReminders.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      for (const r of selectedReminders) {
        await updateReminder(r.id, { folderId: nextFolderId });
      }
      setBulkMoveOpen(false);
      exitSelectMode();
      await reload();
      onRemindersChanged?.();
      showToast("Reminders moved", "success");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkCopy() {
    if (selectedReminders.length === 0) return;
    await copyToClipboard(selectedReminders.map((r) => r.message).join("\n"));
  }

  async function handleIcsImport(files: FileList) {
    if (files.length === 0) return;
    setImportingIcs(true);
    try {
      const targetFolder =
        folderFilter !== "__all__" && folderFilter !== "__unfiled__" ? folderFilter : null;
      const result = await importCalendarFiles(files, { folderId: targetFolder });
      await reload();
      onRemindersChanged?.();
      const parts: string[] = [];
      if (result.imported > 0) parts.push(`${result.imported} imported`);
      if (result.updated > 0) parts.push(`${result.updated} updated`);
      const skipped = result.skippedDone + result.skippedDuplicate + result.skippedPast;
      if (skipped > 0) parts.push(`${skipped} skipped`);
      if (result.errors.length > 0) {
        showErrorToast(result.errors[0], { action: "import that calendar file", area: "backup", scope: "HomeRemindersTab.icsImport" });
      } else {
        showToast(
          parts.length > 0 ? `Calendar import: ${parts.join(", ")}.` : "No events found to import.",
          result.imported > 0 || result.updated > 0 ? "success" : "info"
        );
      }
    } finally {
      setImportingIcs(false);
    }
  }

  async function handleCreateFolder(parentId: string | null, title: string) {
    await createReminderFolder({ title: title.trim(), parentFolderId: parentId });
    await reload();
  }

  async function handleRenameFolder(id: string, title: string) {
    await updateReminderFolder(id, { title: title.trim() });
    await reload();
  }

  async function handleDeleteFolder(id: string) {
    const folder = folders.find((f) => f.id === id);
    await withHistory(
      folder?.title ? `delete reminder folder "${folder.title}"` : "delete reminder folder",
      async () => {
        await deleteReminderFolder(id);
      }
    );
    if (selFolderId === id) setSelFolderId(null);
    if (folderFilter === id) setFolderFilter("__all__");
    await reload();
  }

  async function handleMoveReminderFolder(
    folder: ReminderFolder,
    parentFolderId: string | null,
    targetTitle?: string
  ) {
    await updateReminderFolder(folder.id, { parentFolderId });
    setMoveFolderTarget(null);
    await reload();
    showToast(targetTitle ? `Moved to ${targetTitle}.` : "Moved to Root.", "success");
    if (reopenFoldersOnMoveClose) {
      setReopenFoldersOnMoveClose(false);
      setFoldersPanelOpen(true);
    }
  }

  function renderReminderCard(r: Reminder, bucket: ReminderDayBucket) {
    const rTimed = isReminderTimed(r);
    const folderName = r.folderId ? folderById.get(r.folderId) : null;
    const metaNodes: Array<React.ReactElement> = [];
    if (rTimed) {
      metaNodes.push(<span key="time">{formatTimeOnly(r.triggerAt)}</span>);
    }
    if (bucket === "overdue") {
      metaNodes.push(
        <span key="due" className="sk-meta-overdue">
          {formatDueOverdue(r.triggerAt, nowMs)}
        </span>
      );
    }
    if (r.recurrence) {
      metaNodes.push(<span key="rec">{describeRecurrence(r.recurrence)}</span>);
    }
    if (folderName && folderFilter === "__all__") {
      metaNodes.push(<span key="fld">{folderName}</span>);
    }
    if (r.location) {
      metaNodes.push(<span key="loc">{r.location}</span>);
    }
    if (r.source === "ics") {
      metaNodes.push(<span key="ics">Imported</span>);
    }
    if (workspaceNames.count > 1 && r.workspaceId) {
      const wsName = workspaceNames.map.get(r.workspaceId);
      const targetWsId = r.workspaceId;
      if (wsName) {
        metaNodes.push(
          <button
            key="ws"
            type="button"
            className="sk-meta-ws-link clickable"
            aria-label={`Open ${wsName} workspace`}
            onClick={(e) => {
              e.stopPropagation();
              void switchWorkspace(targetWsId);
            }}
          >
            {wsName}
          </button>
        );
      }
    }
    if (r.notes) {
      metaNodes.push(<span key="note">{r.notes.slice(0, 48)}{r.notes.length > 48 ? "…" : ""}</span>);
    }

    const menuItems: SkeletonMenuItem[] = [
      {
        id: "quick-task",
        label: "Quick task",
        onSelect: () => {
          const refToken = buildRefToken("reminder", r.id, r.message);
          openResourceQuickTask({
            title: r.message,
            dueDate: Number.isFinite(r.triggerAt) ? r.triggerAt : null,
            notes: [r.notes?.trim() ?? "", refToken].filter(Boolean).join("\n\n"),
            workspaceId: r.workspaceId || getActiveWorkspaceId(),
            sourceKind: "reminder",
          });
        },
      },
      { id: "copy", label: "Copy", onSelect: () => void copyToClipboard(r.message) },
      {
        id: "extract-link",
        label: "Extract link to clipboard",
        onSelect: () =>
          void extractTargetToClipboard(buildRefToken("reminder", r.id, r.message), r.message),
      },
      { id: "edit", label: "Edit", onSelect: () => startEdit(r) },
      { id: "reschedule", label: "Reschedule", onSelect: () => startEdit(r) },
      { id: "move", label: "Move", onSelect: () => setMoveTarget(r) },
      { id: "select", label: "Select multiple", onSelect: () => enterSelectMode(r.id) },
      { id: "delete", label: "Delete", danger: true, onSelect: () => void handleDelete(r) },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];

    return (
      <SkeletonCard
        key={r.id}
        highlighted={highlightedId === r.id}
        selectable={selectMode}
        selected={isSelected(r.id)}
        selectAriaLabel={`Select "${r.message}"`}
        onToggleSelect={() => toggleKey(r.id)}
        leading={
          <label className="sk-card-checkbox-wrap">
            <input
              type="checkbox"
              className="sk-card-checkbox"
              checked={false}
              aria-label={`Tick off "${r.message}"`}
              onChange={() => void handleTick(r)}
            />
          </label>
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
          ) : undefined
        }
        onCopy={() => void copyToClipboard(r.message)}
        copyAriaLabel={`Copy ${r.message}`}
        extractToken={buildRefToken("reminder", r.id, r.message)}
        extractLabel={r.message}
        extractRoute={`/home?tab=TaskFlow&view=reminders&reminder=${encodeURIComponent(r.id)}`}
        menuTriggerMode="card"
        menuAriaLabel={`Actions for ${r.message}`}
        menuItems={menuItems}
      />
    );
  }

  const pageTitle = selectedFolderObj
    ? selectedFolderObj.title
    : folderFilter === "__unfiled__"
    ? "Unfiled reminders"
    : "Reminders";
  const pageSubtitle =
    selectedFolderObj || folderFilter === "__unfiled__" ? "Reminders" : undefined;

  const openAddPanelRef = useRef(openAddPanel);
  openAddPanelRef.current = openAddPanel;
  const lastAddNonce = useRef(openAddNonce);
  useEffect(() => {
    if (openAddNonce && openAddNonce !== lastAddNonce.current) {
      lastAddNonce.current = openAddNonce;
      openAddPanelRef.current();
    }
  }, [openAddNonce]);

  const lastFoldersNonce = useRef(0);
  useEffect(() => {
    if (openFoldersNonce && openFoldersNonce !== lastFoldersNonce.current) {
      lastFoldersNonce.current = openFoldersNonce;
      setFoldersPanelOpen(true);
    }
  }, [openFoldersNonce]);

  const lastImportIcsNonce = useRef(0);
  useEffect(() => {
    if (importIcsNonce && importIcsNonce !== lastImportIcsNonce.current) {
      lastImportIcsNonce.current = importIcsNonce;
      icsInputRef.current?.click();
    }
  }, [importIcsNonce]);

  const lastClearFolderNonce = useRef(0);
  useEffect(() => {
    if (clearFolderNonce && clearFolderNonce !== lastClearFolderNonce.current) {
      lastClearFolderNonce.current = clearFolderNonce;
      setFolderFilter("__all__");
      setSelFolderId(null);
      exitSelectMode();
    }
  }, [clearFolderNonce, exitSelectMode]);

  const lastToggleSelectNonce = useRef(0);
  useEffect(() => {
    if (toggleSelectNonce && toggleSelectNonce !== lastToggleSelectNonce.current) {
      lastToggleSelectNonce.current = toggleSelectNonce;
      if (selectMode) exitSelectMode();
      else enterSelectMode();
    }
  }, [enterSelectMode, exitSelectMode, selectMode, toggleSelectNonce]);

  const inFolderFilter = folderFilter !== "__all__";
  const foldersCount = folders.length;
  const visibleCount = visibleItems.length;
  useEffect(() => {
    if (!embedded || !onEmbeddedMetaChange) return;
    onEmbeddedMetaChange({
      pageTitle,
      pageSubtitle,
      foldersCount,
      importingIcs,
      inFolderFilter,
      selectMode,
      visibleCount,
    });
  }, [
    embedded,
    foldersCount,
    importingIcs,
    inFolderFilter,
    onEmbeddedMetaChange,
    pageSubtitle,
    pageTitle,
    selectMode,
    visibleCount,
  ]);

  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (loading) return <Loading label="Loading reminders..." />;

  const expanded = showMore || editingId !== null;
  const overdueItems = view === "all" ? visibleItems.filter((r) => viewOf(r, nowMs) === "overdue") : [];
  const todayItems = view === "all" ? visibleItems.filter((r) => viewOf(r, nowMs) === "today") : [];

  const pageActions: SkeletonMenuItem[] = [
    ...(visibleItems.length > 0 || selectMode
      ? [
          {
            id: "select",
            label: selectMode ? "Done selecting" : "Select",
            onSelect: () => {
              if (selectMode) exitSelectMode();
              else enterSelectMode();
            },
          },
        ]
      : []),
    {
      id: "folders",
      label: folders.length > 0 ? `Folders (${folders.length})` : "Folders",
      onSelect: () => setFoldersPanelOpen(true),
    },
    ...(selectedFolderObj
      ? [
          {
            id: "move-folder",
            label: "Move folder",
            onSelect: () => {
              setReopenFoldersOnMoveClose(false);
              setMoveFolderTarget(selectedFolderObj);
            },
          },
        ]
      : []),
    {
      id: "import",
      label: importingIcs ? "Importing…" : "Import .ics / .zip",
      onSelect: () => icsInputRef.current?.click(),
    },
    { id: "cancel", label: "Cancel", onSelect: () => {} },
  ];

  const bulkPrimaryActions: BulkActionItem[] = [
    {
      id: "bulk-move",
      label: "Move",
      onSelect: () => setBulkMoveOpen(true),
    },
    {
      id: "bulk-delete",
      label: "Delete",
      danger: true,
      onSelect: () => void handleBulkDelete(),
    },
  ];
  const bulkMoreActions: BulkActionItem[] = [
    {
      id: "bulk-done",
      label: "Mark done",
      onSelect: () => void handleBulkComplete(),
    },
    {
      id: "bulk-copy",
      label: "Copy",
      onSelect: () => void handleBulkCopy(),
    },
  ];

  const navIconFor = (id: ReminderView) => {
    switch (id) {
      case "today":
        return <IconBell />;
      case "overdue":
        return <IconCheckCircle />;
      case "upcoming":
        return <IconCalendar />;
      case "all":
        return <IconOverview />;
    }
  };

  const reminderListBody = (
    <div aria-live="polite">
      {visibleItems.length === 0 ? (
        <p className="empty-state">{q ? "No matching reminders." : emptyStateText(view)}</p>
      ) : view === "today" ? (
        <div className="sk-cards-stack">
          {visibleItems.map((r) => renderReminderCard(r, "today"))}
        </div>
      ) : view === "overdue" ? (
        <div className="sk-cards-stack">
          {visibleItems.map((r) => renderReminderCard(r, "overdue"))}
        </div>
      ) : view === "upcoming" ? (
        <div className="sk-cards-stack">
          {upcomingGroups.map((g) => (
            <div key={g.dayKey} className="sk-cards-stack">
              <div className="sk-group-header">
                <span>{g.heading}</span>
                <span>{g.items.length}</span>
              </div>
              {g.items.map((r) => renderReminderCard(r, "upcoming"))}
            </div>
          ))}
        </div>
      ) : (
        <div className="sk-cards-stack">
          {overdueItems.length > 0 && (
            <div className="sk-cards-stack">
              <div className="sk-group-header">
                <span className="sk-meta-overdue">Overdue</span>
                <span>{overdueItems.length}</span>
              </div>
              {overdueItems.map((r) => renderReminderCard(r, "overdue"))}
            </div>
          )}
          {todayItems.length > 0 && (
            <div className="sk-cards-stack">
              <div className="sk-group-header">
                <span>Today</span>
                <span>{todayItems.length}</span>
              </div>
              {todayItems.map((r) => renderReminderCard(r, "today"))}
            </div>
          )}
          {upcomingGroups.length > 0 && (
            <div className="sk-cards-stack">
              {upcomingGroups.map((g) => (
                <div key={g.dayKey} className="sk-cards-stack">
                  <div className="sk-group-header">
                    <span>{g.heading}</span>
                    <span>{g.items.length}</span>
                  </div>
                  {g.items.map((r) => renderReminderCard(r, "upcoming"))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <>
      <input
        ref={icsInputRef}
        type="file"
        accept=".ics,.zip,text/calendar,application/zip"
        multiple
        aria-label="Import calendar .ics or .zip file"
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.target.files?.length) void handleIcsImport(e.target.files);
          e.target.value = "";
        }}
      />

      {embedded ? (
        <div className="sk-cards-stack">
          <div className="rem-view-tabs" role="tablist" aria-label="Reminder views">
            {VIEW_TABS.map((t) => {
              const active = view === t.id;
              const d = descriptorForHomeTabRoute(
                t.id === "today"
                  ? "RemindersToday"
                  : t.id === "overdue"
                    ? "RemindersOverdue"
                    : t.id === "upcoming"
                      ? "RemindersUpcoming"
                      : "Reminders"
              );
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`rem-view-tab clickable${t.id === "overdue" ? " rem-view-tab-overdue" : ""}${active ? " rem-view-tab-active" : ""}`}
                  onClick={() => handleSwitchView(t.id)}
                  {...extractAttr(d.token, d.label, d.route)}
                >
                  <span>{t.label}</span>{" "}
                  <span className="rem-view-count">({counts[t.id]})</span>
                </button>
              );
            })}
          </div>
          {reminderListBody}
        </div>
      ) : (
        <>
          <SectionShell
            sectionName="Reminders"
            onWorkspaceChanged={() => {
              exitSelectMode();
              void reload();
            }}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            searchPlaceholder="Filter reminders…"
            pageTitle={pageTitle}
            pageSubtitle={pageSubtitle}
            onPageBack={
              folderFilter !== "__all__"
                ? () => {
                    setFolderFilter("__all__");
                    setSelFolderId(null);
                    exitSelectMode();
                  }
                : undefined
            }
            pageActions={pageActions}
            pencilAriaLabel="Reminders actions"
            addAction={
              !selectMode
                ? {
                    ariaLabel: "Add a reminder",
                    onClick: openAddPanel,
                  }
                : null
            }
            hasBottomBar
            viewBar={
              <BottomNavBar
                ariaLabel="Reminder views"
                items={VIEW_TABS.map((t) => {
                  const d = descriptorForHomeTabRoute(
                    t.id === "today"
                      ? "RemindersToday"
                      : t.id === "overdue"
                        ? "RemindersOverdue"
                        : t.id === "upcoming"
                          ? "RemindersUpcoming"
                          : "Reminders"
                  );
                  return {
                    id: t.id,
                    label: `${t.label} (${counts[t.id]})`,
                    className: t.id === "overdue" ? "rem-view-tab rem-view-tab-overdue" : "rem-view-tab",
                    icon: navIconFor(t.id),
                    active: view === t.id,
                    onClick: () => handleSwitchView(t.id),
                    extractToken: d.token,
                    extractLabel: d.label,
                    extractRoute: d.route,
                  };
                })}
              />
            }
          >
            {reminderListBody}
          </SectionShell>
        </>
      )}

      <BulkActionBar
        open={selectMode}
        selectedCount={selectedReminders.length}
        totalVisibleCount={visibleIds.length}
        allSelected={allVisibleSelected}
        hasBottomBar
        busy={bulkBusy}
        onToggleSelectAll={() => {
          if (allVisibleSelected) clearSelection();
          else selectAllKeys(visibleIds);
        }}
        onDone={exitSelectMode}
        primaryActions={bulkPrimaryActions}
        moreActions={bulkMoreActions}
      />

      {/* Add / Edit Reminder Bottom Panel */}
      <BottomPanel
        open={formOpen}
        title={editingId ? "Edit reminder" : "Add a reminder"}
        onClose={() => {
          setFormOpen(false);
          resetForm(true);
        }}
      >
        <form className="sk-cards-stack" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <input
            ref={inputRef}
            autoFocus
            type="text"
            value={message}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Reminder")}
            onChange={(e) => {
              setMessage(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder="Add a reminder"
            aria-label="Add a reminder"
            maxLength={300}
            {...spellInput}
          />

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            {message.trim() && <ProofreadTrigger value={message} onApply={setMessage} />}
            {!editingId && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                aria-expanded={showMore}
                onClick={() => {
                  setShowMore((v) => !v);
                  setFormError(null);
                }}
              >
                {showMore ? "Fewer options" : "More options"}
              </button>
            )}
          </div>

          {expanded && (
            <div className="rem-options">
              <div className="rem-option-row">
                <div className="rem-field">
                  <label htmlFor="rem-date">Date</label>
                  <input
                    id="rem-date"
                    type="date"
                    value={dateStr}
                    onChange={(e) => {
                      setDateStr(e.target.value);
                      setFormError(null);
                    }}
                  />
                </div>

                <div className="rem-field rem-field-check">
                  <label className="rem-checkbox-label">
                    <input
                      type="checkbox"
                      checked={timed}
                      onChange={(e) => {
                        setTimed(e.target.checked);
                        setFormError(null);
                      }}
                    />
                    <span>Add a time</span>
                  </label>
                </div>

                {timed && (
                  <>
                    <div className="rem-field">
                      <label htmlFor="rem-time">Time</label>
                      <input
                        id="rem-time"
                        type="time"
                        value={timeStr}
                        onChange={(e) => {
                          setTimeStr(e.target.value);
                          setFormError(null);
                        }}
                      />
                    </div>
                    <div className="rem-field">
                      <label htmlFor="rem-tone">Tone</label>
                      <select
                        id="rem-tone"
                        value={toneId}
                        onChange={(e) => setToneId(e.target.value)}
                      >
                        {TONE_PRESETS.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>

              <div className="rem-option-row">
                <div className="rem-field">
                  <label htmlFor="rem-repeat">Repeat</label>
                  <select
                    id="rem-repeat"
                    value={repeatPreset}
                    onChange={(e) => handlePresetChange(e.target.value as RepeatPreset)}
                  >
                    <option value="none">Does not repeat</option>
                    <option value="daily_1">Every day</option>
                    <option value="daily_2">Every 2 days</option>
                    <option value="daily_3">Every 3 days</option>
                    <option value="weekly_1">Every week</option>
                    <option value="monthly_1">Every month</option>
                    <option value="yearly_1">Every year</option>
                    <option value="custom">Custom…</option>
                  </select>
                </div>

                {repeatPreset === "custom" && (
                  <div className="rem-custom-repeat">
                    <span>Every</span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      aria-label="Repeat interval"
                      value={customInterval}
                      onChange={(e) => {
                        setCustomInterval(e.target.value);
                        setFormError(null);
                      }}
                      className="rem-number-input"
                    />
                    <select
                      aria-label="Repeat unit"
                      value={customFreq}
                      onChange={(e) => handleCustomFreqChange(e.target.value as ReminderRepeatFreq)}
                    >
                      <option value="daily">days</option>
                      <option value="weekly">weeks</option>
                      <option value="monthly">months</option>
                      <option value="yearly">years</option>
                    </select>
                  </div>
                )}

                {repeatPreset !== "none" && (
                  <div className="rem-ends-row">
                    <div className="rem-field">
                      <label htmlFor="rem-ends">Ends</label>
                      <select
                        id="rem-ends"
                        value={endMode}
                        onChange={(e) => {
                          setEndMode(e.target.value as EndMode);
                          setFormError(null);
                        }}
                      >
                        <option value="never">Never</option>
                        <option value="until">On date</option>
                        <option value="count">After N times</option>
                      </select>
                    </div>
                    {endMode === "until" && (
                      <div className="rem-field">
                        <label htmlFor="rem-end-date">End date</label>
                        <input
                          id="rem-end-date"
                          type="date"
                          value={endDateStr}
                          onChange={(e) => {
                            setEndDateStr(e.target.value);
                            setFormError(null);
                          }}
                        />
                      </div>
                    )}
                    {endMode === "count" && (
                      <div className="rem-field">
                        <label htmlFor="rem-end-count">Times</label>
                        <input
                          id="rem-end-count"
                          type="number"
                          min={1}
                          step={1}
                          value={endCountStr}
                          onChange={(e) => {
                            setEndCountStr(e.target.value);
                            setFormError(null);
                          }}
                          className="rem-number-input"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {repeatPreset === "custom" && customFreq === "weekly" && (
                <div className="rem-weekday-chips" role="group" aria-label="Repeat weekdays">
                  {WEEKDAY_CHIPS.map((w) => {
                    const active = customWeekdays.includes(w.day);
                    return (
                      <button
                        key={w.day}
                        type="button"
                        aria-pressed={active}
                        className={`chip${active ? " chip-active" : ""}`}
                        onClick={() => toggleWeekday(w.day)}
                      >
                        {w.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="rem-option-row">
                <div className="rem-field">
                  <label htmlFor="rem-folder">Folder</label>
                  <select
                    id="rem-folder"
                    value={formFolderId ?? ""}
                    onChange={(e) => setFormFolderId(e.target.value || null)}
                  >
                    <option value="">None (unfiled)</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="rem-field rem-field-grow">
                  <label htmlFor="rem-location">Location</label>
                  <input
                    id="rem-location"
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Optional"
                    {...spellInput}
                  />
                </div>
              </div>

              <div className="rem-field">
                <div className="rem-notes-label-row">
                  <label htmlFor="rem-notes">Notes</label>
                  {notes.trim() && <ProofreadTrigger value={notes} onApply={setNotes} />}
                </div>
                <textarea
                  id="rem-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={2000}
                  rows={3}
                  placeholder="Optional notes (up to 2000 characters)"
                  {...spellInput}
                />
              </div>
            </div>
          )}

          {formError && (
            <p className="rem-form-error" role="alert">
              {formError}
            </p>
          )}

          <div className="panel-foot-row">
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => {
                setFormOpen(false);
                resetForm(true);
              }}
            >
              {editingId ? "Cancel" : "Done"}
            </button>
            <button type="submit" className="btn-primary btn-small clickable">
              {editingId ? "Save" : "Add"}
            </button>
          </div>
        </form>
      </BottomPanel>

      {/* Reminder Folders Panel */}
      <BottomPanel
        open={foldersPanelOpen}
        title="Reminder folders"
        onClose={() => setFoldersPanelOpen(false)}
      >
        <div className="sk-cards-stack">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className={`btn-secondary btn-small clickable${folderFilter === "__all__" ? " chip-active" : ""}`}
              onClick={() => {
                setFolderFilter("__all__");
                setSelFolderId(null);
                setFoldersPanelOpen(false);
              }}
            >
              All folders
            </button>
            <button
              type="button"
              className={`btn-secondary btn-small clickable${folderFilter === "__unfiled__" ? " chip-active" : ""}`}
              onClick={() => {
                setFolderFilter("__unfiled__");
                setSelFolderId(null);
                setFoldersPanelOpen(false);
              }}
            >
              Unfiled
            </button>
          </div>

          <FolderTree
            foldersAsGrid
            rootInputId="new-reminder-folder-input"
            folders={folders}
            items={openReminders}
            folderId={(f) => f.id}
            folderParentId={(f) => f.parentFolderId}
            folderTitle={(f) => f.title}
            itemId={(r) => r.id}
            itemFolderId={(r) => r.folderId}
            itemTitle={(r) => r.message}
            selectedId={selFolderId}
            onSelectFolder={(id) => {
              if (folderFilter === id) {
                setFolderFilter("__all__");
                setSelFolderId(null);
              } else {
                setFolderFilter(id);
                setSelFolderId(id);
              }
              setFoldersPanelOpen(false);
            }}
            onSelectItem={(id) => {
              const target = openReminders.find((r) => r.id === id);
              if (target) {
                setView(viewOf(target, nowMs));
                setHighlightedId(target.id);
              }
              setFoldersPanelOpen(false);
            }}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
            onMoveFolder={(id) => {
              const target = folders.find((f) => f.id === id);
              if (!target) return;
              setFoldersPanelOpen(false);
              setReopenFoldersOnMoveClose(true);
              setMoveFolderTarget(target);
            }}
            newFolderPlaceholder={
              selectedFolderObj ? `New folder under "${selectedFolderObj.title}"…` : "New folder…"
            }
            renderItemTitle={(r) => (
              <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{r.message}</span>
            )}
            renderFolderMeta={(f) => {
              const n = openReminders.filter((r) => r.folderId === f.id).length;
              return n > 0 ? <span className="item-meta">{n}</span> : null;
            }}
          />

          <div className="panel-foot-row">
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => setFoldersPanelOpen(false)}
            >
              Close
            </button>
          </div>
        </div>
      </BottomPanel>

      {/* Move Reminder Bottom Panel (folder or workspace) */}
      <BottomPanel
        open={Boolean(moveTarget)}
        title="Move reminder"
        onClose={() => setMoveTarget(null)}
      >
        {moveTarget && (
          <div className="sk-cards-stack">
            <button
              type="button"
              className={`btn-secondary clickable${moveTarget.folderId === null ? " chip-active" : ""}`}
              style={{ justifyContent: "flex-start" }}
              onClick={() => void handleMoveToFolder(moveTarget, null)}
            >
              Unfiled (no folder)
            </button>
            {folders.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`btn-secondary clickable${moveTarget.folderId === f.id ? " chip-active" : ""}`}
                style={{ justifyContent: "flex-start" }}
                onClick={() => void handleMoveToFolder(moveTarget, f.id)}
              >
                Move to {f.title}
              </button>
            ))}
            <MoveNewFolderForm
              placeholder="New folder name…"
              onCreateAndMove={async (title) => {
                const created = await createReminderFolder({
                  title,
                  parentFolderId: selFolderId ?? null,
                });
                await handleMoveToFolder(moveTarget, created.id);
              }}
            />
            {canMoveAcrossWorkspaces() && (
              <button
                type="button"
                className="btn-secondary clickable"
                onClick={() => {
                  const target = moveTarget;
                  setMoveTarget(null);
                  setMoveWorkspaceTarget(target);
                }}
              >
                Move to another workspace…
              </button>
            )}
            <div className="panel-foot-row">
              <button type="button" className="btn-secondary btn-small clickable" onClick={() => setMoveTarget(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </BottomPanel>

      {/* Move Reminder Folder Bottom Panel */}
      <BottomPanel
        open={Boolean(moveFolderTarget)}
        title={moveFolderTarget ? `Move folder "${moveFolderTarget.title}"` : "Move folder"}
        onClose={() => {
          setMoveFolderTarget(null);
          if (reopenFoldersOnMoveClose) {
            setReopenFoldersOnMoveClose(false);
            setFoldersPanelOpen(true);
          }
        }}
      >
        {moveFolderTarget && (() => {
          const blocked = collectDescendantFolderIds(folders, [moveFolderTarget.id]);
          const validTargets = folders.filter((f) => !blocked.has(f.id));
          return (
            <div className="sk-cards-stack">
              <button
                type="button"
                className={`btn-secondary clickable${moveFolderTarget.parentFolderId === null ? " chip-active" : ""}`}
                style={{ justifyContent: "flex-start" }}
                onClick={() => void handleMoveReminderFolder(moveFolderTarget, null)}
              >
                Root (no parent)
              </button>
              {validTargets.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`btn-secondary clickable${moveFolderTarget.parentFolderId === f.id ? " chip-active" : ""}`}
                  style={{ justifyContent: "flex-start" }}
                  onClick={() => void handleMoveReminderFolder(moveFolderTarget, f.id, f.title)}
                >
                  Move to {f.title}
                </button>
              ))}
              <MoveNewFolderForm
                placeholder="New folder name…"
                onCreateAndMove={async (title) => {
                  const parentId =
                    selFolderId && !blocked.has(selFolderId)
                      ? selFolderId
                      : (moveFolderTarget.parentFolderId ?? null);
                  const created = await createReminderFolder({
                    title,
                    parentFolderId: parentId,
                  });
                  await handleMoveReminderFolder(moveFolderTarget, created.id, created.title);
                }}
              />
              <div className="panel-foot-row">
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => {
                    setMoveFolderTarget(null);
                    if (reopenFoldersOnMoveClose) {
                      setReopenFoldersOnMoveClose(false);
                      setFoldersPanelOpen(true);
                    }
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          );
        })()}
      </BottomPanel>

      {moveWorkspaceTarget && (
        <MoveWorkspaceModal
          open
          kind="reminder"
          id={moveWorkspaceTarget.id}
          itemLabel={moveWorkspaceTarget.message}
          sourceWorkspaceId={moveWorkspaceTarget.workspaceId ?? getActiveWorkspaceId()}
          onMoved={async () => {
            setMoveWorkspaceTarget(null);
            await reload();
          }}
          onClose={() => setMoveWorkspaceTarget(null)}
        />
      )}

      {/* Batch Move Reminders Bottom Panel */}
      <BottomPanel
        open={bulkMoveOpen}
        title={`Move ${selectedReminders.length} reminder${selectedReminders.length === 1 ? "" : "s"}`}
        onClose={() => setBulkMoveOpen(false)}
      >
        <div className="sk-cards-stack">
          <button
            type="button"
            className="btn-secondary clickable"
            style={{ justifyContent: "flex-start" }}
            disabled={bulkBusy}
            onClick={() => void handleBulkMoveFolder(null)}
          >
            Unfiled (no folder)
          </button>
          {folders.map((f) => (
            <button
              key={f.id}
              type="button"
              className="btn-secondary clickable"
              style={{ justifyContent: "flex-start" }}
              disabled={bulkBusy}
              onClick={() => void handleBulkMoveFolder(f.id)}
            >
              Move to {f.title}
            </button>
          ))}
          <MoveNewFolderForm
            placeholder="New folder name…"
            disabled={bulkBusy}
            onCreateAndMove={async (title) => {
              const created = await createReminderFolder({
                title,
                parentFolderId: selFolderId ?? null,
              });
              await handleBulkMoveFolder(created.id);
            }}
          />
          {canMoveAcrossWorkspaces() && (
            <button
              type="button"
              className="btn-secondary clickable"
              onClick={() => {
                setBulkMoveOpen(false);
                setBulkMoveWsOpen(true);
              }}
            >
              Move to another workspace…
            </button>
          )}
          <div className="panel-foot-row">
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => setBulkMoveOpen(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      </BottomPanel>

      <MoveMultipleWorkspacesModal
        open={bulkMoveWsOpen}
        kind="reminder"
        items={selectedReminders.map((r) => ({
          id: r.id,
          sourceWorkspaceId: r.workspaceId ?? getActiveWorkspaceId(),
        }))}
        itemTypeLabel="reminders"
        onMoved={async () => {
          setBulkMoveWsOpen(false);
          exitSelectMode();
          await reload();
          onRemindersChanged?.();
        }}
        onClose={() => setBulkMoveWsOpen(false)}
      />
    </>
  );
}

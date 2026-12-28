// src/data/db.ts
// This is the ONLY file in the app allowed to talk to IndexedDB directly.
// Every other module (UI, sync, search) goes through the functions exported
// from this /data folder — never imports Dexie itself.

import { clearWheelStorage } from "../wheel/storage";
import Dexie, { type Table } from "dexie";
import {
  DEFAULT_WORKSPACE_ID,
  getActiveWorkspaceId,
  listWorkspaces,
  removeWorkspaceEntry,
  replaceWorkspaceEntries,
  setActiveWorkspaceId,
  workspaceDbSuffix,
} from "./workspaceState";
import { clearAccountSettings, deleteAccountSetting } from "./accountSettings";
import { accountDb, clearAccountDbData, ensureAccountDbReady, hasAccountData, mergeAccountDbState, switchAccountDb } from "./accountDb";
import { getSessionUserId } from "../auth/sessionUserId";
import { newId } from "./utils";
import { nextAfterComplete } from "./recurrence";
import {
  attachDexieHistoryHooks,
  clearAllTombstones,
  clearHistory,
  withoutHistory,
} from "./historyCore";
import { planTableDelta, stableDeepEqual } from "./dbDeltaHelper";

export type TaskStatus = "active" | "inactive" | "completed";
export type TaskHorizon = "short" | "long";
export type TaskPriority = "high" | "medium" | "low";
export type ProjectStatus = "active" | "archived";
export type IssueSeverity = "low" | "medium" | "high";
export type IssueStatus = "open" | "resolved";
export type MilestoneStatus = "in_progress" | "achieved" | "missed";
export type SyncStatus = "pending" | "synced";
export type CalendarEventSource = "local" | "imported";
export type ResourceProvider = "gemini" | "claude" | "gpt" | "other";
export type ContactType = "email" | "phone" | "link";

export interface Contact {
  id: string;
  name: string;
  type: ContactType;
  value: string;
  tags: string[];
  linkedProjectIds: string[];
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

// Fixed and user-added resource categories.
export type ResourceCategory =
  | "notes"
  | "scripts"
  | "links"
  | "images"
  | "pdfs"
  | "lists"
  | "checklists"
  | "preset-list"
  | (string & {});

export interface ResourceImage {
  link: string;
  name: string;
  alt: string;
  dataUrl?: string; // legacy support for existing base64 images
}

export interface ResourceFile {
  name: string;
  link?: string; // for PDFs: link to the document
  text?: string; // for notes: parsed text content
  dataUrl?: string; // legacy support for existing base64 files
  type?: string; // legacy
}

export interface ResourceListItem {
  id: string;
  /** Optional label that names/orders the item (e.g. "Production DB URL"). */
  title?: string;
  /** The actual element — this is what the Copy button copies. */
  text: string;
  checked: boolean;
  tags: string[];
}

/** Workspace kinds: project | activity | idea share the same table. */
export type WorkspaceKind = "project" | "activity" | "idea";

export interface Project {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  /** project (default), activity (events/chores/etc), or idea (not yet evolved). */
  kind?: WorkspaceKind;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export interface Task {
  id: string;
  listId: string | null;      // top-level tasks belong to a list; null = unsorted/inbox
  parentId: string | null;    // subtasks point at a parent task; null = root of a list
  title: string;
  notes: string;
  status: "active" | "completed" | "inactive";
  completed: boolean;         // primary check state
  dueDate: number | null;
  dueTime?: string | null;    // optional "HH:mm" time of day (Google Tasks parity)
  recurrence?: ReminderRecurrence | null; // optional repeat rule (reuses reminder recurrence)
  starred?: boolean;          // Google Tasks star flag
  priority?: TaskPriority | null;
  /** Manual rank in the ordered Priority list (0 = highest priority). */
  priorityRank?: number | null;
  archivedAt?: number | null;
  order: number;              // sibling order under same parent / list
  tags: string[];
  completedAt?: number | null;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string; // when logged in
  // Legacy project-model fields retained for backward compatibility during the
  // transition. The primary UX no longer writes them.
  projectId?: string | null;
  executor?: "ai" | "manual";
  scheduledAt?: number | null;
  estimatedMinutes?: number | null;
  horizon?: TaskHorizon;
}

// Task lists — top-level containers for tasks.
export interface TaskList {
  id: string;
  folderId: string | null;    // null = unfiled (shows at root)
  title: string;
  description?: string;
  archivedAt?: number | null;
  order: number;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string; // when logged in
}

export function isTaskListArchived(list: Pick<TaskList, "archivedAt"> | null | undefined): boolean {
  return Boolean(list?.archivedAt);
}

export function isTaskArchived(
  task: Pick<Task, "archivedAt" | "listId">,
  archivedListIds?: ReadonlySet<string>
): boolean {
  if (task.archivedAt) return true;
  if (task.listId && archivedListIds?.has(task.listId)) return true;
  return false;
}

// Plain lists — reusable non-task lists with individually copyable items.
export interface SavedList {
  id: string;
  title: string;
  order: number;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string;
}

export interface SavedListItem {
  id: string;
  listId: string;
  title?: string;
  text: string;
  order: number;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string;
}

// Task list folders — named folders that can contain task lists and subfolders.
export interface TaskListFolder {
  id: string;
  parentFolderId: string | null; // null = root folder
  title: string;
  order: number;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string; // when logged in
}

// Link folders — named folders that contain links.
export interface LinkFolder {
  id: string;
  parentFolderId: string | null; // null = root folder
  title: string;
  order: number;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string; // when logged in
}

// Note folders — named folders that contain notes. Folder acts as the note's
// categorisation, so notes have no separate category field.
export interface NoteFolder {
  id: string;
  parentFolderId: string | null; // null = root folder
  title: string;
  order: number;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string; // when logged in
}

// Links — dedicated bookmarks (replaces overloading resources with category "links").
export interface Link {
  id: string;
  folderId: string | null;    // null = unsorted
  title: string;
  url: string;
  notes?: string;
  tags: string[];
  order: number;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string; // when logged in
}

// Notes — dedicated notes table (replaces overloading resources with category "notes").
export interface Note {
  id: string;
  folderId: string | null;    // null = unsorted/inbox note folder
  title: string;
  body: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string; // when logged in
}

// Resource: a single unified entity with a fixed `category` enum.
// Category-specific fields live as explicit columns locally.
// Only fields relevant to a given category are populated; the rest are null / empty arrays.
export interface Resource {
  id: string;
  projectId: string | null;
  category: ResourceCategory;
  title: string;
  tags: string[];
  // Category-specific fields:
   url: string | null; // links
  provider: ResourceProvider | null; // links (AI chat links)
  body: string | null; // notes, scripts, links
  listItems: ResourceListItem[]; // preset-list: structured checklist items
  customFields: Record<string, string>; // custom resource types: user-defined key-value metadata
  images: ResourceImage[]; // images
  files: ResourceFile[]; // notes (attached doc/pdf/spreadsheet), pdfs (file info)
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export interface DocEntry {
  id: string;
  projectId: string;
  type: "outline" | "phase";
  title: string;
  content: string;
  order: number;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export interface Milestone {
  id: string;
  projectId: string;
  title: string;
  description: string;
  targetDate: number | null;
  status: MilestoneStatus;
  /** Task ids that must complete before this milestone can be achieved. */
  blockingTaskIds: string[];
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export interface Issue {
  id: string;
  projectId: string;
  title: string;
  description: string;
  severity: IssueSeverity;
  status: IssueStatus;
  labels: string[];
  comments: IssueComment[];
  milestoneId: string | null;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export interface IssueComment {
  id: string;
  issueId: string;
  text: string;
  createdAt: number;
  updatedAt: number;
}

export type ReminderRepeatFreq = "daily" | "weekly" | "monthly" | "yearly";

export interface ReminderRecurrence {
  freq: ReminderRepeatFreq;
  interval: number;              // >= 1. "Every 2 days" = { freq: "daily", interval: 2 }
  anchorAt: number;              // epoch ms of the series' first occurrence (the fixed schedule is computed from this)
  byWeekday?: number[];          // 0 = Sunday .. 6 = Saturday; weekly only
  byMonthDay?: number;           // 1..31; monthly only (default: day of anchorAt)
  until?: number;                // epoch ms, inclusive end of the series
  count?: number;                // total occurrences from anchorAt, including the first
  exdates?: number[];            // occurrence times (epoch ms) that are skipped (from imports)
}

export interface Reminder {
  id: string;
  folderId: string | null;       // null = unfiled (shows at root)
  workspaceId?: string;          // Workspace where created (display only; never filter by it)
  toneId?: string;               // e.g. "default" | "chime" | "soft" | "urgent"
  linkedEntityType: "task" | "note" | null;
  linkedEntityId: string | null;
  message: string;
  triggerAt: number;
  status: "pending" | "fired" | "dismissed";
  timed?: boolean;               // true = alerts at triggerAt; false = plain reminder (triggerAt = local 00:00). Legacy undefined = timed.
  endAt?: number;                // optional event end (imports)
  location?: string;
  notes?: string;
  recurrence?: ReminderRecurrence | null;
  occurrencesDone?: number;      // counts toward `count`
  lastAlertedAt?: number | null; // triggerAt value last alerted for, so each occurrence alerts once
  source?: "manual" | "ics";
  externalUid?: string;          // iCalendar UID
  externalInstance?: string | null; // RECURRENCE-ID for a moved single occurrence
  externalSequence?: number;     // iCalendar SEQUENCE, for update detection
  externalModified?: number;     // LAST-MODIFIED as epoch ms
  rruleRaw?: string | null;      // original RRULE text, kept for transparency
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string; // when logged in
}

// Reminder folders — named folders that can contain reminders and subfolders.
export interface ReminderFolder {
  id: string;
  parentFolderId: string | null; // null = root folder
  title: string;
  order: number;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
  userId?: string; // when logged in
}

export type InsightType = "note" | "link" | "image" | "pdf";

export interface Insight {
  id: string;
  projectId: string;
  title: string;
  body: string | null;
  type: InsightType;
  link: string | null;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export interface CalendarEvent {
  id: string;
  projectId: string | null;
  title: string;
  description: string | null;
  startAt: number;
  endAt: number;
  source: CalendarEventSource;
  hangoutLink: string | null;
  syncedAt: number | null;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export interface ScheduleItem {
  id: string;
  projectId: string | null;
  title: string;
  description: string | null;
  scheduledAt: number;
  durationMinutes: number | null;
  sourceTaskId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface Message {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  text: string;
  createdAt: number;
}

// Settings keys used across the app
export const SETTINGS_KEYS = {
  appInitialized: "appInitialized",
  geminiApiKey: "geminiApiKey",
} as const;

// Derive a stable, per-user database name from the logged-in user ID.
// This ensures each user gets their own isolated IndexedDB database.
export function getWorkspaceDbName(workspaceId: string = getActiveWorkspaceId()): string {
  const userId = getSessionUserId();
  const base = userId ? `panga-db-${userId}` : "panga-db-guest";
  // The default workspace keeps the legacy name so existing data stays in place.
  return `${base}${workspaceDbSuffix(workspaceId)}`;
}

export function getUserDbName(): string {
  return getWorkspaceDbName();
}

export interface Draft {
  id: string;
  entityType: string;
  entityId: string | null;
  content: string;
  title: string | null;
  updatedAt: number;
}

export interface ActivityLog {
  id: string;
  entityType: string;
  entityId: string | null;
  projectId: string | null;
  action: string;
  description: string;
  timestamp: number;
  userId: string | null;
}

/** A PDF stored on this device (never uploaded to the cloud). */
export interface PdfDoc {
  id: string;
  name: string;
  size: number;
  blob: Blob;
  createdAt: number;
  updatedAt: number;
}

export type MediaKind = "image" | "audio" | "text" | "document";

/** Light media route saved in JSON & synced with Google Drive (never embeds binary data). */
export interface MediaItem {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  kind: MediaKind;
  size: number;
  durationSeconds?: number | null;
  driveFileId: string | null;
  driveUrl: string | null;
  driveRoute: string;
  uploadStatus: "pending" | "uploaded" | "error";
  uploadError?: string | null;
  tags: string[];
  notes?: string;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

/** Local device-only blob cache for recent media previews/playback (never exported to JSON). */
export interface MediaBlobCache {
  id: string;
  mimeType: string;
  size: number;
  blob?: Blob;
  bytes?: Uint8Array;
  updatedAt: number;
}

export interface ThoughtEntry {
  id: string;
  text: string;
  /** Set once the thought has been turned into a task. */
  taskId?: string | null;
  /** Set once the thought has been turned into a note. */
  noteId?: string | null;
  /** Starred/bookmarked thought. */
  starred?: boolean;
  /** @deprecated Legacy field kept optional so older IndexedDB records load cleanly. */
  workWhenFree?: boolean;
  projectContext: string | null;
  createdAt: number;
  updatedAt: number;
}

export type DailyInsightItemType =
  | "task"
  | "task_list"
  | "list"
  | "note"
  | "link"
  | "reminder"
  | "media"
  | "thought";

export interface DailyInsightReferenceFields {
  workspaceId?: string | null;
  targetTab?: string | null;
  folderId?: string | null;
  listId?: string | null;
  itemId?: string | null;
  itemType?: DailyInsightItemType | null;
  view?: "today" | "overdue" | "upcoming" | "all" | null;
}

export interface DailyInsightTakeaway extends DailyInsightReferenceFields {
  title: string;
  detail: string;
  workspaceName: string;
}

export interface DailyInsightAction extends DailyInsightReferenceFields {
  action: string;
  reason: string;
  workspaceId: string | null;
  workspaceName: string;
  targetTab: string;
  urgency: "now" | "today" | "soon";
}

export interface DailyInsightStats {
  workspacesAnalyzed: number;
  openTasks: number;
  completedTasks: number;
  dueTodayReminders: number;
  overdueReminders: number;
  thoughtsCount: number;
}

/** Account-level AI Daily Insights snapshot for a 10:00 AM daily cycle. */
export interface DailyInsightReport {
  id: string;
  cycleKey: string;
  headline: string;
  headlineRef?: DailyInsightReferenceFields | null;
  keyTakeaways: DailyInsightTakeaway[];
  doRightNow: DailyInsightAction[];
  stats: DailyInsightStats;
  provider: string;
  model: string;
  generatedAt: number;
  updatedAt: number;
}

export type GreengoMode = "yes_no" | "solutions" | "pick_one";
export type GreengoColor = "green" | "red" | "neutral";
export type GreengoCaseSide = "support" | "denounce";

export interface GreengoCaseItem {
  id: string;
  side: GreengoCaseSide;
  text: string;
  source: "user" | "ai_approved";
  createdAt: number;
}

export interface GreengoAiSuggestion {
  id: string;
  optionId: string;
  side: GreengoCaseSide;
  text: string;
  rationale?: string;
  createdAt: number;
}

export interface GreengoOptionCard {
  id: string;
  title: string;
  summary: string;
  color: GreengoColor;
  cases: GreengoCaseItem[];
  aiSummary?: string | null;
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface GreengoProblem {
  id: string;
  statement: string;
  context?: string;
  mode: GreengoMode;
  options: GreengoOptionCard[];
  pendingSuggestions: GreengoAiSuggestion[];
  verdictColor: GreengoColor;
  verdictOptionId?: string | null;
  verdictExplanation?: string | null;
  /** External sharing & crowd voting await user profile accounts. */
  sharingStatus: "pending_accounts";
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export type SusSubjectType = "person" | "product" | "situation";
export type SusArgumentSide = "support" | "non_support";
export type SusScoreBand = "red_flag" | "caution" | "neutral" | "clear";

export interface SusArgumentItem {
  id: string;
  side: SusArgumentSide;
  text: string;
  source: "user" | "ai_approved";
  createdAt: number;
}

export interface SusAiSuggestion {
  id: string;
  side: SusArgumentSide;
  text: string;
  rationale?: string;
  createdAt: number;
}

export interface SusCase {
  id: string;
  subject: string;
  subjectType: SusSubjectType;
  claim: string;
  arguments: SusArgumentItem[];
  pendingSuggestions: SusAiSuggestion[];
  /** 0 (low concern / blue) to 100 (high red flag / red), null before analysis */
  susScore: number | null;
  scoreBand: SusScoreBand | null;
  reasoning: string | null;
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export type VocabDefinitionStatus = "ready" | "pending" | "error";

export interface VocabEntry {
  id: string;
  word: string;
  normalizedWord: string;
  partOfSpeech: string;
  meaning: string;
  examples: string[];
  synonyms: string[];
  notes?: string;
  source: "offline_lexicon" | "local_cache" | "ai" | "user" | "pending";
  definitionStatus: VocabDefinitionStatus;
  learnedDate: string; // YYYY-MM-DD
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export interface DictionaryCacheEntry {
  wordKey: string;
  word: string;
  partOfSpeech: string;
  meaning: string;
  examples: string[];
  synonyms: string[];
  source: "offline_lexicon" | "ai" | "user";
  updatedAt: number;
}

export type OffendedSeverity = "low" | "medium" | "high";
export type OffendedStatus = "unresolved" | "addressed" | "let_go";

export interface OffendedEntry {
  id: string;
  person: string;
  relationship?: string;
  whatHappened: string;
  impact?: string;
  severity: OffendedSeverity;
  status: OffendedStatus;
  resolutionNotes?: string;
  occurredOn: string; // YYYY-MM-DD
  createdAt: number;
  updatedAt: number;
  syncStatus: SyncStatus;
}

export class PangaDB extends Dexie {
  projects!: Table<Project, string>;
  tasks!: Table<Task, string>;
  taskLists!: Table<TaskList, string>;
  taskListFolders!: Table<TaskListFolder, string>;
  lists!: Table<SavedList, string>;
  listItems!: Table<SavedListItem, string>;
  resources!: Table<Resource, string>;
  links!: Table<Link, string>;
  linkFolders!: Table<LinkFolder, string>;
  noteFolders!: Table<NoteFolder, string>;
  notes!: Table<Note, string>;
  docEntries!: Table<DocEntry, string>;
  milestones!: Table<Milestone, string>;
  issues!: Table<Issue, string>;
  contacts!: Table<Contact, string>;
  reminders!: Table<Reminder, string>;
  reminderFolders!: Table<ReminderFolder, string>;
  calendarEvents!: Table<CalendarEvent, string>;
  scheduleItems!: Table<ScheduleItem, string>;
  conversations!: Table<Conversation, string>;
  messages!: Table<Message, string>;
  insights!: Table<Insight, string>;
  settings!: Table<{ key: string; value: any }, string>;
  drafts!: Table<Draft, string>;
  activityLog!: Table<ActivityLog, string>;
  trainOfThought!: Table<ThoughtEntry, string>;
  pdfDocs!: Table<PdfDoc, string>;
  mediaItems!: Table<MediaItem, string>;
  mediaBlobs!: Table<MediaBlobCache, string>;
  vocabEntries!: Table<VocabEntry, string>;
  private workspaceIdForHistory: string;

  constructor(dbName: string = getUserDbName(), workspaceId?: string) {
    super(dbName);
    this.workspaceIdForHistory = workspaceId ?? getActiveWorkspaceId();
    this.version(2).stores({
      projects: "id, status, updatedAt, syncStatus",
      tasks: "id, projectId, status, dueDate, updatedAt, syncStatus, *tags",
      resources: "id, projectId, category, updatedAt, syncStatus, *tags",
      docEntries: "id, projectId, type, order, updatedAt, syncStatus",
      goals: "id, projectId, status, targetDate, updatedAt, syncStatus",
      issues: "id, projectId, status, severity, updatedAt, syncStatus",
      contacts: "id, name, updatedAt, syncStatus, *linkedProjectIds",
      reminders: "id, projectId, triggerAt, status, updatedAt, syncStatus",
      settings: "key",
    });
    this.version(3)
      .stores({
        projects: "id, status, updatedAt, syncStatus",
        tasks: "id, projectId, status, dueDate, updatedAt, syncStatus, *tags",
        resources: "id, projectId, category, updatedAt, syncStatus, *tags",
        docEntries: "id, projectId, type, order, updatedAt, syncStatus",
        goals: null,
        milestones: "id, projectId, status, targetDate, updatedAt, syncStatus, *blockingTaskIds",
        issues: "id, projectId, status, severity, updatedAt, syncStatus",
        contacts: "id, name, updatedAt, syncStatus, *linkedProjectIds",
        reminders: "id, projectId, triggerAt, status, updatedAt, syncStatus",
        settings: "key",
      })
      .upgrade(async (tx) => {
        const oldGoals = await tx.table("goals").toArray();
        if (oldGoals.length) {
          await tx.table("milestones").bulkAdd(
            oldGoals.map((g: Record<string, unknown>) => ({ ...g, blockingTaskIds: [] }))
          );
        }
      });

    // v4: fixed resource categories + category-specific fields, calendarEvents,
    // scheduleItems, contacts table, drop goals/resourceCategories settings, migrate data.
    this.version(4)
      .stores({
        projects: "id, status, updatedAt, syncStatus",
        tasks: "id, projectId, status, dueDate, scheduledAt, executor, updatedAt, syncStatus, *tags",
        resources: "id, projectId, category, updatedAt, syncStatus, *tags, provider",
        docEntries: "id, projectId, type, order, updatedAt, syncStatus",
        milestones: "id, projectId, status, targetDate, updatedAt, syncStatus, *blockingTaskIds",
        issues: "id, projectId, status, severity, updatedAt, syncStatus",
        contacts: "id, name, type, value, updatedAt, syncStatus, *tags, *linkedProjectIds",
        reminders: "id, projectId, triggerAt, status, updatedAt, syncStatus",
        calendarEvents: "id, projectId, source, startAt, endAt, updatedAt",
        scheduleItems: "id, projectId, scheduledAt, updatedAt",
        conversations: "id, expiresAt, createdAt, updatedAt",
        messages: "id, conversationId, createdAt",
        settings: "key",
      })
      .upgrade(async (tx) => {
        try {
          // --- Migrate resources from freeform categories to fixed categories ---
          const oldResources = await tx.table("resources").toArray();
          const migrated: Record<string, unknown>[] = oldResources.map((r: any) => {
            const cat = r.category as string;
            let newCategory: ResourceCategory = "notes";
            let url: string | null = null;
            let body: string | null = null;
            let provider: ResourceProvider | null = null;

            switch (cat) {
              case "link":
                newCategory = "links";
                url = r.value || null;
                body = r.textBody || r.notes || null;
                break;
              case "script":
                newCategory = "scripts";
                body = r.textBody || r.value || r.notes || null;
                break;
              case "prompts":
                newCategory = "notes";
                body = r.textBody || r.value || r.notes || null;
                break;
              case "ai_chat_links":
                newCategory = "links";
                url = r.value || null;
                provider = r.provider || null;
                body = r.textBody || r.notes || null;
                break;
              case "reports_memos":
                newCategory = "notes";
                body = r.textBody || r.value || r.notes || null;
                break;
              case "location":
                newCategory = "notes";
                body = r.textBody || r.value || r.notes || null;
                break;
              case "name":
                newCategory = "notes";
                body = r.textBody || r.value || r.notes || null;
                break;
              case "reminder":
                newCategory = "notes";
                body = r.textBody || r.value || r.notes || null;
                break;
              case "schedule":
                newCategory = "notes";
                body = r.textBody || r.value || r.notes || null;
                break;
              case "bookmark_group":
                newCategory = "links";
                body = r.textBody || r.value || r.notes || null;
                break;
              case "file":
                newCategory = "notes";
                body = r.textBody || r.notes || null;
                break;
              case "images":
                newCategory = "images";
                break;
              case "pdfs":
                newCategory = "pdfs";
                break;
              default:
                newCategory = "notes";
                body = r.textBody || r.value || r.notes || null;
            }

            return {
              id: r.id,
              projectId: r.projectId,
              category: newCategory,
              title: r.title,
              tags: r.tags || [],
              url,
              provider,
              body,
              images: r.images || [],
              files: [],
              createdAt: r.createdAt,
              updatedAt: r.updatedAt,
              syncStatus: r.syncStatus,
            };
          });

          if (migrated.length) {
            await tx.table("resources").bulkPut(migrated);
          }
        } catch (e) {
          console.warn("Resources upgrade error:", e);
        }

        // Clean up old settings without accessing db directly
        try {
          await tx.table("settings").delete("resourceCategories");
        } catch {}
      });

    // v5: add insights table + milestone description
    this.version(5)
      .stores({
        milestones: "id, projectId, status, targetDate, updatedAt, syncStatus, *blockingTaskIds",
        insights: "id, projectId, type, updatedAt, syncStatus, *tags",
      })
      .upgrade(async (tx) => {
        try {
          // Backfill description for existing milestones
          const ms = await tx.table("milestones").toArray();
          for (const m of ms) {
            if ((m as any).description === undefined || (m as any).description === null) {
              await tx.table("milestones").where("id").equals(m.id).modify({ description: "" });
            }
          }
        } catch (e) {
          console.warn("Milestones upgrade error:", e);
        }
      });

    // v6: index createdAt on tasks and issues for sorting
    this.version(6).stores({
      tasks: "id, projectId, status, dueDate, scheduledAt, executor, createdAt, updatedAt, syncStatus, *tags",
      issues: "id, projectId, status, severity, createdAt, updatedAt, syncStatus",
    });

    // v7: syncStatus on calendarEvents for multi-device sync
    this.version(7)
      .stores({
        calendarEvents: "id, projectId, source, startAt, endAt, updatedAt, syncStatus",
      })
      .upgrade(async (tx) => {
        try {
          const events = await tx.table("calendarEvents").toArray();
          for (const e of events) {
            if ((e as any).syncStatus === undefined) {
              await tx
                .table("calendarEvents")
                .where("id")
                .equals(e.id)
                .modify({ syncStatus: "pending" });
            }
          }
        } catch (err) {
          console.warn("calendarEvents upgrade error:", err);
        }
      });

    // v8: add listItems/customFields to resources, add drafts table
    this.version(8).stores({
      resources: "id, projectId, category, updatedAt, syncStatus, *tags, provider",
      drafts: "id, entityType, entityId, updatedAt",
    }).upgrade(async (tx) => {
      try {
        const resources = await tx.table("resources").toArray();
        for (const r of resources) {
          if ((r as any).listItems === undefined) {
            await tx.table("resources").where("id").equals(r.id).modify({ listItems: [] });
          }
          if ((r as any).customFields === undefined) {
            await tx.table("resources").where("id").equals(r.id).modify({ customFields: {} });
          }
        }
      } catch (e) {
        console.warn("Resources v8 upgrade error:", e);
      }
    });

    // v9: add activityLog, trainOfThought tables
    this.version(9).stores({
      activityLog: "id, entityType, entityId, projectId, timestamp",
      trainOfThought: "id, createdAt, projectContext",
    });

    // v10: PDFs kept on-device for the reader
    this.version(10).stores({
      pdfDocs: "id, createdAt",
    });

    // v11: Panga reshape — task lists, hierarchical tasks, link folders, links,
    // dedicated notes, reminder tones. Old project/resource tables are kept
    // readable for one release but no longer written by the primary UX.
    this.version(11).stores({
      taskLists: "id, order, updatedAt, syncStatus",
      tasks: "id, listId, parentId, projectId, scheduledAt, status, dueDate, completed, order, updatedAt, syncStatus, *tags",
      linkFolders: "id, order, updatedAt, syncStatus",
      links: "id, folderId, updatedAt, syncStatus, *tags",
      notes: "id, updatedAt, syncStatus, *tags",
      // legacy tables retained for read-only access during the transition
      projects: "id, status, updatedAt, syncStatus",
      resources: "id, projectId, category, updatedAt, syncStatus, *tags, provider",
      reminders: "id, triggerAt, status, updatedAt, syncStatus",
    }).upgrade(async (tx) => {
      const nowMs = Date.now();
      const INBOX_TITLE = "Inbox";

      try {
        // --- Ensure a default Inbox task list exists ---
        const existingInbox = await tx.table("taskLists").toArray();
        let inboxId: string;
        if (existingInbox.length === 0) {
          inboxId = newId();
          await tx.table("taskLists").add({
            id: inboxId,
            title: INBOX_TITLE,
            description: "Default task list created during the Panga reshape.",
            order: 0,
            createdAt: nowMs,
            updatedAt: nowMs,
            syncStatus: "pending",
          });
        } else {
          inboxId = existingInbox.sort((a, b) => a.order - b.order)[0].id;
        }

        // --- Map existing tasks to task lists ---
        const oldTasks = await tx.table("tasks").toArray();
        const listForProject = new Map<string, string>();
        const listsToCreate: Record<string, unknown>[] = [];
        let listOrder = existingInbox.length;

        for (const t of oldTasks as any[]) {
          let listId: string | null = inboxId;
          if (t.projectId) {
            if (!listForProject.has(t.projectId)) {
              const listId_ = newId();
              listForProject.set(t.projectId, listId_);
              listsToCreate.push({
                id: listId_,
                title: `Imported from ${t.projectId}`,
                description: "Tasks imported from a project during the Panga reshape.",
                order: listOrder++,
                createdAt: nowMs,
                updatedAt: nowMs,
                syncStatus: "pending",
              });
            }
            listId = listForProject.get(t.projectId) ?? null;
          }
          await tx.table("tasks").where("id").equals(t.id).modify({
            listId,
            parentId: null,
            completed: t.status === "completed",
            order: t.order ?? 0,
            // Keep legacy fields readable but stop populating them.
            projectId: t.projectId,
          });
        }
        if (listsToCreate.length) {
          await tx.table("taskLists").bulkAdd(listsToCreate);
        }

        // --- Migrate link resources (category "links") to dedicated links table ---
        const linkResources = await tx.table("resources").where("category").equals("links").toArray();
        let folderOrder = 0;
        const unsortedFolderId = newId();
        await tx.table("linkFolders").add({
          id: unsortedFolderId,
          title: "Unsorted links",
          order: folderOrder++,
          createdAt: nowMs,
          updatedAt: nowMs,
          syncStatus: "pending",
        });
        const linksToAdd: Record<string, unknown>[] = linkResources.map((r: any) => ({
          id: r.id,
          folderId: unsortedFolderId,
          title: r.title || r.url || "Untitled link",
          url: r.url || "",
          notes: r.body ?? null,
          tags: r.tags || [],
          order: r.order ?? 0,
          createdAt: r.createdAt ?? nowMs,
          updatedAt: r.updatedAt ?? nowMs,
          syncStatus: r.syncStatus ?? "pending",
        }));
        if (linksToAdd.length) {
          await tx.table("links").bulkAdd(linksToAdd);
        }

        // --- Migrate note resources (category "notes") to dedicated notes table ---
        const noteResources = await tx.table("resources").where("category").equals("notes").toArray();
        const notesToAdd: Record<string, unknown>[] = noteResources.map((r: any) => ({
          id: r.id,
          title: r.title || "Untitled note",
          body: r.body ?? "",
          tags: r.tags || [],
          createdAt: r.createdAt ?? nowMs,
          updatedAt: r.updatedAt ?? nowMs,
          syncStatus: r.syncStatus ?? "pending",
        }));
        if (notesToAdd.length) {
          await tx.table("notes").bulkAdd(notesToAdd);
        }
      } catch (e) {
        console.warn("v11 migration error:", e);
      }
    });

    // v12: note folders — notes live inside folders; the folder is the note's
    // categorisation, so notes have no separate category field.
    this.version(12).stores({
      noteFolders: "id, order, updatedAt, syncStatus",
      notes: "id, folderId, updatedAt, syncStatus, *tags",
    }).upgrade(async (tx) => {
      const nowMs = Date.now();
      try {
        // Ensure a default Inbox note folder exists
        const existingFolders = await tx.table("noteFolders").toArray();
        let inboxFolderId: string;
        if (existingFolders.length === 0) {
          inboxFolderId = newId();
          await tx.table("noteFolders").add({
            id: inboxFolderId,
            title: "Inbox",
            order: 0,
            createdAt: nowMs,
            updatedAt: nowMs,
            syncStatus: "pending",
          });
        } else {
          inboxFolderId = existingFolders.sort((a, b) => a.order - b.order)[0].id;
        }
        // Migrate existing notes into the Inbox folder
        const notes = await tx.table("notes").toArray();
        for (const n of notes as any[]) {
          if (n.folderId === undefined || n.folderId === null) {
            await tx.table("notes").where("id").equals(n.id).modify({ folderId: inboxFolderId });
          }
        }
        } catch (e) {
          console.warn("v12 migration error:", e);
        }
      });

    // v13: nested folders — parentFolderId on link/note folders, folderId on
    // task lists and reminders, plus new taskListFolders and reminderFolders tables.
    this.version(13).stores({
      taskLists: "id, folderId, order, updatedAt, syncStatus",
      taskListFolders: "id, parentFolderId, order, updatedAt, syncStatus",
      linkFolders: "id, parentFolderId, order, updatedAt, syncStatus",
      noteFolders: "id, parentFolderId, order, updatedAt, syncStatus",
      reminders: "id, folderId, triggerAt, status, updatedAt, syncStatus",
      reminderFolders: "id, parentFolderId, order, updatedAt, syncStatus",
    }).upgrade(async (tx) => {
      const nowMs = Date.now();
      try {
        // Seed a default root folder for domains that now have folders.
        const existingTLF = await tx.table("taskListFolders").toArray();
        if (existingTLF.length === 0) {
          await tx.table("taskListFolders").add({
            id: newId(),
            title: "Inbox",
            parentFolderId: null,
            order: 0,
            createdAt: nowMs,
            updatedAt: nowMs,
            syncStatus: "pending",
          });
        }
        const existingRF = await tx.table("reminderFolders").toArray();
        if (existingRF.length === 0) {
          await tx.table("reminderFolders").add({
            id: newId(),
            title: "Inbox",
            parentFolderId: null,
            order: 0,
            createdAt: nowMs,
            updatedAt: nowMs,
            syncStatus: "pending",
          });
        }
        // Backfill parentFolderId = null on existing link/note folders.
        for (const table of ["linkFolders", "noteFolders"]) {
          const rows = await tx.table(table).toArray();
          for (const f of rows as any[]) {
            if (f.parentFolderId === undefined) {
              await tx.table(table).where("id").equals(f.id).modify({ parentFolderId: null });
            }
          }
        }
      } catch (e) {
        console.warn("v13 migration error:", e);
      }
    });

    // v14: task lists are flat. Lists that lived in folders keep their folder
    // name as a title prefix so nothing is lost once folders disappear from the UI.
    this.version(14).stores({
      taskLists: "id, folderId, order, updatedAt, syncStatus",
    }).upgrade(async (tx) => {
      try {
        const folders = (await tx.table("taskListFolders").toArray()) as any[];
        const byId = new Map<string, any>(folders.map((f) => [f.id, f]));
        const pathOf = (id: string): string[] => {
          const names: string[] = [];
          let cur = byId.get(id);
          let guard = 0;
          while (cur && guard++ < 20) {
            names.unshift(String(cur.title ?? ""));
            cur = cur.parentFolderId ? byId.get(cur.parentFolderId) : undefined;
          }
          return names;
        };
        const lists = (await tx.table("taskLists").toArray()) as any[];
        for (const l of lists) {
          if (!l.folderId) continue;
          const names = pathOf(l.folderId).filter((n) => n.trim() && n.trim().toLowerCase() !== "inbox");
          const title = names.length ? `${names.join(" / ")} / ${l.title}` : l.title;
          await tx.table("taskLists").where("id").equals(l.id).modify({ title, folderId: null });
        }
      } catch (e) {
        console.warn("v14 migration error:", e);
      }
    });

    // v15: Media route items (synced) + on-device media preview cache (local-only).
    this.version(15).stores({
      mediaItems: "id, kind, driveFileId, uploadStatus, createdAt, updatedAt, syncStatus, *tags",
      mediaBlobs: "id, updatedAt",
    });

    // v16: Ensure createdAt index on mediaItems for chronological queries on upgraded DBs.
    this.version(16).stores({
      mediaItems: "id, kind, driveFileId, uploadStatus, createdAt, updatedAt, syncStatus, *tags",
    });

    // v17: Plain lists and copyable list items (distinct from task lists).
    this.version(17).stores({
      lists: "id, order, updatedAt, syncStatus",
      listItems: "id, listId, order, updatedAt, syncStatus",
    });

    // v18: Task priority and Task/TaskList archive support.
    this.version(18).stores({
      taskLists: "id, folderId, order, archivedAt, updatedAt, syncStatus",
      tasks: "id, listId, parentId, projectId, scheduledAt, status, dueDate, completed, priority, archivedAt, order, updatedAt, syncStatus, *tags",
    });

    // v19: Per-workspace vocabulary logs.
    this.version(19).stores({
      vocabEntries: "id, normalizedWord, learnedDate, definitionStatus, createdAt, updatedAt, syncStatus",
    });

    attachDexieHistoryHooks(this, "workspace", () => this.workspaceIdForHistory);
  }
}

// Initialize the DB instance. The name is derived from the current session user ID.
// Use switchUserAccount() to switch between user databases after sign-in.
export let db: PangaDB = new PangaDB();

let workspaceSwitchChain: Promise<void> = Promise.resolve();

/**
 * Closes the current workspace Dexie connection only, leaving account-level
 * stores untouched. Serialized so rapid switches never race and close a newly
 * created DB instance mid-open.
 */
export function switchWorkspaceDb(): Promise<void> {
  const run = async () => {
    try {
      if (db && db.isOpen()) {
        await db.close();
      }
    } catch (e) {
      console.warn("switchWorkspaceDb close error:", e);
    }
    db = new PangaDB();
    try {
      await db.open();
    } catch (e) {
      console.warn("switchWorkspaceDb open error:", e);
    }
  };
  const next = workspaceSwitchChain.then(run, run);
  workspaceSwitchChain = next.catch(() => {});
  return next;
}

/**
 * Closes the current Dexie connections and creates fresh instances with the
 * correct per-user database names. Called on session/account changes.
 */
export async function switchUserAccount(): Promise<void> {
  clearHistory();
  await switchWorkspaceDb();
  await switchAccountDb();
}

/**
 * While true, table change hooks (used by auto-sync) are ignored. Set during
 * bulk restore/clear so an import never triggers an upload of half-loaded data.
 */
export let suppressChangeHooks = false;
export function setSuppressChangeHooks(v: boolean) {
  suppressChangeHooks = v;
}

export function notifyLocalDataMutated(): void {
  if (suppressChangeHooks || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("panga-local-mutated"));
}

export interface WorkspaceSearchTables {
  noteFolders: NoteFolder[];
  linkFolders: LinkFolder[];
  taskListFolders: TaskListFolder[];
  taskLists: TaskList[];
  lists: SavedList[];
  listItems: SavedListItem[];
  notes: Note[];
  links: Link[];
  tasks: Task[];
  clips: Resource[];
  thoughts: ThoughtEntry[];
  mediaItems: MediaItem[];
  vocabEntries: VocabEntry[];
}

/** Read-only workspace inspection used by global cross-workspace search without flipping global `db`. */
export async function readWorkspaceTablesForSearch(workspaceId: string): Promise<WorkspaceSearchTables> {
  const empty: WorkspaceSearchTables = {
    noteFolders: [],
    linkFolders: [],
    taskListFolders: [],
    taskLists: [],
    lists: [],
    listItems: [],
    notes: [],
    links: [],
    tasks: [],
    clips: [],
    thoughts: [],
    mediaItems: [],
    vocabEntries: [],
  };

  const readFrom = async (conn: PangaDB): Promise<WorkspaceSearchTables> => {
    const [
      noteFolders,
      linkFolders,
      taskListFolders,
      taskLists,
      lists,
      listItems,
      notes,
      links,
      tasks,
      clips,
      thoughts,
      mediaItems,
      vocabEntries,
    ] = await Promise.all([
      conn.table("noteFolders").toArray().catch(() => []),
      conn.table("linkFolders").toArray().catch(() => []),
      conn.table("taskListFolders").toArray().catch(() => []),
      conn.table("taskLists").toArray().catch(() => []),
      conn.table("lists").toArray().catch(() => []),
      conn.table("listItems").toArray().catch(() => []),
      conn.table("notes").toArray().catch(() => []),
      conn.table("links").toArray().catch(() => []),
      conn.table("tasks").toArray().catch(() => []),
      conn.table("resources").where("category").equals("clipboard").toArray().catch(() => []),
      conn.table("trainOfThought").toArray().catch(() => []),
      conn.table("mediaItems").toArray().catch(() => []),
      conn.table("vocabEntries").toArray().catch(() => []),
    ]);
    return {
      noteFolders,
      linkFolders,
      taskListFolders,
      taskLists,
      lists,
      listItems,
      notes,
      links,
      tasks,
      clips,
      thoughts,
      mediaItems,
      vocabEntries,
    };
  };

  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    return readFrom(db);
  }

  const userId = getSessionUserId();
  const base = userId ? `panga-db-${userId}` : "panga-db-guest";
  const dbName = `${base}${workspaceDbSuffix(workspaceId)}`;
  try {
    const exists = await Dexie.exists(dbName);
    if (!exists) return empty;
    const tempDb = new PangaDB(dbName, workspaceId);
    try {
      await tempDb.open();
      return await readFrom(tempDb);
    } finally {
      tempDb.close();
    }
  } catch {
    return empty;
  }
}

/**
 * Execute an arbitrary read or write callback against any workspace's IndexedDB
 * without switching the active global `db` instance.
 */
export async function runInWorkspaceDb<T>(
  workspaceId: string,
  fn: (conn: PangaDB) => Promise<T>,
  options: { mutate?: boolean; ensureExists?: boolean; extraEvent?: string } = {}
): Promise<T | null> {
  let result: T;
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    result = await fn(db);
  } else {
    const dbName = getWorkspaceDbName(workspaceId);
    const exists = await Dexie.exists(dbName);
    if (!exists && !options.ensureExists) return null;
    const tempDb = new PangaDB(dbName, workspaceId);
    try {
      await tempDb.open();
      result = await fn(tempDb);
    } finally {
      tempDb.close();
    }
  }

  if (options.mutate) {
    notifyLocalDataMutated();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      if (options.extraEvent) {
        window.dispatchEvent(new CustomEvent(options.extraEvent));
      }
    }
  }
  return result;
}

/** Toggle a task's completed state in any workspace (active or background) without switching active `db`. */
export async function toggleTaskCompletionInWorkspace(workspaceId: string, taskId: string): Promise<Task | null> {
  const updated = await runInWorkspaceDb(workspaceId, async (conn): Promise<Task | null> => {
    const existing = await conn.tasks.get(taskId);
    if (!existing) return null;
    const updatedAt = Date.now();
    const completed = !existing.completed;
    const status: TaskStatus = completed ? "completed" : "active";
    const completedAt = completed ? updatedAt : null;
    await conn.tasks.update(taskId, {
      completed,
      status,
      completedAt,
      updatedAt,
      syncStatus: "pending",
    });

    if (completed && existing.recurrence && !existing.parentId) {
      const nextDueRaw = nextAfterComplete(existing.recurrence, updatedAt, updatedAt);
      if (nextDueRaw !== null) {
        const nextDay = new Date(nextDueRaw);
        nextDay.setHours(0, 0, 0, 0);
        const nextDueDate = nextDay.getTime();
        const existingDup = await conn.tasks
          .filter(
            (t) =>
              !t.completed &&
              !t.archivedAt &&
              t.parentId === null &&
              t.title === existing.title &&
              t.dueDate === nextDueDate &&
              t.recurrence?.freq === existing.recurrence?.freq
          )
          .first();
        if (!existingDup) {
          const nextTask: Task = {
            id: newId(),
            listId: existing.listId,
            parentId: null,
            title: existing.title,
            notes: existing.notes,
            status: "active",
            completed: false,
            dueDate: nextDueDate,
            ...(existing.dueTime ? { dueTime: existing.dueTime } : {}),
            recurrence: existing.recurrence,
            ...(existing.starred ? { starred: true } : {}),
            ...(existing.priority ? { priority: existing.priority } : {}),
            order: existing.order,
            tags: [...existing.tags],
            createdAt: updatedAt,
            updatedAt,
            syncStatus: "pending",
          };
          await conn.tasks.add(nextTask);
        }
      }
    }

    return {
      ...existing,
      completed,
      status,
      completedAt,
      updatedAt,
      syncStatus: "pending",
    };
  });

  if (updated) {
    notifyLocalDataMutated();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
    }
  }
  return updated;
}

const LEGACY_SEED_PURGED_KEY = "legacySeedPurged";

/**
 * Opens the DB and marks the app as initialised. It NEVER creates projects or
 * resources: anything the user deletes must stay deleted across reloads.
 *
 * One-time cleanup: earlier builds seeded a hard-coded "Main Project" plus
 * starter list/checklist resources (and re-created them whenever they were
 * missing). Those test records are purged once here, then never touched again.
 */
export async function ensureSeedData() {
  await withoutHistory(async () => {
    try {
      if (!db.isOpen()) {
        await db.open();
      }
      const initialized = await db.settings.get(SETTINGS_KEYS.appInitialized);
      if (!initialized) {
        await db.settings.put({ key: SETTINGS_KEYS.appInitialized, value: true });
      }

      const purged = await db.settings.get(LEGACY_SEED_PURGED_KEY);
      if (!purged) {
        const legacyProjectId = "project_default";
        const legacyResourceIds = new Set(["res_default_list", "res_default_checklist"]);
        const isLegacyResource = (r: Resource) =>
          legacyResourceIds.has(r.id) ||
          ((r.id.startsWith("res_list_") || r.id.startsWith("res_chk_")) &&
            (r.tags || []).includes("default"));

        await db.transaction(
          "rw",
          [
            db.projects,
            db.tasks,
            db.resources,
            db.docEntries,
            db.milestones,
            db.issues,
            db.reminders,
            db.calendarEvents,
            db.scheduleItems,
            db.insights,
            db.settings,
          ],
          async () => {
            const resources = await db.resources.toArray();
            const doomed = resources.filter(
              (r) => r.projectId === legacyProjectId || isLegacyResource(r)
            );
            if (doomed.length) await db.resources.bulkDelete(doomed.map((r) => r.id));

            if (await db.projects.get(legacyProjectId)) {
              await db.tasks.where("projectId").equals(legacyProjectId).delete();
              await db.docEntries.where("projectId").equals(legacyProjectId).delete();
              await db.milestones.where("projectId").equals(legacyProjectId).delete();
              await db.issues.where("projectId").equals(legacyProjectId).delete();
              await db.reminders.where("projectId").equals(legacyProjectId).delete();
              await db.calendarEvents.where("projectId").equals(legacyProjectId).delete();
              await db.scheduleItems.where("projectId").equals(legacyProjectId).delete();
              await db.insights.where("projectId").equals(legacyProjectId).delete();
              await db.projects.delete(legacyProjectId);
            }
            await db.settings.put({ key: LEGACY_SEED_PURGED_KEY, value: true });
          }
        );
      }
      await ensureAccountDbReady();
      await migrateLegacyAccountVocabToMain();
      await removeUntouchedLegacyTemplates();
    } catch (e) {
      console.error("ensureSeedData error:", e);
    }
  });
}

let legacyVocabMigrationInFlight: Promise<void> | null = null;

/**
 * One-time idempotent migration moving legacy account-level vocabEntries
 * into the Main (Global) workspace database without losing newer edits.
 */
export async function migrateLegacyAccountVocabToMain(): Promise<void> {
  if (legacyVocabMigrationInFlight) {
    return legacyVocabMigrationInFlight;
  }
  const run = async () => {
    await withoutHistory(async () => {
      try {
        await ensureAccountDbReady();
        const count = await accountDb.vocabEntries.count().catch(() => 0);
        if (count === 0) return;
        const legacyRows = await accountDb.vocabEntries.toArray();
        if (legacyRows.length === 0) return;

        await runInWorkspaceDb(
          DEFAULT_WORKSPACE_ID,
          async (conn) => {
            const existing = await conn.vocabEntries.toArray();
            const byId = new Map<string, VocabEntry>(existing.map((v) => [v.id, v]));
            const toPut: VocabEntry[] = [];
            for (const row of legacyRows) {
              if (!row || typeof row.id !== "string") continue;
              const prev = byId.get(row.id);
              if (!prev || (row.updatedAt ?? 0) > (prev.updatedAt ?? 0)) {
                toPut.push(row);
              }
            }
            if (toPut.length > 0) {
              await conn.vocabEntries.bulkPut(toPut);
            }
          },
          { ensureExists: true }
        );
        await accountDb.vocabEntries.clear();
      } catch (e) {
        console.warn("migrateLegacyAccountVocabToMain error:", e);
      }
    });
  };
  legacyVocabMigrationInFlight = run().finally(() => {
    legacyVocabMigrationInFlight = null;
  });
  return legacyVocabMigrationInFlight;
}

const LEGACY_TEMPLATE_IDS = new Set(["developer", "daily-routine", "social-events"]);
const LEGACY_DEV_NOTE_BODIES: Record<string, string> = {
  "Git commands": `# Git commands

Add your team or repo-specific commands below.

## Daily flow
\`\`\`bash
git status -sb
git fetch origin
git pull --rebase origin main
git switch -c feat/my-change
\`\`\`

## Stage, review & commit
\`\`\`bash
git add -p
git diff --staged
git commit -m "feat(scope): short summary"
git push -u origin HEAD
\`\`\`

## Quick recovery
\`\`\`bash
git stash push -u -m "wip"
git stash pop
git log --oneline -n 15
\`\`\`
`,
  "Workspace scripts": `# Workspace scripts

Common scripts across projects (customize per repo):

- **Dev server**: \`npm run dev\`
- **Typecheck & build**: \`npm run build\`
- **Lint**: \`npm run lint\`
- **Tests**: \`npm test\`
`,
};
const LEGACY_DEV_LIST_TASKS: Record<string, Set<string>> = {
  "Git commands": new Set([
    "git status -sb",
    "git pull --rebase origin main",
    "git switch -c feat/topic",
    "git diff --staged",
    'git stash push -u -m "wip"',
  ]),
  "Workspace scripts": new Set(["npm run dev", "npm run build", "npm run lint", "npm test"]),
};

let legacyTemplatesCleanupInFlight: Promise<void> | null = null;

function readRawLegacyTemplateIds(): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof window === "undefined" || !window.localStorage) return out;
  try {
    const raw = JSON.parse(
      window.localStorage.getItem(`panga_workspaces_${getSessionUserId() ?? "guest"}`) ?? "null"
    );
    if (!Array.isArray(raw)) return out;
    for (const item of raw) {
      if (
        item &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.templateId === "string" &&
        LEGACY_TEMPLATE_IDS.has(item.templateId)
      ) {
        out.set(item.id, item.templateId);
      }
    }
  } catch {
    // ignore invalid JSON
  }
  return out;
}

async function isWorkspaceDbEmpty(conn: PangaDB): Promise<boolean> {
  const counts = await Promise.all([
    conn.notes.count(),
    conn.noteFolders.count(),
    conn.taskLists.count(),
    conn.taskListFolders.count(),
    conn.tasks.count(),
    conn.links.count(),
    conn.linkFolders.count(),
    conn.lists.count(),
    conn.listItems.count(),
    conn.trainOfThought.count(),
    conn.mediaItems.count(),
    conn.vocabEntries.count(),
    conn.conversations.count(),
    conn.messages.count(),
    conn.contacts.count(),
    conn.pdfDocs.count(),
    conn.resources.count(),
    conn.projects.count(),
    conn.docEntries.count(),
    conn.milestones.count(),
    conn.issues.count(),
    conn.calendarEvents.count(),
    conn.scheduleItems.count(),
    conn.insights.count(),
  ]);
  return counts.every((c) => c === 0);
}

/**
 * Safely removes untouched legacy starter template workspaces and starter folders
 * (from pre-removal builds or imported backups) without ever touching user-created
 * or edited items. Strips any stale `templateId` metadata from localStorage.
 */
export async function removeUntouchedLegacyTemplates(
  explicitTemplateIds?: Map<string, string>
): Promise<void> {
  if (legacyTemplatesCleanupInFlight) {
    return legacyTemplatesCleanupInFlight;
  }

  const run = async () => withoutHistory(async () => {
    try {
      deleteAccountSetting("defaultWorkspaceTemplatesSeeded");

      const templateById = new Map<string, string>(readRawLegacyTemplateIds());
      if (explicitTemplateIds) {
        for (const [wsId, tplId] of explicitTemplateIds.entries()) {
          if (LEGACY_TEMPLATE_IDS.has(tplId)) {
            templateById.set(wsId, tplId);
          }
        }
      }
      if (templateById.size === 0) return;

      let mutatedAny = false;
      let removedActiveWorkspace = false;

      for (const [wsId, tplId] of templateById.entries()) {
        if (wsId === DEFAULT_WORKSPACE_ID) continue;
        const allWorkspaces = listWorkspaces();
        if (!allWorkspaces.some((w) => w.id === wsId)) continue;

        const dbName = getWorkspaceDbName(wsId);
        const exists = await Dexie.exists(dbName);
        let isEmptyAfterCleanup = !exists;

        if (exists) {
          await runInWorkspaceDb(wsId, async (conn) => {
            if (tplId === "developer") {
              const folders = await conn.noteFolders.toArray();
              const devFolder = folders.find(
                (f) => f.title === "Dev reference" && f.parentFolderId === null
              );
              const notes = await conn.notes.toArray();
              for (const n of notes) {
                const expectedBody = LEGACY_DEV_NOTE_BODIES[n.title];
                if (
                  expectedBody !== undefined &&
                  (!devFolder || n.folderId === devFolder.id || n.folderId === null) &&
                  n.body === expectedBody
                ) {
                  await conn.notes.delete(n.id);
                  mutatedAny = true;
                }
              }
              if (devFolder) {
                const remainingNotesInDev = await conn.notes
                  .where("folderId")
                  .equals(devFolder.id)
                  .count();
                const childFolders = await conn.noteFolders
                  .where("parentFolderId")
                  .equals(devFolder.id)
                  .count();
                if (remainingNotesInDev === 0 && childFolders === 0) {
                  await conn.noteFolders.delete(devFolder.id);
                  mutatedAny = true;
                }
              }

              const lists = await conn.taskLists.toArray();
              for (const l of lists) {
                const allowedTaskTitles = LEGACY_DEV_LIST_TASKS[l.title];
                if (!allowedTaskTitles) continue;
                const tasksInList = await conn.tasks.where("listId").equals(l.id).toArray();
                const allUntouched =
                  tasksInList.length <= allowedTaskTitles.size &&
                  tasksInList.every(
                    (t) =>
                      !t.completed &&
                      t.status === "active" &&
                      !t.notes &&
                      !t.dueDate &&
                      !t.priority &&
                      !t.parentId &&
                      allowedTaskTitles.has(t.title)
                  );
                if (allUntouched) {
                  if (tasksInList.length > 0) {
                    await conn.tasks.bulkDelete(tasksInList.map((t) => t.id));
                  }
                  await conn.taskLists.delete(l.id);
                  mutatedAny = true;
                }
              }
            } else if (tplId === "social-events") {
              const lists = await conn.taskLists.toArray();
              for (const l of lists) {
                if (
                  l.title === "Upcoming events" &&
                  l.description === "Guest lists, timings, and follow-ups."
                ) {
                  const taskCount = await conn.tasks.where("listId").equals(l.id).count();
                  if (taskCount === 0) {
                    await conn.taskLists.delete(l.id);
                    mutatedAny = true;
                  }
                }
              }
              const noteFolders = await conn.noteFolders.toArray();
              for (const nf of noteFolders) {
                if (nf.title === "Event plans" && nf.parentFolderId === null) {
                  const nCount = await conn.notes.where("folderId").equals(nf.id).count();
                  const subCount = await conn.noteFolders
                    .where("parentFolderId")
                    .equals(nf.id)
                    .count();
                  if (nCount === 0 && subCount === 0) {
                    await conn.noteFolders.delete(nf.id);
                    mutatedAny = true;
                  }
                }
              }
              const linkFolders = await conn.linkFolders.toArray();
              for (const lf of linkFolders) {
                if (lf.title === "Venues & invites" && lf.parentFolderId === null) {
                  const lCount = await conn.links.where("folderId").equals(lf.id).count();
                  const subCount = await conn.linkFolders
                    .where("parentFolderId")
                    .equals(lf.id)
                    .count();
                  if (lCount === 0 && subCount === 0) {
                    await conn.linkFolders.delete(lf.id);
                    mutatedAny = true;
                  }
                }
              }
            }

            isEmptyAfterCleanup = await isWorkspaceDbEmpty(conn);
          });
        }

        const hasChildren = listWorkspaces().some((w) => w.parentWorkspaceId === wsId);
        if (isEmptyAfterCleanup && !hasChildren) {
          if (getActiveWorkspaceId() === wsId) {
            setActiveWorkspaceId(DEFAULT_WORKSPACE_ID);
            await switchWorkspaceDb();
            removedActiveWorkspace = true;
          }
          removeWorkspaceEntry(wsId);
          try {
            await Dexie.delete(dbName);
          } catch {
            // ignore delete failure
          }
          mutatedAny = true;
        }
      }

      // Normalize stored workspace entries so stale templateId keys are stripped.
      replaceWorkspaceEntries(
        listWorkspaces().map(({ templateId: _drop, ...rest }) => rest)
      );

      if (mutatedAny && typeof window !== "undefined") {
        notifyLocalDataMutated();
        window.dispatchEvent(new CustomEvent("panga-data-updated"));
        if (removedActiveWorkspace) {
          window.dispatchEvent(
            new CustomEvent("panga-workspace-switched", {
              detail: { workspaceId: DEFAULT_WORKSPACE_ID },
            })
          );
        }
      }
    } catch (e) {
      console.warn("removeUntouchedLegacyTemplates error:", e);
    }
  });

  legacyTemplatesCleanupInFlight = run().finally(() => {
    legacyTemplatesCleanupInFlight = null;
  });
  return legacyTemplatesCleanupInFlight;
}

export const SENSITIVE_SETTING_KEYS = new Set(["geminiApiKey"]);

export function isSensitiveSettingKey(key: string): boolean {
  if (!key) return false;
  if (SENSITIVE_SETTING_KEYS.has(key)) return true;
  const lower = key.toLowerCase();
  return (
    lower.includes("token") ||
    lower.includes("password") ||
    lower.includes("secret") ||
    lower.includes("apikey") ||
    lower.includes("api_key")
  );
}

const WORKSPACE_EXPORT_TABLES = [
  "projects",
  "taskLists",
  "taskListFolders",
  "tasks",
  "lists",
  "listItems",
  "linkFolders",
  "noteFolders",
  "links",
  "notes",
  "resources",
  "docEntries",
  "milestones",
  "issues",
  "contacts",
  "calendarEvents",
  "scheduleItems",
  "conversations",
  "messages",
  "insights",
  "settings",
  "drafts",
  "activityLog",
  "trainOfThought",
  "mediaItems",
  "vocabEntries",
];

async function exportConnState(
  conn: PangaDB,
  options: { includeSecrets?: boolean } = {}
): Promise<Record<string, any[]>> {
  const includeSecrets = options.includeSecrets === true;
  const data: Record<string, any[]> = {};
  for (const name of WORKSPACE_EXPORT_TABLES) {
    try {
      if (name === "settings") {
        // Secret tokens/passwords are only included for a full snapshot restore.
        const rows = await conn.settings.toArray();
        data[name] = includeSecrets ? rows : rows.filter((r) => !isSensitiveSettingKey(r.key));
      } else {
        data[name] = await (conn as any)[name].toArray();
      }
    } catch {
      data[name] = [];
    }
  }
  return data;
}

async function importConnState(
  conn: PangaDB,
  data: Record<string, any[]>,
  options: { includeSecrets?: boolean } = {}
): Promise<void> {
  const includeSecrets = options.includeSecrets === true;

  // Capture existing local credentials to preserve them
  let localCredentialsToKeep: any[] = [];
  try {
    const currentSettings = await conn.settings.toArray();
    localCredentialsToKeep = currentSettings.filter((r) => isSensitiveSettingKey(r.key));
  } catch {}

  suppressChangeHooks = true;
  try {
    await withoutHistory(async () => {
      await conn.transaction("rw", WORKSPACE_EXPORT_TABLES, async () => {
        for (const name of WORKSPACE_EXPORT_TABLES) {
          const tableData = data[name] ?? [];
          const table = (conn as any)[name];
          if (table) {
            if (name === "settings") {
              await table.clear();
              // A full snapshot restore keeps its credentials; ordinary imports do not.
              const safeIncoming = includeSecrets
                ? tableData
                : tableData.filter((r: any) => !isSensitiveSettingKey(r.key));
              if (safeIncoming.length > 0) {
                await table.bulkAdd(safeIncoming);
              }
              // Keep local credentials unless the snapshot supplied its own value.
              for (const cred of localCredentialsToKeep) {
                if (!safeIncoming.some((r: any) => r.key === cred.key)) await table.put(cred);
              }
            } else {
              await table.clear();
              if (tableData.length > 0) {
                await table.bulkAdd(tableData);
              }
            }
          }
        }
      });
    });
  } finally {
    suppressChangeHooks = false;
  }
}

/**
 * Export the entire local database state as a plain serializable object.
 * Used by the snapshot/backup system. Strictly excludes all tokens, passwords,
 * and API keys unless `includeSecrets: true`.
 */
export async function exportDbState(options: { includeSecrets?: boolean } = {}): Promise<Record<string, any[]>> {
  if (!db.isOpen()) await db.open();
  return exportConnState(db, options);
}

/** Export any workspace's IndexedDB state without switching the active global `db`. */
export async function exportWorkspaceDbState(
  workspaceId: string,
  options: { includeSecrets?: boolean } = {}
): Promise<Record<string, any[]>> {
  if (workspaceId === getActiveWorkspaceId()) {
    return exportDbState(options);
  }
  const dbName = getWorkspaceDbName(workspaceId);
  const exists = await Dexie.exists(dbName);
  if (!exists) {
    return Object.fromEntries(WORKSPACE_EXPORT_TABLES.map((t) => [t, []]));
  }
  const tempDb = new PangaDB(dbName, workspaceId);
  try {
    await tempDb.open();
    return await exportConnState(tempDb, options);
  } finally {
    tempDb.close();
  }
}

/**
 * Replace all user-table contents with the provided data.
 * Clears each table first, then bulk-loads. Call within a write transaction
 * for atomicity.
 * Preserves the user's existing local credentials (tokens, API keys, passwords)
 * so restoring data never erases or breaks cloud sync authentication.
 */
export async function importDbState(
  data: Record<string, any[]>,
  options: { includeSecrets?: boolean } = {}
): Promise<void> {
  if (!db.isOpen()) await db.open();
  return importConnState(db, data, options);
}

/** Import data into any workspace's IndexedDB without switching the active global `db`. */
export async function importWorkspaceDbState(
  workspaceId: string,
  data: Record<string, any[]>,
  options: { includeSecrets?: boolean } = {}
): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    return importDbState(data, options);
  }
  const tempDb = new PangaDB(getWorkspaceDbName(workspaceId), workspaceId);
  try {
    await tempDb.open();
    await importConnState(tempDb, data, options);
  } finally {
    tempDb.close();
  }
}

const REMOTE_DELTA_SKIP_WORKSPACE_TABLES = new Set(["settings", "drafts", "activityLog"]);

export interface WorkspaceDeltaResult {
  changedStores: string[];
  changedIds: string[];
  held: Array<{ store: string; id: string; op: "upsert" | "delete"; row?: any; deletedAt?: number; base?: any }>;
}

async function applyDeltaToWorkspaceConn(
  conn: PangaDB,
  workspaceId: string,
  remoteData: Record<string, any[]>,
  opts?: {
    tombstones?: Record<string, number>;
    isHeld?: (store: string, id: string) => boolean;
  }
): Promise<WorkspaceDeltaResult> {
  const tables = WORKSPACE_EXPORT_TABLES.filter((name) => !REMOTE_DELTA_SKIP_WORKSPACE_TABLES.has(name));
  const changedStores = new Set<string>();
  const changedIds = new Set<string>();
  const held: WorkspaceDeltaResult["held"] = [];

  suppressChangeHooks = true;
  try {
    await withoutHistory(async () => {
      await conn.transaction("rw", tables, async () => {
        for (const name of tables) {
          const table = (conn as any)[name] as Table<any, string> | undefined;
          if (!table) continue;
          const localRows = await table.toArray();
          const remoteRows = Array.isArray(remoteData[name]) ? remoteData[name] : [];
          const plan = planTableDelta({
            tableName: name,
            scope: "workspace",
            workspaceId,
            localRows,
            remoteRows,
            tombstones: opts?.tombstones,
            isHeld: opts?.isHeld ? (id) => opts.isHeld!(name, id) : undefined,
          });
          if (plan.toPut.length > 0) {
            await table.bulkPut(plan.toPut);
          }
          if (plan.toDelete.length > 0) {
            await table.bulkDelete(plan.toDelete);
          }
          for (const h of plan.held) {
            held.push({ store: name, ...h });
          }
          if (plan.changedIds.length > 0) {
            changedStores.add(name);
            for (const id of plan.changedIds) changedIds.add(id);
          }
        }
      });
    });
  } finally {
    suppressChangeHooks = false;
  }

  return {
    changedStores: [...changedStores],
    changedIds: [...changedIds],
    held,
  };
}

/**
 * Apply remote workspace records per id in-place without clearing tables,
 * touching device-local settings/drafts, switching active workspace, or clearing Undo history.
 */
export async function applyWorkspaceDbDelta(
  workspaceId: string,
  remoteData: Record<string, any[]>,
  opts?: {
    tombstones?: Record<string, number>;
    isHeld?: (store: string, id: string) => boolean;
  }
): Promise<WorkspaceDeltaResult> {
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    return applyDeltaToWorkspaceConn(db, workspaceId, remoteData, opts);
  }
  const tempDb = new PangaDB(getWorkspaceDbName(workspaceId), workspaceId);
  try {
    await tempDb.open();
    return await applyDeltaToWorkspaceConn(tempDb, workspaceId, remoteData, opts);
  } finally {
    tempDb.close();
  }
}

/** Apply a single held remote record once its editor closes or blurs. */
export async function applySingleWorkspaceRecordDelta(params: {
  workspaceId: string;
  store: string;
  id: string;
  op: "upsert" | "delete";
  row?: any;
  /** Local row when the update was held. If it has changed since, nothing is written. */
  base?: any;
}): Promise<boolean | "edited"> {
  const { workspaceId, store, id, op, row, base } = params;
  if (REMOTE_DELTA_SKIP_WORKSPACE_TABLES.has(store)) return false;
  const runOnConn = async (conn: PangaDB): Promise<boolean | "edited"> => {
    const table = (conn as any)[store] as Table<any, string> | undefined;
    if (!table) return false;
    if (!stableDeepEqual(await table.get(id), base)) return "edited";
    suppressChangeHooks = true;
    try {
      await withoutHistory(async () => {
        if (op === "delete") {
          await table.delete(id);
        } else if (row) {
          await table.put(row);
        }
      });
      return true;
    } finally {
      suppressChangeHooks = false;
    }
  };
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    return runOnConn(db);
  }
  const tempDb = new PangaDB(getWorkspaceDbName(workspaceId), workspaceId);
  try {
    await tempDb.open();
    return await runOnConn(tempDb);
  } finally {
    tempDb.close();
  }
}

/**
 * Merge data into the current user's store without clearing it. Used when a
 * guest upgrades to an account and wants to bring their local data along.
 */
export async function mergeDbState(data: Record<string, any[]>): Promise<void> {
  if (!db.isOpen()) await db.open();
  const tables = [
    "projects", "taskLists", "taskListFolders", "tasks", "lists", "listItems", "linkFolders",
    "noteFolders", "links", "notes", "resources", "docEntries", "milestones",
    "issues", "contacts", "calendarEvents",
    "scheduleItems", "conversations", "messages", "insights", "drafts",
    "activityLog", "trainOfThought", "mediaItems", "vocabEntries",
  ];
  suppressChangeHooks = true;
  try {
    await withoutHistory(async () => {
      await db.transaction("rw", tables, async () => {
        for (const name of tables) {
          const rows = data[name] ?? [];
          if (!rows.length) continue;
          const table = (db as any)[name];
          if (table) await table.bulkPut(rows);
        }
      });
      if (data.reminders?.length || data.reminderFolders?.length) {
        await mergeAccountDbState({
          reminders: data.reminders,
          reminderFolders: data.reminderFolders,
        });
      }
    });
  } finally {
    suppressChangeHooks = false;
  }
}

/** Quick check: does any user data exist in the local database? */
export async function hasLocalData(): Promise<boolean> {
  if (!db.isOpen()) await db.open();
  const tables = [
    "projects",
    "taskLists",
    "taskListFolders",
    "tasks",
    "lists",
    "listItems",
    "linkFolders",
    "noteFolders",
    "links",
    "notes",
    "resources",
    "docEntries",
    "milestones",
    "issues",
    "contacts",
    "calendarEvents",
    "scheduleItems",
    "conversations",
    "messages",
    "insights",
    "drafts",
    "activityLog",
    "trainOfThought",
    "mediaItems",
    "vocabEntries",
  ];
  const counts = await Promise.all(
    tables.map((t) => (db as any)[t]?.count().catch(() => 0))
  );
  if (counts.some((c: number) => c > 0)) return true;
  return hasAccountData();
}

/**
 * Permanently clears all local database tables.
 * Used when a user chooses to "Start Afresh" so no previous local data is resumed.
 */
export async function clearAllLocalData(): Promise<void> {
  if (!db.isOpen()) await db.open();
  const tables = [
    "projects",
    "taskLists",
    "taskListFolders",
    "tasks",
    "lists",
    "listItems",
    "linkFolders",
    "noteFolders",
    "links",
    "notes",
    "resources",
    "docEntries",
    "milestones",
    "issues",
    "contacts",
    "reminders",
    "reminderFolders",
    "calendarEvents",
    "scheduleItems",
    "conversations",
    "messages",
    "insights",
    "settings",
    "drafts",
    "activityLog",
    "trainOfThought",
    "mediaItems",
    "mediaBlobs",
    "vocabEntries",
  ];

  clearHistory();
  const { clearPlaceHistory } = await import("../utils/placeHistory");
  clearPlaceHistory();
  clearAllTombstones();
  clearAccountSettings();
  clearWheelStorage();
  await clearAccountDbData();
  suppressChangeHooks = true;
  try {
    await withoutHistory(async () => {
      await db.transaction("rw", tables, async () => {
        for (const name of tables) {
          const table = (db as any)[name];
          if (table) {
            await table.clear();
          }
        }
      });
    });
  } finally {
    suppressChangeHooks = false;
  }

  // Re-create only the essential initial settings (no sample data)
  await ensureSeedData();
}


// src/data/templateBundle.ts
// Sanitized workspace template export & import (.panga-template.zip).
// Uses strict table and field allow-lists; never includes thoughts, drafts,
// contacts, settings, clips/resources, calendar events, vocabulary, or Drive IDs.

import { zipSync, unzipSync } from "fflate";
import {
  PangaDB,
  db,
  getWorkspaceDbName,
  importDbState,
  isTaskArchived,
  isTaskListArchived,
  notifyLocalDataMutated,
  type Link,
  type LinkFolder,
  type MediaItem,
  type MediaKind,
  type Note,
  type NoteFolder,
  type Reminder,
  type ReminderFolder,
  type ReminderRecurrence,
  type SavedList,
  type SavedListItem,
  type Task,
  type TaskList,
  type TaskListFolder,
} from "./db";
import { accountDb, ensureAccountDbReady } from "./accountDb";
import { cacheMediaBlob, getCachedMediaBlob } from "./media";
import { isReminderOpen, isReminderTimed, startOfLocalDay } from "./reminders";
import { getActiveWorkspaceId, listWorkspaces, type WorkspaceInfo } from "./workspaceState";
import { createWorkspace } from "./workspaces";
import {
  pickUniqueTopLevelWorkspaceName,
  remapAndSaveWorkspaceReminders,
  slugifyWorkspaceName,
} from "./workspaceShare";
import { getDriveAccessToken } from "../sync/googleAuth";
import { downloadMediaBlobFromDrive } from "../sync/googleDriveMedia";

export const TEMPLATE_BUNDLE_FORMAT = "panga-template";
export const TEMPLATE_BUNDLE_VERSION = "1.0";
export const MAX_TEMPLATE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per file
export const MAX_TEMPLATE_TOTAL_BYTES = 10 * 1024 * 1024; // 10 MB per template
const MAX_TEMPLATE_MANIFEST_BYTES = 4 * 1024 * 1024;

const ALLOWED_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

const DISALLOWED_MEDIA_EXTS = new Set(["html", "htm", "xhtml", "svg", "svgz"]);
const DISALLOWED_MEDIA_MIMES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
]);

const ALLOWED_IMAGE_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
  "heic",
  "heif",
  "heics",
  "avci",
  "dng",
  "tif",
  "tiff",
]);

const ALLOWED_AUDIO_EXTS = new Set([
  "mp3",
  "wav",
  "ogg",
  "m4a",
  "aac",
  "flac",
  "webm",
  "opus",
  "weba",
  "3gp",
  "3gpp",
  "amr",
  "caf",
  "aiff",
  "aif",
  "wma",
]);

const ALLOWED_PLAIN_TEXT_EXTS = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "tsv",
  "log",
  "ini",
  "conf",
  "cfg",
  "yaml",
  "yml",
  "toml",
  "json",
]);

const ALLOWED_PLAIN_TEXT_MIMES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "text/yaml",
  "application/json",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/csv",
]);

export interface TemplateReminderRecurrence {
  freq: ReminderRecurrence["freq"];
  interval: number;
  byWeekday?: number[];
  byMonthDay?: number;
  count?: number;
}

export interface TemplateReminderEntry {
  id: string;
  folderId: string | null;
  message: string;
  notes?: string;
  location?: string;
  toneId?: string;
  linkedEntityType: "task" | "note" | null;
  linkedEntityId: string | null;
  timed: boolean;
  dayOffset: number;
  hours: number;
  minutes: number;
  recurrence?: TemplateReminderRecurrence | null;
}

export interface TemplateReminderFolderEntry {
  id: string;
  parentFolderId: string | null;
  title: string;
  order: number;
}

export interface TemplateMediaManifestEntry {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  kind: MediaKind;
  size: number;
  durationSeconds?: number | null;
  tags: string[];
  notes?: string;
  archivePath: string;
}

export interface TemplateManifest {
  metadata: {
    format: typeof TEMPLATE_BUNDLE_FORMAT;
    version: typeof TEMPLATE_BUNDLE_VERSION;
    exportedAt: string;
    appName: "Panga";
  };
  workspace: {
    name: string;
  };
  data: {
    taskListFolders: Pick<
      TaskListFolder,
      "id" | "parentFolderId" | "title" | "order" | "createdAt" | "updatedAt" | "syncStatus"
    >[];
    taskLists: Pick<
      TaskList,
      "id" | "folderId" | "title" | "description" | "order" | "createdAt" | "updatedAt" | "syncStatus"
    >[];
    tasks: Pick<
      Task,
      | "id"
      | "listId"
      | "parentId"
      | "title"
      | "notes"
      | "status"
      | "completed"
      | "dueDate"
      | "priority"
      | "archivedAt"
      | "order"
      | "tags"
      | "completedAt"
      | "createdAt"
      | "updatedAt"
      | "syncStatus"
    >[];
    lists: Pick<SavedList, "id" | "title" | "order" | "createdAt" | "updatedAt" | "syncStatus">[];
    listItems: Pick<
      SavedListItem,
      "id" | "listId" | "title" | "text" | "order" | "createdAt" | "updatedAt" | "syncStatus"
    >[];
    linkFolders: Pick<
      LinkFolder,
      "id" | "parentFolderId" | "title" | "order" | "createdAt" | "updatedAt" | "syncStatus"
    >[];
    links: Pick<
      Link,
      "id" | "folderId" | "title" | "url" | "notes" | "tags" | "order" | "createdAt" | "updatedAt" | "syncStatus"
    >[];
    noteFolders: Pick<
      NoteFolder,
      "id" | "parentFolderId" | "title" | "order" | "createdAt" | "updatedAt" | "syncStatus"
    >[];
    notes: Pick<
      Note,
      "id" | "folderId" | "title" | "body" | "tags" | "createdAt" | "updatedAt" | "syncStatus"
    >[];
  };
  reminders: TemplateReminderEntry[];
  reminderFolders: TemplateReminderFolderEntry[];
  mediaItems: TemplateMediaManifestEntry[];
}

export interface TemplateMediaCandidate {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  kind: MediaKind;
  size: number;
  bytes: Uint8Array;
  item: MediaItem;
}

export interface TemplateSkippedMedia {
  id: string;
  title: string;
  fileName: string;
  reason: string;
}

export interface TemplateWorkspacePreview {
  workspaceId: string;
  workspaceName: string;
  manifest: TemplateManifest;
  eligibleMedia: TemplateMediaCandidate[];
  skippedMedia: TemplateSkippedMedia[];
  counts: {
    taskLists: number;
    tasks: number;
    lists: number;
    listItems: number;
    links: number;
    notes: number;
    reminders: number;
    media: number;
  };
}

export interface TemplateExportSelection {
  includeTasks?: boolean;
  includeLists?: boolean;
  includeLinks?: boolean;
  includeNotes?: boolean;
  includeReminders?: boolean;
  selectedMediaIds?: string[];
  explicitDriveToken?: string | null;
}

export interface TemplateExportResult {
  bytes: Uint8Array;
  fileName: string;
  manifest: TemplateManifest;
  skippedMedia: TemplateSkippedMedia[];
  totalBytes: number;
}

export interface InspectedTemplateZip {
  manifest: TemplateManifest;
  mediaFiles: Map<string, { entry: TemplateMediaManifestEntry; bytes: Uint8Array }>;
  totalBytes: number;
  counts: {
    taskLists: number;
    tasks: number;
    lists: number;
    listItems: number;
    links: number;
    notes: number;
    reminders: number;
    media: number;
  };
  linkDomains: string[];
}

function getFileExtension(fileName: string): string {
  const clean = fileName.trim().toLowerCase();
  const idx = clean.lastIndexOf(".");
  return idx >= 0 ? clean.slice(idx + 1) : "";
}

function normalizeMime(mimeType?: string | null): string {
  return (mimeType || "").split(";")[0].trim().toLowerCase();
}

export function isAllowedTemplateLinkUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_LINK_PROTOCOLS.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}

export function extractTemplateLinkDomain(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const proto = parsed.protocol.toLowerCase();
    if (!ALLOWED_LINK_PROTOCOLS.has(proto)) return null;
    if (proto === "mailto:") return "mailto";
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

function hasDisallowedMarkupPrefix(bytes?: Uint8Array): boolean {
  if (!bytes || bytes.byteLength === 0) return false;
  const sample = new TextDecoder("utf-8", { fatal: false })
    .decode(bytes.subarray(0, 512))
    .replace(/^\uFEFF/, "")
    .trimStart()
    .replace(/^(?:<!--[\s\S]*?-->\s*)+/, "")
    .toLowerCase();
  if (
    sample.startsWith("<!doctype html") ||
    sample.startsWith("<html") ||
    sample.startsWith("<svg") ||
    sample.startsWith("<script")
  ) {
    return true;
  }
  if (sample.startsWith("<?xml") && sample.includes("<svg")) {
    return true;
  }
  return false;
}

export function validateTemplateMediaFile(params: {
  mimeType?: string | null;
  fileName?: string | null;
  size: number;
  bytes?: Uint8Array;
}): { ok: true; kind: MediaKind; mimeType: string } | { ok: false; reason: string } {
  const mime = normalizeMime(params.mimeType);
  const fileName = (params.fileName || "").trim();
  const ext = getFileExtension(fileName);

  if (params.size > MAX_TEMPLATE_FILE_BYTES) {
    return { ok: false, reason: "Exceeds 5 MB per-file limit." };
  }
  if (DISALLOWED_MEDIA_MIMES.has(mime) || DISALLOWED_MEDIA_EXTS.has(ext)) {
    return { ok: false, reason: "HTML and SVG files are not allowed in templates." };
  }
  if (hasDisallowedMarkupPrefix(params.bytes)) {
    return { ok: false, reason: "HTML and SVG content is not allowed in templates." };
  }

  if (mime.startsWith("image/")) {
    return { ok: true, kind: "image", mimeType: mime };
  }
  if (!mime && ALLOWED_IMAGE_EXTS.has(ext)) {
    const inferred = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
    return { ok: true, kind: "image", mimeType: inferred };
  }

  if (mime.startsWith("audio/")) {
    return { ok: true, kind: "audio", mimeType: mime };
  }
  if (!mime && ALLOWED_AUDIO_EXTS.has(ext)) {
    return { ok: true, kind: "audio", mimeType: ext === "mp3" ? "audio/mpeg" : `audio/${ext}` };
  }

  if (ALLOWED_PLAIN_TEXT_MIMES.has(mime)) {
    return { ok: true, kind: "text", mimeType: mime === "text/plain" ? "text/plain" : mime };
  }
  if ((!mime || mime === "application/octet-stream") && ALLOWED_PLAIN_TEXT_EXTS.has(ext)) {
    return { ok: true, kind: "text", mimeType: ext === "md" || ext === "markdown" ? "text/markdown" : "text/plain" };
  }

  return {
    ok: false,
    reason: "Only images (no SVG), audio, and plain text files are allowed in templates.",
  };
}

async function withReadWorkspaceDb<T>(
  workspaceId: string,
  fn: (conn: PangaDB) => Promise<T>,
): Promise<T> {
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    return fn(db);
  }
  const conn = new PangaDB(getWorkspaceDbName(workspaceId));
  try {
    await conn.open();
    return await fn(conn);
  } finally {
    conn.close();
  }
}

async function readBlobFromConn(conn: PangaDB, id: string): Promise<Blob | null> {
  const row = await conn.mediaBlobs.get(id);
  if (!row) return null;
  if (typeof Blob !== "undefined" && row.blob instanceof Blob) {
    return row.blob;
  }
  if (row.bytes && typeof Blob !== "undefined") {
    return new Blob([new Uint8Array(row.bytes)], {
      type: row.mimeType || "application/octet-stream",
    });
  }
  return null;
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader !== "undefined") {
    const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error ?? new Error("Could not read media bytes."));
      reader.readAsArrayBuffer(blob);
    });
    return new Uint8Array(buf);
  }
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

function sanitizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  return tags.filter((t): t is string => typeof t === "string").map((t) => t.trim()).filter(Boolean).slice(0, 32);
}

function safeString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function safeOrder(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function sanitizePriority(value: unknown): Task["priority"] {
  return value === "high" || value === "medium" || value === "low" ? value : null;
}

function sanitizeRecurrence(raw: unknown): TemplateReminderRecurrence | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const freq = r.freq;
  if (freq !== "daily" && freq !== "weekly" && freq !== "monthly" && freq !== "yearly") {
    return null;
  }
  const interval = typeof r.interval === "number" && Number.isFinite(r.interval) && r.interval >= 1
    ? Math.floor(r.interval)
    : 1;
  const out: TemplateReminderRecurrence = { freq, interval };
  if (Array.isArray(r.byWeekday)) {
    const days = r.byWeekday.filter(
      (d): d is number => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6
    );
    if (days.length > 0) out.byWeekday = days;
  }
  if (typeof r.byMonthDay === "number" && Number.isInteger(r.byMonthDay) && r.byMonthDay >= 1 && r.byMonthDay <= 31) {
    out.byMonthDay = r.byMonthDay;
  }
  if (typeof r.count === "number" && Number.isInteger(r.count) && r.count >= 1) {
    out.count = r.count;
  }
  return out;
}

function buildSafeManifestFromWorkspaceData(params: {
  workspaceName: string;
  exportTimeMs: number;
  taskListFolders: TaskListFolder[];
  taskLists: TaskList[];
  tasks: Task[];
  lists: SavedList[];
  listItems: SavedListItem[];
  linkFolders: LinkFolder[];
  links: Link[];
  noteFolders: NoteFolder[];
  notes: Note[];
  reminders: Reminder[];
  reminderFolders: ReminderFolder[];
}): TemplateManifest {
  const { workspaceName, exportTimeMs } = params;

  const taskListFolders = params.taskListFolders.map((f, idx) => ({
    id: safeString(f.id),
    parentFolderId: typeof f.parentFolderId === "string" ? f.parentFolderId : null,
    title: safeString(f.title, "Folder"),
    order: safeOrder(f.order, idx),
    createdAt: exportTimeMs,
    updatedAt: exportTimeMs,
    syncStatus: "pending" as const,
  }));

  const archivedListIds = new Set(
    params.taskLists.filter((l) => isTaskListArchived(l)).map((l) => l.id)
  );
  const includedTaskLists = params.taskLists
    .filter((l) => !isTaskListArchived(l))
    .map((l, idx) => ({
      id: safeString(l.id),
      folderId: typeof l.folderId === "string" ? l.folderId : null,
      title: safeString(l.title, "Task list"),
      ...(typeof l.description === "string" && l.description.trim() ? { description: l.description } : {}),
      order: safeOrder(l.order, idx),
      createdAt: exportTimeMs,
      updatedAt: exportTimeMs,
      syncStatus: "pending" as const,
    }));
  const includedListIds = new Set(includedTaskLists.map((l) => l.id));

  const includedTasks = params.tasks
    .filter((t) => !isTaskArchived(t, archivedListIds))
    .filter((t) => !t.listId || includedListIds.has(t.listId))
    .map((t, idx) => ({
      id: safeString(t.id),
      listId: typeof t.listId === "string" ? t.listId : null,
      parentId: typeof t.parentId === "string" ? t.parentId : null,
      title: safeString(t.title),
      notes: safeString(t.notes),
      status: "active" as const,
      completed: false,
      dueDate: typeof t.dueDate === "number" && Number.isFinite(t.dueDate) ? t.dueDate : null,
      priority: sanitizePriority(t.priority),
      archivedAt: null,
      order: safeOrder(t.order, idx),
      tags: sanitizeTags(t.tags),
      completedAt: null,
      createdAt: exportTimeMs,
      updatedAt: exportTimeMs,
      syncStatus: "pending" as const,
    }));
  const includedTaskIds = new Set(includedTasks.map((t) => t.id));

  const lists = params.lists.map((l, idx) => ({
    id: safeString(l.id),
    title: safeString(l.title, "List"),
    order: safeOrder(l.order, idx),
    createdAt: exportTimeMs,
    updatedAt: exportTimeMs,
    syncStatus: "pending" as const,
  }));
  const savedListIds = new Set(lists.map((l) => l.id));

  const listItems = params.listItems
    .filter((it) => typeof it.listId === "string" && savedListIds.has(it.listId))
    .map((it, idx) => ({
      id: safeString(it.id),
      listId: it.listId,
      ...(typeof it.title === "string" && it.title.trim() ? { title: it.title } : {}),
      text: safeString(it.text),
      order: safeOrder(it.order, idx),
      createdAt: exportTimeMs,
      updatedAt: exportTimeMs,
      syncStatus: "pending" as const,
    }));

  const linkFolders = params.linkFolders.map((f, idx) => ({
    id: safeString(f.id),
    parentFolderId: typeof f.parentFolderId === "string" ? f.parentFolderId : null,
    title: safeString(f.title, "Folder"),
    order: safeOrder(f.order, idx),
    createdAt: exportTimeMs,
    updatedAt: exportTimeMs,
    syncStatus: "pending" as const,
  }));

  const links = params.links
    .filter((l) => isAllowedTemplateLinkUrl(l.url))
    .map((l, idx) => ({
      id: safeString(l.id),
      folderId: typeof l.folderId === "string" ? l.folderId : null,
      title: safeString(l.title, l.url),
      url: l.url.trim(),
      ...(typeof l.notes === "string" && l.notes.trim() ? { notes: l.notes } : {}),
      tags: sanitizeTags(l.tags),
      order: safeOrder(l.order, idx),
      createdAt: exportTimeMs,
      updatedAt: exportTimeMs,
      syncStatus: "pending" as const,
    }));

  const noteFolders = params.noteFolders.map((f, idx) => ({
    id: safeString(f.id),
    parentFolderId: typeof f.parentFolderId === "string" ? f.parentFolderId : null,
    title: safeString(f.title, "Folder"),
    order: safeOrder(f.order, idx),
    createdAt: exportTimeMs,
    updatedAt: exportTimeMs,
    syncStatus: "pending" as const,
  }));

  const notes = params.notes.map((n) => ({
    id: safeString(n.id),
    folderId: typeof n.folderId === "string" ? n.folderId : null,
    title: safeString(n.title),
    body: safeString(n.body),
    tags: sanitizeTags(n.tags),
    createdAt: exportTimeMs,
    updatedAt: exportTimeMs,
    syncStatus: "pending" as const,
  }));
  const includedNoteIds = new Set(notes.map((n) => n.id));

  const baseDayMs = startOfLocalDay(exportTimeMs);
  const openReminders = params.reminders.filter((r) => isReminderOpen(r));
  const usedReminderFolderIds = new Set(
    openReminders.map((r) => r.folderId).filter((id): id is string => Boolean(id))
  );
  const folderById = new Map(params.reminderFolders.map((f) => [f.id, f]));
  // Preserve parent folders of used folders cleanly.
  for (const id of [...usedReminderFolderIds]) {
    let cursor = folderById.get(id)?.parentFolderId ?? null;
    let guard = 0;
    while (cursor && guard++ < 25) {
      usedReminderFolderIds.add(cursor);
      cursor = folderById.get(cursor)?.parentFolderId ?? null;
    }
  }

  const reminderFolders: TemplateReminderFolderEntry[] = params.reminderFolders
    .filter((f) => usedReminderFolderIds.has(f.id))
    .map((f, idx) => ({
      id: safeString(f.id),
      parentFolderId:
        typeof f.parentFolderId === "string" && usedReminderFolderIds.has(f.parentFolderId)
          ? f.parentFolderId
          : null,
      title: safeString(f.title, "Reminders"),
      order: safeOrder(f.order, idx),
    }));

  const reminders: TemplateReminderEntry[] = openReminders.map((r) => {
    const timed = isReminderTimed(r);
    const triggerDate = new Date(r.triggerAt);
    const reminderDayMs = startOfLocalDay(r.triggerAt);
    const dayOffset = Math.round((reminderDayMs - baseDayMs) / 86_400_000);
    let linkedEntityType: "task" | "note" | null = null;
    let linkedEntityId: string | null = null;
    if (r.linkedEntityType === "task" && r.linkedEntityId && includedTaskIds.has(r.linkedEntityId)) {
      linkedEntityType = "task";
      linkedEntityId = r.linkedEntityId;
    } else if (r.linkedEntityType === "note" && r.linkedEntityId && includedNoteIds.has(r.linkedEntityId)) {
      linkedEntityType = "note";
      linkedEntityId = r.linkedEntityId;
    }
    const rec = sanitizeRecurrence(r.recurrence);
    return {
      id: safeString(r.id),
      folderId: typeof r.folderId === "string" && usedReminderFolderIds.has(r.folderId) ? r.folderId : null,
      message: safeString(r.message),
      ...(typeof r.notes === "string" && r.notes.trim() ? { notes: r.notes } : {}),
      ...(typeof r.location === "string" && r.location.trim() ? { location: r.location } : {}),
      ...(typeof r.toneId === "string" && r.toneId.trim() ? { toneId: r.toneId } : {}),
      linkedEntityType,
      linkedEntityId,
      timed,
      dayOffset,
      hours: timed ? triggerDate.getHours() : 0,
      minutes: timed ? triggerDate.getMinutes() : 0,
      ...(rec ? { recurrence: rec } : {}),
    };
  });

  return {
    metadata: {
      format: TEMPLATE_BUNDLE_FORMAT,
      version: TEMPLATE_BUNDLE_VERSION,
      exportedAt: new Date(exportTimeMs).toISOString(),
      appName: "Panga",
    },
    workspace: {
      name: workspaceName.trim().slice(0, 60) || "Template",
    },
    data: {
      taskListFolders,
      taskLists: includedTaskLists,
      tasks: includedTasks,
      lists,
      listItems,
      linkFolders,
      links,
      noteFolders,
      notes,
    },
    reminders,
    reminderFolders,
    mediaItems: [],
  };
}

export async function inspectWorkspaceForTemplate(
  workspaceId: string,
  opts?: { explicitDriveToken?: string | null },
): Promise<TemplateWorkspacePreview> {
  const info = listWorkspaces().find((w) => w.id === workspaceId);
  if (!info) {
    throw new Error("Workspace not found.");
  }

  const exportTimeMs = Date.now();
  const isActive = workspaceId === getActiveWorkspaceId();

  const tables = await withReadWorkspaceDb(workspaceId, async (conn) => {
    const [
      taskListFolders,
      taskLists,
      tasks,
      lists,
      listItems,
      linkFolders,
      links,
      noteFolders,
      notes,
      mediaItems,
    ] = await Promise.all([
      conn.taskListFolders.toArray(),
      conn.taskLists.toArray(),
      conn.tasks.toArray(),
      conn.lists.toArray(),
      conn.listItems.toArray(),
      conn.linkFolders.toArray(),
      conn.links.toArray(),
      conn.noteFolders.toArray(),
      conn.notes.toArray(),
      conn.mediaItems.orderBy("createdAt").reverse().toArray(),
    ]);
    return {
      taskListFolders,
      taskLists,
      tasks,
      lists,
      listItems,
      linkFolders,
      links,
      noteFolders,
      notes,
      mediaItems,
    };
  });

  await ensureAccountDbReady();
  const [allReminders, allReminderFolders] = await Promise.all([
    accountDb.reminders.toArray(),
    accountDb.reminderFolders.toArray(),
  ]);
  const workspaceReminders = allReminders.filter((r) => r.workspaceId === workspaceId);

  const manifest = buildSafeManifestFromWorkspaceData({
    workspaceName: info.name,
    exportTimeMs,
    taskListFolders: tables.taskListFolders,
    taskLists: tables.taskLists,
    tasks: tables.tasks,
    lists: tables.lists,
    listItems: tables.listItems,
    linkFolders: tables.linkFolders,
    links: tables.links,
    noteFolders: tables.noteFolders,
    notes: tables.notes,
    reminders: workspaceReminders,
    reminderFolders: allReminderFolders,
  });

  const eligibleMedia: TemplateMediaCandidate[] = [];
  const skippedMedia: TemplateSkippedMedia[] = [];
  let cachedDriveToken: string | null | undefined = opts?.explicitDriveToken;

  for (const item of tables.mediaItems) {
    const preCheck = validateTemplateMediaFile({
      mimeType: item.mimeType,
      fileName: item.fileName,
      size: item.size,
    });
    if (!preCheck.ok) {
      skippedMedia.push({
        id: item.id,
        title: item.title,
        fileName: item.fileName,
        reason: preCheck.reason,
      });
      continue;
    }

    let blob: Blob | null = isActive
      ? await getCachedMediaBlob(item.id)
      : await withReadWorkspaceDb(workspaceId, (conn) => readBlobFromConn(conn, item.id));

    if (!blob && item.driveFileId && (typeof navigator === "undefined" || navigator.onLine !== false)) {
      if (cachedDriveToken === undefined) {
        cachedDriveToken = await getDriveAccessToken().catch(() => null);
      }
      if (cachedDriveToken) {
        try {
          blob = await downloadMediaBlobFromDrive(cachedDriveToken, item.driveFileId);
        } catch {
          blob = null;
        }
      }
    }

    if (!blob) {
      skippedMedia.push({
        id: item.id,
        title: item.title,
        fileName: item.fileName,
        reason: item.driveFileId
          ? "Not cached locally and could not be downloaded from Drive."
          : "File bytes are missing from local cache.",
      });
      continue;
    }

    const bytes = await blobToUint8Array(blob);
    const byteCheck = validateTemplateMediaFile({
      mimeType: item.mimeType || blob.type,
      fileName: item.fileName,
      size: bytes.byteLength,
      bytes,
    });
    if (!byteCheck.ok) {
      skippedMedia.push({
        id: item.id,
        title: item.title,
        fileName: item.fileName,
        reason: byteCheck.reason,
      });
      continue;
    }

    eligibleMedia.push({
      id: item.id,
      title: item.title,
      fileName: item.fileName,
      mimeType: byteCheck.mimeType,
      kind: byteCheck.kind,
      size: bytes.byteLength,
      bytes,
      item,
    });
  }

  return {
    workspaceId,
    workspaceName: info.name,
    manifest,
    eligibleMedia,
    skippedMedia,
    counts: {
      taskLists: manifest.data.taskLists.length,
      tasks: manifest.data.tasks.length,
      lists: manifest.data.lists.length,
      listItems: manifest.data.listItems.length,
      links: manifest.data.links.length,
      notes: manifest.data.notes.length,
      reminders: manifest.reminders.length,
      media: eligibleMedia.length,
    },
  };
}

export function buildTemplateFilename(workspaceName: string): string {
  return `${slugifyWorkspaceName(workspaceName)}.panga-template.zip`;
}

export function buildTemplateZipFromPreview(
  preview: TemplateWorkspacePreview,
  selection: TemplateExportSelection = {},
): TemplateExportResult {
  const includeTasks = selection.includeTasks !== false;
  const includeLists = selection.includeLists !== false;
  const includeLinks = selection.includeLinks !== false;
  const includeNotes = selection.includeNotes !== false;
  const includeReminders = selection.includeReminders !== false;
  const selectedMediaSet = selection.selectedMediaIds
    ? new Set(selection.selectedMediaIds)
    : new Set(preview.eligibleMedia.map((m) => m.id));

  const mediaManifest: TemplateMediaManifestEntry[] = [];
  const files: Record<string, Uint8Array> = {};
  let mediaTotalBytes = 0;

  for (const cand of preview.eligibleMedia) {
    if (!selectedMediaSet.has(cand.id)) continue;
    if (cand.size > MAX_TEMPLATE_FILE_BYTES) {
      throw new Error(`"${cand.fileName}" exceeds the 5 MB per-file template limit.`);
    }
    mediaTotalBytes += cand.size;
    if (mediaTotalBytes > MAX_TEMPLATE_TOTAL_BYTES) {
      throw new Error("Selected media exceeds the 10 MB per-template limit.");
    }
    const safeArchiveId = cand.id.replace(/[^a-zA-Z0-9._-]/g, "_");
    const archivePath = `media/${safeArchiveId}`;
    files[archivePath] = cand.bytes;
    mediaManifest.push({
      id: cand.id,
      title: safeString(cand.title, cand.fileName),
      fileName: safeString(cand.fileName, safeArchiveId),
      mimeType: cand.mimeType,
      kind: cand.kind,
      size: cand.size,
      durationSeconds: cand.item.durationSeconds ?? null,
      tags: sanitizeTags(cand.item.tags),
      ...(typeof cand.item.notes === "string" && cand.item.notes.trim() ? { notes: cand.item.notes } : {}),
      archivePath,
    });
  }

  const manifest: TemplateManifest = {
    metadata: { ...preview.manifest.metadata },
    workspace: { ...preview.manifest.workspace },
    data: {
      taskListFolders: includeTasks ? preview.manifest.data.taskListFolders : [],
      taskLists: includeTasks ? preview.manifest.data.taskLists : [],
      tasks: includeTasks ? preview.manifest.data.tasks : [],
      lists: includeLists ? preview.manifest.data.lists : [],
      listItems: includeLists ? preview.manifest.data.listItems : [],
      linkFolders: includeLinks ? preview.manifest.data.linkFolders : [],
      links: includeLinks ? preview.manifest.data.links : [],
      noteFolders: includeNotes ? preview.manifest.data.noteFolders : [],
      notes: includeNotes ? preview.manifest.data.notes : [],
    },
    reminders: includeReminders ? preview.manifest.reminders : [],
    reminderFolders: includeReminders ? preview.manifest.reminderFolders : [],
    mediaItems: mediaManifest,
  };

  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  if (manifestBytes.byteLength + mediaTotalBytes > MAX_TEMPLATE_TOTAL_BYTES) {
    throw new Error("Template contents exceed the 10 MB per-template limit.");
  }
  files["manifest.json"] = manifestBytes;

  const zipped = zipSync(files, { level: 6 });
  if (zipped.byteLength > MAX_TEMPLATE_TOTAL_BYTES) {
    throw new Error("Compressed template exceeds the 10 MB per-template limit.");
  }

  return {
    bytes: zipped,
    fileName: buildTemplateFilename(preview.workspaceName),
    manifest,
    skippedMedia: preview.skippedMedia,
    totalBytes: zipped.byteLength,
  };
}

export async function exportTemplateZip(
  workspaceId: string,
  selection: TemplateExportSelection = {},
): Promise<TemplateExportResult> {
  const preview = await inspectWorkspaceForTemplate(workspaceId, {
    explicitDriveToken: selection.explicitDriveToken,
  });
  return buildTemplateZipFromPreview(preview, selection);
}

export async function shareOrDownloadTemplateZip(
  result: Pick<TemplateExportResult, "bytes" | "fileName" | "manifest">,
): Promise<{ method: "shared" | "downloaded" | "cancelled"; fileName: string }> {
  const bufferCopy = new Uint8Array(result.bytes);
  const blob = new Blob([bufferCopy], { type: "application/zip" });

  if (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof File !== "undefined"
  ) {
    try {
      const file = new File([blob], result.fileName, { type: "application/zip" });
      const canShareFiles =
        typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] });
      if (canShareFiles) {
        await navigator.share({
          title: `${result.manifest.workspace.name} — Panga template`,
          files: [file],
        });
        return { method: "shared", fileName: result.fileName };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { method: "cancelled", fileName: result.fileName };
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = result.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { method: "downloaded", fileName: result.fileName };
}

async function toUint8Array(input: Uint8Array | ArrayBuffer | Blob): Promise<Uint8Array> {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return blobToUint8Array(input);
}

export async function inspectTemplateZip(
  input: Uint8Array | ArrayBuffer | Blob,
): Promise<InspectedTemplateZip> {
  const rawBytes = await toUint8Array(input);
  if (rawBytes.byteLength === 0) {
    throw new Error("Template file is empty.");
  }
  if (rawBytes.byteLength > MAX_TEMPLATE_TOTAL_BYTES) {
    throw new Error("Template file exceeds the 10 MB maximum size.");
  }

  let declaredTotal = 0;
  let filterError: string | null = null;

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(rawBytes, {
      filter(file) {
        if (filterError) return false;
        const name = file.name;
        if (!name || name.startsWith("/") || name.includes("..")) {
          filterError = "Template archive contains an invalid path.";
          return false;
        }
        const isManifest = name === "manifest.json";
        const isMedia = name.startsWith("media/") && name.length > "media/".length;
        if (!isManifest && !isMedia) {
          return false;
        }
        if (isManifest && file.originalSize > MAX_TEMPLATE_MANIFEST_BYTES) {
          filterError = "Template manifest exceeds allowed size limit.";
          return false;
        }
        if (isMedia && file.originalSize > MAX_TEMPLATE_FILE_BYTES) {
          filterError = `Media entry "${name}" exceeds the 5 MB per-file limit.`;
          return false;
        }
        declaredTotal += file.originalSize;
        if (declaredTotal > MAX_TEMPLATE_TOTAL_BYTES) {
          filterError = "Template uncompressed contents exceed the 10 MB limit.";
          return false;
        }
        return true;
      },
    });
  } catch {
    throw new Error(filterError || "Could not read template zip archive.");
  }

  if (filterError) {
    throw new Error(filterError);
  }

  let actualTotal = 0;
  for (const [key, buf] of Object.entries(entries)) {
    if (key.startsWith("media/") && buf.byteLength > MAX_TEMPLATE_FILE_BYTES) {
      throw new Error(`Media entry "${key}" exceeds the 5 MB per-file limit.`);
    }
    actualTotal += buf.byteLength;
    if (actualTotal > MAX_TEMPLATE_TOTAL_BYTES) {
      throw new Error("Template uncompressed contents exceed the 10 MB limit.");
    }
  }

  const manifestBytes = entries["manifest.json"];
  if (!manifestBytes) {
    throw new Error("Template archive is missing manifest.json.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8").decode(manifestBytes));
  } catch {
    throw new Error("Template manifest.json is not valid JSON.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid template manifest.");
  }

  const obj = parsed as Record<string, unknown>;
  const meta = obj.metadata as Record<string, unknown> | undefined;
  const ws = obj.workspace as Record<string, unknown> | undefined;
  const rawData = obj.data as Record<string, unknown> | undefined;

  if (
    !meta ||
    meta.format !== TEMPLATE_BUNDLE_FORMAT ||
    !ws ||
    typeof ws.name !== "string" ||
    !ws.name.trim() ||
    !rawData ||
    typeof rawData !== "object"
  ) {
    throw new Error("This file is not a valid Panga template (.panga-template.zip).");
  }

  const nowMs = Date.now();
  const safeArray = <T>(key: string): T[] => {
    const val = rawData[key];
    return Array.isArray(val) ? (val as T[]) : [];
  };

  const taskListFolders = safeArray<Record<string, unknown>>("taskListFolders").map((f, idx) => ({
    id: safeString(f.id),
    parentFolderId: typeof f.parentFolderId === "string" ? f.parentFolderId : null,
    title: safeString(f.title, "Folder"),
    order: safeOrder(f.order, idx),
    createdAt: nowMs,
    updatedAt: nowMs,
    syncStatus: "pending" as const,
  }));

  const taskLists = safeArray<Record<string, unknown>>("taskLists")
    .filter((l) => !l.archivedAt)
    .map((l, idx) => ({
      id: safeString(l.id),
      folderId: typeof l.folderId === "string" ? l.folderId : null,
      title: safeString(l.title, "Task list"),
      ...(typeof l.description === "string" && l.description.trim() ? { description: l.description } : {}),
      order: safeOrder(l.order, idx),
      createdAt: nowMs,
      updatedAt: nowMs,
      syncStatus: "pending" as const,
    }));

  const tasks = safeArray<Record<string, unknown>>("tasks")
    .filter((t) => !t.archivedAt)
    .map((t, idx) => ({
      id: safeString(t.id),
      listId: typeof t.listId === "string" ? t.listId : null,
      parentId: typeof t.parentId === "string" ? t.parentId : null,
      title: safeString(t.title),
      notes: safeString(t.notes),
      status: "active" as const,
      completed: false,
      dueDate: typeof t.dueDate === "number" && Number.isFinite(t.dueDate) ? t.dueDate : null,
      priority: sanitizePriority(t.priority),
      archivedAt: null,
      order: safeOrder(t.order, idx),
      tags: sanitizeTags(t.tags),
      completedAt: null,
      createdAt: nowMs,
      updatedAt: nowMs,
      syncStatus: "pending" as const,
    }));

  const lists = safeArray<Record<string, unknown>>("lists").map((l, idx) => ({
    id: safeString(l.id),
    title: safeString(l.title, "List"),
    order: safeOrder(l.order, idx),
    createdAt: nowMs,
    updatedAt: nowMs,
    syncStatus: "pending" as const,
  }));

  const listItems = safeArray<Record<string, unknown>>("listItems").map((it, idx) => ({
    id: safeString(it.id),
    listId: safeString(it.listId),
    ...(typeof it.title === "string" && it.title.trim() ? { title: it.title } : {}),
    text: safeString(it.text),
    order: safeOrder(it.order, idx),
    createdAt: nowMs,
    updatedAt: nowMs,
    syncStatus: "pending" as const,
  }));

  const linkFolders = safeArray<Record<string, unknown>>("linkFolders").map((f, idx) => ({
    id: safeString(f.id),
    parentFolderId: typeof f.parentFolderId === "string" ? f.parentFolderId : null,
    title: safeString(f.title, "Folder"),
    order: safeOrder(f.order, idx),
    createdAt: nowMs,
    updatedAt: nowMs,
    syncStatus: "pending" as const,
  }));

  const linkDomainSet = new Set<string>();
  const links = safeArray<Record<string, unknown>>("links").map((l, idx) => {
    const rawUrl = safeString(l.url).trim();
    if (!isAllowedTemplateLinkUrl(rawUrl)) {
      throw new Error(`Disallowed link URL scheme in template: "${rawUrl}". Only http, https, and mailto links are allowed.`);
    }
    const domain = extractTemplateLinkDomain(rawUrl);
    if (domain) linkDomainSet.add(domain);
    return {
      id: safeString(l.id),
      folderId: typeof l.folderId === "string" ? l.folderId : null,
      title: safeString(l.title, rawUrl),
      url: rawUrl,
      ...(typeof l.notes === "string" && l.notes.trim() ? { notes: l.notes } : {}),
      tags: sanitizeTags(l.tags),
      order: safeOrder(l.order, idx),
      createdAt: nowMs,
      updatedAt: nowMs,
      syncStatus: "pending" as const,
    };
  });

  const noteFolders = safeArray<Record<string, unknown>>("noteFolders").map((f, idx) => ({
    id: safeString(f.id),
    parentFolderId: typeof f.parentFolderId === "string" ? f.parentFolderId : null,
    title: safeString(f.title, "Folder"),
    order: safeOrder(f.order, idx),
    createdAt: nowMs,
    updatedAt: nowMs,
    syncStatus: "pending" as const,
  }));

  const notes = safeArray<Record<string, unknown>>("notes").map((n) => ({
    id: safeString(n.id),
    folderId: typeof n.folderId === "string" ? n.folderId : null,
    title: safeString(n.title),
    body: safeString(n.body),
    tags: sanitizeTags(n.tags),
    createdAt: nowMs,
    updatedAt: nowMs,
    syncStatus: "pending" as const,
  }));

  const reminderFolders: TemplateReminderFolderEntry[] = Array.isArray(obj.reminderFolders)
    ? (obj.reminderFolders as Record<string, unknown>[]).map((f, idx) => ({
        id: safeString(f.id),
        parentFolderId: typeof f.parentFolderId === "string" ? f.parentFolderId : null,
        title: safeString(f.title, "Reminders"),
        order: safeOrder(f.order, idx),
      }))
    : [];

  const reminders: TemplateReminderEntry[] = Array.isArray(obj.reminders)
    ? (obj.reminders as Record<string, unknown>[]).map((r) => {
        const rec = sanitizeRecurrence(r.recurrence);
        const dayOffset =
          typeof r.dayOffset === "number" && Number.isFinite(r.dayOffset)
            ? Math.trunc(r.dayOffset)
            : 0;
        const timed = r.timed !== false;
        const hours =
          timed && typeof r.hours === "number" && Number.isInteger(r.hours) && r.hours >= 0 && r.hours <= 23
            ? r.hours
            : 0;
        const minutes =
          timed && typeof r.minutes === "number" && Number.isInteger(r.minutes) && r.minutes >= 0 && r.minutes <= 59
            ? r.minutes
            : 0;
        return {
          id: safeString(r.id),
          folderId: typeof r.folderId === "string" ? r.folderId : null,
          message: safeString(r.message),
          ...(typeof r.notes === "string" && r.notes.trim() ? { notes: r.notes } : {}),
          ...(typeof r.location === "string" && r.location.trim() ? { location: r.location } : {}),
          ...(typeof r.toneId === "string" && r.toneId.trim() ? { toneId: r.toneId } : {}),
          linkedEntityType:
            r.linkedEntityType === "task" || r.linkedEntityType === "note"
              ? r.linkedEntityType
              : null,
          linkedEntityId: typeof r.linkedEntityId === "string" ? r.linkedEntityId : null,
          timed,
          dayOffset,
          hours,
          minutes,
          ...(rec ? { recurrence: rec } : {}),
        };
      })
    : [];

  const mediaFiles = new Map<string, { entry: TemplateMediaManifestEntry; bytes: Uint8Array }>();
  const mediaManifest: TemplateMediaManifestEntry[] = [];
  const rawMedia = Array.isArray(obj.mediaItems) ? (obj.mediaItems as Record<string, unknown>[]) : [];

  for (const rawItem of rawMedia) {
    const id = safeString(rawItem.id);
    const fileName = safeString(rawItem.fileName, "file");
    const archivePath = safeString(rawItem.archivePath);
    if (!id || !archivePath || !archivePath.startsWith("media/")) {
      throw new Error(`Invalid media entry "${fileName}" in template.`);
    }
    const fileBytes = entries[archivePath];
    if (!fileBytes) {
      throw new Error(`Missing media bytes for "${fileName}" in template archive.`);
    }
    const check = validateTemplateMediaFile({
      mimeType: safeString(rawItem.mimeType),
      fileName,
      size: fileBytes.byteLength,
      bytes: fileBytes,
    });
    if (!check.ok) {
      throw new Error(`Rejected media "${fileName}": ${check.reason}`);
    }
    const entry: TemplateMediaManifestEntry = {
      id,
      title: safeString(rawItem.title, fileName),
      fileName,
      mimeType: check.mimeType,
      kind: check.kind,
      size: fileBytes.byteLength,
      durationSeconds:
        typeof rawItem.durationSeconds === "number" && Number.isFinite(rawItem.durationSeconds)
          ? rawItem.durationSeconds
          : null,
      tags: sanitizeTags(rawItem.tags),
      ...(typeof rawItem.notes === "string" && rawItem.notes.trim() ? { notes: rawItem.notes } : {}),
      archivePath,
    };
    mediaManifest.push(entry);
    mediaFiles.set(id, { entry, bytes: fileBytes });
  }

  const manifest: TemplateManifest = {
    metadata: {
      format: TEMPLATE_BUNDLE_FORMAT,
      version: TEMPLATE_BUNDLE_VERSION,
      exportedAt: typeof meta.exportedAt === "string" ? meta.exportedAt : new Date(nowMs).toISOString(),
      appName: "Panga",
    },
    workspace: {
      name: ws.name.trim().slice(0, 60),
    },
    data: {
      taskListFolders,
      taskLists,
      tasks,
      lists,
      listItems,
      linkFolders,
      links,
      noteFolders,
      notes,
    },
    reminders,
    reminderFolders,
    mediaItems: mediaManifest,
  };

  return {
    manifest,
    mediaFiles,
    totalBytes: rawBytes.byteLength,
    counts: {
      taskLists: taskLists.length,
      tasks: tasks.length,
      lists: lists.length,
      listItems: listItems.length,
      links: links.length,
      notes: notes.length,
      reminders: reminders.length,
      media: mediaManifest.length,
    },
    linkDomains: Array.from(linkDomainSet),
  };
}

function resolveStartDate(input?: Date | string): Date {
  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    const d = new Date(input.getTime());
    d.setHours(0, 0, 0, 0);
    return d;
  }
  if (typeof input === "string" && input.trim()) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(input.trim());
    if (m) {
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
    }
    const parsed = new Date(input);
    if (!Number.isNaN(parsed.getTime())) {
      parsed.setHours(0, 0, 0, 0);
      return parsed;
    }
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

export async function importTemplateZip(
  input: Uint8Array | ArrayBuffer | Blob,
  options: { startDate?: Date | string; targetName?: string } = {},
): Promise<WorkspaceInfo> {
  const inspected = await inspectTemplateZip(input);
  const { manifest, mediaFiles } = inspected;

  const desiredName = options.targetName?.trim() || manifest.workspace.name;
  const created = await createWorkspace(pickUniqueTopLevelWorkspaceName(desiredName), {
    parentWorkspaceId: null,
  });

  // Import only allow-listed content tables; keep secrets & extra tables out.
  await importDbState(manifest.data as unknown as Record<string, any[]>, { includeSecrets: false });
  await db.settings.put({ key: "appInitialized", value: true });

  // Save media blobs into cache + metadata with uploadStatus: "pending" and no Drive IDs.
  const nowMs = Date.now();
  for (const { entry, bytes } of mediaFiles.values()) {
    const copy = new Uint8Array(bytes);
    const blob = new Blob([copy], { type: entry.mimeType });
    const mediaItem: MediaItem = {
      id: entry.id,
      title: entry.title,
      fileName: entry.fileName,
      mimeType: entry.mimeType,
      kind: entry.kind,
      size: copy.byteLength,
      durationSeconds: entry.durationSeconds ?? null,
      driveFileId: null,
      driveUrl: null,
      driveRoute: `panga/media/${entry.fileName}`,
      uploadStatus: "pending",
      uploadError: null,
      tags: entry.tags,
      ...(entry.notes ? { notes: entry.notes } : {}),
      createdAt: nowMs,
      updatedAt: nowMs,
      syncStatus: "pending",
    };
    await db.mediaItems.put(mediaItem);
    await cacheMediaBlob(entry.id, blob, entry.mimeType);
  }

  // Recompute reminders cleanly relative to selected start date and assign fresh IDs.
  if (manifest.reminders.length > 0 || manifest.reminderFolders.length > 0) {
    const baseStart = resolveStartDate(options.startDate);
    const preparedReminders = manifest.reminders.map((r) => {
      const triggerDate = new Date(baseStart.getTime());
      triggerDate.setDate(triggerDate.getDate() + r.dayOffset);
      if (r.timed) {
        triggerDate.setHours(r.hours, r.minutes, 0, 0);
      } else {
        triggerDate.setHours(0, 0, 0, 0);
      }
      const triggerAt = triggerDate.getTime();

      const recurrence: ReminderRecurrence | null = r.recurrence
        ? {
            freq: r.recurrence.freq,
            interval: r.recurrence.interval,
            anchorAt: triggerAt,
            ...(r.recurrence.byWeekday ? { byWeekday: r.recurrence.byWeekday } : {}),
            ...(r.recurrence.byMonthDay ? { byMonthDay: r.recurrence.byMonthDay } : {}),
            ...(r.recurrence.count ? { count: r.recurrence.count } : {}),
          }
        : null;

      return {
        id: r.id,
        folderId: r.folderId,
        ...(r.toneId ? { toneId: r.toneId } : {}),
        linkedEntityType: r.linkedEntityType ?? null,
        linkedEntityId: r.linkedEntityId ?? null,
        message: r.message,
        triggerAt,
        status: "pending",
        timed: r.timed,
        ...(r.location ? { location: r.location } : {}),
        ...(r.notes ? { notes: r.notes } : {}),
        recurrence,
        occurrencesDone: 0,
        lastAlertedAt: null,
        source: "manual",
        createdAt: nowMs,
        updatedAt: nowMs,
        syncStatus: "pending",
      };
    });

    const preparedFolders = manifest.reminderFolders.map((f) => ({
      ...f,
      createdAt: nowMs,
      updatedAt: nowMs,
      syncStatus: "pending",
    }));

    await remapAndSaveWorkspaceReminders({
      workspaceId: created.id,
      reminderFolders: preparedFolders,
      reminders: preparedReminders,
    });
  }

  notifyLocalDataMutated();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }
  return created;
}

// src/data/historyCore.ts
// Zero-cycle core for unified Dexie undo/redo, deletion tombstones, and deferred Drive media cleanup.
// Imported by db.ts, accountDb.ts, snapshot.ts, and googleDriveSync.ts without creating circular imports.

import type Dexie from "dexie";
import type { WorkspaceInfo } from "./workspaceState";

export const MAX_HISTORY_ENTRIES = 50;
export const TOMBSTONE_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
export const DEFAULT_DEFERRED_DRIVE_DELETE_MS = 30_000;

export const TRACKED_WORKSPACE_TABLES = new Set([
  "taskListFolders",
  "taskLists",
  "tasks",
  "noteFolders",
  "notes",
  "linkFolders",
  "links",
  "lists",
  "listItems",
  "resources",
  "mediaItems",
  "thoughts",
  "trainOfThought",
  "vocabEntries",
  "offendedEntries",
]);

export const TRACKED_ACCOUNT_TABLES = new Set([
  "reminders",
  "reminderFolders",
  "greengoProblems",
  "susCases",
]);

/** Tables mirrored to Supabase sync_records (keeps caches/drafts/logs/blobs on device). */
export const TRACKED_CLOUD_WORKSPACE_TABLES = new Set([
  ...TRACKED_WORKSPACE_TABLES,
  "projects",
  "docEntries",
  "milestones",
  "issues",
  "contacts",
  "calendarEvents",
  "scheduleItems",
  "insights",
]);

export const TRACKED_CLOUD_ACCOUNT_TABLES = new Set([
  ...TRACKED_ACCOUNT_TABLES,
  "offendedEntries",
]);

export const EXCLUDED_HISTORY_TABLES = new Set([
  "activityLog",
  "drafts",
  "settings",
  "mediaBlobs",
  "pdfDocs",
  "conversations",
  "messages",
  "dailyInsights",
  "dictionaryCache",
]);

export type HistoryScope = "workspace" | "account";

export interface DexieRowMutation {
  kind: "row";
  scope: HistoryScope;
  workspaceId: string | null;
  table: string;
  primaryKey: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  deferredDriveDeleteId?: string;
}

export interface WorkspaceDeleteSnapshot {
  workspace: WorkspaceInfo;
  data: Record<string, unknown[]>;
  wasActive: boolean;
}

export interface WorkspaceDeleteMutation {
  kind: "workspace_delete";
  workspaces: WorkspaceDeleteSnapshot[];
  previousActiveWorkspaceId: string;
}

export type HistoryMutation = DexieRowMutation | WorkspaceDeleteMutation;

export interface HistoryEntry {
  id: number;
  label: string;
  timestamp: number;
  mutations: HistoryMutation[];
}

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  undoCount: number;
  redoCount: number;
  busy: boolean;
}

export interface HistoryReplayer {
  applyRowMutation(mutation: DexieRowMutation, direction: "undo" | "redo"): Promise<void>;
  applyWorkspaceDelete(mutation: WorkspaceDeleteMutation, direction: "undo" | "redo"): Promise<void>;
}

const TOMBSTONE_STORAGE_KEY = "panga_sync_tombstones_v1";

let nextEntryId = 1;
let undoStack: HistoryEntry[] = [];
let redoStack: HistoryEntry[] = [];
let suppressDepth = 0;
let groupDepth = 0;
let currentGroupLabel: string | null = null;
let pendingMutations: HistoryMutation[] = [];
let autoFlushScheduled = false;
let busy = false;
let replayer: HistoryReplayer | null = null;
export interface CloudMutationEvent {
  scope: HistoryScope;
  workspaceId: string | null;
  table: string;
  primaryKey: string;
  op: "upsert" | "delete";
  data: Record<string, unknown> | null;
  timestamp: number;
}

const listeners = new Set<() => void>();
const cloudMutationListeners = new Set<(event: CloudMutationEvent) => void>();
let cloudSyncSuppressDepth = 0;

interface DeferredDeleteJob {
  id: string;
  timer: ReturnType<typeof setTimeout> | null;
  delayMs: number;
  execute: () => Promise<void> | void;
  executed: boolean;
  cancelled: boolean;
}

const deferredJobs = new Map<string, DeferredDeleteJob>();
let deferredSeq = 1;
let deferredDelayOverrideMs: number | null = null;

function cloneRecord<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== "object") return val;
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(val);
    } catch {
      // Fall back to JSON clone
    }
  }
  return JSON.parse(JSON.stringify(val)) as T;
}

function emitHistoryChange(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Listener errors should not break history state updates.
    }
  }
}

export function registerHistoryReplayer(impl: HistoryReplayer): void {
  replayer = impl;
}

export function isHistorySuppressed(): boolean {
  return suppressDepth > 0;
}

export function isCloudSyncSuppressed(): boolean {
  return cloudSyncSuppressDepth > 0;
}

export async function withoutCloudSync<T>(fn: () => Promise<T> | T): Promise<T> {
  cloudSyncSuppressDepth++;
  try {
    return await fn();
  } finally {
    cloudSyncSuppressDepth = Math.max(0, cloudSyncSuppressDepth - 1);
  }
}

export function subscribeDexieMutations(listener: (event: CloudMutationEvent) => void): () => void {
  cloudMutationListeners.add(listener);
  return () => {
    cloudMutationListeners.delete(listener);
  };
}

function emitCloudMutation(event: CloudMutationEvent): void {
  if (cloudSyncSuppressDepth > 0 || cloudMutationListeners.size === 0) return;
  for (const listener of cloudMutationListeners) {
    try {
      listener(event);
    } catch {
      // Cloud sync listener errors must never break local Dexie writes.
    }
  }
}

export function getHistoryState(): HistoryState {
  const topUndo = undoStack.length > 0 ? undoStack[undoStack.length - 1] : null;
  const topRedo = redoStack.length > 0 ? redoStack[redoStack.length - 1] : null;
  return {
    canUndo: undoStack.length > 0 && !busy,
    canRedo: redoStack.length > 0 && !busy,
    undoLabel: topUndo ? topUndo.label : null,
    redoLabel: topRedo ? topRedo.label : null,
    undoCount: undoStack.length,
    redoCount: redoStack.length,
    busy,
  };
}

export function subscribeHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearHistory(): void {
  undoStack = [];
  redoStack = [];
  pendingMutations = [];
  currentGroupLabel = null;
  autoFlushScheduled = false;
  emitHistoryChange();
}

export function tombstoneKey(scope: HistoryScope, workspaceId: string | null, table: string, id: string): string {
  return `${scope}:${workspaceId ?? "account"}:${table}:${id}`;
}

function readTombstonesRaw(): Record<string, number> {
  if (typeof window === "undefined" || !window.localStorage) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(TOMBSTONE_STORAGE_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    const cutoff = Date.now() - TOMBSTONE_MAX_AGE_MS;
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v >= cutoff) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeTombstonesRaw(map: Record<string, number>): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(TOMBSTONE_STORAGE_KEY);
    } else {
      localStorage.setItem(TOMBSTONE_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota issues for tombstones
  }
}

export function getTombstones(): Record<string, number> {
  return readTombstonesRaw();
}

export function setTombstones(map: Record<string, number>): void {
  const cutoff = Date.now() - TOMBSTONE_MAX_AGE_MS;
  const cleaned: Record<string, number> = {};
  for (const [k, v] of Object.entries(map)) {
    if (typeof v === "number" && Number.isFinite(v) && v >= cutoff) {
      cleaned[k] = v;
    }
  }
  writeTombstonesRaw(cleaned);
}

export function recordTombstone(
  scope: HistoryScope,
  workspaceId: string | null,
  table: string,
  id: string,
  deletedAt = Date.now()
): void {
  const map = readTombstonesRaw();
  const key = tombstoneKey(scope, workspaceId, table, id);
  const prev = map[key] ?? 0;
  if (deletedAt >= prev) {
    map[key] = deletedAt;
    writeTombstonesRaw(map);
  }
}

export function removeTombstone(
  scope: HistoryScope,
  workspaceId: string | null,
  table: string,
  id: string
): void {
  const map = readTombstonesRaw();
  const key = tombstoneKey(scope, workspaceId, table, id);
  if (key in map) {
    delete map[key];
    writeTombstonesRaw(map);
  }
}

export function clearAllTombstones(): void {
  writeTombstonesRaw({});
}

export function setDeferredDriveDeleteDelayForTest(ms: number | null): void {
  deferredDelayOverrideMs = ms;
}

export function registerDeferredDriveDelete(
  execute: () => Promise<void> | void,
  delayMs = DEFAULT_DEFERRED_DRIVE_DELETE_MS
): string {
  const id = `drive_del_${deferredSeq++}`;
  const effectiveDelay = deferredDelayOverrideMs ?? delayMs;
  const job: DeferredDeleteJob = {
    id,
    timer: null,
    delayMs: effectiveDelay,
    execute,
    executed: false,
    cancelled: false,
  };
  job.timer = setTimeout(() => {
    job.timer = null;
    if (job.cancelled || job.executed) return;
    job.executed = true;
    void Promise.resolve(job.execute()).catch(() => {});
  }, effectiveDelay);
  deferredJobs.set(id, job);

  // Attach to the most recent pending delete mutation for mediaItems if one exists
  for (let i = pendingMutations.length - 1; i >= 0; i--) {
    const m = pendingMutations[i];
    if (m.kind === "row" && m.table === "mediaItems" && m.after === null && !m.deferredDriveDeleteId) {
      m.deferredDriveDeleteId = id;
      break;
    }
  }
  return id;
}

export function cancelDeferredDriveDelete(id: string): boolean {
  const job = deferredJobs.get(id);
  if (!job) return false;
  job.cancelled = true;
  if (job.timer !== null) {
    clearTimeout(job.timer);
    job.timer = null;
  }
  return true;
}

function rescheduleDeferredDriveDelete(id: string): void {
  const job = deferredJobs.get(id);
  if (!job || job.executed) return;
  job.cancelled = false;
  if (job.timer !== null) clearTimeout(job.timer);
  job.timer = setTimeout(() => {
    job.timer = null;
    if (job.cancelled || job.executed) return;
    job.executed = true;
    void Promise.resolve(job.execute()).catch(() => {});
  }, job.delayMs);
}

export function clearAllDeferredDriveDeletes(): void {
  for (const job of deferredJobs.values()) {
    job.cancelled = true;
    if (job.timer !== null) clearTimeout(job.timer);
  }
  deferredJobs.clear();
}

function defaultLabelForMutations(mutations: HistoryMutation[]): string {
  if (mutations.length === 0) return "change";
  const first = mutations[0];
  if (first.kind === "workspace_delete") {
    return first.workspaces.length === 1
      ? `delete workspace "${first.workspaces[0].workspace.name}"`
      : `delete ${first.workspaces.length} workspaces`;
  }
  const tableLabelMap: Record<string, string> = {
    tasks: "task",
    taskLists: "task list",
    taskListFolders: "task folder",
    notes: "note",
    noteFolders: "note folder",
    links: "link",
    linkFolders: "link folder",
    lists: "list",
    listItems: "list item",
    resources: "clip",
    mediaItems: "media item",
    thoughts: "thought",
    trainOfThought: "thought",
    vocabEntries: "vocabulary word",
    offendedEntries: "entry",
    reminders: "reminder",
    reminderFolders: "reminder folder",
    greengoProblems: "problem",
    susCases: "case",
  };
  const noun = tableLabelMap[first.table] ?? first.table;
  const verb = first.before === null ? "add" : first.after === null ? "delete" : "edit";
  if (mutations.length > 1) {
    return `${verb} ${mutations.length} items`;
  }
  return `${verb} ${noun}`;
}

function commitPendingGroup(explicitLabel?: string | null): void {
  if (pendingMutations.length === 0) {
    currentGroupLabel = null;
    autoFlushScheduled = false;
    return;
  }
  const mutations = pendingMutations;
  pendingMutations = [];
  const label = (explicitLabel ?? currentGroupLabel ?? defaultLabelForMutations(mutations)).trim();
  currentGroupLabel = null;
  autoFlushScheduled = false;

  undoStack.push({
    id: nextEntryId++,
    label: label || "change",
    timestamp: Date.now(),
    mutations,
  });
  if (undoStack.length > MAX_HISTORY_ENTRIES) {
    undoStack = undoStack.slice(undoStack.length - MAX_HISTORY_ENTRIES);
  }
  // Recording a new action always clears the redo stack
  redoStack = [];
  emitHistoryChange();
}

function scheduleAutoFlush(): void {
  if (groupDepth > 0 || autoFlushScheduled) return;
  autoFlushScheduled = true;
  queueMicrotask(() => {
    if (groupDepth === 0 && pendingMutations.length > 0) {
      commitPendingGroup();
    } else {
      autoFlushScheduled = false;
    }
  });
}

export function flushPendingHistory(): void {
  if (groupDepth === 0 && pendingMutations.length > 0) {
    commitPendingGroup();
  }
}

export function recordHistoryMutation(mutation: HistoryMutation): void {
  if (suppressDepth > 0) return;
  pendingMutations.push(mutation);
  scheduleAutoFlush();
}

export async function withoutHistory<T>(fn: () => Promise<T> | T): Promise<T> {
  suppressDepth++;
  try {
    return await fn();
  } finally {
    suppressDepth = Math.max(0, suppressDepth - 1);
  }
}

export async function withHistory<T>(label: string, fn: () => Promise<T> | T): Promise<T> {
  if (suppressDepth > 0) {
    return await fn();
  }
  const isOuter = groupDepth === 0;
  if (isOuter && pendingMutations.length > 0) {
    commitPendingGroup();
  }
  groupDepth++;
  if (isOuter || !currentGroupLabel) {
    currentGroupLabel = label;
  }
  try {
    return await fn();
  } finally {
    groupDepth = Math.max(0, groupDepth - 1);
    if (groupDepth === 0) {
      commitPendingGroup(currentGroupLabel);
    }
  }
}

export async function undo(): Promise<{ ok: boolean; label: string | null }> {
  flushPendingHistory();
  if (busy || undoStack.length === 0 || !replayer) {
    return { ok: false, label: null };
  }
  const entry = undoStack.pop()!;
  busy = true;
  emitHistoryChange();
  try {
    await withoutHistory(async () => {
      for (let i = entry.mutations.length - 1; i >= 0; i--) {
        const m = entry.mutations[i];
        if (m.kind === "workspace_delete") {
          await replayer!.applyWorkspaceDelete(m, "undo");
        } else {
          if (m.deferredDriveDeleteId) {
            cancelDeferredDriveDelete(m.deferredDriveDeleteId);
          }
          await replayer!.applyRowMutation(m, "undo");
          if (m.after === null && m.before !== null) {
            removeTombstone(m.scope, m.workspaceId, m.table, m.primaryKey);
          } else if (m.before === null && m.after !== null) {
            recordTombstone(m.scope, m.workspaceId, m.table, m.primaryKey);
          }
        }
      }
    });
    redoStack.push(entry);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      window.dispatchEvent(new CustomEvent("panga-clips-updated"));
      window.dispatchEvent(new CustomEvent("panga-workspaces-updated"));
    }
    return { ok: true, label: entry.label };
  } finally {
    busy = false;
    emitHistoryChange();
  }
}

export async function redo(): Promise<{ ok: boolean; label: string | null }> {
  flushPendingHistory();
  if (busy || redoStack.length === 0 || !replayer) {
    return { ok: false, label: null };
  }
  const entry = redoStack.pop()!;
  busy = true;
  emitHistoryChange();
  try {
    await withoutHistory(async () => {
      for (let i = 0; i < entry.mutations.length; i++) {
        const m = entry.mutations[i];
        if (m.kind === "workspace_delete") {
          await replayer!.applyWorkspaceDelete(m, "redo");
        } else {
          if (m.deferredDriveDeleteId) {
            rescheduleDeferredDriveDelete(m.deferredDriveDeleteId);
          }
          await replayer!.applyRowMutation(m, "redo");
          if (m.after === null && m.before !== null) {
            recordTombstone(m.scope, m.workspaceId, m.table, m.primaryKey);
          } else if (m.before === null && m.after !== null) {
            removeTombstone(m.scope, m.workspaceId, m.table, m.primaryKey);
          }
        }
      }
    });
    undoStack.push(entry);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      window.dispatchEvent(new CustomEvent("panga-clips-updated"));
      window.dispatchEvent(new CustomEvent("panga-workspaces-updated"));
    }
    return { ok: true, label: entry.label };
  } finally {
    busy = false;
    emitHistoryChange();
  }
}

/**
 * Attach Dexie creating/updating/deleting hooks to tracked user-data tables
 * on a PangaDB (workspace) or AccountDB (account) instance.
 */
export function attachDexieHistoryHooks(
  dexieDb: Dexie,
  scope: HistoryScope,
  getWorkspaceId: () => string | null
): void {
  const allowed = scope === "workspace" ? TRACKED_WORKSPACE_TABLES : TRACKED_ACCOUNT_TABLES;
  const cloudAllowed = scope === "workspace" ? TRACKED_CLOUD_WORKSPACE_TABLES : TRACKED_CLOUD_ACCOUNT_TABLES;
  for (const table of dexieDb.tables) {
    const tableName = table.name;
    const trackHistory = allowed.has(tableName) && !EXCLUDED_HISTORY_TABLES.has(tableName);
    const trackCloud = cloudAllowed.has(tableName);
    if (!trackHistory && !trackCloud) continue;

    table.hook("creating", function (primKey, obj) {
      const wsId = getWorkspaceId();
      const key = String(primKey ?? (obj as Record<string, unknown>)?.id ?? "");
      if (!key) return;
      const shouldRecordHistory = trackHistory && !isHistorySuppressed();
      const shouldEmitCloud = trackCloud && !isCloudSyncSuppressed();
      if (!shouldRecordHistory && !shouldEmitCloud) return;
      const afterSnap = cloneRecord(obj as Record<string, unknown>);
      if (shouldRecordHistory) {
        removeTombstone(scope, wsId, tableName, key);
        recordHistoryMutation({
          kind: "row",
          scope,
          workspaceId: wsId,
          table: tableName,
          primaryKey: key,
          before: null,
          after: afterSnap,
        });
      }
      if (shouldEmitCloud) {
        emitCloudMutation({
          scope,
          workspaceId: wsId,
          table: tableName,
          primaryKey: key,
          op: "upsert",
          data: afterSnap,
          timestamp: Date.now(),
        });
      }
    });

    table.hook("updating", function (modifications, primKey, obj) {
      const wsId = getWorkspaceId();
      const key = String(primKey ?? (obj as Record<string, unknown>)?.id ?? "");
      if (!key) return;
      const shouldRecordHistory = trackHistory && !isHistorySuppressed();
      const shouldEmitCloud = trackCloud && !isCloudSyncSuppressed();
      if (!shouldRecordHistory && !shouldEmitCloud) return;
      const beforeSnap = cloneRecord(obj as Record<string, unknown>);
      const afterSnap = cloneRecord(obj as Record<string, unknown>);
      for (const [k, v] of Object.entries(modifications as Record<string, unknown>)) {
        if (v === undefined) {
          delete afterSnap[k];
        } else {
          afterSnap[k] = cloneRecord(v);
        }
      }
      if (shouldRecordHistory) {
        recordHistoryMutation({
          kind: "row",
          scope,
          workspaceId: wsId,
          table: tableName,
          primaryKey: key,
          before: beforeSnap,
          after: afterSnap,
        });
      }
      if (shouldEmitCloud) {
        emitCloudMutation({
          scope,
          workspaceId: wsId,
          table: tableName,
          primaryKey: key,
          op: "upsert",
          data: afterSnap,
          timestamp: Date.now(),
        });
      }
    });

    table.hook("deleting", function (primKey, obj) {
      const wsId = getWorkspaceId();
      const key = String(primKey ?? (obj as Record<string, unknown>)?.id ?? "");
      if (!key) return;
      const shouldRecordHistory = trackHistory && !isHistorySuppressed();
      const shouldEmitCloud = trackCloud && !isCloudSyncSuppressed();
      if (!shouldRecordHistory && !shouldEmitCloud) return;
      const beforeSnap = obj ? cloneRecord(obj as Record<string, unknown>) : null;
      if (shouldRecordHistory) {
        recordTombstone(scope, wsId, tableName, key);
        recordHistoryMutation({
          kind: "row",
          scope,
          workspaceId: wsId,
          table: tableName,
          primaryKey: key,
          before: beforeSnap,
          after: null,
        });
      }
      if (shouldEmitCloud) {
        emitCloudMutation({
          scope,
          workspaceId: wsId,
          table: tableName,
          primaryKey: key,
          op: "delete",
          data: null,
          timestamp: Date.now(),
        });
      }
    });
  }
}

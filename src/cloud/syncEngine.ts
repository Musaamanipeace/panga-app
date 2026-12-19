// src/cloud/syncEngine.ts
// Stage E Supabase autosync engine: local-first Dexie <-> Supabase sync_records mirror.
// Quiet 2s debounced pushes, immediate flush on blur/hide/online, pull on start/focus/online,
// Realtime postgres_changes subscription, per-record idle/editor deferral, conflict preservation,
// first-sign-in 3-way choice, offline queue persistence, and clean sign-out wipe.

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient, isCloudConfigured, signOutCloud } from "./client";
import {
  clearCloudUserState,
  createEmptyBaseline,
  getOrCreateCloudDeviceId,
  loadCloudBaseline,
  loadCloudConflicts,
  loadCloudQueue,
  saveCloudBaseline,
  saveCloudConflicts,
  saveCloudQueue,
} from "./syncStorage";
import {
  applySingleRemoteCloudRecord,
  clearSyncedLocalTablesForDownload,
  isRecordTooLargeForSync,
  readAllLocalSyncRecords,
  readLocalRecord,
  readSyncableAccountSettingsRecords,
  readWorkspacesMetadataRecord,
  recordsDataEqual,
  sanitizeSyncRecordData,
  wipeLocalUserDataOnSignOut,
} from "./syncDataAdapter";
import {
  ACCOUNT_WORKSPACE_ID,
  getRecordDisplayLabel,
  MAX_SYNC_ROW_BYTES,
  SETTINGS_TABLE_NAME,
  SYNC_PUSH_DEBOUNCE_MS,
  syncRecordKey,
  WORKSPACES_RECORD_ID,
  WORKSPACES_TABLE_NAME,
  type CloudFirstSignInPrompt,
  type CloudSyncBaseline,
  type CloudSyncConflict,
  type CloudSyncPhase,
  type CloudSyncQueueEntry,
  type CloudSyncRecordRow,
  type CloudSyncSnapshot,
  type CloudUserInfo,
  type ConflictResolutionChoice,
  type FirstSignInChoice,
} from "./syncTypes";
import {
  isCloudSyncSuppressed,
  subscribeDexieMutations,
  type CloudMutationEvent,
} from "../data/historyCore";
import { isUserBusy, whenIdle } from "../sync/userIdle";
import {
  holdPendingRemote,
  isRecordOpenInEditor,
  setPendingRemoteFlusher,
  type PendingRemoteRecord,
} from "../sync/openEditorHold";

const PUSH_BATCH_SIZE = 50;

export interface CloudSyncEngineDeps {
  getClient: () => SupabaseClient | null;
  isConfigured: () => boolean;
  signOut: () => Promise<{ error: unknown }>;
  isOnline: () => boolean;
  debounceMs?: number;
  now?: () => number;
}

const DEFAULT_DEPS: CloudSyncEngineDeps = {
  getClient: getSupabaseClient,
  isConfigured: isCloudConfigured,
  signOut: signOutCloud,
  isOnline: () => (typeof navigator !== "undefined" ? navigator.onLine : true),
  debounceMs: SYNC_PUSH_DEBOUNCE_MS,
  now: () => Date.now(),
};

function extractCloudUser(raw: { id: string; email?: string | null; user_metadata?: Record<string, unknown> } | null | undefined): CloudUserInfo | null {
  if (!raw || !raw.id) return null;
  const meta = raw.user_metadata ?? {};
  const displayName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    null;
  return {
    id: raw.id,
    email: typeof raw.email === "string" ? raw.email : null,
    displayName,
  };
}

function recordTimeMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function localRowUpdatedAtIso(data: Record<string, unknown> | null, fallbackIso: string): string {
  const val = data?.updatedAt;
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    return new Date(val).toISOString();
  }
  return fallbackIso;
}

function derivePhaseAndCopy(params: {
  configured: boolean;
  user: CloudUserInfo | null;
  online: boolean;
  syncing: boolean;
  pendingCount: number;
  conflictCount: number;
  error: string | null;
  firstSignInPrompt: CloudFirstSignInPrompt | null;
  deferredCount: number;
  oversizedSkipped: number;
  lastSyncedAt: string | null;
}): { phase: CloudSyncPhase; label: string; detail: string } {
  const {
    configured,
    user,
    online,
    syncing,
    pendingCount,
    conflictCount,
    error,
    firstSignInPrompt,
    deferredCount,
    oversizedSkipped,
    lastSyncedAt,
  } = params;

  if (!configured || !user) {
    return {
      phase: "local",
      label: "Local only",
      detail: configured
        ? "Saved on this device only. Sign in to sync across devices."
        : "Saved on this device only. Cloud sync is not configured.",
    };
  }

  if (firstSignInPrompt) {
    return {
      phase: "pending",
      label: "Choose sync",
      detail: "Choose whether to upload this device's data, download the cloud copy, or merge both.",
    };
  }

  if (conflictCount > 0) {
    return {
      phase: "conflict",
      label: conflictCount === 1 ? "1 conflict" : `${conflictCount} conflicts`,
      detail: "Both this device and another device changed the same item. Tap to review and keep what you want.",
    };
  }

  if (!online) {
    return {
      phase: "offline",
      label: "Sync offline",
      detail:
        pendingCount > 0
          ? `Offline. ${pendingCount} change${pendingCount === 1 ? "" : "s"} queued to sync when back online.`
          : "Offline. Changes stay saved on this device until reconnected.",
    };
  }

  if (syncing) {
    return {
      phase: "syncing",
      label: "Syncing…",
      detail: "Syncing changes with Supabase.",
    };
  }

  if (error) {
    return {
      phase: "error",
      label: "Sync error",
      detail: error,
    };
  }

  if (deferredCount > 0) {
    return {
      phase: "pending",
      label: "Update ready",
      detail: "Waiting for a pause to apply incoming cloud updates.",
    };
  }

  if (pendingCount > 0) {
    return {
      phase: "pending",
      label: "Pending sync",
      detail: `${pendingCount} change${pendingCount === 1 ? "" : "s"} waiting to upload.`,
    };
  }

  const sizeNote =
    oversizedSkipped > 0
      ? ` (${oversizedSkipped} large item${oversizedSkipped === 1 ? "" : "s"} > 256 KB kept on device/Drive.)`
      : "";

  return {
    phase: "synced",
    label: "Synced",
    detail: lastSyncedAt
      ? `Synced ${new Date(lastSyncedAt).toLocaleString()}${sizeNote}`
      : `Up to date${sizeNote}`,
  };
}

export class CloudSyncEngine {
  private deps: CloudSyncEngineDeps;
  private listeners = new Set<() => void>();
  private user: CloudUserInfo | null = null;
  private authReady = false;
  private queue: Record<string, CloudSyncQueueEntry> = {};
  private baseline: CloudSyncBaseline = createEmptyBaseline();
  private conflicts: CloudSyncConflict[] = [];
  private firstSignInPrompt: CloudFirstSignInPrompt | null = null;
  private deferredRemote = new Map<string, CloudSyncRecordRow>();
  private oversizedSkipped = 0;
  private syncing = false;
  private busy = false;
  private error: string | null = null;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private channel: RealtimeChannel | null = null;
  private authUnsub: (() => void) | null = null;
  private dexieUnsub: (() => void) | null = null;
  private windowListenersBound = false;
  private started = false;
  private startCount = 0;
  private flushInFlight: Promise<boolean> | null = null;
  private pullInFlight: Promise<boolean> | null = null;
  private idleAbort: AbortController | null = null;
  private deviceId = "device-memory";
  private authGeneration = 0;

  constructor(deps: Partial<CloudSyncEngineDeps> = {}) {
    this.deps = { ...DEFAULT_DEPS, ...deps };
    this.deviceId = getOrCreateCloudDeviceId();
  }

  private nowIso(): string {
    return new Date((this.deps.now ?? Date.now)()).toISOString();
  }

  private debounceMs(): number {
    return this.deps.debounceMs ?? SYNC_PUSH_DEBOUNCE_MS;
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Keep listener notifications resilient
      }
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("panga-cloud-sync-updated"));
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): CloudSyncSnapshot {
    const configured = this.deps.isConfigured();
    const online = this.deps.isOnline();
    const pendingCount = Object.keys(this.queue).length;
    const { phase, label, detail } = derivePhaseAndCopy({
      configured,
      user: this.user,
      online,
      syncing: this.syncing,
      pendingCount,
      conflictCount: this.conflicts.length,
      error: this.error,
      firstSignInPrompt: this.firstSignInPrompt,
      deferredCount: this.deferredRemote.size,
      oversizedSkipped: this.oversizedSkipped,
      lastSyncedAt: this.baseline.lastSyncedAt,
    });

    return {
      configured,
      user: this.user,
      authReady: this.authReady,
      phase,
      label,
      detail,
      online,
      pendingCount,
      deferredCount: this.deferredRemote.size,
      oversizedSkipped: this.oversizedSkipped,
      lastSyncedAt: this.baseline.lastSyncedAt,
      error: this.error,
      conflicts: [...this.conflicts],
      firstSignInPrompt: this.firstSignInPrompt ? { ...this.firstSignInPrompt } : null,
      busy: this.busy,
    };
  }

  /** Starts watching Supabase auth, Dexie mutations, network, focus, and visibility. */
  start(): void {
    this.startCount++;
    if (this.started) return;
    this.started = true;
    this.deviceId = getOrCreateCloudDeviceId();

    this.dexieUnsub = subscribeDexieMutations((event) => this.handleDexieMutation(event));
    this.bindWindowListeners();
    setPendingRemoteFlusher((entries) => this.flushHeldEditorEntries(entries));

    const client = this.deps.getClient();
    if (!client) {
      this.authReady = true;
      this.emit();
      return;
    }

    const { data: authSub } = client.auth.onAuthStateChange((_event, session) => {
      const nextUser = extractCloudUser(session?.user ?? null);
      void this.handleAuthUserChange(nextUser);
    });
    this.authUnsub = () => authSub.subscription.unsubscribe();

    const genAtStart = this.authGeneration;
    void client.auth
      .getSession()
      .then(({ data }) => {
        if (this.authGeneration !== genAtStart) return;
        const nextUser = extractCloudUser(data.session?.user ?? null);
        return this.handleAuthUserChange(nextUser);
      })
      .catch(() => {
        if (this.authGeneration !== genAtStart) return;
        this.authReady = true;
        this.emit();
      });
  }

  stop(): void {
    if (this.startCount > 0) this.startCount--;
    if (!this.started || this.startCount > 0) return;
    this.started = false;
    this.clearPushTimer();
    this.teardownChannel();
    this.idleAbort?.abort();
    this.idleAbort = null;
    this.authUnsub?.();
    this.authUnsub = null;
    this.dexieUnsub?.();
    this.dexieUnsub = null;
    this.unbindWindowListeners();
    setPendingRemoteFlusher(null);
  }

  /** Directly activates a signed-in user (also used in tests with an injected SupabaseClient). */
  async handleAuthUserChange(nextUser: CloudUserInfo | null): Promise<void> {
    this.authGeneration++;
    const prevId = this.user?.id ?? null;
    const nextId = nextUser?.id ?? null;
    this.authReady = true;

    if (prevId === nextId) {
      this.user = nextUser;
      this.emit();
      return;
    }

    this.clearPushTimer();
    this.teardownChannel();
    this.deferredRemote.clear();
    this.error = null;
    this.firstSignInPrompt = null;
    this.oversizedSkipped = 0;

    if (!nextUser) {
      this.user = null;
      this.queue = {};
      this.baseline = createEmptyBaseline();
      this.conflicts = [];
      this.emit();
      return;
    }

    this.user = nextUser;
    this.queue = loadCloudQueue(nextUser.id);
    this.baseline = loadCloudBaseline(nextUser.id);
    this.conflicts = loadCloudConflicts(nextUser.id);
    this.emit();

    await this.checkFirstSignInOrStartSync();
  }

  private async checkFirstSignInOrStartSync(): Promise<void> {
    const user = this.user;
    const client = this.deps.getClient();
    if (!user || !client) return;

    if (!this.baseline.initialized) {
      if (!this.deps.isOnline()) {
        this.emit();
        return;
      }
      this.syncing = true;
      this.emit();
      try {
        const [{ records: localRecords }, remoteRes] = await Promise.all([
          readAllLocalSyncRecords(),
          client
            .from("sync_records")
            .select("workspace_id, table_name, record_id", { count: "exact", head: true })
            .eq("user_id", user.id),
        ]);

        // Exclude synthetic default "theme" & empty Main workspace list from counting as user data.
        const meaningfulLocal = localRecords.filter((r) => {
          if (r.tableName === SETTINGS_TABLE_NAME && r.recordId === "theme") return false;
          if (r.tableName === WORKSPACES_TABLE_NAME) {
            const list = Array.isArray(r.data.workspaces) ? r.data.workspaces : [];
            return list.length > 1;
          }
          return true;
        });

        if (remoteRes.error) {
          this.error = remoteRes.error.message || "Could not inspect cloud sync state.";
          this.syncing = false;
          this.emit();
          return;
        }

        const remoteCount = remoteRes.count ?? 0;
        const localCount = meaningfulLocal.length;

        if (localCount === 0 && remoteCount === 0) {
          this.baseline.initialized = true;
          this.baseline.lastPulledAt = this.nowIso();
          this.baseline.lastSyncedAt = this.nowIso();
          saveCloudBaseline(user.id, this.baseline);
          this.firstSignInPrompt = null;
          this.subscribeRealtime();
          this.syncing = false;
          this.emit();
          return;
        }

        this.firstSignInPrompt = {
          hasLocal: localCount > 0,
          localCount,
          hasRemote: remoteCount > 0,
          remoteCount,
        };
        this.syncing = false;
        this.emit();
        return;
      } catch (err) {
        this.error = err instanceof Error ? err.message : "Could not check cloud data.";
        this.syncing = false;
        this.emit();
        return;
      }
    }

    this.subscribeRealtime();
    if (this.deps.isOnline()) {
      await this.syncNow();
    }
  }

  /** Resolves the mandatory first-sign-in prompt (never overwrites silently). */
  async applyFirstSignInChoice(choice: FirstSignInChoice): Promise<{ ok: boolean; error?: string }> {
    const user = this.user;
    const client = this.deps.getClient();
    if (!user || !client) return { ok: false, error: "Not signed in." };
    if (!this.deps.isOnline()) return { ok: false, error: "Connect to the internet first." };

    this.busy = true;
    this.syncing = true;
    this.error = null;
    this.emit();

    try {
      if (choice === "upload") {
        const { records, oversizedSkipped } = await readAllLocalSyncRecords();
        this.oversizedSkipped = oversizedSkipped;
        this.queue = {};
        for (const r of records) {
          const key = syncRecordKey(r.workspaceId, r.tableName, r.recordId);
          this.queue[key] = {
            workspaceId: r.workspaceId,
            tableName: r.tableName,
            recordId: r.recordId,
            data: r.data,
            deleted: false,
            updatedAt: r.updatedAt,
            baseUpdatedAt: this.baseline.recordUpdatedAt[key] ?? null,
          };
        }
        saveCloudQueue(user.id, this.queue);
        const pushed = await this.flushPushQueueInternal();
        if (!pushed) {
          return { ok: false, error: this.error ?? "Upload failed." };
        }
      } else if (choice === "download") {
        const remoteRows = await this.fetchAllRemoteRows(client, user.id);
        await clearSyncedLocalTablesForDownload();
        this.queue = {};
        this.conflicts = [];
        saveCloudQueue(user.id, this.queue);
        saveCloudConflicts(user.id, this.conflicts);

        const nextRecordTimes: Record<string, string> = {};
        for (const row of remoteRows) {
          const key = syncRecordKey(row.workspace_id, row.table_name, row.record_id);
          await applySingleRemoteCloudRecord({
            workspaceId: row.workspace_id,
            tableName: row.table_name,
            recordId: row.record_id,
            data: row.data,
            deleted: row.deleted,
          });
          nextRecordTimes[key] = row.updated_at;
        }
        this.baseline.recordUpdatedAt = nextRecordTimes;
        this.baseline.lastPulledAt = this.nowIso();
        this.baseline.lastSyncedAt = this.nowIso();
      } else {
        // Merge both: pull remote records with conflict preservation, push local-only/newer rows.
        const remoteRows = await this.fetchAllRemoteRows(client, user.id);
        const { records: localRecords, oversizedSkipped } = await readAllLocalSyncRecords();
        this.oversizedSkipped = oversizedSkipped;

        const remoteMap = new Map<string, CloudSyncRecordRow>();
        for (const row of remoteRows) {
          remoteMap.set(syncRecordKey(row.workspace_id, row.table_name, row.record_id), row);
        }

        const localMap = new Map(
          localRecords.map((r) => [syncRecordKey(r.workspaceId, r.tableName, r.recordId), r]),
        );

        const newConflicts: CloudSyncConflict[] = [];
        const nextQueue: Record<string, CloudSyncQueueEntry> = {};

        for (const [key, remote] of remoteMap.entries()) {
          const local = localMap.get(key);
          if (!local) {
            await applySingleRemoteCloudRecord({
              workspaceId: remote.workspace_id,
              tableName: remote.table_name,
              recordId: remote.record_id,
              data: remote.data,
              deleted: remote.deleted,
            });
            this.baseline.recordUpdatedAt[key] = remote.updated_at;
            continue;
          }

          if (remote.deleted) {
            newConflicts.push({
              id: `conf_${key}_${Date.now()}`,
              workspaceId: remote.workspace_id,
              tableName: remote.table_name,
              recordId: remote.record_id,
              label: getRecordDisplayLabel(remote.table_name, remote.record_id, local.data),
              localData: local.data,
              localDeleted: false,
              localUpdatedAt: local.updatedAt,
              remoteData: null,
              remoteDeleted: true,
              remoteUpdatedAt: remote.updated_at,
            });
            continue;
          }

          if (recordsDataEqual(local.data, remote.data)) {
            this.baseline.recordUpdatedAt[key] = remote.updated_at;
            continue;
          }

          // Both exist with different content — keep BOTH in a conflict for explicit user choice.
          newConflicts.push({
            id: `conf_${key}_${Date.now()}`,
            workspaceId: remote.workspace_id,
            tableName: remote.table_name,
            recordId: remote.record_id,
            label: getRecordDisplayLabel(remote.table_name, remote.record_id, local.data ?? remote.data),
            localData: local.data,
            localDeleted: false,
            localUpdatedAt: local.updatedAt,
            remoteData: remote.data,
            remoteDeleted: false,
            remoteUpdatedAt: remote.updated_at,
          });
        }

        for (const [key, local] of localMap.entries()) {
          if (remoteMap.has(key)) continue;
          nextQueue[key] = {
            workspaceId: local.workspaceId,
            tableName: local.tableName,
            recordId: local.recordId,
            data: local.data,
            deleted: false,
            updatedAt: local.updatedAt,
            baseUpdatedAt: null,
          };
        }

        this.conflicts = newConflicts;
        saveCloudConflicts(user.id, this.conflicts);
        this.queue = nextQueue;
        saveCloudQueue(user.id, this.queue);

        if (Object.keys(this.queue).length > 0) {
          await this.flushPushQueueInternal();
        }
        this.baseline.lastPulledAt = this.nowIso();
        this.baseline.lastSyncedAt = this.nowIso();
      }

      this.baseline.initialized = true;
      saveCloudBaseline(user.id, this.baseline);
      this.firstSignInPrompt = null;
      this.subscribeRealtime();
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not complete initial cloud sync.";
      this.error = msg;
      return { ok: false, error: msg };
    } finally {
      this.busy = false;
      this.syncing = false;
      this.emit();
    }
  }

  private async fetchAllRemoteRows(client: SupabaseClient, userId: string): Promise<CloudSyncRecordRow[]> {
    const out: CloudSyncRecordRow[] = [];
    const pageSize = 500;
    let from = 0;

    while (true) {
      const { data, error } = await client
        .from("sync_records")
        .select("user_id, workspace_id, table_name, record_id, data, deleted, updated_at, device_id")
        .eq("user_id", userId)
        .order("updated_at", { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) throw new Error(error.message || "Failed to fetch cloud records.");
      const rows = (data ?? []) as CloudSyncRecordRow[];
      out.push(...rows);
      if (rows.length < pageSize) break;
      from += pageSize;
    }

    return out;
  }

  private handleDexieMutation(event: CloudMutationEvent): void {
    if (!this.user) return;
    const workspaceId =
      event.scope === "account" ? ACCOUNT_WORKSPACE_ID : event.workspaceId ?? "main";
    const sanitized = sanitizeSyncRecordData(event.table, event.primaryKey, event.data);
    if (!sanitized.allowed) return;

    if (event.op === "upsert" && sanitized.data && isRecordTooLargeForSync(sanitized.data)) {
      this.oversizedSkipped++;
      this.emit();
      return;
    }

    this.enqueueRecord({
      workspaceId,
      tableName: event.table,
      recordId: event.primaryKey,
      data: event.op === "delete" ? null : sanitized.data,
      deleted: event.op === "delete",
      updatedAt: new Date(event.timestamp).toISOString(),
    });
  }

  /** Enqueues a non-secret account setting change (called from window event listeners). */
  enqueueAccountSettingsSnapshot(): void {
    if (!this.user || isCloudSyncSuppressed()) return;
    const items = readSyncableAccountSettingsRecords();
    for (const item of items) {
      if (isRecordTooLargeForSync(item.data)) continue;
      this.enqueueRecord({
        workspaceId: item.workspaceId,
        tableName: item.tableName,
        recordId: item.recordId,
        data: item.data,
        deleted: false,
        updatedAt: item.updatedAt,
      });
    }
  }

  enqueueWorkspacesMetadata(): void {
    if (!this.user || isCloudSyncSuppressed()) return;
    const meta = readWorkspacesMetadataRecord();
    if (isRecordTooLargeForSync(meta.data)) return;
    this.enqueueRecord({
      workspaceId: meta.workspaceId,
      tableName: meta.tableName,
      recordId: meta.recordId,
      data: meta.data,
      deleted: false,
      updatedAt: meta.updatedAt,
    });
  }

  private enqueueRecord(params: {
    workspaceId: string;
    tableName: string;
    recordId: string;
    data: Record<string, unknown> | null;
    deleted: boolean;
    updatedAt: string;
  }): void {
    if (!this.user) return;
    const key = syncRecordKey(params.workspaceId, params.tableName, params.recordId);
    const existing = this.queue[key];
    this.queue[key] = {
      workspaceId: params.workspaceId,
      tableName: params.tableName,
      recordId: params.recordId,
      data: params.data,
      deleted: params.deleted,
      updatedAt: params.updatedAt,
      baseUpdatedAt: existing ? existing.baseUpdatedAt : this.baseline.recordUpdatedAt[key] ?? null,
    };
    saveCloudQueue(this.user.id, this.queue);
    this.error = null;
    this.schedulePush();
    this.emit();
  }

  private clearPushTimer(): void {
    if (this.pushTimer !== null) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
  }

  private schedulePush(): void {
    this.clearPushTimer();
    if (!this.user || !this.baseline.initialized || !this.deps.isOnline()) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      void this.flushPushQueue();
    }, this.debounceMs());
  }

  async flushPushQueue(): Promise<boolean> {
    this.clearPushTimer();
    if (!this.user || !this.baseline.initialized || !this.deps.isOnline()) return false;
    if (this.firstSignInPrompt) return false;
    if (this.flushInFlight) return this.flushInFlight;

    const run = this.flushPushQueueInternal().finally(() => {
      this.flushInFlight = null;
    });
    this.flushInFlight = run;
    return run;
  }

  private async flushPushQueueInternal(): Promise<boolean> {
    const user = this.user;
    const client = this.deps.getClient();
    if (!user || !client) return false;
    const entries = Object.entries(this.queue);
    if (entries.length === 0) return true;

    this.syncing = true;
    this.error = null;
    this.emit();

    let allOk = true;
    try {
      for (let i = 0; i < entries.length; i += PUSH_BATCH_SIZE) {
        const chunk = entries.slice(i, i + PUSH_BATCH_SIZE);
        const rowsToUpsert: CloudSyncRecordRow[] = [];
        const sentKeys: Array<{ key: string; updatedAt: string }> = [];

        for (const [key, entry] of chunk) {
          const sanitized = sanitizeSyncRecordData(entry.tableName, entry.recordId, entry.data);
          if (!sanitized.allowed) {
            delete this.queue[key];
            continue;
          }
          if (!entry.deleted && sanitized.data && isRecordTooLargeForSync(sanitized.data)) {
            this.oversizedSkipped++;
            delete this.queue[key];
            continue;
          }
          rowsToUpsert.push({
            user_id: user.id,
            workspace_id: entry.workspaceId,
            table_name: entry.tableName,
            record_id: entry.recordId,
            data: entry.deleted ? null : sanitized.data,
            deleted: entry.deleted,
            updated_at: entry.updatedAt,
            device_id: this.deviceId,
          });
          sentKeys.push({ key, updatedAt: entry.updatedAt });
        }

        if (rowsToUpsert.length === 0) continue;

        const { error } = await client.from("sync_records").upsert(rowsToUpsert, {
          onConflict: "user_id,workspace_id,table_name,record_id",
        });

        if (error) {
          allOk = false;
          this.error = error.message || "Could not upload changes to Supabase.";
          break;
        }

        for (const item of sentKeys) {
          const current = this.queue[item.key];
          if (current && current.updatedAt === item.updatedAt) {
            delete this.queue[item.key];
          }
          this.baseline.recordUpdatedAt[item.key] = item.updatedAt;
        }
      }

      if (allOk) {
        this.baseline.lastSyncedAt = this.nowIso();
      }
      saveCloudQueue(user.id, this.queue);
      saveCloudBaseline(user.id, this.baseline);
      return allOk;
    } catch (err) {
      this.error = err instanceof Error ? err.message : "Could not upload changes.";
      saveCloudQueue(user.id, this.queue);
      return false;
    } finally {
      this.syncing = false;
      this.emit();
    }
  }

  async pullRemoteChanges(): Promise<boolean> {
    const user = this.user;
    const client = this.deps.getClient();
    if (!user || !client || !this.baseline.initialized || !this.deps.isOnline()) return false;
    if (this.firstSignInPrompt) return false;
    if (this.pullInFlight) return this.pullInFlight;

    const run = (async () => {
      this.syncing = true;
      this.error = null;
      this.emit();
      try {
        let query = client
          .from("sync_records")
          .select("user_id, workspace_id, table_name, record_id, data, deleted, updated_at, device_id")
          .eq("user_id", user.id)
          .order("updated_at", { ascending: true });

        if (this.baseline.lastPulledAt) {
          query = query.gte("updated_at", this.baseline.lastPulledAt);
        }

        const { data, error } = await query;
        if (error) {
          this.error = error.message || "Could not check for cloud updates.";
          return false;
        }

        const rows = (data ?? []) as CloudSyncRecordRow[];
        let maxPulledAt = this.baseline.lastPulledAt;

        for (const row of rows) {
          await this.ingestRemoteRow(row);
          if (!maxPulledAt || recordTimeMs(row.updated_at) > recordTimeMs(maxPulledAt)) {
            maxPulledAt = row.updated_at;
          }
        }

        this.baseline.lastPulledAt = maxPulledAt ?? this.nowIso();
        this.baseline.lastSyncedAt = this.nowIso();
        saveCloudBaseline(user.id, this.baseline);
        return true;
      } catch (err) {
        this.error = err instanceof Error ? err.message : "Could not pull cloud updates.";
        return false;
      } finally {
        this.syncing = false;
        this.emit();
      }
    })().finally(() => {
      this.pullInFlight = null;
    });

    this.pullInFlight = run;
    return run;
  }

  async syncNow(): Promise<{ pushed: boolean; pulled: boolean }> {
    if (!this.user) return { pushed: false, pulled: false };
    if (!this.baseline.initialized) {
      await this.checkFirstSignInOrStartSync();
      return { pushed: false, pulled: false };
    }
    const pulled = await this.pullRemoteChanges();
    const pushed = await this.flushPushQueue();
    return { pushed, pulled };
  }

  private async ingestRemoteRow(row: CloudSyncRecordRow): Promise<void> {
    if (!this.user || row.user_id !== this.user.id) return;
    const key = syncRecordKey(row.workspace_id, row.table_name, row.record_id);
    const knownTime = this.baseline.recordUpdatedAt[key] ?? null;

    // Ignore our own echo once recorded in baseline
    if (row.device_id === this.deviceId && knownTime === row.updated_at) {
      return;
    }

    const queued = this.queue[key];
    if (queued) {
      const sameContent =
        queued.deleted === row.deleted && recordsDataEqual(queued.data, row.data);
      if (sameContent) {
        delete this.queue[key];
        this.baseline.recordUpdatedAt[key] = row.updated_at;
        saveCloudQueue(this.user.id, this.queue);
        saveCloudBaseline(this.user.id, this.baseline);
        return;
      }

      const remoteChangedSinceBase =
        !queued.baseUpdatedAt || recordTimeMs(row.updated_at) > recordTimeMs(queued.baseUpdatedAt);
      if (remoteChangedSinceBase) {
        // Dual change since last sync: record Conflict and keep BOTH versions.
        this.recordConflict({
          workspaceId: row.workspace_id,
          tableName: row.table_name,
          recordId: row.record_id,
          localData: queued.data,
          localDeleted: queued.deleted,
          localUpdatedAt: queued.updatedAt,
          remoteData: row.data,
          remoteDeleted: row.deleted,
          remoteUpdatedAt: row.updated_at,
        });
        return;
      }

      // Only local changed — leave queued to push.
      return;
    }

    // Newer updated_at wins when only one side changed.
    const localExisting = await readLocalRecord(row.workspace_id, row.table_name, row.record_id);
    if (localExisting && !row.deleted) {
      const localIso = localRowUpdatedAtIso(localExisting, "");
      if (localIso && recordTimeMs(localIso) > recordTimeMs(row.updated_at)) {
        // Local is strictly newer than remote and was not in conflict.
        return;
      }
      if (recordsDataEqual(localExisting, row.data)) {
        this.baseline.recordUpdatedAt[key] = row.updated_at;
        saveCloudBaseline(this.user.id, this.baseline);
        return;
      }
    }

    // Respect PLAN_INSTANT_SYNC rules: never interrupt active typing or an open editor.
    const scope = row.workspace_id === ACCOUNT_WORKSPACE_ID ? "account" : "workspace";
    const editorOpen = isRecordOpenInEditor(
      scope,
      scope === "account" ? null : row.workspace_id,
      row.table_name,
      row.record_id,
    );
    if (editorOpen) {
      holdPendingRemote({
        scope,
        workspaceId: scope === "account" ? null : row.workspace_id,
        store: row.table_name,
        id: row.record_id,
        op: row.deleted ? "delete" : "upsert",
        row: row.data ?? undefined,
        base: localExisting ?? undefined,
      });
      this.deferredRemote.set(key, row);
      this.emit();
      return;
    }

    if (isUserBusy()) {
      this.deferredRemote.set(key, row);
      this.scheduleIdleDeferredApply();
      this.emit();
      return;
    }

    await applySingleRemoteCloudRecord({
      workspaceId: row.workspace_id,
      tableName: row.table_name,
      recordId: row.record_id,
      data: row.data,
      deleted: row.deleted,
    });
    this.baseline.recordUpdatedAt[key] = row.updated_at;
    saveCloudBaseline(this.user.id, this.baseline);
  }

  private scheduleIdleDeferredApply(): void {
    if (this.idleAbort) return;
    const ctrl = new AbortController();
    this.idleAbort = ctrl;
    void whenIdle({ signal: ctrl.signal }).then(async (ready) => {
      if (this.idleAbort === ctrl) this.idleAbort = null;
      if (!ready || !this.user) return;
      await this.flushDeferredRemoteRows();
    });
  }

  private async flushDeferredRemoteRows(): Promise<void> {
    if (!this.user || this.deferredRemote.size === 0) return;
    const entries = [...this.deferredRemote.entries()];
    for (const [key, row] of entries) {
      const scope = row.workspace_id === ACCOUNT_WORKSPACE_ID ? "account" : "workspace";
      if (
        isRecordOpenInEditor(
          scope,
          scope === "account" ? null : row.workspace_id,
          row.table_name,
          row.record_id,
        )
      ) {
        continue;
      }
      if (isUserBusy()) {
        this.scheduleIdleDeferredApply();
        break;
      }
      this.deferredRemote.delete(key);
      await applySingleRemoteCloudRecord({
        workspaceId: row.workspace_id,
        tableName: row.table_name,
        recordId: row.record_id,
        data: row.data,
        deleted: row.deleted,
      });
      this.baseline.recordUpdatedAt[key] = row.updated_at;
    }
    if (this.user) saveCloudBaseline(this.user.id, this.baseline);
    this.emit();
  }

  private async flushHeldEditorEntries(entries: PendingRemoteRecord[]): Promise<void> {
    if (!this.user) return;
    for (const entry of entries) {
      const wsId = entry.scope === "account" ? ACCOUNT_WORKSPACE_ID : entry.workspaceId ?? "main";
      const key = syncRecordKey(wsId, entry.store, entry.id);
      const row = this.deferredRemote.get(key);
      if (!row) continue;
      this.deferredRemote.delete(key);
      await applySingleRemoteCloudRecord({
        workspaceId: row.workspace_id,
        tableName: row.table_name,
        recordId: row.record_id,
        data: row.data,
        deleted: row.deleted,
      });
      this.baseline.recordUpdatedAt[key] = row.updated_at;
    }
    saveCloudBaseline(this.user.id, this.baseline);
    this.emit();
  }

  private recordConflict(params: Omit<CloudSyncConflict, "id" | "label">): void {
    if (!this.user) return;
    const key = syncRecordKey(params.workspaceId, params.tableName, params.recordId);
    const label = getRecordDisplayLabel(
      params.tableName,
      params.recordId,
      params.localData ?? params.remoteData,
    );
    const conflict: CloudSyncConflict = {
      id: `conf_${params.workspaceId}_${params.tableName}_${params.recordId}`,
      label,
      ...params,
    };
    const idx = this.conflicts.findIndex(
      (c) => syncRecordKey(c.workspaceId, c.tableName, c.recordId) === key,
    );
    if (idx >= 0) {
      this.conflicts[idx] = conflict;
    } else {
      this.conflicts.push(conflict);
    }
    saveCloudConflicts(this.user.id, this.conflicts);
    this.emit();
  }

  async resolveConflict(conflictId: string, choice: ConflictResolutionChoice): Promise<boolean> {
    const user = this.user;
    if (!user) return false;
    const conflict = this.conflicts.find((c) => c.id === conflictId);
    if (!conflict) return false;

    const key = syncRecordKey(conflict.workspaceId, conflict.tableName, conflict.recordId);
    this.busy = true;
    this.emit();

    try {
      if (choice === "local") {
        const freshIso = this.nowIso();
        this.queue[key] = {
          workspaceId: conflict.workspaceId,
          tableName: conflict.tableName,
          recordId: conflict.recordId,
          data: conflict.localData,
          deleted: conflict.localDeleted,
          updatedAt: freshIso,
          baseUpdatedAt: conflict.remoteUpdatedAt,
        };
        saveCloudQueue(user.id, this.queue);
      } else if (choice === "remote") {
        delete this.queue[key];
        saveCloudQueue(user.id, this.queue);
        await applySingleRemoteCloudRecord({
          workspaceId: conflict.workspaceId,
          tableName: conflict.tableName,
          recordId: conflict.recordId,
          data: conflict.remoteData,
          deleted: conflict.remoteDeleted,
        });
        this.baseline.recordUpdatedAt[key] = conflict.remoteUpdatedAt;
        saveCloudBaseline(user.id, this.baseline);
      } else {
        // Keep BOTH: apply remote to original ID, save local as a separate copy when not deleted.
        delete this.queue[key];
        await applySingleRemoteCloudRecord({
          workspaceId: conflict.workspaceId,
          tableName: conflict.tableName,
          recordId: conflict.recordId,
          data: conflict.remoteData,
          deleted: conflict.remoteDeleted,
        });
        this.baseline.recordUpdatedAt[key] = conflict.remoteUpdatedAt;
        saveCloudBaseline(user.id, this.baseline);

        if (!conflict.localDeleted && conflict.localData) {
          const copyId = `${conflict.recordId}_local_${Date.now().toString(36)}`;
          const copyData: Record<string, unknown> = {
            ...conflict.localData,
            id: copyId,
            updatedAt: Date.now(),
          };
          if (typeof copyData.title === "string") {
            copyData.title = `${copyData.title} (local copy)`;
          }
          await applySingleRemoteCloudRecord({
            workspaceId: conflict.workspaceId,
            tableName: conflict.tableName,
            recordId: copyId,
            data: copyData,
            deleted: false,
          });
          this.enqueueRecord({
            workspaceId: conflict.workspaceId,
            tableName: conflict.tableName,
            recordId: copyId,
            data: copyData,
            deleted: false,
            updatedAt: this.nowIso(),
          });
        }
        saveCloudQueue(user.id, this.queue);
      }

      this.conflicts = this.conflicts.filter((c) => c.id !== conflictId);
      saveCloudConflicts(user.id, this.conflicts);
      this.emit();

      if (Object.keys(this.queue).length > 0 && this.deps.isOnline()) {
        await this.flushPushQueue();
      }
      return true;
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  /** Signs out of Supabase, clears queue/baseline/conflicts, and wipes previous user's local data. */
  async signOutAndClear(): Promise<void> {
    this.authGeneration++;
    const prevUserId = this.user?.id ?? null;
    this.busy = true;
    this.clearPushTimer();
    this.teardownChannel();
    this.idleAbort?.abort();
    this.idleAbort = null;
    this.emit();

    try {
      await this.deps.signOut();
    } finally {
      clearCloudUserState(prevUserId);
      clearCloudUserState(null);
      this.user = null;
      this.queue = {};
      this.baseline = createEmptyBaseline();
      this.conflicts = [];
      this.firstSignInPrompt = null;
      this.deferredRemote.clear();
      this.oversizedSkipped = 0;
      this.error = null;
      await wipeLocalUserDataOnSignOut();
      this.busy = false;
      this.emit();
    }
  }

  private subscribeRealtime(): void {
    this.teardownChannel();
    const user = this.user;
    const client = this.deps.getClient();
    if (!user || !client || typeof client.channel !== "function") return;

    this.channel = client
      .channel(`sync_records:${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "sync_records",
          filter: `user_id=eq.${user.id}`,
        },
        (payload: { new?: unknown }) => {
          const row = payload?.new as CloudSyncRecordRow | undefined;
          if (!row || typeof row.record_id !== "string") return;
          void this.ingestRemoteRow(row);
        },
      )
      .subscribe();
  }

  private teardownChannel(): void {
    const ch = this.channel;
    this.channel = null;
    if (!ch) return;
    const client = this.deps.getClient();
    if (client && typeof client.removeChannel === "function") {
      void client.removeChannel(ch);
    }
  }

  private onOnline = (): void => {
    this.emit();
    if (this.user && this.baseline.initialized) {
      void this.flushPushQueue().then(() => this.pullRemoteChanges());
    }
  };

  private onOffline = (): void => {
    this.clearPushTimer();
    this.emit();
  };

  private onFocus = (): void => {
    if (this.user && this.baseline.initialized && this.deps.isOnline()) {
      void this.pullRemoteChanges();
    }
  };

  private onBlur = (): void => {
    if (this.user && this.baseline.initialized && Object.keys(this.queue).length > 0) {
      void this.flushPushQueue();
    }
  };

  private onVisibilityChange = (): void => {
    if (typeof document === "undefined") return;
    if (document.visibilityState === "hidden") {
      if (this.user && this.baseline.initialized && Object.keys(this.queue).length > 0) {
        void this.flushPushQueue();
      }
    } else if (document.visibilityState === "visible") {
      if (this.user && this.baseline.initialized && this.deps.isOnline()) {
        void this.pullRemoteChanges();
      }
    }
  };

  private onPageHide = (): void => {
    if (this.user && this.baseline.initialized && Object.keys(this.queue).length > 0) {
      void this.flushPushQueue();
    }
  };

  private onSettingsUpdated = (): void => {
    this.enqueueAccountSettingsSnapshot();
  };

  private onWorkspacesUpdated = (): void => {
    this.enqueueWorkspacesMetadata();
  };

  private bindWindowListeners(): void {
    if (this.windowListenersBound || typeof window === "undefined") return;
    this.windowListenersBound = true;
    window.addEventListener("online", this.onOnline);
    window.addEventListener("offline", this.onOffline);
    window.addEventListener("focus", this.onFocus);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("pagehide", this.onPageHide);
    window.addEventListener("panga-settings-updated", this.onSettingsUpdated);
    window.addEventListener("panga-profile-updated", this.onSettingsUpdated);
    window.addEventListener("panga-theme-updated", this.onSettingsUpdated);
    window.addEventListener("panga-workspaces-updated", this.onWorkspacesUpdated);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibilityChange);
    }
  }

  private unbindWindowListeners(): void {
    if (!this.windowListenersBound || typeof window === "undefined") return;
    this.windowListenersBound = false;
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("offline", this.onOffline);
    window.removeEventListener("focus", this.onFocus);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("pagehide", this.onPageHide);
    window.removeEventListener("panga-settings-updated", this.onSettingsUpdated);
    window.removeEventListener("panga-profile-updated", this.onSettingsUpdated);
    window.removeEventListener("panga-theme-updated", this.onSettingsUpdated);
    window.removeEventListener("panga-workspaces-updated", this.onWorkspacesUpdated);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
    }
  }
}

export const cloudSyncEngine = new CloudSyncEngine();
export { MAX_SYNC_ROW_BYTES, WORKSPACES_RECORD_ID };

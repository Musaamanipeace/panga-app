import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CloudSyncEngine } from "../syncEngine";
import {
  ACCOUNT_WORKSPACE_ID,
  isExcludedCloudSettingKey,
  isSyncableCloudSettingKey,
  MAX_SYNC_ROW_BYTES,
  SETTINGS_TABLE_NAME,
  syncRecordKey,
  type CloudSyncRecordRow,
} from "../syncTypes";
import { loadCloudBaseline, loadCloudQueue, saveCloudBaseline } from "../syncStorage";
import { clearAllLocalData, db } from "../../data/db";
import { setAccountSetting } from "../../data/accountSettings";
import { resetGuestSession } from "../../auth/session";
import { registerOpenEditor, _clearOpenEditorHoldsForTests } from "../../sync/openEditorHold";
import { _resetUserIdleForTests } from "../../sync/userIdle";

interface FakeRemoteStore {
  rows: CloudSyncRecordRow[];
  upserted: CloudSyncRecordRow[];
  onRealtimeRow: ((row: CloudSyncRecordRow) => void) | null;
  removedChannels: number;
  client: SupabaseClient;
}

function createFakeSupabase(initialRows: CloudSyncRecordRow[] = []): FakeRemoteStore {
  const state: FakeRemoteStore = {
    rows: [...initialRows],
    upserted: [],
    onRealtimeRow: null,
    removedChannels: 0,
    client: null as unknown as SupabaseClient,
  };

  const makeQuery = (table: string) => {
    const filters: Array<(row: CloudSyncRecordRow) => boolean> = [];
    let isHead = false;
    let wantCount = false;
    let rangeBounds: [number, number] | null = null;
    let sortAsc = true;

    const execute = () => {
      if (table !== "sync_records") return { data: [], count: 0, error: null };
      const filtered = state.rows
        .filter((r) => filters.every((fn) => fn(r)))
        .sort((a, b) =>
          sortAsc
            ? Date.parse(a.updated_at) - Date.parse(b.updated_at)
            : Date.parse(b.updated_at) - Date.parse(a.updated_at),
        );
      const total = filtered.length;
      if (isHead) {
        return { data: null, count: wantCount ? total : null, error: null };
      }
      const sliced = rangeBounds ? filtered.slice(rangeBounds[0], rangeBounds[1] + 1) : filtered;
      return { data: sliced, count: wantCount ? total : null, error: null };
    };

    const builder: Record<string, unknown> = {
      select(_cols: string, opts?: { count?: string; head?: boolean }) {
        isHead = Boolean(opts?.head);
        wantCount = opts?.count === "exact";
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => (r as unknown as Record<string, unknown>)[col] === val);
        return builder;
      },
      gte(col: string, val: string) {
        const minMs = Date.parse(val);
        filters.push((r) => Date.parse(String((r as unknown as Record<string, unknown>)[col] ?? "")) >= minMs);
        return builder;
      },
      order(_col: string, opts?: { ascending?: boolean }) {
        sortAsc = opts?.ascending !== false;
        return builder;
      },
      range(from: number, to: number) {
        rangeBounds = [from, to];
        return builder;
      },
      upsert(batch: CloudSyncRecordRow[]) {
        state.upserted.push(...batch);
        for (const incoming of batch) {
          const idx = state.rows.findIndex(
            (r) =>
              r.user_id === incoming.user_id &&
              r.workspace_id === incoming.workspace_id &&
              r.table_name === incoming.table_name &&
              r.record_id === incoming.record_id,
          );
          if (idx >= 0) state.rows[idx] = incoming;
          else state.rows.push(incoming);
        }
        return Promise.resolve({ error: null });
      },
      then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
        return Promise.resolve(execute()).then(onFulfilled, onRejected);
      },
    };
    return builder;
  };

  const fakeChannel = {
    on(_event: string, _filter: unknown, cb: (payload: { new: CloudSyncRecordRow }) => void) {
      state.onRealtimeRow = (row) => cb({ new: row });
      return fakeChannel;
    },
    subscribe() {
      return fakeChannel;
    },
  };

  state.client = {
    from: (table: string) => makeQuery(table),
    channel: () => fakeChannel,
    removeChannel: () => {
      state.removedChannels++;
      return Promise.resolve("ok");
    },
    auth: {
      getSession: () => Promise.resolve({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signOut: () => Promise.resolve({ error: null }),
    },
  } as unknown as SupabaseClient;

  return state;
}

const USER = { id: "user-e-1", email: "amani@example.com", displayName: "Amani" };

beforeEach(async () => {
  localStorage.clear();
  _clearOpenEditorHoldsForTests();
  _resetUserIdleForTests();
  await resetGuestSession();
  await clearAllLocalData();
  await db.open();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  _clearOpenEditorHoldsForTests();
  _resetUserIdleForTests();
});

describe("Stage E Supabase autosync", () => {
  it("excludes AI API keys, tokens, passwords, and secrets from cloud settings sync", () => {
    expect(isExcludedCloudSettingKey("geminiApiKey")).toBe(true);
    expect(isExcludedCloudSettingKey("aiApiKey_openai")).toBe(true);
    expect(isExcludedCloudSettingKey("aiApiKey_openrouter")).toBe(true);
    expect(isExcludedCloudSettingKey("customSecretToken")).toBe(true);
    expect(isSyncableCloudSettingKey("geminiApiKey")).toBe(false);
    expect(isSyncableCloudSettingKey("aiApiKey_anthropic")).toBe(false);

    expect(isSyncableCloudSettingKey("aiProvider")).toBe(true);
    expect(isSyncableCloudSettingKey("aiModel_openai")).toBe(true);
    expect(isSyncableCloudSettingKey("userProfile")).toBe(true);
    expect(isSyncableCloudSettingKey("spellCheckEnabled")).toBe(true);
    expect(isSyncableCloudSettingKey("theme")).toBe(true);
  });

  it("never overwrites silently on first sign-in and supports upload, download, and merge", async () => {
    await db.notes.put({
      id: "local-note-1",
      folderId: null,
      title: "Local Draft",
      body: "On device",
      tags: [],
      createdAt: 100,
      updatedAt: 100,
      syncStatus: "pending",
    });

    const remoteNoteRow: CloudSyncRecordRow = {
      user_id: USER.id,
      workspace_id: "main",
      table_name: "notes",
      record_id: "remote-note-1",
      data: {
        id: "remote-note-1",
        folderId: null,
        title: "Remote Note",
        body: "From cloud",
        tags: [],
        createdAt: 200,
        updatedAt: 200,
        syncStatus: "synced",
      },
      deleted: false,
      updated_at: "2026-12-19T10:00:00.000Z",
      device_id: "other-device",
    };

    const fake = createFakeSupabase([remoteNoteRow]);
    const engine = new CloudSyncEngine({
      getClient: () => fake.client,
      isConfigured: () => true,
      isOnline: () => true,
      debounceMs: 50,
    });
    engine.start();
    await engine.handleAuthUserChange(USER);

    const snapBefore = engine.getSnapshot();
    expect(snapBefore.firstSignInPrompt).not.toBeNull();
    expect(snapBefore.firstSignInPrompt?.hasLocal).toBe(true);
    expect(snapBefore.firstSignInPrompt?.hasRemote).toBe(true);
    // Nothing pushed or overwritten before explicit choice
    expect(fake.upserted).toHaveLength(0);
    expect(await db.notes.get("local-note-1")).toBeDefined();
    expect(await db.notes.get("remote-note-1")).toBeUndefined();

    // Merge keeps remote and pushes local-only records
    const res = await engine.applyFirstSignInChoice("merge");
    expect(res.ok).toBe(true);
    expect(await db.notes.get("local-note-1")).toBeDefined();
    expect((await db.notes.get("remote-note-1"))?.title).toBe("Remote Note");
    expect(fake.upserted.some((r) => r.record_id === "local-note-1")).toBe(true);

    // Ensure AI keys were NOT uploaded
    setAccountSetting("aiApiKey_openai", "sk-never-sync");
    engine.enqueueAccountSettingsSnapshot();
    await engine.flushPushQueue();
    expect(
      fake.upserted.some(
        (r) => r.table_name === SETTINGS_TABLE_NAME && r.record_id.includes("ApiKey"),
      ),
    ).toBe(false);

    engine.stop();
  });

  it("queues edits offline, persists queue across restart, flushes deletes as tombstones, and skips >256 KB rows", async () => {
    let online = false;
    const fake = createFakeSupabase();
    const engine = new CloudSyncEngine({
      getClient: () => fake.client,
      isConfigured: () => true,
      isOnline: () => online,
      debounceMs: 2000,
    });
    saveCloudBaseline(USER.id, {
      initialized: true,
      lastPulledAt: "2026-12-19T00:00:00.000Z",
      lastSyncedAt: "2026-12-19T00:00:00.000Z",
      recordUpdatedAt: {},
    });
    engine.start();
    await engine.handleAuthUserChange(USER);

    await db.notes.put({
      id: "offline-n1",
      folderId: null,
      title: "Offline edit",
      body: "Saved locally",
      tags: [],
      createdAt: 10,
      updatedAt: 10,
      syncStatus: "pending",
    });

    // Oversized note (> 256 KB) must not be queued as a sync_records row
    await db.notes.put({
      id: "huge-n1",
      folderId: null,
      title: "Huge",
      body: "x".repeat(MAX_SYNC_ROW_BYTES + 2000),
      tags: [],
      createdAt: 11,
      updatedAt: 11,
      syncStatus: "pending",
    });

    const persistedQueue = loadCloudQueue(USER.id);
    expect(persistedQueue[syncRecordKey("main", "notes", "offline-n1")]).toBeDefined();
    expect(persistedQueue[syncRecordKey("main", "notes", "huge-n1")]).toBeUndefined();
    expect(engine.getSnapshot().oversizedSkipped).toBe(1);

    // Delete enqueues a tombstone
    await db.notes.delete("offline-n1");
    expect(loadCloudQueue(USER.id)[syncRecordKey("main", "notes", "offline-n1")]?.deleted).toBe(true);

    // Coming back online flushes the queue immediately
    online = true;
    await engine.flushPushQueue();
    const sent = fake.upserted.find((r) => r.record_id === "offline-n1");
    expect(sent?.deleted).toBe(true);
    expect(sent?.data).toBeNull();
    expect(Object.keys(loadCloudQueue(USER.id))).toHaveLength(0);

    engine.stop();
  });

  it("detects dual-edit conflicts keeping both copies and lets user keep both", async () => {
    const fake = createFakeSupabase();
    const engine = new CloudSyncEngine({
      getClient: () => fake.client,
      isConfigured: () => true,
      isOnline: () => true,
      debounceMs: 60_000,
    });
    saveCloudBaseline(USER.id, {
      initialized: true,
      lastPulledAt: "2026-12-19T08:00:00.000Z",
      lastSyncedAt: "2026-12-19T08:00:00.000Z",
      recordUpdatedAt: {
        [syncRecordKey("main", "notes", "n-shared")]: "2026-12-19T08:00:00.000Z",
      },
    });

    await db.notes.put({
      id: "n-shared",
      folderId: null,
      title: "Shared note",
      body: "Original",
      tags: [],
      createdAt: 1000,
      updatedAt: 1000,
      syncStatus: "synced",
    });

    engine.start();
    await engine.handleAuthUserChange(USER);

    // Local edit
    await db.notes.update("n-shared", { body: "Local edit text", updatedAt: 2000 });

    // Simultaneous remote edit arriving via Realtime
    fake.onRealtimeRow?.({
      user_id: USER.id,
      workspace_id: "main",
      table_name: "notes",
      record_id: "n-shared",
      data: {
        id: "n-shared",
        folderId: null,
        title: "Shared note",
        body: "Remote edit text",
        tags: [],
        createdAt: 1000,
        updatedAt: 2500,
        syncStatus: "synced",
      },
      deleted: false,
      updated_at: "2026-12-19T09:00:00.000Z",
      device_id: "phone-2",
    });

    await vi.waitFor(() => {
      expect(engine.getSnapshot().conflicts).toHaveLength(1);
    });

    const conflict = engine.getSnapshot().conflicts[0];
    expect((conflict.localData?.body as string)).toBe("Local edit text");
    expect((conflict.remoteData?.body as string)).toBe("Remote edit text");

    // Keep both preserves remote under original ID and creates a local copy
    await engine.resolveConflict(conflict.id, "both");
    const allNotes = await db.notes.toArray();
    expect(allNotes.find((n) => n.id === "n-shared")?.body).toBe("Remote edit text");
    expect(allNotes.some((n) => n.body === "Local edit text" && n.id !== "n-shared")).toBe(true);
    expect(engine.getSnapshot().conflicts).toHaveLength(0);

    engine.stop();
  });

  it("defers incoming Realtime updates while a record is open in an editor and applies on close", async () => {
    const fake = createFakeSupabase();
    const engine = new CloudSyncEngine({
      getClient: () => fake.client,
      isConfigured: () => true,
      isOnline: () => true,
      debounceMs: 5000,
    });
    saveCloudBaseline(USER.id, {
      initialized: true,
      lastPulledAt: "2026-12-19T08:00:00.000Z",
      lastSyncedAt: "2026-12-19T08:00:00.000Z",
      recordUpdatedAt: {},
    });
    engine.start();
    await engine.handleAuthUserChange(USER);

    await db.notes.put({
      id: "n-editing",
      folderId: null,
      title: "Editing",
      body: "Typing now",
      tags: [],
      createdAt: 10,
      updatedAt: 10,
      syncStatus: "synced",
    });
    // Clear the enqueue caused by local put above so incoming remote isn't a conflict
    await engine.flushPushQueue();

    const releaseEditor = registerOpenEditor({
      scope: "workspace",
      workspaceId: "main",
      store: "notes",
      id: "n-editing",
    });

    fake.onRealtimeRow?.({
      user_id: USER.id,
      workspace_id: "main",
      table_name: "notes",
      record_id: "n-editing",
      data: {
        id: "n-editing",
        folderId: null,
        title: "Editing",
        body: "Remote update while open",
        tags: [],
        createdAt: 10,
        updatedAt: 9999999999999,
        syncStatus: "synced",
      },
      deleted: false,
      updated_at: "2026-12-19T12:00:00.000Z",
      device_id: "other-dev",
    });

    await vi.waitFor(() => {
      expect(engine.getSnapshot().deferredCount).toBe(1);
    });
    expect((await db.notes.get("n-editing"))?.body).toBe("Typing now");

    // Closing the editor flushes the held update cleanly without echoing back
    const pushedCountBeforeClose = fake.upserted.length;
    releaseEditor();
    await vi.waitFor(async () => {
      expect((await db.notes.get("n-editing"))?.body).toBe("Remote update while open");
    });
    expect(fake.upserted.length).toBe(pushedCountBeforeClose);

    engine.stop();
  });

  it("clears cloud session, queue, baseline, and previous user local data on sign-out", async () => {
    const signOutSpy = vi.fn().mockResolvedValue({ error: null });
    const fake = createFakeSupabase();
    const engine = new CloudSyncEngine({
      getClient: () => fake.client,
      isConfigured: () => true,
      isOnline: () => false,
      signOut: signOutSpy,
    });
    saveCloudBaseline(USER.id, {
      initialized: true,
      lastPulledAt: "2026-12-19T08:00:00.000Z",
      lastSyncedAt: "2026-12-19T08:00:00.000Z",
      recordUpdatedAt: {},
    });
    engine.start();
    await engine.handleAuthUserChange(USER);

    await db.notes.put({
      id: "private-note",
      folderId: null,
      title: "Private",
      body: "Must be wiped on sign-out",
      tags: [],
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });

    expect(Object.keys(loadCloudQueue(USER.id)).length).toBeGreaterThan(0);

    await engine.signOutAndClear();

    expect(signOutSpy).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().user).toBeNull();
    expect(Object.keys(loadCloudQueue(USER.id))).toHaveLength(0);
    expect(loadCloudBaseline(USER.id).initialized).toBe(false);
    expect(await db.notes.get("private-note")).toBeUndefined();

    engine.stop();
  });

  it("syncs account-level settings under reserved workspace id __account__", async () => {
    const fake = createFakeSupabase();
    const engine = new CloudSyncEngine({
      getClient: () => fake.client,
      isConfigured: () => true,
      isOnline: () => true,
      debounceMs: 50,
    });
    saveCloudBaseline(USER.id, {
      initialized: true,
      lastPulledAt: "2026-12-19T08:00:00.000Z",
      lastSyncedAt: "2026-12-19T08:00:00.000Z",
      recordUpdatedAt: {},
    });
    engine.start();
    await engine.handleAuthUserChange(USER);

    setAccountSetting("spellCheckEnabled", true);
    engine.enqueueAccountSettingsSnapshot();
    await engine.flushPushQueue();

    const pushed = fake.upserted.find(
      (r) =>
        r.workspace_id === ACCOUNT_WORKSPACE_ID &&
        r.table_name === SETTINGS_TABLE_NAME &&
        r.record_id === "spellCheckEnabled",
    );
    expect(pushed?.data).toEqual({ key: "spellCheckEnabled", value: true });

    engine.stop();
  });
});

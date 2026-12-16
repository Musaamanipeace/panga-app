import "fake-indexeddb/auto";
import { markLocalMutation } from "../googleDriveSync";
import { localMutationStamp } from "../remoteApply";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { resetGuestSession, setSession } from "../../auth/session";
import { getSessionUserId } from "../../auth/sessionUserId";
import { setAIApiKey, getAllAIApiKeys } from "../../data/settings";
import * as googleAuth from "../googleAuth";
import { db, switchWorkspaceDb } from "../../data/db";
import { clearHistory, getHistoryState, withHistory } from "../../data/history";
import { addWorkspaceEntry, getActiveWorkspaceId, setActiveWorkspaceId } from "../../data/workspaceState";
import { PANGA_REMOTE_APPLIED_EVENT, type RemoteAppliedDetail } from "../remoteEvents";
import {
  _clearDeferredRemoteApplyForTests,
  applyOrDeferRemoteSnapshot,
  applyRemoteSnapshot,
  hasDeferredRemoteApply,
} from "../remoteApply";
import {
  _clearOpenEditorHoldsForTests,
  getPendingRemote,
  registerOpenEditor,
} from "../openEditorHold";
import { getSyncIndicator, resetDriveSyncRuntime } from "../syncStatus";
import {
  _resetUserIdleForTests,
  getUserBusyReason,
  INPUT_IDLE_COOLDOWN_MS,
  isUserBusy,
  setDragBusy,
  setModalBusy,
  whenIdle,
} from "../userIdle";
import type { Snapshot } from "../snapshot";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function makeRemoteSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    metadata: {
      version: "1.0",
      exportedAt: "2026-12-15T10:00:00.000Z",
      appName: "Panga",
      dbVersion: 15,
    },
    data: {
      tasks: [],
      taskLists: [],
      notes: [],
      links: [],
      resources: [],
      trainOfThought: [],
      settings: [],
      mediaItems: [],
      ...(overrides.data || {}),
    },
    ...(overrides.workspaces ? { workspaces: overrides.workspaces } : {}),
    ...(overrides.accountData ? { accountData: overrides.accountData } : {}),
    ...(overrides.identity ? { identity: overrides.identity } : {}),
    ...(overrides.tombstones ? { tombstones: overrides.tombstones } : {}),
  };
}

describe("Stage A: isUserBusy, whenIdle, openEditorHold, and safe in-place remoteApply", () => {
  let host: HTMLElement | null = null;
  let root: Root | null = null;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    _resetUserIdleForTests();
    _clearOpenEditorHoldsForTests();
    _clearDeferredRemoteApplyForTests();
    resetDriveSyncRuntime();
    clearHistory();
    await resetGuestSession();
    await switchWorkspaceDb();
    await db.open();
    await db.notes.clear();
    await db.tasks.clear();
  });

  afterEach(async () => {
    vi.useRealTimers();
    if (root) {
      await act(async () => root!.unmount());
    }
    host?.remove();
    host = null;
    root = null;
    _resetUserIdleForTests();
    _clearOpenEditorHoldsForTests();
    _clearDeferredRemoteApplyForTests();
    resetDriveSyncRuntime();
    vi.restoreAllMocks();
  });

  it("detects focused input, recent typing cooldown, composition, modal, and drag busy states", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    expect(isUserBusy()).toBe(false);
    expect(getUserBusyReason()).toBeNull();

    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    ta.focus();
    expect(getUserBusyReason()).toBe("focused_input");
    expect(isUserBusy()).toBe(true);

    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    ta.blur();
    expect(getUserBusyReason()).toBe("recent_input");

    let idleResolved = false;
    const p = whenIdle().then((ok) => {
      idleResolved = ok;
    });
    expect(idleResolved).toBe(false);

    await vi.advanceTimersByTimeAsync(INPUT_IDLE_COOLDOWN_MS + 50);
    await p;
    expect(idleResolved).toBe(true);
    expect(isUserBusy()).toBe(false);

    ta.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    expect(getUserBusyReason()).toBe("composition");
    ta.dispatchEvent(new Event("compositionend", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(INPUT_IDLE_COOLDOWN_MS + 50);
    expect(isUserBusy()).toBe(false);

    setModalBusy(true);
    expect(getUserBusyReason()).toBe("modal");
    setModalBusy(false);
    expect(isUserBusy()).toBe(false);

    setDragBusy("orb", true);
    expect(getUserBusyReason()).toBe("drag");
    setDragBusy("orb", false);
    expect(isUserBusy()).toBe(false);

    ta.remove();
  });

  it("defers apply while textarea has focus and preserves text, caret, scroll, and route until idle", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    const taRef = { current: null as HTMLTextAreaElement | null };
    function EditorProbe() {
      return (
        <textarea
          ref={(el) => {
            taRef.current = el;
          }}
          defaultValue="Hello world editing in progress"
        />
      );
    }
    await act(async () => {
      root!.render(<EditorProbe />);
    });

    const ta = taRef.current!;
    ta.focus();
    ta.setSelectionRange(6, 11);
    ta.scrollTop = 42;
    const prevHref = window.location.href;

    const remoteSnap = makeRemoteSnapshot({
      data: {
        notes: [
          {
            id: "note-remote-1",
            title: "From phone",
            body: "Synced note",
            folderId: null,
            tags: [],
            createdAt: 100,
            updatedAt: 500,
          },
        ],
      },
    });

    let remoteEvents = 0;
    const onRemote = () => {
      remoteEvents++;
    };
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemote);

    const outcome = await applyOrDeferRemoteSnapshot(remoteSnap, {
      preserveDeviceState: true,
      uid: "u1",
      remoteFile: { id: "f1", name: "panga-backup.json", modifiedTime: "2026-12-15T10:00:00Z", size: 120 },
    });

    expect(outcome.deferred).toBe(true);
    expect(hasDeferredRemoteApply()).toBe(true);
    expect(await db.notes.get("note-remote-1")).toBeUndefined();
    expect(ta.value).toBe("Hello world editing in progress");
    expect(ta.selectionStart).toBe(6);
    expect(ta.selectionEnd).toBe(11);
    expect(ta.scrollTop).toBe(42);
    expect(window.location.href).toBe(prevHref);

    vi.spyOn(googleAuth, "getGoogleAuthState").mockReturnValue({
      ready: true,
      user: { uid: "u1", email: "a@b.c", displayName: "A" },
      hasAccessToken: true,
      needsAuth: false,
      signingIn: false,
      error: null,
    });
    expect(getSyncIndicator().label).toBe("Update ready");

    // Blur and let idle cooldown elapse -> deferred update applies cleanly
    ta.blur();
    vi.useRealTimers();
    await act(async () => {
      await vi.waitFor(() => {
        expect(hasDeferredRemoteApply()).toBe(false);
        expect(remoteEvents).toBeGreaterThanOrEqual(1);
      });
    });

    expect((await db.notes.get("note-remote-1"))?.title).toBe("From phone");
    window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemote);
  });

  it("preserves active workspace, session, undo history, and BYOK secrets across remote pulls", async () => {
    await setSession("local-usr", "local@example.com", "local");
    const wsWork = addWorkspaceEntry("Work", { id: "ws_work" });
    setActiveWorkspaceId(wsWork.id);
    await switchWorkspaceDb();
    await db.open();
    await setAIApiKey("gemini", "AIzaLocalSecretKey123");
    await withHistory("create local task", async () => {
      await db.tasks.put({
        id: "t-local-hist",
        listId: null,
        parentId: null,
        title: "Local task",
        notes: "",
        status: "active",
        completed: false,
        dueDate: null,
        order: 0,
        tags: [],
        createdAt: 100,
        updatedAt: 100,
        syncStatus: "pending",
      });
    });
    expect(getHistoryState().canUndo).toBe(true);

    const remoteSnap = makeRemoteSnapshot({
      identity: { userId: "remote-usr", username: "remote", email: "r@e.com", loggedIn: true },
      workspaces: {
        activeId: "ws_other",
        items: [
          {
            id: "main",
            name: "Main",
            data: { tasks: [], notes: [], settings: [{ key: "geminiApiKey", value: "AIzaRemoteKey999" }] },
          },
          {
            id: wsWork.id,
            name: "Work",
            data: {
              tasks: [
                { id: "t-work-1", title: "Remote work task", completed: false, createdAt: 100, updatedAt: 400 },
              ],
            },
          },
          {
            id: "ws_other",
            name: "Other",
            data: {
              tasks: [{ id: "t-other-1", title: "Other ws task", completed: false, createdAt: 100, updatedAt: 400 }],
            },
          },
        ],
      },
    });

    const res = await applyRemoteSnapshot(remoteSnap, { preserveDeviceState: true });
    expect(getActiveWorkspaceId()).toBe(wsWork.id);
    expect(getSessionUserId()).toBe("local-usr");
    expect(getHistoryState().canUndo).toBe(true);
    const keys = await getAllAIApiKeys();
    expect(keys.gemini).toBe("AIzaLocalSecretKey123");
    expect((await db.tasks.get("t-work-1"))?.title).toBe("Remote work task");
    expect(res.ids).toContain("t-work-1");
  });

  it("holds updates for a record open in an editor and applies it after release/blur", async () => {
    const wsId = getActiveWorkspaceId();
    await db.notes.put({
      id: "note-open",
      title: "Local Title",
      body: "Local draft text",
      folderId: null,
      tags: [],
      createdAt: 100,
      updatedAt: 200,
      syncStatus: "synced",
    });

    const release = registerOpenEditor({
      scope: "workspace",
      workspaceId: wsId,
      store: "notes",
      id: "note-open",
    });

    const received: RemoteAppliedDetail[] = [];
    const onRemote = (ev: Event) => {
      received.push((ev as CustomEvent<RemoteAppliedDetail>).detail);
    };
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemote);

    const remoteSnap = makeRemoteSnapshot({
      data: {
        notes: [
          {
            id: "note-open",
            title: "Remote Title",
            body: "Remote update",
            folderId: null,
            tags: [],
            createdAt: 100,
            updatedAt: 900,
          },
          {
            id: "note-other",
            title: "Other Note",
            body: "Updated silently",
            folderId: null,
            tags: [],
            createdAt: 100,
            updatedAt: 900,
          },
        ],
      },
    });

    const res = await applyRemoteSnapshot(remoteSnap, { preserveDeviceState: true });
    expect(res.heldCount).toBe(1);
    expect(getPendingRemote("workspace", wsId, "notes", "note-open")?.row?.title).toBe("Remote Title");
    // Open record kept local version, while other record updated in place
    expect((await db.notes.get("note-open"))?.title).toBe("Local Title");
    expect((await db.notes.get("note-other"))?.title).toBe("Other Note");

    // Releasing the editor flushes the held record
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect((await db.notes.get("note-open"))?.title).toBe("Remote Title");
    expect(getPendingRemote("workspace", wsId, "notes", "note-open")).toBeNull();
    expect(received.some((d) => d.ids.includes("note-open"))).toBe(true);
    window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemote);
  });

  const note = (body: string, updatedAt: number) => ({
    id: "note-race",
    title: "Race",
    body,
    folderId: null,
    tags: [],
    createdAt: 100,
    updatedAt,
    syncStatus: "synced" as const,
  });

  it("does not apply a remote copy over edits made after the remote check", async () => {
    await db.notes.put(note("Before", 200));
    const localStamp = localMutationStamp();

    // The user types and saves while the update is still waiting.
    await db.notes.put(note("Typed meanwhile", 500));
    markLocalMutation();

    const res = await applyRemoteSnapshot(makeRemoteSnapshot({ data: { notes: [note("Remote", 300)] } }), {
      preserveDeviceState: true,
      localStamp,
    });

    expect(res.stale).toBe(true);
    expect((await db.notes.get("note-race"))?.body).toBe("Typed meanwhile");
  });

  it("keeps the local edit of a held record instead of flushing the remote row over it", async () => {
    await db.notes.put(note("Before", 200));
    const release = registerOpenEditor({
      scope: "workspace",
      workspaceId: getActiveWorkspaceId(),
      store: "notes",
      id: "note-race",
    });

    const res = await applyRemoteSnapshot(makeRemoteSnapshot({ data: { notes: [note("Remote", 900)] } }), {
      preserveDeviceState: true,
    });
    expect(res.heldCount).toBe(1);

    await db.notes.put(note("Edited in the open editor", 1000));
    release();
    await new Promise((r) => setTimeout(r, 20));

    expect((await db.notes.get("note-race"))?.body).toBe("Edited in the open editor");
  });
});

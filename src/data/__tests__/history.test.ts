import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllLocalData, db } from "../db";
import { createTask, listAllTasks } from "../tasks";
import { createNote, listAllNotes } from "../notes";
import { createReminder, listReminders } from "../reminders";
import { createWorkspace, deleteWorkspace, listWorkspaces, switchWorkspace } from "../workspaces";
import { DEFAULT_WORKSPACE_ID } from "../workspaceState";
import { deleteMediaItem } from "../media";
import {
  MAX_HISTORY_ENTRIES,
  clearAllDeferredDriveDeletes,
  clearAllTombstones,
  clearHistory,
  flushPendingHistory,
  getHistoryState,
  getTombstones,
  redo,
  setDeferredDriveDeleteDelayForTest,
  tombstoneKey,
  undo,
  withHistory,
} from "../history";
import { mergeSnapshots } from "../../sync/googleDriveSync";
import { exportSnapshot, importSnapshot, SNAPSHOT_VERSION, type Snapshot } from "../../sync/snapshot";
import * as driveMedia from "../../sync/googleDriveMedia";

beforeEach(async () => {
  localStorage.clear();
  clearAllDeferredDriveDeletes();
  setDeferredDriveDeleteDelayForTest(null);
  await clearAllLocalData();
  clearHistory();
  clearAllTombstones();
});

afterEach(() => {
  clearAllDeferredDriveDeletes();
  setDeferredDriveDeleteDelayForTest(null);
  vi.restoreAllMocks();
});

describe("Stage 3 Unified Dexie history engine", () => {
  it("records creating, updating, and deleting workspace & account rows and supports undo/redo", async () => {
    const task = await withHistory("add task", () =>
      createTask({ listId: null, title: "Write tests" })
    );
    expect((await listAllTasks()).some((t) => t.id === task.id)).toBe(true);
    expect(getHistoryState().canUndo).toBe(true);
    expect(getHistoryState().undoLabel).toBe("add task");

    // Undo creation removes task
    const u1 = await undo();
    expect(u1.ok).toBe(true);
    expect((await listAllTasks()).some((t) => t.id === task.id)).toBe(false);
    expect(getHistoryState().canRedo).toBe(true);

    // Redo restores task
    const r1 = await redo();
    expect(r1.ok).toBe(true);
    expect((await listAllTasks()).some((t) => t.id === task.id)).toBe(true);

    // Account-level reminder creation & undo
    const rem = await withHistory("add reminder", () =>
      createReminder({
        message: "Stretch",
        triggerAt: Date.now() + 60_000,
        timed: true,
        linkedEntityType: null,
        linkedEntityId: null,
      })
    );
    expect((await listReminders()).some((r) => r.id === rem.id)).toBe(true);
    await undo();
    expect((await listReminders()).some((r) => r.id === rem.id)).toBe(false);
    await redo();
    expect((await listReminders()).some((r) => r.id === rem.id)).toBe(true);
  });

  it("caps history at 50 entries, clears redo on new actions, and ignores excluded tables", async () => {
    for (let i = 0; i < MAX_HISTORY_ENTRIES + 8; i++) {
      await withHistory(`note ${i}`, () =>
        createNote({ folderId: null, title: `Note ${i}`, body: "" })
      );
    }
    expect(getHistoryState().undoCount).toBe(MAX_HISTORY_ENTRIES);

    // Undo once then perform a new action -> redo stack clears
    await undo();
    expect(getHistoryState().canRedo).toBe(true);
    await withHistory("fresh note", () =>
      createNote({ folderId: null, title: "Fresh", body: "" })
    );
    expect(getHistoryState().canRedo).toBe(false);

    // Excluded tables (drafts, settings, activityLog) do NOT push history entries
    clearHistory();
    await db.settings.put({ key: "test_excluded_key", value: "abc" });
    await db.drafts.put({
      id: "draft_1",
      entityType: "note",
      entityId: "n1",
      payload: "wip",
      updatedAt: Date.now(),
    } as any);
    flushPendingHistory();
    expect(getHistoryState().undoCount).toBe(0);
  });

  it("records deletion tombstones so mergeSnapshots never resurrects deleted items", async () => {
    const note = await withHistory("add note", () =>
      createNote({ folderId: null, title: "Old note", body: "body" })
    );
    const snapBeforeDelete = await exportSnapshot();

    // Ensure tombstone timestamp is strictly newer than row updatedAt
    await new Promise((r) => setTimeout(r, 10));
    await withHistory("delete note", async () => {
      await db.notes.delete(note.id);
    });

    const tKey = tombstoneKey("workspace", DEFAULT_WORKSPACE_ID, "notes", note.id);
    expect(getTombstones()[tKey]).toBeTypeOf("number");

    const localAfterDelete = await exportSnapshot();
    const merged = mergeSnapshots(localAfterDelete, snapBeforeDelete);
    const mergedNotes = merged.data.notes ?? [];
    expect(mergedNotes.some((n: any) => n.id === note.id)).toBe(false);

    // Snapshot import clears history without recording synthetic mutations
    const sampleSnap: Snapshot = {
      ...snapBeforeDelete,
      metadata: { ...snapBeforeDelete.metadata, version: SNAPSHOT_VERSION },
    };
    await importSnapshot(sampleSnap);
    expect(getHistoryState().undoCount).toBe(0);
    expect((await listAllNotes()).some((n) => n.id === note.id)).toBe(true);
  });

  it("cancels deferred Google Drive media deletion when Undo is triggered within the window", async () => {
    const deleteSpy = vi
      .spyOn(driveMedia, "deleteMediaFileFromDrive")
      .mockResolvedValue(undefined);
    setDeferredDriveDeleteDelayForTest(70);

    const nowMs = Date.now();
    await db.mediaItems.put({
      id: "media_1",
      title: "Photo",
      fileName: "photo.png",
      kind: "image",
      mimeType: "image/png",
      size: 100,
      driveFileId: "drive_file_123",
      driveUrl: "https://drive.google.com/file/d/drive_file_123/view",
      driveRoute: "Panga/Media/photo.png",
      uploadStatus: "uploaded",
      tags: [],
      createdAt: nowMs,
      updatedAt: nowMs,
      syncStatus: "synced",
    });
    clearHistory();

    await deleteMediaItem("media_1", { deleteFromDrive: true, token: "tok_test" });
    expect(await db.mediaItems.get("media_1")).toBeUndefined();
    expect(deleteSpy).not.toHaveBeenCalled();

    // Undo immediately before 70ms elapses
    await undo();
    expect(await db.mediaItems.get("media_1")).toBeDefined();

    // Wait beyond 70ms and verify Drive delete was cancelled
    await new Promise((r) => setTimeout(r, 120));
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("restores a whole deleted workspace and its records on Undo", async () => {
    const ws = await createWorkspace("Side Project");
    await createNote({ folderId: null, title: "Launch plan", body: "Step 1" });
    expect((await listAllNotes()).map((n) => n.title)).toContain("Launch plan");

    clearHistory();
    await deleteWorkspace(ws.id);
    expect(listWorkspaces().some((w) => w.id === ws.id)).toBe(false);

    const undone = await undo();
    expect(undone.ok).toBe(true);
    expect(listWorkspaces().some((w) => w.id === ws.id)).toBe(true);

    await switchWorkspace(ws.id);
    expect((await listAllNotes()).map((n) => n.title)).toContain("Launch plan");
  });
});

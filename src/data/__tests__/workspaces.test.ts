import "fake-indexeddb/auto";
import Dexie from "dexie";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetGuestSession } from "../../auth/session";
import { createNote, listAllNotes } from "../notes";
import { getAIApiKey, getAIProvider, setAIApiKey, setAIProvider } from "../settings";
import {
  archiveWorkspace,
  archiveWorkspaces,
  createWorkspace,
  deleteWorkspace,
  deleteWorkspaceForever,
  deleteWorkspaces,
  getActiveWorkspaceId,
  listActiveWorkspaces,
  listArchivedWorkspaces,
  listDeletedWorkspaces,
  listWorkspaces,
  purgeExpiredDeletedWorkspaces,
  renameWorkspace,
  restoreDeletedWorkspace,
  setWorkspacesParent,
  switchWorkspace,
  unarchiveWorkspace,
  unarchiveWorkspaces,
} from "../workspaces";
import { DEFAULT_WORKSPACE_ID, DELETED_WORKSPACE_RETENTION_MS } from "../workspaceState";
import { exportSnapshot, importSnapshot } from "../../sync/snapshot";

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
});

describe("workspaces", () => {
  it("starts with one default workspace", () => {
    expect(listWorkspaces()).toEqual([{ id: DEFAULT_WORKSPACE_ID, name: "Main" }]);
    expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
  });

  it("swaps the visible dataset on switch and keeps BYOK settings shared", async () => {
    await setAIProvider("groq");
    await setAIApiKey("gemini", "gem-key-1");
    await createNote({ folderId: null, title: "Main note", body: "in main" });

    const second = await createWorkspace("Research Hub");
    expect(getActiveWorkspaceId()).toBe(second.id);
    expect(await listAllNotes()).toHaveLength(0);
    // Credentials follow the account, not the workspace.
    expect(await getAIApiKey("gemini")).toBe("gem-key-1");
    expect(await getAIProvider()).toBe("groq");

    await createNote({ folderId: null, title: "Research note", body: "in research" });
    expect((await listAllNotes()).map((n) => n.title)).toEqual(["Research note"]);

    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    expect((await listAllNotes()).map((n) => n.title)).toEqual(["Main note"]);
    expect(await getAIApiKey("gemini")).toBe("gem-key-1");
  });

  it("renames and deletes a workspace, never the default", async () => {
    const ws = await createWorkspace("Drafts");
    renameWorkspace(ws.id, "Drafts 2");
    expect(listWorkspaces().find((w) => w.id === ws.id)?.name).toBe("Drafts 2");

    await deleteWorkspace(DEFAULT_WORKSPACE_ID);
    expect(listWorkspaces().some((w) => w.id === DEFAULT_WORKSPACE_ID)).toBe(true);

    await deleteWorkspace(ws.id);
    expect(listWorkspaces().some((w) => w.id === ws.id)).toBe(false);
    expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
  });

  it("bulk deletes multiple selected workspaces while protecting Main", async () => {
    const w1 = await createWorkspace("One");
    const w2 = await createWorkspace("Two");
    const w3 = await createWorkspace("Three");
    expect(getActiveWorkspaceId()).toBe(w3.id);

    const count = await deleteWorkspaces([DEFAULT_WORKSPACE_ID, w1.id, w3.id]);
    expect(count).toBe(2);
    expect(listWorkspaces().map((w) => w.name)).toEqual(["Main", "Two"]);
    expect(listDeletedWorkspaces().map((w) => w.name).sort()).toEqual(["One", "Three"]);
    // Switches to the nearest remaining active workspace ("Two")
    expect(getActiveWorkspaceId()).toBe(w2.id);
  });

  it("soft-deletes to Recently deleted, restores, deletes forever, purges after 30 days, and enforces 40-char names", async () => {
    const ws = await createWorkspace("Archiveable");
    await createNote({ folderId: null, title: "Keep me", body: "30 day hold" });
    expect(() => renameWorkspace(ws.id, "x".repeat(41))).toThrow(/40 characters/i);

    await deleteWorkspace(ws.id);
    expect(listWorkspaces().some((w) => w.id === ws.id)).toBe(false);
    expect(listDeletedWorkspaces().some((w) => w.id === ws.id)).toBe(true);

    // Restore returns it to the active list with data intact
    expect(restoreDeletedWorkspace(ws.id)).toBe(true);
    expect(listActiveWorkspaces().some((w) => w.id === ws.id)).toBe(true);
    await switchWorkspace(ws.id);
    expect((await listAllNotes()).map((n) => n.title)).toEqual(["Keep me"]);

    // Deleting from Archived also moves to Recently deleted
    await archiveWorkspace(ws.id);
    expect(listArchivedWorkspaces().some((w) => w.id === ws.id)).toBe(true);
    await deleteWorkspace(ws.id);
    expect(listArchivedWorkspaces().some((w) => w.id === ws.id)).toBe(false);
    expect(listDeletedWorkspaces().some((w) => w.id === ws.id)).toBe(true);

    // Purge does not remove before 30 days, removes at/after 30 days
    const now = Date.now();
    expect(await purgeExpiredDeletedWorkspaces(now + DELETED_WORKSPACE_RETENTION_MS - 60_000)).toBe(0);
    expect(await purgeExpiredDeletedWorkspaces(now + DELETED_WORKSPACE_RETENTION_MS + 1000)).toBe(1);
    expect(listDeletedWorkspaces()).toEqual([]);

    // Delete forever removes immediately
    const temp = await createWorkspace("Temp");
    await deleteWorkspace(temp.id);
    expect(await deleteWorkspaceForever(temp.id)).toBe(true);
    expect(listDeletedWorkspaces()).toEqual([]);
  });

  it("moves selected workspaces under a parent or back to top-level while preventing cycles and duplicates", async () => {
    const work = await createWorkspace("Work");
    const a = await createWorkspace("Alpha");
    const b = await createWorkspace("Beta");
    const nestedChild = await createWorkspace("Sub", { parentWorkspaceId: a.id });

    expect(setWorkspacesParent([a.id, b.id], work.id)).toBe(2);
    expect(listWorkspaces().find((w) => w.id === a.id)?.parentWorkspaceId).toBe(work.id);
    expect(listWorkspaces().find((w) => w.id === b.id)?.parentWorkspaceId).toBe(work.id);

    // Cannot move a parent under itself or its own descendant
    expect(() => setWorkspacesParent([a.id], a.id)).toThrow(/under itself/i);
    expect(() => setWorkspacesParent([a.id], nestedChild.id)).toThrow(/subworkspace/i);

    // Cannot move another identically named workspace under the same parent
    const dupHome = await createWorkspace("Home");
    const alphaUnderHome = await createWorkspace("Alpha", { parentWorkspaceId: dupHome.id });
    expect(() => setWorkspacesParent([alphaUnderHome.id], work.id)).toThrow(/already exists/i);

    // Move back to top level
    expect(setWorkspacesParent([a.id, b.id], null)).toBe(2);
    expect(listWorkspaces().find((w) => w.id === a.id)?.parentWorkspaceId).toBeUndefined();
    expect(listWorkspaces().find((w) => w.id === b.id)?.parentWorkspaceId).toBeUndefined();
  });

  it("exports and restores every workspace in one snapshot", async () => {
    await createNote({ folderId: null, title: "Main note", body: "a" });
    const ws = await createWorkspace("Ideas");
    await createNote({ folderId: null, title: "Idea note", body: "b" });

    const snap = await exportSnapshot();
    expect(snap.workspaces?.items.map((w) => w.name).sort()).toEqual(["Ideas", "Main"]);
    expect(getActiveWorkspaceId()).toBe(ws.id);

    localStorage.clear();
    await importSnapshot(JSON.parse(JSON.stringify(snap)));
    expect(listWorkspaces().map((w) => w.name).sort()).toEqual(["Ideas", "Main"]);
    expect((await listAllNotes()).map((n) => n.title)).toEqual(["Idea note"]);
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    expect((await listAllNotes()).map((n) => n.title)).toEqual(["Main note"]);
  });

  it("archives and unarchives workspaces while protecting Main and preserving data", async () => {
    const w1 = await createWorkspace("Client X");
    await createNote({ folderId: null, title: "Client X spec", body: "keep me" });
    const w2 = await createWorkspace("Archive Test 2");
    expect(getActiveWorkspaceId()).toBe(w2.id);

    expect(await archiveWorkspace(DEFAULT_WORKSPACE_ID)).toBe(false);
    expect(await archiveWorkspaces([DEFAULT_WORKSPACE_ID, w1.id, w2.id])).toBe(2);
    expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
    expect(listActiveWorkspaces().map((w) => w.name)).toEqual(["Main"]);
    expect(listArchivedWorkspaces().map((w) => w.name).sort()).toEqual(["Archive Test 2", "Client X"]);

    const snap = await exportSnapshot();
    localStorage.clear();
    await importSnapshot(JSON.parse(JSON.stringify(snap)));
    expect(listArchivedWorkspaces().map((w) => w.name).sort()).toEqual(["Archive Test 2", "Client X"]);

    expect(unarchiveWorkspace(w1.id)).toBe(true);
    expect(listActiveWorkspaces().map((w) => w.name).sort()).toEqual(["Client X", "Main"]);
    expect(unarchiveWorkspaces([w2.id])).toBe(1);
    expect(listArchivedWorkspaces()).toEqual([]);

    await switchWorkspace(w1.id);
    expect((await listAllNotes()).map((n) => n.title)).toEqual(["Client X spec"]);
  });
});

describe("v14 task list flattening", () => {
  it("keeps the folder name as a title prefix when lists leave their folders", async () => {
    vi.resetModules();
    localStorage.clear();
    localStorage.setItem("panga_guest", "1");
    localStorage.setItem("panga_session_user_id", "guest_migrate_test");
    const name = "panga-db-guest_migrate_test";

    const old = new Dexie(name);
    old.version(13).stores({
      taskLists: "id, folderId, order, updatedAt, syncStatus",
      taskListFolders: "id, parentFolderId, order, updatedAt, syncStatus",
    });
    await old.open();
    await old.table("taskListFolders").bulkAdd([
      { id: "f1", title: "Inbox", parentFolderId: null, order: 0 },
      { id: "f2", title: "Home", parentFolderId: null, order: 1 },
      { id: "f3", title: "Garden", parentFolderId: "f2", order: 0 },
    ]);
    await old.table("taskLists").bulkAdd([
      { id: "l1", title: "Quick", folderId: "f1", order: 0 },
      { id: "l2", title: "Weeding", folderId: "f3", order: 1 },
      { id: "l3", title: "Loose", folderId: null, order: 2 },
    ]);
    old.close();

    const fresh = await import("../db");
    await fresh.db.open();
    const lists = await fresh.db.taskLists.orderBy("order").toArray();
    expect(lists.map((l) => [l.title, l.folderId])).toEqual([
      ["Quick", null],
      ["Home / Garden / Weeding", null],
      ["Loose", null],
    ]);
    fresh.db.close();
  });
});

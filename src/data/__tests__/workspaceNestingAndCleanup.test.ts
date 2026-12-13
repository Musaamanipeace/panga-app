import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { getSessionUserId, resetGuestSession } from "../../auth/session";
import { db, removeUntouchedLegacyTemplates, runInWorkspaceDb, switchWorkspaceDb } from "../db";
import { createNote, listAllNotes } from "../notes";
import { createTaskList, listTaskLists } from "../taskLists";
import { createLink, listAllLinks } from "../links";
import { addThought, listThoughts } from "../thoughts";
import {
  createWorkspace,
  deleteWorkspace,
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listWorkspaces,
  setWorkspaceParent,
  switchWorkspace,
} from "../workspaces";
import { DEFAULT_WORKSPACE_ID, replaceWorkspaceEntries } from "../workspaceState";
import { moveItemToWorkspace } from "../workspaceMove";
import { createMediaFromFile, listMediaItems } from "../media";

describe("workspace nesting, Main move workflow & legacy template removal", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await resetGuestSession();
    replaceWorkspaceEntries([{ id: DEFAULT_WORKSPACE_ID, name: "Main" }]);
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    await db.open();
    await Promise.all([
      db.notes.clear(),
      db.noteFolders.clear(),
      db.taskLists.clear(),
      db.tasks.clear(),
      db.links.clear(),
      db.linkFolders.clear(),
      db.trainOfThought.clear(),
      db.mediaItems.clear(),
      db.mediaBlobs.clear(),
    ]);
  });

  it("supports parent/subworkspace nesting, cycle prevention, and child reparenting on deletion", async () => {
    const eng = await createWorkspace("Engineering");
    const frontend = await createWorkspace("Frontend", { parentWorkspaceId: eng.id });
    const ui = await createWorkspace("Design System", { parentWorkspaceId: frontend.id });

    // Cycle attempt: trying to set Engineering's parent to its grandchild UI should be ignored
    setWorkspaceParent(eng.id, ui.id);
    const itemsAfterCycleAttempt = listWorkspaces();
    expect(itemsAfterCycleAttempt.find((w) => w.id === eng.id)?.parentWorkspaceId).toBeUndefined();
    expect(formatWorkspaceLabel(ui, itemsAfterCycleAttempt)).toBe("Engineering / Frontend / Design System");

    // Delete middle parent -> Design System should reparent up to Engineering
    await deleteWorkspace(frontend.id);
    const afterDelete = listWorkspaces();
    const uiAfter = afterDelete.find((w) => w.id === ui.id);
    expect(uiAfter?.parentWorkspaceId).toBe(eng.id);
    expect(formatWorkspaceLabel(uiAfter!, afterDelete)).toBe("Engineering / Design System");
  });

  it("creates new workspaces completely blank without starter folders or template metadata", async () => {
    const dev = await createWorkspace("Work");
    expect(dev).toBeDefined();
    expect("templateId" in dev).toBe(false);

    await switchWorkspace(dev.id);
    expect(await listAllNotes()).toHaveLength(0);
    expect(await listTaskLists()).toHaveLength(0);
    expect(await listAllLinks()).toHaveLength(0);
  });

  it("removes untouched legacy template workspaces and folders while preserving user-modified ones", async () => {
    const dailyId = "w_legacy_daily";
    const socialId = "w_legacy_social";
    const untouchedDevId = "w_legacy_dev_untouched";
    const customDevId = "w_legacy_dev_edited";
    const wsKey = `panga_workspaces_${getSessionUserId() ?? "guest"}`;
    localStorage.setItem(
      wsKey,
      JSON.stringify([
        { id: DEFAULT_WORKSPACE_ID, name: "Main" },
        { id: dailyId, name: "Daily routine", templateId: "daily-routine" },
        { id: socialId, name: "Social events", templateId: "social-events" },
        { id: untouchedDevId, name: "Developer", templateId: "developer" },
        { id: customDevId, name: "Developer (Edited)", templateId: "developer" },
      ])
    );

    await runInWorkspaceDb(
      socialId,
      async (conn) => {
        await conn.noteFolders.add({
          id: "nf_ev",
          parentFolderId: null,
          title: "Event plans",
          order: 0,
          createdAt: 1,
          updatedAt: 1,
          syncStatus: "pending",
        });
        await conn.linkFolders.add({
          id: "lf_ev",
          parentFolderId: null,
          title: "Venues & invites",
          order: 0,
          createdAt: 1,
          updatedAt: 1,
          syncStatus: "pending",
        });
        await conn.taskLists.add({
          id: "tl_ev",
          folderId: null,
          title: "Upcoming events",
          description: "Guest lists, timings, and follow-ups.",
          order: 0,
          createdAt: 1,
          updatedAt: 1,
          syncStatus: "pending",
        });
      },
      { ensureExists: true }
    );

    await runInWorkspaceDb(
      untouchedDevId,
      async (conn) => {
        await conn.noteFolders.add({
          id: "nf_dev_clean",
          parentFolderId: null,
          title: "Dev reference",
          order: 0,
          createdAt: 1,
          updatedAt: 1,
          syncStatus: "pending",
        });
        await conn.notes.add({
          id: "note_dev_clean",
          folderId: "nf_dev_clean",
          title: "Workspace scripts",
          body: "# Workspace scripts\n\nCommon scripts across projects (customize per repo):\n\n- **Dev server**: `npm run dev`\n- **Typecheck & build**: `npm run build`\n- **Lint**: `npm run lint`\n- **Tests**: `npm test`\n",
          tags: ["scripts", "dev"],
          createdAt: 1,
          updatedAt: 1,
          syncStatus: "pending",
        });
        await conn.taskLists.add({
          id: "tl_dev_clean",
          folderId: null,
          title: "Workspace scripts",
          order: 0,
          createdAt: 1,
          updatedAt: 1,
          syncStatus: "pending",
        });
        await conn.tasks.add({
          id: "t_dev_clean",
          listId: "tl_dev_clean",
          parentId: null,
          title: "npm run dev",
          notes: "",
          status: "active",
          completed: false,
          dueDate: null,
          order: 0,
          tags: ["scripts"],
          createdAt: 1,
          updatedAt: 1,
          syncStatus: "pending",
        });
      },
      { ensureExists: true }
    );

    await runInWorkspaceDb(
      customDevId,
      async (conn) => {
        await conn.noteFolders.add({
          id: "nf_dev_ref",
          parentFolderId: null,
          title: "Dev reference",
          order: 0,
          createdAt: 1,
          updatedAt: 1,
          syncStatus: "pending",
        });
        await conn.notes.add({
          id: "note_user_edited",
          folderId: "nf_dev_ref",
          title: "Git commands",
          body: "# Git commands\n\nCustom company workflow",
          tags: ["git"],
          createdAt: 1,
          updatedAt: 2,
          syncStatus: "pending",
        });
      },
      { ensureExists: true }
    );

    await removeUntouchedLegacyTemplates();

    const remaining = listWorkspaces();
    expect(remaining.some((w) => w.id === dailyId)).toBe(false);
    expect(remaining.some((w) => w.id === socialId)).toBe(false);
    expect(remaining.some((w) => w.id === untouchedDevId)).toBe(false);
    expect(remaining.some((w) => w.id === customDevId)).toBe(true);
    const rawStored = JSON.parse(localStorage.getItem(wsKey) || "[]");
    expect(rawStored.every((w: Record<string, unknown>) => !("templateId" in w))).toBe(true);

    // User-edited note and its containing folder stay untouched
    await runInWorkspaceDb(customDevId, async (conn) => {
      expect(await conn.notes.get("note_user_edited")).toBeDefined();
      expect(await conn.noteFolders.get("nf_dev_ref")).toBeDefined();
    });
  });

  it("moves notes, taskLists, links, thoughts, and media from Main (Global) into a target workspace", async () => {
    const target = await createWorkspace("Work");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);

    const note = await createNote({ folderId: null, title: "Draft spec", body: "Move me" });
    const tl = await createTaskList({ folderId: null, title: "Release tasks" });
    const lnk = await createLink({ folderId: null, title: "Docs", url: "https://example.com" });
    const th = await addThought("Remember architecture doc");
    const med = await createMediaFromFile(new File(["imgdata"], "diagram.png", { type: "image/png" }));

    expect(await moveItemToWorkspace({ kind: "note", id: note.id, targetWorkspaceId: target.id })).toBe(true);
    expect(await moveItemToWorkspace({ kind: "taskList", id: tl.id, targetWorkspaceId: target.id })).toBe(true);
    expect(await moveItemToWorkspace({ kind: "link", id: lnk.id, targetWorkspaceId: target.id })).toBe(true);
    expect(await moveItemToWorkspace({ kind: "thought", id: th.id, targetWorkspaceId: target.id })).toBe(true);
    expect(await moveItemToWorkspace({ kind: "media", id: med.id, targetWorkspaceId: target.id })).toBe(true);

    // Source (Main) should no longer have those moved items
    expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
    expect((await listAllNotes()).some((n) => n.id === note.id)).toBe(false);
    expect((await listTaskLists()).some((l) => l.id === tl.id)).toBe(false);
    expect((await listAllLinks()).some((l) => l.id === lnk.id)).toBe(false);
    expect((await listThoughts(50)).some((t) => t.id === th.id)).toBe(false);
    expect((await listMediaItems()).some((m) => m.id === med.id)).toBe(false);

    // Target workspace should own all moved items (and media cached blob)
    await switchWorkspace(target.id);
    expect((await listAllNotes()).some((n) => n.id === note.id)).toBe(true);
    expect((await listTaskLists()).some((l) => l.id === tl.id)).toBe(true);
    expect((await listAllLinks()).some((l) => l.id === lnk.id)).toBe(true);
    expect((await listThoughts(50)).some((t) => t.id === th.id)).toBe(true);
    expect((await listMediaItems()).some((m) => m.id === med.id)).toBe(true);
    expect(await db.mediaBlobs.get(med.id)).toBeDefined();
  });
});

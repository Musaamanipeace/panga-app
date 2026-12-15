import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../../data/db";
import { accountDb } from "../../data/accountDb";
import * as chatMod from "../chat";
import {
  buildAgentSystemInstruction,
  executeAgentAction,
  executeReadCalls,
  executeUiCalls,
  parseAgentReply,
  parseWhen,
  runAgentTurn,
  sortActionsParentFirst,
  type AgentAction,
} from "../agent";
import { listAllNotes } from "../../data/notes";
import { listAllLinks } from "../../data/links";
import { listAllTasks } from "../../data/tasks";
import { listTaskLists } from "../../data/taskLists";
import { listTaskListFolders } from "../../data/taskListFolders";
import { listReminders } from "../../data/reminders";
import { listClips } from "../../data/clips";
import { createWorkspace, deleteWorkspace, getActiveWorkspaceId, switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../data/workspaceState";
import { getTheme, setTheme } from "../../theme/theme";
import { getOrbPrefs, setOrbSize } from "../../components/orb/orbPrefs";
import {
  clearAccountSettings,
  getAccountSetting,
  getOsNotificationsEnabled,
  getReminderSoundEnabled,
} from "../../data/accountSettings";
import { createNoteFolder } from "../../data/noteFolders";
import { addThought, listThoughts, updateThought } from "../../data/thoughts";
import * as snapshotMod from "../../sync/snapshot";

afterEach(async () => {
  vi.restoreAllMocks();
  await switchWorkspace(DEFAULT_WORKSPACE_ID);
  await Promise.all([
    db.taskListFolders.clear(),
    db.taskLists.clear(),
    db.tasks.clear(),
    db.noteFolders.clear(),
    db.notes.clear(),
    db.linkFolders.clear(),
    db.links.clear(),
    accountDb.reminderFolders.clear(),
    accountDb.reminders.clear(),
    db.resources.clear(),
    db.trainOfThought.clear(),
  ]);
  clearAccountSettings();
  setTheme("dark");
  setOrbSize("M");
});

describe("AI agent engine", () => {
  it("parses READ, UI, and ACTION directives cleanly (including bullet/numbered prefixes)", () => {
    const reply = `Checking your notes now.
1. READ:{"tool":"search","query":"passport"}
- UI:{"tool":"navigate","tab":"Notes"}
* ACTION:{"type":"create_note","description":"Create note 'Trip'","data":{"title":"Trip","body":"Pack passport"}}`;

    const parsed = parseAgentReply(reply);
    expect(parsed.cleanText).toBe("Checking your notes now.");
    expect(parsed.reads).toEqual([{ tool: "search", query: "passport" }]);
    expect(parsed.uiCalls).toEqual([{ tool: "navigate", tab: "Notes" }]);
    expect(parsed.actions).toHaveLength(1);
    expect(parsed.actions[0].type).toBe("create_note");
  });

  it("explicitly forbids legacy projects, milestones, resources tab, and fake execution prose", async () => {
    const prompt = await buildAgentSystemInstruction("/home?tab=Notes");
    expect(prompt).not.toContain("create_project");
    expect(prompt).not.toContain("create_milestone");
    expect(prompt).not.toContain("create_insight");
    expect(prompt).toContain("NO projects, NO milestones, and NO resources tab");
    expect(prompt).toContain('NEVER write "Approved"');
    expect(prompt).toContain("TaskFlow");
    expect(prompt).toContain("Notes");
  });

  it("sorts parent-first and resolves folderName -> listName chains (clean -> compound -> sweep/mop/dig) with full Undo", async () => {
    const unsorted: AgentAction[] = [
      { type: "create_task", description: "Add sweep", data: { title: "sweep", listName: "compound" } },
      { type: "create_task", description: "Add mop", data: { title: "mop", listName: "compound" } },
      { type: "create_task", description: "Add dig", data: { title: "dig", listName: "compound" } },
      { type: "create_task_list", description: "Create compound list", data: { title: "compound", folderName: "clean" } },
      { type: "create_task_list_folder", description: "Create clean folder", data: { title: "clean" } },
    ];

    const sorted = sortActionsParentFirst(unsorted);
    expect(sorted.map((a) => a.type)).toEqual([
      "create_task_list_folder",
      "create_task_list",
      "create_task",
      "create_task",
      "create_task",
    ]);

    // Approving a child before its named parent exists fails cleanly
    await expect(executeAgentAction(sorted[1])).rejects.toThrow(/clean/);

    // Sequential execution in sorted order resolves folder -> list -> tasks
    const undos: Array<() => Promise<void>> = [];
    for (const act of sorted) {
      const exec = await executeAgentAction(act);
      if (exec.undo) undos.push(exec.undo);
    }

    const folders = await listTaskListFolders();
    const lists = await listTaskLists();
    const tasks = await listAllTasks();

    expect(folders).toHaveLength(1);
    expect(folders[0].title).toBe("clean");
    expect(lists).toHaveLength(1);
    expect(lists[0].title).toBe("compound");
    expect(lists[0].folderId).toBe(folders[0].id);
    expect(tasks.map((t) => t.title)).toEqual(expect.arrayContaining(["sweep", "mop", "dig"]));
    expect(tasks.every((t) => t.listId === lists[0].id)).toBe(true);

    // Reverse undo removes everything cleanly
    for (const u of undos.reverse()) await u();
    expect(await listAllTasks()).toHaveLength(0);
    expect(await listTaskLists()).toHaveLength(0);
    expect(await listTaskListFolders()).toHaveLength(0);
  });

  it("runs multi-step READ loop via runAgentTurn and sorts returned actions", async () => {
    const spy = vi
      .spyOn(chatMod, "chatCompletion")
      .mockResolvedValueOnce({
        text: 'Let me check your task lists first.\nREAD:{"tool":"list_tasks","listId":null}',
        provider: "gemini",
        model: "gemini-2.5-flash",
      })
      .mockResolvedValueOnce({
        text: `I can create that structure for you.
ACTION:{"type":"create_task","description":"Add sweep","data":{"title":"sweep","listName":"compound"}}
ACTION:{"type":"create_task_list","description":"Create compound list","data":{"title":"compound","folderName":"clean"}}
ACTION:{"type":"create_task_list_folder","description":"Create clean folder","data":{"title":"clean"}}`,
        provider: "gemini",
        model: "gemini-2.5-flash",
      });

    const navigate = vi.fn();
    const turn = await runAgentTurn(
      [{ role: "user", content: "create a tasklist folder called clean and list compound with sweep" }],
      "/home",
      navigate
    );

    expect(spy).toHaveBeenCalledTimes(2);
    expect(turn.clarify).toBeNull();
    expect(turn.cleanText).toBe("I can create that structure for you.");
    expect(turn.actions.map((a) => a.type)).toEqual([
      "create_task_list_folder",
      "create_task_list",
      "create_task",
    ]);
  });

  it("executes note, link, task list, task, and reminder writes with working Undo", async () => {
    // Task list + task
    const listRes = await executeAgentAction({
      type: "create_task_list",
      description: "Create Groceries list",
      data: { title: "Groceries" },
    });
    const lists = await listTaskLists();
    expect(lists.map((l) => l.title)).toContain("Groceries");

    const taskRes = await executeAgentAction({
      type: "create_task",
      description: "Add Milk",
      data: { listId: lists[0].id, title: "Buy milk" },
    });
    expect((await listAllTasks()).map((t) => t.title)).toContain("Buy milk");

    await taskRes.undo!();
    expect(await listAllTasks()).toHaveLength(0);

    await listRes.undo!();
    expect(await listTaskLists()).toHaveLength(0);

    // Note create + append + undo + delete + undo
    const noteRes = await executeAgentAction({
      type: "create_note",
      description: "Create note",
      data: { title: "Ideas", body: "Line 1" },
    });
    const noteId = (await listAllNotes())[0].id;
    const appendRes = await executeAgentAction({
      type: "update_note",
      description: "Append to note",
      data: { id: noteId, appendBody: "Line 2" },
    });
    expect((await listAllNotes())[0].body).toBe("Line 1\nLine 2");

    await appendRes.undo!();
    expect((await listAllNotes())[0].body).toBe("Line 1");

    const delNoteRes = await executeAgentAction({
      type: "delete_note",
      description: "Delete note",
      data: { id: noteId },
    });
    expect(await listAllNotes()).toHaveLength(0);
    await delNoteRes.undo!();
    expect(await listAllNotes()).toHaveLength(1);
    await noteRes.undo!();
    expect(await listAllNotes()).toHaveLength(0);

    // Link
    const linkRes = await executeAgentAction({
      type: "create_link",
      description: "Save link",
      data: { url: "example.com/docs", title: "Example Docs" },
    });
    expect((await listAllLinks())[0].url).toBe("https://example.com/docs");
    await linkRes.undo!();
    expect(await listAllLinks()).toHaveLength(0);

    // Reminder
    const remRes = await executeAgentAction({
      type: "create_reminder",
      description: "Set reminder",
      data: { message: "Call dentist", triggerAt: "2026-11-24T09:00:00" },
    });
    expect((await listReminders())[0].message).toBe("Call dentist");
    await remRes.undo!();
    expect(await listReminders()).toHaveLength(0);
  });

  it("supports search read tool and clipboard copy/paste with Undo", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue("https://panga.app/guide");
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText, readText },
      configurable: true,
    });

    await executeAgentAction({
      type: "create_note",
      description: "Create note",
      data: { title: "Passport renewal", body: "Appointment on Friday" },
    });

    const searchOut = await executeReadCalls([{ tool: "search", query: "passport" }]);
    expect(searchOut).toContain("Passport renewal");

    const copyRes = await executeAgentAction({
      type: "copy_text",
      description: "Copy text",
      data: { text: "Appointment on Friday", saveToClipboardTab: true },
    });
    expect(writeText).toHaveBeenCalledWith("Appointment on Friday");
    expect(await listClips()).toHaveLength(1);
    await copyRes.undo!();
    expect(await listClips()).toHaveLength(0);

    const pasteRes = await executeAgentAction({
      type: "paste_from_system_clipboard",
      description: "Paste link from clipboard",
      data: { target: "link" },
    });
    expect((await listAllLinks())[0].url).toBe("https://panga.app/guide");
    await pasteRes.undo!();
    expect(await listAllLinks()).toHaveLength(0);
  });

  it("supports update_settings (theme, notificationTone, orbSize) with Undo", async () => {
    setTheme("dark");
    setOrbSize("M");
    const settingsEvent = vi.fn();
    window.addEventListener("panga-settings-updated", settingsEvent);

    const res = await executeAgentAction({
      type: "update_settings",
      description: "Switch to light theme, XL Orb, chime tone",
      data: {
        theme: "light",
        orbSize: "XL",
        notificationTone: "chime",
        osNotificationsEnabled: false,
      },
    });

    expect(getTheme()).toBe("light");
    expect(getOrbPrefs().size).toBe("XL");
    expect(getReminderSoundEnabled()).toBe(true);
    expect(getOsNotificationsEnabled()).toBe(false);
    expect(getAccountSetting<string>("defaultReminderTone")).toBe("chime");
    expect(settingsEvent).toHaveBeenCalled();

    await res.undo!();
    expect(getTheme()).toBe("dark");
    expect(getOrbPrefs().size).toBe("M");
    expect(getOsNotificationsEnabled()).toBe(true);
    expect(getAccountSetting<string>("defaultReminderTone")).toBe("default");
    window.removeEventListener("panga-settings-updated", settingsEvent);
  });

  it("supports switch_workspace, open_item, export_backup, and move_item_to_workspace with Undo", async () => {
    const ws = await createWorkspace("Agent Target");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    try {
      const prompt = await buildAgentSystemInstruction("/home", {
        groups: ["core", "tasks", "settings"],
      });
      expect(prompt).toContain("Agent Target");
      expect(prompt).toContain("update_settings");
      expect(prompt).toContain("move_item_to_workspace");

      // Create a note inside a folder and a task list + linked thought in default workspace
      const noteFolder = await createNoteFolder({ title: "Work Docs" });
      await executeAgentAction({
        type: "create_note",
        description: "Create note",
        data: { title: "Roadmap", body: "Q4 goals", folderId: noteFolder.id },
      });
      const note = (await listAllNotes())[0];

      await executeAgentAction({
        type: "create_task_list",
        description: "Create list",
        data: { title: "Launch" },
      });
      const list = (await listTaskLists())[0];

      const thought = await addThought("Follow up with design");
      await updateThought(thought.id, { taskId: "linked-task-id" });

      // open_item for note & task_list
      const navSpy = vi.fn();
      const openNote = await executeAgentAction(
        { type: "open_item", description: "Open Roadmap", data: { kind: "note", id: note.id } },
        { navigate: navSpy }
      );
      expect(navSpy).toHaveBeenCalledWith(expect.stringContaining(`tab=Notes`));
      expect(navSpy).toHaveBeenCalledWith(expect.stringContaining(`note=${note.id}`));
      expect(openNote.summary).toContain("Roadmap");

      const navEventSpy = vi.fn();
      window.addEventListener("panga-navigate", navEventSpy);
      await executeAgentAction({
        type: "open_item",
        description: "Open Launch list",
        data: { kind: "task_list", id: list.id },
      });
      expect(navEventSpy).toHaveBeenCalled();
      window.removeEventListener("panga-navigate", navEventSpy);

      await expect(
        executeAgentAction({ type: "open_item", description: "Missing", data: { kind: "note", id: "nope" } })
      ).rejects.toThrow(/not found/i);

      // export_backup
      const dlSpy = vi.spyOn(snapshotMod, "downloadSnapshot").mockResolvedValue(new Blob(["{}"]));
      const exportRes = await executeAgentAction({
        type: "export_backup",
        description: "Export JSON backup",
        data: {},
      });
      expect(dlSpy).toHaveBeenCalledTimes(1);
      expect(exportRes.summary).toContain("Exported JSON backup");

      // move_item_to_workspace for note (restores folderId on Undo) and thought (clears stale links and restores on Undo)
      const moveNoteRes = await executeAgentAction({
        type: "move_item_to_workspace",
        description: "Move Roadmap note to Agent Target",
        data: { kind: "note", id: note.id, targetWorkspaceName: "Agent Target" },
      });
      expect(await listAllNotes()).toHaveLength(0);

      const moveThoughtRes = await executeAgentAction({
        type: "move_item_to_workspace",
        description: "Move thought to Agent Target",
        data: { kind: "thought", id: thought.id, targetWorkspaceId: ws.id },
      });
      expect(await listThoughts()).toHaveLength(0);

      // switch_workspace to Agent Target and verify items arrived
      const switchRes = await executeAgentAction({
        type: "switch_workspace",
        description: "Switch to Agent Target",
        data: { workspaceName: "Agent Target" },
      });
      expect(getActiveWorkspaceId()).toBe(ws.id);
      expect((await listAllNotes()).map((n) => n.title)).toContain("Roadmap");
      const movedThoughts = await listThoughts();
      expect(movedThoughts).toHaveLength(1);
      expect(movedThoughts[0].taskId).toBeNull();

      // Undo switch_workspace -> returns to default workspace
      await switchRes.undo!();
      expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);

      // Undo moves -> restores note with original folderId and thought with original taskId
      await moveNoteRes.undo!();
      await moveThoughtRes.undo!();
      const restoredNotes = await listAllNotes();
      expect(restoredNotes).toHaveLength(1);
      expect(restoredNotes[0].folderId).toBe(noteFolder.id);
      const restoredThoughts = await listThoughts();
      expect(restoredThoughts).toHaveLength(1);
      expect(restoredThoughts[0].taskId).toBe("linked-task-id");
    } finally {
      await switchWorkspace(DEFAULT_WORKSPACE_ID);
      await deleteWorkspace(ws.id);
    }
  });

  it("supports deep-link UI navigate parameters and open_item for task, reminder, link, and media items", async () => {
    const navSpy = vi.fn();
    const summaries = executeUiCalls(
      [
        {
          tool: "navigate",
          tab: "Reminders",
          view: "overdue",
          reminderId: "rem-1",
        },
        {
          tool: "navigate",
          tab: "Task lists",
          listId: "list-9",
          taskId: "task-9",
        },
      ],
      navSpy
    );
    expect(navSpy).toHaveBeenNthCalledWith(1, "/home?tab=TaskFlow&view=overdue&reminder=rem-1");
    expect(navSpy).toHaveBeenNthCalledWith(2, "/home?tab=TaskFlow&task=task-9");
    expect(summaries).toEqual(["Opened Reminders", "Opened TaskFlow"]);

    await executeAgentAction({
      type: "create_task_list",
      description: "Create Ops list",
      data: { title: "Ops" },
    });
    const list = (await listTaskLists())[0];
    await executeAgentAction({
      type: "create_task",
      description: "Create deploy task",
      data: { listId: list.id, title: "Deploy certs" },
    });
    const task = (await listAllTasks())[0];
    await executeAgentAction({
      type: "create_reminder",
      description: "Create overdue reminder",
      data: { message: "Check server", triggerAt: new Date(Date.now() - 86_400_000).toISOString() },
    });
    const reminder = (await listReminders())[0];
    await executeAgentAction({
      type: "create_link",
      description: "Create docs link",
      data: { url: "https://example.com/ops", title: "Ops Guide" },
    });
    const link = (await listAllLinks())[0];
    await db.mediaItems.put({
      id: "media-demo",
      title: "Architecture diagram",
      fileName: "arch.png",
      mimeType: "image/png",
      size: 1024,
      kind: "image",
      notes: "",
      tags: [],
      driveFileId: null,
      driveUrl: null,
      driveRoute: "panga/media/arch.png",
      uploadStatus: "pending",
      uploadError: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      syncStatus: "pending",
    });

    const openNav = vi.fn();
    await executeAgentAction(
      { type: "open_item", description: "Open task", data: { kind: "task", id: task.id } },
      { navigate: openNav }
    );
    expect(openNav).toHaveBeenLastCalledWith(`/home?tab=TaskFlow&task=${task.id}`);

    await executeAgentAction(
      { type: "open_item", description: "Open reminder", data: { kind: "reminder", id: reminder.id } },
      { navigate: openNav }
    );
    expect(openNav).toHaveBeenLastCalledWith(expect.stringContaining(`reminder=${reminder.id}`));

    await executeAgentAction(
      { type: "open_item", description: "Open link", data: { kind: "link", id: link.id } },
      { navigate: openNav }
    );
    expect(openNav).toHaveBeenLastCalledWith(`/home?tab=Links&link=${link.id}`);

    await executeAgentAction(
      { type: "open_item", description: "Open media", data: { kind: "media", id: "media-demo" } },
      { navigate: openNav }
    );
    expect(openNav).toHaveBeenLastCalledWith("/home?tab=Media&media=media-demo");
  });

  it("operates globally across all workspaces and defaults new creations to Main even when another workspace is active", async () => {
    const clientWs = await createWorkspace("Client X");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    try {
      // Seed an item in Main and an item in Client X
      const { createNote: createNoteRaw } = await import("../../data/notes");
      const { createTaskList: createTaskListRaw } = await import("../../data/taskLists");
      const { runInWorkspaceDb } = await import("../../data/db");

      const mainNote = await createNoteRaw({ folderId: null, title: "Main Master Plan", body: "Global overview" });

      await switchWorkspace(clientWs.id);
      const clientList = await createTaskListRaw({ title: "Client X Sprint" });
      expect(getActiveWorkspaceId()).toBe(clientWs.id);

      // System instruction sees both Main and Client X globally
      const prompt = await buildAgentSystemInstruction("/home", {
        groups: ["core", "tasks", "notes"],
      });
      expect(prompt).toContain("[global default]");
      expect(prompt).toContain('workspaceId: "main"');
      expect(prompt).toContain("Main Master Plan");
      expect(prompt).toContain("Client X Sprint");

      // READ tool sees items across both Main and Client X even while Client X is active
      const listTasksOut = await executeReadCalls([{ tool: "list_tasks" }, { tool: "list_notes" }]);
      expect(listTasksOut).toContain("Client X Sprint");
      expect(listTasksOut).toContain("Main Master Plan");

      // Creating a note WITHOUT explicit workspace saves in Main (Global), NOT Client X
      const createdInMain = await executeAgentAction({
        type: "create_note",
        description: "Save global inbox note",
        data: { title: "Default Global Note", body: "Created from Client X session" },
      });
      expect(createdInMain.summary).toContain("Default Global Note");

      const clientNotes = await runInWorkspaceDb(clientWs.id, (conn) => conn.notes.toArray());
      const mainNotes = await runInWorkspaceDb(DEFAULT_WORKSPACE_ID, (conn) => conn.notes.toArray());
      expect(clientNotes?.some((n) => n.title === "Default Global Note")).toBe(false);
      expect(mainNotes?.some((n) => n.title === "Default Global Note")).toBe(true);

      // Explicit workspaceName targets Client X when requested
      await executeAgentAction({
        type: "create_note",
        description: "Save Client X note",
        data: { title: "Scoped Client Note", body: "Inside Client X", workspaceName: "Client X" },
      });
      const clientNotesAfter = await runInWorkspaceDb(clientWs.id, (conn) => conn.notes.toArray());
      expect(clientNotesAfter?.some((n) => n.title === "Scoped Client Note")).toBe(true);

      // Opening Main's note from Client X switches workspace to Main and navigates to the note
      const openNav = vi.fn();
      await executeAgentAction(
        { type: "open_item", description: "Open Main Master Plan", data: { kind: "note", id: mainNote.id } },
        { navigate: openNav }
      );
      expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
      expect(openNav).toHaveBeenCalledWith(`/home?tab=Notes&note=${mainNote.id}`);

      // Verify Client X's sprint list can be referenced globally too
      await executeAgentAction(
        { type: "open_item", description: "Open Client X Sprint", data: { kind: "task_list", id: clientList.id } },
        { navigate: openNav }
      );
      expect(getActiveWorkspaceId()).toBe(clientWs.id);
      expect(openNav).toHaveBeenLastCalledWith("/home?tab=TaskFlow");
    } finally {
      await switchWorkspace(DEFAULT_WORKSPACE_ID);
      await deleteWorkspace(clientWs.id);
    }
  });

  it("keeps prompt under 4,000 estimated tokens on a 500-item workspace", async () => {
    const baseTime = Date.now();
    await db.taskLists.put({
      id: "big-list",
      title: "Master Backlog",
      folderId: null,
      order: 0,
      archivedAt: null,
      createdAt: baseTime,
      updatedAt: baseTime,
      syncStatus: "pending",
    });
    await db.tasks.bulkPut(
      Array.from({ length: 200 }, (_, i) => ({
        id: `t-${i}`,
        listId: "big-list",
        parentId: null,
        title: `Task item number ${i} with descriptive backlog details`,
        notes: `Detailed task note payload ${i} `.repeat(4),
        completed: i % 3 === 0,
        completedAt: i % 3 === 0 ? baseTime : null,
        status: i % 3 === 0 ? ("completed" as const) : ("active" as const),
        dueDate: null,
        order: i,
        tags: [],
        createdAt: baseTime + i,
        updatedAt: baseTime + i,
        syncStatus: "pending" as const,
      }))
    );
    await db.notes.bulkPut(
      Array.from({ length: 120 }, (_, i) => ({
        id: `n-${i}`,
        folderId: null,
        title: `Architecture Note ${i}`,
        body: `Long markdown body content for note ${i}. `.repeat(10),
        tags: ["ops"],
        createdAt: baseTime + i,
        updatedAt: baseTime + i,
        syncStatus: "pending" as const,
      }))
    );
    await db.links.bulkPut(
      Array.from({ length: 100 }, (_, i) => ({
        id: `l-${i}`,
        folderId: null,
        url: `https://example.com/resource/${i}`,
        title: `Reference Link ${i}`,
        notes: "",
        tags: [],
        order: i,
        createdAt: baseTime + i,
        updatedAt: baseTime + i,
        syncStatus: "pending" as const,
      }))
    );
    await db.trainOfThought.bulkPut(
      Array.from({ length: 80 }, (_, i) => ({
        id: `th-${i}`,
        text: `Captured thought ${i} about improving productivity`,
        taskId: null,
        projectContext: null,
        createdAt: baseTime + i,
        updatedAt: baseTime + i,
        syncStatus: "pending" as const,
      }))
    );

    const prompt = await buildAgentSystemInstruction("/home", {
      userMessage: "check my tasks and notes",
    });
    const estimatedTokens = Math.ceil(prompt.length / 4);
    expect(estimatedTokens).toBeLessThan(4000);
  });

  it("caps READ tool sections at 6,000 characters with a truncation notice", async () => {
    const baseTime = Date.now();
    await db.notes.bulkPut(
      Array.from({ length: 40 }, (_, i) => ({
        id: `big-note-${i}`,
        folderId: null,
        title: `Verbose Document ${i}`,
        body: "A".repeat(250),
        tags: [],
        createdAt: baseTime + i,
        updatedAt: baseTime + i,
        syncStatus: "pending" as const,
      }))
    );

    const out = await executeReadCalls([{ tool: "list_notes" }]);
    expect(out.length).toBeLessThanOrEqual(6_050);
    expect(out).toContain("truncated at 6,000 chars");
  });

  it("keeps last 6 messages, loads tools mid-turn via load_tools, and stops after MAX_READ_STEPS = 2", async () => {
    const seenCounts: number[] = [];
    const seenSystems: string[] = [];
    const chatSpy = vi.spyOn(chatMod, "chatCompletion").mockImplementation(async (msgs, opts) => {
      seenCounts.push(msgs.length);
      seenSystems.push(opts?.system ?? "");
      if (seenCounts.length === 1) {
        return {
          text: 'READ:{"tool":"load_tools","groups":["notes"]}',
          provider: "groq",
          model: "openai/gpt-oss-20b",
        };
      }
      if (seenCounts.length === 2) {
        return {
          text: 'READ:{"tool":"list_notes"}',
          provider: "groq",
          model: "openai/gpt-oss-20b",
        };
      }
      // Step 2 (MAX_READ_STEPS reached): even if AI outputs another READ, loop stops cleanly
      return {
        text: 'Final summary.\nREAD:{"tool":"list_tasks"}',
        provider: "groq",
        model: "openai/gpt-oss-20b",
      };
    });

    const history = Array.from({ length: 10 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Turn ${i}`,
    }));

    const res = await runAgentTurn(history, "/home", vi.fn());
    expect(chatSpy).toHaveBeenCalledTimes(3);
    expect(seenCounts[0]).toBe(6);
    expect(seenSystems[0]).not.toContain('"type":"create_note"');
    expect(seenSystems[1]).toContain('"type":"create_note"');
    expect(res.cleanText).toBe("Final summary.");
  });

  it("handles unambiguous open <tab> and offline define <word> locally with 0 AI calls", async () => {
    const chatSpy = vi.spyOn(chatMod, "chatCompletion");
    const navSpy = vi.fn();

    const openRes = await runAgentTurn(
      [{ role: "user", content: "open Notes" }],
      "/home",
      navSpy
    );
    expect(navSpy).toHaveBeenCalledWith("/home?tab=Notes");
    expect(openRes.uiSummaries).toEqual(["Opened Notes"]);
    expect(chatSpy).not.toHaveBeenCalled();

    const defineRes = await runAgentTurn(
      [{ role: "user", content: "define ephemeral" }],
      "/home",
      navSpy
    );
    expect(defineRes.cleanText.toLowerCase()).toContain("ephemeral");
    expect(chatSpy).not.toHaveBeenCalled();
  });
});

describe("parseWhen", () => {
  it("parses ISO dates at 09:00 local", () => {
    const t = parseWhen("2026-11-22");
    expect(t).not.toBeNull();
    expect(new Date(t as number).getHours()).toBe(9);
  });

  it("passes epoch milliseconds through and rejects junk", () => {
    expect(parseWhen(1_800_000_000_000)).toBe(1_800_000_000_000);
    expect(parseWhen("not a date")).toBeNull();
    expect(parseWhen(null)).toBeNull();
  });
});

import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { db } from "../../../data/db";
import { accountDb } from "../../../data/accountDb";
import { createTask, listAllTasks } from "../../../data/tasks";
import { createTaskList } from "../../../data/taskLists";
import { createNote, listAllNotes } from "../../../data/notes";
import { createWorkspace, deleteWorkspace, switchWorkspace } from "../../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../../data/workspaceState";
import { executeAgentAction, runAgentTurn } from "../../agent";
import * as chatMod from "../../chat";
import * as pangaApps from "../../../data/pangaApps";
import { clearPendingSlashClarifications, filterSlashCommands, SLASH_COMMANDS } from "../slashCommands";
import Composer from "../../../components/assistant/Composer";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  if (host?.parentNode) {
    host.parentNode.removeChild(host);
    host = null;
  }
  clearPendingSlashClarifications();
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
    db.lists.clear(),
    db.listItems.clear(),
    db.resources.clear(),
    db.trainOfThought.clear(),
    accountDb.reminders.clear(),
    accountDb.reminderFolders.clear(),
  ]);
});

describe("Stage 1 offline slash commands", () => {
  it("filters all 8 commands cleanly and hides menu once arguments start", () => {
    expect(SLASH_COMMANDS.map((c) => c.command)).toEqual([
      "/task",
      "/sub",
      "/note",
      "/move",
      "/first",
      "/define",
      "/find",
      "/help",
    ]);
    expect(filterSlashCommands("/")).toHaveLength(8);
    expect(filterSlashCommands("/t").map((c) => c.command)).toEqual(["/task"]);
    expect(filterSlashCommands("/fi").map((c) => c.command)).toEqual(["/first", "/find"]);
    expect(filterSlashCommands("/task buy milk")).toEqual([]);
    expect(filterSlashCommands("hello")).toEqual([]);
  });

  it("renders the filterable menu in Composer and handles picking & Escape", async () => {
    const onChangeText = vi.fn();
    const onRunCommand = vi.fn();
    const ref = createRef<HTMLTextAreaElement>();

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    const renderWithText = async (val: string) => {
      await act(async () => {
        root!.render(
          <Composer
            text={val}
            onChangeText={onChangeText}
            composing={false}
            clarifying={null}
            onResolveClarify={() => {}}
            onDismissClarify={() => {}}
            onSubmit={(e) => e.preventDefault()}
            onRunCommand={onRunCommand}
            onStop={() => {}}
            inputRef={ref}
          />
        );
      });
    };

    await renderWithText("/");
    expect(host.querySelector('[role="listbox"]')).toBeTruthy();
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(8);

    const helpBtn = [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((b) =>
      b.textContent?.includes("/help")
    )!;
    await act(async () => {
      helpBtn.click();
    });
    expect(onRunCommand).toHaveBeenCalledWith("/help");

    await renderWithText("/ta");
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(1);
    const taskBtn = host.querySelector<HTMLButtonElement>('[role="option"]')!;
    await act(async () => {
      taskBtn.click();
    });
    expect(onChangeText).toHaveBeenCalledWith("/task ");

    await renderWithText("/fi");
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(host.querySelector('[role="listbox"]')).toBeNull();
  });

  it("answers /help and unknown slash commands locally without calling chatCompletion", async () => {
    const spy = vi.spyOn(chatMod, "chatCompletion");

    const help = await runAgentTurn([{ role: "user", content: "/help" }], "/home", () => {});
    expect(help.actions).toEqual([]);
    expect(help.cleanText).toContain("/task");
    expect(help.cleanText).toContain("/first");

    const unknown = await runAgentTurn([{ role: "user", content: "/unknown foo" }], "/home", () => {});
    expect(unknown.actions).toEqual([]);
    expect(unknown.cleanText).toContain("/help");
    expect(spy).not.toHaveBeenCalled();
  });

  it("builds create_task on /task with approval and Undo", async () => {
    const spy = vi.spyOn(chatMod, "chatCompletion");
    const turn = await runAgentTurn([{ role: "user", content: "/task Call mum tomorrow" }], "/home", () => {});
    expect(spy).not.toHaveBeenCalled();
    expect(turn.actions).toHaveLength(1);
    expect(turn.actions[0].type).toBe("create_task");
    expect(turn.actions[0].data.title).toBe("Call mum");
    expect(turn.actions[0].data.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await listAllTasks()).toHaveLength(0);

    const exec = await executeAgentAction(turn.actions[0]);
    expect((await listAllTasks()).map((t) => t.title)).toEqual(["Call mum"]);

    await exec.undo?.();
    expect(await listAllTasks()).toHaveLength(0);
  });

  it("builds create_note on /note with approval and Undo", async () => {
    const spy = vi.spyOn(chatMod, "chatCompletion");
    const turn = await runAgentTurn(
      [{ role: "user", content: "/note Release checklist: verify offline mode" }],
      "/home",
      () => {}
    );
    expect(spy).not.toHaveBeenCalled();
    expect(turn.actions).toHaveLength(1);
    expect(turn.actions[0].type).toBe("create_note");
    expect(turn.actions[0].data.title).toBe("Release checklist");
    expect(turn.actions[0].data.body).toBe("verify offline mode");
    expect(await listAllNotes()).toHaveLength(0);

    const exec = await executeAgentAction(turn.actions[0]);
    expect((await listAllNotes()).map((n) => n.title)).toEqual(["Release checklist"]);

    await exec.undo?.();
    expect(await listAllNotes()).toHaveLength(0);
  });

  it("handles /sub with unique match, duplicate clarification, and Undo", async () => {
    const spy = vi.spyOn(chatMod, "chatCompletion");
    const listA = await createTaskList({ title: "Sprint A" });
    const listB = await createTaskList({ title: "Sprint B" });
    const p1 = await createTask({ title: "Draft", listId: listA.id });
    await createTask({ title: "Draft", listId: listB.id });

    const ambiguous = await runAgentTurn([{ role: "user", content: "/sub Draft > Proofread" }], "/home", () => {});
    expect(ambiguous.clarify).not.toBeNull();
    expect(ambiguous.clarify!.options).toHaveLength(2);
    expect(spy).not.toHaveBeenCalled();

    const pickA = ambiguous.clarify!.options.find((o) => o.includes("Sprint A"))!;
    const resolved = await runAgentTurn([{ role: "user", content: `[Selected: ${pickA}]` }], "/home", () => {});
    expect(resolved.actions).toHaveLength(1);
    expect(resolved.actions[0].type).toBe("create_task");
    expect(resolved.actions[0].data.parentId).toBe(p1.id);

    const exec = await executeAgentAction(resolved.actions[0]);
    const tasks = await listAllTasks();
    expect(tasks.some((t) => t.title === "Proofread" && t.parentId === p1.id)).toBe(true);

    await exec.undo?.();
    expect((await listAllTasks()).some((t) => t.title === "Proofread")).toBe(false);
  });

  it("handles /first reorder with Undo and duplicate clarification", async () => {
    const spy = vi.spyOn(chatMod, "chatCompletion");
    const list = await createTaskList({ title: "Today" });
    const t1 = await createTask({ title: "Alpha", listId: list.id, order: 0 });
    const t2 = await createTask({ title: "Beta", listId: list.id, order: 1 });
    const t3 = await createTask({ title: "Gamma", listId: list.id, order: 2 });

    const turn = await runAgentTurn([{ role: "user", content: "/first Gamma" }], "/home", () => {});
    expect(spy).not.toHaveBeenCalled();
    expect(turn.actions).toHaveLength(1);
    expect(turn.actions[0].type).toBe("reorder_tasks");
    expect(turn.actions[0].data.orderedIds).toEqual([t3.id, t1.id, t2.id]);

    const exec = await executeAgentAction(turn.actions[0]);
    const after = (await listAllTasks()).sort((a, b) => a.order - b.order).map((t) => t.id);
    expect(after).toEqual([t3.id, t1.id, t2.id]);

    await exec.undo?.();
    const undone = (await listAllTasks()).sort((a, b) => a.order - b.order).map((t) => t.id);
    expect(undone).toEqual([t1.id, t2.id, t3.id]);
  });

  it("handles /move across workspaces with Undo and /find offline", async () => {
    const note = await createNote({ folderId: null, title: "Budget plan", body: "Q1 numbers" });
    const work = await createWorkspace("Work");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    try {
      const findTurn = await runAgentTurn([{ role: "user", content: "/find budget" }], "/home", () => {});
      expect(findTurn.actions).toEqual([]);
      expect(findTurn.cleanText).toContain("Budget plan");

      const moveTurn = await runAgentTurn([{ role: "user", content: "/move Budget plan to Work" }], "/home", () => {});
      expect(moveTurn.actions).toHaveLength(1);
      expect(moveTurn.actions[0].type).toBe("move_item_to_workspace");
      expect(moveTurn.actions[0].data.id).toBe(note.id);
      expect(moveTurn.actions[0].data.targetWorkspaceId).toBe(work.id);

      const exec = await executeAgentAction(moveTurn.actions[0]);
      expect(await listAllNotes()).toHaveLength(0);

      await exec.undo?.();
      expect((await listAllNotes()).map((n) => n.id)).toEqual([note.id]);
    } finally {
      await deleteWorkspace(work.id);
    }
  });

  it("handles /define strictly offline with allowAi: false", async () => {
    const chatSpy = vi.spyOn(chatMod, "chatCompletion");
    const lookupSpy = vi.spyOn(pangaApps, "lookupDictionary").mockResolvedValue({
      word: "ephemeral",
      partOfSpeech: "adjective",
      meaning: "Lasting for a very short time.",
      examples: ["Ephemeral dew dried by noon."],
      synonyms: ["brief", "transient"],
    } as never);

    const turn = await runAgentTurn([{ role: "user", content: "/define ephemeral" }], "/home", () => {});
    expect(lookupSpy).toHaveBeenCalledWith("ephemeral", { allowAi: false });
    expect(chatSpy).not.toHaveBeenCalled();
    expect(turn.cleanText).toContain("Lasting for a very short time.");
    expect(turn.actions).toEqual([]);
  });
});

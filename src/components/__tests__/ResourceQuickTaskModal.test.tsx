import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import ResourceQuickTaskModal from "../ResourceQuickTaskModal";
import {
  RESOURCE_QUICK_TASK_EVENT,
  openResourceQuickTask,
  suggestTaskTitleFromText,
  type ResourceQuickTaskRequest,
} from "../../data/resourceQuickTask";
import { clearAllLocalData, db, runInWorkspaceDb } from "../../data/db";
import { createWorkspace } from "../../data/workspaces";
import { createTaskList } from "../../data/taskLists";
import { addThought, listThoughts, updateThought } from "../../data/thoughts";
import { createNote } from "../../data/notes";
import { clearHistory, undo } from "../../data/history";
import NotesPanel from "../home/NotesPanel";
import ThoughtTrain from "../ThoughtTrain";

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Resource-level Quick task", () => {
  let host: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(async () => {
    await clearAllLocalData();
    localStorage.clear();
    clearHistory();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    host.remove();
    await clearAllLocalData();
    localStorage.clear();
    clearHistory();
  });

  it("extracts a clean single-line task title from markdown/thought text", () => {
    expect(suggestTaskTitleFromText("\n  - [ ] Ship offline packs\nMore details")).toBe(
      "Ship offline packs"
    );
    expect(suggestTaskTitleFromText("## Refactor onboarding flow")).toBe("Refactor onboarding flow");
  });

  it("creates a task from a Thought in ThoughtTrain into a chosen workspace/list, links taskId, and supports single Undo", async () => {
    const workWs = await createWorkspace("Work");
    await createTaskList({ title: "Main Backlog" });
    const thought = await addThought("Prototype garden irrigation sensor\nNeed soil probe specs");

    let activeReq: ResourceQuickTaskRequest | null = null;
    const onReq = (ev: Event) => {
      activeReq = (ev as CustomEvent<ResourceQuickTaskRequest>).detail;
    };
    window.addEventListener(RESOURCE_QUICK_TASK_EVENT, onReq);

    try {
      await act(async () => {
        root!.render(
          <MemoryRouter>
            <ThoughtTrain open onClose={() => {}} />
          </MemoryRouter>
        );
      });
      await settle(60);

      const makeBtn = host.querySelector<HTMLButtonElement>("button.card-action-make-btn");
      expect(makeBtn).not.toBeNull();
      await act(async () => {
        makeBtn!.click();
      });
      const taskItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find(
        (b) => b.textContent?.trim() === "Task"
      );
      expect(taskItem).toBeDefined();
      await act(async () => {
        taskItem!.click();
      });
      expect(activeReq).not.toBeNull();
      expect(activeReq!.title).toBe("Prototype garden irrigation sensor");
      expect(activeReq!.notes).toContain("Need soil probe specs");

      await act(async () => {
        root!.render(<ResourceQuickTaskModal request={activeReq} onClose={() => {}} />);
      });
      await settle(60);

      const listSelect = document.body.querySelector<HTMLSelectElement>('select[aria-label="Task list"]')!;
      const wsSelect = document.body.querySelector<HTMLSelectElement>('select[aria-label="Task workspace"]')!;
      expect(wsSelect).not.toBeNull();

      // Create a new list in the active workspace so thought.taskId links cleanly
      await act(async () => {
        setInputValue(listSelect, "__new_list__");
      });
      await settle(20);
      const newListInput = document.body.querySelector<HTMLInputElement>('input[aria-label="New task list name"]')!;
      await act(async () => {
        setInputValue(newListInput, "Hardware Ideas");
      });

      const form = document.body.querySelector<HTMLFormElement>("form.rqt-form")!;
      await act(async () => {
        form.requestSubmit();
      });
      await settle(150);

      const tasks = await db.tasks.toArray();
      const lists = await db.taskLists.toArray();
      expect(lists.map((l) => l.title)).toContain("Hardware Ideas");
      const hwList = lists.find((l) => l.title === "Hardware Ideas")!;
      expect(tasks).toHaveLength(1);
      expect(tasks[0].title).toBe("Prototype garden irrigation sensor");
      expect(tasks[0].listId).toBe(hwList.id);

      const updatedThoughts = await listThoughts();
      expect(updatedThoughts.find((t) => t.id === thought.id)?.taskId).toBe(tasks[0].id);

      // Single Undo reverses task, new list, and thought.taskId link
      await undo();
      expect(await db.tasks.toArray()).toHaveLength(0);
      expect((await db.taskLists.toArray()).find((l) => l.title === "Hardware Ideas")).toBeUndefined();
      const revertedThought = (await listThoughts()).find((t) => t.id === thought.id);
      expect(revertedThought?.taskId).toBeFalsy();

      // Also verify cross-workspace creation works (from Work into Main)
      const crossReq: ResourceQuickTaskRequest = {
        title: "Cross-workspace idea",
        notes: "From Work",
        workspaceId: "main",
        sourceKind: "thought",
      };
      await act(async () => {
        root!.render(<ResourceQuickTaskModal request={crossReq} onClose={() => {}} />);
      });
      await settle(60);
      const form2 = document.body.querySelector<HTMLFormElement>("form.rqt-form")!;
      await act(async () => {
        form2.requestSubmit();
      });
      await settle(150);
      const mainTasks = await runInWorkspaceDb("main", (conn) => conn.tasks.toArray());
      expect(mainTasks?.map((t) => t.title)).toContain("Cross-workspace idea");
      expect(workWs.id).toBeTruthy();
    } finally {
      window.removeEventListener(RESOURCE_QUICK_TASK_EVENT, onReq);
    }
  });

  it("opens Quick task from NotesPanel editor using highlighted text and attaches a note backlink", async () => {
    const note = await createNote({
      title: "App Redesign Ideas",
      body: "First paragraph.\nBuild a keyboard shortcut cheat sheet.\nLast paragraph.",
      folderId: null,
    });

    let captured: ResourceQuickTaskRequest | null = null;
    const onReq = (ev: Event) => {
      captured = (ev as CustomEvent<ResourceQuickTaskRequest>).detail;
    };
    window.addEventListener(RESOURCE_QUICK_TASK_EVENT, onReq);

    try {
      await act(async () => {
        root!.render(
          <MemoryRouter>
            <NotesPanel initialNoteId={note.id} />
          </MemoryRouter>
        );
      });
      await settle(80);

      const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]')!;
      expect(textarea).not.toBeNull();
      const phrase = "Build a keyboard shortcut cheat sheet.";
      const start = textarea.value.indexOf(phrase);
      textarea.setSelectionRange(start, start + phrase.length);

      const quickTaskBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
        (b) => b.textContent?.trim() === "Quick task"
      );
      expect(quickTaskBtn).toBeDefined();
      await act(async () => {
        quickTaskBtn!.click();
      });

      expect(captured).not.toBeNull();
      expect(captured!.title).toBe(phrase);
      expect(captured!.notes).toContain(`[[ref:note:${note.id}|App Redesign Ideas]]`);
      expect(captured!.sourceKind).toBe("note");
    } finally {
      window.removeEventListener(RESOURCE_QUICK_TASK_EVENT, onReq);
    }
  });

  it("allows openResourceQuickTask helper to trigger callback safely", async () => {
    const thought = await addThought("Standalone check");
    let received: ResourceQuickTaskRequest | null = null;
    const handler = (e: Event) => {
      received = (e as CustomEvent<ResourceQuickTaskRequest>).detail;
    };
    window.addEventListener(RESOURCE_QUICK_TASK_EVENT, handler);
    openResourceQuickTask({
      title: thought.text,
      sourceKind: "thought",
      onCreated: async ({ id }) => {
        await updateThought(thought.id, { taskId: id });
      },
    });
    window.removeEventListener(RESOURCE_QUICK_TASK_EVENT, handler);
    expect(received).not.toBeNull();
    expect(received!.title).toBe("Standalone check");
  });
});

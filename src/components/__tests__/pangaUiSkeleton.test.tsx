import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { resetGuestSession } from "../../auth/session";
import { ensureSeedData, db, switchWorkspaceDb } from "../../data/db";
import { createWorkspace, deleteWorkspace, switchWorkspace } from "../../data/workspaces";
import { createTaskList } from "../../data/taskLists";
import { archiveTask, createTask, listAllTasks, toggleTaskCompleted } from "../../data/tasks";
import { createReminder } from "../../data/reminders";
import { collectGlobalWorkspaceSnapshot } from "../../data/globalWorkspace";
import { buildTrackRecord } from "../../data/trackRecord";
import { globalSearch } from "../../search/search";
import { exportSnapshot, importSnapshot } from "../../sync/snapshot";
import { executeAgentAction } from "../../ai/agent";
import TaskListsHome from "../home/TaskListsHome";
import { SectionShell } from "../skeleton";
import SkeletonCard from "../skeleton/SkeletonCard";
import { ConfirmDialogHost, ToastContainer } from "../ui";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

async function settle(ms = 60) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mountTasks(initialListId?: string | null, initialView?: string | null) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={["/home?tab=TaskFlow"]}>
        <TaskListsHome initialListId={initialListId} initialView={initialView} />
        <ConfirmDialogHost />
        <ToastContainer />
      </MemoryRouter>
    );
  });
  await settle();
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error("Expected element to click");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
  await switchWorkspaceDb();
  await ensureSeedData();
  await Promise.all([
    db.tasks.clear(),
    db.taskLists.clear(),
    db.notes.clear(),
    db.links.clear(),
  ]);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  vi.restoreAllMocks();
});

describe("Panga UI skeleton, Tasks due dates, priorities, archive, Calendar & Priority views", () => {
  it("supports Due date, Priority, Archive + Undo toast, Archived view + Restore, and CardActionMenu right-click/Escape directly in Tasks", async () => {
    await mountTasks();

    // Add task with Today due date & High priority via + AddFab BottomPanel (directly creates task, no list selector)
    await click(document.body.querySelector('button[aria-label="Add a task"]'));
    const panel = document.body.querySelector('[role="dialog"][aria-label="Add a task"]')!;
    expect(panel).not.toBeNull();
    expect(panel.querySelector('select[aria-label="Task list"]')).toBeNull();
    await type(panel.querySelector('input[aria-label="Add a task"]') as HTMLInputElement, "Deploy hotfix");
    const todayIso = new Date().toISOString().slice(0, 10);
    await type(panel.querySelector('input[aria-label="Due date"]') as HTMLInputElement, todayIso);
    const prioSel = panel.querySelector('select[aria-label="Priority"]') as HTMLSelectElement;
    await act(async () => {
      prioSel.value = "high";
      prioSel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(panel.querySelector('button[type="submit"]'));
    await click([...panel.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Done"));

    expect(host.textContent).toContain("Deploy hotfix");
    expect(host.querySelector(".sk-meta-priority-high")?.textContent).toBe("High");

    // Right-click opens CardActionMenu and Escape closes it
    const card = [...host.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes("Deploy hotfix"))!;
    await act(async () => {
      card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }));
    });
    expect(document.body.querySelector('[role="menu"][aria-label="Actions for Deploy hotfix"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.body.querySelector('[role="menu"][aria-label="Actions for Deploy hotfix"]')).toBeNull();

    // Archive task via CardActionMenu -> Undo toast restores it immediately
    await click(card.querySelector("button.sk-card-body"));
    const menu = document.body.querySelector('[role="menu"][aria-label="Actions for Deploy hotfix"]')!;
    await click([...menu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Archive"));
    expect(host.querySelectorAll(".sk-card")).toHaveLength(0);
    expect(host.textContent).toContain('Archived "Deploy hotfix"');
    expect(host.textContent).toContain("Undo");

    await click([...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Undo"));
    expect(host.querySelectorAll(".sk-card")).toHaveLength(1);

    // Archive permanently and inspect Archived view via TaskFlow actions -> Archived -> Restore
    const cardAgain = [...host.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes("Deploy hotfix"))!;
    await click(cardAgain.querySelector("button.sk-card-body"));
    await click([...document.body.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.trim() === "Archive"));
    expect(host.querySelectorAll(".sk-card")).toHaveLength(0);

    await click(host.querySelector('button[aria-label="TaskFlow actions"]'));
    await click(
      [...document.body.querySelectorAll('[role="menu"] button')].find((b) =>
        b.textContent?.trim().startsWith("Archived")
      )
    );

    expect(host.querySelector(".sk-page-title")?.textContent).toBe("Archived");
    expect(host.textContent).toContain("Deploy hotfix");

    // Restore from Archived view and go Back to Tasks
    const archivedCardBtn = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) =>
      b.textContent?.includes("Deploy hotfix")
    );
    await click(archivedCardBtn);
    await click([...document.body.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.trim() === "Restore"));
    await click(host.querySelector("button.sk-back-btn"));
    expect(host.textContent).toContain("Deploy hotfix");
  });

  it("shows tick and strikethrough instantaneously before moving a completed task to the bottom after delay", async () => {
    await createTask({ listId: null, title: "First task" });
    await new Promise((r) => setTimeout(r, 5));
    await createTask({ listId: null, title: "Second task" });
    await new Promise((r) => setTimeout(r, 5));
    await createTask({ listId: null, title: "Third task" });

    await mountTasks();

    const getOrder = () =>
      [...host.querySelectorAll(".sk-card .sk-card-title")].map((el) => el.textContent?.trim());
    expect(getOrder()).toEqual(["Third task", "Second task", "First task"]);

    const thirdBox = host.querySelector<HTMLInputElement>('input[aria-label="Tick off Third task"]')!;
    await act(async () => {
      thirdBox.click();
    });

    // Immediately after click (before the 550ms settle delay):
    // 1) Checkbox is already ticked, card is muted, and strikethrough is visible
    // 2) Task stays in its visual slot before dropping to the bottom
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Tick off Third task"]')?.checked).toBe(true);
    expect(host.querySelector(".sk-card-title-done")?.textContent).toBe("Third task");
    expect(getOrder()).toEqual(["Third task", "Second task", "First task"]);

    // After settle delay (~650ms): completed task smoothly moves to the bottom
    await settle(650);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Tick off Third task"]')?.checked).toBe(true);
    expect(host.querySelector(".sk-card-title-done")?.textContent).toBe("Third task");
    expect(getOrder()).toEqual(["Second task", "First task", "Third task"]);
  });

  it("renders Calendar week strip, Month toggle, dots, and Overdue pinned on Today", async () => {
    const list = await createTaskList({ title: "Schedule" });
    const now = new Date();
    const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0).getTime();
    const yesterdayMs = todayMs - 86_400_000;

    await createTask({ listId: list.id, title: "Late invoice", dueDate: yesterdayMs, priority: "high" });
    await createTask({ listId: list.id, title: "Standup deck", dueDate: todayMs });
    await createReminder({
      message: "Pay utilities",
      triggerAt: yesterdayMs,
      timed: false,
      linkedEntityType: null,
      linkedEntityId: null,
    });

    await mountTasks(null, "calendar");

    // Week strip starts with 7 days, shows dots, and Today pins Overdue items
    expect(host.querySelectorAll(".sk-cal-day")).toHaveLength(7);
    expect(host.querySelectorAll(".sk-cal-dot").length).toBeGreaterThanOrEqual(1);
    expect(host.textContent).toContain("Overdue");
    expect(host.textContent).toContain("Late invoice");
    expect(host.textContent).toContain("Pay utilities");
    expect(host.textContent).toContain("Standup deck");

    // Expand Month -> collapse Week
    const monthBtn = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Month")!;
    expect(monthBtn).toBeDefined();
    expect(monthBtn.getAttribute("aria-expanded")).toBe("false");
    await click(monthBtn);
    expect(host.querySelectorAll(".sk-cal-day").length).toBeGreaterThanOrEqual(28);
    const weekBtn = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Week")!;
    expect(weekBtn.getAttribute("aria-expanded")).toBe("true");
    await click(weekBtn);
    expect(host.querySelectorAll(".sk-cal-day")).toHaveLength(7);
  });

  it("groups open tasks in Priority view sorted by nearest due date and keeps No priority collapsed until toggled", async () => {
    const list = await createTaskList({ title: "Backlog" });
    const now = new Date();
    const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0).getTime();

    await createTask({ listId: list.id, title: "Overdue item", dueDate: todayMs - 2 * 86_400_000, priority: "low" });
    await createTask({ listId: list.id, title: "High later", dueDate: todayMs + 3 * 86_400_000, priority: "high" });
    await createTask({ listId: list.id, title: "High sooner", dueDate: todayMs + 86_400_000, priority: "high" });
    await createTask({ listId: list.id, title: "Med task", priority: "medium" });
    await createTask({ listId: list.id, title: "Unranked chore" });
    const archivedTask = await createTask({ listId: list.id, title: "Archived prio item", priority: "high" });
    await archiveTask(archivedTask.id, true);

    await mountTasks(null, "priority");

    expect(host.textContent).toContain("Overdue");
    expect(host.textContent).toContain("Overdue item");
    expect(host.textContent).toContain("High");
    expect(host.textContent).toContain("Medium");
    expect(host.textContent).not.toContain("Archived prio item");

    // Nearest due date appears first inside High
    const text = host.textContent ?? "";
    expect(text.indexOf("High sooner")).toBeLessThan(text.indexOf("High later"));

    // No priority starts collapsed and expands on click
    const noPrioToggle = [...host.querySelectorAll("button.sk-group-toggle-btn")].find((b) =>
      b.textContent?.includes("No priority (1)")
    )!;
    expect(noPrioToggle.getAttribute("aria-expanded")).toBe("false");
    expect(host.textContent).not.toContain("Unranked chore");
    await click(noPrioToggle);
    expect(noPrioToggle.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("Unranked chore");
  });

  it("supports SectionShell inline search + Search everywhere dispatch", async () => {
    const list = await createTaskList({ title: "Errands" });
    await createTask({ listId: list.id, title: "Buy apples" });
    await createTask({ listId: list.id, title: "Fix fence" });

    await mountTasks(list.id);

    const openSearchSpy = vi.fn();
    window.addEventListener("panga-open-search", openSearchSpy);
    try {
      await click(host.querySelector('button[aria-label="Search TaskFlow"]'));
      const searchInput = host.querySelector<HTMLInputElement>("input.sk-inline-search-input")!;
      expect(searchInput).not.toBeNull();
      await type(searchInput, "apples");
      expect(host.textContent).toContain("Buy apples");
      expect(host.textContent).not.toContain("Fix fence");

      const everywhereBtn = host.querySelector<HTMLButtonElement>("button.sk-search-everywhere-btn")!;
      expect(everywhereBtn.textContent).toContain("Search everywhere for “apples”");
      await click(everywhereBtn);
      expect(openSearchSpy).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("panga-open-search", openSearchSpy);
    }
  });

  it("excludes archived tasks from active totals/Daily insights while keeping completed+archived in Track record, preserves priority/archivedAt in snapshot, and handles AI agent fields", async () => {
    const list = await createTaskList({ title: "Work" });
    const doneArchived = await createTask({ listId: list.id, title: "Finished & Archived", priority: "medium" });
    await toggleTaskCompleted(doneArchived.id);
    await archiveTask(doneArchived.id, true);

    const openArchived = await createTask({
      listId: list.id,
      title: "Archived overdue",
      dueDate: Date.now() - 86_400_000,
      priority: "high",
    });
    await archiveTask(openArchived.id, true);

    const activeTask = await createTask({ listId: list.id, title: "Active urgent", priority: "high" });

    // Open counts exclude archived tasks
    const snap = await collectGlobalWorkspaceSnapshot();
    expect(snap.totals.openTasks).toBe(1);

    // Track record keeps completed+archived task in completed count/log, excludes open archived from openOverdueTasks
    const tr = await buildTrackRecord({ period: "all" });
    expect(tr.summary.completedTasks).toBe(1);
    expect(tr.completedLog.some((e) => e.task.title === "Finished & Archived")).toBe(true);
    expect(tr.openOverdueTasks.some((t) => t.task.title === "Archived overdue")).toBe(false);

    // GlobalSearch returns archived items labeled "Archived"
    const searchHits = await globalSearch("Archived overdue");
    expect(searchHits.some((h) => h.title === "Archived overdue" && h.subtitle.includes("Archived"))).toBe(true);

    // AI agent creates & updates task priority / dueDate / archived
    await executeAgentAction({
      type: "create_task",
      description: "Create prioritized task",
      data: { listId: list.id, title: "AI prioritized", priority: "low", dueDate: "2026-12-20" },
    });
    await executeAgentAction({
      type: "update_task",
      description: "Archive and update priority",
      data: { id: activeTask.id, archived: true, priority: "medium" },
    });

    const allWithArchived = await listAllTasks({ includeArchived: true });
    const aiTask = allWithArchived.find((t) => t.title === "AI prioritized")!;
    expect(aiTask.priority).toBe("low");
    expect(aiTask.dueDate).not.toBeNull();
    const updatedActive = allWithArchived.find((t) => t.id === activeTask.id)!;
    expect(updatedActive.archivedAt).toBeTypeOf("number");
    expect(updatedActive.priority).toBe("medium");

    // Snapshot export -> import round-trips priority & archivedAt
    const exported = await exportSnapshot();
    await db.tasks.clear();
    await db.taskLists.clear();
    await importSnapshot(exported);
    const restoredAll = await listAllTasks({ includeArchived: true });
    expect(restoredAll.find((t) => t.title === "AI prioritized")?.priority).toBe("low");
    expect(restoredAll.find((t) => t.id === activeTask.id)?.archivedAt).toBeTypeOf("number");
  });

  it("renders TaskFlow BottomNavBar with 4 tabs (Tasks, Calendar, Reminders, Priority), omits Settings, and switches to embedded Reminders in-place", async () => {
    await createReminder({
      message: "Check fused reminders tab",
      triggerAt: Date.now() + 60_000,
      timed: false,
      linkedEntityType: null,
      linkedEntityId: null,
    });
    await mountTasks();

    const sectionTop = host.querySelector(".sk-section-top");
    const pageTitleRow = host.querySelector(".sk-page-title-row");
    const bottomNav = host.querySelector(".sk-bottom-bar");
    expect(sectionTop).not.toBeNull();
    expect(bottomNav).not.toBeNull();
    expect(sectionTop!.contains(bottomNav)).toBe(true);
    expect(pageTitleRow).not.toBeNull();
    expect(sectionTop!.compareDocumentPosition(pageTitleRow!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const bottomTabs = [...host.querySelectorAll<HTMLButtonElement>('.sk-bottom-bar [role="tab"]')].map((b) =>
      b.textContent?.trim()
    );
    expect(bottomTabs).toEqual(["Tasks", "Calendar", "Reminders", "Priority"]);
    expect(bottomTabs).not.toContain("Settings");

    const remindersTabBtn = [...host.querySelectorAll<HTMLButtonElement>('.sk-bottom-bar [role="tab"]')].find(
      (b) => b.textContent?.trim() === "Reminders"
    );
    await click(remindersTabBtn);

    expect(remindersTabBtn?.getAttribute("aria-selected")).toBe("true");
    await vi.waitFor(
      () => expect(host.querySelector('[role="tablist"][aria-label="Reminder views"]')).not.toBeNull(),
      { timeout: 3000 }
    );
    await vi.waitFor(
      () => expect(host.textContent).toContain("Check fused reminders tab"),
      { timeout: 3000 }
    );
  });

  it("SkeletonCard renders media between .sk-card-body and .sk-card-trailing, and task cards keep copy, subtask, edit, move, and more buttons", async () => {
    const workWs = await createWorkspace("Work");
    try {
      await createTask({ listId: null, title: "Write layout verification" });
      await mountTasks();

      const taskCard = [...host.querySelectorAll(".sk-card")].find((c) =>
        c.textContent?.includes("Write layout verification")
      )!;
      expect(taskCard).toBeDefined();
      const trailing = taskCard.querySelector(".sk-card-trailing")!;
      expect(trailing).not.toBeNull();
      expect(trailing.querySelector('button[aria-label="Copy Write layout verification"]')).not.toBeNull();
      expect(trailing.querySelector('button[aria-label="Add subtask to Write layout verification"]')).not.toBeNull();
      expect(trailing.querySelector('button[title="Edit"]')).not.toBeNull();
      expect(trailing.querySelector('button[title="Move"]')).not.toBeNull();
      expect(trailing.querySelector('button[aria-label="Actions for Write layout verification"]')).not.toBeNull();
    } finally {
      await deleteWorkspace(workWs.id);
    }

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=TaskFlow"]}>
          <SkeletonCard
            title="Card with media"
            media={<div data-testid="card-media-slot">Preview</div>}
            menuItems={[{ id: "delete", label: "Delete", danger: true, onSelect: () => {} }]}
            onCopy={() => {}}
          />
        </MemoryRouter>
      );
    });
    await settle();

    const card = host.querySelector(".sk-card")!;
    const children = [...card.children];
    const bodyIdx = children.findIndex((el) => el.classList.contains("sk-card-body"));
    const mediaIdx = children.findIndex((el) => el.classList.contains("sk-card-media"));
    const trailingIdx = children.findIndex((el) => el.classList.contains("sk-card-trailing"));
    expect(bodyIdx).toBeGreaterThanOrEqual(0);
    expect(mediaIdx).toBeGreaterThan(bodyIdx);
    expect(trailingIdx).toBeGreaterThan(mediaIdx);
    expect(children[mediaIdx].querySelector('[data-testid="card-media-slot"]')).not.toBeNull();
  });

  it('displays "Workspaces" on the compact workspace dropdown and centers the active workspace name between the tab title and pencil icon', async () => {
    const clientWs = await createWorkspace("Client Alpha");
    try {
      await switchWorkspace(clientWs.id);
      await mountTasks();

      const wsTrigger = host.querySelector<HTMLButtonElement>(".sk-section-ws button.workspace-trigger")!;
      expect(wsTrigger).not.toBeNull();
      expect(wsTrigger.textContent?.trim()).toBe("Workspaces");

      const titleRow = host.querySelector(".sk-page-title-row")!;
      const titleLeft = titleRow.querySelector(".sk-page-title-left")!;
      const wsTitle = titleRow.querySelector<HTMLElement>(".sk-page-title-workspace")!;
      const pencilBtn = titleRow.querySelector<HTMLButtonElement>("button.sk-pencil-btn")!;
      expect(wsTitle).not.toBeNull();
      expect(wsTitle.textContent).toBe("Client Alpha");
      // Workspace title sits strictly between .sk-page-title-left and .sk-pencil-btn
      expect(titleLeft.compareDocumentPosition(wsTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(wsTitle.compareDocumentPosition(pencilBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      await act(async () => {
        await switchWorkspace("main");
      });
      await settle();
      expect(wsTitle.textContent).toBe("Main (Global)");

      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={["/settings"]}>
            <SectionShell sectionName="Settings" showWorkspaceSwitcher={false} pageTitle="Settings">
              <p>body</p>
            </SectionShell>
          </MemoryRouter>
        );
      });
      expect(host.querySelector(".sk-page-title-workspace")).toBeNull();
    } finally {
      await switchWorkspace("main");
      await deleteWorkspace(clientWs.id);
    }
  });
});

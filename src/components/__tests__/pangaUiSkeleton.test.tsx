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

    // Archive task via ⋯ CardActionMenu -> Undo toast restores it immediately
    await click(card.querySelector("button.sk-dots-btn"));
    const menu = document.body.querySelector('[role="menu"][aria-label="Actions for Deploy hotfix"]')!;
    await click([...menu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Archive"));
    expect(host.querySelectorAll(".sk-card")).toHaveLength(0);
    expect(host.textContent).toContain('Archived "Deploy hotfix"');
    expect(host.textContent).toContain("Undo");

    const archiveToast = [...host.querySelectorAll(".toast")].find((t) =>
      t.textContent?.includes('Archived "Deploy hotfix"')
    );
    await click([...(archiveToast?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === "Undo"));
    expect(host.querySelectorAll(".sk-card")).toHaveLength(1);

    // Archive permanently and inspect Archived view via TaskFlow actions -> Archived -> Restore
    const cardAgain = [...host.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes("Deploy hotfix"))!;
    await click(cardAgain.querySelector("button.sk-dots-btn"));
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
    const archivedCardBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Actions for archived task Deploy hotfix"]'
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

  it("shows all open tasks in an ordered Priority playlist inside Tasks with high first and persistent Up/Down reordering", async () => {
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

    expect(host.querySelector(".tasks-priority-list")).not.toBeNull();
    expect(host.textContent).toContain("Overdue item");
    expect(host.textContent).toContain("High sooner");
    expect(host.textContent).toContain("Med task");
    expect(host.textContent).toContain("Unranked chore");
    expect(host.textContent).not.toContain("Archived prio item");

    // High priority tasks appear ahead of medium/low/unranked by default, nearest due first
    const getTitles = () =>
      [...host.querySelectorAll<HTMLElement>("[data-priority-row]")].map((el) =>
        el.querySelector(".sk-card-title")?.textContent?.trim()
      );
    expect(getTitles()).toEqual([
      "High sooner",
      "High later",
      "Med task",
      "Overdue item",
      "Unranked chore",
    ]);

    // Drag handles exist on every row
    expect(host.querySelectorAll(".priority-drag-handle")).toHaveLength(5);

    // Move "Unranked chore" up once and confirm order persists in IndexedDB
    const moveUpBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Move Unranked chore up"]')!;
    await click(moveUpBtn);
    await vi.waitFor(() => {
      const titles = getTitles();
      expect(titles.indexOf("Unranked chore")).toBe(3);
    });
    const stored = await listAllTasks();
    expect(stored.find((t) => t.title === "Unranked chore")?.priorityRank).toBe(3);
  });

  it("renders summary count without inline SectionShell search button (Stage C moved search to header)", async () => {
    const list = await createTaskList({ title: "Errands" });
    await createTask({ listId: list.id, title: "Buy apples" });
    await createTask({ listId: list.id, title: "Fix fence" });

    await mountTasks(list.id);

    expect(host.querySelector('button[aria-label="Search TaskFlow"]')).toBeNull();
    expect(host.querySelector('[data-testid="section-summary"]')?.textContent).toContain("2 tasks");
    expect(host.textContent).toContain("Buy apples");
    expect(host.textContent).toContain("Fix fence");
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

  it("renders TaskFlow BottomNavBar with 3 tabs (Tasks, Calendar, Reminders), omits Priority/Settings, shows Priority button inside Tasks, and switches to embedded Reminders in-place", async () => {
    await createReminder({
      message: "Check fused reminders tab",
      triggerAt: Date.now() + 60_000,
      timed: false,
      linkedEntityType: null,
      linkedEntityId: null,
    });
    await mountTasks();

    const sectionTop = host.querySelector(".sk-section-top");
    const summaryRow = host.querySelector(".sk-summary-row");
    const bottomNav = host.querySelector(".sk-bottom-bar");
    expect(sectionTop).not.toBeNull();
    expect(bottomNav).not.toBeNull();
    expect(sectionTop!.contains(bottomNav)).toBe(true);
    expect(summaryRow).not.toBeNull();
    expect(sectionTop!.compareDocumentPosition(summaryRow!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const bottomTabs = [...host.querySelectorAll<HTMLButtonElement>('.sk-bottom-bar [role="tab"]')].map((b) =>
      b.textContent?.trim()
    );
    expect(bottomTabs).toEqual(["Tasks", "Calendar", "Reminders"]);
    expect(bottomTabs).not.toContain("Priority");
    expect(bottomTabs).not.toContain("Settings");
    expect(host.querySelector(".tasks-priority-btn")?.textContent).toContain("Priority");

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

  it("SkeletonCard v2 keeps Subtask, Move, and ⋯ on one meta row, omits card Pencil, and puts Copy inside ⋯", async () => {
    const workWs = await createWorkspace("Work");
    try {
      await createTask({ listId: null, title: "Write layout verification" });
      await mountTasks();

      const taskCard = [...host.querySelectorAll(".sk-card")].find((c) =>
        c.textContent?.includes("Write layout verification")
      )!;
      expect(taskCard).toBeDefined();
      const metaRow = taskCard.querySelector(".sk-card-meta-row")!;
      expect(metaRow).not.toBeNull();
      const trailing = metaRow.querySelector(".sk-card-trailing")!;
      expect(trailing).not.toBeNull();
      // Stage C: no card Pencil and Copy moved into ⋯ menu.
      expect(trailing.querySelector('button[title="Edit"]')).toBeNull();
      expect(trailing.querySelector('button[aria-label="Copy Write layout verification"]')).toBeNull();
      expect(trailing.querySelector('button[aria-label="Add subtask to Write layout verification"]')).not.toBeNull();
      expect(trailing.querySelector('button[title="Move"]')).not.toBeNull();
      const moreBtn = trailing.querySelector<HTMLButtonElement>('button[aria-label="Actions for Write layout verification"]')!;
      expect(moreBtn).not.toBeNull();
      await click(moreBtn);
      const menu = document.body.querySelector('[role="menu"][aria-label="Actions for Write layout verification"]')!;
      expect([...menu.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Copy")).toBe(true);
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
    } finally {
      await deleteWorkspace(workWs.id);
    }

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=TaskFlow"]}>
          <SkeletonCard
            title="Card with media"
            media={<div data-testid="card-media-slot">Preview</div>}
            menuTriggerMode="dots"
            menuItems={[{ id: "delete", label: "Delete", danger: true, onSelect: () => {} }]}
            onCopy={() => {}}
          />
        </MemoryRouter>
      );
    });
    await settle();

    const card = host.querySelector(".sk-card")!;
    const mainRow = card.querySelector(".sk-card-main-row")!;
    const mediaEl = card.querySelector(".sk-card-media")!;
    const metaRow = card.querySelector(".sk-card-meta-row")!;
    expect(mainRow).not.toBeNull();
    expect(mediaEl).not.toBeNull();
    expect(metaRow).not.toBeNull();
    expect(mainRow.compareDocumentPosition(mediaEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mediaEl.compareDocumentPosition(metaRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mediaEl.querySelector('[data-testid="card-media-slot"]')).not.toBeNull();
  });

  it("displays stacked Tab and Workspace steppers and renames default Main workspace to Global", async () => {
    const clientWs = await createWorkspace("Client Alpha");
    try {
      await switchWorkspace(clientWs.id);
      await mountTasks();

      const tabSelector = host.querySelector<HTMLElement>('[data-testid="tab-selector"]')!;
      const wsSelector = host.querySelector<HTMLElement>('[data-testid="workspace-selector"]')!;
      expect(tabSelector).not.toBeNull();
      expect(wsSelector).not.toBeNull();
      expect(tabSelector.querySelector(".sk-scroll-chip-active")?.textContent).toBe("TaskFlow");
      expect(wsSelector.querySelector(".sk-scroll-chip-active")?.textContent).toBe("Client Alpha");
      expect(wsSelector.compareDocumentPosition(tabSelector) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      await act(async () => {
        await switchWorkspace("main");
      });
      await settle();
      expect(wsSelector.querySelector(".sk-scroll-chip-active")?.textContent).toBe("Global");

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

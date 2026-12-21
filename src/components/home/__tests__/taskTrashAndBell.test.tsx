import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { resetGuestSession } from "../../../auth/session";
import { db, runInWorkspaceDb, switchWorkspaceDb } from "../../../data/db";
import { accountDb } from "../../../data/accountDb";
import { createWorkspace } from "../../../data/workspaces";
import { getActiveWorkspaceId } from "../../../data/workspaceState";
import {
  createTaskInWorkspace,
  deleteTaskWithRemindersInWorkspace,
  toggleTaskCompletionInWorkspace,
} from "../../../data/globalWorkspace";
import {
  completeReminder,
  createReminder,
  listReminders,
  resolveLinkedRemindersForCompletedTask,
} from "../../../data/reminders";
import { clearHistory, undo } from "../../../data/history";
import TaskListsHome from "../TaskListsHome";
import { ConfirmDialogHost, ToastContainer } from "../../ui";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function renderTasks() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <>
        <TaskListsHome />
        <ToastContainer />
        <ConfirmDialogHost />
      </>
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 60));
  });
}

describe("Task Trash + Undo and Bell reminders (Stage 3)", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    clearHistory();
    await resetGuestSession();
    await switchWorkspaceDb();
    await db.open();
    await db.tasks.clear();
    await accountDb.open();
    await accountDb.reminders.clear();
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount());
    }
    host?.remove();
    root = null;
    host = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("deletes task, descendant subtasks, and linked reminder in a non-active workspace and restores all on undo", async () => {
    const otherWs = await createWorkspace("Side Project");
    const parent = (await createTaskInWorkspace(otherWs.id, { title: "Launch site" }))!;
    const child = (await createTaskInWorkspace(otherWs.id, { title: "Update DNS", parentId: parent.id }))!;
    const grandChild = (await createTaskInWorkspace(otherWs.id, { title: "Verify SSL", parentId: child.id }))!;
    const linked = await createReminder({
      message: parent.title,
      triggerAt: Date.now() + 3_600_000,
      linkedEntityType: "task",
      linkedEntityId: parent.id,
    });

    const summary = await deleteTaskWithRemindersInWorkspace(otherWs.id, parent.id, parent.title);
    expect(summary).toEqual({ deletedSubtaskCount: 2, deletedReminderCount: 1 });

    await runInWorkspaceDb(otherWs.id, async (conn) => {
      expect(await conn.tasks.toArray()).toHaveLength(0);
    });
    expect(await listReminders()).toHaveLength(0);

    const undone = await undo();
    expect(undone).not.toBeNull();

    await runInWorkspaceDb(otherWs.id, async (conn) => {
      const remaining = await conn.tasks.toArray();
      expect(remaining.map((t) => t.id).sort()).toEqual([child.id, grandChild.id, parent.id].sort());
    });
    const restoredReminders = await listReminders();
    expect(restoredReminders.map((r) => r.id)).toEqual([linked.id]);
  });

  it("removes both one-off and repeating linked reminders when task completes, without ticking task when reminder completes", async () => {
    const mainWsId = getActiveWorkspaceId();
    const task = (await createTaskInWorkspace(mainWsId, { title: "Pay rent" }))!;
    const now = Date.now();
    const oneOff = await createReminder({
      message: "Pay rent",
      triggerAt: now + 3_600_000,
      recurrence: null,
      linkedEntityType: "task",
      linkedEntityId: task.id,
    });
    const repeating = await createReminder({
      message: "Pay rent monthly",
      triggerAt: now + 7_200_000,
      recurrence: { freq: "monthly", interval: 1, anchorAt: now + 7_200_000 },
      linkedEntityType: "task",
      linkedEntityId: task.id,
    });

    // Ticking a reminder must NOT complete its linked task
    await completeReminder(oneOff.id);
    const taskAfterReminderDone = await db.tasks.get(task.id);
    expect(taskAfterReminderDone?.status).not.toBe("done");

    // Completing the task removes remaining open linked reminders (including repeating)
    await toggleTaskCompletionInWorkspace(mainWsId, task.id);
    const removedCount = await resolveLinkedRemindersForCompletedTask(task.id);
    expect(removedCount).toBe(1);
    const stillOpen = await listReminders();
    expect(stillOpen.find((r) => r.id === repeating.id)).toBeUndefined();
  });

  it("renders task quick buttons in order, hides This evening after 18:00, and lets Trash undo restore task and reminder", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 21, 19, 0, 0)); // 19:00 local

    const task = (await createTaskInWorkspace(getActiveWorkspaceId(), {
      title: "Ship release",
    }))!;

    await renderTasks();

    const card = Array.from(host!.querySelectorAll(".sk-card")).find((c) =>
      c.textContent?.includes("Ship release")
    )!;
    expect(card).toBeDefined();

    // Verify order: subtask, bell, trash, more dots
    const actionBtns = Array.from(card.querySelectorAll<HTMLButtonElement>(".sk-card-trailing button"));
    const labels = actionBtns.map((b) => b.getAttribute("aria-label") || "");
    expect(labels[0]).toContain("Add subtask to Ship release");
    expect(labels[1]).toContain("Remind me about Ship release");
    expect(labels[2]).toContain("Delete Ship release");
    expect(labels[3]).toContain("Actions");

    // Open bell sheet after 18:00 -> "This evening (18:00)" must be hidden
    await act(async () => {
      actionBtns[1].click();
    });
    const sheet = document.querySelector('[role="dialog"]')!;
    expect(sheet).not.toBeNull();
    expect(sheet.textContent).toContain("In 1 hour");
    expect(sheet.textContent).not.toContain("This evening (18:00)");
    expect(sheet.textContent).toContain("Tomorrow (09:00)");
    expect(sheet.textContent).toContain("Pick date and time");
    expect(sheet.textContent).toContain("Reminders alert only while Panga is open.");

    // Create reminder via "In 1 hour"
    const inOneHour = Array.from(sheet.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("In 1 hour")
    )!;
    await act(async () => {
      inOneHour.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const reminders = await listReminders();
    expect(reminders).toHaveLength(1);
    expect(reminders[0].linkedEntityType).toBe("task");
    expect(reminders[0].linkedEntityId).toBe(task.id);

    // Trash immediately deletes task + reminder and shows Undo toast
    const refreshedCard = Array.from(host!.querySelectorAll(".sk-card")).find((c) =>
      c.textContent?.includes("Ship release")
    )!;
    const bellBtn = refreshedCard.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    expect(bellBtn).not.toBeNull();
    const deleteBtn = refreshedCard.querySelector<HTMLButtonElement>('button[aria-label="Delete Ship release"]')!;
    await act(async () => {
      deleteBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(await db.tasks.toArray()).toHaveLength(0);
    expect(await listReminders()).toHaveLength(0);
    expect(document.body.textContent).toContain("1 reminder");

    // Clicking Undo restores both task and linked reminder
    const undoBtn = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === "Undo"
    )!;
    expect(undoBtn).toBeDefined();
    await act(async () => {
      undoBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect((await db.tasks.toArray()).map((t) => t.id)).toEqual([task.id]);
    expect((await listReminders()).map((r) => r.linkedEntityId)).toEqual([task.id]);
  });
});

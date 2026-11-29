import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetGuestSession } from "../../auth/session";
import { accountDb, ensureAccountDbReady } from "../accountDb";
import { ensureSeedData } from "../db";
import { createTaskList } from "../taskLists";
import { createTask, getTask, toggleTaskCompleted, updateTask } from "../tasks";
import {
  buildTrackRecord,
  computeCompletionStreak,
  toggleTaskInWorkspace,
} from "../trackRecord";
import { createWorkspace, switchWorkspace } from "../workspaces";
import { DEFAULT_WORKSPACE_ID } from "../workspaceState";

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
  await ensureSeedData();
});

afterEach(() => {
  localStorage.clear();
});

describe("Track record", () => {
  it("tracks completedAt timestamps on complete and clears them on reopen", async () => {
    const list = await createTaskList({ title: "Today" });
    const task = await createTask({ listId: list.id, title: "Write tests" });
    expect(task.completedAt).toBeUndefined();

    await toggleTaskCompleted(task.id);
    const done = await getTask(task.id);
    expect(done?.completed).toBe(true);
    expect(typeof done?.completedAt).toBe("number");

    await updateTask(task.id, { completed: false });
    const reopened = await getTask(task.id);
    expect(reopened?.completed).toBe(false);
    expect(reopened?.completedAt).toBeNull();
  });

  it("computes consecutive local-day streaks cleanly", () => {
    const day0 = new Date(2026, 10, 29, 12, 0, 0).getTime();
    const day1 = new Date(2026, 10, 28, 16, 0, 0).getTime();
    const day2 = new Date(2026, 10, 27, 9, 0, 0).getTime();
    const gap = new Date(2026, 10, 25, 9, 0, 0).getTime();

    expect(computeCompletionStreak([day0, day1, day2, gap], day0)).toBe(3);
    expect(computeCompletionStreak([day1, day2], day0)).toBe(2);
    expect(computeCompletionStreak([gap], day0)).toBe(0);
  });

  it("builds cross-workspace metrics, checks daily suggestions against completed tasks, and toggles remote workspace tasks", async () => {
    const mainList = await createTaskList({ title: "Personal" });
    const tDoneMain = await createTask({ listId: mainList.id, title: "Buy groceries for dinner" });
    await toggleTaskCompleted(tDoneMain.id);

    const overdueTask = await createTask({
      listId: mainList.id,
      title: "Renew passport",
      dueDate: Date.now() - 3 * 24 * 60 * 60 * 1000,
    });

    const devWs = await createWorkspace("Engineering");
    const devList = await createTaskList({ title: "Release" });
    const tDoneDev = await createTask({ listId: devList.id, title: "Fix package-lock.json sync" });
    await toggleTaskCompleted(tDoneDev.id);

    // Seed an active Daily Insight report whose first suggestion matches a completed task and second stays open.
    await ensureAccountDbReady();
    const nowMs = Date.now();
    await accountDb.dailyInsights.put({
      id: "insight_test",
      cycleKey: "2026-11-29",
      headline: "Focus on Release and Passport",
      keyTakeaways: [],
      doRightNow: [
        {
          action: "Fix package-lock.json sync",
          reason: "Unblocks Vercel build",
          workspaceId: devWs.id,
          workspaceName: "Engineering",
          targetTab: "Task lists",
          urgency: "now",
        },
        {
          action: "Submit tax receipts",
          reason: "Deadline approaching",
          workspaceId: DEFAULT_WORKSPACE_ID,
          workspaceName: "Main",
          targetTab: "Task lists",
          urgency: "today",
        },
      ],
      stats: {
        workspacesAnalyzed: 2,
        openTasks: 1,
        completedTasks: 2,
        dueTodayReminders: 0,
        overdueReminders: 0,
        thoughtsCount: 0,
      },
      provider: "gemini",
      model: "gemini-4-hydrogen",
      generatedAt: nowMs,
      updatedAt: nowMs,
    });

    // Switch back to Main so Engineering is a background workspace.
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    const full = await buildTrackRecord({ nowMs });
    expect(full.summary.totalTasks).toBe(3);
    expect(full.summary.completedTasks).toBe(2);
    expect(full.summary.overdueActive).toBe(1);
    expect(full.summary.completionRate).toBe(67);
    expect(full.openOverdueTasks.map((o) => o.task.id)).toContain(overdueTask.id);
    expect(full.completedLog.map((e) => e.task.title)).toContain("Fix package-lock.json sync");

    // Daily Insights cross-check: one completed, one open.
    expect(full.insightChecks).toHaveLength(2);
    expect(full.insightChecks[0].status).toBe("completed");
    expect(full.insightChecks[0].matchedTaskTitle).toBe("Fix package-lock.json sync");
    expect(full.insightChecks[1].status).toBe("open");

    // Search + workspace filter work cleanly.
    const filtered = await buildTrackRecord({ workspaceId: devWs.id, query: "lockfile_none" });
    expect(filtered.completedLog).toHaveLength(0);
    const filteredMatch = await buildTrackRecord({ workspaceId: devWs.id, query: "package-lock" });
    expect(filteredMatch.completedLog).toHaveLength(1);

    // Toggle a task inside the background workspace ("Engineering") directly.
    const reopened = await toggleTaskInWorkspace(devWs.id, tDoneDev.id);
    expect(reopened?.completed).toBe(false);
    const afterReopen = await buildTrackRecord({ nowMs });
    expect(afterReopen.summary.completedTasks).toBe(1);
    expect(afterReopen.insightChecks[0].status).toBe("open");
  });
});

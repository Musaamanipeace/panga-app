import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetGuestSession } from "../../auth/session";
import { exportAccountDbState, importAccountDbState } from "../accountDb";
import {
  collectAllWorkspacesDigest,
  generateDailyInsights,
  getDailyInsightsWindow,
  getLatestDailyInsight,
  listDailyInsights,
  needsDailyInsightsRefresh,
  runDailyInsightsTick,
  stopDailyInsightsScheduler,
} from "../dailyInsights";
import { ensureSeedData } from "../db";
import { createNote } from "../notes";
import { createReminder } from "../reminders";
import { setAIApiKey, setAIProvider } from "../settings";
import { createTaskList } from "../taskLists";
import { createTask, toggleTaskCompleted } from "../tasks";
import { createWorkspace, switchWorkspace } from "../workspaces";
import { DEFAULT_WORKSPACE_ID } from "../workspaceState";

const originalFetch = globalThis.fetch;

beforeEach(async () => {
  localStorage.clear();
  stopDailyInsightsScheduler();
  await resetGuestSession();
  await ensureSeedData();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  stopDailyInsightsScheduler();
  vi.restoreAllMocks();
});

describe("Daily insights", () => {
  it("computes 10:00 AM local daily windows cleanly", () => {
    const before10 = new Date(2026, 10, 29, 9, 45, 0).getTime();
    const wBefore = getDailyInsightsWindow(before10);
    expect(wBefore.cycleKey).toBe("2026-11-28");
    expect(new Date(wBefore.nextUpdateAt).getHours()).toBe(10);
    expect(new Date(wBefore.nextUpdateAt).getDate()).toBe(29);

    const after10 = new Date(2026, 10, 29, 10, 5, 0).getTime();
    const wAfter = getDailyInsightsWindow(after10);
    expect(wAfter.cycleKey).toBe("2026-11-29");
    expect(new Date(wAfter.nextUpdateAt).getHours()).toBe(10);
    expect(new Date(wAfter.nextUpdateAt).getDate()).toBe(30);

    expect(needsDailyInsightsRefresh(null, after10)).toBe(true);
    expect(
      needsDailyInsightsRefresh(
        {
          id: "insight_2026-11-28",
          cycleKey: "2026-11-28",
          headline: "Yesterday",
          keyTakeaways: [],
          doRightNow: [],
          stats: {
            workspacesAnalyzed: 1,
            openTasks: 0,
            completedTasks: 0,
            dueTodayReminders: 0,
            overdueReminders: 0,
            thoughtsCount: 0,
          },
          provider: "gemini",
          model: "gemini-4-hydrogen",
          generatedAt: before10,
          updatedAt: before10,
        },
        after10
      )
    ).toBe(true);

    expect(
      needsDailyInsightsRefresh(
        {
          id: "insight_2026-11-29",
          cycleKey: "2026-11-29",
          headline: "Today",
          keyTakeaways: [],
          doRightNow: [],
          stats: {
            workspacesAnalyzed: 1,
            openTasks: 0,
            completedTasks: 0,
            dueTodayReminders: 0,
            overdueReminders: 0,
            thoughtsCount: 0,
          },
          provider: "gemini",
          model: "gemini-4-hydrogen",
          generatedAt: after10,
          updatedAt: after10,
        },
        after10
      )
    ).toBe(false);
  });

  it("collects digest data across all workspaces and account reminders", async () => {
    const mainList = await createTaskList({ title: "Core" });
    await createTask({ listId: mainList.id, title: "Finish proposal" });
    const doneTask = await createTask({ listId: mainList.id, title: "Send draft" });
    await toggleTaskCompleted(doneTask.id);
    await createNote({ folderId: null, title: "Architecture note", body: "Key decisions here" });

    const devWs = await createWorkspace("Developer");
    const devList = await createTaskList({ title: "CLI" });
    await createTask({ listId: devList.id, title: "Fix build lockfile" });

    const nowMs = new Date(2026, 10, 29, 10, 30, 0).getTime();
    await createReminder({
      message: "Daily standup",
      triggerAt: new Date(2026, 10, 29, 14, 0, 0).getTime(),
      timed: true,
      linkedEntityType: null,
      linkedEntityId: null,
    });
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    const digest = await collectAllWorkspacesDigest(nowMs);
    expect(digest.cycleKey).toBe("2026-11-29");
    expect(digest.stats.workspacesAnalyzed).toBe(2);
    expect(digest.stats.openTasks).toBe(2);
    expect(digest.stats.completedTasks).toBe(1);
    expect(digest.stats.dueTodayReminders).toBe(1);
    const devEntry = digest.workspaces.find((w) => w.id === devWs.id);
    expect(devEntry?.openTasks.some((t) => t.title === "Fix build lockfile")).toBe(true);
  });

  it("calls /api/insights/daily when no BYOK key is configured and persists reports in accountDb", async () => {
    const ws = await createWorkspace("Client Work");
    const list = await createTaskList({ title: "Deliverables" });
    await createTask({ listId: list.id, title: "Send invoice #42" });

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        provider: "gemini",
        model: "gemini-4-hydrogen",
        report: {
          headline: "Clear Client Work invoice before noon.",
          keyTakeaways: [
            {
              title: "Pending deliverable",
              detail: "Invoice #42 is still open in Deliverables.",
              workspaceName: "Client Work",
            },
          ],
          doRightNow: [
            {
              action: "Send invoice #42",
              reason: "Unlocks client payment today",
              workspaceId: ws.id,
              workspaceName: "Client Work",
              targetTab: "Task lists",
              urgency: "now",
            },
          ],
        },
      }),
    }) as unknown as typeof fetch;

    const nowMs = new Date(2026, 10, 29, 10, 15, 0).getTime();
    const report = await generateDailyInsights({ nowMs });
    expect(report.cycleKey).toBe("2026-11-29");
    expect(report.headline).toContain("Clear Client Work invoice");
    expect(report.doRightNow[0].workspaceId).toBe(ws.id);

    const stored = await getLatestDailyInsight();
    expect(stored?.id).toBe(report.id);

    // Export + re-import round-trip preserves dailyInsights in AccountDataDump.
    const dump = await exportAccountDbState();
    expect(dump.dailyInsights).toHaveLength(1);
    await importAccountDbState(dump);
    expect(await listDailyInsights()).toHaveLength(1);

    // Running tick for same cycle should skip regenerating.
    const tickRes = await runDailyInsightsTick(nowMs + 60_000);
    expect(tickRes).toBeNull();
  });

  it("throws an explicit error when server AI fails rather than returning fake insights", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: "No Gemini API key configured." }),
    }) as unknown as typeof fetch;

    await expect(
      generateDailyInsights({ nowMs: new Date(2026, 10, 29, 10, 5, 0).getTime() })
    ).rejects.toThrow(/No Gemini API key configured/i);
  });

  it("routes through configured BYOK key when present in Settings", async () => {
    await setAIProvider("openai");
    await setAIApiKey("openai", "sk-test-123");

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                headline: "BYOK daily focus ready.",
                keyTakeaways: [
                  { title: "All clear", detail: "1 workspace checked.", workspaceName: "Main" },
                ],
                doRightNow: [],
              }),
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const report = await generateDailyInsights({
      nowMs: new Date(2026, 10, 29, 11, 0, 0).getTime(),
    });
    expect(report.provider).toBe("openai");
    expect(report.headline).toBe("BYOK daily focus ready.");
  });
});

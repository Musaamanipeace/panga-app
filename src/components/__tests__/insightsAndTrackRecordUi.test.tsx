import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { resetGuestSession } from "../../auth/session";
import { stopDailyInsightsScheduler } from "../../data/dailyInsights";
import { ensureSeedData } from "../../data/db";
import { createTaskList } from "../../data/taskLists";
import { createTask, toggleTaskCompleted } from "../../data/tasks";
import { createWorkspace, switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../data/workspaceState";
import WorkspaceSwitcher from "../WorkspaceSwitcher";
import PangaHome from "../../pages/PangaHome";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const originalFetch = globalThis.fetch;
let root: Root | null = null;
let host: HTMLElement;

async function settle(ms = 80) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mountHome(initialUrl: string, withSwitcher = false) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[initialUrl]}>
        {withSwitcher && <WorkspaceSwitcher onChanged={() => {}} />}
        <Routes>
          <Route path="/home" element={<PangaHome />} />
          <Route path="/settings" element={<div>Settings Page</div>} />
        </Routes>
      </MemoryRouter>
    );
  });
  await settle();
}

beforeEach(async () => {
  localStorage.clear();
  stopDailyInsightsScheduler();
  await resetGuestSession();
  await ensureSeedData();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  globalThis.fetch = originalFetch;
  stopDailyInsightsScheduler();
  vi.restoreAllMocks();
});

describe("Daily insights and Track record tabs UI", () => {
  it("renders Daily insights tab, generates insights via API, and tracks follow-through in Track record", async () => {
    const devWs = await createWorkspace("Developer");
    const devList = await createTaskList({ title: "Ops" });
    const task = await createTask({ listId: devList.id, title: "Deploy staging build" });
    await toggleTaskCompleted(task.id);
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        provider: "gemini",
        model: "gemini-4-hydrogen",
        report: {
          headline: "Verify staging deployment across Developer workspace.",
          keyTakeaways: [
            {
              title: "Staging task done",
              detail: "Deploy staging build was completed in Ops.",
              workspaceName: "Developer",
            },
          ],
          doRightNow: [
            {
              action: "Deploy staging build",
              reason: "Verify completion in Ops",
              workspaceId: devWs.id,
              workspaceName: "Developer",
              targetTab: "Task lists",
              urgency: "now",
            },
          ],
        },
      }),
    }) as unknown as typeof fetch;

    await mountHome("/home?tab=Daily%20insights");
    expect(host.textContent).toContain("Daily insights");

    const genBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Generate daily insights")
    );
    expect(genBtn).toBeDefined();
    await act(async () => {
      genBtn!.click();
    });
    await vi.waitFor(
      () => {
        expect(host.textContent).toContain("Verify staging deployment across Developer workspace.");
      },
      { timeout: 3000 }
    );
    expect(host.textContent).toContain("Staging task done");
    expect(host.textContent).toContain("Deploy staging build");

    // Switch to Track record tab via the section chip.
    const trackChip = [...host.querySelectorAll(".chip")].find(
      (b) => b.textContent?.trim() === "Track record"
    ) as HTMLButtonElement | undefined;
    expect(trackChip).toBeDefined();
    await act(async () => {
      trackChip!.click();
    });

    await vi.waitFor(
      () => {
        expect(host.textContent).toContain("Check against Daily Insights");
        expect(host.textContent).toContain("Completed");
        expect(host.textContent).toContain("Deploy staging build");
      },
      { timeout: 3000 }
    );

    // Reopen the completed task directly from Track record and verify update.
    const reopenBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Reopen"
    ) as HTMLButtonElement | undefined;
    expect(reopenBtn).toBeDefined();
    await act(async () => {
      reopenBtn!.click();
    });

    await vi.waitFor(
      () => {
        expect(host.textContent).toContain("Still open");
      },
      { timeout: 3000 }
    );
  });

  it("navigates cleanly from Daily insights cards/takeaways, Track record bullets, and deep-link URLs across workspaces", async () => {
    const devWs = await createWorkspace("WorkOps");
    const opsList = await createTaskList({ title: "Release Pipeline" });
    const parentTask = await createTask({ listId: opsList.id, title: "Prepare production release" });
    const overdueSubtask = await createTask({
      listId: opsList.id,
      parentId: parentTask.id,
      title: "Rotate staging certificates",
      dueDate: Date.now() - 3 * 86_400_000,
    });
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    const { createReminder } = await import("../../data/reminders");
    await createReminder({
      message: "Morning standup",
      triggerAt: Date.now() + 30 * 60_000,
      timed: false,
      linkedEntityType: null,
      linkedEntityId: null,
    });
    await createReminder({
      message: "Pay domain invoice",
      triggerAt: Date.now() - 2 * 86_400_000,
      timed: false,
      linkedEntityType: null,
      linkedEntityId: null,
    });

    const { createLinkFolder } = await import("../../data/linkFolders");
    const { createLink } = await import("../../data/links");
    const linkFolder = await createLinkFolder({ title: "Cloud Docs" });
    const targetLink = await createLink({
      folderId: linkFolder.id,
      title: "Gateway Runbook",
      url: "https://example.com/runbook",
    });

    globalThis.fetch = vi.fn().mockImplementation(async (url: RequestInfo | URL) => {
      if (String(url).includes("/api/insights/track-record")) {
        return {
          ok: true,
          json: async () => ({
            provider: "gemini",
            model: "gemini-4-hydrogen",
            audit: {
              verdict: "Rotate staging certificates is waiting in WorkOps.",
              wins: ["Keep Momentum"],
              gaps: ["Rotate staging certificates"],
              nextMove: "Check Overdue reminders today.",
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          provider: "gemini",
          model: "gemini-4-hydrogen",
          report: {
            headline: "Finish Rotate staging certificates before release.",
            keyTakeaways: [
              {
                title: "Certificate rotation needed",
                detail: "Open Rotate staging certificates inside Release Pipeline.",
                workspaceId: devWs.id,
                workspaceName: "WorkOps",
                targetTab: "Task lists",
                listId: opsList.id,
                itemId: overdueSubtask.id,
                itemType: "task",
              },
            ],
            doRightNow: [
              {
                action: "Rotate staging certificates",
                reason: "Overdue blocker in Release Pipeline",
                workspaceId: devWs.id,
                workspaceName: "WorkOps",
                targetTab: "Task lists",
                listId: opsList.id,
                itemId: overdueSubtask.id,
                itemType: "task",
                urgency: "now",
              },
            ],
          },
        }),
      };
    }) as unknown as typeof fetch;

    await mountHome("/home?tab=Daily%20insights", true);

    // Generate daily insights
    const genBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Generate daily insights")
    );
    await act(async () => {
      genBtn!.click();
    });
    await settle();

    // Tapping Workspaces stat card opens workspace switcher picker & focuses filter input
    const wsStatBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label*="Open workspace switcher"]'
    );
    expect(wsStatBtn).not.toBeNull();
    await act(async () => {
      wsStatBtn!.click();
    });
    await settle(40);
    expect(host.querySelector(".workspace-menu")).not.toBeNull();

    // Close workspace menu by pressing Escape
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await settle();

    // Tapping "Overdue reminders" stat card pre-selects Overdue view on Reminders tab
    const overdueStatBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label*="Overdue reminders"]'
    );
    expect(overdueStatBtn).not.toBeNull();
    await act(async () => {
      overdueStatBtn!.click();
    });
    await settle();
    const overdueTab = [...host.querySelectorAll<HTMLButtonElement>(".rem-view-tab")].find((t) =>
      t.textContent?.includes("Overdue")
    );
    expect(overdueTab?.getAttribute("aria-selected")).toBe("true");
    expect(host.textContent).toContain("Pay domain invoice");

    // Go back to Daily insights and tap "Reminders today" stat card -> pre-selects Today view
    const insightsChip = [...host.querySelectorAll<HTMLButtonElement>(".pg-chips .chip")].find(
      (b) => b.textContent?.trim() === "Daily insights"
    )!;
    await act(async () => {
      insightsChip.click();
    });
    await settle();
    const todayStatBtn = host.querySelector<HTMLButtonElement>(
      'button[aria-label*="Reminders today"]'
    );
    expect(todayStatBtn).not.toBeNull();
    await act(async () => {
      todayStatBtn!.click();
    });
    await settle();
    const todayTab = [...host.querySelectorAll<HTMLButtonElement>(".rem-view-tab")].find((t) =>
      t.textContent?.includes("Today")
    );
    expect(todayTab?.getAttribute("aria-selected")).toBe("true");
    expect(host.textContent).toContain("Morning standup");

    // Return to Daily insights and click inline reference link on Rotate staging certificates -> switches to WorkOps & expands parent task
    const insightsChip2 = [...host.querySelectorAll<HTMLButtonElement>(".pg-chips .chip")].find(
      (b) => b.textContent?.trim() === "Daily insights"
    )!;
    await act(async () => {
      insightsChip2.click();
    });
    await settle();

    const inlineTaskLink = [...host.querySelectorAll<HTMLButtonElement>(".ref-inline-link")].find(
      (b) => b.textContent?.trim() === "Rotate staging certificates"
    );
    expect(inlineTaskLink).toBeDefined();
    await act(async () => {
      inlineTaskLink!.click();
    });
    await settle(100);
    expect(host.textContent).toContain("Release Pipeline");
    const highlightedTask = host.querySelector(".tl-task-row-highlight");
    expect(highlightedTask).not.toBeNull();
    expect(highlightedTask!.textContent).toContain("Rotate staging certificates");

    // Test Track record Overdue Open + AI check inline clickable links
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    const trackChip = [...host.querySelectorAll<HTMLButtonElement>(".pg-chips .chip")].find(
      (b) => b.textContent?.trim() === "Track record"
    )!;
    await act(async () => {
      trackChip.click();
    });
    await settle();

    const aiCheckBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "AI check"
    )!;
    await act(async () => {
      aiCheckBtn.click();
    });
    await settle();
    const auditLink = host.querySelector<HTMLButtonElement>(".tr-audit-card .ref-inline-link");
    expect(auditLink).not.toBeNull();

    // Direct deep link to Links item highlights target link row inside its folder
    await act(async () => root?.unmount());
    host.remove();
    await mountHome(`/home?tab=Links&folder=${linkFolder.id}&link=${targetLink.id}`);
    const highlightedLink = host.querySelector(".link-row-highlight");
    expect(highlightedLink).not.toBeNull();
    expect(highlightedLink!.textContent).toContain("Gateway Runbook");
  });
});

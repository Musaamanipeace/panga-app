import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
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
let navTo: ((to: string) => void) | null = null;

function NavBridge() {
  navTo = useNavigate();
  return null;
}

async function settle(ms = 80) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}


const findButtonByText = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));

async function waitForButton(host: HTMLElement, text: string) {
  await vi.waitFor(() => expect(findButtonByText(host, text)).toBeDefined(), { timeout: 5000 });
  return findButtonByText(host, text)!;
}

async function mountHome(initialUrl: string, withSwitcher = false) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[initialUrl]}>
        <NavBridge />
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

    // The tab loads its saved briefing asynchronously; wait for the button instead of a fixed delay.
    const genBtn = await waitForButton(host, "Generate daily insights");
    await act(async () => {
      genBtn.click();
    });
    await vi.waitFor(
      () => {
        expect(host.textContent).toContain("Verify staging deployment across Developer workspace.");
      },
      { timeout: 3000 }
    );
    expect(host.textContent).toContain("Staging task done");
    expect(host.textContent).toContain("Deploy staging build");

    // Navigate to Track record tab.
    await act(async () => {
      navTo!("/home?tab=Track%20record");
    });

    await vi.waitFor(
      () => {
        expect(host.textContent).toContain("Daily Insights check");
        expect(host.textContent).toContain("Completed");
      },
      { timeout: 3000 }
    );
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Track record");

    // Switch to Completed tab via BottomNavBar and reopen the task via CardActionMenu.
    const completedTab = [...host.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes("Completed")
    ) as HTMLButtonElement | undefined;
    expect(completedTab).toBeDefined();
    await act(async () => {
      completedTab!.click();
    });
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Track record");
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Deploy staging build");
    });

    const completedCardBtn = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) =>
      b.textContent?.includes("Deploy staging build")
    ) as HTMLButtonElement | undefined;
    expect(completedCardBtn).toBeDefined();
    await act(async () => {
      completedCardBtn!.click();
    });
    const reopenBtn = [...document.body.querySelectorAll('[role="menu"] button')].find(
      (b) => b.textContent?.trim() === "Reopen"
    ) as HTMLButtonElement | undefined;
    expect(reopenBtn).toBeDefined();
    await act(async () => {
      reopenBtn!.click();
    });

    // Switch back to Overview to see "Still open" status in Daily Insights check
    const overviewTab = [...host.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes("Overview")
    ) as HTMLButtonElement;
    await act(async () => {
      overviewTab.click();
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
    const genBtn = await waitForButton(host, "Generate daily insights");
    await act(async () => {
      genBtn.click();
    });
    await settle();

    // Tapping Workspaces stat card opens workspace switcher picker & focuses filter input
    const findWsStatBtn = () =>
      host.querySelector<HTMLButtonElement>('button[aria-label*="Open workspace switcher"]');
    await vi.waitFor(() => expect(findWsStatBtn()).not.toBeNull(), { timeout: 5000 });
    const wsStatBtn = findWsStatBtn();
    await act(async () => {
      wsStatBtn!.click();
    });
    await vi.waitFor(() => expect(document.body.querySelector('[data-testid="workspace-manage-dialog"]')).not.toBeNull(), { timeout: 5000 });

    // Close workspace menu by pressing Escape
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await settle();

    // Tapping "Overdue reminders" stat card pre-selects Overdue view on Reminders tab
    const findOverdueStatBtn = () =>
      host.querySelector<HTMLButtonElement>('button[aria-label*="Overdue reminders"]');
    await vi.waitFor(() => expect(findOverdueStatBtn()).not.toBeNull(), { timeout: 5000 });
    const overdueStatBtn = findOverdueStatBtn();
    await act(async () => {
      overdueStatBtn!.click();
    });
    await settle();
    const findOverdueTab = () =>
      [...host.querySelectorAll<HTMLButtonElement>(".rem-view-tab")].find((t) => t.textContent?.includes("Overdue"));
    await vi.waitFor(() => expect(findOverdueTab()?.getAttribute("aria-selected")).toBe("true"), { timeout: 5000 });
    expect(host.textContent).toContain("Pay domain invoice");

    // Go back to Daily insights and tap "Reminders today" stat card -> pre-selects Today view
    await act(async () => {
      navTo!("/home?tab=Daily%20insights");
    });
    await settle();
    const findTodayStatBtn = () =>
      host.querySelector<HTMLButtonElement>('button[aria-label*="Reminders today"]');
    await vi.waitFor(
      () => {
        expect(findTodayStatBtn()).not.toBeNull();
      },
      { timeout: 4000 },
    );
    const todayStatBtn = findTodayStatBtn()!;
    await act(async () => {
      todayStatBtn.click();
    });
    await settle();
    const todayTab = [...host.querySelectorAll<HTMLButtonElement>(".rem-view-tab")].find((t) =>
      t.textContent?.includes("Today")
    );
    expect(todayTab?.getAttribute("aria-selected")).toBe("true");
    expect(host.textContent).toContain("Morning standup");

    // Return to Daily insights and tap card for Rotate staging certificates -> switches to WorkOps & expands parent task
    await act(async () => {
      navTo!("/home?tab=Daily%20insights");
    });
    await settle();

    // The tab remounts and reloads the saved briefing asynchronously; wait for the card
    // instead of assuming a fixed delay is enough on a slow or busy machine.
    const findTaskActionCardBtn = () =>
      [...host.querySelectorAll<HTMLButtonElement>(".sk-card button.sk-card-body")].find((b) =>
        b.textContent?.includes("Rotate staging certificates")
      );
    await vi.waitFor(
      () => {
        expect(findTaskActionCardBtn()).toBeDefined();
      },
      { timeout: 5000 }
    );
    const taskActionCardBtn = findTaskActionCardBtn();
    await act(async () => {
      taskActionCardBtn!.click();
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Release Pipeline");
    });
    const highlightedTask = host.querySelector(".sk-card-highlight");
    expect(highlightedTask).not.toBeNull();
    expect(highlightedTask!.textContent).toContain("Rotate staging certificates");

    // Test Track record Overdue Open + AI check inline clickable links (via pencil menu)
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    await act(async () => {
      navTo!("/home?tab=Track%20record");
    });
    await settle();

    const pencilBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Track record options"]')!;
    expect(pencilBtn).not.toBeNull();
    await act(async () => {
      pencilBtn.click();
    });
    const aiCheckBtn = [...document.body.querySelectorAll('[role="menu"] button')].find(
      (b) => b.textContent?.trim() === "AI check"
    ) as HTMLButtonElement;
    expect(aiCheckBtn).toBeDefined();
    await act(async () => {
      aiCheckBtn.click();
    });
    await settle();
    await vi.waitFor(() => expect(host.querySelector(".tr-audit-card .ref-inline-link")).not.toBeNull(), { timeout: 5000 });

    // Direct deep link to Links item highlights target link card inside its folder
    await act(async () => root?.unmount());
    host.remove();
    await mountHome(`/home?tab=Links&folder=${linkFolder.id}&link=${targetLink.id}`);
    await vi.waitFor(() => expect(host.querySelector(".sk-card-highlight")).not.toBeNull(), { timeout: 5000 });
    expect(host.querySelector(".sk-card-highlight")!.textContent).toContain("Gateway Runbook");
  });
});

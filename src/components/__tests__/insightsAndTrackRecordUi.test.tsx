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

async function mountHome(initialUrl: string) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[initialUrl]}>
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
    await settle();

    expect(host.textContent).toContain("Verify staging deployment across Developer workspace.");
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
    await settle();

    expect(host.textContent).toContain("Check against Daily Insights");
    expect(host.textContent).toContain("Completed");
    expect(host.textContent).toContain("Deploy staging build");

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
});

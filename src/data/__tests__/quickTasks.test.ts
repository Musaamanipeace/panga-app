// src/data/__tests__/quickTasks.test.ts
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDraftsFromInput,
  commitQuickTasks,
  createTaskListInWorkspace,
  getQuickTaskDrafts,
  loadWorkspaceDestinations,
  parseQuickTaskInput,
  recordLearnedDestination,
  saveQuickTaskDrafts,
} from "../quickTasks";
import {
  applyDestinationSuggestions,
  rankUnsureDraftsWithAI,
  suggestDestinationLocal,
} from "../quickTaskDestination";
import { createWorkspace } from "../workspaces";
import { DEFAULT_WORKSPACE_ID, listWorkspaces } from "../workspaceState";
import { clearAllLocalData, runInWorkspaceDb } from "../db";
import { clearHistory, undo } from "../history";
import { setAIApiKey } from "../settings";
import { exportSnapshot } from "../../sync/snapshot";
import * as aiChat from "../../ai/chat";

async function clearWorkspaceDbs() {
  for (const ws of listWorkspaces()) {
    await runInWorkspaceDb(
      ws.id,
      async (conn) => {
        await conn.tasks.clear();
        await conn.taskLists.clear();
      },
      { mutate: false }
    );
  }
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  clearHistory();
  await clearAllLocalData();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await clearWorkspaceDbs();
  clearHistory();
  localStorage.clear();
});

describe("Quick task parser", () => {
  it("parses multi-line input with subtasks, #Workspace/List tokens, and priority tokens", () => {
    const raw = [
      "Ship release checklist #Work/Sprint !high",
      "  - update changelog",
      "  * tag v2 !med",
      "Buy milk #Home !low",
      "Random thought without tags",
    ].join("\n");

    const parsed = parseQuickTaskInput(raw);
    expect(parsed).toHaveLength(3);

    expect(parsed[0]).toEqual({
      title: "Ship release checklist",
      priority: "high",
      destinationToken: "Work/Sprint",
      subtasks: [
        { title: "update changelog", priority: null },
        { title: "tag v2", priority: "medium" },
      ],
    });
    expect(parsed[1]).toEqual({
      title: "Buy milk",
      priority: "low",
      destinationToken: "Home",
      subtasks: [],
    });
    expect(parsed[2]).toEqual({
      title: "Random thought without tags",
      priority: null,
      destinationToken: null,
      subtasks: [],
    });
  });
});

describe("Quick task destination suggestion engine", () => {
  it("routes #Work/Sprint to that list, title overlap to matching list, learned history to likely, and unknown titles to Main unsure", async () => {
    const workWs = await createWorkspace("Work");
    const homeWs = await createWorkspace("Home");
    const sprintList = await createTaskListInWorkspace(workWs.id, { title: "Sprint" });
    const groceriesList = await createTaskListInWorkspace(homeWs.id, { title: "Groceries" });
    const destinations = await loadWorkspaceDestinations();

    // 1. Explicit #Work/Sprint token -> sure
    const byToken = suggestDestinationLocal(
      { title: "Fix login bug", destinationToken: "Work/Sprint" },
      destinations
    );
    expect(byToken.workspaceId).toBe(workWs.id);
    expect(byToken.listId).toBe(sprintList.id);
    expect(byToken.confidence).toBe("sure");
    expect(byToken.source).toBe("token");

    // 2. Title token overlap against list title ("Groceries")
    const byTitle = suggestDestinationLocal(
      { title: "Pick up groceries on way home", destinationToken: null },
      destinations
    );
    expect(byTitle.workspaceId).toBe(homeWs.id);
    expect(byTitle.listId).toBe(groceriesList.id);
    expect(byTitle.source).toBe("title");
    expect(["sure", "likely"]).toContain(byTitle.confidence);

    // 3. Learned local history (record twice so score >= 2)
    recordLearnedDestination("Renew clinic badge", workWs.id, sprintList.id);
    recordLearnedDestination("Check clinic badge expiry", workWs.id, sprintList.id);
    const byLearned = suggestDestinationLocal(
      { title: "Send clinic paperwork", destinationToken: null },
      destinations
    );
    expect(byLearned.workspaceId).toBe(workWs.id);
    expect(byLearned.listId).toBe(sprintList.id);
    expect(byLearned.confidence).toBe("likely");
    expect(byLearned.source).toBe("learned");

    // 5. Fallback: unknown title -> Main marked unsure
    const fallback = suggestDestinationLocal(
      { title: "Zebra telescope alignment", destinationToken: null },
      destinations
    );
    expect(fallback.workspaceId).toBe(DEFAULT_WORKSPACE_ID);
    expect(fallback.listId).toBeNull();
    expect(fallback.confidence).toBe("unsure");
    expect(fallback.source).toBe("fallback");
  });

  it("validates AI-returned IDs, sends only titles and catalog names, and falls back cleanly on unknown IDs", async () => {
    const workWs = await createWorkspace("Work");
    const sprintList = await createTaskListInWorkspace(workWs.id, { title: "Sprint" });
    const destinations = await loadWorkspaceDestinations();

    // Configure an API key so AI ranking is eligible
    setAIApiKey("gemini", "test-key-for-unit-test");

    const drafts = buildDraftsFromInput("Prepare quarterly slides\nMystery errand", {
      workspaceId: DEFAULT_WORKSPACE_ID,
      listId: null,
    });
    // Attach secret notes to prove notes are NEVER sent to AI
    drafts[0].notes = "PRIVATE_NOTE_DO_NOT_SEND";

    const spy = vi.spyOn(aiChat, "chatCompletion").mockResolvedValue({
      text: JSON.stringify([
        {
          id: drafts[0].id,
          workspaceId: workWs.id,
          listId: sprintList.id,
          confidence: "likely",
          reason: "slides belong to Sprint",
        },
        {
          id: drafts[1].id,
          workspaceId: "nonexistent-workspace-id",
          listId: "nonexistent-list-id",
          confidence: "sure",
          reason: "hallucinated id",
        },
      ]),
      provider: "gemini",
      model: "gemini-2.5-flash",
    });

    const suggested = await applyDestinationSuggestions(drafts, destinations, { aiEnabled: true });

    expect(spy).toHaveBeenCalledTimes(1);
    const sentPrompt = spy.mock.calls[0][0][0].content;
    expect(sentPrompt).toContain("Prepare quarterly slides");
    expect(sentPrompt).not.toContain("PRIVATE_NOTE_DO_NOT_SEND");

    // Valid AI suggestion applied
    expect(suggested[0].workspaceId).toBe(workWs.id);
    expect(suggested[0].listId).toBe(sprintList.id);
    expect(suggested[0].confidence).toBe("likely");

    // Hallucinated IDs discarded -> cleanly falls back to Main unsure
    expect(suggested[1].workspaceId).toBe(DEFAULT_WORKSPACE_ID);
    expect(suggested[1].listId).toBeNull();
    expect(suggested[1].confidence).toBe("unsure");

    // Disabled flag skips AI completely
    spy.mockClear();
    const skipped = await rankUnsureDraftsWithAI(drafts, destinations, { enabled: false });
    expect(skipped.size).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("Quick task batch commit, single Undo across workspaces, prompt suppression & local-only drafts", () => {
  it("commits tasks across 2 workspaces (with new list & subtasks), emits zero global prompts, and reverses all in one Undo", async () => {
    const workWs = await createWorkspace("Work");
    const homeWs = await createWorkspace("Home");

    const promptSpy = vi.fn();
    window.addEventListener("panga-global-prompt", promptSpy);

    const drafts = buildDraftsFromInput(
      ["Draft spec\n  - add diagrams", "Pay electricity bill", "Buy bulbs"].join("\n"),
      { workspaceId: DEFAULT_WORKSPACE_ID, listId: null }
    );
    // Assign first task to Work (with a new list "Q4"), second to Home, third to Main (also checking no prompt fires)
    drafts[0].workspaceId = workWs.id;
    drafts[0].newListTitle = "Q4";
    drafts[1].workspaceId = homeWs.id;
    drafts[2].workspaceId = DEFAULT_WORKSPACE_ID;

    saveQuickTaskDrafts(drafts);
    expect(getQuickTaskDrafts()).toHaveLength(3);

    // Verify unapproved drafts are NOT included in snapshot exports
    const snapBefore = await exportSnapshot();
    expect(JSON.stringify(snapBefore)).not.toContain("Draft spec");

    const res = await commitQuickTasks(drafts);
    window.removeEventListener("panga-global-prompt", promptSpy);

    expect(promptSpy).not.toHaveBeenCalled();
    expect(res.rootTasks).toBe(3);
    expect(res.subtasks).toBe(1);
    expect(res.totalTasks).toBe(4);
    expect(res.summaryText).toContain("4 tasks added:");
    expect(getQuickTaskDrafts()).toHaveLength(0);

    // Check records exist across all target workspaces
    const workTasks = await runInWorkspaceDb(workWs.id, (c) => c.tasks.toArray());
    const workLists = await runInWorkspaceDb(workWs.id, (c) => c.taskLists.toArray());
    const homeTasks = await runInWorkspaceDb(homeWs.id, (c) => c.tasks.toArray());
    const mainTasks = await runInWorkspaceDb(DEFAULT_WORKSPACE_ID, (c) => c.tasks.toArray());

    expect(workLists?.some((l) => l.title === "Q4")).toBe(true);
    expect(workTasks).toHaveLength(2); // root + subtask
    expect(homeTasks).toHaveLength(1);
    expect(mainTasks).toHaveLength(1);

    // One single Undo reverses the ENTIRE batch across all workspaces
    const undoRes = await undo();
    expect(undoRes.ok).toBe(true);

    const workTasksAfter = await runInWorkspaceDb(workWs.id, (c) => c.tasks.toArray());
    const workListsAfter = await runInWorkspaceDb(workWs.id, (c) => c.taskLists.toArray());
    const homeTasksAfter = await runInWorkspaceDb(homeWs.id, (c) => c.tasks.toArray());
    const mainTasksAfter = await runInWorkspaceDb(DEFAULT_WORKSPACE_ID, (c) => c.tasks.toArray());

    expect(workTasksAfter).toHaveLength(0);
    expect(workListsAfter).toHaveLength(0);
    expect(homeTasksAfter).toHaveLength(0);
    expect(mainTasksAfter).toHaveLength(0);
  });
});

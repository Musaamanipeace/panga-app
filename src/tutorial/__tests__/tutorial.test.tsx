import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import TutorialOverlay from "../TutorialOverlay";
import TutorialSettings from "../TutorialSettings";
import {
  emitTutorialAction,
  ensureStartHereWorkspace,
  getStartHereWorkspaceStatus,
  getTutorialProgress,
  loadTutorialState,
  replayTutorial,
  resetTutorialProgress,
  resumeTutorial,
  skipOptionalTutorialStep,
  skipTutorial,
  START_HERE_WORKSPACE_NAME,
  startTutorial,
  TUTORIAL_STEPS,
} from "../tutorialState";
import { deleteWorkspace, listActiveWorkspaces } from "../../data/workspaces";
import { addThought } from "../../data/thoughts";
import { addClip } from "../../data/clips";
import { createTask, toggleTaskCompleted } from "../../data/tasks";
import { ensureSeedData } from "../../data/db";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function mount(node: React.ReactElement, url = "/home?tab=Thoughts") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<MemoryRouter initialEntries={[url]}>{node}</MemoryRouter>);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

describe("Interactive guided tutorial", () => {
  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem("panga_guest", "1");
    resetTutorialProgress();
    await ensureSeedData();
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    host?.remove();
    root = null;
    host = null;
    vi.restoreAllMocks();
  });

  it("creates the Start here workspace once and never recreates it after deletion", async () => {
    const created = await ensureStartHereWorkspace({ switchTo: false });
    expect(created?.name).toBe(START_HERE_WORKSPACE_NAME);
    expect(getStartHereWorkspaceStatus().status).toBe("active");

    await deleteWorkspace(created!.id);
    expect(getStartHereWorkspaceStatus().status).toBe("recently_deleted");

    // Calling ensureStartHereWorkspace or replayTutorial must NOT recreate it.
    const again = await ensureStartHereWorkspace({ switchTo: false });
    expect(again).toBeNull();
    await replayTutorial();
    expect(
      listActiveWorkspaces().some((w) => w.name === START_HERE_WORKSPACE_NAME)
    ).toBe(false);
  });

  it("advances through real user actions (thought -> task -> complete -> clip) and optional steps", async () => {
    await startTutorial({ ensureWorkspace: false });
    await mount(<TutorialOverlay />, "/home?tab=Thoughts");

    expect(loadTutorialState().status).toBe("active");
    expect(loadTutorialState().currentStepIndex).toBe(0);

    // Step 1: real thought creation
    await act(async () => {
      await addThought("My first real tutorial thought");
    });
    expect(loadTutorialState().completedSteps).toContain("capture_thought");
    expect(loadTutorialState().currentStepIndex).toBe(1);

    // Step 2: making a task from the card emits task_made
    await act(async () => {
      emitTutorialAction("task_made");
    });
    expect(loadTutorialState().completedSteps).toContain("make_task");
    expect(loadTutorialState().currentStepIndex).toBe(2);

    // Step 3: completing a real task
    await act(async () => {
      const task = await createTask({ title: "Tutorial task" });
      await toggleTaskCompleted(task.id);
    });
    expect(loadTutorialState().completedSteps).toContain("complete_task");
    expect(loadTutorialState().currentStepIndex).toBe(3);

    // Step 4: saving a real clip
    await act(async () => {
      await addClip("Saved tutorial snippet");
    });
    expect(loadTutorialState().completedSteps).toContain("save_clipboard");
    expect(loadTutorialState().currentStepIndex).toBe(4);

    // Core steps are now 4/4; skip optional steps 5 and 6 to finish.
    const progress = getTutorialProgress(loadTutorialState());
    expect(progress.coreDone).toBe(4);
    expect(progress.coreTotal).toBe(4);

    await act(async () => {
      skipOptionalTutorialStep();
      skipOptionalTutorialStep();
    });
    expect(loadTutorialState().status).toBe("completed");
  });

  it("supports Skip, Resume, and Replay from state and Settings UI", async () => {
    await startTutorial({ ensureWorkspace: false });
    expect(loadTutorialState().status).toBe("active");

    skipTutorial();
    expect(loadTutorialState().status).toBe("skipped");

    await mount(<TutorialSettings />, "/settings?section=tutorial");
    expect(host!.textContent).toContain("Paused");
    expect(host!.textContent).toContain("Resume tutorial");
    expect(host!.textContent).toContain("Replay tutorial");
    expect(host!.textContent).toContain(TUTORIAL_STEPS[0].title);

    resumeTutorial();
    expect(loadTutorialState().status).toBe("active");

    await act(async () => {
      emitTutorialAction("thought_added");
    });
    expect(loadTutorialState().completedSteps).toContain("capture_thought");

    await replayTutorial();
    expect(loadTutorialState().status).toBe("active");
    expect(loadTutorialState().completedSteps).toEqual([]);
    expect(loadTutorialState().currentStepIndex).toBe(0);
  });

  it("highlights the real target button on screen when present", async () => {
    const fakeBtn = document.createElement("button");
    fakeBtn.setAttribute("data-tutorial-target", "thought-add-btn");
    fakeBtn.getBoundingClientRect = () =>
      ({
        top: 100,
        left: 50,
        width: 80,
        height: 36,
        right: 130,
        bottom: 136,
        x: 50,
        y: 100,
        toJSON: () => {},
      }) as DOMRect;
    document.body.appendChild(fakeBtn);

    try {
      await startTutorial({ ensureWorkspace: false });
      await mount(<TutorialOverlay />, "/home?tab=Thoughts");
      const spot = document.querySelector('[data-testid="tutorial-spotlight"]');
      expect(spot).not.toBeNull();
    } finally {
      fakeBtn.remove();
    }
  });
});

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { resetGuestSession } from "../../auth/session";
import { PangaDB, db, getWorkspaceDbName, switchWorkspaceDb } from "../../data/db";
import { addThought, listThoughts } from "../../data/thoughts";
import {
  DEFAULT_WORKSPACE_ID,
  listWorkspaces,
  setActiveWorkspaceId,
} from "../../data/workspaceState";
import { createWorkspace, deleteWorkspace } from "../../data/workspaces";
import { moveItemToWorkspace } from "../../data/workspaceMove";
import { undo } from "../../data/history";
import { ConfirmDialogHost, ToastContainer } from "../ui";
import ThoughtTrain from "../ThoughtTrain";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

function mount(ui: React.ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<MemoryRouter>{ui}</MemoryRouter>);
  });
}

async function readThoughtsFromWorkspace(workspaceId: string) {
  if (workspaceId === DEFAULT_WORKSPACE_ID && db.isOpen()) {
    // Use isolated connection if not active, or active db if active
  }
  const conn = new PangaDB(getWorkspaceDbName(workspaceId));
  try {
    await conn.open();
    return await conn.trainOfThought.toArray();
  } finally {
    conn.close();
  }
}

describe("Phase 1D: Move saved thoughts between workspaces", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await resetGuestSession();
    setActiveWorkspaceId(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    await db.open();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
    for (const w of listWorkspaces()) {
      if (w.id !== DEFAULT_WORKSPACE_ID) {
        await deleteWorkspace(w.id);
      }
    }
  });

  it("hides Move button when only one workspace exists", async () => {
    await addThought("Solo workspace thought");
    mount(
      <>
        <ThoughtTrain open={true} onClose={() => {}} />
        <ConfirmDialogHost />
      </>
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(host!.textContent).toContain("Solo workspace thought");
    const moveBtn = host!.querySelector('button[aria-label="Move thought"]');
    expect(moveBtn).toBeNull();
  });

  it("moves a thought out of Main to target workspace, fires sync mutation event, and Undo moves it back", async () => {
    const work = await createWorkspace("Work");
    setActiveWorkspaceId(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    await db.open();
    await addThought("Move me to Work");
    const mutatedSpy = vi.fn();
    window.addEventListener("panga-local-mutated", mutatedSpy);

    mount(
      <>
        <ThoughtTrain open={true} onClose={() => {}} />
        <ConfirmDialogHost />
        <ToastContainer />
      </>
    );

    const moveBtn = await vi.waitFor(
      () => {
        const btn = host!.querySelector('button[aria-label="Move thought"]') as HTMLButtonElement | null;
        expect(btn).not.toBeNull();
        return btn!;
      },
      { timeout: 3000 }
    );
    act(() => {
      moveBtn.click();
    });

    const picker = host!.querySelector('[role="dialog"][aria-label="Move thought to workspace"]');
    expect(picker).not.toBeNull();
    const workRow = Array.from(picker!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Work")
    ) as HTMLButtonElement;
    expect(workRow).not.toBeNull();

    await act(async () => {
      workRow.click();
    });

    // Source is empty, target has the thought, sync mutation fired
    await vi.waitFor(
      async () => {
        expect(await listThoughts()).toHaveLength(0);
        const inWork = await readThoughtsFromWorkspace(work.id);
        expect(inWork).toHaveLength(1);
        expect(inWork[0].text).toBe("Move me to Work");
      },
      { timeout: 3000 }
    );
    expect(mutatedSpy).toHaveBeenCalled();

    // No post-move pop-up snackbar or toast is shown; unified Undo reverses the move cleanly
    expect(host!.querySelector('[role="status"]')).toBeNull();
    expect(host!.querySelector(".toast")).toBeNull();
    await act(async () => {
      await undo();
    });

    await vi.waitFor(
      async () => {
        expect(await listThoughts()).toHaveLength(1);
        expect(await readThoughtsFromWorkspace(work.id)).toHaveLength(0);
      },
      { timeout: 3000 }
    );
    window.removeEventListener("panga-local-mutated", mutatedSpy);
  });

  it("moves a thought back into Main (Global) from a custom workspace", async () => {
    const work = await createWorkspace("Work");
    setActiveWorkspaceId(work.id);
    await switchWorkspaceDb();
    await db.open();
    await addThought("Return to Main");

    mount(
      <>
        <ThoughtTrain open={true} onClose={() => {}} />
        <ConfirmDialogHost />
      </>
    );

    const moveBtn = await vi.waitFor(
      () => {
        const btn = host!.querySelector('button[aria-label="Move thought"]') as HTMLButtonElement | null;
        expect(btn).not.toBeNull();
        return btn!;
      },
      { timeout: 3000 }
    );
    act(() => {
      moveBtn.click();
    });

    const picker = host!.querySelector('[role="dialog"][aria-label="Move thought to workspace"]');
    const mainRow = Array.from(picker!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Global")
    ) as HTMLButtonElement;
    expect(mainRow).not.toBeNull();

    await act(async () => {
      mainRow.click();
    });

    await vi.waitFor(
      async () => {
        expect(await listThoughts()).toHaveLength(0);
        const inMain = await readThoughtsFromWorkspace(DEFAULT_WORKSPACE_ID);
        expect(inMain.some((t) => t.text === "Return to Main")).toBe(true);
      },
      { timeout: 3000 }
    );
  });

  it("confirms before moving a linked thought and clears stale taskId/noteId on the moved copy", async () => {
    const work = await createWorkspace("Work");
    setActiveWorkspaceId(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    await db.open();
    const th = await addThought("Linked thought");
    await db.trainOfThought.update(th.id, { taskId: "task-123" });

    mount(
      <>
        <ThoughtTrain open={true} onClose={() => {}} />
        <ConfirmDialogHost />
      </>
    );

    const moveBtn = await vi.waitFor(
      () => {
        const btn = host!.querySelector('button[aria-label="Move thought"]') as HTMLButtonElement | null;
        expect(btn).not.toBeNull();
        return btn!;
      },
      { timeout: 3000 }
    );
    act(() => {
      moveBtn.click();
    });

    const picker = host!.querySelector('[role="dialog"][aria-label="Move thought to workspace"]');
    const workRow = Array.from(picker!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Work")
    ) as HTMLButtonElement;

    await act(async () => {
      workRow.click();
      await Promise.resolve();
    });

    const confirmDlg = await vi.waitFor(
      () => {
        const dlg = host!.querySelector('[role="dialog"][aria-label="Move linked thought?"]');
        expect(dlg).not.toBeNull();
        return dlg!;
      },
      { timeout: 3000 }
    );
    expect(confirmDlg?.textContent).toContain("turned into a task");
    expect(confirmDlg?.textContent).toContain("The link won't carry over");

    const moveAnyway = Array.from(confirmDlg!.querySelectorAll("button")).find(
      (b) => b.textContent === "Move anyway"
    ) as HTMLButtonElement;
    await act(async () => {
      moveAnyway.click();
      await new Promise((r) => setTimeout(r, 50));
    });

    const inWork = await readThoughtsFromWorkspace(work.id);
    expect(inWork).toHaveLength(1);
    expect(inWork[0].taskId).toBeNull();
    expect(inWork[0].noteId).toBeNull();
  });

  it("keeps the thought in the source workspace if target write fails", async () => {
    const work = await createWorkspace("Work");
    setActiveWorkspaceId(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    await db.open();
    const th = await addThought("Keep me safe");

    const origOpen = PangaDB.prototype.open;
    let callCount = 0;
    vi.spyOn(PangaDB.prototype, "open").mockImplementation(function (this: PangaDB) {
      callCount++;
      // First open is source (or db is already open), target open fails
      if (this.name === getWorkspaceDbName(work.id)) {
        return Promise.reject(new Error("Simulated target DB write failure")) as ReturnType<
          typeof origOpen
        >;
      }
      return origOpen.call(this);
    });

    await expect(
      moveItemToWorkspace({
        kind: "thought",
        id: th.id,
        targetWorkspaceId: work.id,
        sourceWorkspaceId: DEFAULT_WORKSPACE_ID,
      })
    ).rejects.toThrow("Simulated target DB write failure");

    const remaining = await listThoughts();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(th.id);
    expect(callCount).toBeGreaterThanOrEqual(0);
  });

  it("renders ThoughtTrain move picker in a scrollable .move-workspace-modal overlay, locks background scroll, and closes without closing ThoughtTrain", async () => {
    for (let i = 1; i <= 14; i++) {
      await createWorkspace(`Workspace ${i}`);
    }
    setActiveWorkspaceId(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    await db.open();
    await addThought("Scrollable move thought");
    const onClose = vi.fn();

    mount(
      <>
        <ThoughtTrain open={true} onClose={onClose} />
        <ConfirmDialogHost />
      </>
    );

    const moveBtn = await vi.waitFor(
      () => {
        const btn = host!.querySelector('button[aria-label="Move thought"]') as HTMLButtonElement | null;
        expect(btn).not.toBeNull();
        return btn!;
      },
      { timeout: 3000 }
    );
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).toBe("hidden");

    act(() => {
      moveBtn.click();
    });

    const picker = host!.querySelector('[role="dialog"][aria-label="Move thought to workspace"]');
    expect(picker).not.toBeNull();
    expect(picker!.classList.contains("move-workspace-modal")).toBe(true);
    expect(picker!.closest(".thought-panel")).toBeNull();
    const listEl = picker!.querySelector(".move-workspace-list");
    expect(listEl).not.toBeNull();
    expect(listEl!.querySelectorAll("button.move-workspace-option").length).toBe(14);

    // Clicking backdrop closes only the move picker, not ThoughtTrain
    const moveBackdrop = picker!.parentElement as HTMLElement;
    expect(moveBackdrop.classList.contains("move-workspace-backdrop")).toBe(true);
    act(() => {
      moveBackdrop.click();
    });
    expect(host!.querySelector('[role="dialog"][aria-label="Move thought to workspace"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // Reopen and verify Escape closes only the move picker, not ThoughtTrain
    act(() => {
      moveBtn.click();
    });
    expect(host!.querySelector('[role="dialog"][aria-label="Move thought to workspace"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host!.querySelector('[role="dialog"][aria-label="Move thought to workspace"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // Unmounting ThoughtTrain restores document scroll styles
    await act(async () => root!.unmount());
    root = null;
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("");
  });
});


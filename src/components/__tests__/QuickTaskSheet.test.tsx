// src/components/__tests__/QuickTaskSheet.test.tsx
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import QuickTaskSheet from "../QuickTaskSheet";
import AppShell from "../AppShell";
import { ConfirmDialogHost, ToastContainer } from "../ui";
import { clearAllLocalData, runInWorkspaceDb } from "../../data/db";
import { createWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, listWorkspaces } from "../../data/workspaceState";
import {
  buildDraftsFromInput,
  createTaskListInWorkspace,
  getQuickTaskDrafts,
  saveQuickTaskDrafts,
} from "../../data/quickTasks";
import { clearHistory } from "../../data/history";
import { clearPlaceHistory } from "../../utils/placeHistory";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

async function settle(ms = 60) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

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
  localStorage.setItem("panga_guest", "1");
  clearHistory();
  clearPlaceHistory();
  await clearAllLocalData();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => {
    root?.unmount();
  });
  host?.remove();
  root = null;
  await clearWorkspaceDbs();
  clearHistory();
  localStorage.clear();
});

describe("QuickTaskSheet", () => {
  it("Ask me mode buffers 3 lines as drafts without writing to IndexedDB, survives reload, and commits quietly with inline Undo", async () => {
    const workWs = await createWorkspace("Work");
    await createTaskListInWorkspace(workWs.id, { title: "Sprint" });

    const onClose = vi.fn();
    await act(async () => {
      root!.render(
        <>
          <QuickTaskSheet open onClose={onClose} />
          <ToastContainer />
        </>
      );
    });
    await settle();

    // No second Mic button inside QuickTaskSheet
    const micBtn = [...document.body.querySelectorAll("button")].find((b) =>
      /mic|voice|dictat/i.test(b.getAttribute("aria-label") ?? b.textContent ?? "")
    );
    expect(micBtn).toBeUndefined();

    // Enter 3 lines in Ask me mode
    const textarea = document.body.querySelector<HTMLTextAreaElement>('textarea[aria-label="Quick tasks input"]')!;
    await act(async () => {
      setInputValue(textarea, "Task one\nTask two\nTask three");
    });
    const addBtn = [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Add")!;
    await act(async () => {
      addBtn.click();
    });
    await settle();

    // 3 drafts in tray, ZERO tasks written to DB yet
    expect(document.body.querySelectorAll('[data-testid="qt-draft-card"]')).toHaveLength(3);
    expect(await runInWorkspaceDb(DEFAULT_WORKSPACE_ID, (c) => c.tasks.toArray())).toHaveLength(0);
    expect(await runInWorkspaceDb(workWs.id, (c) => c.tasks.toArray())).toHaveLength(0);

    // Unmount and remount -> drafts survive locally
    await act(async () => {
      root!.render(<QuickTaskSheet open={false} onClose={onClose} />);
    });
    await settle();
    await act(async () => {
      root!.render(
        <>
          <QuickTaskSheet open onClose={onClose} />
          <ToastContainer />
        </>
      );
    });
    await settle();
    expect(document.body.querySelectorAll('[data-testid="qt-draft-card"]')).toHaveLength(3);

    // Apply all to Work workspace
    const wsAllSelect = document.body.querySelector<HTMLSelectElement>('select[aria-label="Workspace for all tasks"]')!;
    await act(async () => {
      setInputValue(wsAllSelect, workWs.id);
    });
    const applyAllBtn = [...document.body.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Apply to all"
    )!;
    await act(async () => {
      applyAllBtn.click();
    });
    await settle();

    // Confirm commits all 3 tasks quietly (no toast), shows inline result + Undo
    const confirmBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().startsWith("Confirm")
    )!;
    await act(async () => {
      confirmBtn.click();
    });
    await settle(80);

    expect(await runInWorkspaceDb(workWs.id, (c) => c.tasks.toArray())).toHaveLength(3);
    const resultBar = document.body.querySelector('[data-testid="qt-commit-result"]');
    expect(resultBar?.textContent).toContain("3 tasks added: Work 3");
    // Quiet saves: no toast popped up
    expect(document.body.querySelectorAll(".toast")).toHaveLength(0);

    // Inline Undo removes all 3 tasks
    const undoBtn = [...resultBar!.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Undo"
    )!;
    await act(async () => {
      undoBtn.click();
    });
    await settle(80);
    expect(await runInWorkspaceDb(workWs.id, (c) => c.tasks.toArray())).toHaveLength(0);
  });

  it("Suggest & confirm mode routes #Work/Sprint as sure, skips unsure rows on Approve all confident, and supports inline Review", async () => {
    const workWs = await createWorkspace("Work");
    const sprintList = await createTaskListInWorkspace(workWs.id, { title: "Sprint" });

    await act(async () => {
      root!.render(<QuickTaskSheet open onClose={() => {}} />);
    });
    await settle();

    // Switch to Suggest & confirm mode
    const suggestTab = [...document.body.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find((b) =>
      b.textContent?.includes("Suggest & confirm")
    )!;
    await act(async () => {
      suggestTab.click();
    });
    await settle();

    // Add 1 confident task (#Work/Sprint) and 1 unsure task
    const textarea = document.body.querySelector<HTMLTextAreaElement>('textarea[aria-label="Quick tasks input"]')!;
    await act(async () => {
      setInputValue(textarea, "Polish release notes #Work/Sprint\nRandom mystery errand");
    });
    const addBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().includes("Add to tray")
    )!;
    await act(async () => {
      addBtn.click();
    });
    await settle(80);

    const cards = document.body.querySelectorAll('[data-testid="qt-draft-card"]');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain("Work > Sprint");
    expect(cards[0].textContent).toContain("sure");
    expect(cards[1].textContent).toContain("Main");
    expect(cards[1].textContent).toContain("check me");

    // Approve all confident (1) commits ONLY the confident row and leaves the unsure row
    const approveConfBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Approve all confident (1)")
    )!;
    await act(async () => {
      approveConfBtn.click();
    });
    await settle(80);

    const workTasks = await runInWorkspaceDb(workWs.id, (c) => c.tasks.toArray());
    expect(workTasks).toHaveLength(1);
    expect(workTasks![0].title).toBe("Polish release notes");
    expect(workTasks![0].listId).toBe(sprintList.id);

    // Remaining unsure row is still in tray; open Review editor on it
    expect(document.body.querySelectorAll('[data-testid="qt-draft-card"]')).toHaveLength(1);
    const reviewBtn = [...document.body.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Review"
    )!;
    await act(async () => {
      reviewBtn.click();
    });
    await settle();
    expect(document.body.querySelector('[data-testid="qt-review-editor"]')).not.toBeNull();
  });
});

describe("AppShell Quick task entry points", () => {
  it("shows pending draft badge on header button, opens on click, Alt+Q, and Orb event, and dismisses with Close", async () => {
    // Seed 2 device-local drafts before mounting AppShell
    const drafts = buildDraftsFromInput("Draft A\nDraft B", {
      workspaceId: DEFAULT_WORKSPACE_ID,
      listId: null,
    });
    saveQuickTaskDrafts(drafts);
    expect(getQuickTaskDrafts()).toHaveLength(2);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/home" element={<div>Home content</div>} />
            </Route>
          </Routes>
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });
    await settle(80);

    // Header badge shows 2 pending drafts
    const badge = host.querySelector('[data-testid="qt-hdr-badge"]');
    expect(badge?.textContent?.trim()).toBe("2");

    // Click header Quick task button -> lazy sheet opens
    const hdrBtn = host.querySelector<HTMLButtonElement>(".qt-hdr-btn")!;
    await act(async () => {
      hdrBtn.click();
    });
    await settle(100);
    expect(document.body.querySelector('[data-testid="quick-task-sheet"]')).not.toBeNull();

    // Close via bottom Close button
    const closeBtn = document.body.querySelector<HTMLButtonElement>(".qt-footer-close")!;
    await act(async () => {
      closeBtn.click();
    });
    await settle();
    expect(document.body.querySelector('[data-testid="quick-task-sheet"]')).toBeNull();

    // Open via Alt+Q keyboard shortcut
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "q", code: "KeyQ", altKey: true, bubbles: true })
      );
    });
    await settle(80);
    expect(document.body.querySelector('[data-testid="quick-task-sheet"]')).not.toBeNull();

    // Close again and open via Orb event (panga-open-quick-task)
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>(".qt-footer-close")!.click();
    });
    await settle();
    expect(document.body.querySelector('[data-testid="quick-task-sheet"]')).toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event("panga-open-quick-task"));
    });
    await settle(80);
    expect(document.body.querySelector('[data-testid="quick-task-sheet"]')).not.toBeNull();
  });
});

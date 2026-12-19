import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AppShell from "../AppShell";
import { SectionShell } from "../skeleton";
import { clearAllLocalData } from "../../data/db";
import { createTask, listAllTasks } from "../../data/tasks";
import { clearHistory, withHistory } from "../../data/history";
import { QUICK_ACTIONS_STORAGE_KEY } from "../../data/quickActionsPrefs";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

beforeEach(async () => {
  localStorage.clear();
  await clearAllLocalData();
  clearHistory();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

async function mountApp() {
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={["/home"]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route
              path="/home"
              element={
                <SectionShell sectionName="Home" pageTitle="Tasks">
                  <input aria-label="Sample input" />
                </SectionShell>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>
    );
  });
}

describe("Stage 4 Quick actions & Header Undo/Redo buttons", () => {
  it("defaults inline Undo/Redo off, toggles via Menu -> Show undo and redo, and stores device-locally", async () => {
    await mountApp();

    // Stage C: inline Undo/Redo buttons default to off.
    expect(host.querySelectorAll(".sk-history-actions .sk-history-btn")).toHaveLength(0);

    // Open Menu -> Quick actions group has Undo/Redo, App group has Show undo and redo.
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Menu"]')!.click();
    });
    const qaGroup = host.querySelector('[role="group"][aria-label="Quick actions"]');
    expect(qaGroup).not.toBeNull();
    const qaToggle = [...host.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes("Show undo and redo")
    ) as HTMLButtonElement;
    expect(qaToggle).toBeDefined();
    await act(async () => {
      qaToggle.click();
    });

    const dialog = host.querySelector('[role="dialog"][aria-label="Quick actions"]')!;
    expect(dialog).not.toBeNull();
    const checkbox = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox.checked).toBe(false);

    // Turn on Show undo and redo
    await act(async () => {
      checkbox.click();
    });

    expect(host.querySelectorAll(".sk-history-actions .sk-history-btn")).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem(QUICK_ACTIONS_STORAGE_KEY) || "{}")).toEqual({
      undoRedo: true,
    });
  });

  it("updates tooltips, announces politely on Undo/Redo button clicks, and ignores Ctrl+Z keyboard shortcuts", async () => {
    localStorage.setItem(QUICK_ACTIONS_STORAGE_KEY, JSON.stringify({ undoRedo: true }));
    await mountApp();

    await act(async () => {
      await withHistory("add task", () => createTask({ listId: null, title: "Draft memo" }));
    });

    const [undoBtn, redoBtn] = Array.from(
      host.querySelectorAll<HTMLButtonElement>(".sk-history-actions .sk-history-btn")
    );
    expect(undoBtn.disabled).toBe(false);
    expect(undoBtn.getAttribute("title")).toBe("Undo: add task");
    expect(redoBtn.disabled).toBe(true);

    // Ctrl+Z anywhere should NOT trigger app undo now that computer shortcuts are removed
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true })
      );
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(await listAllTasks()).toHaveLength(1);

    // Clicking Undo button triggers undo and announces politely
    await act(async () => {
      undoBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(await listAllTasks()).toHaveLength(0);
    expect(host.querySelector('[role="status"][aria-live="polite"]')?.textContent).toContain(
      "Undid: add task"
    );

    // Clicking Redo button triggers redo and announces politely
    await act(async () => {
      redoBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(await listAllTasks()).toHaveLength(1);
    expect(host.querySelector('[role="status"][aria-live="polite"]')?.textContent).toContain(
      "Redid: add task"
    );
  });
});

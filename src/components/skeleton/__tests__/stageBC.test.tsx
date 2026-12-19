import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppShell from "../../AppShell";
import OrbWheelTyper from "../../orb/OrbWheelTyper";
import { clearHistory } from "../../../data/history";
import {
  DEFAULT_WORKSPACE_ID,
  DEFAULT_WORKSPACE_NAME,
  formatWorkspaceLabel,
} from "../../../data/workspaceState";
import TabSelector from "../TabSelector";
import WorkspaceSwitcher from "../../WorkspaceSwitcher";
import { archiveWorkspace, createWorkspace, switchWorkspace } from "../../../data/workspaces";
import { clearAllLocalData } from "../../../data/db";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root | null = null;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

beforeEach(async () => {
  localStorage.clear();
  clearHistory();
  await clearAllLocalData();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("Master Plan Stages B & C targeted tests", () => {
  it("B1: formatWorkspaceLabel displays Global for default Main and preserves custom renamed Main", () => {
    expect(
      formatWorkspaceLabel({
        id: DEFAULT_WORKSPACE_ID,
        name: DEFAULT_WORKSPACE_NAME,
      })
    ).toBe("Global");

    expect(
      formatWorkspaceLabel({
        id: DEFAULT_WORKSPACE_ID,
        name: "HQ",
      })
    ).toBe("HQ");

    expect(
      formatWorkspaceLabel({
        id: "ws_custom",
        name: "Personal",
      })
    ).toBe("Personal");
  });

  it("B3: OrbWheelTyper shows computer-only notice and Back button on touch-only devices", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("hover: none") && q.includes("pointer: coarse"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const onClose = vi.fn();
    const textarea = document.createElement("textarea");
    document.body.appendChild(textarea);
    try {
      await act(async () => {
        root!.render(
          <OrbWheelTyper
            target={textarea}
            label="Note"
            minTop={12}
            viewportH={720}
            onClose={onClose}
          />
        );
      });
      expect(host.textContent).toContain(
        "Wheel Typer is built for computers, where it uses the mouse wheel. Open Panga on a PC to use it."
      );
      const backBtn = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Back");
      expect(backBtn).toBeDefined();
      await act(async () => backBtn!.click());
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      textarea.remove();
    }
  });

  it("C: TabSelector renders scrolling chips starting at Home with no arrows or captions", async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Home"]}>
          <TabSelector sectionName="Home" />
        </MemoryRouter>
      );
    });
    const selector = host.querySelector('[data-testid="tab-selector"]')!;
    expect(selector.querySelector(".sk-scroll-chip-active")?.textContent).toBe("Home");
    expect(selector.querySelectorAll(".sk-scroll-chip")[0]?.textContent).toBe("Home");
    expect(selector.textContent).not.toMatch(/Tab \d+ of \d+/);
    expect(selector.querySelector('[aria-label="Previous tab"]')).toBeNull();
    expect(selector.querySelector('[aria-label="Next tab"]')).toBeNull();
  });

  it("C: WorkspaceSwitcher puts Global first, skips archived workspaces, and includes trailing + chip", async () => {
    const parent = await createWorkspace("Parent");
    const archived = await createWorkspace("Old Archive");
    await archiveWorkspace(archived.id);
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=TaskFlow"]}>
          <WorkspaceSwitcher compact onChanged={() => {}} />
        </MemoryRouter>
      );
    });
    await settle(60);

    const selector = host.querySelector('[data-testid="workspace-selector"]')!;
    const labels = [...selector.querySelectorAll("[data-chip-id]")].map((b) => b.textContent);
    expect(labels).toEqual(["Global", parent.name]);
    expect(selector.querySelector(".sk-scroll-chip-active")?.textContent).toBe("Global");
    expect(selector.querySelector('[data-testid="workspace-add-chip"]')).not.toBeNull();
    expect(selector.textContent).not.toMatch(/Workspace \d+ of \d+/);

    // Clicking inactive chip switches to Parent
    await act(async () => {
      selector.querySelector<HTMLButtonElement>(`[data-chip-id="${parent.id}"]`)!.click();
    });
    await settle(60);
    expect(selector.querySelector(".sk-scroll-chip-active")?.textContent).toBe(parent.name);
  });

  it("C: Menu Quick actions Undo/Redo rows stay enabled with Nothing to undo/redo captions", async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/home" element={<div>Home</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Menu"]')!.click();
    });

    const qaGroup = host.querySelector('[role="group"][aria-label="Quick actions"]')!;
    const buttons = [...qaGroup.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons).toHaveLength(2);
    expect(buttons[0].disabled).toBe(false);
    expect(buttons[1].disabled).toBe(false);
    expect(buttons[0].textContent).toContain("Nothing to undo");
    expect(buttons[1].textContent).toContain("Nothing to redo");
  });
});

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AppShell from "../AppShell";
import { ToastContainer, showToast } from "../ui";
import { clearAllLocalData } from "../../data/db";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

beforeEach(async () => {
  localStorage.clear();
  await clearAllLocalData();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("Stage 1 Menu structure & Stage 2 Quiet saves", () => {
  it("suppresses passive success toasts while keeping error, info, and actionable toasts", async () => {
    await act(async () => {
      root!.render(<ToastContainer />);
    });

    await act(async () => {
      showToast("Note saved.", "success");
    });
    expect(host.textContent).not.toContain("Note saved.");

    await act(async () => {
      showToast("Could not save.", "error");
      showToast("Copied to clipboard", "info");
      showToast("Done: buy milk", "success", 4000, {
        label: "Undo",
        onClick: () => {},
      });
    });

    expect(host.textContent).toContain("Could not save.");
    expect(host.textContent).toContain("Copied to clipboard");
    expect(host.textContent).toContain("Done: buy milk");
    expect(host.textContent).toContain("Undo");
  });

  it("renders the 4 structured menu groups, dividers, and top profile header row", async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/home" element={<div>Home content</div>} />
              <Route path="/profile" element={<div>Profile content</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
    });

    const menuBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Menu"]')!;
    await act(async () => {
      menuBtn.click();
    });

    const menu = host.querySelector('[role="menu"][aria-label="App menu"]')!;
    expect(menu).not.toBeNull();
    expect(menu.querySelector('[data-testid="menu-profile-slot"]')).not.toBeNull();

    const groups = [...menu.querySelectorAll('[role="group"]')].map((g) =>
      g.getAttribute("aria-label")
    );
    expect(groups).toEqual(["Quick actions", "Navigate", "Data and sync", "Media", "App", "Account"]);
    expect(menu.querySelectorAll('[role="separator"]').length).toBeGreaterThanOrEqual(5);

    const dataSyncGroup = menu.querySelector('[role="group"][aria-label="Data and sync"]')!;
    const dataSyncButtons = [...dataSyncGroup.querySelectorAll("button")].map(
      (b) => b.querySelector(".header-menu-label")?.textContent?.trim() ?? b.textContent?.trim()
    );
    expect(dataSyncButtons).toEqual(["Sync:", "Upload JSON", "Start afresh"]);
    expect(dataSyncGroup.querySelector(".header-menu-status")).toBeNull();

    const mediaGroup = menu.querySelector('[role="group"][aria-label="Media"]')!;
    const mediaButtons = [...mediaGroup.querySelectorAll("button")].map(
      (b) => b.querySelector(".header-menu-label")?.textContent?.trim() ?? b.textContent?.trim()
    );
    expect(mediaButtons).toEqual(["Connect Google Drive (media)"]);

    const accountGroup = menu.querySelector('[role="group"][aria-label="Account"]')!;
    const accountButtons = [...accountGroup.querySelectorAll("button")].map(
      (b) => b.querySelector(".header-menu-label")?.textContent?.trim() ?? b.textContent?.trim()
    );
    expect(accountButtons).toEqual(["Sign in with Google", "Exit"]);
  });
});

import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import AssistantPanel from "../AssistantPanel";
import HomeLinksTab from "../home/HomeLinksTab";
import HomeRemindersTab from "../home/HomeRemindersTab";
import NotesPanel from "../home/NotesPanel";
import { resetGuestSession } from "../../auth/session";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mountNode(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<MemoryRouter>{node}</MemoryRouter>);
  });
  await settle();
}

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("Viewport, layout & z-index regressions", () => {
  it("aligns the Assistant FAB tooltip inside the right viewport edge and uses a single-row header without duplicate bottom Close", async () => {
    await mountNode(<AssistantPanel />);
    const fab = host.querySelector(".assistant-fab") as HTMLButtonElement | null;
    expect(fab).not.toBeNull();
    expect(fab!.getAttribute("data-tip-align")).toBe("right");

    await act(async () => {
      fab!.click();
    });
    const header = host.querySelector(".assistant-panel .drawer-header");
    const footer = host.querySelector(".assistant-panel .assistant-footer");
    const tabsRow = host.querySelector(".assistant-panel .assistant-tabs");
    expect(header).not.toBeNull();
    expect(footer).toBeNull();
    expect(tabsRow).toBeNull();
    expect(header!.textContent).toContain("Assistant");
    expect(header!.textContent).toContain("History");
    expect(header!.textContent).toContain("New");
    expect(header!.querySelector('button[aria-label="Close assistant"]')).not.toBeNull();
  });

  it("renders HomeLinksTab and HomeRemindersTab on unified SectionShell with BottomNavBar and AddFab", async () => {
    await mountNode(<HomeLinksTab />);
    expect(host.querySelector(".sk-section")).not.toBeNull();
    expect(host.querySelector(".sk-section-row")).not.toBeNull();
    expect(host.querySelector(".sk-bottom-bar")).not.toBeNull();
    expect(host.querySelector(".sk-add-fab")).not.toBeNull();

    await act(async () => root?.unmount());
    host.remove();
    await mountNode(<HomeRemindersTab />);
    expect(host.querySelector(".sk-section")).not.toBeNull();
    expect(host.querySelector(".sk-bottom-bar")).not.toBeNull();
    expect(host.querySelector(".sk-add-fab")).not.toBeNull();
  });

  it("switches NotesPanel between Notes and Folders via bottom bar and closes BottomPanel on Escape", async () => {
    await mountNode(<NotesPanel />);
    const foldersTab = [...host.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes("Folders")
    ) as HTMLButtonElement | undefined;
    expect(foldersTab).toBeDefined();

    await act(async () => {
      foldersTab!.click();
    });
    expect(host.querySelector(".sk-page-title")?.textContent).toBe("Folders");

    const notesActionsBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Notes actions"]');
    expect(notesActionsBtn).not.toBeNull();
    await act(async () => {
      notesActionsBtn!.click();
    });
    const newFolderItem = [...document.body.querySelectorAll('[role="menu"] button')].find(
      (b) => b.textContent?.trim() === "New folder"
    ) as HTMLButtonElement | undefined;
    expect(newFolderItem).toBeDefined();
    await act(async () => {
      newFolderItem!.click();
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="New folder"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="New folder"]')).toBeNull();
  });

  it("enforces z-index hierarchy, skeleton rules, and narrow-viewport wrapping in panga-ui.css & index.css", () => {
    const pangaCss = fs.readFileSync(path.resolve("src/styles/panga-ui.css"), "utf8");
    const indexCss = fs.readFileSync(path.resolve("src/index.css"), "utf8");

    expect(pangaCss).toContain("--z-chrome: 20;");
    expect(pangaCss).toContain("--z-workspace-open: 25;");
    expect(pangaCss).toContain("--z-header: 30;");
    expect(pangaCss).toContain(".app-header { z-index: var(--z-header);");
    expect(pangaCss).toContain(".pg-orb-layer, .voice-fab { z-index: var(--z-floating); }");
    expect(pangaCss).toContain(".pg-orb-copy-pill { background: var(--color-surface); color: var(--color-text); }");
    expect(pangaCss).toContain("@media (max-width: 820px)");
    expect(pangaCss).toContain("--color-logo: #15803d;");
    expect(pangaCss).toContain("--color-logo: #4ade80;");
    expect(pangaCss).toContain(".app-logo { color: var(--color-logo); }");
    expect(pangaCss).toContain(':root[data-theme="dark"] .app-logo { color: var(--color-logo); }');
    expect(pangaCss).toContain(".pg-connection-status");
    expect(pangaCss).toContain("--z-floating: 150;");
    expect(pangaCss).toContain(".assistant-sheet-backdrop { z-index: 64; }");
    expect(pangaCss).toContain(".move-workspace-backdrop,\n.ref-picker-backdrop {\n  z-index: 158;\n}");
    expect(pangaCss).toContain(".sk-bottom-bar");
    expect(pangaCss).toContain(".sk-add-fab");
    expect(indexCss).toContain('[data-tip-edge="left"]::after');
    expect(indexCss).toContain(":not(.shortcuts-tile-remove)");
  });
});

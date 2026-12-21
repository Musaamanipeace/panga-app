import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import AssistantPanel from "../AssistantPanel";
import HomeLinksTab from "../home/HomeLinksTab";
import HomeMediaTab from "../home/HomeMediaTab";
import HomeRemindersTab from "../home/HomeRemindersTab";
import NotesPanel from "../home/NotesPanel";
import TaskListsHome from "../home/TaskListsHome";
import { MoveWorkspaceModal } from "../MoveToWorkspaceButton";
import { BottomPanel } from "../skeleton";
import { getModalScrollLockCountForTests } from "../../utils/modalScrollLock";
import { contrastRatio, DEFAULT_THEME_PALETTES } from "../../theme/theme";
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
    const header = await vi.waitFor(() => {
      const el = host.querySelector(".assistant-panel .drawer-header");
      expect(el).not.toBeNull();
      return el!;
    });
    const footer = host.querySelector(".assistant-panel .assistant-footer");
    const tabsRow = host.querySelector(".assistant-panel .assistant-tabs");
    expect(footer).toBeNull();
    expect(tabsRow).toBeNull();
    expect(header.textContent).toContain("Assistant");
    expect(header.textContent).toContain("History");
    expect(header.textContent).toContain("New");
    expect(header.querySelector('button[aria-label="Close assistant"]')).not.toBeNull();
  });

  it("renders HomeLinksTab and HomeRemindersTab on unified SectionShell with BottomNavBar inside .sk-section-top above the summary row and + Add pill", async () => {
    await mountNode(<HomeLinksTab />);
    const linksTop = host.querySelector(".sk-section-top");
    expect(linksTop).not.toBeNull();
    expect(linksTop!.querySelector(".sk-stacked-steppers")).not.toBeNull();
    expect(linksTop!.querySelector(".sk-bottom-bar")).not.toBeNull();
    const linksSummary = host.querySelector(".sk-summary-row");
    expect(linksSummary).not.toBeNull();
    expect(linksTop!.compareDocumentPosition(linksSummary!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(linksSummary!.querySelector(".sk-add-pill")).not.toBeNull();
    expect(linksTop!.querySelector(".sk-add-pill")).toBeNull();
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Links");

    const allLinksBtn = [...host.querySelectorAll('.sk-bottom-bar [role="tab"]')].find((b) =>
      b.textContent?.includes("All links")
    ) as HTMLButtonElement | undefined;
    expect(allLinksBtn).toBeDefined();
    await act(async () => {
      allLinksBtn!.click();
    });
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Links");

    await act(async () => root?.unmount());
    host.remove();
    await mountNode(<HomeRemindersTab />);
    const remTop = host.querySelector(".sk-section-top");
    expect(remTop).not.toBeNull();
    expect(remTop!.querySelector(".sk-stacked-steppers")).not.toBeNull();
    expect(remTop!.querySelector(".sk-bottom-bar")).not.toBeNull();
    const remSummary = host.querySelector(".sk-summary-row");
    expect(remSummary).not.toBeNull();
    expect(remTop!.compareDocumentPosition(remSummary!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(remSummary!.querySelector(".sk-add-pill")).not.toBeNull();
    expect(remTop!.querySelector(".sk-add-pill")).toBeNull();
    expect(host.querySelector('[data-testid="tab-selector"]')).not.toBeNull();

    const overdueBtn = [...host.querySelectorAll('.sk-bottom-bar [role="tab"]')].find((b) =>
      b.textContent?.includes("Overdue")
    ) as HTMLButtonElement | undefined;
    expect(overdueBtn).toBeDefined();
    await act(async () => {
      overdueBtn!.click();
    });
    expect(host.querySelector('[data-testid="tab-selector"]')).not.toBeNull();
  });

  it("switches NotesPanel between Notes and Folders via bottom bar while keeping active tab chip as Notes and closes BottomPanel on Escape", async () => {
    await mountNode(<NotesPanel />);
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Notes");
    const foldersTab = [...host.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes("Folders")
    ) as HTMLButtonElement | undefined;
    expect(foldersTab).toBeDefined();

    await act(async () => {
      foldersTab!.click();
    });
    expect(foldersTab!.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Notes");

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

  it("enforces z-index hierarchy, full-bleed .sk-section-top rules, and narrow-viewport wrapping in panga-ui.css & index.css", () => {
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
    expect(pangaCss).toContain(".sk-header-brand");
    expect(pangaCss).toContain(".pg-connection-status.sk-header-sync");
    expect(pangaCss).not.toContain(".sk-section-sync");
    expect(pangaCss).toContain(".sk-section-top {\n  position: sticky;\n  top: 56px;\n  z-index: var(--z-screen-dropdowns);\n  width: auto;\n  max-width: none;\n  margin-inline: -14px;\n  background: var(--color-chrome);");
    expect(pangaCss).not.toContain("width: 100vw;\n  max-width: 100vw;");
    expect(pangaCss).toMatch(/\.sk-card-v2\s*\{[^}]*flex-wrap:\s*nowrap;/);
    expect(pangaCss).toMatch(/\.sk-header-inner\s*\{(?![^}]*max-width:\s*720px)[^}]*width:\s*100%;/);
    expect(pangaCss).not.toContain("top: 104px;");
    expect(pangaCss).not.toContain("margin-bottom: 48px;");
    expect(pangaCss).toContain("--z-floating: 150;");
    expect(pangaCss).toContain(".assistant-sheet-backdrop { z-index: 64; }");
    expect(pangaCss).toContain(".move-workspace-backdrop,\n.ref-picker-backdrop {\n  z-index: 158;\n}");
    expect(pangaCss).toContain(".move-workspace-backdrop,");
    expect(pangaCss).toContain("overscroll-behavior: contain;");
    expect(pangaCss).toContain(".move-workspace-list {");
    expect(pangaCss).toContain("touch-action: pan-y;");
    expect(pangaCss).toContain(".proofread-modal-backdrop {\n  z-index: 158;\n}");
    expect(pangaCss).toContain(".sk-stacked-steppers {");
    expect(pangaCss).toContain(".sk-bottom-bar");
    expect(pangaCss).not.toContain("box-shadow: inset 0 2px 0 #c2410c");
    expect(pangaCss).toContain(".sk-add-fab");
    expect(pangaCss).toContain(".sk-scroll-selector {");
    expect(pangaCss).toContain(".sk-stacked-steppers > .sk-tab-wrap {");
    expect(pangaCss).not.toContain("max-width: 44%;");
    expect(pangaCss).toContain(".sk-manage-dialog {");
    expect(pangaCss).not.toContain(".workspace-bar-compact .workspace-menu");
    expect(pangaCss).toContain(":root[data-large-controls=\"true\"] .app-header:not(.sk-header)");
    expect(pangaCss).toContain(":root[data-remote-only=\"true\"] .sk-section-has-bar > .sk-section-row");
    expect(pangaCss).toContain(".thought-editor-header-actions .btn-small");
    expect(pangaCss).toContain(".move-workspace-list {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  flex: 1 1 auto;\n  min-height: 0;\n  overflow-y: auto;\n  overscroll-behavior: contain;");
    expect(pangaCss).toContain(".move-workspace-option {\n  width: 100%;\n  min-height: 44px;\n  padding: 10px 12px;\n  text-align: left;\n  justify-content: flex-start;\n  flex-shrink: 0;\n}");
    expect(pangaCss).toContain(".sk-bottom-panel-body {\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n  flex: 1 1 auto;\n  min-height: 0;\n  overflow-y: auto;\n  overscroll-behavior: contain;");
    expect(indexCss).toContain('[data-tip-edge="left"]::after');
    expect(indexCss).toContain(":not(.shortcuts-tile-remove)");
    expect(indexCss).toContain("overscroll-behavior: contain;");
    expect(indexCss).toContain('--font-sans: "Nunito"');
    expect(indexCss).toContain("font-family: var(--font-sans);");
    expect(indexCss).toContain("button,\ninput,\nselect,\ntextarea {\n  font-family: inherit;\n}");
    expect(indexCss).not.toContain('"Inter"');

    const landingCss = fs.readFileSync(path.resolve("src/styles/landing.css"), "utf8");
    expect(landingCss).toContain('"Nunito"');
    expect(landingCss).not.toContain('"Inter"');
    expect(pangaCss).toContain('"Nunito"');
    expect(pangaCss).not.toContain('"Inter"');

    const mainTsx = fs.readFileSync(path.resolve("src/main.tsx"), "utf8");
    expect(mainTsx).toContain("@fontsource/nunito/400.css");
    expect(mainTsx).toContain("@fontsource/nunito/700.css");

    // Stage 6: warm orange accent token on tab names & workspace names only, passing >= 4.5:1 contrast.
    expect(pangaCss).toContain("--color-accent-warm: #c2410c;");
    expect(pangaCss).toContain("--color-accent-warm: #fb923c;");
    expect(pangaCss).toContain(".workspace-trigger-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-accent-warm); }");
    expect(pangaCss).toMatch(/\.sk-scroll-chip-label\s*\{[^}]*color:\s*var\(--color-accent-warm\);[^}]*font-weight:\s*400;/);
    expect(pangaCss).toMatch(/\.sk-scroll-chip-active\s+\.sk-scroll-chip-label[\s\S]*?color:\s*var\(--color-accent-warm\);[\s\S]*?font-weight:\s*800;/);
    expect(pangaCss).toMatch(/\.sk-ws-name-btn\s*\{[^}]*color:\s*var\(--color-accent-warm\);/);
    expect(pangaCss).toMatch(/\.sk-ws-name-text\s*\{[^}]*color:\s*var\(--color-accent-warm\);/);
    expect(pangaCss).toMatch(/\.sk-scroll-chip-active\s*\{[^}]*color-mix\(in srgb, var\(--color-accent-primary\)/);

    expect(contrastRatio(DEFAULT_THEME_PALETTES.light["--color-accent-warm"], DEFAULT_THEME_PALETTES.light["--color-page"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(DEFAULT_THEME_PALETTES.light["--color-accent-warm"], DEFAULT_THEME_PALETTES.light["--color-surface"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(DEFAULT_THEME_PALETTES.dark["--color-accent-warm"], DEFAULT_THEME_PALETTES.dark["--color-page"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(DEFAULT_THEME_PALETTES.dark["--color-accent-warm"], DEFAULT_THEME_PALETTES.dark["--color-surface"])).toBeGreaterThanOrEqual(4.5);
  });

  it("ref-counts background scroll lock across nested BottomPanel + MoveWorkspaceModal and keeps BottomPanel open when Move closes", async () => {
    let bottomOpen = true;
    let moveOpen = true;
    const renderPair = async () => {
      await act(async () => {
        root!.render(
          <MemoryRouter>
            <BottomPanel open={bottomOpen} title="Move note" onClose={() => { bottomOpen = false; }}>
              <button type="button">Folder A</button>
            </BottomPanel>
            <MoveWorkspaceModal open={moveOpen} kind="note" id="n1" itemLabel="Demo" onClose={() => { moveOpen = false; }} />
          </MemoryRouter>
        );
      });
      await settle(20);
    };

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await renderPair();

    expect(getModalScrollLockCountForTests()).toBe(2);
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.overflow).toBe("hidden");

    // Pressing Escape while MoveWorkspaceModal sits over BottomPanel closes only MoveWorkspaceModal.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(moveOpen).toBe(false);
    expect(bottomOpen).toBe(true);
    await renderPair();
    expect(getModalScrollLockCountForTests()).toBe(1);
    expect(document.body.style.overflow).toBe("hidden");

    // Closing BottomPanel releases the final scroll lock and restores normal scrolling.
    bottomOpen = false;
    await renderPair();
    expect(getModalScrollLockCountForTests()).toBe(0);
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("");
  });

  it("keeps TaskFlow, Notes, Media, and Links view switchers inside .sk-section-top and visible in Remote-only mode", async () => {
    const pangaCss = fs.readFileSync(path.resolve("src/styles/panga-ui.css"), "utf8");
    expect(pangaCss).not.toMatch(/:root\[data-remote-only="true"\]\s+\.sk-bottom-bar\s*\{\s*display:\s*none;/);
    expect(pangaCss).toContain(':root[data-remote-only="true"] .sk-section-top .sk-bottom-bar {\n  display: flex;\n}');

    document.documentElement.dataset.remoteOnly = "true";
    try {
      const cases: Array<{ node: React.ReactNode; expectedLabels: RegExp[] }> = [
        {
          node: <TaskListsHome />,
          expectedLabels: [/^Tasks$/, /^Calendar$/, /^Reminders$/, /^Priority$/],
        },
        {
          node: <NotesPanel />,
          expectedLabels: [/^Notes$/, /^Folders$/],
        },
        {
          node: <HomeMediaTab />,
          expectedLabels: [/^All\b/, /^Images\b/, /^Audio\b/, /^Text\b/, /^Documents\b/],
        },
        {
          node: <HomeLinksTab />,
          expectedLabels: [/^Folders$/, /^All links$/],
        },
      ];

      for (const c of cases) {
        await mountNode(c.node);
        const top = host.querySelector(".sk-section-top");
        const bar = top?.querySelector(".sk-bottom-bar");
        expect(bar).not.toBeNull();
        const labels = [...bar!.querySelectorAll('[role="tab"]')].map((el) => el.textContent?.trim() ?? "");
        expect(labels.length).toBe(c.expectedLabels.length);
        c.expectedLabels.forEach((pattern, idx) => {
          expect(labels[idx]).toMatch(pattern);
        });
        await act(async () => root?.unmount());
        host.remove();
        root = null;
      }
    } finally {
      delete document.documentElement.dataset.remoteOnly;
    }
  });
});

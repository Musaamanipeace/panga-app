import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Orb from "../orb/Orb";
import { resetOverlayStateForTests } from "../orb/orbCompose";
import { describeLayerRoot, scanClosableOverlays } from "../orb/orbScreenMap";
import AppShell from "../AppShell";
import { BottomPanel, CardActionMenu, SectionShell } from "../skeleton";
import WorkspaceSwitcher from "../WorkspaceSwitcher";
import { MoveWorkspaceModal } from "../MoveToWorkspaceButton";
import ShortcutsBar from "../home/ShortcutsBar";
import InstallButton from "../InstallButton";
import { ProofreadTrigger } from "../ProofreadTrigger";
import { ConfirmDialogHost, ToastContainer } from "../ui";
import { resetGuestSession } from "../../auth/session";
import { switchWorkspaceDb } from "../../data/db";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
let latestLocation = "";

function LocationTracker() {
  const loc = useLocation();
  latestLocation = `${loc.pathname}${loc.search}`;
  return null;
}

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function pointerEvent(type: string) {
  const Ev = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
  return new Ev(type, {
    bubbles: true,
    cancelable: true,
    clientX: 340,
    clientY: 500,
    ...(typeof PointerEvent !== "undefined" ? { pointerId: 1, pointerType: "touch" } : {}),
  } as any);
}

beforeEach(async () => {
  localStorage.clear();
  latestLocation = "";
  resetOverlayStateForTests();
  await resetGuestSession();
  Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
  Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  resetOverlayStateForTests();
});

describe("Top-left Tabs selector", () => {
  it("drops the tab list down from the Tabs button, navigates, and closes on selection and Escape", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <LocationTracker />
          <Routes>
            <Route
              path="*"
              element={
                <SectionShell sectionName="Notes" showWorkspaceSwitcher={false} pageTitle="Notes">
                  <p>content</p>
                </SectionShell>
              }
            />
          </Routes>
        </MemoryRouter>
      );
    });

    const sectionRow = host.querySelector<HTMLElement>(".sk-section-row")!;
    expect(sectionRow.querySelector(".sk-section-sync")).toBeNull();
    const trigger = sectionRow.querySelector<HTMLButtonElement>("button.sk-tab-trigger")!;
    expect(trigger).not.toBeNull();
    expect(trigger.textContent).toBe("Tabs");
    expect(trigger.getAttribute("aria-label")).toBe("Tabs — switch tab");
    // The tabs icon sits to the left of the Tabs text.
    const kids = [...trigger.children].map((c) => c.tagName.toLowerCase());
    expect(kids).toEqual(["svg", "span"]);
    expect(host.querySelector(".sk-tab-menu")).toBeNull();

    await act(async () => {
      trigger.click();
    });
    const menu = host.querySelector('[role="menu"][aria-label="Tab routes"]')!;
    expect(menu).not.toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const items = [...menu.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]')];
    expect(items.map((a) => a.textContent)).toEqual([
      "Home",
      "TaskFlow",
      "Notes",
      "Lists",
      "Links",
      "Clipboard",
      "Media",
      "Vocabulary",
      "Wheel Typer",
      "Daily insights",
      "Track record",
    ]);
    expect(menu.querySelector('a[aria-current="page"]')?.textContent).toBe("Notes");

    await act(async () => {
      items.find((a) => a.textContent === "Media")!.click();
    });
    await settle();
    expect(latestLocation).toBe("/home?tab=Media");
    expect(host.querySelector(".sk-tab-menu")).toBeNull();

    await act(async () => {
      trigger.click();
    });
    expect(host.querySelector(".sk-tab-menu")).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host.querySelector(".sk-tab-menu")).toBeNull();
  });

  it("closes the tab list when another overlay announces itself", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Links"]}>
          <SectionShell sectionName="Links" showWorkspaceSwitcher={false}>
            <p>content</p>
          </SectionShell>
        </MemoryRouter>
      );
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>("button.sk-tab-trigger")!.click();
    });
    expect(host.querySelector(".sk-tab-menu")).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "workspace" } }));
    });
    expect(host.querySelector(".sk-tab-menu")).toBeNull();
  });
});

describe("Dropdown layering", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../../styles/panga-ui.css"), "utf8");

  it("paints the controls row (workspace + tab dropdowns) above the page content and the portaled add button", () => {
    const zVar = /--z-screen-dropdowns:\s*(\d+)/.exec(css);
    expect(zVar).not.toBeNull();
    const row = /\.sk-section-row\s*\{[^}]*\}/.exec(css)![0];
    expect(row).toContain("z-index: var(--z-screen-dropdowns)");
    // Above every fixed in-page control (add button 24, bulk bar 25, bottom bar 23)…
    expect(Number(zVar![1])).toBeGreaterThan(25);
    // …yet below real overlays (modal backdrops, sheets, confirm dialogs).
    expect(Number(zVar![1])).toBeLessThan(60);
    // The add button is portaled to <body>, so the whole screen is lifted while a dropdown is open.
    expect(css).toMatch(/\.app-main:has\(\.workspace-menu,\s*\.sk-tab-menu\)\s*\{\s*z-index:/);
    // The top-left Tabs trigger has no underline (neither border-bottom nor text-decoration underline).
    const sectionNameBlocks = [...css.matchAll(/\.sk-section-name\s*\{[^}]*\}/g)].map((m) => m[0]);
    expect(sectionNameBlocks.length).toBeGreaterThan(0);
    for (const block of sectionNameBlocks) {
      expect(block).not.toContain("border-bottom");
    }
    expect(sectionNameBlocks.some((b) => b.includes("text-decoration: none;"))).toBe(true);
    const triggerBlocks = [...css.matchAll(/\.sk-tab-trigger\s*\{[^}]*\}/g)].map((m) => m[0]);
    expect(triggerBlocks.some((b) => b.includes("text-decoration: none;"))).toBe(true);
    // The active subtab has no bold top border line.
    const activeTabBlocks = [...css.matchAll(/\.sk-bottom-tab-active\s*\{[^}]*\}/g)].map((m) => m[0]);
    expect(activeTabBlocks.length).toBeGreaterThan(0);
    for (const block of activeTabBlocks) {
      expect(block).not.toContain("box-shadow: inset");
      expect(block).not.toContain("border-top");
    }
  });
});

describe('Orb "This screen" stays active while driving dropdowns', () => {
  it("keeps highlight mode after executing a control that opens a dropdown, broadcasts close-overlays and focuses an input", async () => {
    function DropdownPage() {
      return (
        <div>
          <button
            type="button"
            aria-expanded="false"
            onClick={(e) => {
              window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "workspace" } }));
              e.currentTarget.setAttribute("aria-expanded", "true");
              const input = document.createElement("input");
              input.setAttribute("aria-label", "Filter workspaces");
              document.body.appendChild(input);
              input.focus();
            }}
          >
            Workspace picker
          </button>
        </div>
      );
    }

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <DropdownPage />
          <Orb />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(pointerEvent("pointerdown"));
      orb.dispatchEvent(pointerEvent("pointerup"));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Actions for this screen"]')!.click();
    });
    const overlay = () => document.body.querySelector<HTMLElement>('[aria-label="This screen highlights"]');
    expect(overlay()).not.toBeNull();

    // Step to the "Workspace picker" control.
    const total = Math.max(1, Number(overlay()!.dataset.hlTotal || "1"));
    for (let i = 0; i < total; i += 1) {
      const label = overlay()!.querySelector<HTMLElement>(".pg-orb-hl-box")?.dataset.hlLabel ?? "";
      if (/Workspace picker/i.test(label)) break;
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    await settle(60);

    expect(document.activeElement?.getAttribute("aria-label")).toBe("Filter workspaces");
    expect(overlay()).not.toBeNull();
    expect(document.body.querySelector('[data-testid="panga-orb-execute"]')).not.toBeNull();

    // Only the Orb's own centre × ends the tool.
    await act(async () => {
      orb.dispatchEvent(pointerEvent("pointerdown"));
      orb.dispatchEvent(pointerEvent("pointerup"));
    });
    expect(overlay()).toBeNull();

    document.body.querySelectorAll('input[aria-label="Filter workspaces"]').forEach((n) => n.remove());
  });
});

describe("Orb layer jump while using This screen", () => {
  async function labelsInHighlight(): Promise<string[]> {
    const overlay = document.body.querySelector<HTMLElement>('[aria-label="This screen highlights"]')!;
    const total = Math.max(1, Number(overlay.dataset.hlTotal || "1"));
    const labels: string[] = [];
    for (let i = 0; i < total; i += 1) {
      labels.push(overlay.querySelector<HTMLElement>(".pg-orb-hl-box")?.dataset.hlLabel ?? "");
      if (i < total - 1) {
        await act(async () => {
          document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
        });
      }
    }
    return labels;
  }

  it("shows a layer button only when layers overlap, and jumps between the dropdown and the page", async () => {
    function LayeredPage({ menuOpen }: { menuOpen: boolean }) {
      return (
        <div>
          <button type="button">Page action</button>
          {menuOpen && (
            <div className="workspace-menu" role="menu" aria-label="Workspaces">
              <button type="button" role="menuitem">Menu item</button>
            </div>
          )}
        </div>
      );
    }
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const render = async (menuOpen: boolean) => {
      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={["/home?tab=Notes"]}>
            <LayeredPage menuOpen={menuOpen} />
            <Orb />
            <ToastContainer />
            <ConfirmDialogHost />
          </MemoryRouter>
        );
      });
    };
    await render(true);

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(pointerEvent("pointerdown"));
      orb.dispatchEvent(pointerEvent("pointerup"));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Actions for this screen"]')!.click();
    });

    // Top layer = the dropdown only.
    let labels = (await labelsInHighlight()).join("|");
    expect(labels).toContain("Menu item");
    expect(labels).not.toContain("Page action");

    const layerBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-layer-jump"]');
    expect(layerBtn).not.toBeNull();
    expect(layerBtn!.getAttribute("aria-label")).toBe("Jump to Page");

    // Jump to the page underneath; the dropdown stays open and the tool stays active.
    await act(async () => {
      layerBtn!.click();
    });
    await settle();
    labels = (await labelsInHighlight()).join("|");
    expect(labels).toContain("Page action");
    expect(labels).not.toContain("Menu item");
    expect(document.body.querySelector(".workspace-menu")).not.toBeNull();
    expect(document.body.querySelector('[data-testid="panga-orb-layer-jump"]')!.getAttribute("aria-label")).toBe(
      "Jump to Workspace selector"
    );

    // Jump back to the top layer.
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-layer-jump"]')!.click();
    });
    await settle();
    labels = (await labelsInHighlight()).join("|");
    expect(labels).toContain("Menu item");

    // With the dropdown closed there is nothing to jump between.
    await render(false);
    await settle(60);
    expect(document.body.querySelector('[data-testid="panga-orb-layer-jump"]')).toBeNull();
  });
});

describe("Outside-press dropdowns ignore the Orb's own controls", () => {
  it("keeps the tab list open when an Orb button is pressed", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Links"]}>
          <SectionShell sectionName="Links" showWorkspaceSwitcher={false}>
            <p>content</p>
          </SectionShell>
          <button type="button" data-orb-ui id="fake-orb-btn">orb</button>
          <button type="button" id="plain-outside">outside</button>
        </MemoryRouter>
      );
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>("button.sk-tab-trigger")!.click();
    });
    expect(host.querySelector(".sk-tab-menu")).not.toBeNull();

    await act(async () => {
      document.getElementById("fake-orb-btn")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(host.querySelector(".sk-tab-menu")).not.toBeNull();

    await act(async () => {
      document.getElementById("plain-outside")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(host.querySelector(".sk-tab-menu")).toBeNull();
  });

  it("keeps TabSelector, WorkspaceSwitcher, Header Menu, Header Shortcuts, CardActionMenu, BottomPanel, and MoveWorkspaceModal open when Orb This screen activates", async () => {
    await switchWorkspaceDb();
    let moveOpen = true;
    let bottomOpen = true;
    let cardMenuOpen = true;

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route
                path="/home"
                element={
                  <SectionShell sectionName="Notes" pageTitle="Notes">
                    <WorkspaceSwitcher compact={false} onChanged={() => {}} />
                    <ShortcutsBar />
                    <CardActionMenu
                      open={cardMenuOpen}
                      anchorEl={null}
                      ariaLabel="Actions for note"
                      items={[{ id: "edit", label: "Edit note", onSelect: () => {} }]}
                      onClose={() => {
                        cardMenuOpen = false;
                      }}
                    />
                    <BottomPanel
                      open={bottomOpen}
                      title="Edit reminder"
                      onClose={() => {
                        bottomOpen = false;
                      }}
                    >
                      <input type="text" aria-label="Reminder message" defaultValue="Call back" />
                    </BottomPanel>
                    <MoveWorkspaceModal
                      open={moveOpen}
                      kind="note"
                      id="n1"
                      itemLabel="Meeting note"
                      onClose={() => {
                        moveOpen = false;
                      }}
                    />
                  </SectionShell>
                }
              />
            </Route>
          </Routes>
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });
    await settle();

    // 1) Open TabSelector alongside non-exclusive pop-ups (CardActionMenu, BottomPanel, MoveWorkspaceModal) and activate Orb This screen.
    await act(async () => {
      host.querySelector<HTMLButtonElement>("button.sk-tab-trigger")!.click();
    });
    expect(document.body.querySelector(".sk-tab-menu")).not.toBeNull();
    expect(document.body.querySelector(".sk-card-menu")).not.toBeNull();
    expect(document.body.querySelector(".sk-bottom-panel")).not.toBeNull();
    expect(document.body.querySelector(".move-workspace-modal")).not.toBeNull();

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    const triggerThisScreen = async () => {
      await act(async () => {
        orb.dispatchEvent(pointerEvent("pointerdown"));
        orb.dispatchEvent(pointerEvent("pointerup"));
      });
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('button[aria-label="Actions for this screen"]')!.click();
      });
      await settle();
    };
    const exitThisScreen = async () => {
      await act(async () => {
        orb.dispatchEvent(pointerEvent("pointerdown"));
        orb.dispatchEvent(pointerEvent("pointerup"));
      });
      await settle();
    };

    await triggerThisScreen();
    expect(document.body.querySelector('[aria-label="This screen highlights"]')).not.toBeNull();
    expect(document.body.querySelector(".sk-tab-menu")).not.toBeNull();
    expect(document.body.querySelector(".sk-card-menu")).not.toBeNull();
    expect(document.body.querySelector(".sk-bottom-panel")).not.toBeNull();
    expect(document.body.querySelector(".move-workspace-modal")).not.toBeNull();
    expect(cardMenuOpen).toBe(true);
    expect(bottomOpen).toBe(true);
    expect(moveOpen).toBe(true);

    // 2) Switch to WorkspaceSwitcher and verify Orb This screen keeps it (and pop-ups) open.
    await exitThisScreen();
    await act(async () => {
      host.querySelector<HTMLButtonElement>(".sk-section-ws button.workspace-trigger")!.click();
    });
    expect(document.body.querySelector(".workspace-menu")).not.toBeNull();
    await triggerThisScreen();
    expect(document.body.querySelector(".workspace-menu")).not.toBeNull();
    expect(document.body.querySelector(".sk-card-menu")).not.toBeNull();
    expect(document.body.querySelector(".sk-bottom-panel")).not.toBeNull();
    expect(document.body.querySelector(".move-workspace-modal")).not.toBeNull();

    // 3) Switch to Header App Menu and verify Orb This screen keeps it open.
    await exitThisScreen();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Menu"]')!.click();
    });
    expect(document.body.querySelector('.header-popover[aria-label="App menu"]')).not.toBeNull();
    await triggerThisScreen();
    expect(document.body.querySelector('.header-popover[aria-label="App menu"]')).not.toBeNull();

    // 4) Explicitly check Keyboard shortcuts popover exemption via panga-close-overlays({ except: "this_screen" }).
    await act(async () => {
      const menuShortcutBtn = [...document.body.querySelectorAll('.header-popover[aria-label="App menu"] button')].find(
        (b) => b.textContent?.trim() === "Shortcuts"
      ) as HTMLButtonElement;
      menuShortcutBtn.click();
    });
    expect(document.body.querySelector('.header-popover[aria-label="Keyboard shortcuts"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "this_screen" } }));
    });
    expect(document.body.querySelector('.header-popover[aria-label="Keyboard shortcuts"]')).not.toBeNull();
  });

  it("renders × close safeguard buttons across dropdowns and dialogs and maps top layers in orbScreenMap", async () => {
    function Harness() {
      return (
        <div>
          <SectionShell sectionName="Notes" showWorkspaceSwitcher={false}>
            <ShortcutsBar />
            <InstallButton />
            <ProofreadTrigger value="teh text" onApply={() => {}} />
          </SectionShell>
          <CardActionMenu
            open
            anchorEl={null}
            ariaLabel="Actions for note"
            items={[{ id: "copy", label: "Copy", onSelect: () => {} }]}
            onClose={() => {
              document.body.dataset.cardMenuClosed = "1";
            }}
          />
          <BottomPanel open title="Edit note" onClose={() => {}}>
            <input type="text" aria-label="Note title" />
          </BottomPanel>
        </div>
      );
    }
    delete document.body.dataset.cardMenuClosed;

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <Harness />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await settle();

    // Open TabSelector, ShortcutsBar picker & paste bar, InstallHelp, and ProofreadTrigger.
    const pasteBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Paste link"
    )!;
    const installBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Install app"
    );
    const proofreadBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.includes("Grammar")
    )!;
    await act(async () => {
      host.querySelector<HTMLButtonElement>("button.sk-tab-trigger")!.click();
      host.querySelector<HTMLButtonElement>(".shortcuts-actions button[aria-expanded]")!.click();
      pasteBtn.click();
      installBtn?.click();
      proofreadBtn.click();
    });
    await settle();

    // Verify describeLayerRoot names for BottomPanel and CardActionMenu.
    expect(describeLayerRoot(document.body.querySelector<HTMLElement>(".sk-bottom-panel")!)).toBe("Edit note");
    expect(describeLayerRoot(document.body.querySelector<HTMLElement>(".sk-card-menu")!)).toBe("Actions for note");

    // Verify scanClosableOverlays maps CardActionMenu, Tab list, and Edit note dialog.
    const closables = scanClosableOverlays().map((c) => c.label);
    expect(closables).toContain("Actions for note");
    expect(closables).toContain("Tab routes");
    expect(closables).toContain("Edit note");

    // Click × close buttons to collapse TabSelector, CardActionMenu, Shortcuts paste row, picker, InstallHelp, and Proofread modal.
    const closeTabBtn = host.querySelector<HTMLButtonElement>('.sk-tab-menu button.modal-close-x[aria-label="Close tab menu"]')!;
    expect(closeTabBtn.textContent?.trim()).toBe("×");
    await act(async () => closeTabBtn.click());
    expect(host.querySelector(".sk-tab-menu")).toBeNull();

    const closeCardMenuBtn = document.body.querySelector<HTMLButtonElement>(
      '.sk-card-menu button.modal-close-x[aria-label="Close Actions for note"]'
    )!;
    expect(closeCardMenuBtn.textContent?.trim()).toBe("×");
    await act(async () => closeCardMenuBtn.click());
    expect(document.body.dataset.cardMenuClosed).toBe("1");

    const closePasteBtn = host.querySelector<HTMLButtonElement>(
      '.shortcuts-paste-row button.modal-close-x[aria-label="Close paste quick link"]'
    )!;
    expect(closePasteBtn.textContent?.trim()).toBe("×");
    await act(async () => closePasteBtn.click());
    expect(host.querySelector(".shortcuts-paste-row")).toBeNull();

    const closePickerBtn = host.querySelector<HTMLButtonElement>(
      '.shortcuts-picker button.modal-close-x[aria-label="Close add quick link picker"]'
    )!;
    expect(closePickerBtn.textContent?.trim()).toBe("×");
    await act(async () => closePickerBtn.click());
    expect(host.querySelector(".shortcuts-picker")).toBeNull();

    const closeProofreadBtn = document.body.querySelector<HTMLButtonElement>(
      'button.modal-close-x[aria-label="Close Grammar & Spelling"]'
    )!;
    expect(closeProofreadBtn.textContent?.trim()).toBe("×");
    await act(async () => closeProofreadBtn.click());
    expect(document.body.querySelector('[aria-label="Grammar & Spelling"]')).toBeNull();

    const closeInstallBtn = document.body.querySelector<HTMLButtonElement>(
      'button.modal-close-x[aria-label="Close install instructions"]'
    );
    if (closeInstallBtn) {
      expect(closeInstallBtn.textContent?.trim()).toBe("×");
      await act(async () => closeInstallBtn.click());
      expect(document.body.querySelector('[aria-label="Install Panga"]')).toBeNull();
    }
  });
});


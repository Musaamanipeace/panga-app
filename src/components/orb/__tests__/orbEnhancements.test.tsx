import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Orb from "../Orb";
import OrbCustomize from "../../../pages/OrbCustomize";
import { ConfirmDialogHost, ToastContainer } from "../../ui";
import { resetGuestSession } from "../../../auth/session";
import { db, switchWorkspaceDb } from "../../../data/db";
import { createWorkspace } from "../../../data/workspaces";
import { getOrbPrefs } from "../orbPrefs";
import { applyComposeAction, clearComposeTarget, closeTypingAssistant, publishComposeTarget } from "../orbCompose";
import VoiceProvider from "../../../voice/VoiceProvider";
import type { VoiceEngine } from "../../../voice/types";

const testVoiceEngine: VoiceEngine = {
  id: "browser",
  start: async () => {},
  stop: async () => {},
};

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
let currentRoute = "/home";

function RouteSpy() {
  const loc = useLocation();
  currentRoute = `${loc.pathname}${loc.search}`;
  return <div data-testid="route">{currentRoute}</div>;
}

function createPointerEvent(type: string, coords: { clientX: number; clientY: number; pointerId?: number }) {
  const Ev = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
  return new Ev(type, {
    bubbles: true,
    cancelable: true,
    clientX: coords.clientX,
    clientY: coords.clientY,
    ...(typeof PointerEvent !== "undefined" ? { pointerId: coords.pointerId ?? 1, pointerType: "touch" } : {}),
  } as any);
}

const originalVisualViewportDescriptor = Object.getOwnPropertyDescriptor(window, "visualViewport");

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
  await switchWorkspaceDb();
  await db.open();
  await db.settings.clear();
  Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
  Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
  if (originalVisualViewportDescriptor) {
    Object.defineProperty(window, "visualViewport", originalVisualViewportDescriptor);
  } else {
    delete (window as unknown as Record<string, unknown>).visualViewport;
  }
  currentRoute = "/home";
});

afterEach(async () => {
  closeTypingAssistant();
  clearComposeTarget();
  if (originalVisualViewportDescriptor) {
    Object.defineProperty(window, "visualViewport", originalVisualViewportDescriptor);
  } else {
    delete (window as unknown as Record<string, unknown>).visualViewport;
  }
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("Orb keyboard snap, global typing tools, Go To hierarchy, Screen Map & Customize", () => {
  it("hides top mic icon when keyboard is open and snaps the Orb above the keyboard", async () => {
    const vvListeners = new Map<string, () => void>();
    const fakeVv = {
      height: 844,
      offsetTop: 0,
      addEventListener: (ev: string, fn: () => void) => vvListeners.set(ev, fn),
      removeEventListener: (ev: string) => vvListeners.delete(ev),
    };
    Object.defineProperty(window, "visualViewport", { value: fakeVv, configurable: true });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    const ta = document.createElement("textarea");
    ta.setAttribute("aria-label", "Plain screen input");
    document.body.appendChild(ta);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <VoiceProvider testEngine={testVoiceEngine}>
            <Orb />
            <ToastContainer />
            <ConfirmDialogHost />
          </VoiceProvider>
        </MemoryRouter>
      );
    });

    await act(async () => {
      publishComposeTarget(ta, "Plain field");
    });

    // Initially keyboard is closed: top compose bar shows Mic and Type
    expect(document.body.querySelector(".pg-orb-compose-bar .pg-orb-voice-pill")).not.toBeNull();
    expect(document.body.querySelector(".pg-orb-compose-bar .pg-orb-type-pill")).not.toBeNull();

    // Simulate soft keyboard opening (height drops by >100px)
    await act(async () => {
      fakeVv.height = 460;
      vvListeners.get("resize")?.();
    });

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    const orbTop = Number.parseFloat(orb.style.top);
    // Orb snapped directly above the keyboard bottom (<= 460 - diameter)
    expect(orbTop + 56).toBeLessThanOrEqual(460);
    // Top mic pill above orb is hidden while keyboard is active
    expect(document.body.querySelector(".pg-orb-compose-bar .pg-orb-voice-pill")).toBeNull();

    ta.remove();
  });

  it("activates circular Save/Back/Type/Mic and typing assist tools via collapsed keyboard button, Type moves navigation to type assist buttons, and Back returns cleanly", async () => {
    const onSaveSpy = vi.fn();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <VoiceProvider testEngine={testVoiceEngine}>
            <textarea aria-label="Any app field" defaultValue="helpo wrld" />
            <Orb />
            <ToastContainer />
            <ConfirmDialogHost />
          </VoiceProvider>
        </MemoryRouter>
      );
    });

    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Any app field"]')!;
    await act(async () => {
      publishComposeTarget(input, "Any field", { onSave: onSaveSpy });
    });

    const kbBtn = document.body.querySelector<HTMLButtonElement>(".pg-orb-compose-bar .pg-orb-keyboard-btn")!;
    expect(kbBtn).not.toBeNull();
    expect(document.activeElement).not.toBe(input);

    // Pressing the collapsed keyboard button opens keyboard + circular Save/Back/Type/Mic
    await act(async () => {
      kbBtn.click();
    });
    expect(document.activeElement).toBe(input);

    const surrounding = document.body.querySelector('[role="group"][aria-label="Remote compose tools"]')!;
    expect(surrounding).not.toBeNull();
    expect(surrounding.textContent).toContain("Save");
    expect(surrounding.textContent).toContain("Back");
    expect(surrounding.textContent).not.toContain("Close");
    expect(surrounding.textContent).toContain("Type");
    expect(surrounding.textContent).toContain("Mic");

    const assistantToolbar = document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')!;
    expect(assistantToolbar).not.toBeNull();

    // Clicking Type moves navigation to the type assist buttons around the Orb
    const typeBtn = [...surrounding.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Type")
    )!;
    await act(async () => {
      typeBtn.click();
    });
    expect(assistantToolbar.getAttribute("data-typing-mode")).toBe("tools");
    expect(document.body.querySelector('[role="group"][aria-label="Type assist buttons"]')).not.toBeNull();

    // Test global typing tools: Start, Word right, Spell check, Save
    await act(async () => {
      applyComposeAction("to_start");
    });
    expect(input.selectionStart).toBe(0);

    await act(async () => {
      applyComposeAction("word_forward");
    });
    expect(input.selectionStart).toBe(5);

    await act(async () => {
      applyComposeAction("spell_fix");
    });
    expect(input.value).not.toBe("helpo wrld");

    await act(async () => {
      applyComposeAction("save");
    });
    expect(onSaveSpy).toHaveBeenCalledTimes(1);

    // Back inside Type assist buttons returns to Mic/Type/Save/Back
    const toolsBackBtn = document.body.querySelector<HTMLButtonElement>('button[aria-label="Back to typing options"]')!;
    await act(async () => {
      toolsBackBtn.click();
    });
    expect(assistantToolbar.getAttribute("data-typing-mode")).toBe("core");

    // Back inside Mic/Type/Save/Back takes navigation back to the Orb remote options
    const backToRingBtn = document.body.querySelector<HTMLButtonElement>('button[aria-label="Back to Orb options"]')!;
    await act(async () => {
      backToRingBtn.click();
    });
    expect(document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();
    expect(document.body.querySelector('[role="dialog"][aria-label="Orb remote"]')).not.toBeNull();
  });

  it("opens keyboard when pressing green Execute on Typing Assistant, moves Type nav to type assist buttons, and steps Back to previous options", async () => {
    const onSaveSpy = vi.fn();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <VoiceProvider testEngine={testVoiceEngine}>
            <textarea aria-label="Compose field" defaultValue="Hello world" />
            <Orb />
            <ToastContainer />
            <ConfirmDialogHost />
          </VoiceProvider>
        </MemoryRouter>
      );
    });

    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Compose field"]')!;
    await act(async () => {
      publishComposeTarget(input, "Compose field", { onSave: onSaveSpy });
    });

    // Collapsed state shows Keyboard icon button, not expanded toolbar
    expect(document.body.querySelector(".pg-orb-compose-bar .pg-orb-keyboard-btn")).not.toBeNull();
    expect(document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();
    expect(document.activeElement).not.toBe(input);

    // Open Orb Ring -> step Typing option into green focus without auto-launching it
    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });

    const backBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-back"]')!;
    const forwardBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!;
    for (let i = 0; i < 12; i++) {
      if (document.body.querySelector('button[aria-label="Open typing assistant"][data-middle-focus="true"]')) break;
      await act(async () => {
        backBtn.click();
      });
    }
    expect(document.body.querySelector('button[aria-label="Open typing assistant"][data-middle-focus="true"]')).not.toBeNull();
    expect(document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();

    // Clicking green Execute while Typing Assistant is green-focused opens keyboard + launches Typing Assistant
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    expect(document.activeElement).toBe(input);
    const assistantToolbar = document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')!;
    expect(assistantToolbar).not.toBeNull();
    expect(assistantToolbar.getAttribute("data-typing-mode")).toBe("core");

    // Step Forward/Back until Save is green-focused -> Execute saves
    for (let i = 0; i < 4; i++) {
      const focused = assistantToolbar.querySelector('[data-middle-focus="true"]')?.textContent?.trim();
      if (focused === "Save") break;
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    expect(assistantToolbar.querySelector('[data-middle-focus="true"]')?.textContent?.trim()).toBe("Save");
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    expect(onSaveSpy).toHaveBeenCalledTimes(1);

    // Step until Type is green-focused -> Execute moves navigation to the type assist buttons
    for (let i = 0; i < 4; i++) {
      const focused = assistantToolbar.querySelector('[data-middle-focus="true"]')?.textContent?.trim();
      if (focused === "Type") break;
      await act(async () => {
        forwardBtn.click();
      });
    }
    expect(assistantToolbar.querySelector('[data-middle-focus="true"]')?.textContent?.trim()).toBe("Type");
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    expect(assistantToolbar.getAttribute("data-typing-mode")).toBe("tools");
    expect(document.body.querySelector(".pg-orb-typing-strip")).toBeNull();

    // Step to "Start" in type assist buttons -> Execute jumps cursor to start of input
    input.setSelectionRange(input.value.length, input.value.length);
    for (let i = 0; i < 12; i++) {
      const focused = assistantToolbar.querySelector('[data-middle-focus="true"]')?.textContent?.trim();
      if (focused === "Start") break;
      await act(async () => {
        forwardBtn.click();
      });
    }
    expect(assistantToolbar.querySelector('[data-middle-focus="true"]')?.textContent?.trim()).toBe("Start");
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    expect(input.selectionStart).toBe(0);

    // Step Back/Forward to "Back" in type assist buttons -> Execute returns to Mic/Type/Save/Back
    for (let i = 0; i < 12; i++) {
      const focused = assistantToolbar.querySelector('[data-middle-focus="true"]')?.textContent?.trim();
      if (focused === "Back") break;
      await act(async () => {
        backBtn.click();
      });
    }
    expect(assistantToolbar.querySelector('[data-middle-focus="true"]')?.textContent?.trim()).toBe("Back");
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    expect(assistantToolbar.getAttribute("data-typing-mode")).toBe("core");

    // Step to "Back" in Mic/Type/Save/Back -> Execute returns back to the Orb remote options
    for (let i = 0; i < 4; i++) {
      const focused = assistantToolbar.querySelector('[data-middle-focus="true"]')?.textContent?.trim();
      if (focused === "Back") break;
      await act(async () => {
        forwardBtn.click();
      });
    }
    expect(assistantToolbar.querySelector('[data-middle-focus="true"]')?.textContent?.trim()).toBe("Back");
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    expect(document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();
    expect(document.body.querySelector('[role="dialog"][aria-label="Orb remote"]')).not.toBeNull();
  });

  it("arranges Go to as Home -> collapsible Workspaces (+N collapsed count & drill-down) -> collapsible Tabs -> Settings -> Customize Orb", async () => {
    const parent = await createWorkspace("Engineering");
    await createWorkspace("Frontend", { parentWorkspaceId: parent.id });
    await createWorkspace("Mobile", { parentWorkspaceId: parent.id });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Routes>
            <Route path="*" element={<RouteSpy />} />
          </Routes>
          <Orb />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Go to section or workspace"]')!.click();
    });

    const goDialog = document.body.querySelector('[role="dialog"][aria-label="Go to section or workspace"]')!;
    const text = goDialog.textContent ?? "";
    expect(text).toContain("Home");
    expect(text).toContain("Workspaces");
    expect(text).toContain("Tabs");
    expect(text).toContain("Settings");
    expect(text).toContain("Customize Orb");
    expect(text.indexOf("Home")).toBeLessThan(text.indexOf("Workspaces"));
    expect(text.indexOf("Workspaces")).toBeLessThan(text.indexOf("Tabs"));
    expect(text.indexOf("Tabs")).toBeLessThan(text.indexOf("Settings"));

    // Collapse Engineering inline -> shows +2 sub-workspace count badge
    const collapseEng = goDialog.querySelector<HTMLButtonElement>('button[aria-label="Collapse Engineering"]')!;
    await act(async () => {
      collapseEng.click();
    });
    expect(goDialog.querySelector(".workspace-collapsed-count")?.textContent).toBe("+2");

    // Forward/back drill-down into Engineering sub-workspaces
    const drillEng = goDialog.querySelector<HTMLButtonElement>('button[aria-label="Open sub-workspaces of Engineering"]')!;
    await act(async () => {
      drillEng.click();
    });
    expect(goDialog.textContent).toContain("Frontend");
    expect(goDialog.textContent).toContain("Mobile");
    const backWs = goDialog.querySelector<HTMLButtonElement>('button[aria-label="Back from Engineering"]')!;
    await act(async () => {
      backWs.click();
    });

    // Forward/back drill-down into Panga apps (including Offended)
    const browseApps = goDialog.querySelector<HTMLButtonElement>('button[aria-label="Browse Panga apps"]')!;
    await act(async () => {
      browseApps.click();
    });
    expect(goDialog.textContent).toContain("Offended");
    const offendedRow = [...goDialog.querySelectorAll("button")].find((b) => b.textContent?.includes("Offended"))!;
    await act(async () => {
      offendedRow.click();
    });
    expect(currentRoute).toBe("/apps?app=offended");
  });

  it("filters Go to destinations live with nested workspace breadcrumbs and clears on Escape without closing prematurely", async () => {
    const parent = await createWorkspace("Work");
    await createWorkspace("Client Alpha", { parentWorkspaceId: parent.id });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Routes>
            <Route path="*" element={<RouteSpy />} />
          </Routes>
          <Orb />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Go to section or workspace"]')!.click();
    });

    const goDialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Go to section or workspace"]')!;
    const searchInput = goDialog.querySelector<HTMLInputElement>('input[aria-label="Search Go to destinations"]')!;
    expect(searchInput).not.toBeNull();
    // Search input must NOT autofocus on open
    expect(document.activeElement).not.toBe(searchInput);

    // Collapse Work, then search for nested Client Alpha -> flat result shows Work parent breadcrumb
    await act(async () => {
      goDialog.querySelector<HTMLButtonElement>('button[aria-label="Collapse Work"]')!.click();
    });
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(searchInput, "Client");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(goDialog.textContent).toContain("Client Alpha");
    expect(goDialog.textContent).toContain("Work");
    // Collapsible section toggles are hidden while instant search is active
    expect(goDialog.querySelector(".pg-orb-section-toggle")).toBeNull();

    // First Escape clears the search query without closing Go to
    await act(async () => {
      goDialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(searchInput.value).toBe("");
    expect(document.body.querySelector('[role="dialog"][aria-label="Go to section or workspace"]')).not.toBeNull();

    // Clear button clears typed search
    await act(async () => {
      setter.call(searchInput, "Offend");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(goDialog.textContent).toContain("Offended");
    await act(async () => {
      goDialog.querySelector<HTMLButtonElement>('button[aria-label="Clear Go to search"]')!.click();
    });
    expect(searchInput.value).toBe("");

    // Second Escape closes Go to sheet
    await act(async () => {
      goDialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="Go to section or workspace"]')).toBeNull();
  });

  it("maps expandable components and closable overlays in This screen, and lets Customize Orb rearrange slots", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    const dummyToggleSpy = vi.fn();
    let expandedState = false;

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/customize"]}>
          <Routes>
            <Route path="/customize" element={<OrbCustomize />} />
            <Route path="*" element={<RouteSpy />} />
          </Routes>
          <button
            type="button"
            aria-expanded={expandedState}
            onClick={() => {
              expandedState = !expandedState;
              dummyToggleSpy();
            }}
          >
            Sample Drawer
          </button>
          <Orb />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });

    // Customize Orb removes duplicate Size/Handedness and bottom Close, and supports drag-and-drop + Add/Remove
    expect(host.textContent).not.toContain("Size, handedness & layout");
    const footerClose = [...host.querySelectorAll(".panel-foot-row button")];
    expect(footerClose).toHaveLength(0);

    // Drag Chat down to the end of the unified ring list using pointer events
    const ringContainer = host.querySelector<HTMLElement>('[data-drop-container="ring"]')!;
    ringContainer.getBoundingClientRect = () =>
      ({ left: 10, top: 10, right: 300, bottom: 520, width: 290, height: 510, x: 10, y: 10, toJSON: () => ({}) });
    const slots = [...ringContainer.querySelectorAll<HTMLElement>("[data-drop-slot]")];
    slots.forEach((slot, idx) => {
      const top = 20 + idx * 45;
      slot.getBoundingClientRect = () =>
        ({ left: 16, top, right: 290, bottom: top + 40, width: 274, height: 40, x: 16, y: top, toJSON: () => ({}) });
    });

    const dragChatHandle = host.querySelector<HTMLButtonElement>('button[aria-label="Drag Chat"]')!;
    await act(async () => {
      dragChatHandle.dispatchEvent(createPointerEvent("pointerdown", { clientX: 30, clientY: 30 }));
    });
    await act(async () => {
      window.dispatchEvent(createPointerEvent("pointermove", { clientX: 40, clientY: 480 }));
    });
    await act(async () => {
      window.dispatchEvent(createPointerEvent("pointerup", { clientX: 40, clientY: 480 }));
    });
    expect(getOrbPrefs().remoteItems[getOrbPrefs().remoteItems.length - 1]).toBe("chat");
    expect(getOrbPrefs().remoteItems[0]).not.toBe("chat");

    // Open Orb This screen on /customize -> highlights actionable items directly on screen including Sample Drawer
    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Actions for this screen"]')!.click();
    });

    expect(document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')).toBeNull();
    const hlOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    expect(hlOverlay).not.toBeNull();
    const hlBoxes = [...hlOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")];
    const sampleIdx = hlBoxes.findIndex((b) => b.dataset.hlLabel === "Sample Drawer");
    expect(sampleIdx).toBeGreaterThanOrEqual(0);
    for (let step = 0; step < sampleIdx; step += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    expect(
      hlOverlay.querySelector<HTMLElement>('[data-hl-active="true"]')?.dataset.hlLabel
    ).toBe("Sample Drawer");

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    expect(dummyToggleSpy).toHaveBeenCalledTimes(1);

    // Tapping Orb center (×) dismisses screen highlighting
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    expect(document.body.querySelector('[aria-label="This screen highlights"]')).toBeNull();
  });
});

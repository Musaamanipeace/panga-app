import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Orb from "../Orb";
import GlobalSearch from "../../GlobalSearch";
import OrbCustomize from "../../../pages/OrbCustomize";
import OrbSettings from "../OrbSettings";
import { ConfirmDialogHost, ToastContainer } from "../../ui";
import { resetGuestSession } from "../../../auth/session";
import { db, switchWorkspaceDb } from "../../../data/db";
import { createWorkspace } from "../../../data/workspaces";
import {
  DEFAULT_STATIC_TOOLS,
  MAX_STATIC_TOOLS,
  getOrbPrefs,
  normalizeStaticTools,
  updateOrbPrefs,
} from "../orbPrefs";
import { applyComposeAction, clearComposeTarget, closeTypingAssistant, focusComposerSync, publishComposeTarget } from "../orbCompose";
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

  it("opens horizontal Type assist bar (no circular typing ring or duplicate Mic), runs editing tools, and collapses cleanly on Close", async () => {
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

    // Activating the cursor (focus/focusin or focusComposerSync) must NOT pop up the typing assistant buttons
    await act(async () => {
      input.focus();
      input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(document.activeElement).toBe(input);
    expect(document.body.querySelector('.pg-orb-typing-strip[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();

    await act(async () => {
      focusComposerSync(input);
    });
    expect(document.body.querySelector('.pg-orb-typing-strip[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();

    // Pressing the Type icon on the Orb opens the horizontal Type assist strip
    await act(async () => {
      kbBtn.click();
    });
    expect(document.activeElement).toBe(input);

    const assistantToolbar = document.body.querySelector('.pg-orb-typing-strip[role="toolbar"][aria-label="Orb typing assistant"]')!;
    expect(assistantToolbar).not.toBeNull();
    // Type icon remains visible and active while open, and Back/Forward/Execute navigators are present
    expect(document.body.querySelector(".pg-orb-compose-bar .pg-orb-keyboard-btn")).toBe(kbBtn);
    expect(kbBtn.getAttribute("aria-pressed")).toBe("true");
    const typingBack = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-back"]')!;
    const typingForward = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!;
    const typingExecute = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!;
    expect(typingBack).not.toBeNull();
    expect(typingForward).not.toBeNull();
    expect(typingExecute).not.toBeNull();
    expect(assistantToolbar.querySelector('[data-typing-focus="true"]')?.textContent?.trim()).toBe("Save");

    // Step Forward and Back across typing assistant buttons and execute Save via green Execute
    await act(async () => {
      typingForward.click();
    });
    expect(assistantToolbar.querySelector('[data-typing-focus="true"]')?.textContent?.trim()).not.toBe("Save");
    await act(async () => {
      typingBack.click();
    });
    expect(assistantToolbar.querySelector('[data-typing-focus="true"]')?.textContent?.trim()).toBe("Save");
    await act(async () => {
      typingExecute.click();
    });
    expect(onSaveSpy).toHaveBeenCalledTimes(1);
    onSaveSpy.mockClear();

    expect(document.body.querySelector(".pg-orb-surrounding-btn")).toBeNull();
    expect(document.body.querySelector('[role="group"][aria-label="Type assist buttons"]')).toBeNull();
    expect(assistantToolbar.textContent).toContain("Save");
    expect(assistantToolbar.textContent).toContain("Close");
    expect(assistantToolbar.textContent).not.toContain("Mic");
    // Only the single compose-bar Mic pill remains (outside the Type bar)
    expect(document.body.querySelectorAll(".pg-orb-voice-pill")).toHaveLength(1);

    // Clicking the Type icon again closes the typing assistant strip without losing the field
    await act(async () => {
      kbBtn.click();
    });
    expect(document.body.querySelector('.pg-orb-typing-strip[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="panga-orb-forward"]')).toBeNull();
    expect(kbBtn.getAttribute("aria-pressed")).toBe("false");

    // Clicking the Type icon again re-opens it along with Forward/Back navigators
    await act(async () => {
      kbBtn.click();
    });
    expect(document.body.querySelector('.pg-orb-typing-strip[role="toolbar"][aria-label="Orb typing assistant"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="panga-orb-forward"]')).not.toBeNull();
    expect(kbBtn.getAttribute("aria-pressed")).toBe("true");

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
    await vi.waitFor(() => {
      expect(input.value).not.toBe("helpo wrld");
    });

    await act(async () => {
      applyComposeAction("save");
    });
    expect(onSaveSpy).toHaveBeenCalledTimes(1);

    // Close returns cleanly to collapsed keyboard icon button
    const closeTypingBtn = document.body.querySelector<HTMLButtonElement>('button[aria-label="Close typing assistant"]')!;
    await act(async () => {
      closeTypingBtn.click();
    });
    expect(document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();
    expect(document.body.querySelector(".pg-orb-compose-bar .pg-orb-keyboard-btn")).not.toBeNull();
  });

  it("opens keyboard and horizontal Type assist bar when executing Typing Assistant from Orb ring", async () => {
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
    for (let i = 0; i < 12; i++) {
      if (document.body.querySelector('button[aria-label="Open typing assistant"][data-middle-focus="true"]')) break;
      await act(async () => {
        backBtn.click();
      });
    }
    expect(document.body.querySelector('button[aria-label="Open typing assistant"][data-middle-focus="true"]')).not.toBeNull();
    expect(document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();

    // Clicking green Execute while Typing Assistant is green-focused opens keyboard + horizontal Type assist strip
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    expect(document.activeElement).toBe(input);
    const assistantToolbar = document.body.querySelector('.pg-orb-typing-strip[role="toolbar"][aria-label="Orb typing assistant"]')!;
    expect(assistantToolbar).not.toBeNull();
    expect(document.body.querySelector(".pg-orb-surrounding-btn")).toBeNull();

    // Tapping Save directly on horizontal bar triggers save handler
    await act(async () => {
      assistantToolbar.querySelector<HTMLButtonElement>('button[aria-label="Save Compose field"]')!.click();
    });
    expect(onSaveSpy).toHaveBeenCalledTimes(1);

    // Tapping Close dismisses horizontal Type bar cleanly
    await act(async () => {
      assistantToolbar.querySelector<HTMLButtonElement>('button[aria-label="Close typing assistant"]')!.click();
    });
    expect(document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();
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

    const goDialog = await vi.waitFor(() => {
      const el = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Go to section or workspace"]');
      expect(el).not.toBeNull();
      return el!;
    });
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

    // Separate Panga apps drill-down is gone; Vocabulary and Wheel Typer live directly inside Tabs
    expect(goDialog.querySelector('button[aria-label="Browse Panga apps"]')).toBeNull();
    const tabsToggle = [...goDialog.querySelectorAll<HTMLButtonElement>(".pg-orb-section-toggle")].find((b) =>
      b.textContent?.includes("Tabs")
    );
    if (tabsToggle && tabsToggle.getAttribute("aria-expanded") !== "true") {
      await act(async () => {
        tabsToggle.click();
      });
    }
    expect(goDialog.textContent).toContain("Vocabulary");
    expect(goDialog.textContent).toContain("Wheel Typer");
    expect(goDialog.textContent).not.toContain("Offended");
    const wheelRow = [...goDialog.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Wheel Typer")
    )!;
    await act(async () => {
      wheelRow.click();
    });
    expect(currentRoute).toBe("/home?tab=Wheel%20Typer");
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
      setter.call(searchInput, "Vocab");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(goDialog.textContent).toContain("Vocabulary");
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

  it("renders strictly one green highlight snapped to scrolled viewport segment, excludes inline prose links, and lets Customize Orb rearrange slots", async () => {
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
          <a href="/home?tab=Notes" className="ref-inline-link">Inline Prose Note Link</a>
          <button type="button" data-above-fold="true">Above Fold Action</button>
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
    const slots = [...ringContainer.querySelectorAll<HTMLElement>("[data-drop-slot]")];
    const containerBottom = 20 + slots.length * 45 + 60;
    ringContainer.getBoundingClientRect = () =>
      ({ left: 10, top: 10, right: 300, bottom: containerBottom, width: 290, height: containerBottom - 10, x: 10, y: 10, toJSON: () => ({}) });
    slots.forEach((slot, idx) => {
      const top = 20 + idx * 45;
      slot.getBoundingClientRect = () =>
        ({ left: 16, top, right: 290, bottom: top + 40, width: 274, height: 40, x: 16, y: top, toJSON: () => ({}) });
    });

    const dragChatHandle = host.querySelector<HTMLButtonElement>('button[aria-label="Drag Chat"]')!;
    const dropEndY = containerBottom - 20;
    await act(async () => {
      dragChatHandle.dispatchEvent(createPointerEvent("pointerdown", { clientX: 30, clientY: 30 }));
    });
    await act(async () => {
      window.dispatchEvent(createPointerEvent("pointermove", { clientX: 40, clientY: dropEndY }));
    });
    await act(async () => {
      window.dispatchEvent(createPointerEvent("pointerup", { clientX: 40, clientY: dropEndY }));
    });
    expect(getOrbPrefs().remoteItems[getOrbPrefs().remoteItems.length - 1]).toBe("chat");
    expect(getOrbPrefs().remoteItems[0]).not.toBe("chat");

    // Mock viewport layout so everything in /customize is scrolled above the fold EXCEPT Sample Drawer in the visible viewport segment
    document.body.getBoundingClientRect = () =>
      ({ left: 0, top: -600, right: 390, bottom: 1200, width: 390, height: 1800, x: 0, y: -600, toJSON: () => ({}) });
    for (const el of host.querySelectorAll<HTMLElement>("button, a, input, select, textarea, [aria-expanded]")) {
      if (el.textContent?.includes("Sample Drawer")) {
        el.getBoundingClientRect = () =>
          ({ left: 20, top: 260, right: 180, bottom: 304, width: 160, height: 44, x: 20, y: 260, toJSON: () => ({}) });
      } else {
        el.getBoundingClientRect = () =>
          ({ left: 20, top: -300, right: 180, bottom: -256, width: 160, height: 44, x: 20, y: -300, toJSON: () => ({}) });
      }
    }

    // Open Orb This screen -> snaps directly to Sample Drawer inside scrolled viewport, renders only ONE green highlight, and skips .ref-inline-link
    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Actions for this screen"]')!.click();
    });

    expect(document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')).toBeNull();
    const hlOverlay = document.body.querySelector<HTMLElement>('[aria-label="This screen highlights"]')!;
    expect(hlOverlay).not.toBeNull();
    expect(hlOverlay.querySelectorAll(".pg-orb-hl-box")).toHaveLength(1);
    expect(hlOverlay.querySelector<HTMLElement>('[data-hl-active="true"]')?.dataset.hlLabel).toBe("Sample Drawer");

    // Step across every target -> Inline Prose Note Link is never highlighted
    const total = Number(hlOverlay.dataset.hlTotal || "0");
    const visitedLabels: string[] = [];
    for (let i = 0; i < total; i += 1) {
      visitedLabels.push(hlOverlay.querySelector<HTMLElement>('[data-hl-active="true"]')?.dataset.hlLabel ?? "");
      if (i < total - 1) {
        await act(async () => {
          document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
        });
      }
    }
    expect(visitedLabels).not.toContain("Inline Prose Note Link");

    // Step one more time to wrap back to Sample Drawer and execute it
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
    });
    expect(hlOverlay.querySelector<HTMLElement>('[data-hl-active="true"]')?.dataset.hlLabel).toBe("Sample Drawer");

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

  it("keeps Orb below top-docked .sk-bottom-bar on 360px phones instead of clamping it into the top edge", async () => {
    Object.defineProperty(window, "innerWidth", { value: 360, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });

    const navBar = document.createElement("nav");
    navBar.className = "sk-bottom-bar";
    navBar.getBoundingClientRect = () =>
      ({ left: 0, top: 104, right: 360, bottom: 152, width: 360, height: 48, x: 0, y: 104, toJSON: () => ({}) });
    document.body.appendChild(navBar);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/apps"]}>
          <Orb />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    const orbTop = Number.parseFloat(orb.style.top);
    expect(orbTop).toBeGreaterThanOrEqual(160);
    expect(orbTop).toBeLessThan(800);

    navBar.remove();
  });

  it("shows a Global Search button on the Orb by default that opens Global Search without opening the keyboard until Type is clicked", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <VoiceProvider testEngine={testVoiceEngine}>
            <textarea aria-label="Background field" defaultValue="hello" />
            <GlobalSearch hideTrigger />
            <Orb />
            <ToastContainer />
            <ConfirmDialogHost />
          </VoiceProvider>
        </MemoryRouter>
      );
    });

    const bgField = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Background field"]')!;
    const searchBtn = document.body.querySelector<HTMLButtonElement>(".pg-orb-compose-bar .pg-orb-search-pill")!;
    expect(searchBtn).not.toBeNull();
    expect(searchBtn.getAttribute("aria-label")).toBe("Open global search");

    // Even if another field was focused, clicking the Orb Global Search button opens Search without focusing any input
    await act(async () => {
      bgField.focus();
    });
    expect(document.activeElement).toBe(bgField);

    await act(async () => {
      searchBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const searchDialog = document.body.querySelector('[role="dialog"][aria-label="Global cross-workspace search"]');
    expect(searchDialog).not.toBeNull();
    const searchInput = document.body.querySelector<HTMLInputElement>('input[aria-label="Search across all workspaces"]')!;
    expect(searchInput).not.toBeNull();
    expect(document.activeElement).not.toBe(searchInput);
    expect(document.activeElement).not.toBe(bgField);
    expect(document.body.querySelector('.pg-orb-typing-strip[role="toolbar"][aria-label="Orb typing assistant"]')).toBeNull();

    // The Orb Type tool is ready for Search and opens the keyboard + typing assistant when clicked
    const typeBtn = document.body.querySelector<HTMLButtonElement>(".pg-orb-compose-bar .pg-orb-keyboard-btn")!;
    expect(typeBtn).not.toBeNull();
    expect(typeBtn.getAttribute("aria-label")).toBe("Open keyboard for Search");

    await act(async () => {
      typeBtn.click();
    });
    expect(document.activeElement).toBe(searchInput);
    expect(document.body.querySelector('.pg-orb-typing-strip[role="toolbar"][aria-label="Orb typing assistant"]')).not.toBeNull();
  });

  it("lets the user launch Wheel Typer from the Orb typing assistant to type directly into a specific controlled text box", async () => {
    let latestReactValue = "";
    function ControlledBoxHost() {
      const [val, setVal] = useState("");
      latestReactValue = val;
      return (
        <div>
          <input
            aria-label="Quick task title"
            value={val}
            onChange={(e) => setVal(e.target.value)}
          />
          <div className="wt-zone">
            <textarea aria-label="Wheel app field" defaultValue="" />
          </div>
        </div>
      );
    }

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <VoiceProvider testEngine={testVoiceEngine}>
            <ControlledBoxHost />
            <Orb />
            <ToastContainer />
            <ConfirmDialogHost />
          </VoiceProvider>
        </MemoryRouter>
      );
    });

    const input = host.querySelector<HTMLInputElement>('input[aria-label="Quick task title"]')!;
    await act(async () => {
      publishComposeTarget(input, "Quick task title");
    });

    // Open Orb typing assistant
    const typeBtn = document.body.querySelector<HTMLButtonElement>(".pg-orb-compose-bar .pg-orb-keyboard-btn")!;
    await act(async () => {
      typeBtn.click();
    });

    const wheelToggle = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Use Wheel Typer in Quick task title"]',
    )!;
    expect(wheelToggle).not.toBeNull();
    expect(wheelToggle.textContent?.trim()).toBe("Wheel");

    // Click Wheel -> opens OrbWheelTyper dock bound to this specific text box
    await act(async () => {
      wheelToggle.click();
    });
    const dock = await vi.waitFor(() => {
      const el = document.body.querySelector<HTMLElement>(
        '.pg-orb-wheel-dock[aria-label="Wheel Typer for Quick task title"]',
      );
      expect(el).not.toBeNull();
      return el!;
    });
    expect(wheelToggle.getAttribute("aria-pressed")).toBe("true");
    // Single-line input hides New line button
    expect(Array.from(dock.querySelectorAll("button")).some((b) => b.textContent === "New line")).toBe(false);

    // Step right with the physical scroller button, type center tile, and insert Space
    const currentTile = () => dock.querySelector<HTMLButtonElement>('[data-testid="orb-wheel-current"]')!;
    const firstChar = currentTile().textContent!;
    await act(async () => {
      dock.querySelector<HTMLButtonElement>('button[aria-label="Scroll wheel right"]')!.click();
    });
    const secondChar = currentTile().textContent!;
    expect(secondChar).not.toBe(firstChar);

    await act(async () => {
      currentTile().click();
    });
    expect(input.value).toBe(secondChar);
    expect(latestReactValue).toBe(secondChar);

    // Mouse wheel over the target text box itself rotates the wheel, and left-clicking it types
    await act(async () => {
      input.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
    });
    const thirdChar = currentTile().textContent!;
    expect(thirdChar).not.toBe(secondChar);

    await act(async () => {
      input.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }));
      input.dispatchEvent(new MouseEvent("mouseup", { button: 0, bubbles: true, cancelable: true }));
    });
    expect(input.value).toBe(`${secondChar}${thirdChar}`);
    expect(latestReactValue).toBe(`${secondChar}${thirdChar}`);

    // Cursor position scrollers move caret inside the controlled box without altering existing text
    const cursorLeftBtn = dock.querySelector<HTMLButtonElement>('button[aria-label="Scroll cursor left"]')!;
    const cursorRightBtn = dock.querySelector<HTMLButtonElement>('button[aria-label="Scroll cursor right"]')!;
    expect(cursorLeftBtn.disabled).toBe(false);
    expect(cursorRightBtn.disabled).toBe(true);

    await act(async () => {
      cursorLeftBtn.click();
    });
    expect(input.selectionStart).toBe(1);
    expect(input.value).toBe(`${secondChar}${thirdChar}`);
    expect(cursorRightBtn.disabled).toBe(false);

    await act(async () => {
      cursorRightBtn.click();
    });
    expect(input.selectionStart).toBe(2);
    expect(cursorRightBtn.disabled).toBe(true);

    // Pressing Escape closes the Wheel Typer dock
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.body.querySelector(".pg-orb-wheel-dock")).toBeNull();

    // Inside Wheel Typer's own .wt-zone, Orb typing assistant does not offer a duplicate Wheel button
    const wtArea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Wheel app field"]')!;
    await act(async () => {
      publishComposeTarget(wtArea, "Wheel app field");
    });
    expect(document.body.querySelector('button[aria-label^="Use Wheel Typer"]')).toBeNull();
  });

  it("shows a static Tabs icon beside Search on the Orb by default and switches Home tabs including Vocabulary and Wheel Typer", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=TaskFlow"]}>
          <Routes>
            <Route path="*" element={<RouteSpy />} />
          </Routes>
          <Orb />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });

    const searchBtn = document.body.querySelector<HTMLButtonElement>(".pg-orb-compose-bar .pg-orb-search-pill");
    const tabsBtn = document.body.querySelector<HTMLButtonElement>(".pg-orb-compose-bar .pg-orb-tabs-pill")!;
    expect(searchBtn).not.toBeNull();
    expect(tabsBtn).not.toBeNull();
    expect(tabsBtn.getAttribute("aria-label")).toBe("Open tabs");

    // Click Tabs -> opens bottom Tabs sheet listing all Home tabs directly (no Panga apps drill-down)
    await act(async () => {
      tabsBtn.click();
    });
    const tabsDialog = await vi.waitFor(() => {
      const el = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Tabs"]');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(tabsDialog.textContent).not.toContain("Panga apps");
    const notesItem = Array.from(tabsDialog.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')).find(
      (b) => b.textContent?.trim() === "Notes",
    )!;
    expect(notesItem).not.toBeNull();

    await act(async () => {
      notesItem.click();
    });
    expect(currentRoute).toBe("/home?tab=Notes");
    expect(document.body.querySelector('[role="dialog"][aria-label="Tabs"]')).toBeNull();

    // Open Tabs -> pick Wheel Typer directly from Home tabs
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>(".pg-orb-compose-bar .pg-orb-tabs-pill")!.click();
    });
    const dialog2 = document.body.querySelector('[role="dialog"][aria-label="Tabs"]')!;
    const wheelItem = Array.from(dialog2.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')).find(
      (b) => b.textContent?.trim() === "Wheel Typer",
    )!;
    expect(wheelItem).not.toBeUndefined();
    await act(async () => {
      wheelItem.click();
    });
    expect(currentRoute).toBe("/home?tab=Wheel%20Typer");
  });

  it("lets Settings choose up to 3 static Orb bar tools, change/reorder/remove/reset them, and run them directly from the Orb", async () => {
    expect(MAX_STATIC_TOOLS).toBe(3);
    expect(getOrbPrefs().staticTools).toEqual(DEFAULT_STATIC_TOOLS);
    expect(normalizeStaticTools(["chat", "search", "tabs", "thought", "chat"])).toEqual([
      "chat",
      "search",
      "tabs",
    ]);
    expect(normalizeStaticTools([])).toEqual([]);
    expect(normalizeStaticTools("invalid")).toEqual(DEFAULT_STATIC_TOOLS);

    const openThoughtSpy = vi.fn();
    const openChatSpy = vi.fn();
    window.addEventListener("panga-open-thoughts", openThoughtSpy);
    window.addEventListener("panga-open-assistant", openChatSpy);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/settings?section=orb"]}>
          <OrbSettings />
          <Orb />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });

    const settingsBox = host.querySelector<HTMLElement>('[data-testid="orb-static-tools-settings"]')!;
    expect(settingsBox).not.toBeNull();
    expect(settingsBox.textContent).toContain("Orb static bar tools (2 / 3)");

    // Add a 3rd tool (Thought) -> updates to 3 / 3, disables extra + Add chips, and appears on Orb compose bar
    await act(async () => {
      settingsBox.querySelector<HTMLButtonElement>('button[aria-label="Add Thought to Orb bar"]')!.click();
    });
    expect(getOrbPrefs().staticTools).toEqual(["search", "tabs", "thought"]);
    expect(settingsBox.textContent).toContain("Orb static bar tools (3 / 3)");
    expect(
      settingsBox.querySelector<HTMLButtonElement>('button[aria-label="Add Chat to Orb bar"]')!.disabled,
    ).toBe(true);

    const orbStaticBtns = () =>
      Array.from(document.body.querySelectorAll<HTMLButtonElement>(".pg-orb-compose-bar [data-static-tool]"));
    expect(orbStaticBtns().map((b) => b.dataset.staticTool)).toEqual(["search", "tabs", "thought"]);

    // Clicking the newly added Thought static button fires Thought capture
    await act(async () => {
      orbStaticBtns().find((b) => b.dataset.staticTool === "thought")!.click();
    });
    expect(openThoughtSpy).toHaveBeenCalledTimes(1);

    // Change slot 2 (Tabs) directly to Chat using the slot <select> even at 3 / 3 max
    const slot2Select = settingsBox.querySelector<HTMLSelectElement>('select[aria-label="Change Orb static tool 2"]')!;
    await act(async () => {
      slot2Select.value = "chat";
      slot2Select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(getOrbPrefs().staticTools).toEqual(["search", "chat", "thought"]);
    expect(orbStaticBtns().map((b) => b.dataset.staticTool)).toEqual(["search", "chat", "thought"]);

    // Move Chat earlier -> becomes first button on Orb bar and opens Chat on click
    await act(async () => {
      settingsBox.querySelector<HTMLButtonElement>('button[aria-label="Move Chat earlier"]')!.click();
    });
    expect(getOrbPrefs().staticTools).toEqual(["chat", "search", "thought"]);
    expect(orbStaticBtns().map((b) => b.dataset.staticTool)).toEqual(["chat", "search", "thought"]);

    await act(async () => {
      orbStaticBtns()[0].click();
    });
    expect(openChatSpy).toHaveBeenCalledTimes(1);

    // Clamping via updateOrbPrefs also enforces <= 3 tools
    await act(async () => {
      updateOrbPrefs({ staticTools: ["paste", "go_to", "quick_links", "settings"] });
    });
    expect(getOrbPrefs().staticTools).toEqual(["paste", "go_to", "quick_links"]);
    expect(orbStaticBtns().map((b) => b.dataset.staticTool)).toEqual(["paste", "go_to", "quick_links"]);

    // Remove all 3 -> compose bar hides cleanly when no compose field or mic is shown
    for (const label of ["Paste", "Go to", "Quick links"]) {
      await act(async () => {
        settingsBox.querySelector<HTMLButtonElement>(`button[aria-label="Remove ${label} from Orb bar"]`)!.click();
      });
    }
    expect(getOrbPrefs().staticTools).toEqual([]);
    expect(document.body.querySelector(".pg-orb-compose-bar")).toBeNull();

    // Reset restores default Search + Tabs
    await act(async () => {
      Array.from(settingsBox.querySelectorAll("button"))
        .find((b) => b.textContent?.trim() === "Reset static tools")!
        .click();
    });
    expect(getOrbPrefs().staticTools).toEqual(["search", "tabs"]);
    expect(orbStaticBtns().map((b) => b.dataset.staticTool)).toEqual(["search", "tabs"]);

    window.removeEventListener("panga-open-thoughts", openThoughtSpy);
    window.removeEventListener("panga-open-assistant", openChatSpy);
  });
});

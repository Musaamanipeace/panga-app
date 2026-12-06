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

  it("activates circular Save/Close/Type/Mic and global typing assistant on Type click, and hides them on Close", async () => {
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

    const typePill = document.body.querySelector<HTMLButtonElement>(".pg-orb-type-pill")!;
    expect(typePill).not.toBeNull();

    await act(async () => {
      typePill.click();
    });

    // Circular surrounding Save, Close, Type, Mic + typing strip tools appear
    const surrounding = document.body.querySelector('[role="group"][aria-label="Remote compose tools"]')!;
    expect(surrounding).not.toBeNull();
    expect(surrounding.textContent).toContain("Save");
    expect(surrounding.textContent).toContain("Close");
    expect(surrounding.textContent).toContain("Type");
    expect(surrounding.textContent).toContain("Mic");

    const assistantToolbar = document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')!;
    expect(assistantToolbar).not.toBeNull();

    // Test global typing tools: Start, Word right, Spell check, Save, Close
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

    // Close hides circular typing assistant controls
    const closeBtn = [...surrounding.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Close")
    )!;
    await act(async () => {
      closeBtn.click();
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

    // Customize Orb moves a slot and persists preference
    const moveToPage2 = host.querySelector<HTMLButtonElement>('button[aria-label="Send Chat to Page 2"]')!;
    await act(async () => {
      moveToPage2.click();
    });
    expect(getOrbPrefs().remotePage2Items).toContain("chat");

    // Open Orb This screen on /customize -> sees Customize actions & expandable Sample Drawer
    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Actions for this screen"]')!.click();
    });

    const sheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(sheet.textContent).toContain("Reset ring defaults");
    expect(sheet.textContent).toContain("Expand / collapse on screen");
    expect(sheet.textContent).toContain("Sample Drawer");

    const expRow = [...sheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Sample Drawer")
    )!;
    await act(async () => {
      expRow.click();
    });
    expect(dummyToggleSpy).toHaveBeenCalledTimes(1);

    // Bottom Close button closes This screen sheet
    const bottomClose = [...sheet.querySelectorAll<HTMLButtonElement>("footer button")].find(
      (b) => b.textContent?.trim() === "Close"
    )!;
    expect(bottomClose).not.toBeNull();
    await act(async () => {
      bottomClose.click();
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')).toBeNull();
  });
});

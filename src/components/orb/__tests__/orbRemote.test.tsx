import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Orb from "../Orb";
import OrbSettings from "../OrbSettings";
import OrbCustomize from "../../../pages/OrbCustomize";
import { computeRingArcPositions, computeRingControlAnchors, getMiddleFocusIndex, getVisibleRingItems } from "../OrbRemoteRing";
import {
  ALL_REMOTE_ITEM_IDS,
  DEFAULT_REMOTE_ITEMS,
  ORB_PREFS_STORAGE_KEY,
  getOrbPrefs,
  updateOrbPrefs,
  type OrbRemoteItemId,
} from "../orbPrefs";
import { ConfirmDialogHost, ToastContainer } from "../../ui";
import { addShortcut } from "../../../data/shortcuts";
import { resetGuestSession } from "../../../auth/session";
import { db, switchWorkspaceDb } from "../../../data/db";
import { createWorkspace } from "../../../data/workspaces";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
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

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
  await switchWorkspaceDb();
  await db.open();
  await db.settings.clear();
  Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
  Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
  currentRoute = "/home";
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("Phase 4 Orb Remote Ring, Quick links, Go to & Push-to-talk", () => {
  it("keeps arc positions inside viewport bounds across left/right and top/middle/bottom Orb positions", () => {
    const cases = [
      { side: "right" as const, cx: 350, cy: 90 },
      { side: "right" as const, cx: 350, cy: 420 },
      { side: "right" as const, cx: 350, cy: 760 },
      { side: "left" as const, cx: 40, cy: 90 },
      { side: "left" as const, cx: 40, cy: 420 },
      { side: "left" as const, cx: 40, cy: 760 },
    ];
    for (const c of cases) {
      const pts = computeRingArcPositions({
        count: 6,
        side: c.side,
        orbCenterX: c.cx,
        orbCenterY: c.cy,
        orbDiameter: 56,
        viewportW: 390,
        viewportH: 844,
      });
      expect(pts).toHaveLength(6);
      for (const pt of pts) {
        expect(pt.left).toBeGreaterThanOrEqual(8);
        expect(pt.left + 58).toBeLessThanOrEqual(390 - 8);
        expect(pt.top).toBeGreaterThanOrEqual(8);
        expect(pt.top + 58).toBeLessThanOrEqual(844 - 8);
      }
    }
  });

  it("keeps 3-item and 6-item arcs clear of Back/Forward, green Execute, and Orb across 360/390/430 viewports", () => {
    const viewports = [
      { w: 360, h: 640 },
      { w: 390, h: 844 },
      { w: 430, h: 932 },
    ];
    for (const vp of viewports) {
      for (const side of ["left", "right"] as const) {
        for (const yFrac of [0.05, 0.5, 0.92]) {
          for (const count of [3, 6]) {
            const orbX = side === "left" ? 12 : vp.w - 56 - 12;
            const orbY = Math.round(60 + yFrac * (vp.h - 140));
            const btnSize = 58;
            const pts = computeRingArcPositions({
              count,
              side,
              orbCenterX: orbX + 28,
              orbCenterY: orbY + 28,
              orbDiameter: 56,
              viewportW: vp.w,
              viewportH: vp.h,
              buttonSize: btnSize,
            });
            const anchors = computeRingControlAnchors({
              side,
              orbX,
              orbY,
              orbDiameter: 56,
              viewportW: vp.w,
              viewportH: vp.h,
            });
            const backRect = {
              left: anchors.back.left,
              top: anchors.back.top,
              right: anchors.back.left + anchors.back.width,
              bottom: anchors.back.top + anchors.back.height,
            };
            const forwardRect = {
              left: anchors.forward.left,
              top: anchors.forward.top,
              right: anchors.forward.left + anchors.forward.width,
              bottom: anchors.forward.top + anchors.forward.height,
            };
            const executeRect = {
              left: anchors.execute.left,
              top: anchors.execute.top,
              right: anchors.execute.left + anchors.execute.size,
              bottom: anchors.execute.top + anchors.execute.size,
            };
            const orbRect = {
              left: orbX,
              top: orbY,
              right: orbX + 56,
              bottom: orbY + 56,
            };

            for (const rect of [backRect, forwardRect, executeRect]) {
              expect(rect.left).toBeGreaterThanOrEqual(8);
              expect(rect.right).toBeLessThanOrEqual(vp.w - 8);
              expect(rect.top).toBeGreaterThanOrEqual(8);
              expect(rect.bottom).toBeLessThanOrEqual(vp.h - 12);
            }
            // Back and Forward sit cleanly side-by-side with 6px gap
            expect(forwardRect.left - backRect.right).toBeGreaterThanOrEqual(6);

            for (const [a, b] of [
              [executeRect, backRect],
              [executeRect, forwardRect],
              [executeRect, orbRect],
              [backRect, orbRect],
              [forwardRect, orbRect],
            ]) {
              const disjoint =
                a.right + 8 <= b.left ||
                a.left >= b.right + 8 ||
                a.bottom + 8 <= b.top ||
                a.top >= b.bottom + 8;
              expect(disjoint).toBe(true);
            }

            for (const pt of pts) {
              const btnRect = {
                left: pt.left,
                top: pt.top,
                right: pt.left + btnSize,
                bottom: pt.top + btnSize,
              };
              for (const blocker of [backRect, forwardRect, executeRect, orbRect]) {
                const noOverlap =
                  btnRect.right + 8 <= blocker.left ||
                  btnRect.left >= blocker.right + 8 ||
                  btnRect.bottom + 8 <= blocker.top ||
                  btnRect.top >= blocker.bottom + 8;
                expect(noOverlap).toBe(true);
              }
            }
          }
        }
      }
    }
  });

  it("opens 6 visible items with Hide Orb replacing duplicate Search, steps Forward/Back across all items & swipe, and fires Chat, Thought, and Hide Orb", async () => {
    const openChatSpy = vi.fn();
    const openSearchSpy = vi.fn();
    const openThoughtsSpy = vi.fn();
    window.addEventListener("panga-open-assistant", openChatSpy);
    window.addEventListener("panga-open-search", openSearchSpy);
    window.addEventListener("panga-open-thoughts", openThoughtsSpy);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Routes>
            <Route
              path="*"
              element={
                <>
                  <RouteSpy />
                  <button type="button">Sample page action</button>
                </>
              }
            />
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

    // Page switcher (1/2) and old Rotate Focus are gone; Back, Forward, and Execute are mounted
    expect(document.body.querySelector(".pg-orb-page-btn")).toBeNull();
    expect(document.body.querySelector('[data-testid="panga-orb-rotate"]')).toBeNull();
    const backBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-back"]')!;
    const forwardBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!;
    const executeBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!;
    expect(backBtn).not.toBeNull();
    expect(forwardBtn).not.toBeNull();
    expect(executeBtn).not.toBeNull();

    const labels = [...document.body.querySelectorAll(".pg-orb-ring-label")].map((el) => el.textContent);
    expect(labels).toEqual(["Chat", "Hide Orb", "Quick links", "Thought", "Go to", "This screen"]);
    expect(labels).not.toContain("Search");
    expect(document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent).toBe("Quick links");

    // Step Forward -> slides Paste into the arc (no duplicate Dictate or Search button) and focuses Thought
    await act(async () => {
      forwardBtn.click();
    });
    expect([...document.body.querySelectorAll(".pg-orb-ring-label")].map((el) => el.textContent)).toEqual([
      "Hide Orb",
      "Quick links",
      "Thought",
      "Go to",
      "This screen",
      "Paste",
    ]);
    expect([...document.body.querySelectorAll(".pg-orb-ring-label")].map((el) => el.textContent)).not.toContain("Dictate");
    expect(document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent).toBe("Thought");

    // Step Back -> returns focus to Quick links, then Hide Orb (sliding Settings into start)
    await act(async () => {
      backBtn.click();
    });
    expect(document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent).toBe("Quick links");
    await act(async () => {
      backBtn.click();
    });
    expect([...document.body.querySelectorAll(".pg-orb-ring-label")].map((el) => el.textContent)).toEqual([
      "Settings",
      "Chat",
      "Hide Orb",
      "Quick links",
      "Thought",
      "Go to",
    ]);
    expect(document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent).toBe("Hide Orb");

    // Swipe steps selection forward back to Quick links
    const ring = document.body.querySelector<HTMLElement>('[aria-label="Orb remote"]')!;
    await act(async () => {
      ring.dispatchEvent(createPointerEvent("pointerdown", { clientX: 250, clientY: 400 }));
      ring.dispatchEvent(createPointerEvent("pointerup", { clientX: 160, clientY: 400 }));
    });
    expect(document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent).toBe("Quick links");

    // Tap Chat
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Open Assistant chat"]')!.click();
    });
    expect(openChatSpy).toHaveBeenCalledTimes(1);

    // Reopen and tap Thought
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Capture a thought"]')!.click();
    });
    expect(openThoughtsSpy).toHaveBeenCalledTimes(1);

    // Search stays directly accessible on the unexpanded Orb bar (not duplicated in the expanded ring)
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>(".pg-orb-compose-bar .pg-orb-search-pill")!.click();
    });
    expect(openSearchSpy).toHaveBeenCalledTimes(1);

    // Reopen -> Hide Orb is immediately visible on the first appearing ring icons (no scrolling needed)
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    const hideOrbBtn = document.body.querySelector<HTMLButtonElement>('button[aria-label="Hide floating Orb"]')!;
    expect(hideOrbBtn).not.toBeNull();
    await act(async () => {
      hideOrbBtn.click();
    });
    expect(document.documentElement.dataset.orbHidden).toBe("true");
    expect(document.body.querySelector('[data-testid="panga-orb"]')).toBeNull();
    expect(document.body.textContent).toContain("Orb hidden. Show it again from Menu.");

    window.removeEventListener("panga-open-assistant", openChatSpy);
    window.removeEventListener("panga-open-search", openSearchSpy);
    window.removeEventListener("panga-open-thoughts", openThoughtsSpy);
  });

  it("migrates unmodified legacy saved ring defaults to Hide Orb while preserving custom ring orders and keeping Search available in Customize Orb", () => {
    localStorage.setItem(
      "panga_orb_prefs_v1",
      JSON.stringify({
        remoteItems: [
          "chat",
          "search",
          "quick_links",
          "thought",
          "go_to",
          "this_screen",
          "paste",
          "hide_orb",
          "customize",
          "settings",
        ],
      }),
    );
    const migrated = getOrbPrefs();
    expect(migrated.remoteItems.slice(0, 6)).toEqual([
      "chat",
      "hide_orb",
      "quick_links",
      "thought",
      "go_to",
      "this_screen",
    ]);
    expect(migrated.remoteItems).not.toContain("search");

    // Explicit user customization adding Search back persists cleanly without re-migrating
    updateOrbPrefs({
      remoteItems: [
        "chat",
        "search",
        "quick_links",
        "thought",
        "go_to",
        "this_screen",
        "paste",
        "hide_orb",
        "customize",
        "settings",
      ],
    });
    expect(getOrbPrefs().remoteItems[1]).toBe("search");
  });

  it("opens, adds (URL + Panga target), and removes Quick links shortcuts inside the Remote sheet and navigates Go to sheet", async () => {
    await createWorkspace("Work Beta");
    await addShortcut({ kind: "tab", name: "My Notes Shortcut", route: "/home?tab=Notes" });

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

    // On bare /home, Go to marks Home active (not TaskFlow)
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Go to section or workspace"]')!.click();
    });
    const bareHomeGoDialog = await vi.waitFor(() => {
      const el = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Go to section or workspace"]');
      expect(el).not.toBeNull();
      return el!;
    });
    const homeActiveRow = [...bareHomeGoDialog.querySelectorAll("button.pg-orb-sheet-row")].find(
      (b) => b.querySelector(".pg-orb-sheet-row-title")?.textContent?.trim() === "Home",
    );
    expect(homeActiveRow?.getAttribute("aria-current")).toBe("page");
    expect(homeActiveRow?.classList.contains("pg-orb-sheet-row-active")).toBe(true);
    const taskFlowInactiveRow = [...bareHomeGoDialog.querySelectorAll("button.pg-orb-sheet-row")].find(
      (b) => b.querySelector(".pg-orb-sheet-row-title")?.textContent?.trim() === "TaskFlow",
    );
    expect(taskFlowInactiveRow?.getAttribute("aria-current")).toBeNull();
    await act(async () => {
      bareHomeGoDialog.click();
    });

    // Open Quick links
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Open Quick links"]')!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const qlDialog = await vi.waitFor(() => {
      const el = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Quick links"]');
      expect(el).not.toBeNull();
      expect(el!.textContent).toContain("My Notes Shortcut");
      return el!;
    });

    // Expand + Add quick link directly inside Quick links remote sheet
    const addToggle = [...qlDialog.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("+ Add quick link")
    )!;
    await act(async () => {
      addToggle.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    // Pin a web URL manually inside Quick links sheet
    const urlInput = qlDialog.querySelector<HTMLInputElement>('input[aria-label="Quick link URL"]')!;
    expect(document.activeElement).not.toBe(urlInput);
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      inputSetter.call(urlInput, "https://example.org/docs");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const pinUrlBtn = [...qlDialog.querySelectorAll("button")].find((b) => b.textContent?.includes("Pin URL"))!;
    await act(async () => {
      pinUrlBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(qlDialog.textContent).toContain("example.org");

    // Filter targets and pin Reminders section shortcut directly from Quick links sheet
    const filterInput = qlDialog.querySelector<HTMLInputElement>('input[aria-label="Filter remote quick link targets"]')!;
    await act(async () => {
      inputSetter.call(filterInput, "Reminders");
      filterInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const pickTarget = [...qlDialog.querySelectorAll<HTMLButtonElement>(".pg-orb-quick-picker-list button")].find((b) =>
      b.textContent?.includes("Reminders")
    )!;
    await act(async () => {
      pickTarget.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(qlDialog.querySelector('button[aria-label="Remove Reminders"]')).not.toBeNull();

    // Unpin Reminders shortcut inline
    await act(async () => {
      qlDialog.querySelector<HTMLButtonElement>('button[aria-label="Remove Reminders"]')!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(qlDialog.querySelector('button[aria-label="Remove Reminders"]')).toBeNull();

    const shortcutBtn = [...qlDialog.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("My Notes Shortcut")
    )!;
    await act(async () => {
      shortcutBtn.click();
    });
    expect(currentRoute).toBe("/home?tab=Notes");

    // Open Go to sheet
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
    expect(goDialog.textContent).toContain("TaskFlow");
    expect(goDialog.textContent).toContain("Links");
    expect(goDialog.textContent).toContain("Track record");
    expect(goDialog.textContent).toContain("Settings");
    expect(goDialog.textContent).toContain("Work Beta");
    expect(goDialog.textContent).not.toContain("Alt+");

    const goSearch = goDialog.querySelector<HTMLInputElement>('input[aria-label="Search Go to destinations"]')!;
    await act(async () => {
      inputSetter.call(goSearch, "Reminders");
      goSearch.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const taskFlowResult = [...goDialog.querySelectorAll("button")].find((b) => b.textContent?.includes("TaskFlow"))!;
    await act(async () => {
      taskFlowResult.click();
    });
    expect(currentRoute).toBe("/home?tab=TaskFlow");

    // Re-open Go to while back on bare /home -> Home is marked active, and picking a workspace lands on /home?tab=Home
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Go to section or workspace"]')!.click();
    });
    const goDialog2 = await vi.waitFor(() => {
      const el = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Go to section or workspace"]');
      expect(el).not.toBeNull();
      return el!;
    });
    const workBetaBtn = [...goDialog2.querySelectorAll("button")].find((b) => b.textContent?.includes("Work Beta"))!;
    await act(async () => {
      workBetaBtn.click();
    });
    await vi.waitFor(() => {
      expect(currentRoute).toBe("/home?tab=Home");
    });
  });

  it("supports long-press push-to-talk, Forward/Back selection without mutating saved order, green Execute, and shared OrbRingEditor across Settings and Customize Orb", async () => {
    const startVoice = vi.fn();
    const stopVoice = vi.fn();
    window.addEventListener("panga-voice-start", startVoice);
    window.addEventListener("panga-voice-stop", stopVoice);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter>
          <OrbSettings />
          <OrbCustomize />
          <Orb />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });

    // Settings embeds the shared OrbRingEditor under static bar tools and points Customize button to typing tools
    const settingsSection = host.querySelector('[data-settings-section="orb"]')!;
    const settingsRingEditor = settingsSection.querySelector('[data-testid="orb-ring-editor"]')!;
    expect(settingsRingEditor).not.toBeNull();
    expect(settingsSection.textContent).toContain("Orb ring menu");
    expect(settingsSection.textContent).toContain("Customize Orb typing tools");
    const customizeLink = settingsSection.querySelector<HTMLAnchorElement>('a[href="/customize#typing"]');
    expect(customizeLink).not.toBeNull();
    expect(host.textContent).not.toContain("Page 2 (");
    // Dictate was removed from the ring pool cleanly
    expect(host.querySelector('button[aria-label="Remove Dictate"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Add Dictate"]')).toBeNull();

    // Reordering inside OrbCustomize updates shared prefs and Settings immediately
    const customizeSection = host.querySelector('.page')!;
    const chatDragHandle = customizeSection.querySelector<HTMLButtonElement>('button[aria-label="Drag Chat"]')!;
    await act(async () => {
      chatDragHandle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(getOrbPrefs().remoteItems[1]).toBe("chat");

    // Remove and re-add Settings from shared pool
    await act(async () => {
      settingsRingEditor.querySelector<HTMLButtonElement>('button[aria-label="Remove Settings"]')!.click();
    });
    expect(getOrbPrefs().remoteItems).not.toContain("settings");
    await act(async () => {
      settingsRingEditor.querySelector<HTMLButtonElement>('button[aria-label="Add Settings"]')!.click();
    });
    expect(getOrbPrefs().remoteItems).toContain("settings");

    // Open ring -> Forward & Back cycle middle-most green focused slot without changing saved remoteItems
    const savedBeforeStep = [...getOrbPrefs().remoteItems];
    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });

    const middleBefore = document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent;
    const backBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-back"]')!;
    const forwardBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!;
    const executeBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!;
    expect(backBtn).not.toBeNull();
    expect(forwardBtn).not.toBeNull();
    expect(executeBtn).not.toBeNull();
    await act(async () => {
      forwardBtn.click();
    });
    const middleAfterForward = document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent;
    expect(middleAfterForward).not.toBe(middleBefore);
    await act(async () => {
      backBtn.click();
    });
    expect(document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent).toBe(middleBefore);
    expect(getOrbPrefs().remoteItems).toEqual(savedBeforeStep);

    // Step Forward until "Go to" is in green middle focus, then click Execute to open Go to without stretching to arc
    for (let i = 0; i < 10; i++) {
      const focusedLabel = document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent;
      if (focusedLabel === "Go to") break;
      await act(async () => {
        forwardBtn.click();
      });
    }
    expect(document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent).toBe("Go to");
    await act(async () => {
      executeBtn.click();
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="Go to section or workspace"]')).not.toBeNull();
    // Dismiss Go to via backdrop before push-to-talk test
    await act(async () => {
      document.body.querySelector<HTMLElement>(".pg-orb-sheet-backdrop")!.click();
    });
    updateOrbPrefs({ remoteItems: savedBeforeStep });

    // Long-press on Orb (450ms) -> push-to-talk start, release -> stop
    vi.useFakeTimers();
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      await vi.advanceTimersByTimeAsync(470);
    });
    expect(startVoice).toHaveBeenCalledTimes(1);
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    expect(stopVoice).toHaveBeenCalledTimes(1);

    window.removeEventListener("panga-voice-start", startVoice);
    window.removeEventListener("panga-voice-stop", stopVoice);
  });

  it("edits Orb ring menu directly in Settings (Up/Down/First/Last, ring vs overflow labels, Remove guard, Reset, and live Orb reflection)", async () => {
    expect((ALL_REMOTE_ITEM_IDS as readonly string[]).includes("tabs")).toBe(false);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter>
          <OrbSettings />
          <Orb />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });

    const ringEditor = host.querySelector<HTMLElement>('[data-testid="orb-ring-editor"]')!;
    expect(ringEditor).not.toBeNull();

    // Slot visibility & middle focus match real getVisibleRingItems / getMiddleFocusIndex
    const verifyRingLabels = () => {
      const items = getOrbPrefs().remoteItems;
      const visible = getVisibleRingItems(items, 0);
      const middleId = visible[getMiddleFocusIndex(visible.length)];
      const slots = [...ringEditor.querySelectorAll<HTMLElement>("[data-drop-slot]")];
      expect(slots.map((el) => el.dataset.dropSlot)).toEqual(items);
      for (const slot of slots) {
        const id = slot.dataset.dropSlot as OrbRemoteItemId;
        if (visible.includes(id)) {
          expect(slot.dataset.ringLocation).toBe("visible");
          expect(slot.textContent).toContain("On the ring");
        } else {
          expect(slot.dataset.ringLocation).toBe("overflow");
          expect(slot.textContent).toContain("Reached with Forward / Back");
        }
        if (id === middleId) {
          expect(slot.textContent).toContain("Middle focus");
        } else {
          expect(slot.textContent).not.toContain("Middle focus");
        }
      }
    };
    verifyRingLabels();

    // Up / Down / Move to first / Move to last change remoteItems order & persist under ORB_PREFS_STORAGE_KEY
    await act(async () => {
      ringEditor.querySelector<HTMLButtonElement>('button[aria-label="Move Settings to first"]')!.click();
    });
    expect(getOrbPrefs().remoteItems[0]).toBe("settings");
    verifyRingLabels();

    await act(async () => {
      ringEditor.querySelector<HTMLButtonElement>('button[aria-label="Move Settings down"]')!.click();
    });
    expect(getOrbPrefs().remoteItems[1]).toBe("settings");

    await act(async () => {
      ringEditor.querySelector<HTMLButtonElement>('button[aria-label="Move Settings up"]')!.click();
    });
    expect(getOrbPrefs().remoteItems[0]).toBe("settings");

    await act(async () => {
      ringEditor.querySelector<HTMLButtonElement>('button[aria-label="Move Settings to last"]')!.click();
    });
    const curItems = getOrbPrefs().remoteItems;
    expect(curItems[curItems.length - 1]).toBe("settings");
    verifyRingLabels();

    const stored = JSON.parse(localStorage.getItem(ORB_PREFS_STORAGE_KEY)!);
    expect(stored.remoteItems).toEqual(curItems);

    // Move Paste to first and open Orb -> ring reflects exact Settings order immediately
    await act(async () => {
      ringEditor.querySelector<HTMLButtonElement>('button[aria-label="Move Paste to first"]')!.click();
    });
    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    const expectedVisible = getVisibleRingItems(getOrbPrefs().remoteItems, 0);
    const renderedRingBtns = [...document.body.querySelectorAll<HTMLButtonElement>('[aria-label="Orb remote"] .pg-orb-ring-btn')];
    expect(renderedRingBtns.map((b) => b.dataset.remoteId)).toEqual(expectedVisible);
    // Close ring before removing down to 1 item
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });

    // Remove down to 1 item -> Remove button disabled on last remaining item
    while (getOrbPrefs().remoteItems.length > 1) {
      const removeBtn = ringEditor.querySelector<HTMLButtonElement>('button[aria-label^="Remove "]')!;
      await act(async () => {
        removeBtn.click();
      });
    }
    expect(getOrbPrefs().remoteItems).toHaveLength(1);
    const lastRemoveBtn = ringEditor.querySelector<HTMLButtonElement>('button[aria-label^="Remove "]')!;
    expect(lastRemoveBtn.disabled).toBe(true);
    verifyRingLabels();

    // Reset ring defaults restores DEFAULT_REMOTE_ITEMS
    const resetBtn = [...ringEditor.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Reset ring defaults")!;
    await act(async () => {
      resetBtn.click();
    });
    expect(getOrbPrefs().remoteItems).toEqual(DEFAULT_REMOTE_ITEMS);
    verifyRingLabels();
  });

  it("provides Back button to return to Orb remote ring on This screen, Go to, and Quick links while Close × closes all, and closes other collapsibles on tool switch", async () => {
    const closeOverlayEvents: Array<string | undefined> = [];
    const onCloseEvt = (e: Event) => {
      closeOverlayEvents.push((e as CustomEvent<{ except?: string }>).detail?.except);
    };
    window.addEventListener("panga-close-overlays", onCloseEvt);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <Routes>
            <Route path="*" element={<RouteSpy />} />
          </Routes>
          <button type="button">Add note</button>
          <Orb />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;

    const openRing = async () => {
      await act(async () => {
        orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
        orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
      });
    };

    // 1. This screen -> activates non-blocking live highlights (no bottom popup sheet); Orb controls remain visible and Orb × exits highlight mode
    await openRing();
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Actions for this screen"]')!.click();
    });
    expect(closeOverlayEvents[closeOverlayEvents.length - 1]).toBe("this_screen");

    expect(document.body.querySelector('[aria-label="This screen actions"]')).toBeNull();
    expect(document.body.querySelector('[aria-label="This screen highlights"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="panga-orb-back"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="panga-orb-forward"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="panga-orb-execute"]')).not.toBeNull();

    // Tapping Orb center (×) exits highlight mode cleanly without reopening ring
    await openRing();
    expect(document.body.querySelector('[aria-label="Orb remote"]')).toBeNull();
    expect(document.body.querySelector('[aria-label="This screen highlights"]')).toBeNull();

    // 2. Go to -> Back lives in bottom footer (no top X / bottom Close) and returns to Orb remote ring
    await openRing();
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Go to section or workspace"]')!.click();
    });
    expect(closeOverlayEvents[closeOverlayEvents.length - 1]).toBe("go_to");
    expect(document.body.querySelector(".pg-orb-sheet-header button")).toBeNull();
    const goBack = document.body.querySelector<HTMLButtonElement>('.pg-orb-sheet-footer button[aria-label="Back to Orb remote"]')!;
    expect(goBack).not.toBeNull();
    await act(async () => {
      goBack.click();
    });
    expect(document.body.querySelector('[aria-label="Orb remote"]')).not.toBeNull();

    // 3. Quick links -> Back lives in bottom footer (no top X / bottom Close) and returns to Orb remote ring
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Open Quick links"]')!.click();
    });
    expect(closeOverlayEvents[closeOverlayEvents.length - 1]).toBe("quick_links");
    expect(document.body.querySelector(".pg-orb-sheet-header button")).toBeNull();
    const qlBack = document.body.querySelector<HTMLButtonElement>('.pg-orb-sheet-footer button[aria-label="Back to Orb remote"]')!;
    expect(qlBack).not.toBeNull();
    await act(async () => {
      qlBack.click();
    });
    expect(document.body.querySelector('[aria-label="Orb remote"]')).not.toBeNull();

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Open Assistant chat"]')!.click();
    });
    expect(closeOverlayEvents[closeOverlayEvents.length - 1]).toBe("chat");

    window.removeEventListener("panga-close-overlays", onCloseEvt);
  });
});

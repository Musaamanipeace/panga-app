import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Orb from "../Orb";
import OrbSettings from "../OrbSettings";
import OrbCustomize from "../../../pages/OrbCustomize";
import { computeRingArcPositions, computeRingControlAnchors } from "../OrbRemoteRing";
import { getOrbPrefs, updateOrbPrefs } from "../orbPrefs";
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

  it("keeps 3-item Page 2 arc clear of 1/2 pager, Rotate Focus, and Orb across 360/390/430 viewports", () => {
    const viewports = [
      { w: 360, h: 640 },
      { w: 390, h: 844 },
      { w: 430, h: 932 },
    ];
    for (const vp of viewports) {
      for (const side of ["left", "right"] as const) {
        for (const yFrac of [0.05, 0.5, 0.92]) {
          const orbX = side === "left" ? 12 : vp.w - 56 - 12;
          const orbY = Math.round(60 + yFrac * (vp.h - 140));
          const btnSize = 58;
          const pts = computeRingArcPositions({
            count: 3,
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
          const pagerRect = {
            left: anchors.pager.left,
            top: anchors.pager.top,
            right: anchors.pager.left + anchors.pager.width,
            bottom: anchors.pager.top + anchors.pager.height,
          };
          const rotateRect = {
            left: anchors.rotate.left,
            top: anchors.rotate.top,
            right: anchors.rotate.left + anchors.rotate.size,
            bottom: anchors.rotate.top + anchors.rotate.size,
          };
          const orbRect = {
            left: orbX,
            top: orbY,
            right: orbX + 56,
            bottom: orbY + 56,
          };

          for (const pt of pts) {
            const btnRect = {
              left: pt.left,
              top: pt.top,
              right: pt.left + btnSize,
              bottom: pt.top + btnSize,
            };
            for (const blocker of [pagerRect, rotateRect, orbRect]) {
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
  });

  it("opens default 6 items, rotates to Page 2 on swipe/button, and fires Chat, Search (no Web option), and Thought", async () => {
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

    const labels = [...document.body.querySelectorAll(".pg-orb-ring-label")].map((el) => el.textContent);
    expect(labels).toEqual(["Chat", "Search", "Quick links", "Thought", "Go to", "This screen"]);

    // Page 2 toggle via button -> Dictate, Paste, Customize, Settings
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>(".pg-orb-page-btn")!.click();
    });
    expect([...document.body.querySelectorAll(".pg-orb-ring-label")].map((el) => el.textContent)).toEqual([
      "Dictate",
      "Paste",
      "Customize",
      "Settings",
    ]);

    // Swipe back to Page 1
    const ring = document.body.querySelector<HTMLElement>('[aria-label="Orb remote"]')!;
    await act(async () => {
      ring.dispatchEvent(createPointerEvent("pointerdown", { clientX: 250, clientY: 400 }));
      ring.dispatchEvent(createPointerEvent("pointerup", { clientX: 160, clientY: 400 }));
    });
    expect([...document.body.querySelectorAll(".pg-orb-ring-label")].map((el) => el.textContent)).toEqual([
      "Chat",
      "Search",
      "Quick links",
      "Thought",
      "Go to",
      "This screen",
    ]);

    // Tap Chat
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Open Assistant chat"]')!.click();
    });
    expect(openChatSpy).toHaveBeenCalledTimes(1);

    // Reopen and tap Search -> opens Panga Search without Web search UI (hidden until 6.2)
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Open Search"]')!.click();
    });
    expect(openSearchSpy).toHaveBeenCalledTimes(1);

    // Reopen and tap Thought
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Capture a thought"]')!.click();
    });
    expect(openThoughtsSpy).toHaveBeenCalledTimes(1);

    window.removeEventListener("panga-open-assistant", openChatSpy);
    window.removeEventListener("panga-open-search", openSearchSpy);
    window.removeEventListener("panga-open-thoughts", openThoughtsSpy);
  });

  it("opens real Quick links shortcuts and Go to sheet (all 8 tabs + Settings + Workspaces)", async () => {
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

    const qlDialog = document.body.querySelector('[role="dialog"][aria-label="Quick links"]')!;
    expect(qlDialog.textContent).toContain("My Notes Shortcut");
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

    const goDialog = document.body.querySelector('[role="dialog"][aria-label="Go to section or workspace"]')!;
    expect(goDialog.textContent).toContain("Task lists");
    expect(goDialog.textContent).toContain("Track record");
    expect(goDialog.textContent).toContain("Settings");
    expect(goDialog.textContent).toContain("Work Beta");

    const remBtn = [...goDialog.querySelectorAll("button")].find((b) => b.textContent?.includes("Reminders"))!;
    await act(async () => {
      remBtn.click();
    });
    expect(currentRoute).toBe("/home?tab=Reminders");
  });

  it("supports long-press push-to-talk, Rotate Focus middle cycling without mutating saved order, and Settings vs Customize Orb separation", async () => {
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

    // Settings stays focused on basic toggles and does NOT render inline ring ordering
    const settingsSection = host.querySelector('[data-settings-section="orb"]')!;
    expect(settingsSection.textContent).not.toContain("Orb remote items");
    expect(settingsSection.textContent).toContain("Customize Orb ring");

    // Customize Orb owns ring ordering via keyboard handle ArrowDown & Add/Remove
    const chatDragHandle = host.querySelector<HTMLButtonElement>('button[aria-label="Drag Chat on Page 1"]')!;
    await act(async () => {
      chatDragHandle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(getOrbPrefs().remoteItems[1]).toBe("chat");

    // Empty Page 2 persists [] rather than snapping back to defaults
    for (const label of ["Dictate", "Paste", "Customize", "Settings"]) {
      const rmBtn = host.querySelector<HTMLButtonElement>(`button[aria-label="Remove ${label} from Page 2"]`)!;
      await act(async () => {
        rmBtn.click();
      });
    }
    expect(getOrbPrefs().remotePage2Items).toEqual([]);

    // Restore 3 Page 2 items from the pool for Rotate Focus + Page 2 check
    for (const label of ["Dictate", "Paste", "Settings"]) {
      const addP2 = host.querySelector<HTMLButtonElement>(`button[aria-label="Add ${label} to Page 2"]`)!;
      await act(async () => {
        addP2.click();
      });
    }
    expect(getOrbPrefs().remotePage2Items).toEqual(["voice", "paste", "settings"]);

    // Open ring -> Rotate Focus cycles middle-most focused slot without changing saved remoteItems
    const savedBeforeRotate = [...getOrbPrefs().remoteItems];
    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });

    const middleBefore = document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent;
    const rotateBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-rotate"]')!;
    expect(rotateBtn).not.toBeNull();
    await act(async () => {
      rotateBtn.click();
    });
    const middleAfter = document.body.querySelector('[data-middle-focus="true"] .pg-orb-ring-label')?.textContent;
    expect(middleAfter).not.toBe(middleBefore);
    expect(getOrbPrefs().remoteItems).toEqual(savedBeforeRotate);

    // Close ring before long-press push-to-talk test
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    updateOrbPrefs({ remotePage2Items: ["voice", "paste", "customize", "settings"] });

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

    // 1. This screen -> Back returns to Orb remote ring; re-open -> Close × closes everything
    await openRing();
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Actions for this screen"]')!.click();
    });
    expect(closeOverlayEvents[closeOverlayEvents.length - 1]).toBe("this_screen");

    const thisScreenBack = document.body.querySelector<HTMLButtonElement>('button[aria-label="Back to Orb remote"]')!;
    expect(thisScreenBack).not.toBeNull();
    await act(async () => {
      thisScreenBack.click();
    });
    expect(document.body.querySelector('[aria-label="Orb remote"]')).not.toBeNull();
    expect(document.body.querySelector('[aria-label="This screen actions"]')).toBeNull();

    // Close × closes all Orb options without reopening ring
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Actions for this screen"]')!.click();
    });
    const thisScreenClose = document.body.querySelector<HTMLButtonElement>('button[aria-label="Close This screen"]')!;
    await act(async () => {
      thisScreenClose.click();
    });
    expect(document.body.querySelector('[aria-label="Orb remote"]')).toBeNull();
    expect(document.body.querySelector('[aria-label="This screen actions"]')).toBeNull();

    // 2. Go to -> Back returns to Orb remote ring
    await openRing();
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Go to section or workspace"]')!.click();
    });
    expect(closeOverlayEvents[closeOverlayEvents.length - 1]).toBe("go_to");
    const goBack = document.body.querySelector<HTMLButtonElement>('button[aria-label="Back to Orb remote"]')!;
    expect(goBack).not.toBeNull();
    await act(async () => {
      goBack.click();
    });
    expect(document.body.querySelector('[aria-label="Orb remote"]')).not.toBeNull();

    // 3. Quick links -> Back returns to Orb remote ring, then selecting Chat closes other collapsibles except chat
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Open Quick links"]')!.click();
    });
    expect(closeOverlayEvents[closeOverlayEvents.length - 1]).toBe("quick_links");
    const qlBack = document.body.querySelector<HTMLButtonElement>('button[aria-label="Back to Orb remote"]')!;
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

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import Orb from "../Orb";
import OrbSettings from "../OrbSettings";
import { ORB_PREFS_STORAGE_KEY, getOrbPrefs, resetOrbPosition } from "../orbPrefs";
import { ConfirmDialogHost, ToastContainer } from "../../ui";
import { resetGuestSession } from "../../../auth/session";
import { exportSnapshot } from "../../../sync/snapshot";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true });
  Object.defineProperty(window, "innerHeight", { value: height, configurable: true, writable: true });
  window.dispatchEvent(new Event("resize"));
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
  setViewport(390, 844);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("Phase 3 Orb component & settings", () => {
  it("distinguishes <=8px tap from >8px drag, snaps to nearest side, persists per orientation, and avoids bottom nav overlap", async () => {
    // Mock bottom nav bar and header geometry on 390x844 phone viewport
    const header = document.createElement("header");
    header.className = "app-header";
    header.getBoundingClientRect = () => ({ top: 0, bottom: 52, left: 0, right: 390, width: 390, height: 52, x: 0, y: 0, toJSON: () => ({}) });
    const nav = document.createElement("nav");
    nav.className = "pg-chips";
    nav.style.position = "fixed";
    nav.getBoundingClientRect = () => ({ top: 774, bottom: 844, left: 0, right: 390, width: 390, height: 70, x: 0, y: 774, toJSON: () => ({}) });
    document.body.append(header, nav);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Orb />);
    });

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    expect(orb).not.toBeNull();
    const initialTop = parseFloat(orb.style.top);
    expect(initialTop).toBeGreaterThanOrEqual(60);
    expect(initialTop + 56).toBeLessThanOrEqual(764);

    // 4px movement stays within 8px threshold -> counts as a tap, opens Remote Ring
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointermove", { clientX: 344, clientY: 502 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 344, clientY: 502 }));
    });
    expect(orb.getAttribute("aria-expanded")).toBe("true");
    expect(document.body.querySelector('[aria-label="Orb remote"]')).not.toBeNull();

    // Tap again closes ring
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    expect(orb.getAttribute("aria-expanded")).toBe("false");

    // 250px left drag -> snaps to left side, stays clamped above nav.pg-chips, does not open ring
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointermove", { clientX: 40, clientY: 900 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 40, clientY: 900 }));
    });
    expect(orb.getAttribute("aria-expanded")).toBe("false");
    expect(getOrbPrefs().positions.portrait.side).toBe("left");
    expect(parseFloat(orb.style.top) + 56).toBeLessThanOrEqual(764);

    // Portrait prefs stay independent from landscape prefs
    await act(async () => {
      setViewport(844, 390);
    });
    expect(getOrbPrefs().positions.landscape.side).toBe("right");
    expect(orb.getAttribute("data-side")).toBe("right");

    header.remove();
    nav.remove();
  });

  it("tucks away after 3s idle and wakes on interaction, and supports keyboard navigation", async () => {
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Orb />);
    });

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    expect(orb.getAttribute("data-tucked")).toBe("false");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });
    expect(orb.getAttribute("data-tucked")).toBe("true");

    // ArrowLeft snaps to left edge and wakes Orb
    await act(async () => {
      orb.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(orb.getAttribute("data-tucked")).toBe("false");
    expect(getOrbPrefs().positions.portrait.side).toBe("left");

    // ArrowUp moves Orb upward
    const prevY = getOrbPrefs().positions.portrait.yFraction;
    await act(async () => {
      orb.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(getOrbPrefs().positions.portrait.yFraction).toBeLessThan(prevY);
  });

  it("shows runtime status indicators (thinking, approvals badge, reminder pulse, error tap-to-retry) and omits Orb prefs from JSON backup", async () => {
    const retrySpy = vi.fn();
    window.addEventListener("panga-assistant-retry", retrySpy);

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

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;

    // Update size via OrbSettings (M -> XL = 88px) & Left-hand mode
    const xlRadio = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) =>
      b.textContent?.includes("XL")
    )!;
    await act(async () => {
      xlRadio.click();
    });
    expect(orb.style.width).toBe("88px");

    const leftToggle = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => {
      leftToggle.click();
    });
    expect(getOrbPrefs().leftHanded).toBe(true);
    expect(getOrbPrefs().positions.portrait.side).toBe("left");

    // Reset position button
    resetOrbPosition();
    expect(getOrbPrefs().positions.portrait.yFraction).toBe(0.72);

    // Emit status events
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("panga-assistant-status", {
          detail: { thinking: true, pendingCount: 4, hasError: true },
        })
      );
      window.dispatchEvent(new CustomEvent("panga-reminder-alert", { detail: { id: "r1" } }));
    });

    expect(orb.classList.contains("pg-orb-thinking")).toBe(true);
    expect(orb.classList.contains("pg-orb-reminder-pulse")).toBe(true);
    expect(orb.querySelector(".pg-orb-badge")?.textContent).toBe("4");
    expect(orb.querySelector(".pg-orb-dot-error")).not.toBeNull();

    // Tap while error active dispatches retry
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 20, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 20, clientY: 500 }));
    });
    expect(retrySpy).toHaveBeenCalledTimes(1);

    // Verify Orb preferences are NOT included in JSON backups
    const snapshot = await exportSnapshot();
    const rawSettings = JSON.stringify(snapshot.data?.settings ?? []);
    expect(rawSettings).not.toContain(ORB_PREFS_STORAGE_KEY);
    expect(rawSettings).not.toContain("leftHanded");

    window.removeEventListener("panga-assistant-retry", retrySpy);
  });
});

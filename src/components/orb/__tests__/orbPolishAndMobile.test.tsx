import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import Orb from "../Orb";
import { computeRingArcPositions } from "../OrbRemoteRing";
import { updateOrbPrefs } from "../orbPrefs";
import OrbQuickLinksSheet from "../OrbQuickLinksSheet";
import OrbGoToSheet from "../OrbGoToSheet";
import OrbContextSheet from "../OrbContextSheet";
import MessageList from "../../assistant/MessageList";
import Composer from "../../assistant/Composer";
import UndoSnackbar from "../../assistant/UndoSnackbar";
import { resetGuestSession } from "../../../auth/session";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

function setViewport(width: number, height: number, vvHeight?: number) {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true });
  Object.defineProperty(window, "innerHeight", { value: height, configurable: true, writable: true });
  if (typeof vvHeight === "number") {
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      writable: true,
      value: {
        width,
        height: vvHeight,
        offsetTop: 0,
        offsetLeft: 0,
        scale: 1,
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
  } else {
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      writable: true,
      value: undefined,
    });
  }
  window.dispatchEvent(new Event("resize"));
}

function createPointerEvent(type: string, coords: { clientX: number; clientY: number }) {
  const Ev = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
  return new Ev(type, {
    bubbles: true,
    cancelable: true,
    clientX: coords.clientX,
    clientY: coords.clientY,
    ...(typeof PointerEvent !== "undefined" ? { pointerId: 1, pointerType: "touch" } : {}),
  } as any);
}

beforeEach(async () => {
  localStorage.clear();
  delete document.documentElement.dataset.largeControls;
  delete document.documentElement.dataset.remoteOnly;
  await resetGuestSession();
  setViewport(390, 844);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  setViewport(390, 844);
});

describe("Phase 7 polish, responsive phones (360/390/430), keyboard focus & dead CSS cleanup", () => {
  it("keeps Large-controls 64px ring buttons in bounds and well-spaced across 360px, 390px, and 430px viewports", () => {
    const widths = [
      { w: 360, h: 640 },
      { w: 390, h: 844 },
      { w: 430, h: 932 },
    ];
    for (const vp of widths) {
      for (const side of ["left", "right"] as const) {
        const cx = side === "left" ? 40 : vp.w - 40;
        for (const cy of [90, vp.h * 0.5, vp.h - 110]) {
          const pts = computeRingArcPositions({
            count: 6,
            side,
            orbCenterX: cx,
            orbCenterY: cy,
            orbDiameter: 72,
            viewportW: vp.w,
            viewportH: vp.h,
            buttonSize: 64,
          });
          expect(pts).toHaveLength(6);
          for (const pt of pts) {
            expect(pt.left).toBeGreaterThanOrEqual(8);
            expect(pt.left + 64).toBeLessThanOrEqual(vp.w - 8);
            expect(pt.top).toBeGreaterThanOrEqual(8);
            expect(pt.top + 64).toBeLessThanOrEqual(vp.h - 24);
          }
          for (let i = 0; i < pts.length; i++) {
            for (let j = i + 1; j < pts.length; j++) {
              const dist = Math.hypot(pts[i].left - pts[j].left, pts[i].top - pts[j].top);
              expect(dist).toBeGreaterThanOrEqual(70);
            }
          }
        }
      }
    }
  });

  it("docks Orb above the open keyboard (visualViewport), respects left/right handedness, and places hint clear of Orb", async () => {
    for (const w of [360, 390, 430]) {
      setViewport(w, 844, 410);
      updateOrbPrefs({
        size: "L",
        leftHanded: w === 360,
        largeControls: true,
        positions: {
          portrait: { side: w === 360 ? "left" : "right", yFraction: 0.95 },
          landscape: { side: "right", yFraction: 0.72 },
        },
      });

      host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={["/home"]}>
            <Orb />
          </MemoryRouter>
        );
      });

      const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
      const top = parseFloat(orb.style.top);
      const left = parseFloat(orb.style.left);
      expect(top + 72).toBeLessThanOrEqual(400);
      expect(left).toBeGreaterThanOrEqual(12);
      expect(left + 72).toBeLessThanOrEqual(w - 12);

      await act(async () => root!.unmount());
      host.remove();
      root = null;
    }

    // Near top edge -> hint flips below Orb instead of overlapping it
    setViewport(360, 640);
    updateOrbPrefs({
      size: "M",
      firstRunHintDismissed: false,
      positions: {
        portrait: { side: "right", yFraction: 0 },
        landscape: { side: "right", yFraction: 0 },
      },
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Orb />
        </MemoryRouter>
      );
    });
    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    const hint = document.body.querySelector<HTMLElement>(".pg-orb-hint")!;
    expect(parseFloat(hint.style.top)).toBeGreaterThanOrEqual(parseFloat(orb.style.top) + 56);
  });

  it("places Orb before remote ring in DOM focus order, cycles ring items with arrow keys, and restores focus on Escape", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Orb />
        </MemoryRouter>
      );
    });

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    orb.focus();
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });

    const ring = document.body.querySelector<HTMLElement>('[aria-label="Orb remote"]')!;
    // Orb precedes ring in document order for natural Tab traversal
    expect(Boolean(orb.compareDocumentPosition(ring) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    const firstBtn = ring.querySelector<HTMLButtonElement>(".pg-orb-ring-btn")!;
    firstBtn.focus();
    await act(async () => {
      firstBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(document.activeElement).not.toBe(firstBtn);
    expect(ring.contains(document.activeElement)).toBe(true);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.body.querySelector('[aria-label="Orb remote"]')).toBeNull();
    expect(document.activeElement).toBe(orb);
  });

  it("moves focus into Orb sheets on open and restores focus back on close", async () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Trigger";
    document.body.appendChild(trigger);
    trigger.focus();

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    for (const which of ["ql", "goto", "ctx"] as const) {
      let open = true;
      const renderSheet = async () => {
        await act(async () => {
          root!.render(
            <MemoryRouter initialEntries={["/home"]}>
              {which === "ql" && <OrbQuickLinksSheet open={open} side="right" onClose={() => { open = false; }} />}
              {which === "goto" && <OrbGoToSheet open={open} side="right" onClose={() => { open = false; }} />}
              {which === "ctx" && (
                <OrbContextSheet
                  open={open}
                  side="right"
                  onClose={() => { open = false; }}
                  onOpenChat={() => {}}
                  onOpenGoTo={() => {}}
                />
              )}
            </MemoryRouter>
          );
        });
      };

      trigger.focus();
      await renderSheet();
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
      const sheetEl = document.body.querySelector<HTMLElement>(".pg-orb-sheet");
      expect(sheetEl).not.toBeNull();
      expect(sheetEl!.contains(document.activeElement)).toBe(true);
      if (which === "goto" || which === "ctx") {
        expect(sheetEl!.classList.contains("pg-orb-sheet-half")).toBe(true);
      } else {
        expect(sheetEl!.classList.contains("pg-orb-sheet-half")).toBe(false);
      }

      open = false;
      await renderSheet();
      expect(document.activeElement).toBe(trigger);
    }

    trigger.remove();
  });

  it("exposes live regions and labels on Assistant UI and removes dead FAB/drawer CSS", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const inputRef = { current: null };
    await act(async () => {
      root!.render(
        <div>
          <MessageList
            messages={[]}
            routeKey="/home"
            failedMessages={{}}
            toolStepsByMessage={{}}
            approvals={[]}
            composing={false}
            onRetryMessage={() => {}}
            onEditFailedMessage={() => {}}
            onRegenerateFromMessage={() => {}}
            onPickSuggestion={() => {}}
            onApproveIds={() => {}}
            onDismissIds={() => {}}
          />
          <UndoSnackbar
            entry={{ id: "u1", summary: "Created 1 task", createdAt: Date.now(), undo: async () => {} }}
            onUndo={() => {}}
            onDismiss={() => {}}
          />
          <Composer
            text=""
            onChangeText={() => {}}
            composing={false}
            clarifying={null}
            onResolveClarify={() => {}}
            onDismissClarify={() => {}}
            onSubmit={(e) => e.preventDefault()}
            onStop={() => {}}
            inputRef={inputRef}
          />
        </div>
      );
    });

    const log = host.querySelector('[role="log"]');
    expect(log?.getAttribute("aria-live")).toBe("polite");
    expect(host.querySelector('button[aria-label="Dictate message"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Dismiss undo"]')).not.toBeNull();

    const indexCss = fs.readFileSync(path.resolve("src/index.css"), "utf8");
    const pangaCss = fs.readFileSync(path.resolve("src/styles/panga-ui.css"), "utf8");
    expect(indexCss).not.toContain(".ai-fab");
    expect(indexCss).not.toContain(".pg-copy-fab");
    expect(indexCss).not.toContain(".assistant-tabs");
    expect(indexCss).not.toContain(".approval-box");
    expect(pangaCss).not.toContain(".ai-panel");
    expect(pangaCss).not.toContain(".pg-orb-page-btn");
    expect(pangaCss).not.toContain(".pg-orb-rotate-btn");
    expect(pangaCss).not.toContain(".pg-orb-surrounding-btn");
    expect(pangaCss).toContain(".pg-orb-tucked-soft");
    expect(pangaCss).toContain("--color-orb-focus");
    expect(pangaCss).toContain(".pg-orb-nav-btn");
    expect(pangaCss).toContain(".pg-orb-execute-btn");
    expect(pangaCss).toContain(".thought-word-token");
    expect(pangaCss).toContain(".pg-orb-sheet-backdrop");
    expect(pangaCss).toMatch(/\.pg-orb-sheet\.pg-orb-sheet-half\s*\{[^}]*45dvh[^}]*\}/);
    expect(pangaCss).toMatch(/\.pg-orb-sheet\.pg-orb-sheet-half\s*\{[^}]*45%[^}]*\}/);
    expect(pangaCss).toMatch(/\.pg-orb-sheet-body\s*\{[^}]*min-height:\s*0;[^}]*\}/);
    expect(pangaCss).toMatch(/\.pg-orb-highlight-overlay\s*\*?\s*\{[^}]*pointer-events:\s*none;/);
    expect(pangaCss).toContain(".pg-orb-hl-box-active");
  });
});

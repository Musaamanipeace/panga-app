import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WheelTyperPanel from "../WheelTyperPanel";
import { db, getWorkspaceDbName, PangaDB } from "../../../data/db";
import { DEFAULT_WORKSPACE_ID } from "../../../data/workspaceState";
import { saveToMain } from "../../../wheel/save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const box = () => host.querySelector("textarea")!;
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

async function mouse(type: string, button: number, target: EventTarget = box()) {
  const event = new MouseEvent(type, { button, bubbles: true, cancelable: true });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}

async function scroll(target: EventTarget = box()) {
  const event = new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}

async function focusBox() {
  await act(async () => box().focus());
}

const layer = () => host.querySelector(".wt-layer")!.textContent;

describe("WheelTyperPanel", () => {
  beforeEach(async () => {
    localStorage.clear();
    if (!db.isOpen()) await db.open();
    await Promise.all([db.trainOfThought.clear(), db.notes.clear(), db.resources.clear()]);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<WheelTyperPanel slot="tab" />));
    await settle();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("types with a left click, adds a space with a right click and keeps the draft", async () => {
    await focusBox();
    await mouse("mousedown", 0);
    await mouse("mouseup", 0);
    expect(box().value.length).toBeGreaterThan(0);
    const typed = box().value;
    await mouse("mousedown", 2);
    const menu = await mouse("contextmenu", 2);
    await mouse("mouseup", 2);
    expect(menu.defaultPrevented).toBe(true);
    expect(box().value).toBe(`${typed} `);
    expect(localStorage.getItem("panga_wheel_draft_tab_guest")).toBe(box().value);
  });

  it("only turns typing on with the first click", async () => {
    await mouse("mousedown", 0);
    await mouse("mouseup", 0);
    expect(box().value).toBe("");
    expect(host.textContent).toContain("Typing on");
  });

  it("deletes on hold left and scroll, and changes layer on hold right and scroll", async () => {
    await focusBox();
    await mouse("mousedown", 1);
    await mouse("mousedown", 0);
    await scroll();
    await mouse("mouseup", 0);
    expect(box().value).toBe("");
    await mouse("mousedown", 2);
    await scroll();
    await mouse("mouseup", 2);
    expect(layer()).toBe("ABC");
    expect(box().value).toBe("");
  });

  it("captures the wheel only over the panel, and stops on Escape", async () => {
    await focusBox();
    expect((await scroll()).defaultPrevented).toBe(true);
    expect((await scroll(document.body)).defaultPrevented).toBe(false);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect((await scroll()).defaultPrevented).toBe(false);
  });

  it("releases its listeners on unmount", async () => {
    await focusBox();
    const textarea = box();
    await act(async () => root.unmount());
    const event = new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true });
    textarea.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    root = createRoot(host);
  });

  it("saves a Thought, a Note and a Clip into Main", async () => {
    await saveToMain("thought", "Habari ya leo");
    await saveToMain("note", "Habari ya leo");
    expect(await saveToMain("clip", "Habari ya leo")).toBe("saved");
    expect(await saveToMain("clip", "Habari ya leo")).toBe("duplicate");
    const main = new PangaDB(getWorkspaceDbName(DEFAULT_WORKSPACE_ID));
    await main.open();
    expect((await main.trainOfThought.toArray()).map((t) => t.text)).toEqual(["Habari ya leo"]);
    expect((await main.notes.toArray()).map((n) => n.body)).toEqual(["Habari ya leo"]);
    expect((await main.resources.toArray()).map((r) => r.body)).toEqual(["Habari ya leo"]);
    main.close();
  });

  it("slows the wheel dramatically at minimum speed, persists the setting, and keeps typing active", async () => {
    const slider = host.querySelector<HTMLInputElement>('input[aria-label="Wheel speed"]')!;
    const slowerBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Slower wheel speed"]')!;
    const fasterBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Faster wheel speed"]')!;
    expect(slider).not.toBeNull();
    expect(slowerBtn).not.toBeNull();
    expect(fasterBtn).not.toBeNull();

    await focusBox();
    expect(host.textContent).toContain("Typing on");

    // Dial speed all the way down to 1% (Ultra slow)
    const setSliderValue = async (val: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      await act(async () => {
        setter?.call(slider, val);
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };

    await setSliderValue("1");
    expect(localStorage.getItem("panga_wheel_speed_guest")).toBe("1");
    expect(host.querySelector(".wt-speed-value")?.textContent).toContain("1%");
    expect(host.querySelector(".wt-speed-value")?.textContent).toContain("Ultra slow");
    expect(host.textContent).toContain("Typing on");

    const currentChar = () => host.querySelector('[data-testid="wheel-current"]')!.textContent;
    const startChar = currentChar();

    // At speed 1% (threshold 1000px, cooldown 600ms), 9 normal 100px notches (900px) should NOT advance yet
    for (let i = 0; i < 9; i++) {
      await scroll();
    }
    expect(currentChar()).toBe(startChar);

    // 10th notch reaches 1000px and advances by 1 character
    await scroll();
    const afterFirstStep = currentChar();
    expect(afterFirstStep).not.toBe(startChar);

    // Immediate subsequent notches inside the 600ms cooldown should not advance again
    for (let i = 0; i < 12; i++) {
      await scroll();
    }
    expect(currentChar()).toBe(afterFirstStep);

    // Remounting preserves the saved wheel speed
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(<WheelTyperPanel slot="tab" />));
    await settle();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Wheel speed"]')!.value).toBe("1");

    // Dialing up to 100% steps immediately on every single small wheel event
    const sliderAfterRemount = host.querySelector<HTMLInputElement>('input[aria-label="Wheel speed"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(sliderAfterRemount, "100");
      sliderAfterRemount.dispatchEvent(new Event("input", { bubbles: true }));
      sliderAfterRemount.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await focusBox();
    const beforeFast = currentChar();
    await act(async () => {
      box().dispatchEvent(new WheelEvent("wheel", { deltaY: 10, bubbles: true, cancelable: true }));
    });
    expect(currentChar()).not.toBe(beforeFast);
  });

  it("hides the wheel speed control on touch-only devices", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("hover: none") && q.includes("pointer: coarse"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(<WheelTyperPanel slot="tab" />));
    await settle();
    expect(host.querySelector('input[aria-label="Wheel speed"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Scroll wheel left"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Scroll wheel right"]')).not.toBeNull();
  });

  it("scrolls left and right with the physical scroller icon buttons and keeps typing active", async () => {
    const leftBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Scroll wheel left"]')!;
    const rightBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Scroll wheel right"]')!;
    expect(leftBtn).not.toBeNull();
    expect(rightBtn).not.toBeNull();

    await focusBox();
    const currentChar = () => host.querySelector('[data-testid="wheel-current"]')!.textContent;
    const startChar = currentChar();

    // Clicking right moves forward one character
    await act(async () => {
      rightBtn.click();
    });
    const afterRight = currentChar();
    expect(afterRight).not.toBe(startChar);
    expect(host.textContent).toContain("Typing on");

    // Clicking left returns to the starting character
    await act(async () => {
      leftBtn.click();
    });
    expect(currentChar()).toBe(startChar);

    // Pointer press + release + click steps once (no double step)
    const Ev = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
    await act(async () => {
      rightBtn.dispatchEvent(new Ev("pointerdown", { button: 0, bubbles: true, cancelable: true }));
      rightBtn.dispatchEvent(new Ev("pointerup", { button: 0, bubbles: true, cancelable: true }));
      rightBtn.click();
    });
    expect(currentChar()).toBe(afterRight);
  });
});

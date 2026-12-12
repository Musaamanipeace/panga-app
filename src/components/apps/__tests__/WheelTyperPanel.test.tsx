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
});

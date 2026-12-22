import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetGuestSession } from "../../auth/session";
import { collectHomeTabCounts } from "../../data/homeTabCounts";
import { addThought, listThoughts } from "../../data/thoughts";
import PangaHome from "../../pages/PangaHome";
import { getModalScrollLockCountForTests } from "../../utils/modalScrollLock";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function settle(ms = 60) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
});

describe("Thoughts tab", () => {
  it("renders inline in PangaHome without modal overlay or scroll lock, shows in tab scroller, and saves new thoughts", async () => {
    await addThought("Plan weekend hike");
    await addThought("Call dentist Monday");

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Thoughts"]}>
          <Routes>
            <Route path="/home" element={<PangaHome />} />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle(120);

    expect(host.querySelector(".thought-panel-overlay")).toBeNull();
    expect(host.querySelector(".thoughts-tab-surface")).not.toBeNull();
    expect(getModalScrollLockCountForTests()).toBe(0);
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Thoughts");
    expect(host.textContent).toContain("Plan weekend hike");
    expect(host.textContent).toContain("Call dentist Monday");

    const counts = await collectHomeTabCounts();
    expect(counts.Thoughts).toBe(2);

    // Add a new thought inline
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[placeholder="What just crossed your mind?"]')!;
    const taSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      taSetter.call(textarea, "Pack trail snacks");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const addBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Add"
    )!;
    await act(async () => {
      addBtn.click();
    });
    await settle(80);
    const saved = await listThoughts();
    expect(saved.some((t) => t.text === "Pack trail snacks")).toBe(true);
  });
});

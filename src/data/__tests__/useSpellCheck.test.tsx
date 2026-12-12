import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import NotesPanel from "../../components/home/NotesPanel";
import { ConfirmDialogHost, ToastContainer } from "../../components/ui";
import { getSpellCheckEnabled, setSpellCheckEnabled } from "../accountSettings";
import { spellCheckInputProps } from "../useSpellCheck";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement | null = null;
let root: Root | null = null;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  localStorage.clear();
});

describe("spellCheckInputProps & app-wide Spellcheck toggle", () => {
  it("defaults spellCheckEnabled to false and maps props accurately", () => {
    expect(getSpellCheckEnabled()).toBe(false);
    expect(spellCheckInputProps(false)).toEqual({ spellCheck: false, autoCorrect: "off" });
    expect(spellCheckInputProps(true)).toEqual({ spellCheck: true, autoCorrect: "on" });

    setSpellCheckEnabled(true);
    expect(getSpellCheckEnabled()).toBe(true);
    setSpellCheckEnabled(false);
    expect(getSpellCheckEnabled()).toBe(false);
  });

  it("removes forced lang='en' in NotesPanel and toggles spellCheck live via the toolbar button", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter>
          <NotesPanel />
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });
    await settle();

    // Open inline section search and verify spellcheck props
    const searchBtn = host.querySelector('button[aria-label="Search Notes"]') as HTMLButtonElement;
    expect(searchBtn).not.toBeNull();
    await act(async () => {
      searchBtn.click();
    });
    await settle();
    const searchInput = host.querySelector("input.sk-inline-search-input") as HTMLInputElement;
    expect(searchInput).not.toBeNull();
    expect(searchInput.getAttribute("spellcheck")).toBe("false");

    // Open the full-screen note editor via the + button
    const newNoteBtn = document.body.querySelector('button[aria-label="Add note"]') as HTMLButtonElement;
    expect(newNoteBtn).not.toBeNull();
    await act(async () => {
      newNoteBtn.click();
    });
    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
        .find((b) => b.textContent?.trim() === "New note")
        ?.click();
    });
    await settle();

    const bodyArea = host.querySelector("textarea.notes-body-input") as HTMLTextAreaElement;
    const titleInput = host.querySelector("input.notes-title-input") as HTMLInputElement;

    expect(bodyArea).not.toBeNull();
    expect(bodyArea.getAttribute("lang")).toBeNull();
    expect(bodyArea.getAttribute("spellcheck")).toBe("false");
    expect(titleInput.getAttribute("spellcheck")).toBe("false");
    expect(bodyArea.getAttribute("autocorrect")).toBe("off");

    const toggleBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Spellcheck:")
    ) as HTMLButtonElement;
    expect(toggleBtn).toBeDefined();
    expect(toggleBtn.textContent).toContain("Spellcheck: Off");
    expect(toggleBtn.getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      toggleBtn.click();
    });
    await settle();

    expect(getSpellCheckEnabled()).toBe(true);
    expect(toggleBtn.textContent).toContain("Spellcheck: On");
    expect(toggleBtn.getAttribute("aria-pressed")).toBe("true");
    expect(bodyArea.getAttribute("spellcheck")).toBe("true");
    expect(titleInput.getAttribute("spellcheck")).toBe("true");
    expect(bodyArea.getAttribute("autocorrect")).toBe("on");
  });
});

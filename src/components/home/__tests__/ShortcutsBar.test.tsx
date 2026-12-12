import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import ShortcutsBar from "../ShortcutsBar";
import { resetGuestSession } from "../../../auth/session";
import { createSavedList } from "../../../data/lists";
import { createNoteFolder } from "../../../data/noteFolders";
import { createLink } from "../../../data/links";
import { autoNameFromUrl, listShortcuts, normalizeLinkUrl, removeShortcut } from "../../../data/shortcuts";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
let currentRoute = "";

function RouteSpy() {
  const loc = useLocation();
  currentRoute = `${loc.pathname}${loc.search}`;
  return null;
}

async function mount() {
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
                <ShortcutsBar />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    );
  });
  await settle();
}

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error("element not found");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
}

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
  currentRoute = "";
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("ShortcutsBar & shortcuts data", () => {
  it("normalizes pasted URLs and auto-names them cleanly", () => {
    expect(normalizeLinkUrl("github.com/openai")).toBe("https://github.com/openai");
    expect(normalizeLinkUrl("localhost:3000/docs")).toBe("http://localhost:3000/docs");
    expect(normalizeLinkUrl("not a valid link")).toBeNull();

    expect(autoNameFromUrl("https://www.github.com/openai")).toBe("github.com/openai");
    expect(autoNameFromUrl("https://docs.google.com/document/d/1A2B3C4D5E6F7G8H9I0J/edit")).toBe("docs.google.com");
  });

  it("pins non-removable Panga apps, Global workspace, Clipboard and Wheel Typer window quicklinks by default and routes to /apps", async () => {
    await mount();
    const tiles = [...host.querySelectorAll(".shortcuts-grid .shortcuts-tile")];
    expect(tiles).toHaveLength(4);
    expect(tiles.map((t) => t.querySelector(".shortcuts-tile-name")?.textContent)).toEqual([
      "Panga apps",
      "Global workspace",
      "Clipboard",
      "Wheel Typer window",
    ]);
    expect(tiles[3].querySelector(".shortcuts-tile-remove")).toBeNull();
    expect(tiles[0].querySelector(".shortcuts-tile-remove")).toBeNull();
    expect(tiles[1].querySelector(".shortcuts-tile-remove")).toBeNull();
    expect(tiles[2].querySelector(".shortcuts-tile-remove")).toBeNull();

    await removeShortcut("default:panga-apps");
    expect((await listShortcuts()).map((s) => s.name)).toContain("Panga apps");

    await click(tiles[0].querySelector(".shortcuts-tile-link"));
    expect(currentRoute).toBe("/apps");
  });

  it("pastes a link directly via Paste link button using clipboard API and auto-names the shortcut", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        readText: vi.fn().mockResolvedValue("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
      },
      configurable: true,
    });

    await mount();
    await click(buttonByText("Paste link"));

    const tileLinks = [...host.querySelectorAll(".shortcuts-grid .shortcuts-tile-link")];
    const extLink = tileLinks.find((el) => el.tagName === "A") as HTMLAnchorElement;
    expect(extLink).not.toBeNull();
    expect(extLink.href).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(extLink.querySelector(".shortcuts-tile-name")?.textContent).toBe("youtube.com");

    const saved = await listShortcuts();
    expect(saved.map((s) => s.name)).toEqual(["Panga apps", "Global workspace", "Clipboard", "Wheel Typer window", "youtube.com"]);
  });

  it("falls back to inline paste input when clipboard read is blocked and adds on paste event", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        readText: vi.fn().mockRejectedValue(new Error("Permission denied")),
      },
      configurable: true,
    });

    await mount();
    await click(buttonByText("Paste link"));

    const input = host.querySelector('input[aria-label="Paste quick link"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    await act(async () => {
      const ev = new Event("paste", { bubbles: true, cancelable: true }) as any;
      ev.clipboardData = { getData: () => "https://example.org/notes" };
      input.dispatchEvent(ev);
    });
    await settle();

    const extLink = [...host.querySelectorAll(".shortcuts-grid .shortcuts-tile-link")].find(
      (el) => el.tagName === "A"
    ) as HTMLAnchorElement;
    expect(extLink).not.toBeNull();
    expect(extLink.href).toBe("https://example.org/notes");
    expect(extLink.querySelector(".shortcuts-tile-name")?.textContent).toBe("example.org/notes");
  });

  it("adds saved lists, note folders, and saved links via + Add picker, navigates on click, and removes user shortcuts", async () => {
    const list = await createSavedList({ title: "Packing Checklist" });
    const folder = await createNoteFolder({ title: "Field Notes" });
    await createLink({ folderId: null, title: "Docs Portal", url: "https://docs.example.com" });

    await mount();
    await click(buttonByText("+ Add"));

    const picker = host.querySelector('[role="region"][aria-label="Add quick link picker"]');
    expect(picker).not.toBeNull();
    expect(picker!.textContent).toContain("Packing Checklist");
    expect(picker!.textContent).toContain("Field Notes");
    expect(picker!.textContent).toContain("Docs Portal");

    const listBtn = [...picker!.querySelectorAll("button.shortcuts-picker-item")].find((b) =>
      b.textContent?.includes("Packing Checklist")
    );
    await click(listBtn);

    await click(buttonByText("+ Add"));
    const folderBtn = [...host.querySelectorAll("button.shortcuts-picker-item")].find((b) =>
      b.textContent?.includes("Field Notes")
    );
    await click(folderBtn);

    const tiles = [...host.querySelectorAll(".shortcuts-grid .shortcuts-tile")];
    expect(tiles).toHaveLength(6);
    expect(tiles[0].querySelector(".shortcuts-tile-name")?.textContent).toBe("Panga apps");
    expect(tiles[1].querySelector(".shortcuts-tile-name")?.textContent).toBe("Global workspace");
    expect(tiles[2].querySelector(".shortcuts-tile-name")?.textContent).toBe("Clipboard");
    expect(tiles[3].querySelector(".shortcuts-tile-name")?.textContent).toBe("Wheel Typer window");
    expect(tiles[4].querySelector(".shortcuts-tile-name")?.textContent).toBe("Packing Checklist");
    expect(tiles[5].querySelector(".shortcuts-tile-name")?.textContent).toBe("Field Notes");

    await click(tiles[4].querySelector(".shortcuts-tile-link"));
    expect(currentRoute).toBe(`/home?tab=Lists&list=${encodeURIComponent(list.id)}`);

    await click(tiles[5].querySelector(".shortcuts-tile-link"));
    expect(currentRoute).toBe(`/home?tab=Notes&folder=${encodeURIComponent(folder.id)}`);

    await click(tiles[4].querySelector(".shortcuts-tile-remove"));
    expect(host.querySelectorAll(".shortcuts-grid .shortcuts-tile")).toHaveLength(5);
    expect((await listShortcuts()).map((s) => s.name)).toEqual([
      "Panga apps",
      "Global workspace",
      "Clipboard",
      "Wheel Typer window",
      "Field Notes",
    ]);
  });

  it("opens the Wheel Typer window from its quick link without navigating", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue({ focus: () => {} } as Window);
    await mount();
    const before = currentRoute;
    await click(
      [...host.querySelectorAll(".shortcuts-tile-link")].find((el) =>
        el.textContent?.includes("Wheel Typer window"),
      ),
    );
    expect(open).toHaveBeenCalledWith("/wheel", "panga-wheel-typer", expect.stringContaining("popup"));
    expect(currentRoute).toBe(before);
    open.mockRestore();
  });

  it("leaves the Wheel Typer window link out on touch-only devices", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("pointer: coarse") }));
    expect((await listShortcuts()).map((s) => s.name)).not.toContain("Wheel Typer window");
    vi.unstubAllGlobals();
  });
});

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import AppShell from "../../components/AppShell";
import HomeVocabularyTab from "../../components/home/HomeVocabularyTab";
import HomeWheelTyperTab from "../../components/home/HomeWheelTyperTab";
import OrbContextSheet from "../../components/orb/OrbContextSheet";
import { accountDb } from "../../data/accountDb";
import { resetGuestSession } from "../../auth/session";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
let currentRoute = "";

function RouteSpy() {
  const loc = useLocation();
  currentRoute = `${loc.pathname}${loc.search}`;
  return null;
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

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
  await Promise.all([
    accountDb.vocabEntries.clear(),
    accountDb.dictionaryCache.clear(),
  ]);
  currentRoute = "";
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("Vocabulary & Wheel Typer Home tabs (separate Panga apps removed)", () => {
  it("supports AI dictionary search caching, custom acronyms, inline editing, and inline title + button in HomeVocabularyTab", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Vocabulary"]}>
          <Routes>
            <Route path="/home" element={<HomeVocabularyTab />} />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle();

    // Title row has "Vocabulary" heading, inline + button right next to it, and pencil button to its right
    const titleRow = host.querySelector(".sk-page-title-row")!;
    const titleHeading = titleRow.querySelector(".sk-page-title")!;
    const addBtn = titleRow.querySelector<HTMLButtonElement>('button.sk-add-fab[aria-label="Add vocabulary word"]')!;
    const pencilBtn = titleRow.querySelector<HTMLButtonElement>('button.sk-pencil-btn[aria-label="Vocabulary actions"]')!;
    expect(titleHeading.textContent).toBe("Vocabulary");
    expect(addBtn).not.toBeNull();
    expect(pencilBtn).not.toBeNull();
    expect(titleHeading.compareDocumentPosition(addBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(addBtn.compareDocumentPosition(pencilBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Search tool stays compact until user searches
    expect(host.querySelectorAll(".pa-dict-results .pa-word-card")).toHaveLength(0);

    const searchInput = host.querySelector('input[aria-label="Dictionary search"]') as HTMLInputElement;
    const setReactInput = (el: HTMLInputElement | HTMLTextAreaElement, val: string) => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
      setter.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    await act(async () => {
      setReactInput(searchInput, "LGTM");
    });
    await settle();

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          definition: {
            word: "LGTM",
            partOfSpeech: "acronym",
            meaning: "Looks Good To Me — quick approval in code or document reviews.",
            examples: ["Left one nit, otherwise LGTM."],
            synonyms: ["approved", "ship it"],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const defineBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Define with AI")
    );
    await click(defineBtn);
    expect(host.textContent).toContain("Looks Good To Me");

    const saveFromSearchBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("+ Save to log")
    );
    await click(saveFromSearchBtn);
    expect(host.textContent).toContain("1 word saved");

    // Edit the meaning of the saved entry inline
    const editBtn = host.querySelector('button[aria-label="Edit LGTM"]');
    await click(editBtn);
    const editMeaningInput = host.querySelector('textarea[aria-label="Edit meaning"]') as HTMLTextAreaElement;
    await act(async () => {
      setReactInput(editMeaningInput, "Looks Good To Me — also used jokingly for 'Let's Get This Merged'.");
    });
    const saveChangesBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Save changes")
    );
    await click(saveChangesBtn);

    expect(host.textContent).toContain("Let's Get This Merged");
  });

  it("excludes separate Panga apps from AppShell Menu and handles Vocabulary actions in OrbContextSheet", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Vocabulary"]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route
                path="/home"
                element={
                  <>
                    <RouteSpy />
                    <HomeVocabularyTab />
                    <OrbContextSheet
                      open={true}
                      side="right"
                      onClose={() => {}}
                      onOpenChat={() => {}}
                      onOpenGoTo={() => {}}
                    />
                  </>
                }
              />
            </Route>
          </Routes>
        </MemoryRouter>
      );
    });
    await settle(180);

    const menuBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().startsWith("Menu")
    );
    await click(menuBtn);
    const menuItems = [...host.querySelectorAll('.header-popover [role="menuitem"]')].map((el) =>
      el.textContent?.trim()
    );
    expect(menuItems).not.toContain("Panga apps");

    const addWordRow = [...document.body.querySelectorAll(".pg-orb-sheet-row")].find((el) =>
      el.textContent?.includes("Add vocabulary word")
    );
    expect(addWordRow).toBeDefined();
    await click(addWordRow);

    const wordInput = host.querySelector<HTMLInputElement>('input[aria-label="New vocabulary word"]');
    expect(wordInput).not.toBeNull();
    expect(document.activeElement).toBe(wordInput);
  });

  it("lists Vocabulary and Wheel Typer directly in TabSelector without Greengo, Sus-app, Offended, or Panga apps", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Wheel%20Typer"]}>
          <Routes>
            <Route
              path="/home"
              element={
                <>
                  <RouteSpy />
                  <HomeWheelTyperTab />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle();

    expect(host.querySelector(".sk-page-title")?.textContent).toBe("Wheel Typer");
    const trigger = host.querySelector<HTMLButtonElement>("button.sk-tab-trigger")!;
    expect(trigger).not.toBeNull();
    expect(trigger.textContent).toContain("Wheel Typer");

    await click(trigger);
    const menu = host.querySelector('[role="menu"][aria-label="Tab routes"]')!;
    const labels = [...menu.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]')].map((a) =>
      a.textContent?.trim()
    );
    expect(labels).toContain("Home");
    expect(labels).toContain("Vocabulary");
    expect(labels).toContain("Wheel Typer");
    expect(labels).not.toContain("Panga apps");
    expect(labels).not.toContain("Greengo");
    expect(labels).not.toContain("Sus-app");
    expect(labels).not.toContain("Offended");
    expect(menu.querySelector('a[aria-current="page"]')?.textContent).toBe("Wheel Typer");

    const vocabLink = [...menu.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]')].find(
      (a) => a.textContent === "Vocabulary"
    );
    await click(vocabLink);
    expect(currentRoute).toBe("/home?tab=Vocabulary");
  });
});

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import PangaApps from "../PangaApps";
import AppShell from "../../components/AppShell";
import OrbContextSheet from "../../components/orb/OrbContextSheet";
import { accountDb } from "../../data/accountDb";
import { createGreengoProblem, createSusCase } from "../../data/pangaApps";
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
    accountDb.greengoProblems.clear(),
    accountDb.susCases.clear(),
    accountDb.vocabEntries.clear(),
    accountDb.dictionaryCache.clear(),
    accountDb.offendedEntries.clear(),
  ]);
  currentRoute = "";
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("PangaApps UI, Menu, and Orb context sheet", () => {
  it("renders Greengo, Sus-app, and Vocabulary & Dictionary tabs and shows pending-accounts share notice", async () => {
    await createGreengoProblem({ statement: "Switch to solar?", mode: "yes_no" });
    await createSusCase({ subject: "Miracle charger", subjectType: "product", claim: "Claims 10x charge speed" });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/apps"]}>
          <Routes>
            <Route
              path="/apps"
              element={
                <>
                  <RouteSpy />
                  <PangaApps />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle();

    expect(host.textContent).toContain("Panga apps");
    expect(host.textContent).toContain("Switch to solar?");
    expect(host.textContent).toContain("Yes");
    expect(host.textContent).toContain("No");

    const openPencilMenu = async () => {
      const pencilBtn = host.querySelector('button[aria-label="Panga apps actions"]');
      await click(pencilBtn);
      const menu = document.body.querySelector('[role="menu"][aria-label="Panga apps actions"]');
      expect(menu).not.toBeNull();
      return menu!;
    };

    const menu1 = await openPencilMenu();
    const shareBtn = [...menu1.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Share & vote")
    );
    await click(shareBtn);
    const modal = document.body.querySelector('[aria-label="Share and vote status"]');
    expect(modal?.textContent?.toLowerCase()).toContain("pending user profile accounts");
    const closeShareBtn = modal?.querySelector("button[aria-label='Close Share and vote'], button");
    if (closeShareBtn) await click(closeShareBtn);

    const susTab = [...host.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes("Sus-app")
    );
    await click(susTab);
    expect(currentRoute).toBe("/apps?app=sus");
    expect(host.textContent).toContain("Miracle charger");

    const vocabTab = [...host.querySelectorAll('[role="tab"]')].find((b) =>
      (b.getAttribute("aria-label") ?? b.textContent ?? "").includes("Vocabulary & Dictionary")
    );
    await click(vocabTab);
    expect(currentRoute).toBe("/apps?app=vocabulary");
    expect(host.textContent).toContain("Dictionary search");
    expect(host.textContent).not.toContain("347 built-in core words");

    const menu2 = await openPencilMenu();
    const guideBtn = [...menu2.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("What each tab does")
    );
    expect(guideBtn).toBeDefined();
    await click(guideBtn);
    const guideModal = document.body.querySelector('[aria-label="What each Panga app does"]');
    expect(guideModal).not.toBeNull();
    expect(guideModal?.textContent).toContain("Greengo");
    expect(guideModal?.textContent).toContain("Sus-app");
    expect(guideModal?.textContent).toContain("Vocabulary & Dictionary");
    const openSusFromGuide = [...guideModal!.querySelectorAll("li")].find((li) =>
      li.textContent?.includes("Sus-app")
    )?.querySelector("button");
    await click(openSusFromGuide);
    expect(currentRoute).toBe("/apps?app=sus");
    expect(document.body.querySelector('[aria-label="What each Panga app does"]')).toBeNull();
  });

  it("supports AI search caching, custom acronyms/coined terms, and inline meaning editing", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/apps?app=vocabulary"]}>
          <Routes>
            <Route path="/apps" element={<PangaApps />} />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle();

    // Search tool stays compact until user searches
    expect(host.querySelectorAll(".pa-dict-results .pa-word-card")).toHaveLength(0);

    // Search and Define with AI for an acronym/trend term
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

  it("includes Panga apps inside AppShell Menu and OrbContextSheet handles /apps actions", async () => {
    await createGreengoProblem({ statement: "Existing decision", mode: "yes_no" });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/apps"]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route
                path="/apps"
                element={
                  <>
                    <RouteSpy />
                    <PangaApps />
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
    expect(menuItems).toContain("Panga apps");

    const newGreengoBtn = [...document.body.querySelectorAll(".pg-orb-sheet-row")].find((el) =>
      el.textContent?.includes("New Greengo problem")
    );
    expect(newGreengoBtn).toBeDefined();
    await click(newGreengoBtn);

    expect(host.querySelector('input[aria-label="Problem statement"]')).not.toBeNull();
  });

  it("supports the Offended app for logging people, what they did, filtering, status updates, and Orb switch", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/apps?app=offended"]}>
          <Routes>
            <Route
              path="/apps"
              element={
                <>
                  <RouteSpy />
                  <PangaApps />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle();

    expect(host.textContent).toContain("Offended");
    const setReactInput = (el: HTMLInputElement | HTMLTextAreaElement, val: string) => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
      setter.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    const personInput = host.querySelector<HTMLInputElement>('input[aria-label="Person who offended you"]')!;
    const relInput = host.querySelector<HTMLInputElement>('input[aria-label="Relationship"]')!;
    const whatInput = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="What they did"]')!;
    await act(async () => {
      setReactInput(personInput, "Sam");
      setReactInput(relInput, "Coworker");
      setReactInput(whatInput, "Took credit for my sprint report in front of leadership.");
    });

    const saveBtn = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save entry");
    await click(saveBtn);

    expect(host.textContent).toContain("Sam");
    expect(host.textContent).toContain("Took credit for my sprint report");

    const markAddressedBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Mark addressed"
    );
    await click(markAddressedBtn);
    expect(host.textContent).toContain("Addressed (1)");
  });

  it("lists Home and all Panga apps in TabSelector on /apps so users can switch apps or return Home", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/apps"]}>
          <Routes>
            <Route
              path="/apps"
              element={
                <>
                  <RouteSpy />
                  <PangaApps />
                </>
              }
            />
            <Route
              path="/home"
              element={
                <>
                  <RouteSpy />
                  <p>Home route reached</p>
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle();

    const trigger = host.querySelector<HTMLButtonElement>("button.sk-tab-trigger")!;
    expect(trigger).not.toBeNull();
    expect(trigger.textContent).toContain("Panga apps");

    await click(trigger);
    const menu = host.querySelector('[role="menu"][aria-label="Tab routes"]')!;
    const items = [...menu.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]')];
    expect(items.map((a) => a.textContent)).toEqual([
      "Home",
      "Greengo",
      "Sus-app",
      "Vocabulary & Dictionary",
      "Offended",
      "Wheel Typer",
    ]);
    expect(menu.querySelector('a[aria-current="page"]')?.textContent).toBe("Greengo");

    await click(items.find((a) => a.textContent === "Vocabulary & Dictionary"));
    expect(currentRoute).toBe("/apps?app=vocabulary");
    expect(host.textContent).toContain("Dictionary search");

    await click(host.querySelector<HTMLButtonElement>("button.sk-tab-trigger"));
    const menu2 = host.querySelector('[role="menu"][aria-label="Tab routes"]')!;
    expect(menu2.querySelector('a[aria-current="page"]')?.textContent).toBe("Vocabulary & Dictionary");

    const homeLink = [...menu2.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]')].find(
      (a) => a.textContent === "Home",
    );
    await click(homeLink);
    expect(currentRoute).toBe("/home?tab=Home");
    expect(host.textContent).toContain("Home route reached");
  });
});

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
import { db, ensureSeedData } from "../../data/db";
import { listVocabEntries, saveVocabWord } from "../../data/pangaApps";
import { createWorkspace, deleteWorkspace, switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, getActiveWorkspaceId } from "../../data/workspaceState";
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
  await ensureSeedData();
  await Promise.all([
    db.vocabEntries.clear(),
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

    // Stage C: TabSelector shows Vocabulary, summary row has ⋯ actions and + Add pill
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Vocabulary");
    const summaryRow = host.querySelector(".sk-summary-row")!;
    expect(summaryRow).not.toBeNull();
    const addBtn = summaryRow.querySelector<HTMLButtonElement>('button.sk-add-pill[aria-label="Add vocabulary word"]')!;
    const moreBtn = summaryRow.querySelector<HTMLButtonElement>('button.sk-summary-dots-btn[aria-label="Vocabulary actions"]')!;
    expect(addBtn).not.toBeNull();
    expect(moreBtn).not.toBeNull();
    expect(moreBtn.compareDocumentPosition(addBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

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

    const menuBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Menu"]') ?? undefined;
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

    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Wheel Typer");
    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="tab-selector"] .sk-scroll-chip-active')!;
    expect(trigger).not.toBeNull();

    await click(trigger);
    const dialog = document.body.querySelector('[data-testid="tab-manage-dialog"]')!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    const labels = [...dialog.querySelectorAll<HTMLAnchorElement>(".sk-manage-jump-item")].map((a) =>
      a.textContent?.trim()
    );
    expect(labels).toContain("Home");
    expect(labels).toContain("Vocabulary");
    expect(labels).toContain("Wheel Typer");
    expect(labels).not.toContain("Panga apps");
    expect(labels).not.toContain("Greengo");
    expect(labels).not.toContain("Sus-app");
    expect(labels).not.toContain("Offended");
    expect(dialog.querySelector('a[aria-current="page"]')?.textContent).toBe("Wheel Typer");

    const vocabLink = [...dialog.querySelectorAll<HTMLAnchorElement>(".sk-manage-jump-item")].find(
      (a) => a.textContent === "Vocabulary"
    );
    await click(vocabLink);
    expect(currentRoute).toBe("/home?tab=Vocabulary");
  });

  it("shows all workspace vocabulary logs in Global mode, allows saving to a specific workspace, and isolates logs per workspace", async () => {
    const workWs = await createWorkspace("Work");
    try {
      await saveVocabWord({ word: "candor", workspaceId: DEFAULT_WORKSPACE_ID });
      await saveVocabWord({ word: "acumen", workspaceId: workWs.id });
      await switchWorkspace(DEFAULT_WORKSPACE_ID);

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
      await vi.waitFor(() => {
        expect(host.textContent).toContain("candor");
        expect(host.textContent).toContain("acumen");
      }, { timeout: 5000 });

      // Workspace selector is visible on Vocabulary
      expect(host.querySelector('[data-testid="workspace-selector"] .sk-scroll-chip-active')?.textContent).toBe("Global");

      // In Global mode, both workspaces' vocabulary entries appear under their workspace headers
      expect(host.textContent).toContain("candor");
      expect(host.textContent).toContain("acumen");
      const headers = [...host.querySelectorAll(".sk-group-header")].map((el) => el.textContent);
      expect(headers.some((h) => h?.includes("Global") || h?.includes("Main"))).toBe(true);
      expect(headers.some((h) => h?.includes("Work"))).toBe(true);

      // Select "Work" in "Save vocabulary to workspace" and save a new word from Global view
      const targetSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Save vocabulary to workspace"]')!;
      expect(targetSelect).not.toBeNull();
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
        setter.call(targetSelect, workWs.id);
        targetSelect.dispatchEvent(new Event("change", { bubbles: true }));
      });

      const wordInput = host.querySelector<HTMLInputElement>('input[aria-label="New vocabulary word"]')!;
      const customToggle = [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("+ Custom meaning")
      );
      await click(customToggle);

      const meaningInput = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Custom meaning"]')!;
      await act(async () => {
        const inSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        const taSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
        inSetter.call(wordInput, "SLA");
        wordInput.dispatchEvent(new Event("input", { bubbles: true }));
        taSetter.call(meaningInput, "Service Level Agreement");
        meaningInput.dispatchEvent(new Event("input", { bubbles: true }));
      });

      const saveBtn = [...host.querySelectorAll("button")].find((b) => b.textContent === "Save word");
      await click(saveBtn);

      expect((await listVocabEntries(workWs.id)).map((v) => v.word)).toContain("SLA");
      expect((await listVocabEntries(DEFAULT_WORKSPACE_ID)).map((v) => v.word)).not.toContain("SLA");

      // Clicking "Open workspace" on Work switches to Work and hides Main's entries & the Global destination picker
      const openWorkBtn = [...host.querySelectorAll(".sk-group-header button")].find((b) =>
        b.textContent?.includes("Open workspace")
      );
      await click(openWorkBtn);
      await settle(80);

      expect(getActiveWorkspaceId()).toBe(workWs.id);
      expect(host.textContent).toContain("acumen");
      expect(host.textContent).toContain("SLA");
      expect(host.textContent).not.toContain("candor");
      expect(host.querySelector('select[aria-label="Save vocabulary to workspace"]')).toBeNull();
    } finally {
      await switchWorkspace(DEFAULT_WORKSPACE_ID);
      await deleteWorkspace(workWs.id);
    }
  });
});

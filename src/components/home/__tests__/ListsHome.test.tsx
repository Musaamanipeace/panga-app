import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import ListsHome from "../ListsHome";
import GlobalSearch from "../../../components/GlobalSearch";
import { ConfirmDialogHost, ToastContainer } from "../../../components/ui";
import Orb from "../../../components/orb/Orb";
import { resetOverlayStateForTests } from "../../../components/orb/orbCompose";
import VoiceProvider from "../../../voice/VoiceProvider";
import { resetGuestSession } from "../../../auth/session";
import { db, switchWorkspaceDb } from "../../../data/db";
import {
  addSavedListItem,
  createSavedList,
  deleteSavedList,
  deleteSavedListItem,
  formatSavedListForCopy,
  listAllSavedListItems,
  listItemsForList,
  listSavedLists,
  renameSavedList,
  updateSavedListItem,
} from "../../../data/lists";
import { createWorkspace, switchWorkspace } from "../../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../../data/workspaceState";
import { moveItemToWorkspace } from "../../../data/workspaceMove";
import { globalSearch } from "../../../search/search";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

async function settle(ms = 60) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function type(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error("element not found");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

function createPointerEvent(typeName: string, coords: { clientX: number; clientY: number }) {
  const Ev = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
  return new Ev(typeName, {
    bubbles: true,
    cancelable: true,
    clientX: coords.clientX,
    clientY: coords.clientY,
    ...(typeof PointerEvent !== "undefined" ? { pointerId: 1, pointerType: "touch" } : {}),
  } as any);
}

beforeEach(async () => {
  localStorage.clear();
  resetOverlayStateForTests();
  await resetGuestSession();
  await switchWorkspace(DEFAULT_WORKSPACE_ID);
  await switchWorkspaceDb();
  await db.open();
  await db.lists.clear();
  await db.listItems.clear();
  Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true, writable: true });
  Object.defineProperty(window, "innerHeight", { value: 768, configurable: true, writable: true });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  resetOverlayStateForTests();
});

describe("Plain Lists tab, CRUD, search, workspace move & Orb integration", () => {
  it("supports data CRUD, Markdown copy formatting, globalSearch, and moveItemToWorkspace", async () => {
    const list = await createSavedList({ title: "Packing list" });
    const itemA = await addSavedListItem({ listId: list.id, text: "Passport" });
    const itemB = await addSavedListItem({ listId: list.id, text: "Charger" });

    expect((await listSavedLists()).map((l) => l.title)).toEqual(["Packing list"]);
    expect((await listItemsForList(list.id)).map((i) => i.text)).toEqual(["Passport", "Charger"]);
    expect(formatSavedListForCopy("Packing list", [itemB, itemA])).toBe(
      "# Packing list\n- Passport\n- Charger"
    );

    await updateSavedListItem(itemB.id, { text: "USB-C Charger" });
    await renameSavedList(list.id, "Trip Essentials");

    const hits = await globalSearch("Essentials");
    expect(hits.some((h) => h.type === "list" && h.title === "Trip Essentials" && h.subtitle === "List" && h.route === `/home?tab=Lists&list=${encodeURIComponent(list.id)}`)).toBe(true);

    const tabHits = await globalSearch("Lists");
    expect(tabHits.some((h) => h.type === "tab" && h.title === "Lists" && h.route === "/home?tab=Lists")).toBe(true);

    const itemHits = await globalSearch("Passport");
    expect(itemHits.some((h) => h.title === "Passport" && h.subtitle === "List · Trip Essentials" && h.route === `/home?tab=Lists&list=${encodeURIComponent(list.id)}`)).toBe(true);

    const targetWs = await createWorkspace("Travel");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    const moved = await moveItemToWorkspace({
      kind: "list",
      id: list.id,
      targetWorkspaceId: targetWs.id,
      sourceWorkspaceId: DEFAULT_WORKSPACE_ID,
    });
    expect(moved).toBe(true);
    expect(await listSavedLists()).toHaveLength(0);
    expect(await listAllSavedListItems()).toHaveLength(0);

    await switchWorkspace(targetWs.id);
    expect((await listSavedLists()).map((l) => l.title)).toEqual(["Trip Essentials"]);
    expect((await listItemsForList(list.id)).map((i) => i.text)).toEqual(["Passport", "USB-C Charger"]);

    await deleteSavedListItem(itemA.id);
    expect((await listItemsForList(list.id)).map((i) => i.text)).toEqual(["USB-C Charger"]);

    await deleteSavedList(list.id);
    expect(await listSavedLists()).toHaveLength(0);
    expect(await listAllSavedListItems()).toHaveLength(0);
  });

  it("renders plain lists without checkboxes and provides a working Copy button on every item and list header", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <VoiceProvider>
          <MemoryRouter initialEntries={["/home?tab=Lists"]}>
            <ListsHome />
            <ConfirmDialogHost />
            <ToastContainer />
          </MemoryRouter>
        </VoiceProvider>
      );
    });
    await settle();

    // Create a list via + button (BottomPanel)
    const newBtn = document.body.querySelector('button[aria-label="New list"]');
    await click(newBtn);
    const listTitleInput = document.body.querySelector<HTMLInputElement>('input[aria-label="New list name"]')!;
    await type(listTitleInput, "Quick Replies");
    const addListForm = listTitleInput.closest("form")!;
    await click(addListForm.querySelector('button[type="submit"]'));

    expect(host.textContent).toContain("Quick Replies");
    expect(host.textContent).not.toContain("0 items");

    // Add two items via + button (Stage B2: popup closes after saving)
    const addItemBtn = () => document.body.querySelector('button[aria-label="Add a list item"]');
    await click(addItemBtn());
    const itemInput1 = document.body.querySelector<HTMLInputElement>('input[aria-label="Add a list item"]')!;
    await type(itemInput1, "On my way!");
    await click(itemInput1.closest("form")!.querySelector('button[type="submit"]'));

    // Popup closed after save; open it again for the second item
    expect(document.body.querySelector('input[aria-label="Add a list item"]')).toBeNull();
    await click(addItemBtn());
    const itemInput2 = document.body.querySelector<HTMLInputElement>('input[aria-label="Add a list item"]')!;
    await type(itemInput2, "Call you in 5 mins");
    await click(itemInput2.closest("form")!.querySelector('button[type="submit"]'));
    expect(document.body.querySelector('input[aria-label="Add a list item"]')).toBeNull();

    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(host.querySelectorAll(".sk-card")).toHaveLength(2);
    await click(host.querySelector('button[aria-label="Back to lists"]'));
    expect(host.textContent).toContain("2 items");
    await click([...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) => b.textContent?.includes("Quick Replies")));

    const findItemCard = (matchText: string) => {
      const card = [...host.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes(matchText));
      expect(card).toBeDefined();
      return card!;
    };
    const copyViaDots = async (matchText: string) => {
      const card = findItemCard(matchText);
      await click(card.querySelector("button.sk-dots-btn"));
      await click([...document.body.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.trim() === "Copy"));
    };

    // Copy individual items via ⋯ menu (Stage C)
    await copyViaDots("On my way!");
    expect(writeText).toHaveBeenCalledWith("On my way!");

    await copyViaDots("Call you in 5 mins");
    expect(writeText).toHaveBeenCalledWith("Call you in 5 mins");

    // Add an optional title to the first item by tapping the card body (Stage C)
    await click(findItemCard("On my way!").querySelector("button.sk-card-body"));
    const titleInput = document.body.querySelector<HTMLInputElement>('[aria-label="Edit list item"] input[aria-label="List item title"]')!;
    await type(titleInput, "ETA reply");
    await click([...document.body.querySelectorAll('.sk-bottom-panel button')].find((b) => b.textContent?.trim() === "Save")!);
    expect(host.textContent).toContain("ETA reply");

    // Copying a titled item still copies ONLY its body/content, not the title
    writeText.mockClear();
    await copyViaDots("ETA reply");
    expect(writeText).toHaveBeenCalledWith("On my way!");

    // Global search matches by item title as well as body
    const titleHits = await globalSearch("ETA reply");
    expect(titleHits.some((h) => h.title === "ETA reply" && h.subtitle === "List · Quick Replies")).toBe(true);

    // Copy entire list via actions menu (titles are not carried)
    await click(host.querySelector('button[aria-label="Quick Replies actions"]'));
    const listMenu = document.body.querySelector('[role="menu"][aria-label="Quick Replies actions"]')!;
    await click([...listMenu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy"));
    expect(writeText).toHaveBeenCalledWith("# Quick Replies\n- On my way!\n- Call you in 5 mins");

    // Edit second item by tapping card body
    await click(findItemCard("Call you in 5 mins").querySelector("button.sk-card-body"));
    const editInput = document.body.querySelector<HTMLInputElement>('[aria-label="Edit list item"] input[aria-label="List item text"]')!;
    await type(editInput, "Call you shortly");
    await click([...document.body.querySelectorAll('.sk-bottom-panel button')].find((b) => b.textContent?.trim() === "Save")!);
    expect(host.textContent).toContain("Call you shortly");

    // Clear title on first item back to plain item
    await click(findItemCard("ETA reply").querySelector("button.sk-card-body"));
    const clearTitleInput = document.body.querySelector<HTMLInputElement>('[aria-label="Edit list item"] input[aria-label="List item title"]')!;
    await type(clearTitleInput, "");
    await click([...document.body.querySelectorAll('.sk-bottom-panel button')].find((b) => b.textContent?.trim() === "Save")!);
    expect(host.textContent).not.toContain("ETA reply");

    // Delete first item via CardActionMenu -> Delete (instant, no confirmation modal)
    await click(findItemCard("On my way!").querySelector("button.sk-dots-btn"));
    const deleteMenu = document.body.querySelector('[role="menu"]')!;
    await click([...deleteMenu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Delete"));
    await settle();
    expect(document.body.querySelector(".confirm-dialog")).toBeNull();
    expect(host.textContent).not.toContain("On my way!");
    expect(host.querySelectorAll(".sk-card")).toHaveLength(1);
    await click(host.querySelector('button[aria-label="Back to lists"]'));
    expect(host.textContent).toContain("1 item");
  });

  it("wires Orb 'This screen' context actions on /home?tab=Lists", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const list = await createSavedList({ title: "Commands" });
    await addSavedListItem({ listId: list.id, text: "npm test" });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <VoiceProvider>
          <MemoryRouter initialEntries={["/home?tab=Lists"]}>
            <ListsHome initialListId={list.id} />
            <Orb />
            <ConfirmDialogHost />
            <ToastContainer />
          </MemoryRouter>
        </VoiceProvider>
      );
    });
    await settle();

    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    await click(document.body.querySelector('button[aria-label="Actions for this screen"]'));

    expect(document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')).toBeNull();
    const hlOverlay = document.body.querySelector<HTMLElement>('[aria-label="This screen highlights"]')!;
    expect(hlOverlay).not.toBeNull();
    expect(hlOverlay.querySelectorAll(".pg-orb-hl-box")).toHaveLength(1);

    const total = Math.max(1, Number(hlOverlay.dataset.hlTotal || "1"));
    let found = false;
    for (let step = 0; step < total; step += 1) {
      const curLabel = hlOverlay.querySelector<HTMLElement>('[data-hl-active="true"]')?.dataset.hlLabel;
      if (curLabel === "Add a list item") {
        found = true;
        break;
      }
      if (step < total - 1) {
        await click(document.body.querySelector('[data-testid="panga-orb-forward"]'));
      }
    }
    expect(found).toBe(true);
    await click(document.body.querySelector('[data-testid="panga-orb-execute"]'));

    const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Add a list item"]')!;
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    expect(document.body.querySelector('.pg-orb-typing-strip[aria-label="Orb typing assistant"]')).toBeNull();
    const kbBtn = document.body.querySelector<HTMLButtonElement>(".pg-orb-keyboard-btn")!;
    expect(kbBtn).not.toBeNull();
    await click(kbBtn);
    expect(document.body.querySelector('.pg-orb-typing-strip[aria-label="Orb typing assistant"]')).not.toBeNull();
  });

  it("finds Lists tab and saved lists in GlobalSearch UI and navigates to /home?tab=Lists", async () => {
    const list = await createSavedList({ title: "Groceries" });
    await addSavedListItem({ listId: list.id, text: "Avocados" });

    let currentLoc = "";
    function LocSpy() {
      const l = useLocation();
      currentLoc = `${l.pathname}${l.search}`;
      return null;
    }

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <LocSpy />
          <GlobalSearch open onOpenChange={() => {}} hideTrigger />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await settle();

    const searchInput = host.querySelector<HTMLInputElement>('input[aria-label="Search across all workspaces"]')!;
    await type(searchInput, "Groceries");
    await settle(80);

    const hitBtn = [...host.querySelectorAll<HTMLButtonElement>("button.search-card")].find((b) =>
      b.textContent?.includes("Groceries")
    );
    expect(hitBtn).toBeDefined();
    await click(hitBtn);
    expect(currentLoc).toBe(`/home?tab=Lists&list=${encodeURIComponent(list.id)}`);
  });
});

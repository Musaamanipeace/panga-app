import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import ListsHome from "../ListsHome";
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
    expect(hits.some((h) => h.type === "list" && h.title === "Trip Essentials" && h.route === `/home?tab=Lists&list=${encodeURIComponent(list.id)}`)).toBe(true);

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

    // Create a list via UI
    const newBtn = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "New");
    await click(newBtn);
    const listTitleInput = host.querySelector<HTMLInputElement>('input[aria-label="New list name"]')!;
    await type(listTitleInput, "Quick Replies");
    const addListForm = listTitleInput.closest("form")!;
    await click(addListForm.querySelector('button[type="submit"]'));

    expect(host.textContent).toContain("Quick Replies");
    expect(host.textContent).toContain("0 items");

    // Add two items
    const itemInput = host.querySelector<HTMLInputElement>('input[aria-label="Add a list item"]')!;
    await type(itemInput, "On my way!");
    await click(itemInput.closest("form")!.querySelector('button[type="submit"]'));

    await type(itemInput, "Call you in 5 mins");
    await click(itemInput.closest("form")!.querySelector('button[type="submit"]'));

    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(host.textContent).toContain("2 items");

    // Copy individual item
    const itemCopyBtn = host.querySelector<HTMLButtonElement>('.pl-item-actions button[title="Copy On my way!"]');
    expect(itemCopyBtn).not.toBeNull();
    await click(itemCopyBtn);
    expect(writeText).toHaveBeenCalledWith("On my way!");

    const secondCopyBtn = host.querySelector<HTMLButtonElement>('.pl-item-actions button[title="Copy Call you in 5 mins"]');
    expect(secondCopyBtn).not.toBeNull();
    await click(secondCopyBtn);
    expect(writeText).toHaveBeenCalledWith("Call you in 5 mins");

    // Add an optional title to the first item after it has been added
    const firstRow = [...host.querySelectorAll(".pl-item-row")][0];
    const addTitleBtn = [...firstRow.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Add title")!;
    await click(addTitleBtn);
    const titleInput = host.querySelector<HTMLInputElement>('input[aria-label="List item title"]')!;
    expect(document.activeElement).toBe(titleInput);
    await type(titleInput, "ETA reply");
    await act(async () => {
      titleInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle();
    expect(host.querySelector(".pl-item-title")?.textContent).toBe("ETA reply");
    // Once titled, "Add title" button is replaced by "Edit"
    const updatedFirstRow = [...host.querySelectorAll(".pl-item-row")][0];
    expect([...updatedFirstRow.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Add title")).toBe(false);

    // Copying a titled item still copies ONLY its body/content, not the title
    writeText.mockClear();
    await click(updatedFirstRow.querySelector<HTMLButtonElement>('.pl-item-actions button[title="Copy On my way!"]'));
    expect(writeText).toHaveBeenCalledWith("On my way!");

    // Global search matches by item title as well as body
    const titleHits = await globalSearch("ETA reply");
    expect(titleHits.some((h) => h.title === "ETA reply" && h.subtitle === "List · Quick Replies")).toBe(true);

    // Copy entire list (titles are not carried)
    const listCopyBtn = host.querySelector<HTMLButtonElement>('.tl-head-actions button[title="Copy Quick Replies"]');
    expect(listCopyBtn).not.toBeNull();
    await click(listCopyBtn);
    expect(writeText).toHaveBeenCalledWith("# Quick Replies\n- On my way!\n- Call you in 5 mins");

    // Edit second item inline
    const secondRow = [...host.querySelectorAll(".pl-item-row")][1];
    const editBtn = [...secondRow.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Edit")!;
    await click(editBtn);
    const editInput = host.querySelector<HTMLInputElement>('input[aria-label="List item text"]')!;
    await type(editInput, "Call you shortly");
    await act(async () => {
      editInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await settle();
    expect(host.textContent).toContain("Call you shortly");

    // Clear title on first item back to plain item
    const firstEditBtn = [...[...host.querySelectorAll(".pl-item-row")][0].querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Edit"
    )!;
    await click(firstEditBtn);
    const clearTitleInput = host.querySelector<HTMLInputElement>('input[aria-label="List item title"]')!;
    await type(clearTitleInput, "");
    await click([...host.querySelectorAll(".pl-item-edit-actions button")].find((b) => b.textContent?.trim() === "Save")!);
    expect(host.querySelectorAll(".pl-item-title")).toHaveLength(0);

    // Delete first item via confirmation modal
    const deleteItemBtn = [...host.querySelectorAll(".pl-item-row")][0].querySelector<HTMLButtonElement>(".tl-danger")!;
    await click(deleteItemBtn);
    const confirmModal = document.body.querySelector(".confirm-dialog")!;
    const confirmDeleteBtn = [...confirmModal.querySelectorAll("button")].find((b) =>
      b.textContent?.trim() === "Yes, Delete"
    )!;
    await click(confirmDeleteBtn);
    await settle();
    expect(host.textContent).not.toContain("On my way!");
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

    const input = host.querySelector<HTMLInputElement>('input[aria-label="Add a list item"]')!;
    expect(document.activeElement).toBe(input);
    expect(document.body.querySelector('.pg-orb-typing-strip[aria-label="Orb typing assistant"]')).not.toBeNull();
  });
});

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { resetGuestSession } from "../../../auth/session";
import { db, switchWorkspaceDb } from "../../../data/db";
import { createLinkFolder, listLinkFolders } from "../../../data/linkFolders";
import { createNoteFolder, listNoteFolders } from "../../../data/noteFolders";
import { createReminderFolder, listReminderFolders } from "../../../data/reminderFolders";
import { stopReminderScheduler } from "../../../data/reminders";
import { ConfirmDialogHost, ToastContainer } from "../../ui";
import HomeLinksTab from "../HomeLinksTab";
import HomeRemindersTab from "../HomeRemindersTab";
import NotesPanel from "../NotesPanel";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function settle(ms = 50) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mountNode(node: ReactNode, initialEntry = "/home") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[initialEntry]}>
        {node}
        <ConfirmDialogHost />
        <ToastContainer />
      </MemoryRouter>
    );
  });
  await settle();
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error("Expected element to click");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle(20);
}

beforeEach(async () => {
  stopReminderScheduler();
  localStorage.clear();
  await resetGuestSession();
  await switchWorkspaceDb();
  await Promise.all([
    db.notes.clear(),
    db.noteFolders.clear(),
    db.links.clear(),
    db.linkFolders.clear(),
  ]);
});

afterEach(async () => {
  stopReminderScheduler();
  await act(async () => root?.unmount());
  host?.remove();
  host = null;
  root = null;
  vi.restoreAllMocks();
});

describe("Folder renaming across Notes, Links, and Reminders", () => {
  it("renames a note folder from the folder dots menu and from inside the opened folder", async () => {
    const folder = await createNoteFolder({ title: "Drafts" });
    await mountNode(<NotesPanel initialView="folders" />);

    expect(host!.textContent).toContain("Drafts");

    // 1) Rename via folder card ⋯ menu
    const draftsCard = [...host!.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes("Drafts"));
    await click(draftsCard?.querySelector("button.sk-dots-btn"));
    await click([...document.body.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.trim() === "Rename"));

    const renameDialog = document.body.querySelector('[role="dialog"][aria-label="Rename folder"]')!;
    expect(renameDialog).not.toBeNull();
    const input = renameDialog.querySelector<HTMLInputElement>('input[aria-label="Rename folder"]')!;
    expect(input.value).toBe("Drafts");
    await type(input, "Ideas");
    await click(renameDialog.querySelector('button[type="submit"]'));

    expect(host!.textContent).toContain("Ideas");
    expect((await listNoteFolders()).find((f) => f.id === folder.id)?.title).toBe("Ideas");

    // 2) Open the folder and rename via Notes actions -> Rename folder
    const cardBtn = [...host!.querySelectorAll(".sk-card button.sk-card-body")].find((b) =>
      b.textContent?.includes("Ideas")
    );
    await click(cardBtn);
    expect(host!.querySelector(".sk-page-title")?.textContent).toBe("Ideas");

    await click(host!.querySelector('button[aria-label="Notes actions"]'));
    const pageMenu = document.body.querySelector('[role="menu"][aria-label="Notes actions"]')!;
    await click(
      [...pageMenu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Rename folder")
    );

    const renameDialog2 = document.body.querySelector('[role="dialog"][aria-label="Rename folder"]')!;
    const input2 = renameDialog2.querySelector<HTMLInputElement>('input[aria-label="Rename folder"]')!;
    expect(input2.value).toBe("Ideas");
    await type(input2, "Archive Notes");
    await click(renameDialog2.querySelector('button[type="submit"]'));

    expect(host!.querySelector(".sk-page-title")?.textContent).toBe("Archive Notes");
    expect((await listNoteFolders()).find((f) => f.id === folder.id)?.title).toBe("Archive Notes");
  });

  it("renames a link folder from the folder dots menu and from inside the opened folder", async () => {
    const folder = await createLinkFolder({ title: "Docs" });
    await mountNode(<HomeLinksTab />);

    expect(host!.textContent).toContain("Docs");

    const docsCard = [...host!.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes("Docs"));
    await click(docsCard?.querySelector("button.sk-dots-btn"));
    await click([...document.body.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.trim() === "Rename"));

    const renameDialog = document.body.querySelector('[role="dialog"][aria-label="Rename folder"]')!;
    const input = renameDialog.querySelector<HTMLInputElement>('input[aria-label="Rename folder"]')!;
    expect(input.value).toBe("Docs");
    await type(input, "References");
    await click(renameDialog.querySelector('button[type="submit"]'));

    expect(host!.textContent).toContain("References");
    expect((await listLinkFolders()).find((f) => f.id === folder.id)?.title).toBe("References");

    // Open folder and rename via Links actions
    const cardBtn = [...host!.querySelectorAll(".sk-card button.sk-card-body")].find((b) =>
      b.textContent?.includes("References")
    );
    await click(cardBtn);
    expect(host!.querySelector(".sk-page-title")?.textContent).toBe("References");

    await click(host!.querySelector('button[aria-label="Links actions"]'));
    const pageMenu = document.body.querySelector('[role="menu"][aria-label="Links actions"]')!;
    await click([...pageMenu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Rename"));

    const renameDialog2 = document.body.querySelector('[role="dialog"][aria-label="Rename folder"]')!;
    const input2 = renameDialog2.querySelector<HTMLInputElement>('input[aria-label="Rename folder"]')!;
    await type(input2, "Bookmarks");
    await click(renameDialog2.querySelector('button[type="submit"]'));

    expect(host!.querySelector(".sk-page-title")?.textContent).toBe("Bookmarks");
    expect((await listLinkFolders()).find((f) => f.id === folder.id)?.title).toBe("Bookmarks");
  });

  it("edits a reminder folder name inline without closing the Reminder folders panel on input click or Escape", async () => {
    const folder = await createReminderFolder({ title: "Health" });
    await mountNode(<HomeRemindersTab />);

    await click(host!.querySelector('button[aria-label="Reminders actions"]'));
    const pageMenu = document.body.querySelector('[role="menu"][aria-label="Reminders actions"]')!;
    await click(
      [...pageMenu.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Folders"))
    );

    const dialog = document.body.querySelector('[role="dialog"][aria-label="Reminder folders"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Health");

    // Start rename
    const renameBtn = [...dialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Rename");
    await click(renameBtn);

    const renameInput = dialog.querySelector<HTMLInputElement>('input[aria-label="Rename folder"]')!;
    expect(renameInput).not.toBeNull();

    // Clicking inside the input must NOT trigger folder selection / close the dialog
    await click(renameInput);
    expect(document.body.querySelector('[role="dialog"][aria-label="Reminder folders"]')).not.toBeNull();

    // Pressing Escape cancels inline rename without closing the Reminder folders dialog
    await type(renameInput, "Temp name");
    await act(async () => {
      renameInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await settle();
    expect(document.body.querySelector('[role="dialog"][aria-label="Reminder folders"]')).not.toBeNull();
    expect(dialog.querySelector('input[aria-label="Rename folder"]')).toBeNull();
    expect((await listReminderFolders()).find((f) => f.id === folder.id)?.title).toBe("Health");

    // Rename again and save via Save button
    await click([...dialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Rename"));
    const renameInput2 = dialog.querySelector<HTMLInputElement>('input[aria-label="Rename folder"]')!;
    await type(renameInput2, "Wellness");
    const saveBtn = [...dialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save");
    await click(saveBtn);

    expect(dialog.textContent).toContain("Wellness");
    expect((await listReminderFolders()).find((f) => f.id === folder.id)?.title).toBe("Wellness");
  });
});

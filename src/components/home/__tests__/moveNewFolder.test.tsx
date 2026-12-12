import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { resetGuestSession } from "../../../auth/session";
import { accountDb } from "../../../data/accountDb";
import { db, ensureSeedData, switchWorkspaceDb } from "../../../data/db";
import { createLink, listAllLinks } from "../../../data/links";
import { createLinkFolder, listLinkFolders } from "../../../data/linkFolders";
import { createNote, listAllNotes } from "../../../data/notes";
import { createNoteFolder, listNoteFolders } from "../../../data/noteFolders";
import { createReminderFolder, listReminderFolders } from "../../../data/reminderFolders";
import { createReminder, listReminders, stopReminderScheduler } from "../../../data/reminders";
import { switchWorkspace } from "../../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../../data/workspaceState";
import { ConfirmDialogHost, ToastContainer } from "../../ui";
import HomeLinksTab from "../HomeLinksTab";
import HomeRemindersTab from "../HomeRemindersTab";
import NotesPanel from "../NotesPanel";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function settle(ms = 55) {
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

async function unmountNode() {
  if (root) {
    await act(async () => root!.unmount());
  }
  host?.remove();
  root = null;
  host = null;
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error("Expected clickable element");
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
  await settle(25);
}

function findButton(container: ParentNode, label: string, exact = true): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => {
    const t = b.textContent?.replace(/\s+/g, " ").trim() ?? "";
    return exact ? t === label : t.includes(label);
  });
}

async function createFolderViaMoveDialog(dialog: Element, title: string) {
  const input = dialog.querySelector<HTMLInputElement>('input[aria-label="New folder name"]')!;
  expect(input).not.toBeNull();
  await type(input, title);
  const submitBtn = findButton(dialog, "Create & move")!;
  expect(submitBtn).not.toBeUndefined();
  expect(submitBtn.disabled).toBe(false);
  await click(submitBtn);
}

describe("Instant new folder on move & folder moves across Notes, Links, and Reminders", () => {
  beforeEach(async () => {
    stopReminderScheduler();
    localStorage.clear();
    sessionStorage.clear();
    await resetGuestSession();
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    await ensureSeedData();
    await Promise.all([
      db.notes.clear(),
      db.noteFolders.clear(),
      db.links.clear(),
      db.linkFolders.clear(),
      accountDb.reminders.clear(),
      accountDb.reminderFolders.clear(),
    ]);
  });

  afterEach(async () => {
    stopReminderScheduler();
    await unmountNode();
    vi.restoreAllMocks();
  });

  it("NotesPanel: creates a new folder immediately when moving a note (0 initial folders) and syncs open editor draft", async () => {
    const note = await createNote({ folderId: null, title: "Roadmap", body: "Q4 goals" });

    await mountNode(<NotesPanel />);
    const card = [...host!.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes("Roadmap"))!;
    await click(card.querySelector('button[title="Move"]'));

    const moveDlg = document.body.querySelector('[role="dialog"][aria-label="Move note"]')!;
    expect(moveDlg).not.toBeNull();
    await createFolderViaMoveDialog(moveDlg, "Strategy");

    const noteFolders = await listNoteFolders();
    expect(noteFolders.map((f) => f.title)).toEqual(["Strategy"]);
    expect((await listAllNotes()).find((n) => n.id === note.id)?.folderId).toBe(noteFolders[0].id);
    expect(document.body.querySelector('[role="dialog"][aria-label="Move note"]')).toBeNull();

    // Open the note editor and move into another freshly created folder from Note actions -> Move
    await click(host!.querySelector(".sk-card button.sk-card-body"));
    await click(host!.querySelector('button[aria-label="Note actions"]'));
    const editorMenu = document.body.querySelector('[role="menu"][aria-label="Note actions"]')!;
    await click(findButton(editorMenu, "Move"));

    const moveDlg2 = document.body.querySelector('[role="dialog"][aria-label="Move note"]')!;
    await createFolderViaMoveDialog(moveDlg2, "Archive");

    const updatedFolders = await listNoteFolders();
    const archiveFolder = updatedFolders.find((f) => f.title === "Archive")!;
    expect(archiveFolder).toBeDefined();
    expect((await listAllNotes()).find((n) => n.id === note.id)?.folderId).toBe(archiveFolder.id);
    const select = host!.querySelector<HTMLSelectElement>('select[aria-label="Note folder"]')!;
    expect(select.value).toBe(archiveFolder.id);
  });

  it("NotesPanel: supports bulk Move with 0 existing folders and moves folders with cycle protection + instant new parent", async () => {
    await createNote({ folderId: null, title: "Alpha", body: "One" });
    await createNote({ folderId: null, title: "Beta", body: "Two" });

    await mountNode(<NotesPanel />);
    await click(host!.querySelector('button[aria-label="Notes actions"]'));
    await click(findButton(document.body.querySelector('[role="menu"]')!, "Select"));

    const bar = document.body.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButton(bar, "Select all"));
    const moveBtn = findButton(bar, "Move");
    expect(moveBtn).toBeDefined();
    await click(moveBtn);

    const bulkDlg = document.body.querySelector('[role="dialog"][aria-label="Move 2 notes"]')!;
    await createFolderViaMoveDialog(bulkDlg, "Inbox");

    const createdFolder = (await listNoteFolders()).find((f) => f.title === "Inbox")!;
    expect(createdFolder).toBeDefined();
    expect((await listAllNotes()).every((n) => n.folderId === createdFolder.id)).toBe(true);

    // Folder move: Parent -> Child must exclude Parent & Child as targets, and allow creating a new parent folder
    const parent = await createNoteFolder({ title: "ParentFolder" });
    await createNoteFolder({ title: "ChildFolder", parentFolderId: parent.id });
    await unmountNode();

    await mountNode(<NotesPanel initialView="folders" />);
    const parentCard = [...host!.querySelectorAll(".sk-card")].find((c) =>
      c.textContent?.includes("ParentFolder")
    )!;
    await click(parentCard.querySelector('button[title="Move"]'));

    const moveFolderDlg = document.body.querySelector(
      '[role="dialog"][aria-label="Move folder \\"ParentFolder\\""]'
    )!;
    expect(moveFolderDlg.textContent).not.toContain("ParentFolderMove");
    expect(moveFolderDlg.textContent).not.toContain("ChildFolder");
    expect(moveFolderDlg.textContent).toContain("Inbox");

    await createFolderViaMoveDialog(moveFolderDlg, "Cabinet");
    const foldersNow = await listNoteFolders();
    const cabinet = foldersNow.find((f) => f.title === "Cabinet")!;
    expect(cabinet).toBeDefined();
    expect(foldersNow.find((f) => f.id === parent.id)?.parentFolderId).toBe(cabinet.id);
  });

  it("HomeLinksTab: creates new folders immediately on single Move, bulk Move (0 initial folders), and folder Move with cycle guard", async () => {
    const link1 = await createLink({ folderId: null, title: "MDN", url: "https://developer.mozilla.org" });
    await createLink({ folderId: null, title: "WebDev", url: "https://web.dev" });

    await mountNode(<HomeLinksTab initialView="all" />);
    const mdnCard = [...host!.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes("MDN"))!;
    await click(mdnCard.querySelector('button[title="Move"]'));

    const moveLinkDlg = document.body.querySelector('[role="dialog"][aria-label="Move link"]')!;
    await createFolderViaMoveDialog(moveLinkDlg, "Docs");

    const docsFolder = (await listLinkFolders()).find((f) => f.title === "Docs")!;
    expect(docsFolder).toBeDefined();
    expect((await listAllLinks()).find((l) => l.id === link1.id)?.folderId).toBe(docsFolder.id);

    // Bulk move with multiple links -> Create & move into a fresh folder
    await click(host!.querySelector('button[aria-label="Links actions"]'));
    await click(findButton(document.body.querySelector('[role="menu"]')!, "Select"));
    const bar = document.body.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButton(bar, "Select all"));
    await click(findButton(bar, "Move"));
    const bulkDlg = document.body.querySelector('[role="dialog"][aria-label="Move 2 links"]')!;
    await createFolderViaMoveDialog(bulkDlg, "Reading");
    const readingFolder = (await listLinkFolders()).find((f) => f.title === "Reading")!;
    expect((await listAllLinks()).every((l) => l.folderId === readingFolder.id)).toBe(true);

    // Folder move excludes self & descendants and allows immediate Create & move
    const branch = await createLinkFolder({ title: "BranchRoot" });
    await createLinkFolder({ title: "NestedLeaf", parentFolderId: branch.id });
    await unmountNode();

    await mountNode(<HomeLinksTab />);
    const branchCard = [...host!.querySelectorAll(".sk-card")].find((c) =>
      c.textContent?.includes("BranchRoot")
    )!;
    await click(branchCard.querySelector('button[title="Move"]'));

    const moveFolderDlg = document.body.querySelector(
      '[role="dialog"][aria-label="Move folder \\"BranchRoot\\""]'
    )!;
    expect(moveFolderDlg.textContent).not.toContain("NestedLeaf");
    expect(moveFolderDlg.textContent).toContain("Docs");
    await createFolderViaMoveDialog(moveFolderDlg, "Libraries");

    const updated = await listLinkFolders();
    const libraries = updated.find((f) => f.title === "Libraries")!;
    expect(libraries).toBeDefined();
    expect(updated.find((f) => f.id === branch.id)?.parentFolderId).toBe(libraries.id);
  });

  it("HomeRemindersTab: creates new folders immediately on single Move, bulk Move, and folder Move inside Reminder folders", async () => {
    const nowMs = Date.now();
    const r1 = await createReminder({
      message: "Pay rent",
      triggerAt: nowMs,
      timed: false,
      linkedEntityType: null,
      linkedEntityId: null,
    });
    await createReminder({
      message: "Submit report",
      triggerAt: nowMs,
      timed: false,
      linkedEntityType: null,
      linkedEntityId: null,
    });

    await mountNode(<HomeRemindersTab />);
    const rentCard = [...host!.querySelectorAll(".sk-card")].find((c) =>
      c.textContent?.includes("Pay rent")
    )!;
    await click(rentCard.querySelector('button[title="Move"]'));

    const moveDlg = document.body.querySelector('[role="dialog"][aria-label="Move reminder"]')!;
    await createFolderViaMoveDialog(moveDlg, "Bills");

    const billsFolder = (await listReminderFolders()).find((f) => f.title === "Bills")!;
    expect(billsFolder).toBeDefined();
    expect((await listReminders()).find((r) => r.id === r1.id)?.folderId).toBe(billsFolder.id);

    // Bulk move reminders -> Create & move
    await click(host!.querySelector('button[aria-label="Reminders actions"]'));
    await click(findButton(document.body.querySelector('[role="menu"]')!, "Select"));
    const bar = document.body.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButton(bar, "Select all"));
    await click(findButton(bar, "Move"));
    const bulkDlg = document.body.querySelector('[role="dialog"][aria-label="Move 2 reminders"]')!;
    await createFolderViaMoveDialog(bulkDlg, "Priority");

    const priorityFolder = (await listReminderFolders()).find((f) => f.title === "Priority")!;
    expect((await listReminders()).every((r) => r.folderId === priorityFolder.id)).toBe(true);

    // Reminder folder move from FolderTree inside Reminder folders panel (with cycle guard + restore)
    const errParent = await createReminderFolder({ title: "ErrandsParent" });
    await createReminderFolder({ title: "ErrandsChild", parentFolderId: errParent.id });
    await unmountNode();

    await mountNode(<HomeRemindersTab />);
    await click(host!.querySelector('button[aria-label="Reminders actions"]'));
    await click(findButton(document.body.querySelector('[role="menu"]')!, "Folders", false));

    const foldersDialog = document.body.querySelector('[role="dialog"][aria-label="Reminder folders"]')!;
    const errandsTile = [...foldersDialog.querySelectorAll(".folder-card")].find((t) =>
      t.textContent?.includes("ErrandsParent")
    )!;
    await click(findButton(errandsTile, "Move"));

    // Reminder folders dialog closes cleanly while Move folder panel is active
    expect(document.body.querySelector('[role="dialog"][aria-label="Reminder folders"]')).toBeNull();
    const moveFolderDlg = document.body.querySelector(
      '[role="dialog"][aria-label="Move folder \\"ErrandsParent\\""]'
    )!;
    expect(moveFolderDlg).not.toBeNull();
    expect(moveFolderDlg.textContent).not.toContain("ErrandsChild");
    expect(moveFolderDlg.textContent).toContain("Move to Bills");

    await createFolderViaMoveDialog(moveFolderDlg, "LifeAdmin");
    const allRemFolders = await listReminderFolders();
    const lifeAdmin = allRemFolders.find((f) => f.title === "LifeAdmin")!;
    expect(lifeAdmin).toBeDefined();
    expect(allRemFolders.find((f) => f.id === errParent.id)?.parentFolderId).toBe(lifeAdmin.id);
    // And Reminder folders panel reopens cleanly
    expect(document.body.querySelector('[role="dialog"][aria-label="Reminder folders"]')).not.toBeNull();
  });
});

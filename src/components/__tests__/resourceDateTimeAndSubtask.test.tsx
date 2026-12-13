import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetGuestSession } from "../../auth/session";
import { addClip, listClips } from "../../data/clips";
import { db, ensureSeedData, switchWorkspaceDb } from "../../data/db";
import { createLink } from "../../data/links";
import { addSavedListItem, createSavedList } from "../../data/lists";
import { createMediaFromFile } from "../../data/media";
import { createNote } from "../../data/notes";
import { createTask } from "../../data/tasks";
import { switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../data/workspaceState";
import { formatDateTime } from "../../utils/formatDateTime";
import ClipboardPanel from "../home/ClipboardPanel";
import HomeLinksTab from "../home/HomeLinksTab";
import HomeMediaTab from "../home/HomeMediaTab";
import HomeRemindersTab from "../home/HomeRemindersTab";
import ListsHome from "../home/ListsHome";
import NotesPanel from "../home/NotesPanel";
import TaskListsHome from "../home/TaskListsHome";
import ResourceLinkPickerModal from "../ResourceLinkPickerModal";
import HomeVocabularyTab from "../home/HomeVocabularyTab";
import { ConfirmDialogHost, ToastContainer } from "../ui";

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

describe("Add button portal fix, inline Add subtask icon, and resource date/time ordering & display", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await resetGuestSession();
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    await ensureSeedData();
    await Promise.all([
      db.tasks.clear(),
      db.taskLists.clear(),
      db.notes.clear(),
      db.noteFolders.clear(),
      db.links.clear(),
      db.linkFolders.clear(),
      db.lists.clear(),
      db.listItems.clear(),
      db.resources.clear(),
      db.mediaItems.clear(),
      db.mediaBlobs.clear(),
    ]);
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:test-url" });
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => {} });
    }
  });

  afterEach(async () => {
    await unmountNode();
    vi.restoreAllMocks();
  });

  it("renders inline + add button next to the page title (left of pencil, outside TabSelector), portals BulkActionBar, and keeps non-transform animation fill", async () => {
    const indexCss = fs.readFileSync(path.resolve("src/index.css"), "utf8");
    expect(indexCss).toContain("animation: slideUp 0.35s ease backwards;");
    expect(indexCss).not.toContain("animation: slideUp 0.35s ease both;");
    expect(indexCss).toContain("animation: slideUp 0.3s ease backwards;");
    expect(indexCss).not.toContain("animation: slideUp 0.3s ease both;");

    await mountNode(<ListsHome />, "/home?tab=Lists");
    const titleRow = host!.querySelector(".sk-page-title-row")!;
    const heading = titleRow.querySelector(".sk-page-title")!;
    const addBtn = titleRow.querySelector<HTMLButtonElement>('button.sk-add-fab[aria-label="New list"]');
    const pencilBtn = titleRow.querySelector<HTMLButtonElement>("button.sk-pencil-btn");
    expect(addBtn).not.toBeNull();
    expect(pencilBtn).not.toBeNull();
    // Directly beside the page title (not inside .sk-section-row / TabSelector), and to the left of the pencil button
    expect(host!.querySelector(".sk-section-row button.sk-add-fab")).toBeNull();
    expect(heading.compareDocumentPosition(addBtn!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(addBtn!.compareDocumentPosition(pencilBtn!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Clicking the inline + button opens the New list panel
    await click(addBtn);
    expect(document.body.querySelector('[role="dialog"][aria-label="New list"]')).not.toBeNull();
    await click(document.body.querySelector('button[aria-label="Close New list"]'));

    // Enter select mode -> BulkActionBar is still portaled to document.body and inline + button hides
    await createSavedList({ title: "Errands" });
    await unmountNode();
    await mountNode(<ListsHome />, "/home?tab=Lists");
    await click(host!.querySelector('button[aria-label="Lists actions"]'));
    const selectItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find(
      (b) => b.textContent?.trim() === "Select"
    );
    await click(selectItem);
    const bulkBar = document.body.querySelector('[role="region"][aria-label="Bulk selection actions"]');
    expect(bulkBar).not.toBeNull();
    expect(bulkBar!.parentElement).toBe(document.body);
    expect(host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')).toBeNull();
    expect(host!.querySelector("button.sk-add-fab")).toBeNull();

    // HomeVocabularyTab puts its + button inline next to "Vocabulary" in .sk-page-title-row
    await unmountNode();
    await mountNode(<HomeVocabularyTab />, "/home?tab=Vocabulary");
    const vocabTitleRow = host!.querySelector(".sk-page-title-row");
    expect(vocabTitleRow).not.toBeNull();
    expect(vocabTitleRow!.querySelector(".sk-page-title")?.textContent).toBe("Vocabulary");
    expect(vocabTitleRow!.querySelector('button.sk-add-fab[aria-label="Add vocabulary word"]')).not.toBeNull();

    // HomeRemindersTab openAddNonce opens panel once on increment (0 -> 1) and stays closed on rerender
    await unmountNode();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=TaskFlow&view=reminders"]}>
          <HomeRemindersTab openAddNonce={0} />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await settle();
    expect(document.body.querySelector('[role="dialog"][aria-label="Add a reminder"]')).toBeNull();
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=TaskFlow&view=reminders"]}>
          <HomeRemindersTab openAddNonce={1} />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await settle();
    expect(document.body.querySelector('[role="dialog"][aria-label="Add a reminder"]')).not.toBeNull();
    await click(document.body.querySelector('button[aria-label="Close Add a reminder"]'));
    expect(document.body.querySelector('[role="dialog"][aria-label="Add a reminder"]')).toBeNull();
    // Rerender with same nonce -> must NOT reopen
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=TaskFlow&view=reminders"]}>
          <HomeRemindersTab openAddNonce={1} />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await settle();
    expect(document.body.querySelector('[role="dialog"][aria-label="Add a reminder"]')).toBeNull();
  });

  it("renders inline Add subtask icon on every task card across Tasks, Calendar, and Priority views without duplicating it in the overflow menu", async () => {
    const now = new Date();
    const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0).getTime();
    await createTask({ listId: null, title: "Ship release", dueDate: todayMs, priority: "high" });

    // 1. Tasks view
    await mountNode(<TaskListsHome />, "/home?tab=TaskFlow");
    const taskCard = [...host!.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes("Ship release"))!;
    const inlineSubtaskBtn = taskCard.querySelector<HTMLButtonElement>('button[title="Add subtask"]');
    expect(inlineSubtaskBtn).not.toBeNull();
    expect(inlineSubtaskBtn!.getAttribute("aria-label")).toBe("Add subtask to Ship release");
    expect(inlineSubtaskBtn!.querySelector("svg")).not.toBeNull();

    // 3-dot overflow menu must NOT duplicate "Add subtask" (ui-no-redundancy)
    await click(taskCard.querySelector("button.sk-dots-btn"));
    const overflowMenu = document.body.querySelector('[role="menu"]')!;
    const overflowLabels = [...overflowMenu.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(overflowLabels).not.toContain("Add subtask");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    // Clicking the inline Add subtask icon opens the Subtask BottomPanel
    await click(inlineSubtaskBtn);
    expect(document.body.querySelector('[role="dialog"][aria-label=\'Subtask for "Ship release"\']')).not.toBeNull();
    await click(document.body.querySelector('button[aria-label=\'Close Subtask for "Ship release"\']'));

    // 2. Calendar view
    await unmountNode();
    await mountNode(<TaskListsHome initialView="calendar" />, "/home?tab=TaskFlow&view=calendar");
    const calCard = [...host!.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes("Ship release"))!;
    expect(calCard.querySelector('button[title="Add subtask"]')).not.toBeNull();

    // 3. Priority view
    await unmountNode();
    await mountNode(<TaskListsHome initialView="priority" />, "/home?tab=TaskFlow&view=priority");
    const prioCard = [...host!.querySelectorAll(".sk-card")].find((c) => c.textContent?.includes("Ship release"))!;
    expect(prioCard.querySelector('button[title="Add subtask"]')).not.toBeNull();
  });

  it("arranges resources newest-first by date & time and displays formatted date & time across Notes, Links, Lists, Clipboard, Media, Tasks, and Link Picker", async () => {
    const olderTs = new Date(2026, 10, 5, 9, 15, 0).getTime();
    const newerTs = new Date(2026, 11, 10, 16, 40, 0).getTime();
    const olderLabel = formatDateTime(olderTs);
    const newerLabel = formatDateTime(newerTs);

    const pangaUiCss = fs.readFileSync(path.resolve("src/styles/panga-ui.css"), "utf8");
    expect(pangaUiCss).toMatch(/\.sk-meta-date\s*\{[^}]*color:\s*#52c484;/);
    expect(pangaUiCss).toMatch(/:root\[data-theme="dark"\]\s+\.sk-meta-date\s*\{[^}]*color:\s*#bbf7d0;/);

    // Seed Notes
    const noteOld = await createNote({ folderId: null, title: "Old Note", body: "Earlier" });
    const noteNew = await createNote({ folderId: null, title: "New Note", body: "Latest" });
    await db.notes.update(noteOld.id, { createdAt: olderTs, updatedAt: olderTs });
    await db.notes.update(noteNew.id, { createdAt: newerTs, updatedAt: newerTs });

    await mountNode(<NotesPanel />, "/home?tab=Notes");
    const noteTitles = [...host!.querySelectorAll(".sk-card .sk-card-title")].map((el) => el.textContent?.trim());
    expect(noteTitles).toEqual(["New Note", "Old Note"]);
    expect([...host!.querySelectorAll(".sk-meta-date")].map((el) => el.textContent?.trim())).toEqual([
      newerLabel,
      olderLabel,
    ]);
    await unmountNode();

    // Seed Links
    const linkOld = await createLink({ folderId: null, title: "Old Link", url: "https://old.example.com" });
    const linkNew = await createLink({ folderId: null, title: "New Link", url: "https://new.example.com" });
    await db.links.update(linkOld.id, { createdAt: olderTs, updatedAt: olderTs });
    await db.links.update(linkNew.id, { createdAt: newerTs, updatedAt: newerTs });

    await mountNode(<HomeLinksTab initialView="all" />, "/home?tab=Links");
    const linkTitles = [...host!.querySelectorAll(".sk-card .sk-card-title")].map((el) => el.textContent?.trim());
    expect(linkTitles).toEqual(["New Link", "Old Link"]);
    expect([...host!.querySelectorAll(".sk-meta-date")].map((el) => el.textContent?.trim())).toEqual([
      newerLabel,
      olderLabel,
    ]);
    await unmountNode();

    // Seed Lists & List Items
    const listOld = await createSavedList({ title: "Old List" });
    const listNew = await createSavedList({ title: "New List" });
    await db.lists.update(listOld.id, { createdAt: olderTs, updatedAt: olderTs });
    await db.lists.update(listNew.id, { createdAt: newerTs, updatedAt: newerTs });
    const itemOld = await addSavedListItem({ listId: listNew.id, text: "First item" });
    const itemNew = await addSavedListItem({ listId: listNew.id, text: "Second item" });
    await db.listItems.update(itemOld.id, { createdAt: olderTs, updatedAt: olderTs });
    await db.listItems.update(itemNew.id, { createdAt: newerTs, updatedAt: newerTs });

    await mountNode(<ListsHome />, "/home?tab=Lists");
    const listTitles = [...host!.querySelectorAll(".sk-card .sk-card-title")].map((el) => el.textContent?.trim());
    expect(listTitles).toEqual(["New List", "Old List"]);
    expect([...host!.querySelectorAll(".sk-meta-date")].map((el) => el.textContent?.trim())).toEqual([
      newerLabel,
      olderLabel,
    ]);
    await unmountNode();

    await mountNode(<ListsHome initialListId={listNew.id} />, `/home?tab=Lists&list=${listNew.id}`);
    const itemTitles = [...host!.querySelectorAll(".sk-card .sk-card-title")].map((el) => el.textContent?.trim());
    expect(itemTitles).toEqual(["Second item", "First item"]);
    expect([...host!.querySelectorAll(".sk-meta-date")].map((el) => el.textContent?.trim())).toEqual([
      newerLabel,
      olderLabel,
    ]);
    await unmountNode();

    // Seed Clipboard
    await addClip("Old clip body", { title: "Old Clip" });
    await addClip("New clip body", { title: "New Clip" });
    const allClips = await listClips();
    const clipOld = allClips.find((c) => c.title === "Old Clip")!;
    const clipNew = allClips.find((c) => c.title === "New Clip")!;
    await db.resources.update(clipOld.id, { createdAt: olderTs, updatedAt: olderTs });
    await db.resources.update(clipNew.id, { createdAt: newerTs, updatedAt: newerTs });

    await mountNode(<ClipboardPanel />, "/home?tab=Clipboard");
    const clipTitles = [...host!.querySelectorAll(".sk-card .sk-card-title")].map((el) => el.textContent?.trim());
    expect(clipTitles).toEqual(["New Clip", "Old Clip"]);
    expect([...host!.querySelectorAll(".sk-meta-date")].map((el) => el.textContent?.trim())).toEqual([
      newerLabel,
      olderLabel,
    ]);
    await unmountNode();

    // Seed Media
    const mediaOld = await createMediaFromFile(new File(["old"], "old.txt", { type: "text/plain" }), { title: "Old File" });
    const mediaNew = await createMediaFromFile(new File(["new"], "new.txt", { type: "text/plain" }), { title: "New File" });
    await db.mediaItems.update(mediaOld.id, { createdAt: olderTs, updatedAt: olderTs });
    await db.mediaItems.update(mediaNew.id, { createdAt: newerTs, updatedAt: newerTs });

    await mountNode(<HomeMediaTab />, "/home?tab=Media");
    const mediaTitles = [...host!.querySelectorAll(".sk-card .sk-card-title")].map((el) => el.textContent?.trim());
    expect(mediaTitles).toEqual(["New File", "Old File"]);
    expect([...host!.querySelectorAll(".sk-meta-date")].map((el) => el.textContent?.trim())).toEqual([
      newerLabel,
      olderLabel,
    ]);
    await unmountNode();

    // Seed Tasks
    const taskOld = await createTask({ listId: null, title: "Old Task" });
    const taskNew = await createTask({ listId: null, title: "New Task" });
    await db.tasks.update(taskOld.id, { createdAt: olderTs, updatedAt: olderTs });
    await db.tasks.update(taskNew.id, { createdAt: newerTs, updatedAt: newerTs });

    await mountNode(<TaskListsHome />, "/home?tab=TaskFlow");
    const taskTitles = [...host!.querySelectorAll(".sk-card .sk-card-title")].map((el) => el.textContent?.trim());
    expect(taskTitles).toEqual(["New Task", "Old Task"]);
    expect([...host!.querySelectorAll(".sk-meta-date")].map((el) => el.textContent?.trim())).toEqual([
      newerLabel,
      olderLabel,
    ]);
    await unmountNode();

    // ResourceLinkPickerModal orders Notes newest-first and displays date/time metadata in .sk-meta-date
    await mountNode(
      <ResourceLinkPickerModal open onInsert={() => {}} onClose={() => {}} />,
      "/home?tab=Notes"
    );
    const notesFilter = [...document.body.querySelectorAll<HTMLButtonElement>(".ref-picker-modal button")].find(
      (b) => b.textContent?.trim() === "Notes"
    )!;
    await click(notesFilter);
    const pickerTitles = [...document.body.querySelectorAll(".ref-picker-item-title")].map((el) =>
      el.textContent?.trim()
    );
    expect(pickerTitles).toEqual(["New Note", "Old Note"]);
    expect(
      [...document.body.querySelectorAll(".ref-picker-modal .sk-meta-date")].map((el) => el.textContent?.trim())
    ).toEqual([newerLabel, olderLabel]);
  });
});

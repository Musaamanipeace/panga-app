import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { resetGuestSession } from "../../auth/session";
import { accountDb } from "../../data/accountDb";
import { db, ensureSeedData, switchWorkspaceDb } from "../../data/db";
import { addClip, listClips } from "../../data/clips";
import { createLink, listAllLinks } from "../../data/links";
import { createLinkFolder } from "../../data/linkFolders";
import { addSavedListItem, createSavedList, listItemsForList, listSavedLists } from "../../data/lists";
import { createMediaFromFile, listMediaItems } from "../../data/media";
import { createNote, listAllNotes } from "../../data/notes";
import { createNoteFolder } from "../../data/noteFolders";
import { createOffendedEntry, listOffendedEntries, saveVocabWord, listVocabEntries } from "../../data/pangaApps";
import { createReminder, listReminders, stopReminderScheduler } from "../../data/reminders";
import { createTaskList, listTaskLists } from "../../data/taskLists";
import { addSubtask, createTask, listAllTasks, toggleTaskCompleted } from "../../data/tasks";
import { moveItemsToWorkspace } from "../../data/workspaceMove";
import { createWorkspace, switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../data/workspaceState";
import { MoveMultipleWorkspacesModal } from "../MoveToWorkspaceButton";
import ClipboardPanel from "../home/ClipboardPanel";
import HomeLinksTab from "../home/HomeLinksTab";
import HomeMediaTab from "../home/HomeMediaTab";
import HomeRemindersTab from "../home/HomeRemindersTab";
import HomeTrackRecordTab from "../home/HomeTrackRecordTab";
import ListsHome from "../home/ListsHome";
import NotesPanel from "../home/NotesPanel";
import TaskListsHome from "../home/TaskListsHome";
import OffendedPanel from "../apps/OffendedPanel";
import VocabDictionaryPanel from "../apps/VocabDictionaryPanel";
import { ConfirmDialogHost, ToastContainer } from "../ui";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function settle(ms = 55) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mount(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={["/home?tab=TaskFlow"]}>
        {node}
        <ConfirmDialogHost />
        <ToastContainer />
      </MemoryRouter>
    );
  });
  await settle();
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error("Expected clickable element");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

function findButtonByText(container: ParentNode, label: string, exact = true): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => {
    const t = b.textContent?.replace(/\s+/g, " ").trim() ?? "";
    return exact ? t === label : t.includes(label);
  });
}

async function openPencilAction(pencilAriaLabel: string, actionLabel: string, exact = true) {
  await click(host!.querySelector(`button[aria-label="${pencilAriaLabel}"]`));
  const menu = document.body.querySelector('[role="menu"]');
  if (!menu) throw new Error(`Pencil menu "${pencilAriaLabel}" did not open`);
  await click(findButtonByText(menu, actionLabel, exact));
}

async function confirmDialog(confirmLabel = "Delete all") {
  const dlg = document.body.querySelector(".confirm-dialog");
  if (!dlg) throw new Error("Expected confirm dialog");
  await click(findButtonByText(dlg, confirmLabel));
}

describe("Multi-select across TaskFlow, Reminders, and all management tabs", () => {
  beforeEach(async () => {
    stopReminderScheduler();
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
      accountDb.reminders.clear(),
      accountDb.vocabEntries.clear(),
      accountDb.offendedEntries.clear(),
    ]);
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:test-url" });
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => {} });
    }
  });

  afterEach(async () => {
    stopReminderScheduler();
    const strayClose = document.body.querySelector<HTMLButtonElement>('.confirm-dialog button[aria-label="Close dialog"]');
    if (strayClose) {
      await act(async () => {
        strayClose.click();
      });
    }
    if (root) {
      await act(async () => root!.unmount());
    }
    host?.remove();
    root = null;
    host = null;
    vi.restoreAllMocks();
  });

  it("batch-moves items across workspaces (skipping same-workspace items) and supports Undo in MoveMultipleWorkspacesModal", async () => {
    const wsB = await createWorkspace("Work");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    const noteMain = await createNote({ folderId: null, title: "Main note", body: "From main" });

    await switchWorkspace(wsB.id);
    const noteWork = await createNote({ folderId: null, title: "Work note", body: "Already in work" });
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    const directRes = await moveItemsToWorkspace({
      kind: "note",
      items: [
        { id: noteMain.id, sourceWorkspaceId: DEFAULT_WORKSPACE_ID },
        { id: noteWork.id, sourceWorkspaceId: wsB.id },
      ],
      targetWorkspaceId: wsB.id,
    });
    expect(directRes.moved).toHaveLength(1);
    expect(directRes.moved[0].id).toBe(noteMain.id);
    expect(directRes.skipped).toBe(1);

    // Move back cleanly to prepare modal test
    await moveItemsToWorkspace({
      kind: "note",
      items: [{ id: noteMain.id, sourceWorkspaceId: wsB.id }],
      targetWorkspaceId: DEFAULT_WORKSPACE_ID,
    });

    const onMoved = vi.fn();
    await mount(
      <MoveMultipleWorkspacesModal
        open
        kind="note"
        items={[
          { id: noteMain.id, sourceWorkspaceId: DEFAULT_WORKSPACE_ID },
          { id: noteWork.id, sourceWorkspaceId: wsB.id },
        ]}
        itemTypeLabel="notes"
        onMoved={onMoved}
        onClose={() => {}}
      />
    );

    const workOption = findButtonByText(document.body, "Work", false);
    await click(workOption);
    expect(onMoved).toHaveBeenCalledWith(wsB.id, 1);
    expect(document.body.textContent).toContain("Moved 1 item to Work (1 skipped)");

    const undoBtn = findButtonByText(document.body, "Undo");
    await click(undoBtn);
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    expect((await listAllNotes()).some((n) => n.id === noteMain.id)).toBe(true);
  });

  it("TaskListsHome: mass archives & restores lists, and inside TaskTree bulk sets priority, moves between lists, and deletes with subtask dedup", async () => {
    const listA = await createTaskList({ title: "Alpha" });
    const listB = await createTaskList({ title: "Beta" });
    const parent = await createTask({ listId: listA.id, title: "Parent job" });
    await addSubtask(parent.id, "Child step");
    const taskSolo = await createTask({ listId: listA.id, title: "Solo task" });

    await mount(<TaskListsHome initialListId={listA.id} />);

    // Enter select mode inside Alpha via Pencil menu
    await openPencilAction("Actions for Alpha", "Select");
    expect(host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')).not.toBeNull();
    // AddFab should stay hidden during select mode
    expect(host!.querySelector('button[aria-label="Add a task"]')).toBeNull();

    // Select both solo task and parent+subtask via Select all -> parent+subtask deduplicates delete cleanly
    const bar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(bar, "Select all"));
    expect(bar.textContent).toContain("3 selected");

    // Change priority via More -> Set priority
    await click(findButtonByText(bar, "More"));
    await click(findButtonByText(document.body, "Set priority"));
    const prioPanel = document.body.querySelector('[role="dialog"][aria-label="Priority for 3 tasks"]')!;
    await click(findButtonByText(prioPanel, "High"));
    const updatedTasks = await listAllTasks();
    expect(updatedTasks.every((t) => t.priority === "high")).toBe(true);

    // Move only Solo task to Beta
    await openPencilAction("Actions for Alpha", "Select");
    const soloBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    const soloCheckbox = host!.querySelector('input[aria-label="Select Solo task"]') as HTMLInputElement;
    await click(soloCheckbox);
    await click(findButtonByText(soloBar, "Move"));
    const movePanel = document.body.querySelector('[role="dialog"][aria-label="Move 1 selected"]')!;
    await click(findButtonByText(movePanel, "Beta", false));
    const afterMove = await listAllTasks();
    expect(afterMove.find((t) => t.id === taskSolo.id)?.listId).toBe(listB.id);

    // Delete remaining parent + child cleanly
    await openPencilAction("Actions for Alpha", "Select");
    const bar2 = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(bar2, "Select all"));
    await click(findButtonByText(bar2, "Delete"));
    await confirmDialog("Yes, Delete");
    const afterDelete = await listAllTasks();
    expect(afterDelete.some((t) => t.id === parent.id)).toBe(false);
    expect(afterDelete.map((t) => t.title)).toEqual(["Solo task"]);

    // Navigate back to Lists overview -> select all lists -> Archive -> view Archived -> Restore all
    await click(host!.querySelector("button.sk-back-btn"));
    await openPencilAction("TaskFlow actions", "Select");
    const listBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(listBar, "Select all"));
    await click(findButtonByText(listBar, "Archive"));
    expect((await listTaskLists()).length).toBe(0);

    await openPencilAction("TaskFlow actions", "Archived", false);
    await openPencilAction("TaskFlow actions", "Select");
    const archBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(archBar, "Select all"));
    await click(findButtonByText(archBar, "Restore"));
    expect((await listTaskLists()).length).toBe(2);
  });

  it("HomeRemindersTab: mass completes with combined Undo and warns when mass deleting repeating reminders", async () => {
    const nowMs = Date.now();
    await createReminder({
      message: "Call dentist",
      triggerAt: nowMs,
      timed: false,
      linkedEntityType: null,
      linkedEntityId: null,
    });
    await createReminder({
      message: "Take vitamins",
      triggerAt: nowMs,
      timed: false,
      recurrence: { freq: "daily", interval: 1, anchorAt: nowMs },
      linkedEntityType: null,
      linkedEntityId: null,
    });

    await mount(<HomeRemindersTab />);
    await openPencilAction("Reminders actions", "Select");
    const bar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(bar, "Select all"));
    await click(findButtonByText(bar, "More"));
    await click(findButtonByText(document.body, "Mark done"));

    // Undo restores the deleted non-repeating reminder too
    expect(document.body.textContent).toContain("Done: 2 reminders");
    await click(findButtonByText(document.body, "Undo"));
    expect((await listReminders()).some((r) => r.message === "Call dentist")).toBe(true);

    // Mass delete including a repeating reminder shows repeating series warning
    await openPencilAction("Reminders actions", "Select");
    const bar2 = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(bar2, "Select all"));
    await click(findButtonByText(bar2, "Delete"));
    const dlg = document.body.querySelector(".confirm-dialog")!;
    expect(dlg.textContent).toContain("future repeats");
    await click(findButtonByText(dlg, "Yes, Delete"));
    expect(await listReminders()).toHaveLength(0);
  });

  it("ListsHome: batch moves items between saved lists and batch deletes saved lists", async () => {
    const list1 = await createSavedList({ title: "Groceries" });
    const list2 = await createSavedList({ title: "Hardware" });
    await addSavedListItem({ listId: list1.id, text: "Screwdriver" });
    await addSavedListItem({ listId: list1.id, text: "Apples" });

    await mount(<ListsHome initialListId={list1.id} />);
    await openPencilAction("Groceries actions", "Select");
    await click(host!.querySelector('input[aria-label="Select Screwdriver"]'));
    const bar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(bar, "Move"));
    const moveDialog = document.body.querySelector('[role="dialog"][aria-label="Move 1 item to list"]')!;
    await click(findButtonByText(moveDialog, "Hardware"));

    expect((await listItemsForList(list2.id)).map((i) => i.text)).toEqual(["Screwdriver"]);
    expect((await listItemsForList(list1.id)).map((i) => i.text)).toEqual(["Apples"]);

    await click(host!.querySelector('button[aria-label="Back to lists"]'));
    await openPencilAction("Lists actions", "Select");
    const overviewBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(overviewBar, "Select all"));
    await click(findButtonByText(overviewBar, "Delete"));
    await confirmDialog("Yes, Delete");
    expect(await listSavedLists()).toHaveLength(0);
  });

  it("HomeLinksTab & NotesPanel: batch moves items to folders and deletes folders/items cleanly", async () => {
    const linkFolder = await createLinkFolder({ title: "Docs" });
    const linkA = await createLink({ folderId: null, title: "Vite Docs", url: "https://vite.dev" });
    await createLink({ folderId: null, title: "React Docs", url: "https://react.dev" });

    await mount(<HomeLinksTab initialView="all" />);
    await openPencilAction("Links actions", "Select");
    await click(host!.querySelector('input[aria-label="Select Vite Docs"]'));
    const linkBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(linkBar, "Move"));
    const linkMoveDlg = document.body.querySelector('[role="dialog"][aria-label="Move 1 link"]')!;
    await click(findButtonByText(linkMoveDlg, "Docs"));
    expect((await listAllLinks()).find((l) => l.id === linkA.id)?.folderId).toBe(linkFolder.id);

    await openPencilAction("Links actions", "Select");
    const linkBar2 = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(linkBar2, "Select all"));
    await click(findButtonByText(linkBar2, "Delete"));
    await confirmDialog("Yes, Delete");
    expect(await listAllLinks()).toHaveLength(0);

    await act(async () => root?.unmount());
    host?.remove();

    const noteFolder = await createNoteFolder({ title: "Ideas" });
    const noteA = await createNote({ folderId: null, title: "Draft 1", body: "Hello" });
    await mount(<NotesPanel />);
    // Switch bottom bar to Notes
    await click(findButtonByText(host!, "Notes"));
    await openPencilAction("Notes actions", "Select");
    await click(host!.querySelector('input[aria-label="Select note Draft 1"]'));
    const noteBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(noteBar, "Move"));
    const noteMoveDlg = document.body.querySelector('[role="dialog"][aria-label="Move 1 note"]')!;
    await click(findButtonByText(noteMoveDlg, "Ideas"));
    expect((await listAllNotes()).find((n) => n.id === noteA.id)?.folderId).toBe(noteFolder.id);

    await openPencilAction("Notes actions", "Select");
    const noteBar2 = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(noteBar2, "Select all"));
    await click(findButtonByText(noteBar2, "Delete"));
    await confirmDialog("Yes, Delete");
    expect(await listAllNotes()).toHaveLength(0);
  });

  it("ClipboardPanel, HomeMediaTab, HomeTrackRecordTab: batch manage, convert, reopen, and delete", async () => {
    await addClip("Follow up with design team");
    await addClip("Order standing desk");
    await mount(<ClipboardPanel />);
    await openPencilAction("Clipboard actions", "Select");
    const clipBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(clipBar, "Select all"));
    await click(findButtonByText(clipBar, "Save as tasks"));
    expect((await listAllTasks()).length).toBe(2);

    await openPencilAction("Clipboard actions", "Select");
    const clipBar2 = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(clipBar2, "Select all"));
    await click(findButtonByText(clipBar2, "Delete"));
    await confirmDialog("Delete all");
    expect(await listClips()).toHaveLength(0);

    await act(async () => root?.unmount());
    host?.remove();

    // Media batch delete
    await createMediaFromFile(new File(["one"], "one.txt", { type: "text/plain" }));
    await createMediaFromFile(new File(["two"], "two.txt", { type: "text/plain" }));
    await mount(<HomeMediaTab />);
    await openPencilAction("Media actions", "Select");
    const mediaBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(mediaBar, "Select all"));
    await click(findButtonByText(mediaBar, "Delete"));
    await confirmDialog("Delete all");
    expect(await listMediaItems()).toHaveLength(0);

    await act(async () => root?.unmount());
    host?.remove();

    // Track record batch reopen on Completed tab
    const trList = await createTaskList({ title: "Track" });
    const done1 = await createTask({ listId: trList.id, title: "Done A" });
    await toggleTaskCompleted(done1.id);
    await mount(<HomeTrackRecordTab />);
    await click(findButtonByText(host!, "Completed"));
    await openPencilAction("Track record options", "Select");
    const trBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(trBar, "Select all"));
    await click(findButtonByText(trBar, "Reopen"));
    expect((await listAllTasks()).find((t) => t.id === done1.id)?.completed).toBe(false);
  });

  it("VocabDictionaryPanel & OffendedPanel support batch selection", async () => {
    await saveVocabWord({ word: "ephemeral", meaning: "lasting for a very short time" });
    await saveVocabWord({ word: "lucid", meaning: "expressed clearly; easy to understand" });
    const vocabEntries = await listVocabEntries();

    await mount(<VocabDictionaryPanel entries={vocabEntries} />);
    await click(findButtonByText(host!, "Select"));
    const vBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(vBar, "Select all"));
    await click(findButtonByText(vBar, "Delete"));
    await confirmDialog("Delete all");
    expect(await listVocabEntries()).toHaveLength(0);

    await act(async () => root?.unmount());
    host?.remove();

    await createOffendedEntry({ person: "Alex", whatHappened: "Interrupted meeting" });
    await createOffendedEntry({ person: "Jordan", whatHappened: "Late again" });
    const offended = await listOffendedEntries();

    await mount(
      <OffendedPanel entries={offended} selectedId={offended[0].id} onSelectEntry={() => {}} />
    );
    await click(findButtonByText(host!, "Select"));
    const oBar = host!.querySelector('[role="region"][aria-label="Bulk selection actions"]')!;
    await click(findButtonByText(oBar, "Select all"));
    await click(findButtonByText(oBar, "Addressed"));
    expect((await listOffendedEntries()).every((e) => e.status === "addressed")).toBe(true);
  });
});

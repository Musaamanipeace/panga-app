import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import Orb from "../Orb";
import OrbSettings from "../OrbSettings";
import { getOrbPrefs } from "../orbPrefs";
import NotesPanel from "../../home/NotesPanel";
import TaskListsHome from "../../home/TaskListsHome";
import ClipboardPanel from "../../home/ClipboardPanel";
import ThoughtEditorSheet from "../../ThoughtEditorSheet";
import { ConfirmDialogHost, ToastContainer } from "../../ui";
import { resetGuestSession } from "../../../auth/session";
import { db, switchWorkspaceDb } from "../../../data/db";
import { createTask, listAllTasks } from "../../../data/tasks";
import { createTaskList } from "../../../data/taskLists";
import { listAllNotes } from "../../../data/notes";
import { addClip } from "../../../data/clips";
import HomeRemindersTab from "../../home/HomeRemindersTab";
import HomeLinksTab from "../../home/HomeLinksTab";
import fs from "node:fs";
import path from "node:path";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

function createPointerEvent(type: string, coords: { clientX: number; clientY: number }) {
  const Ev = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
  return new Ev(type, {
    bubbles: true,
    cancelable: true,
    clientX: coords.clientX,
    clientY: coords.clientY,
    ...(typeof PointerEvent !== "undefined" ? { pointerId: 1, pointerType: "touch" } : {}),
  } as any);
}

async function openOrbThisScreen() {
  const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
  await act(async () => {
    orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
    orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
  });
  const btn = document.body.querySelector<HTMLButtonElement>('button[aria-label="Actions for this screen"]')!;
  await act(async () => {
    btn.click();
  });
}

beforeEach(async () => {
  localStorage.clear();
  delete document.documentElement.dataset.largeControls;
  delete document.documentElement.dataset.remoteOnly;
  await resetGuestSession();
  await switchWorkspaceDb();
  await db.open();
  await db.settings.clear();
  await db.tasks.clear();
  await db.taskLists.clear();
  await db.notes.clear();
  await db.resources.clear();
  Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
  Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  delete document.documentElement.dataset.largeControls;
  delete document.documentElement.dataset.remoteOnly;
});

describe("Phase 5: This screen context actions, Large controls, Remote-only mode & Orb hint", () => {
  it("shows dismissible first-run Orb hint once and persists dismissal", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Orb />
        </MemoryRouter>
      );
    });

    const hint = document.body.querySelector('[aria-label="Orb hint"]');
    expect(hint).not.toBeNull();
    expect(hint!.textContent).toContain("Tap for remote");

    const gotIt = document.body.querySelector<HTMLButtonElement>('button[aria-label="Dismiss Orb hint"]')!;
    await act(async () => {
      gotIt.click();
    });
    expect(document.body.querySelector('[aria-label="Orb hint"]')).toBeNull();
    expect(getOrbPrefs().firstRunHintDismissed).toBe(true);

    // Remount -> stays dismissed
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Orb />
        </MemoryRouter>
      );
    });
    expect(document.body.querySelector('[aria-label="Orb hint"]')).toBeNull();
  });

  it("toggles Large controls and Remote-only mode (with explanation confirmation) in Settings", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/settings"]}>
          <OrbSettings />
          <Orb />
          <ConfirmDialogHost />
          <ToastContainer />
        </MemoryRouter>
      );
    });

    const checkboxes = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    const largeCtrlCb = checkboxes.find((cb) =>
      cb.parentElement?.textContent?.includes("Large controls")
    )!;
    const remoteOnlyCb = checkboxes.find((cb) =>
      cb.parentElement?.textContent?.includes("Remote-only mode")
    )!;

    await act(async () => {
      largeCtrlCb.click();
    });
    expect(getOrbPrefs().largeControls).toBe(true);
    expect(document.documentElement.dataset.largeControls).toBe("true");

    // Enabling Remote-only shows first-use explanation confirm modal
    await act(async () => {
      remoteOnlyCb.click();
    });
    const dialog = document.body.querySelector(".confirm-dialog")!;
    expect(dialog.textContent).toContain("Remote-only mode hides the bottom tab bar");
    const enableBtn = [...dialog.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Enable Remote-only mode")
    )!;
    await act(async () => {
      enableBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(getOrbPrefs().remoteOnlyMode).toBe(true);
    expect(document.documentElement.dataset.remoteOnly).toBe("true");

    // Turning Remote-only off clears immediately
    await act(async () => {
      remoteOnlyCb.click();
    });
    expect(getOrbPrefs().remoteOnlyMode).toBe(false);
    expect(document.documentElement.dataset.remoteOnly).toBeUndefined();
  });

  it("wires Notes and Tasks 'This screen' actions to existing handlers", async () => {
    const list = await createTaskList({ title: "Today" });
    await createTask({ listId: list.id, title: "Call dentist" });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <TaskListsHome initialListId={list.id} />
          <Orb />
          <ConfirmDialogHost />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    await openOrbThisScreen();
    const sheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(sheet.textContent).toContain("Add task");
    expect(sheet.textContent).toContain("Tick next task");

    const tickBtn = [...sheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Tick next task")
    )!;
    await act(async () => {
      tickBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const updatedTasks = await listAllTasks();
    expect(updatedTasks[0].completed).toBe(true);

    // Switch to Notes route and open This screen
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <NotesPanel />
          <Orb />
          <ConfirmDialogHost />
          <ToastContainer />
        </MemoryRouter>
      );
    });

    await openOrbThisScreen();
    const notesSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(notesSheet.textContent).toContain("New note");
    expect(notesSheet.textContent).toContain("Read aloud");
    expect(notesSheet.textContent).toContain("Proofread");
    expect(notesSheet.textContent).toContain("Delete note");
  });

  it("wires Clipboard and ThoughtEditorSheet 'This screen' actions", async () => {
    await addClip("Clipped meeting agenda");

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Clipboard"]}>
          <ClipboardPanel />
          <Orb />
          <ConfirmDialogHost />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    await openOrbThisScreen();
    const clipSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    const saveNoteBtn = [...clipSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Save latest as note")
    )!;
    await act(async () => {
      saveNoteBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    const notes = await listAllNotes();
    expect(notes.some((n) => n.body === "Clipped meeting agenda")).toBe(true);

    // ThoughtEditorSheet active -> prioritizes Dictate, Word back, Word forward
    await act(async () => root!.unmount());
    root = createRoot(host);
    const thought = {
      id: "t1",
      text: "Hello brave world",
      status: "inbox" as const,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      workspaceId: "default",
    };
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <ThoughtEditorSheet
            open
            thought={thought as any}
            initialCaretOffset={17}
            onSave={async () => {}}
            onClose={() => {}}
          />
          <Orb />
          <ConfirmDialogHost />
          <ToastContainer />
        </MemoryRouter>
      );
    });

    await openOrbThisScreen();
    const editorSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(editorSheet.textContent).toContain("Dictate");
    expect(editorSheet.textContent).toContain("Word back");
    expect(editorSheet.textContent).toContain("Word forward");

    const wbBtn = [...editorSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Word back")
    )!;
    await act(async () => {
      wbBtn.click();
    });
    const ta = document.body.querySelector<HTMLTextAreaElement>(".thought-editor-textarea")!;
    expect(ta.selectionStart).toBeLessThan(17);
  });

  it("wires Reminders and Links 'This screen' actions and defines Large controls CSS tokens for 390px viewports", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Reminders"]}>
          <HomeRemindersTab />
          <Orb />
          <ConfirmDialogHost />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    await openOrbThisScreen();
    const remSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    const addRemBtn = [...remSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add reminder")
    )!;
    await act(async () => {
      addRemBtn.click();
    });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Add a reminder");

    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Links"]}>
          <HomeLinksTab />
          <Orb />
          <ConfirmDialogHost />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    await openOrbThisScreen();
    const linksSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    const addLinkBtn = [...linksSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add link")
    )!;
    await act(async () => {
      addLinkBtn.click();
    });
    expect(host.querySelector("#link-url")).not.toBeNull();

    const uiCss = fs.readFileSync(path.resolve(process.cwd(), "src/styles/panga-ui.css"), "utf8");
    expect(uiCss).toContain(':root[data-large-controls="true"]');
    expect(uiCss).toContain("--tap-min: 52px;");
    expect(uiCss).toContain("--tap-min-primary: 56px;");
    expect(uiCss).toContain("--orb-ring-btn-size: 64px;");
    expect(uiCss).toContain(':root[data-remote-only="true"] nav.pg-chips');
  });
});

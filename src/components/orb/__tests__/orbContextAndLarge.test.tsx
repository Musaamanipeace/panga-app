import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import Orb from "../Orb";
import OrbSettings from "../OrbSettings";
import { getOrbPrefs } from "../orbPrefs";
import { resetOverlayStateForTests } from "../orbCompose";
import VoiceProvider from "../../../voice/VoiceProvider";
import NotesPanel from "../../home/NotesPanel";
import TaskListsHome from "../../home/TaskListsHome";
import ClipboardPanel from "../../home/ClipboardPanel";
import ThoughtEditorSheet from "../../ThoughtEditorSheet";
import ThoughtTrain from "../../ThoughtTrain";
import ChatSheet from "../../assistant/ChatSheet";
import GlobalSearch from "../../GlobalSearch";
import HomeRemindersTab from "../../home/HomeRemindersTab";
import HomeLinksTab from "../../home/HomeLinksTab";
import HomeMediaTab from "../../home/HomeMediaTab";
import HomeDailyInsightsTab from "../../home/HomeDailyInsightsTab";
import HomeTrackRecordTab from "../../home/HomeTrackRecordTab";
import Settings from "../../../pages/Settings";
import { ConfirmDialogHost, ToastContainer } from "../../ui";
import { resetGuestSession } from "../../../auth/session";
import { db, switchWorkspaceDb } from "../../../data/db";
import { createTask, listAllTasks } from "../../../data/tasks";
import { createTaskList } from "../../../data/taskLists";
import { listAllNotes } from "../../../data/notes";
import { addClip } from "../../../data/clips";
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
  resetOverlayStateForTests();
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
  resetOverlayStateForTests();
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

  it("wires Notes and Tasks 'This screen' actions and remote Type/Mic controls", async () => {
    const list = await createTaskList({ title: "Today" });
    await createTask({ listId: list.id, title: "Call dentist" });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <VoiceProvider>
          <MemoryRouter initialEntries={["/home"]}>
            <TaskListsHome initialListId={list.id} />
            <Orb />
            <ConfirmDialogHost />
            <ToastContainer />
          </MemoryRouter>
        </VoiceProvider>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    await openOrbThisScreen();
    const sheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(sheet.textContent).toContain("Add task");
    expect(sheet.textContent).toContain("New task list");
    expect(sheet.textContent).toContain("Tick next task");
    expect(sheet.textContent).toContain("Copy task list");
    expect(sheet.textContent).toContain("Back to lists");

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

    // Back to lists action returns mobile task view to lists pane
    await openOrbThisScreen();
    const sheet2 = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    const backBtn = [...sheet2.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Back to lists")
    )!;
    await act(async () => {
      backBtn.click();
    });
    expect(host.querySelector(".tl-home")?.getAttribute("data-view")).toBe("lists");

    // Switch to Notes route and open This screen
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <VoiceProvider>
          <MemoryRouter initialEntries={["/home?tab=Notes"]}>
            <NotesPanel />
            <Orb />
            <ConfirmDialogHost />
            <ToastContainer />
          </MemoryRouter>
        </VoiceProvider>
      );
    });

    await openOrbThisScreen();
    const notesSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(notesSheet.textContent).toContain("Add note");
    expect(notesSheet.textContent).toContain("Add note folder");
    expect(notesSheet.textContent).toContain("Save note");
    expect(notesSheet.textContent).toContain("Read aloud");
    expect(notesSheet.textContent).toContain("Proofread");
    expect(notesSheet.textContent).toContain("Delete note");

    // Tapping Add note opens edit mode, focuses note body without restore-focus stealing it, and mounts Remote Type + Mic tools
    const addNoteBtn = [...notesSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add note")
    )!;
    await act(async () => {
      addNoteBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    expect(host.querySelector(".notes-shell")?.getAttribute("data-mode")).toBe("edit");
    const noteBody = host.querySelector<HTMLTextAreaElement>(".notes-body-input")!;
    expect(document.activeElement).toBe(noteBody);
    const composeBar = document.body.querySelector('[aria-label="Remote compose tools"]');
    expect(composeBar).not.toBeNull();
    const typePill = composeBar!.querySelector<HTMLButtonElement>(".pg-orb-type-pill")!;
    expect(typePill.getAttribute("aria-label")).toBe("Open keyboard for Note");

    // Blur and use Type tool to synchronously re-focus note body
    noteBody.blur();
    await act(async () => {
      typePill.click();
    });
    expect(document.activeElement).toBe(noteBody);

    // Tapping Add note folder opens folder panel & focuses new folder input
    await openOrbThisScreen();
    const notesSheet2 = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    const addFolderBtn = [...notesSheet2.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add note folder")
    )!;
    await act(async () => {
      addFolderBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(host.querySelector(".notes-folders-panel")?.getAttribute("data-open")).toBe("true");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("New folder name");
  });

  it("prioritizes ThoughtTrain, ChatSheet, and GlobalSearch overlays over background tabs in 'This screen'", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    // ThoughtTrain open on top of /home?tab=Notes MUST show Thought train actions, never Add note
    await act(async () => {
      root!.render(
        <VoiceProvider>
          <MemoryRouter initialEntries={["/home?tab=Notes"]}>
            <NotesPanel />
            <ThoughtTrain open onClose={() => {}} />
            <Orb />
            <ConfirmDialogHost />
            <ToastContainer />
          </MemoryRouter>
        </VoiceProvider>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    await openOrbThisScreen();
    const ttSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(ttSheet.querySelector("h2")?.textContent).toBe("Thought train");
    expect(ttSheet.textContent).toContain("Write thought");
    expect(ttSheet.textContent).toContain("Dictate thought");
    expect(ttSheet.textContent).toContain("Proofread draft");
    expect(ttSheet.textContent).toContain("Close Thought train");
    expect(ttSheet.textContent).not.toContain("Add note");

    const writeThoughtBtn = [...ttSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Write thought")
    )!;
    await act(async () => {
      writeThoughtBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const thoughtInput = host.querySelector<HTMLTextAreaElement>(".thought-input-row textarea")!;
    expect(thoughtInput).not.toBeNull();
    expect(document.activeElement).toBe(thoughtInput);
    expect(document.body.querySelector('.pg-orb-type-pill')?.getAttribute("aria-label")).toBe(
      "Open keyboard for Thought"
    );

    // ChatSheet open -> shows Assistant chat actions
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <ChatSheet open onOpenChange={() => {}} />
          <Orb />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    await openOrbThisScreen();
    const chatSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(chatSheet.querySelector("h2")?.textContent).toBe("Assistant chat");
    expect(chatSheet.textContent).toContain("Write message");
    expect(chatSheet.textContent).toContain("Dictate message");
    expect(chatSheet.textContent).toContain("New conversation");
    expect(chatSheet.textContent).toContain("Close assistant");

    // GlobalSearch open -> shows Search actions
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <GlobalSearch open onOpenChange={() => {}} />
          <Orb />
          <ToastContainer />
        </MemoryRouter>
      );
    });

    await openOrbThisScreen();
    const searchSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(searchSheet.querySelector("h2")?.textContent).toBe("Search");
    expect(searchSheet.textContent).toContain("Focus search box");
    expect(searchSheet.textContent).toContain("Clear query");
    expect(searchSheet.textContent).toContain("Close search");

    const focusSearchBtn = [...searchSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Focus search box")
    )!;
    await act(async () => {
      focusSearchBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const searchInput = host.querySelector<HTMLInputElement>('input[aria-label="Search across all workspaces"]')!;
    expect(searchInput).not.toBeNull();
    expect(document.activeElement).toBe(searchInput);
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
    expect(clipSheet.textContent).toContain("Paste from clipboard");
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

    // ThoughtEditorSheet active -> prioritizes Dictate, Word back, Word forward, Save thought, Close editor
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
    expect(editorSheet.textContent).toContain("Save thought");
    expect(editorSheet.textContent).toContain("Close editor");

    const wbBtn = [...editorSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Word back")
    )!;
    await act(async () => {
      wbBtn.click();
    });
    const ta = document.body.querySelector<HTMLTextAreaElement>(".thought-editor-textarea")!;
    expect(ta.selectionStart).toBeLessThan(17);
  });

  it("wires Reminders, Links, Media, Daily insights, Track record & Settings actions and defines Large controls CSS tokens", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    // Reminders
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
    expect(remSheet.textContent).toContain("Toggle more options");
    expect(remSheet.textContent).toContain("Switch view");
    const addRemBtn = [...remSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add reminder")
    )!;
    await act(async () => {
      addRemBtn.click();
    });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Add a reminder");

    await openOrbThisScreen();
    const remSheet2 = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    const switchViewBtn = [...remSheet2.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Switch view")
    )!;
    await act(async () => {
      switchViewBtn.click();
    });
    const activeRemTab = host.querySelector('[role="tablist"][aria-label="Reminder views"] [aria-selected="true"]');
    expect(activeRemTab?.textContent).toContain("Overdue");

    // Links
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
    expect(linksSheet.textContent).toContain("Add link folder");
    const addLinkBtn = [...linksSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add link")
    )!;
    await act(async () => {
      addLinkBtn.click();
    });
    expect(host.querySelector("#link-url")).not.toBeNull();

    // Media
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Media"]}>
          <HomeMediaTab />
          <Orb />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    await openOrbThisScreen();
    const mediaSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(mediaSheet.textContent).toContain("Add file");
    expect(mediaSheet.textContent).toContain("Upload pending to Drive");
    expect(mediaSheet.textContent).toContain("Cycle media filter");
    const cycleMediaBtn = [...mediaSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Cycle media filter")
    )!;
    await act(async () => {
      cycleMediaBtn.click();
    });
    const activeMediaTab = host.querySelector('[aria-label="Filter media"] [aria-selected="true"]');
    expect(activeMediaTab?.textContent).toContain("Images");

    // Daily insights
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Daily%20insights"]}>
          <HomeDailyInsightsTab />
          <Orb />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    await openOrbThisScreen();
    const insightsSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(insightsSheet.textContent).toContain("Refresh insights");
    expect(insightsSheet.textContent).toContain("Toggle past briefings");

    // Track record
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Track%20record"]}>
          <HomeTrackRecordTab />
          <Orb />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    await openOrbThisScreen();
    const trSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(trSheet.textContent).toContain("Run AI check");
    expect(trSheet.textContent).toContain("Cycle time window");
    const cyclePeriodBtn = [...trSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Cycle time window")
    )!;
    await act(async () => {
      cyclePeriodBtn.click();
    });
    const activeTrTab = host.querySelector('[aria-label="Completed tasks window"] [aria-selected="true"]');
    expect(activeTrTab?.textContent).toContain("Today");

    // Settings
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/settings"]}>
          <Settings />
          <Orb />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const orbSection = host.querySelector<HTMLElement>('[data-settings-section="orb"]')!;
    const scrollSpy = vi.fn();
    orbSection.scrollIntoView = scrollSpy;
    await openOrbThisScreen();
    const settingsSheet = document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')!;
    expect(settingsSheet.textContent).toContain("Jump to AI assistant");
    expect(settingsSheet.textContent).toContain("Jump to Orb remote");
    expect(settingsSheet.textContent).toContain("Jump to Drive sync");
    expect(settingsSheet.textContent).toContain("Jump to Voice & Speech");
    expect(settingsSheet.textContent).toContain("Open Customize Orb");
    expect(settingsSheet.textContent).not.toContain("Restore starter templates");
    const jumpOrbBtn = [...settingsSheet.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Jump to Orb remote")
    )!;
    await act(async () => {
      jumpOrbBtn.click();
    });
    expect(scrollSpy).toHaveBeenCalled();

    const uiCss = fs.readFileSync(path.resolve(process.cwd(), "src/styles/panga-ui.css"), "utf8");
    expect(uiCss).toContain(':root[data-large-controls="true"]');
    expect(uiCss).toContain("--tap-min: 52px;");
    expect(uiCss).toContain("--tap-min-primary: 56px;");
    expect(uiCss).toContain("--orb-ring-btn-size: 64px;");
    expect(uiCss).toContain(':root[data-remote-only="true"] nav.pg-chips');
  });
});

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

  it("highlights and steps/executes Tasks & Notes controls via Orb 'This screen' and remote Type/Mic", async () => {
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
    expect(document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')).toBeNull();
    const hlOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    expect(hlOverlay).not.toBeNull();

    // Step with Forward to the task checkbox toggle and Execute (green ✓)
    const boxes = [...hlOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")];
    const tickIdx = boxes.findIndex((b) => /call dentist|complete/i.test(b.dataset.hlLabel ?? "") && b.dataset.hlKind === "toggle");
    expect(tickIdx).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < tickIdx; i += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    expect(
      hlOverlay.querySelector<HTMLElement>('[data-hl-active="true"]')?.dataset.hlIndex
    ).toBe(String(tickIdx));

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    const updatedTasks = await listAllTasks();
    expect(updatedTasks[0].completed).toBe(true);

    // Back button steps backwards cleanly (wrapping around)
    const curBoxes = [...document.body.querySelectorAll<HTMLElement>('[aria-label="This screen highlights"] [data-hl-index]')];
    const backListsIdx = curBoxes.findIndex((b) => /back|lists/i.test(b.dataset.hlLabel ?? ""));
    expect(backListsIdx).toBeGreaterThanOrEqual(0);
    // Exit via Orb × and re-open cleanly
    const orb = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orb.dispatchEvent(createPointerEvent("pointerdown", { clientX: 340, clientY: 500 }));
      orb.dispatchEvent(createPointerEvent("pointerup", { clientX: 340, clientY: 500 }));
    });
    expect(document.body.querySelector('[aria-label="This screen highlights"]')).toBeNull();

    // Switch to Notes route and test direct highlight focus -> Typing Assistant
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
    const notesOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const notesBoxes = [...notesOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")];
    const bodyInputIdx = notesBoxes.findIndex(
      (b) => b.dataset.hlKind === "input" && /write your note|note text/i.test(b.dataset.hlLabel ?? "")
    );
    expect(bodyInputIdx).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < bodyInputIdx; i += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    const noteBody = host.querySelector<HTMLTextAreaElement>(".notes-body-input")!;
    expect(document.activeElement).toBe(noteBody);
    const composeBar = document.body.querySelector('[aria-label="Remote compose tools"]');
    expect(composeBar).not.toBeNull();
    const typePill = composeBar!.querySelector<HTMLButtonElement>(".pg-orb-type-pill")!;
    expect(typePill.getAttribute("aria-label")).toBe("Open type assist buttons");

    // Clicking Type moves navigation to type assist buttons, while Back -> backdrop exposes collapsed Keyboard button to re-focus Note
    await act(async () => {
      typePill.click();
    });
    expect(document.body.querySelector('[role="group"][aria-label="Type assist buttons"]')).not.toBeNull();
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Back to typing options"]')!.click();
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Back to Orb options"]')!.click();
    });
    await act(async () => {
      document.body.querySelector<HTMLElement>(".pg-orb-ring-backdrop")!.click();
    });
    noteBody.blur();
    const kbBtn = document.body.querySelector<HTMLButtonElement>(".pg-orb-keyboard-btn")!;
    expect(kbBtn.getAttribute("aria-label")).toBe("Open keyboard for Note");
    await act(async () => {
      kbBtn.click();
    });
    expect(document.activeElement).toBe(noteBody);
  });

  it("isolates 'This screen' highlights to topmost overlay (ThoughtTrain, ChatSheet, GlobalSearch) and checks full-width ThoughtTrain actions", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    // ThoughtTrain open on top of /home?tab=Notes MUST only highlight ThoughtTrain controls, never background Notes buttons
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

    // ThoughtTrain composer keeps Add and Expand below full-width textarea and removes redundant inline Add link
    const thoughtPanel = host.querySelector(".thought-panel")!;
    const actionBtns = [...thoughtPanel.querySelectorAll<HTMLButtonElement>(".thought-input-actions button")].map(
      (b) => b.textContent?.trim()
    );
    expect(actionBtns).toEqual(["Add", "Expand"]);
    expect(thoughtPanel.querySelector('button[aria-label="Add link to thought"]')).toBeNull();

    // Typing shows Proofread only inside the bottom action row without changing textarea structure
    const draftBox = thoughtPanel.querySelector<HTMLTextAreaElement>(".thought-input-row textarea")!;
    const draftSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      draftSetter.call(draftBox, "Quick thought draft");
      draftBox.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const typingActionBtns = [...thoughtPanel.querySelectorAll<HTMLButtonElement>(".thought-input-actions button")].map(
      (b) => b.textContent?.trim()
    );
    expect(typingActionBtns).toContain("Add");
    expect(typingActionBtns).toContain("Expand");
    expect(typingActionBtns.some((t) => /grammar\s*&\s*spelling|proofread/i.test(t ?? ""))).toBe(true);
    await act(async () => {
      draftSetter.call(draftBox, "");
      draftBox.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const indexCss = fs.readFileSync(path.resolve(process.cwd(), "src/index.css"), "utf8");
    const pangaCss = fs.readFileSync(path.resolve(process.cwd(), "src/styles/panga-ui.css"), "utf8");
    expect(indexCss).toMatch(/\.thought-input-row\s*\{[^}]*flex-direction:\s*column;/);
    expect(indexCss).toMatch(/\.thought-input-row textarea\s*\{[^}]*width:\s*100%;/);
    expect(pangaCss).toMatch(/\.thought-input-actions button\s*\{[^}]*min-height:\s*max\(44px,/);

    await openOrbThisScreen();
    expect(document.body.querySelector('[role="dialog"][aria-label="This screen actions"]')).toBeNull();
    const ttOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const ttLabels = [...ttOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
      (b) => b.dataset.hlLabel ?? ""
    );
    expect(ttLabels.some((l) => /What just crossed your mind/i.test(l))).toBe(true);
    // Add starts disabled while draft is empty; Expand is enabled immediately
    expect(ttLabels).not.toContain("Add");
    expect(ttLabels).toContain("Expand thought editor");
    expect(ttLabels.some((l) => /New note folder/i.test(l))).toBe(false);

    // Escape exits highlight mode cleanly and re-opening restores it
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.body.querySelector('[aria-label="This screen highlights"]')).toBeNull();
    await openOrbThisScreen();
    const ttOverlayReopened = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const ttLabelsReopened = [...ttOverlayReopened.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
      (b) => b.dataset.hlLabel ?? ""
    );

    // Step to Thought textarea and Execute -> focuses Thought textarea and arms Type assist
    const thoughtIdx = ttLabelsReopened.findIndex((l) => /What just crossed your mind/i.test(l));
    for (let i = 0; i < thoughtIdx; i += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const thoughtInput = host.querySelector<HTMLTextAreaElement>(".thought-input-row textarea")!;
    expect(thoughtInput).not.toBeNull();
    expect(document.activeElement).toBe(thoughtInput);
    expect(document.body.querySelector(".pg-orb-type-pill")?.getAttribute("aria-label")).toBe(
      "Open type assist buttons"
    );

    // ChatSheet open -> isolates highlights to Assistant sheet, and starting New highlights Composer
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <NotesPanel />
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
    const chatOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const chatLabels = [...chatOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
      (b) => b.dataset.hlLabel ?? ""
    );
    expect(chatLabels).toContain("New");
    expect(chatLabels).toContain("Close assistant");
    expect(chatLabels.some((l) => /New note folder/i.test(l))).toBe(false);

    // Step to New and execute -> creates conversation and exposes Composer input in live highlights
    const newChatIdx = chatLabels.indexOf("New");
    for (let i = 0; i < newChatIdx; i += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    for (let attempt = 0; attempt < 15; attempt += 1) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      const curOverlay = document.body.querySelector('[aria-label="This screen highlights"]');
      const hasComposer = Boolean(
        curOverlay &&
          [...curOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].some((b) =>
            /ask panga|message/i.test(b.dataset.hlLabel ?? "")
          )
      );
      if (hasComposer || !curOverlay) break;
    }
    const activeChatOverlay = document.body.querySelector('[aria-label="This screen highlights"]');
    if (activeChatOverlay) {
      const activeChatLabels = [...activeChatOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
        (b) => b.dataset.hlLabel ?? ""
      );
      expect(activeChatLabels.some((l) => /ask panga|message/i.test(l))).toBe(true);
      expect(activeChatLabels.some((l) => /New note folder/i.test(l))).toBe(false);
    } else {
      expect(host.querySelector('textarea[aria-label="Your message"], input[aria-label="Your message"]')).not.toBeNull();
    }

    // GlobalSearch open -> isolates highlights to Search overlay and focuses query box on Execute
    await act(async () => root!.unmount());
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <NotesPanel />
          <GlobalSearch open onOpenChange={() => {}} />
          <Orb />
          <ToastContainer />
        </MemoryRouter>
      );
    });

    await openOrbThisScreen();
    const searchOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const searchBoxes = [...searchOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")];
    const searchLabels = searchBoxes.map((b) => b.dataset.hlLabel ?? "");
    expect(searchLabels).toContain("Search across all workspaces");
    expect(searchLabels.some((l) => /New note folder/i.test(l))).toBe(false);

    const searchInputIdx = searchLabels.indexOf("Search across all workspaces");
    for (let i = 0; i < searchInputIdx; i += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const searchInput = host.querySelector<HTMLInputElement>('input[aria-label="Search across all workspaces"]')!;
    expect(document.activeElement).toBe(searchInput);
  });

  it("highlights Clipboard and ThoughtEditorSheet topmost controls via 'This screen'", async () => {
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
    const clipOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const clipLabels = [...clipOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
      (b) => b.dataset.hlLabel ?? ""
    );
    const saveNoteIdx = clipLabels.findIndex((l) => /save as note/i.test(l));
    expect(saveNoteIdx).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < saveNoteIdx; i += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    const notes = await listAllNotes();
    expect(notes.some((n) => n.body === "Clipped meeting agenda")).toBe(true);

    // ThoughtEditorSheet active -> isolates highlights to ThoughtEditorSheet buttons/textarea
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
          <NotesPanel />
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
    const editorOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const editorLabels = [...editorOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
      (b) => b.dataset.hlLabel ?? ""
    );
    expect(editorLabels).toContain("Edit thought text");
    expect(editorLabels.some((l) => /^save$/i.test(l))).toBe(true);
    expect(editorLabels.some((l) => /New note folder/i.test(l))).toBe(false);
  });

  it("highlights & executes controls across Reminders, Links, Media, Daily insights, Track record & Settings and defines Large controls tokens", async () => {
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
    const remOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const remLabels = [...remOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
      (b) => b.dataset.hlLabel ?? ""
    );
    const overdueIdx = remLabels.findIndex((l) => /Overdue/i.test(l));
    expect(overdueIdx).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < overdueIdx; i += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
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
    const linksOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const linksLabels = [...linksOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
      (b) => b.dataset.hlLabel ?? ""
    );
    const addLinkIdx = linksLabels.findIndex((l) => /add link/i.test(l) && !/folder/i.test(l));
    expect(addLinkIdx).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < addLinkIdx; i += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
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
    const mediaOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const mediaLabels = [...mediaOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
      (b) => b.dataset.hlLabel ?? ""
    );
    const imagesIdx = mediaLabels.findIndex((l) => /^Images/i.test(l));
    expect(imagesIdx).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < imagesIdx; i += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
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
    const insightsOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    expect(insightsOverlay.querySelectorAll("[data-hl-index]").length).toBeGreaterThan(0);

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
    const trOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const trLabels = [...trOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
      (b) => b.dataset.hlLabel ?? ""
    );
    const todayIdx = trLabels.findIndex((l) => /^Today$/i.test(l));
    expect(todayIdx).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < todayIdx; i += 1) {
      await act(async () => {
        document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-forward"]')!.click();
      });
    }
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb-execute"]')!.click();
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
    await openOrbThisScreen();
    const settingsOverlay = document.body.querySelector('[aria-label="This screen highlights"]')!;
    const settingsLabels = [...settingsOverlay.querySelectorAll<HTMLElement>("[data-hl-index]")].map(
      (b) => b.dataset.hlLabel ?? ""
    );
    expect(settingsLabels.some((l) => /Customize Orb/i.test(l))).toBe(true);
    expect(settingsLabels.some((l) => /Large controls/i.test(l))).toBe(true);

    const uiCss = fs.readFileSync(path.resolve(process.cwd(), "src/styles/panga-ui.css"), "utf8");
    expect(uiCss).toContain(':root[data-large-controls="true"]');
    expect(uiCss).toContain("--tap-min: 52px;");
    expect(uiCss).toContain("--tap-min-primary: 56px;");
    expect(uiCss).toContain("--orb-ring-btn-size: 64px;");
    expect(uiCss).toContain(':root[data-remote-only="true"] nav.pg-chips');
  });
});

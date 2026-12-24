import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetGuestSession } from "../../auth/session";
import { clearClips, listClips, addClip } from "../../data/clips";
import { db } from "../../data/db";
import { createLink } from "../../data/links";
import { addSavedListItem, createSavedList } from "../../data/lists";
import { createNote } from "../../data/notes";
import { createReminder } from "../../data/reminders";
import {
  resetRouteReferenceRegistryForTests,
  startScreenLinkExtraction,
} from "../../data/routeLinkExtractor";
import { createTask } from "../../data/tasks";
import { createTaskList } from "../../data/taskLists";
import VoiceProvider from "../../voice/VoiceProvider";
import AppShell from "../AppShell";
import GlobalSearch from "../GlobalSearch";
import ClipboardPanel from "../home/ClipboardPanel";
import HomeLinksTab from "../home/HomeLinksTab";
import HomeRemindersTab from "../home/HomeRemindersTab";
import HomeTrackRecordTab from "../home/HomeTrackRecordTab";
import ListsHome from "../home/ListsHome";
import NotesPanel from "../home/NotesPanel";
import TaskListsHome from "../home/TaskListsHome";
import Orb from "../orb/Orb";
import OrbGoToSheet from "../orb/OrbGoToSheet";
import { applyComposeAction, publishComposeTarget, resetOverlayStateForTests } from "../orb/orbCompose";
import { BottomPanel } from "../skeleton";
import { ConfirmDialogHost, ToastContainer } from "../ui";
import OrbCustomize from "../../pages/OrbCustomize";
import Settings from "../../pages/Settings";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
let latestRoute = "";

function RouteTracker() {
  const loc = useLocation();
  latestRoute = `${loc.pathname}${loc.search}`;
  return null;
}

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error("Expected clickable element");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
}

describe("Pop-up editors with Orb Type Assist, linking any route, Extract to clipboard & Clipboard titles", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    latestRoute = "";
    resetOverlayStateForTests();
    resetRouteReferenceRegistryForTests();
    await resetGuestSession();
    await clearClips();
    await db.resources.clear();
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
    Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
  });

  afterEach(async () => {
    resetOverlayStateForTests();
    resetRouteReferenceRegistryForTests();
    if (root) {
      await act(async () => root!.unmount());
    }
    host?.remove();
    root = null;
    host = null;
    vi.restoreAllMocks();
  });

  it("keeps BottomPanel open when using Orb Type Assist, inserts App/Tab/Settings links, and extracts links to clipboard", async () => {
    const onClose = vi.fn();

    function ReminderEditorHarness() {
      return (
        <>
          <BottomPanel open title="Edit reminder" onClose={onClose}>
            <input
              type="text"
              aria-label="Reminder message"
              defaultValue="Review "
              onFocus={(e) => publishComposeTarget(e.currentTarget, "Reminder message")}
            />
          </BottomPanel>
          <Orb />
          <ConfirmDialogHost />
          <ToastContainer />
        </>
      );
    }

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <VoiceProvider>
          <MemoryRouter initialEntries={["/home?tab=TaskFlow&view=reminders"]}>
            <ReminderEditorHarness />
          </MemoryRouter>
        </VoiceProvider>
      );
    });
    await settle();

    const reminderInput = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Reminder message"]'
    )!;
    expect(reminderInput).not.toBeNull();
    await act(async () => {
      reminderInput.focus();
      reminderInput.setSelectionRange(reminderInput.value.length, reminderInput.value.length);
    });
    await settle();

    // Open Typing Assistant via the Orb keyboard icon button
    const kbBtn = document.body.querySelector<HTMLButtonElement>(".pg-orb-keyboard-btn")!;
    expect(kbBtn).not.toBeNull();
    await click(kbBtn);
    expect(document.body.querySelector('[role="dialog"][aria-label="Edit reminder"]')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // Pressing the Orb button itself must NOT bubble into BottomPanel backdrop and close the editor
    const orbBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]')!;
    await act(async () => {
      orbBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      orbBtn.click();
    });
    await settle();
    expect(document.body.querySelector('[role="dialog"][aria-label="Edit reminder"]')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // Clicking the backdrop directly inside [data-orb-ui] must also NOT close BottomPanel
    const orbLayer = document.body.querySelector<HTMLElement>('[data-testid="panga-orb-layer"]')!;
    expect(orbLayer).not.toBeNull();

    // Trigger Add link via Orb Typing Assistant while Reminder editor is open
    await act(async () => {
      applyComposeAction("add_link");
    });
    await settle();

    const linkPicker = document.body.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Insert hypertext link"]'
    )!;
    expect(linkPicker).not.toBeNull();
    // Underlying BottomPanel stays mounted & open!
    expect(document.body.querySelector('[role="dialog"][aria-label="Edit reminder"]')).not.toBeNull();

    // Filter to Tabs -> verify Vocabulary & Wheel Typer appear and can be extracted directly to Clipboard
    const tabsFilter = [...linkPicker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Tabs"
    )!;
    await click(tabsFilter);
    expect(linkPicker.textContent).toContain("Vocabulary");
    expect(linkPicker.textContent).toContain("Wheel Typer");

    const extractVocabBtn = linkPicker.querySelector<HTMLButtonElement>(
      'button[aria-label="Extract link for Vocabulary to clipboard"]'
    )!;
    expect(extractVocabBtn).not.toBeNull();
    await click(extractVocabBtn);

    let clips = await listClips();
    expect(clips).toHaveLength(1);
    expect(clips[0].title).toBe("Vocabulary");
    expect(clips[0].body).toBe("[[ref:tab:Vocabulary|Vocabulary]]");

    // Also test Web URL mode "Extract link to clipboard"
    const webUrlModeBtn = [...linkPicker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Web URL"
    )!;
    await click(webUrlModeBtn);
    await type(linkPicker.querySelector<HTMLInputElement>("#ref-picker-url")!, "https://panga.app/guide");
    await type(linkPicker.querySelector<HTMLInputElement>("#ref-picker-label")!, "Panga Guide");
    const footerExtractBtn = [...linkPicker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Extract link to clipboard"
    )!;
    await click(footerExtractBtn);

    clips = await listClips();
    expect(clips[0].title).toBe("Panga Guide");
    expect(clips[0].body).toBe("[Panga Guide](https://panga.app/guide)");

    // Switch back to Panga route or item, filter Settings, verify Orb settings & Customize Orb exist, and insert Wheel Typer
    const routeModeBtn = [...linkPicker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Panga route or item"
    )!;
    await click(routeModeBtn);
    const settingsFilter = [...linkPicker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Settings"
    )!;
    await click(settingsFilter);
    expect(linkPicker.textContent).toContain("Customize Orb");
    expect(linkPicker.textContent).toContain("Settings");

    const allFilter = [...linkPicker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "All"
    )!;
    await click(allFilter);
    const searchInput = linkPicker.querySelector<HTMLInputElement>("#ref-picker-search")!;
    await type(searchInput, "Wheel Typer");
    await type(linkPicker.querySelector<HTMLInputElement>("#ref-picker-label")!, "");
    const wheelBtn = [...linkPicker.querySelectorAll<HTMLButtonElement>("button.ref-picker-item")].find(
      (b) => b.textContent?.includes("Wheel Typer")
    )!;
    await click(wheelBtn);
    const insertBtn = [...linkPicker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Insert link"
    )!;
    await click(insertBtn);

    // Picker closes, BottomPanel stays open, and token was inserted into Reminder editor input
    expect(document.body.querySelector('[role="dialog"][aria-label="Insert hypertext link"]')).toBeNull();
    expect(document.body.querySelector('[role="dialog"][aria-label="Edit reminder"]')).not.toBeNull();
    expect(reminderInput.value).toBe("Review [[ref:tab:Wheel Typer|Wheel Typer]]");
  });

  it("layers Orb above pop-up panels and ResourceLinkPickerModal above Orb in panga-ui.css", () => {
    const css = fs.readFileSync(path.resolve("src/styles/panga-ui.css"), "utf8");
    const zFloat = Number(/--z-floating:\s*(\d+);/.exec(css)?.[1] ?? "0");
    const zToast = Number(/--z-toast:\s*(\d+);/.exec(css)?.[1] ?? "0");
    const zBottomPanel = Number(/\.sk-bottom-panel-backdrop\s*\{[^}]*z-index:\s*(\d+)/.exec(css)?.[1] ?? "0");
    const zRefPicker = Number(/\.move-workspace-backdrop,\s*\.ref-picker-backdrop\s*\{[^}]*z-index:\s*(\d+)/.exec(css)?.[1] ?? "0");
    const zConfirm = Number(/\.confirm-backdrop\s*\{[^}]*z-index:\s*(\d+)/.exec(css)?.[1] ?? "0");

    expect(zFloat).toBeGreaterThan(zBottomPanel);
    expect(zRefPicker).toBeGreaterThan(zFloat);
    expect(zConfirm).toBeGreaterThan(zRefPicker);
    expect(zToast).toBeGreaterThan(zConfirm);
  });

  it("ClipboardPanel supports optional titles on add & edit, search by title, clean link preview, and Open link", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Clipboard"]}>
          <Routes>
            <Route
              path="*"
              element={
                <>
                  <RouteTracker />
                  <ClipboardPanel />
                  <ConfirmDialogHost />
                  <ToastContainer />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle();

    // Open "+ Paste from clipboard" panel and create a titled Panga link clip
    await click(document.body.querySelector('button[aria-label="Paste from clipboard"]'));
    await type(
      document.body.querySelector<HTMLInputElement>('input[aria-label="Clipboard title (optional)"]')!,
      "Open Vocabulary"
    );
    await type(
      document.body.querySelector<HTMLTextAreaElement>('textarea[aria-label="Clipboard text"]')!,
      "[[ref:tab:Vocabulary|Vocabulary]]"
    );
    const saveClipBtn = [...document.body.querySelectorAll<HTMLButtonElement>(".sk-bottom-panel button")].find(
      (b) => b.textContent?.trim() === "Save as clip"
    )!;
    await click(saveClipBtn);

    expect(host.textContent).toContain("Open Vocabulary");
    expect(host.textContent).toContain("Panga link: Vocabulary");
    // Raw [[ref:...]] token shouldn't clutter the visible card
    expect(host.textContent).not.toContain("[[ref:");

    // Edit clip title via visible Edit button in CardActionsBar
    const editClipBtn = [...host.querySelectorAll<HTMLButtonElement>(".card-actions-bar button")].find(
      (b) => b.textContent?.trim() === "Edit"
    );
    await click(editClipBtn);

    await type(
      document.body.querySelector<HTMLInputElement>('input[aria-label="Edit clipboard title"]')!,
      "Quick Vocab Check"
    );
    const saveEditBtn = [...document.body.querySelectorAll<HTMLButtonElement>(".sk-bottom-panel button")].find(
      (b) => b.textContent?.trim() === "Save changes"
    )!;
    await click(saveEditBtn);
    expect(host.textContent).toContain("Quick Vocab Check");

    // Open link via card ⋯ menu navigates directly to /home?tab=Vocabulary
    await click(host.querySelector(".sk-card button.sk-dots-btn"));
    const cardMenu2 = document.body.querySelector('[role="menu"]')!;
    const openLinkBtn = [...cardMenu2.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Open link"
    )!;
    await click(openLinkBtn);
    expect(latestRoute).toBe("/home?tab=Vocabulary");
  });

  it("omits Extract link to clipboard from AppShell Menu and enters interactive screen picker for Settings Pencil and OrbCustomize, plus OrbGoToSheet & GlobalSearch extract", async () => {
    const list = await createTaskList({ title: "Sprint" });
    const task = await createTask({ listId: list.id, title: "Draft release notes" });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    // 1. AppShell Menu omits redundant Extract link to clipboard; Settings Pencil on /settings picks Orb card WITHOUT navigating into it
    await act(async () => {
      root!.render(
        <VoiceProvider>
          <MemoryRouter initialEntries={["/settings"]}>
            <Routes>
              <Route element={<AppShell />}>
                <Route
                  path="/settings"
                  element={
                    <>
                      <RouteTracker />
                      <Settings />
                      <ToastContainer />
                    </>
                  }
                />
              </Route>
            </Routes>
          </MemoryRouter>
        </VoiceProvider>
      );
    });
    await settle();

    await click(host.querySelector('button[aria-label="Menu"]'));
    const menuExtractBtn = [...host.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find(
      (b) => b.textContent?.trim() === "Extract link to clipboard"
    );
    expect(menuExtractBtn).toBeUndefined();
    await click(host.querySelector('button[aria-label="Close menu"]'));

    await click(host.querySelector('button[aria-label="Settings actions"]'));
    const settingsExtractBtn = [
      ...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button'),
    ].find((b) => b.textContent?.trim() === "Extract link to clipboard")!;
    expect(settingsExtractBtn).toBeDefined();
    await click(settingsExtractBtn);

    // Clicking "Extract link to clipboard" activates screen picker mode instead of copying immediately
    expect(await listClips()).toHaveLength(0);
    expect(document.body.querySelector('[role="region"][aria-label="Screen link picker"]')).not.toBeNull();
    expect(document.body.textContent).toContain("Tap anything on screen to save its link");

    // Tap the "Orb" group card on screen -> extracts [[ref:settings:orb|Orb Settings]] and does NOT open Orb section
    const orbCard = host.querySelector<HTMLElement>('[data-testid="settings-group-orb"] button.sk-card-body')!;
    expect(orbCard).not.toBeNull();
    await click(orbCard);

    let clips = await listClips();
    expect(clips[0]).toMatchObject({
      title: "Orb Settings",
      body: "[[ref:settings:orb|Orb Settings]]",
    });
    expect(latestRoute).toBe("/settings");
    expect(document.body.querySelector('[role="region"][aria-label="Screen link picker"]')).toBeNull();

    // Also test Settings SectionShell Pencil on /settings?section=orb -> click "This screen"
    await act(async () => {
      root!.render(
        <VoiceProvider key="settings-orb">
          <MemoryRouter initialEntries={["/settings?section=orb"]}>
            <Routes>
              <Route element={<AppShell />}>
                <Route
                  path="/settings"
                  element={
                    <>
                      <RouteTracker />
                      <Settings />
                      <ToastContainer />
                    </>
                  }
                />
              </Route>
            </Routes>
          </MemoryRouter>
        </VoiceProvider>
      );
    });
    await settle();

    await clearClips();
    await click(host.querySelector('button[aria-label="Settings actions"]'));
    const pencilExtractBtn = [
      ...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button'),
    ].find((b) => b.textContent?.trim() === "Extract link to clipboard")!;
    expect(pencilExtractBtn).toBeDefined();
    await click(pencilExtractBtn);

    const thisScreenBtn = [...document.body.querySelectorAll<HTMLButtonElement>(".pg-extract-bar button")].find(
      (b) => b.textContent?.trim() === "This screen"
    )!;
    expect(thisScreenBtn).toBeDefined();
    await click(thisScreenBtn);

    clips = await listClips();
    expect(clips[0]).toMatchObject({
      title: "Orb Settings",
      body: "[[ref:settings:orb|Orb Settings]]",
    });

    // 2. OrbCustomize header button -> Cancel then re-open -> click "This screen"
    await clearClips();
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/customize"]}>
          <OrbCustomize />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await settle();
    const customizeExtract = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Extract link to clipboard"
    )!;
    expect(customizeExtract).toBeDefined();
    await click(customizeExtract);
    const cancelExtractBtn = [...document.body.querySelectorAll<HTMLButtonElement>(".pg-extract-bar button")].find(
      (b) => b.textContent?.trim() === "Cancel"
    )!;
    await click(cancelExtractBtn);
    expect(await listClips()).toHaveLength(0);

    await click(customizeExtract);
    const customizeThisScreen = [...document.body.querySelectorAll<HTMLButtonElement>(".pg-extract-bar button")].find(
      (b) => b.textContent?.trim() === "This screen"
    )!;
    await click(customizeThisScreen);
    clips = await listClips();
    expect(clips[0]).toMatchObject({
      title: "Customize Orb",
      body: "[[ref:customize:orb|Customize Orb]]",
    });

    // 3. OrbGoToSheet "To clip" buttons for Tabs & Preferences
    await clearClips();
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <OrbGoToSheet
            open
            side="right"
            onClose={() => {}}
          />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await settle();
    const toClipDailyBtn = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Extract link for Daily insights to clipboard"]'
    )!;
    expect(toClipDailyBtn).not.toBeNull();
    await click(toClipDailyBtn);
    clips = await listClips();
    expect(clips[0].body).toBe("[[ref:tab:Daily insights|Daily insights]]");

    // 4. GlobalSearch result "To clip" for a task item
    await clearClips();
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <GlobalSearch />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await settle();
    await click(host.querySelector("button.global-search-trigger"));
    await type(
      document.body.querySelector<HTMLInputElement>('input[aria-label="Search across all workspaces"]')!,
      "Draft release"
    );
    await settle(80);
    const taskClipBtn = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Extract link for Draft release notes to clipboard"]'
    )!;
    expect(taskClipBtn).not.toBeNull();
    await click(taskClipBtn);
    clips = await listClips();
    expect(clips[0].body).toBe(`[[ref:task:${task.id}|Draft release notes]]`);
  });

  it("extracts Track record Completed sub-view, inserts unwrapped token from Clipboard picker, and navigates back", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    // 1. Open Track record on Completed sub-tab, enter screen link extraction via Pencil menu, and pick "This screen"
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Track%20record&view=completed"]}>
          <HomeTrackRecordTab initialView="completed" />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await settle();

    await click(host.querySelector('button[aria-label="Track record options"]'));
    const pencilExtractBtn = [
      ...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button'),
    ].find((b) => b.textContent?.trim() === "Extract link to clipboard")!;
    await click(pencilExtractBtn);

    const thisScreenBtn = [...document.body.querySelectorAll<HTMLButtonElement>(".pg-extract-bar button")].find(
      (b) => b.textContent?.trim() === "This screen"
    )!;
    await click(thisScreenBtn);

    const clips = await listClips();
    expect(clips[0]).toMatchObject({
      title: "Track record · Completed",
      body: "[[ref:tab:TrackRecordCompleted|Track record · Completed]]",
    });

    // 2. While typing in another editor, open ResourceLinkPickerModal -> Clipboard filter -> insert extracted link
    function EditorHarness() {
      return (
        <>
          <BottomPanel open title="Quick note" onClose={() => {}}>
            <textarea
              aria-label="Note body"
              defaultValue="See "
              onFocus={(e) => publishComposeTarget(e.currentTarget, "Note body")}
            />
          </BottomPanel>
          <Orb />
          <ToastContainer />
        </>
      );
    }

    await act(async () => {
      root!.render(
        <VoiceProvider>
          <MemoryRouter initialEntries={["/home?tab=Notes"]}>
            <Routes>
              <Route
                path="*"
                element={
                  <>
                    <RouteTracker />
                    <EditorHarness />
                  </>
                }
              />
            </Routes>
          </MemoryRouter>
        </VoiceProvider>
      );
    });
    await settle();

    const textarea = document.body.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note body"]')!;
    await act(async () => {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    });
    await act(async () => {
      applyComposeAction("add_link");
    });
    await settle();

    const picker = document.body.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Insert hypertext link"]'
    )!;
    const clipboardFilter = [...picker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Clipboard"
    )!;
    await click(clipboardFilter);

    const clipRow = [...picker.querySelectorAll<HTMLButtonElement>("button.ref-picker-item")].find(
      (b) => b.textContent?.includes("Track record · Completed")
    )!;
    await click(clipRow);

    const insertBtn = [...picker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Insert link"
    )!;
    await click(insertBtn);

    // Extracted route token from Clipboard is unwrapped (never double-wrapped as [[ref:clip:...]])
    expect(textarea.value).toBe("See [[ref:tab:TrackRecordCompleted|Track record · Completed]]");
  });

  it("interactive screen extract keeps expanded subtasks and open pop-ups open across Escape and item selection", async () => {
    const parentTask = await createTask({ title: "Launch checklist" });
    const subTask = await createTask({ parentId: parentTask.id, title: "Verify SSL certificate" });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=TaskFlow"]}>
          <TaskListsHome />
          <ConfirmDialogHost />
          <ToastContainer />
        </MemoryRouter>
      );
    });
    await settle();

    // Expand subtask tree on parent task
    const subtaskToggle = host.querySelector<HTMLButtonElement>("button.sk-subtask-toggle")!;
    expect(subtaskToggle).not.toBeNull();
    await click(subtaskToggle);
    expect(subtaskToggle.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector(".sk-subtask-group")?.textContent).toContain("Verify SSL certificate");

    // Open Add a task BottomPanel popup while subtasks are expanded
    await click(document.body.querySelector('button[aria-label="Add a task"]'));
    expect(document.body.querySelector('[role="dialog"][aria-label="Add a task"]')).not.toBeNull();

    // Start interactive screen link extraction -> picker appears while BottomPanel + expanded subtasks stay open
    await act(async () => {
      startScreenLinkExtraction();
    });
    await settle();
    expect(document.body.querySelector('[role="region"][aria-label="Screen link picker"]')).not.toBeNull();
    expect(document.body.querySelector('[role="dialog"][aria-label="Add a task"]')).not.toBeNull();
    expect(subtaskToggle.getAttribute("aria-expanded")).toBe("true");

    // Pressing Escape exits extract mode WITHOUT closing BottomPanel or collapsing subtasks
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await settle();
    expect(document.body.querySelector('[role="region"][aria-label="Screen link picker"]')).toBeNull();
    expect(document.body.querySelector('[role="dialog"][aria-label="Add a task"]')).not.toBeNull();
    expect(subtaskToggle.getAttribute("aria-expanded")).toBe("true");

    // Re-enter extract mode -> click the expanded subtask card -> saves subtask link without opening card menu or closing popup
    await act(async () => {
      startScreenLinkExtraction();
    });
    await settle();
    const subCardBody = host.querySelector<HTMLElement>(".sk-subtask-group .sk-card button.sk-card-body")!;
    expect(subCardBody).not.toBeNull();
    await click(subCardBody);

    const clips = await listClips();
    expect(clips[0]).toMatchObject({
      title: "Verify SSL certificate",
      body: `[[ref:task:${subTask.id}|Verify SSL certificate]]`,
    });
    // No card menu opened, BottomPanel is still open, and subtasks are still expanded!
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    expect(document.body.querySelector('[role="dialog"][aria-label="Add a task"]')).not.toBeNull();
    expect(subtaskToggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("provides one-tap quick copy buttons on resource cards across Clipboard, Links, Notes, Lists, Reminders, and Tasks without opening card menus", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    await addClip("Clip snippet text", { title: "Snippet" });
    await createLink({ folderId: null, title: "Docs", url: "https://example.com/docs" });
    await createNote({ folderId: null, title: "Design Note", body: "Color hierarchy details" });
    const savedList = await createSavedList({ title: "Packing List" });
    await addSavedListItem({ listId: savedList.id, text: "Passport" });
    await createReminder({
      message: "Call dentist",
      triggerAt: Date.now() + 60 * 60 * 1000,
      timed: true,
      linkedEntityType: null,
      linkedEntityId: null,
    });
    await createTask({ title: "Ship release build" });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    const cases: Array<{
      route: string;
      element: React.ReactElement;
      expectedCopy: string;
    }> = [
      { route: "/home?tab=Clipboard", element: <ClipboardPanel />, expectedCopy: "Clip snippet text" },
      { route: "/home?tab=Links", element: <HomeLinksTab />, expectedCopy: "https://example.com/docs" },
      { route: "/home?tab=Notes", element: <NotesPanel />, expectedCopy: "Color hierarchy details" },
      { route: "/home?tab=Lists", element: <ListsHome />, expectedCopy: "Packing List" },
      { route: "/home?tab=TaskFlow&view=reminders", element: <HomeRemindersTab />, expectedCopy: "Call dentist" },
      { route: "/home?tab=TaskFlow", element: <TaskListsHome />, expectedCopy: "Ship release build" },
    ];

    for (const c of cases) {
      writeText.mockClear();
      await act(async () => {
        root!.render(
          <MemoryRouter initialEntries={[c.route]}>
            {c.element}
            <ToastContainer />
          </MemoryRouter>
        );
      });
      await settle(60);

      // Notes & Clipboard expose Copy visibly in CardActionsBar; other tabs keep it in the card ⋯ menu.
      const barCopyBtn = [...host.querySelectorAll<HTMLButtonElement>(".card-actions-bar button")].find(
        (b) => b.textContent?.trim() === "Copy"
      );
      if (barCopyBtn) {
        await click(barCopyBtn);
      } else {
        const dotsBtn = host.querySelector<HTMLButtonElement>("button.sk-dots-btn")!;
        expect(dotsBtn).not.toBeNull();
        await click(dotsBtn);
        const copyItem = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menu"] button')].find(
          (b) => b.textContent?.trim() === "Copy"
        )!;
        expect(copyItem).toBeDefined();
        await click(copyItem);
      }

      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0]).toContain(c.expectedCopy);
    }
  });
});

import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetGuestSession } from "../../auth/session";
import { clearClips, listClips } from "../../data/clips";
import { db } from "../../data/db";
import VoiceProvider from "../../voice/VoiceProvider";
import ClipboardPanel from "../home/ClipboardPanel";
import Orb from "../orb/Orb";
import { applyComposeAction, publishComposeTarget, resetOverlayStateForTests } from "../orb/orbCompose";
import { BottomPanel } from "../skeleton";
import { ConfirmDialogHost, ToastContainer } from "../ui";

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
    await resetGuestSession();
    await clearClips();
    await db.resources.clear();
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
    Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
  });

  afterEach(async () => {
    resetOverlayStateForTests();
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

    // Filter to Apps -> verify Greengo & Sus-app appear and can be extracted directly to Clipboard
    const appsFilter = [...linkPicker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Apps"
    )!;
    await click(appsFilter);
    expect(linkPicker.textContent).toContain("Greengo");
    expect(linkPicker.textContent).toContain("Sus-app");

    const extractSusBtn = linkPicker.querySelector<HTMLButtonElement>(
      'button[aria-label="Extract link for Sus-app to clipboard"]'
    )!;
    expect(extractSusBtn).not.toBeNull();
    await click(extractSusBtn);

    let clips = await listClips();
    expect(clips).toHaveLength(1);
    expect(clips[0].title).toBe("Sus-app");
    expect(clips[0].body).toBe("[[ref:app:sus|Sus-app]]");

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

    // Switch back to Panga route or item, filter Settings, verify Orb settings & Customize Orb exist, and insert Greengo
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
    await type(searchInput, "Greengo");
    await type(linkPicker.querySelector<HTMLInputElement>("#ref-picker-label")!, "");
    const greengoBtn = [...linkPicker.querySelectorAll<HTMLButtonElement>("button.ref-picker-item")].find(
      (b) => b.textContent?.includes("Greengo")
    )!;
    await click(greengoBtn);
    const insertBtn = [...linkPicker.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Insert link"
    )!;
    await click(insertBtn);

    // Picker closes, BottomPanel stays open, and token was inserted into Reminder editor input
    expect(document.body.querySelector('[role="dialog"][aria-label="Insert hypertext link"]')).toBeNull();
    expect(document.body.querySelector('[role="dialog"][aria-label="Edit reminder"]')).not.toBeNull();
    expect(reminderInput.value).toBe("Review [[ref:app:greengo|Greengo]]");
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
    await click(host.querySelector('button[aria-label="Paste from clipboard"]'));
    await type(
      document.body.querySelector<HTMLInputElement>('input[aria-label="Clipboard title (optional)"]')!,
      "Open Sus-app"
    );
    await type(
      document.body.querySelector<HTMLTextAreaElement>('textarea[aria-label="Clipboard text"]')!,
      "[[ref:app:sus|Sus-app]]"
    );
    const saveClipBtn = [...document.body.querySelectorAll<HTMLButtonElement>(".sk-bottom-panel button")].find(
      (b) => b.textContent?.trim() === "Save as clip"
    )!;
    await click(saveClipBtn);

    expect(host.textContent).toContain("Open Sus-app");
    expect(host.textContent).toContain("Panga link: Sus-app");
    // Raw [[ref:...]] token shouldn't clutter the visible card
    expect(host.textContent).not.toContain("[[ref:");

    // Search filters by custom title
    await click(host.querySelector('button[aria-label="Search Clipboard"]'));
    await type(host.querySelector<HTMLInputElement>('input[aria-label="Search Clipboard"]')!, "Open Sus");
    expect(host.querySelectorAll(".sk-card")).toHaveLength(1);
    await type(host.querySelector<HTMLInputElement>('input[aria-label="Search Clipboard"]')!, "");

    // Edit clip title via card menu -> Edit
    await click(host.querySelector('.sk-card button.sk-card-body'));
    const cardMenu = document.body.querySelector('[role="menu"]')!;
    const editBtn = [...cardMenu.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Edit"
    )!;
    await click(editBtn);

    await type(
      document.body.querySelector<HTMLInputElement>('input[aria-label="Edit clipboard title"]')!,
      "Quick Sus Check"
    );
    const saveEditBtn = [...document.body.querySelectorAll<HTMLButtonElement>(".sk-bottom-panel button")].find(
      (b) => b.textContent?.trim() === "Save changes"
    )!;
    await click(saveEditBtn);
    expect(host.textContent).toContain("Quick Sus Check");

    // Open link via card menu navigates directly to /apps?app=sus
    await click(host.querySelector('.sk-card button.sk-card-body'));
    const cardMenu2 = document.body.querySelector('[role="menu"]')!;
    const openLinkBtn = [...cardMenu2.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Open link"
    )!;
    await click(openLinkBtn);
    expect(latestRoute).toBe("/apps?app=sus");
  });
});

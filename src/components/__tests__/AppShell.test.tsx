import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import AppShell from "../AppShell";
import Landing from "../../pages/Landing";
import { ConfirmDialogHost, ToastContainer } from "../ui";
import { db } from "../../data/db";
import * as googleAuth from "../../sync/googleAuth";
import * as useCloudSync from "../../cloud/useCloudSync";
import * as cloudClient from "../../cloud/client";
import { resetDriveSyncRuntime } from "../../sync/syncStatus";
import { clearPlaceHistory } from "../../utils/placeHistory";
import { createWorkspace, switchWorkspace } from "../../data/workspaces";
import { getOrbPrefs, updateOrbPrefs } from "../orb/orbPrefs";
import {
  canUseApp,
  getSessionUserId,
  isGuest,
  isLoggedIn,
  setGuestMode,
  setSession,
} from "../../auth/session";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
let latestLocation = "";

function LocationTracker() {
  const loc = useLocation();
  latestLocation = `${loc.pathname}${loc.search}`;
  return <div data-testid="route">{latestLocation}</div>;
}

function LandingWithTracker() {
  const loc = useLocation();
  latestLocation = `${loc.pathname}${loc.search}`;
  return <Landing />;
}

async function mount(initial = "/home", opts?: { realLanding?: boolean }) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/" element={opts?.realLanding ? <LandingWithTracker /> : <LocationTracker />} />
          <Route element={<AppShell />}>
            <Route path="/home" element={<LocationTracker />} />
            <Route path="/settings" element={<LocationTracker />} />
            <Route path="/profile" element={<LocationTracker />} />
            <Route path="/customize" element={<LocationTracker />} />
          </Route>
        </Routes>
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>
    );
  });
  await settle();
}

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error("element not found");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim().includes(text) || b.getAttribute("aria-label") === text
  );
}

beforeEach(() => {
  sessionStorage.clear();
  clearPlaceHistory();
  localStorage.clear();
  localStorage.setItem("panga_guest", "1");
  latestLocation = "";
});

afterEach(async () => {
  vi.restoreAllMocks();
  resetDriveSyncRuntime();
  delete document.documentElement.dataset.orbHidden;
  sessionStorage.clear();
  clearPlaceHistory();
  localStorage.clear();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("AppShell header and menus", () => {
  it("renders slim header with Sync next to Panga and Menu while hiding old Search/Exit/Settings/Shortcuts/Guest chrome", async () => {
    await mount("/home");
    const header = host.querySelector("header.app-header")!;
    expect(header.textContent).toContain("Panga");
    // Stage C: sync indicator is a dot with no text label; header uses icon-only Search, Thoughts, Menu.
    expect(header.textContent).not.toContain("Local only");
    expect(header.textContent).not.toContain("TaskFlow");
    expect(header.textContent).not.toContain("Paste");
    expect(header.textContent).not.toContain("Tabs");
    const brand = header.querySelector<HTMLElement>(".sk-header-brand")!;
    expect(brand).not.toBeNull();
    expect([...brand.children].map((c) => c.tagName.toLowerCase())).toEqual(["a", "button"]);
    const sectionLink = brand.querySelector<HTMLAnchorElement>("a.sk-header-section-link");
    expect(sectionLink?.getAttribute("href")).toBe("/home?tab=Home");
    expect(sectionLink?.querySelector<HTMLImageElement>(".sk-header-logo img.pg-logo-img")?.getAttribute("src")).toBe(
      "/icons/icon-192.png",
    );
    const syncBtn = brand.querySelector<HTMLButtonElement>("button.sk-header-sync-dot");
    expect(syncBtn).not.toBeNull();
    expect(syncBtn!.dataset.sync).toBe("local");
    const headerButtons = [...header.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "");
    expect(headerButtons).toEqual(["Sync: Local only", "Search", "Thoughts", "Menu"]);
    expect(header.textContent).not.toContain("Shortcuts");
    expect(header.textContent).not.toContain("Settings");
    expect(header.textContent).not.toContain("Exit");
    expect(header.textContent).not.toContain("Guest");
  });

  it("keeps Thoughts and the Orb in the header chrome now that Tabs moved to the screen title", async () => {
    await mount("/settings");
    expect(buttonByText("Thoughts")).toBeDefined();
    expect(buttonByText("Tabs")).toBeUndefined();
    expect(document.body.querySelector('[data-testid="panga-orb"]')).not.toBeNull();
    expect(host.querySelector(".assistant-fab")).toBeNull();
  });

  it("omits Shortcuts from the Menu dropdown and does not render a Keyboard shortcuts dialog", async () => {
    await mount("/home");
    await click(buttonByText("Menu"));
    const menu = host.querySelector('[role="menu"][aria-label="App menu"]');
    expect(menu).not.toBeNull();
    const shortcutsBtn = [...menu!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Shortcuts");
    expect(shortcutsBtn).toBeUndefined();
    expect(host.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]')).toBeNull();
  });

  it("opens Menu with Settings, Upload JSON, Start afresh, status and Exit to /", async () => {
    await mount("/home");
    await click(buttonByText("Menu"));
    const menu = host.querySelector('[role="menu"][aria-label="App menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.textContent).toContain("Settings");
    expect(menu!.textContent).not.toContain("Extract link to clipboard");
    expect(menu!.textContent).toContain("Upload JSON");
    expect(menu!.textContent).toContain("Start afresh");
    expect(menu!.textContent).toMatch(/Sync: (Local only|Synced|Pending sync|Update ready|Syncing|Syncing…|Sync offline|Reconnect Google Drive|Conflict|Sync error)/);
    const exitBtn = [...menu!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Exit");
    expect(exitBtn).toBeDefined();

    await click(exitBtn);
    expect(latestLocation).toBe("/");
    expect(isGuest()).toBe(false);
    expect(canUseApp()).toBe(false);
  });

  it("Exit from guest session lands and stays on real Landing page, and Continue local preserves workspace", async () => {
    await setGuestMode();
    const guestId = getSessionUserId();
    expect(guestId).toBeTruthy();

    await mount("/home", { realLanding: true });
    await click(buttonByText("Menu"));
    const exitBtn = [...host.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.trim() === "Exit");
    await click(exitBtn);

    expect(latestLocation).toBe("/");
    expect(canUseApp()).toBe(false);
    expect(isLoggedIn()).toBe(false);
    expect(isGuest()).toBe(false);
    expect(host.textContent).toContain("Continue Local");
    expect(host.textContent).toContain("Upload JSON");

    await click(buttonByText("Continue Local"));
    expect(latestLocation).toBe("/home?tab=Home");
    expect(canUseApp()).toBe(true);
    expect(getSessionUserId()).toBe(guestId);
  });

  it("Exit from named JSON session lands on real Landing page, and Continue local restores logged-in identity", async () => {
    await setSession("usr_amani_1", "amani@local", "amani");

    await mount("/home", { realLanding: true });
    await click(buttonByText("Menu"));
    const exitBtn = [...host.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.trim() === "Exit");
    await click(exitBtn);

    expect(latestLocation).toBe("/");
    expect(canUseApp()).toBe(false);
    expect(isLoggedIn()).toBe(false);
    expect(host.textContent).toContain("Continue Local");

    await click(buttonByText("Continue Local"));
    expect(latestLocation).toBe("/home?tab=Home");
    expect(getSessionUserId()).toBe("usr_amani_1");
    expect(isLoggedIn()).toBe(true);
    expect(isGuest()).toBe(false);
  });

  it("Start afresh in Menu clears local data after confirmation", async () => {
    await setGuestMode();
    await db.notes.put({
      id: "old-note",
      folderId: null,
      title: "Old Note",
      body: "Delete me",
      tags: [],
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });
    expect(await db.notes.get("old-note")).toBeDefined();

    await mount("/settings");
    await click(buttonByText("Menu"));
    const startAfreshBtn = [...host.querySelectorAll('[role="menu"] button')].find(
      (b) => b.textContent?.trim() === "Start afresh"
    );
    await click(startAfreshBtn);

    const dialog = host.querySelector('[role="dialog"][aria-label="Start afresh?"]');
    expect(dialog).not.toBeNull();
    const confirmBtn = [...dialog!.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Start afresh"
    );
    await click(confirmBtn);
    await settle(120);

    expect(latestLocation).toBe("/home?tab=Home");
    expect(await db.notes.get("old-note")).toBeUndefined();
  });

  it("Upload JSON in Menu restores snapshot and opens /home", async () => {
    await setGuestMode();
    await mount("/settings");

    const fileInput = host.querySelector('input[type="file"][aria-label="Upload JSON backup"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();

    const snapshot = {
      metadata: {
        version: "1.0",
        exportedAt: new Date().toISOString(),
        appName: "Panga",
        dbVersion: 13,
      },
      identity: {
        userId: "usr_menu_restore",
        username: "mira",
        email: "mira@local",
        loggedIn: true,
      },
      data: {
        notes: [
          {
            id: "restored-from-menu",
            folderId: null,
            title: "Menu Restored Note",
            body: "Hello",
            tags: [],
            createdAt: 1,
            updatedAt: 1,
            syncStatus: "pending",
          },
        ],
        settings: [],
      },
    };
    const file = new File([JSON.stringify(snapshot)], "backup.json", { type: "application/json" });
    Object.defineProperty(fileInput, "files", { value: [file], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(
      () => {
        expect(latestLocation).toBe("/home?tab=Home");
        expect(getSessionUserId()).toBe("usr_menu_restore");
      },
      { timeout: 3000 }
    );
    expect((await db.notes.get("restored-from-menu"))?.title).toBe("Menu Restored Note");
  });

  it("ignores computer keyboard shortcuts (Alt+tab, Ctrl+K, ?) while closing open Menu/Search overlays on Escape", async () => {
    await mount("/home");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { altKey: true, code: "KeyC", key: "ç", bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { altKey: true, code: "KeyN", key: "n", bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, code: "KeyK", key: "k", bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", shiftKey: true, code: "Slash", bubbles: true }));
    });
    expect(latestLocation).toBe("/home");
    expect(host.querySelector(".search-overlay")).toBeNull();
    expect(host.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]')).toBeNull();

    // Open Menu and close it with Escape
    await click(buttonByText("Menu"));
    expect(host.querySelector('[role="menu"][aria-label="App menu"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    });
    expect(host.querySelector('[role="menu"][aria-label="App menu"]')).toBeNull();

    // Open GlobalSearch via custom event and close it with Escape
    await act(async () => {
      window.dispatchEvent(new CustomEvent("panga-open-search"));
    });
    await vi.waitFor(() => expect(host.querySelector(".search-overlay")).not.toBeNull(), { timeout: 5000 });
    await settle();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    });
    expect(host.querySelector(".search-overlay")).toBeNull();
  });

  it("makes Menu Sync & Header sync dot read cloud sync state, triggers cloudSyncActions.syncNow, and warns before Sign out with waiting changes", async () => {
    vi.spyOn(cloudClient, "isCloudConfigured").mockReturnValue(true);
    const syncNowSpy = vi
      .spyOn(useCloudSync.cloudSyncActions, "syncNow")
      .mockResolvedValue({ pushed: true, pulled: true });
    const signOutSpy = vi.spyOn(useCloudSync.cloudSyncActions, "signOutAndClear").mockResolvedValue();
    vi.spyOn(useCloudSync, "useCloudSyncSnapshot").mockReturnValue({
      configured: true,
      user: { id: "u-cloud-1", email: "amani@example.com", displayName: "Amani" },
      authReady: true,
      phase: "pending",
      label: "Pending sync",
      detail: "2 changes waiting to upload.",
      online: true,
      pendingCount: 2,
      deferredCount: 0,
      oversizedSkipped: 0,
      lastSyncedAt: new Date(Date.now() - 180_000).toISOString(),
      error: null,
      conflicts: [],
      firstSignInPrompt: null,
      busy: false,
    });

    await mount("/home");
    const syncBtn = host.querySelector<HTMLButtonElement>(
      "header.app-header .sk-header-brand button.sk-header-sync-dot"
    )!;
    expect(syncBtn.getAttribute("aria-label")).toBe("Sync: Pending sync");
    expect(syncBtn.querySelector(".pg-status-dot")!.getAttribute("data-sync")).toBe("pending");

    await click(syncBtn);
    expect(syncNowSpy).toHaveBeenCalledTimes(1);

    await click(buttonByText("Menu"));
    const menu = host.querySelector('[role="menu"][aria-label="App menu"]')!;
    const dataSyncGroup = menu.querySelector<HTMLElement>('[role="group"][aria-label="Data and sync"]')!;
    const items = [...dataSyncGroup.querySelectorAll<HTMLButtonElement>("button")];
    expect(items).toHaveLength(3);
    expect(items[0].querySelector(".header-menu-label")?.textContent).toBe("Sync: ");
    expect(items[0].querySelector(".header-menu-value")?.textContent).toBe("Pending sync");
    expect(items[1].textContent?.trim()).toBe("Upload JSON");
    expect(items[2].textContent?.trim()).toBe("Start afresh");

    const accountGroup = menu.querySelector<HTMLElement>('[role="group"][aria-label="Account"]')!;
    expect(accountGroup.textContent).toContain("amani@example.com");
    expect(accountGroup.textContent).toContain("Pending sync");
    expect(accountGroup.querySelector(".pg-exit-badge")?.textContent?.trim()).toBe("2");

    const signOutBtn = [...accountGroup.querySelectorAll("button")].find((b) =>
      b.textContent?.trim() === "Sign out"
    );
    expect(signOutBtn).toBeDefined();
    await click(signOutBtn);

    const dialog = host.querySelector('[role="dialog"][aria-label="Sign out with waiting changes?"]');
    expect(dialog).not.toBeNull();
    expect(signOutSpy).not.toHaveBeenCalled();

    const confirmBtn = [...dialog!.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Sign out"
    );
    await click(confirmBtn);
    expect(signOutSpy).toHaveBeenCalledTimes(1);
  });

  it("renders a single Synced row when cloud sync is up to date and Disconnect Google Drive under Media when Drive is connected", async () => {
    vi.spyOn(cloudClient, "isCloudConfigured").mockReturnValue(true);
    vi.spyOn(useCloudSync, "useCloudSyncSnapshot").mockReturnValue({
      configured: true,
      user: { id: "u-cloud-2", email: "amani@example.com", displayName: "Amani" },
      authReady: true,
      phase: "synced",
      label: "Synced",
      detail: "Up to date",
      online: true,
      pendingCount: 0,
      deferredCount: 0,
      oversizedSkipped: 0,
      lastSyncedAt: new Date(Date.now() - 180_000).toISOString(),
      error: null,
      conflicts: [],
      firstSignInPrompt: null,
      busy: false,
    });
    vi.spyOn(googleAuth, "initGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "subscribeGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "getGoogleAuthState").mockReturnValue({
      ready: true,
      user: { uid: "u-drive-1", email: "drive@example.com", displayName: "Drive" },
      hasAccessToken: true,
      needsAuth: false,
      signingIn: false,
      error: null,
    });
    vi.spyOn(googleAuth, "getDriveAccessToken").mockResolvedValue("menu-token");

    await mount("/home");
    const dot = host.querySelector("header.app-header .pg-status-dot")!;
    expect(dot.getAttribute("data-sync")).toBe("synced");

    await click(buttonByText("Menu"));
    const menu = host.querySelector('[role="menu"][aria-label="App menu"]')!;
    const dataSyncGroup = menu.querySelector<HTMLElement>('[role="group"][aria-label="Data and sync"]')!;
    const syncRow = dataSyncGroup.querySelectorAll<HTMLButtonElement>("button")[0];
    expect(syncRow.querySelector(".header-menu-label")?.textContent).toBe("Synced");
    expect(syncRow.querySelector(".header-menu-value")).toBeNull();
    expect(syncRow.querySelector(".header-menu-sub")?.textContent).toMatch(/^Last synced /);

    const mediaGroup = menu.querySelector<HTMLElement>('[role="group"][aria-label="Media"]')!;
    expect(mediaGroup.textContent).toContain("Disconnect Google Drive");
    expect(mediaGroup.textContent).not.toMatch(/sign out|account/i);
  });

  it("opens ThoughtTrain when clicking the header Thoughts button, closes it, and reopens it", async () => {
    await mount("/home");
    expect(document.body.querySelector(".thought-panel")).toBeNull();

    const headerThoughtsBtn = host.querySelector<HTMLButtonElement>('header.app-header button[aria-label="Thoughts"]');
    expect(headerThoughtsBtn).not.toBeNull();

    await click(headerThoughtsBtn);
    await vi.waitFor(() => {
      expect(document.body.querySelector(".thought-panel")).not.toBeNull();
    });

    const closeBtn = document.body.querySelector<HTMLButtonElement>('.thought-panel button[aria-label="Close"]');
    expect(closeBtn).not.toBeNull();
    await click(closeBtn);
    expect(document.body.querySelector(".thought-panel")).toBeNull();

    await click(headerThoughtsBtn);
    await vi.waitFor(() => {
      expect(document.body.querySelector(".thought-panel")).not.toBeNull();
    });
  });

  it("opens ThoughtTrain from both an Orb static Thought tool and the Orb remote ring", async () => {
    updateOrbPrefs({ staticTools: ["search", "tabs", "thought"] });
    await mount("/home");
    expect(document.body.querySelector(".thought-panel")).toBeNull();

    const staticThoughtBtn = document.body.querySelector<HTMLButtonElement>(
      '.pg-orb-compose-bar button[data-static-tool="thought"]'
    );
    expect(staticThoughtBtn).not.toBeNull();
    await click(staticThoughtBtn);
    await vi.waitFor(() => {
      expect(document.body.querySelector(".thought-panel")).not.toBeNull();
    });

    const closeBtn = document.body.querySelector<HTMLButtonElement>('.thought-panel button[aria-label="Close"]');
    await click(closeBtn);
    expect(document.body.querySelector(".thought-panel")).toBeNull();

    // Also verify opening via Orb ring -> Thought button
    const orbBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="panga-orb"]');
    expect(orbBtn).not.toBeNull();
    const PtrEv = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
    await act(async () => {
      orbBtn!.dispatchEvent(new PtrEv("pointerdown", { bubbles: true, cancelable: true, clientX: 200, clientY: 200, pointerId: 1, pointerType: "touch" } as PointerEventInit));
      orbBtn!.dispatchEvent(new PtrEv("pointerup", { bubbles: true, cancelable: true, clientX: 200, clientY: 200, pointerId: 1, pointerType: "touch" } as PointerEventInit));
    });
    const ringThoughtBtn = document.body.querySelector<HTMLButtonElement>(
      '.pg-orb-ring-backdrop button[aria-label="Capture a thought"]'
    );
    expect(ringThoughtBtn).not.toBeNull();
    await click(ringThoughtBtn);
    await vi.waitFor(() => {
      expect(document.body.querySelector(".thought-panel")).not.toBeNull();
    });
  });

  it("replaces Wheel Typer window in Menu with an Orb toggle that hides, persists, and restores the Orb", async () => {
    await mount("/home");
    expect(document.body.querySelector('[data-testid="panga-orb"]')).not.toBeNull();

    await click(buttonByText("Menu"));
    const menu = host.querySelector('[role="menu"][aria-label="App menu"]')!;
    expect(menu).not.toBeNull();
    expect(menu.textContent).not.toContain("Wheel Typer window");

    const orbToggle = [...menu.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().startsWith("Orb:")
    );
    expect(orbToggle).toBeDefined();
    expect(orbToggle!.textContent?.trim()).toBe("Orb: Shown");
    expect(orbToggle!.getAttribute("aria-pressed")).toBe("true");

    await click(orbToggle);
    expect(document.body.querySelector('[data-testid="panga-orb"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="panga-orb-layer"]')).toBeNull();
    expect(getOrbPrefs().hidden).toBe(true);
    expect(document.documentElement.dataset.orbHidden).toBe("true");
    expect(orbToggle!.textContent?.trim()).toBe("Orb: Hidden");
    expect(orbToggle!.getAttribute("aria-pressed")).toBe("false");

    // Remount preserves hidden Orb state
    await act(async () => root?.unmount());
    host.remove();
    root = null;
    await mount("/home");
    expect(document.body.querySelector('[data-testid="panga-orb"]')).toBeNull();

    await click(buttonByText("Menu"));
    const orbToggleAfterReload = [...host.querySelectorAll('[role="menu"] button')].find((b) =>
      b.textContent?.trim().startsWith("Orb:")
    );
    expect(orbToggleAfterReload!.textContent?.trim()).toBe("Orb: Hidden");

    await click(orbToggleAfterReload);
    expect(document.body.querySelector('[data-testid="panga-orb"]')).not.toBeNull();
    expect(getOrbPrefs().hidden).toBe(false);
    expect(document.documentElement.dataset.orbHidden).toBeUndefined();
    expect(orbToggleAfterReload!.textContent?.trim()).toBe("Orb: Shown");
  });

  it("shows Back button left of Panga logo across places (Notes -> Vocabulary -> Settings -> Back -> Vocabulary -> Notes) and clears on workspace switch", async () => {
    await setGuestMode();
    await mount("/home?tab=Notes&folder=f1");
    expect(host.querySelector(".sk-header-back-btn")).toBeNull();

    // Navigate to Vocabulary with params, then Settings.
    await act(async () => {
      window.dispatchEvent(new CustomEvent("panga-navigate", { detail: { to: "/home?tab=Vocabulary&list=v1" } }));
    });
    await settle();
    const backToNotes = host.querySelector<HTMLButtonElement>("button.sk-header-back-btn");
    expect(backToNotes).not.toBeNull();
    expect(backToNotes!.getAttribute("aria-label")).toBe("Back to Notes");
    expect(backToNotes!.getAttribute("title")).toBe("Back to Notes");

    // Change query param within Vocabulary -> stack does not push another Vocabulary.
    await act(async () => {
      window.dispatchEvent(new CustomEvent("panga-navigate", { detail: { to: "/home?tab=Vocabulary&list=v2" } }));
    });
    await settle();
    expect(host.querySelector<HTMLButtonElement>("button.sk-header-back-btn")!.getAttribute("aria-label")).toBe("Back to Notes");

    // Navigate to Settings -> Back button appears left of Panga logo in .sk-header-brand.
    await click(buttonByText("Menu"));
    const settingsLink = [...host.querySelectorAll('[role="menu"] a')].find((a) => a.textContent?.trim() === "Settings");
    await click(settingsLink);
    expect(latestLocation).toBe("/settings");
    const brand = host.querySelector<HTMLElement>(".sk-header-brand")!;
    expect([...brand.children].map((c) => c.tagName.toLowerCase())).toEqual(["button", "a", "button"]);
    const backBtn = brand.children[0] as HTMLButtonElement;
    expect(backBtn.getAttribute("aria-label")).toBe("Back to Vocabulary");

    // Back -> Vocabulary (with latest full URL) -> Back -> Notes (no ping-pong) -> Back hidden.
    await click(backBtn);
    expect(latestLocation).toBe("/home?tab=Vocabulary&list=v2");
    const backBtn2 = host.querySelector<HTMLButtonElement>("button.sk-header-back-btn")!;
    expect(backBtn2.getAttribute("aria-label")).toBe("Back to Notes");

    await click(backBtn2);
    expect(latestLocation).toBe("/home?tab=Notes&folder=f1");
    expect(host.querySelector(".sk-header-back-btn")).toBeNull();

    // Navigating again populates Back button, and switching workspaces clears it.
    await act(async () => {
      window.dispatchEvent(new CustomEvent("panga-navigate", { detail: { to: "/settings" } }));
    });
    await settle();
    expect(host.querySelector(".sk-header-back-btn")).not.toBeNull();
    const secondWs = await createWorkspace("Work2");
    await switchWorkspace(secondWs.id);
    await settle();
    expect(host.querySelector(".sk-header-back-btn")).toBeNull();
  });

  it("returns directly from Links to Notes when clicking the header Back button", async () => {
    await setGuestMode();
    await mount("/home?tab=Notes");
    expect(host.querySelector(".sk-header-back-btn")).toBeNull();

    await act(async () => {
      window.dispatchEvent(new CustomEvent("panga-navigate", { detail: { to: "/home?tab=Links" } }));
    });
    await settle();
    expect(latestLocation).toBe("/home?tab=Links");

    const backBtn = host.querySelector<HTMLButtonElement>("button.sk-header-back-btn");
    expect(backBtn).not.toBeNull();
    expect(backBtn!.getAttribute("aria-label")).toBe("Back to Notes");

    await click(backBtn);
    expect(latestLocation).toBe("/home?tab=Notes");
    expect(host.querySelector(".sk-header-back-btn")).toBeNull();
  });
});

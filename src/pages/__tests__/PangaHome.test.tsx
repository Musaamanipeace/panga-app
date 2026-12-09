import "fake-indexeddb/auto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import PangaHome from "../PangaHome";
import { ensureSeedData, db } from "../../data/db";
import * as googleAuth from "../../sync/googleAuth";
import { saveDriveSyncBaseline } from "../../sync/googleDriveSync";
import { resetDriveSyncRuntime } from "../../sync/syncStatus";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

async function mount(url = "/home") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <PangaHome />
      </MemoryRouter>
    );
  });
  await settle();
}

async function settle(ms = 60) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error("element not found");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

const byText = (text: string, sel = "button") => [...host.querySelectorAll(sel)].find((e) => e.textContent?.trim().startsWith(text));

beforeAll(async () => {
  localStorage.setItem("panga_guest", "1");
  await ensureSeedData();
  if (await db.noteFolders.count() === 0) {
    await db.noteFolders.add({ id: "folder_inbox", title: "Inbox", parentFolderId: null, order: 0, createdAt: Date.now(), updatedAt: Date.now(), syncStatus: "synced" });
  }
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  vi.restoreAllMocks();
  resetDriveSyncRuntime();
  localStorage.removeItem("panga_drive_local_mutation_at");
  localStorage.removeItem("panga_drive_sync_baseline_u-sync-test");
});

describe("Panga home (smoke)", () => {
  it("saves a categorised note", async () => {
    await mount("/home?tab=Notes");
    await settle(120);
    await click(host.querySelector('button[aria-label="Add note"]'));
    await settle(50);
    const body = host.querySelector('textarea[placeholder="Write your note"]') as HTMLTextAreaElement;
    await type(body, "remember the meeting agenda");
    await click(byText("Save note"));
    await settle(100);
    // After saving, going back shows the note card in the list.
    await click(host.querySelector('button[aria-label="Back to notes"]'));
    expect(host.textContent).toContain("remember the meeting agenda");
  });

  it("saves pasted text into the Clipboard tab", async () => {
    await mount("/home?tab=Clipboard");
    await click(host.querySelector('button[aria-label="Paste from clipboard"]'));
    const box = document.body.querySelector('textarea[aria-label="Clipboard text"]') as HTMLTextAreaElement;
    expect(box).not.toBeNull();
    await act(async () => {
      const ev = new Event("paste", { bubbles: true, cancelable: true }) as any;
      ev.clipboardData = { getData: () => "copied snippet 123" };
      box.dispatchEvent(ev);
    });
    await settle(120);
    expect(host.textContent).toContain("copied snippet 123");
  });

  it("opens TaskFlow directly to unified tasks (no lists or folders) and provides Copy actions for each task item", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { addSubtask, createTask } = await import("../../data/tasks");

    const sweep = await createTask({ listId: null, title: "sweep" });
    await addSubtask(sweep.id, "broom porch");
    await createTask({ listId: null, title: "mop" });
    await createTask({ listId: null, title: "dig" });

    await mount("/home?tab=Task%20lists");
    await settle(120);
    expect(host.textContent).toContain("sweep");
    expect(host.textContent).toContain("mop");
    expect(host.textContent).toContain("dig");
    expect(host.querySelector(".folder-card")).toBeNull();
    expect(byText("Add folder")).toBeUndefined();
    expect(byText("New list")).toBeUndefined();

    // Copy individual tasks via CardActionMenu
    const mopCardBtn = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) =>
      b.textContent?.includes("mop")
    );
    await click(mopCardBtn);
    const mopMenu = document.body.querySelector('[role="menu"]')!;
    await click([...mopMenu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy"));
    expect(writeText).toHaveBeenCalledWith("mop");

    const sweepCardBtn = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) =>
      b.textContent?.includes("sweep")
    );
    await click(sweepCardBtn);
    const sweepMenu = document.body.querySelector('[role="menu"]')!;
    await click([...sweepMenu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy"));
    expect(writeText).toHaveBeenCalledWith("sweep\n  - [ ] broom porch");
  });

  it("hosts Lists under the Notes tab where you can add a note or a list, and keeps legacy ?tab=Lists compatible", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { createSavedList, addSavedListItem } = await import("../../data/lists");
    const list = await createSavedList({ title: "Addresses" });
    await addSavedListItem({ listId: list.id, text: "221B Baker St" });

    // Inside Notes tab, bottom nav offers Notes, Folders, Lists AND top control lets you create a new list right away
    await mount("/home?tab=Notes");
    await settle(80);
    const notesTabs = [...host.querySelectorAll<HTMLButtonElement>('.sk-bottom-bar [role="tab"]')].map((b) =>
      b.textContent?.trim()
    );
    expect(notesTabs).toEqual(["Notes", "Folders", "Lists"]);
    expect(host.querySelector('button[aria-label="Add note"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="New list"]')).not.toBeNull();

    // Creating a list from Notes via "+ New list" opens the new list inside Notes -> Lists
    await click(host.querySelector('button[aria-label="New list"]'));
    const listInput = document.body.querySelector<HTMLInputElement>('input[aria-label="New list name"]')!;
    expect(listInput).not.toBeNull();
    await type(listInput, "Weekend Packing");
    await click(listInput.closest("form")!.querySelector('button[type="submit"]'));
    await settle(80);
    expect(host.textContent).toContain("Weekend Packing");

    // Unmount and verify legacy /home?tab=Lists routes into Notes' Lists view with copy and no checkboxes
    await act(async () => root?.unmount());
    host.remove();
    root = null;

    await mount("/home?tab=Lists");
    await settle(80);

    expect(host.textContent).toContain("Addresses");
    await click([...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) => b.textContent?.includes("Addresses")));
    expect(host.textContent).toContain("221B Baker St");
    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);

    const itemCardBtn = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) =>
      b.textContent?.includes("221B Baker St")
    );
    await click(itemCardBtn);
    const itemMenu = document.body.querySelector('[role="menu"]')!;
    await click([...itemMenu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy"));
    expect(writeText).toHaveBeenCalledWith("221B Baker St");
  });

  it("no longer has a Proofread tab; Grammar & Spelling is offered inside Notes", async () => {
    await mount("/home?tab=Notes");
    await settle(150);
    expect(byText("Proofread", ".chip")).toBeUndefined();
    await click(host.querySelector('button[aria-label="Add note"]'));
    expect(byText("Grammar & Spelling")).toBeDefined();
  });

  it("renders Quick links and section cards on Home overview, omits inline Thought tracker and AI CommandBox, and wires ?capture=1 to Thought train", async () => {
    const openThoughtsListener = vi.fn();
    window.addEventListener("panga-open-thoughts", openThoughtsListener);
    try {
      await mount("/home?tab=Home&capture=1");
      await settle(180);

      expect(host.querySelector(".pg-chips")).toBeNull();
      expect(host.querySelector('[aria-label="All sections"]')).not.toBeNull();
      const quickLinks = host.querySelector('[aria-label="Quick links"]');
      expect(quickLinks).not.toBeNull();
      expect(quickLinks?.querySelector(".shortcuts-title")?.textContent).toBe("Quick links");

      // Inline homepage Thought tracker & AI CommandBox are no longer rendered on /home.
      expect(host.querySelector('textarea[placeholder*="Tell Panga what to do"]')).toBeNull();
      expect(host.querySelector("#panga-capture-input")).toBeNull();
      expect(openThoughtsListener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("panga-open-thoughts", openThoughtsListener);
    }
  });

  it("renders the actionable Sync status button next to TabSelector at the top of Home without a duplicate bottom card", async () => {
    await mount("/home?tab=Home");
    const leftGroup = host.querySelector(".sk-section-row .sk-section-left");
    expect(leftGroup).not.toBeNull();
    const tabTrigger = leftGroup!.querySelector("button.sk-tab-trigger");
    const statusBtn = leftGroup!.querySelector<HTMLButtonElement>("button.pg-connection-status.sk-section-sync");
    expect(tabTrigger).not.toBeNull();
    expect(statusBtn).not.toBeNull();
    expect(statusBtn!.textContent).toContain("Local only");
    expect(statusBtn!.dataset.sync).toBe("local");
    expect(statusBtn!.querySelector(".pg-status-dot")?.getAttribute("data-sync")).toBe("local");
    // No duplicate Sync status card at the bottom of Home overview.
    expect([...host.querySelectorAll(".sk-card")].some((el) => el.textContent?.includes("Sync:"))).toBe(false);

    await act(async () => root?.unmount());
    host.remove();
    root = null;

    saveDriveSyncBaseline({
      uid: "u-sync-test",
      fileId: "file-1",
      fileName: "panga-backup.json",
      remoteModifiedTime: "2026-11-29T10:00:00.000Z",
      lastSyncedAt: new Date(Date.now() + 60_000).toISOString(),
      lastSyncedDigest: "abc_10",
    });
    vi.spyOn(googleAuth, "getGoogleAuthState").mockReturnValue({
      ready: true,
      user: { uid: "u-sync-test", email: "user@example.com", displayName: "User" },
      hasAccessToken: true,
      needsAuth: false,
      signingIn: false,
      error: null,
    });

    await mount("/home?tab=Home");
    const signedInBtn = host.querySelector<HTMLButtonElement>(
      ".sk-section-row .sk-section-left button.pg-connection-status.sk-section-sync"
    )!;
    const dot = signedInBtn.querySelector(".pg-status-dot")!;
    expect(signedInBtn.textContent).toContain("Synced");
    expect(dot.getAttribute("data-sync")).toBe("synced");

    await act(async () => {
      localStorage.setItem("panga_drive_local_mutation_at", String(Date.now() + 120_000));
      window.dispatchEvent(new Event("panga-local-mutated"));
    });
    expect(signedInBtn.textContent).toContain("Pending sync");
    expect(dot.getAttribute("data-sync")).toBe("pending");

    const onlineSpy = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(signedInBtn.textContent).toContain("Sync offline");
    expect(dot.getAttribute("data-sync")).toBe("offline");

    onlineSpy.mockReturnValue(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(signedInBtn.textContent).toContain("Pending sync");

    const syncRequestSpy = vi.fn();
    window.addEventListener("panga-drive-sync-request", syncRequestSpy);
    try {
      await click(signedInBtn);
      expect(syncRequestSpy).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("panga-drive-sync-request", syncRequestSpy);
    }
  });

  it("opens What each tab does popup from Home pencil menu and explains all Home tabs and Panga apps", async () => {
    await mount("/home?tab=Home");
    const pageActionsBtn = host.querySelector('button[aria-label="Page actions"]');
    expect(pageActionsBtn).not.toBeNull();
    await click(pageActionsBtn);

    const menu = document.body.querySelector('[role="menu"][aria-label="Page actions"]')!;
    const guideBtn = [...menu.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("What each tab does")
    );
    expect(guideBtn).toBeDefined();
    await click(guideBtn);

    const dialog = document.body.querySelector('[role="dialog"][aria-label="What each tab does"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("TaskFlow");
    expect(dialog?.textContent).toContain("Notes");
    expect(dialog?.textContent).toContain("Links");
    expect(dialog?.textContent).toContain("Track record");
    expect(dialog?.textContent).toContain("Panga apps");
    expect(dialog?.textContent).not.toContain("Alt+");

    const closeBtn = dialog?.querySelector('button[aria-label="Close What each tab does"]');
    await click(closeBtn);
    expect(document.body.querySelector('[role="dialog"][aria-label="What each tab does"]')).toBeNull();
  });
});

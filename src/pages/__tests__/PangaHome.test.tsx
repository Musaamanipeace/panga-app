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
    await settle(1000);
    await click(byText("Add note"));
    await settle(50);
    const body = host.querySelector('textarea[placeholder="Write your note"]') as HTMLTextAreaElement;
    await type(body, "remember the meeting agenda");
    await click(byText("Save note"));
    await settle(100);
    // After saving, going back shows the note in the list.
    await click(byText("Back"));
    expect(host.textContent).toContain("remember the meeting agenda");
  });

  it("saves pasted text into the Clipboard tab", async () => {
    await mount("/home?tab=Clipboard");
    const box = host.querySelector("textarea.pg-wide") as HTMLTextAreaElement;
    await act(async () => {
      const ev = new Event("paste", { bubbles: true, cancelable: true }) as any;
      ev.clipboardData = { getData: () => "copied snippet 123" };
      box.dispatchEvent(ev);
    });
    await settle(120);
    expect(host.textContent).toContain("copied snippet 123");
  });

  it("shows flat task lists (no folders), opens a list's tasks, and provides Copy buttons for the list and each task item", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { createTaskList } = await import("../../data/taskLists");
    const { addSubtask, createTask } = await import("../../data/tasks");

    const list = await createTaskList({ title: "compound" });
    const sweep = await createTask({ listId: list.id, title: "sweep" });
    await addSubtask(sweep.id, "broom porch");
    await createTask({ listId: list.id, title: "mop" });
    await createTask({ listId: list.id, title: "dig" });

    await mount("/home?tab=Task%20lists");
    await settle(120);
    expect(host.textContent).toContain("compound");
    expect(host.querySelector(".folder-card")).toBeNull();
    expect(byText("Add folder")).toBeUndefined();

    const row = [...host.querySelectorAll(".tl-row")].find((b) => b.textContent?.includes("compound"));
    await click(row);
    await settle(80);
    expect(host.textContent).toContain("sweep");
    expect(host.textContent).toContain("mop");
    expect(host.textContent).toContain("dig");

    const listCopyBtn = host.querySelector('.tl-head-actions button[title="Copy compound"]');
    expect(listCopyBtn).not.toBeNull();
    await click(listCopyBtn);
    expect(writeText).toHaveBeenCalledWith(
      "# compound\n- [ ] sweep\n  - [ ] broom porch\n- [ ] mop\n- [ ] dig"
    );

    const mopCopyBtn = host.querySelector('.tl-task-actions button[title="Copy mop"]');
    expect(mopCopyBtn).not.toBeNull();
    await click(mopCopyBtn);
    expect(writeText).toHaveBeenCalledWith("mop");

    const sweepCopyBtn = host.querySelector('.tl-task-actions button[title="Copy sweep"]');
    expect(sweepCopyBtn).not.toBeNull();
    await click(sweepCopyBtn);
    expect(writeText).toHaveBeenCalledWith("sweep\n  - [ ] broom porch");
  });

  it("renders a dedicated Lists tab with per-item copy controls and no checkboxes", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { createSavedList, addSavedListItem } = await import("../../data/lists");
    const list = await createSavedList({ title: "Addresses" });
    await addSavedListItem({ listId: list.id, text: "221B Baker St" });

    await mount("/home");
    const listsChip = [...host.querySelectorAll("nav.pg-chips .chip")].find(
      (b) => b.textContent?.trim() === "Lists"
    );
    expect(listsChip).toBeDefined();
    await click(listsChip);
    await settle(80);

    expect(host.textContent).toContain("Addresses");
    await click([...host.querySelectorAll(".tl-row")].find((b) => b.textContent?.includes("Addresses")));
    expect(host.textContent).toContain("221B Baker St");
    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);

    const itemCopyBtn = host.querySelector('.pl-item-actions button[title="Copy 221B Baker St"]');
    expect(itemCopyBtn).not.toBeNull();
    await click(itemCopyBtn);
    expect(writeText).toHaveBeenCalledWith("221B Baker St");
  });

  it("no longer has a Proofread tab; Grammar & Spelling is offered inside Notes", async () => {
    await mount("/home?tab=Notes");
    await settle(300);
    expect(byText("Proofread", ".chip")).toBeUndefined();
    await click(byText("Add note"));
    expect(byText("Grammar & Spelling")).toBeDefined();
  });

  it("places Quick links statically atop /home, omits inline Thought tracker and AI CommandBox, and wires ?capture=1 to Thought train", async () => {
    const openThoughtsListener = vi.fn();
    window.addEventListener("panga-open-thoughts", openThoughtsListener);
    try {
      await mount("/home?capture=1");
      await settle(180);

      const children = [...host.querySelectorAll(".pg-home > *")];
      const headIdx = children.findIndex((el) => el.classList.contains("pg-head"));
      const quickLinksIdx = children.findIndex((el) => el.getAttribute("aria-label") === "Quick links");
      const chipsIdx = children.findIndex((el) => el.classList.contains("pg-chips"));

      expect(headIdx).toBe(0);
      expect(quickLinksIdx).toBe(1);
      expect(chipsIdx).toBeGreaterThan(quickLinksIdx);
      expect(children[quickLinksIdx].querySelector(".shortcuts-title")?.textContent).toBe("Quick links");

      // Inline homepage Thought tracker & AI CommandBox are no longer rendered on /home.
      expect(host.querySelector('textarea[placeholder*="Tell Panga what to do"]')).toBeNull();
      expect(host.querySelector("#panga-capture-input")).toBeNull();
      expect(openThoughtsListener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("panga-open-thoughts", openThoughtsListener);
    }
  });

  it("replaces the duplicate Panga heading and Online/Offline label with live Sync status", async () => {
    await mount("/home");
    const head = host.querySelector(".pg-head");
    expect(head).not.toBeNull();
    expect(head!.querySelector("h1")).toBeNull();
    const status = head!.querySelector(".pg-connection-status");
    expect(status).not.toBeNull();
    expect(status!.textContent).toContain("Local only");
    expect(status!.getAttribute("data-sync")).toBe("local");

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

    await mount("/home");
    const signedInStatus = host.querySelector(".pg-head .pg-connection-status");
    expect(signedInStatus).not.toBeNull();
    expect(signedInStatus!.textContent).toContain("Synced");
    expect(signedInStatus!.getAttribute("data-sync")).toBe("synced");

    await act(async () => {
      localStorage.setItem("panga_drive_local_mutation_at", String(Date.now() + 120_000));
      window.dispatchEvent(new Event("panga-local-mutated"));
    });
    expect(signedInStatus!.textContent).toContain("Pending sync");
    expect(signedInStatus!.getAttribute("data-sync")).toBe("pending");

    const onlineSpy = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(signedInStatus!.textContent).toContain("Sync offline");
    expect(signedInStatus!.getAttribute("data-sync")).toBe("offline");

    onlineSpy.mockReturnValue(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(signedInStatus!.textContent).toContain("Pending sync");
    expect(signedInStatus!.tagName).toBe("BUTTON");

    const syncRequestSpy = vi.fn();
    window.addEventListener("panga-drive-sync-request", syncRequestSpy);
    try {
      await act(async () => {
        (signedInStatus as HTMLButtonElement).click();
      });
      expect(syncRequestSpy).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("panga-drive-sync-request", syncRequestSpy);
    }
  });

  it("opens What each tab does popup from Home header and explains all Home tabs and Panga apps", async () => {
    await mount("/home");
    const guideBtn = host.querySelector('button[aria-label="What each tab does"]');
    expect(guideBtn).not.toBeNull();
    await click(guideBtn);

    const dialog = document.body.querySelector('[role="dialog"][aria-label="What each tab does"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Task lists");
    expect(dialog?.textContent).toContain("Notes");
    expect(dialog?.textContent).toContain("Track record");
    expect(dialog?.textContent).toContain("Panga apps");

    const closeBtn = dialog?.querySelector('button[aria-label="Close What each tab does"]');
    await click(closeBtn);
    expect(document.body.querySelector('[role="dialog"][aria-label="What each tab does"]')).toBeNull();
  });
});

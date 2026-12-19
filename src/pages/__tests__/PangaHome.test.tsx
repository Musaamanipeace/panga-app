import "fake-indexeddb/auto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import PangaHome from "../PangaHome";
import { ensureSeedData, db } from "../../data/db";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

let latestLocation = "";

function LocationTracker() {
  const loc = useLocation();
  latestLocation = `${loc.pathname}${loc.search}`;
  return null;
}

async function mount(url = "/home") {
  latestLocation = url;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <LocationTracker />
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

const inBody = (text: string) => [...document.body.querySelectorAll("button")].find((e) => e.textContent?.trim() === text);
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
});

describe("Panga home (smoke)", () => {
  it("saves a categorised note", async () => {
    await mount("/home?tab=Notes");
    await vi.waitFor(() => expect(document.body.querySelector('button[aria-label="Add note"]')).not.toBeNull(), { timeout: 5000 });
    await click(document.body.querySelector('button[aria-label="Add note"]'));
    await click(inBody("New note"));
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
    await click(document.body.querySelector('button[aria-label="Paste from clipboard"]'));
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

    // Stage C: Copy for tasks lives inside the ⋯ CardActionMenu
    const writeTextSpy = writeText;
    const mopCardBtn = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) =>
      b.textContent?.includes("mop")
    );
    await click(mopCardBtn?.closest(".sk-card")?.querySelector("button.sk-dots-btn"));
    await click([...document.body.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.trim() === "Copy"));
    expect(writeTextSpy).toHaveBeenCalledWith("mop");

    const sweepCardBtn = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) =>
      b.textContent?.includes("sweep")
    );
    await click(sweepCardBtn?.closest(".sk-card")?.querySelector("button.sk-dots-btn"));
    await click([...document.body.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.trim() === "Copy"));
    expect(writeTextSpy).toHaveBeenCalledWith("sweep\n  - [ ] broom porch");
  });

  it("separates Lists from Notes into its own top-level tab and redirects legacy ?tab=Notes&view=lists", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { createSavedList, addSavedListItem } = await import("../../data/lists");
    const list = await createSavedList({ title: "Addresses" });
    await addSavedListItem({ listId: list.id, text: "221B Baker St" });

    // Inside Notes tab, bottom nav offers only Notes and Folders (no Lists tab or + New list button)
    await mount("/home?tab=Notes");
    await settle(80);
    const notesTabs = [...host.querySelectorAll<HTMLButtonElement>('.sk-bottom-bar [role="tab"]')].map((b) =>
      b.textContent?.trim()
    );
    expect(notesTabs).toEqual(["Notes", "Folders"]);
    expect(document.body.querySelector('button[aria-label="Add note"]')).not.toBeNull();
    expect(document.body.querySelector('button[aria-label="New list"]')).toBeNull();

    // Unmount and mount standalone /home?tab=Lists
    await act(async () => root?.unmount());
    host.remove();
    root = null;

    await mount("/home?tab=Lists");
    await settle(80);

    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Lists");
    expect(host.textContent).toContain("Addresses");

    // Creating a list inside /home?tab=Lists works via its own + button
    await click(document.body.querySelector('button[aria-label="New list"]'));
    const listInput = document.body.querySelector<HTMLInputElement>('input[aria-label="New list name"]')!;
    expect(listInput).not.toBeNull();
    await type(listInput, "Weekend Packing");
    await click(listInput.closest("form")!.querySelector('button[type="submit"]'));
    await settle(80);
    expect(host.textContent).toContain("Weekend Packing");
    await click(host.querySelector('button[aria-label="Back to lists"]'));

    await click([...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) => b.textContent?.includes("Addresses")));
    expect(host.textContent).toContain("221B Baker St");
    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);

    const itemCardBtn = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((b) =>
      b.textContent?.includes("221B Baker St")
    );
    await click(itemCardBtn?.closest(".sk-card")?.querySelector("button.sk-dots-btn"));
    await click([...document.body.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.trim() === "Copy"));
    expect(writeText).toHaveBeenCalledWith("221B Baker St");

    // Verify legacy /home?tab=Notes&view=lists&list=<id> redirects to /home?tab=Lists&list=<id>
    await act(async () => root?.unmount());
    host.remove();
    root = null;

    await mount(`/home?tab=Notes&view=lists&list=${encodeURIComponent(list.id)}`);
    await settle(80);
    expect(latestLocation).toBe(`/home?tab=Lists&list=${encodeURIComponent(list.id)}`);
    expect(host.textContent).toContain("221B Baker St");
  });

  it("no longer has a Proofread tab; Grammar & Spelling is offered inside Notes", async () => {
    await mount("/home?tab=Notes");
    await settle(150);
    expect(byText("Proofread", ".chip")).toBeUndefined();
    await click(document.body.querySelector('button[aria-label="Add note"]'));
    await click(inBody("New note"));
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

  it("keeps Home free of duplicate Sync status controls inside SectionShell and bottom cards", async () => {
    await mount("/home?tab=Home");
    const steppers = host.querySelector(".sk-stacked-steppers");
    expect(steppers).not.toBeNull();
    expect(steppers!.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')).not.toBeNull();
    expect(steppers!.querySelector(".sk-section-sync")).toBeNull();
    expect([...host.querySelectorAll(".sk-card")].some((el) => el.textContent?.includes("Sync:"))).toBe(false);
  });

  it("opens What each tab does popup from Home actions menu and explains all Home tabs including Vocabulary and Wheel Typer", async () => {
    await mount("/home?tab=Home");
    const pageActionsBtn = host.querySelector('button[aria-label="Screen actions"]');
    expect(pageActionsBtn).not.toBeNull();
    await click(pageActionsBtn);

    const menu = document.body.querySelector('[role="menu"][aria-label="Screen actions"]')!;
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
    expect(dialog?.textContent).toContain("Vocabulary");
    expect(dialog?.textContent).toContain("Wheel Typer");
    expect(dialog?.textContent).not.toContain("Panga apps");
    expect(dialog?.textContent).not.toContain("Alt+");

    const closeBtn = dialog?.querySelector('button[aria-label="Close What each tab does"]');
    await click(closeBtn);
    expect(document.body.querySelector('[role="dialog"][aria-label="What each tab does"]')).toBeNull();
  });

  it("renders Home overview on bare /home, keeps /home?task=ID and /home?tab=TaskFlow on TaskFlow, and lands on /home?tab=Home when switching workspace", async () => {
    await mount("/home");
    await settle(100);
    expect(host.querySelector('[aria-label="All sections"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Home");

    await act(async () => root?.unmount());
    host.remove();
    root = null;

    await mount("/home?task=t_legacy_1");
    await settle(100);
    expect(host.querySelector('[aria-label="All sections"]')).toBeNull();
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("TaskFlow");

    await act(async () => root?.unmount());
    host.remove();
    root = null;

    await mount("/home?tab=TaskFlow");
    await settle(100);
    expect(host.querySelector('[aria-label="All sections"]')).toBeNull();
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("TaskFlow");

    await act(async () => root?.unmount());
    host.remove();
    root = null;

    const { createWorkspace } = await import("../../data/workspaces");
    await createWorkspace("Work Switch Target");

    await mount("/home?tab=Notes");
    await settle(120);
    const wsTrigger = host.querySelector<HTMLButtonElement>('[data-testid="workspace-selector"] .sk-scroll-chip-active');
    expect(wsTrigger).not.toBeNull();
    await click(wsTrigger);

    const dlg = document.body.querySelector('[data-testid="workspace-manage-dialog"]')!;
    const wsChoice = [...dlg.querySelectorAll<HTMLButtonElement>(".sk-ws-name-btn")].find((b) =>
      b.textContent?.includes("Work Switch Target")
    );
    expect(wsChoice).toBeDefined();
    await click(wsChoice);
    await settle(120);
    expect(latestLocation).toBe("/home?tab=Home");
    expect(host.querySelector('[aria-label="All sections"]')).not.toBeNull();
  });

  it("shows the number of saved items per tab on the Home overview and updates when items change", async () => {
    const { clearAllLocalData } = await import("../../data/db");
    const { createTask } = await import("../../data/tasks");
    const { createNote } = await import("../../data/notes");
    const { createLink } = await import("../../data/links");
    const { createSavedList } = await import("../../data/lists");
    const { addClip } = await import("../../data/clips");
    const { saveVocabWord } = await import("../../data/pangaApps");

    await clearAllLocalData();
    await createTask({ listId: null, title: "Active task" });
    await db.tasks.add({
      id: "done-task-1",
      listId: null,
      parentId: null,
      title: "Completed task",
      notes: "",
      status: "completed",
      completed: true,
      dueDate: null,
      order: 1,
      tags: [],
      completedAt: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      syncStatus: "synced",
    });
    await createNote({ folderId: null, title: "First note", body: "Hello" });
    await createLink({ folderId: null, title: "Example", url: "https://example.com" });
    await createSavedList({ title: "Groceries" });
    await addClip("Clipped snippet");
    await saveVocabWord({ word: "lucid", meaning: "clear" });

    await mount("/home?tab=Home");

    const countOf = (tabId: string) =>
      host.querySelector(`[data-testid="home-tab-card-${tabId}"] .sk-home-card-count`)?.textContent?.trim();

    await vi.waitFor(() => {
      expect(countOf("TaskFlow")).toBe("2");
      expect(countOf("Notes")).toBe("1");
      expect(countOf("Lists")).toBe("1");
      expect(countOf("Links")).toBe("1");
      expect(countOf("Clipboard")).toBe("1");
      expect(countOf("Media")).toBe("0");
      expect(countOf("Vocabulary")).toBe("1");
      expect(countOf("Daily insights")).toBe("0");
      expect(countOf("Track record")).toBe("1");
    });

    expect(countOf("Wheel Typer")).toBeUndefined();
    expect(countOf("settings")).toBeUndefined();

    await act(async () => {
      await createNote({ folderId: null, title: "Second note", body: "World" });
    });
    await vi.waitFor(() => {
      expect(countOf("Notes")).toBe("2");
    });
  });
});

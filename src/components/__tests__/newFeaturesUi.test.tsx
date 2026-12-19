import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { resetGuestSession } from "../../auth/session";
import { db, switchWorkspaceDb } from "../../data/db";
import { addThought } from "../../data/thoughts";
import { createNote } from "../../data/notes";
import { createWorkspace, switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, replaceWorkspaceEntries } from "../../data/workspaceState";
import NotesPanel from "../home/NotesPanel";
import ThoughtStream from "../home/ThoughtStream";
import GlobalSearch from "../GlobalSearch";
import WorkspaceSwitcher from "../WorkspaceSwitcher";
import { ConfirmDialogHost, ToastContainer } from "../ui";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function renderNode(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(node);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });
}

describe("Notes editor persistence, 5-item Thought history & copy, cross-workspace Search, and Add workspace controls", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await resetGuestSession();
    replaceWorkspaceEntries([{ id: DEFAULT_WORKSPACE_ID, name: "Main" }]);
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    await db.open();
    await Promise.all([db.notes.clear(), db.noteFolders.clear(), db.trainOfThought.clear(), db.drafts.clear()]);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount());
    }
    host?.remove();
    root = null;
    host = null;
    vi.restoreAllMocks();
  });

  it("opens NotesPanel card list when clean and restores unsaved draft straight into editor across unmount/remount", async () => {
    await renderNode(
      <MemoryRouter>
        <NotesPanel />
        <ConfirmDialogHost />
      </MemoryRouter>
    );

    expect(host!.querySelector('input[aria-label="Note title"]')).toBeNull();
    const addNoteBtn = document.body.querySelector<HTMLButtonElement>('button[aria-label="Add note"]')!;
    expect(addNoteBtn).not.toBeNull();
    await act(async () => {
      addNoteBtn.click();
    });
    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
        .find((b) => b.textContent?.trim() === "New note")
        ?.click();
    });

    const titleInput = host!.querySelector<HTMLInputElement>('input[aria-label="Note title"]');
    const bodyInput = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]');
    expect(titleInput).not.toBeNull();
    expect(bodyInput).not.toBeNull();

    // Update note title and body via React synthetic change
    const setNativeValue = (el: HTMLInputElement | HTMLTextAreaElement, val: string) => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
      setter.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    await act(async () => {
      setNativeValue(titleInput!, "Draft across reload");
      setNativeValue(bodyInput!, "Still here after unmount");
    });

    // Wait past the 200ms debounce, then unmount and remount
    await act(async () => {
      await new Promise((r) => setTimeout(r, 250));
      root!.unmount();
    });
    host!.remove();
    root = null;

    await renderNode(
      <MemoryRouter>
        <NotesPanel />
        <ConfirmDialogHost />
      </MemoryRouter>
    );

    expect(host!.querySelector<HTMLInputElement>('input[aria-label="Note title"]')?.value).toBe("Draft across reload");
    expect(host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]')?.value).toBe("Still here after unmount");
  });

  it("caps ThoughtStream at 5 items before 'Show history (6)' -> 'Show fewer' and includes a Copy button per thought", async () => {
    for (let i = 1; i <= 6; i++) {
      await addThought(`Thought number ${i}`);
      await new Promise((r) => setTimeout(r, 5));
    }

    await renderNode(
      <MemoryRouter>
        <ThoughtStream />
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>
    );

    expect(host!.querySelectorAll("li.pg-row")).toHaveLength(5);
    const historyBtn = [...host!.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Show history (6)")
    );
    expect(historyBtn).toBeDefined();

    // Verify per-item Copy button exists
    const copyBtns = [...host!.querySelectorAll('button[aria-label="Copy"], button')].filter(
      (b) => b.textContent?.trim() === "Copy" || b.getAttribute("aria-label") === "Copy"
    );
    expect(copyBtns.length).toBeGreaterThanOrEqual(5);

    await act(async () => {
      historyBtn!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(host!.querySelectorAll("li.pg-row")).toHaveLength(6);
    expect(host!.textContent).toContain("Show fewer");
  });

  it("searches across other workspaces in GlobalSearch, labels the workspace, and switches on click", async () => {
    const dev = await createWorkspace("Backend Lab");
    await createNote({ folderId: null, title: "Postgres connection pool", body: "Max connections 20" });
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    await renderNode(
      <MemoryRouter>
        <GlobalSearch />
      </MemoryRouter>
    );

    const trigger = host!.querySelector<HTMLButtonElement>("button.global-search-trigger")!;
    await act(async () => {
      trigger.click();
    });

    const input = host!.querySelector<HTMLInputElement>('input[aria-label="Search across all workspaces"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Postgres");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    const card = host!.querySelector<HTMLButtonElement>("button.search-card");
    expect(card).not.toBeNull();
    expect(card!.querySelector(".search-card-ws")?.textContent).toBe("Backend Lab");

    await act(async () => {
      card!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const { getActiveWorkspaceId } = await import("../../data/workspaceState");
    expect(getActiveWorkspaceId()).toBe(dev.id);
  });

  it("opens the workspace dialog with New workspace form via the trailing '+' chip and closes on Escape", async () => {
    await renderNode(
      <>
        <WorkspaceSwitcher onChanged={() => {}} />
        <ConfirmDialogHost />
      </>
    );

    const addChip = host!.querySelector<HTMLButtonElement>('[data-testid="workspace-add-chip"]');
    expect(addChip).not.toBeNull();

    await act(async () => {
      addChip!.click();
    });

    const dialog = document.body.querySelector('[data-testid="workspace-manage-dialog"]');
    expect(dialog).not.toBeNull();
    const nameInput = dialog!.querySelector<HTMLInputElement>("#sk-ws-new-input");
    expect(nameInput).not.toBeNull();
    expect(dialog!.querySelector("input.workspace-search")).toBeNull();
    expect(dialog!.querySelector('input[aria-label^="Select "]')).toBeNull();

    // First Escape cancels the inline New workspace form while keeping the dialog open.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.body.querySelector("#sk-ws-new-input")).toBeNull();
    expect(document.body.querySelector('[data-testid="workspace-manage-dialog"]')).not.toBeNull();

    // Second Escape closes the dialog itself.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.body.querySelector('[data-testid="workspace-manage-dialog"]')).toBeNull();
  });

  it("creates a new workspace from the '+' chip dialog and switches to it", async () => {
    const dev = await createWorkspace("Backend Lab");
    await switchWorkspace(dev.id);

    await renderNode(
      <>
        <WorkspaceSwitcher onChanged={() => {}} />
        <ConfirmDialogHost />
      </>
    );

    const addChip = host!.querySelector<HTMLButtonElement>('[data-testid="workspace-add-chip"]')!;
    await act(async () => {
      addChip.click();
    });

    const dialog = document.body.querySelector('[data-testid="workspace-manage-dialog"]')!;
    const nameInput = dialog.querySelector<HTMLInputElement>("#sk-ws-new-input")!;
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      inputSetter.call(nameInput, "Standalone Space");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      nameInput.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    const { listWorkspaces, getActiveWorkspaceId } = await import("../../data/workspaceState");
    const standalone = listWorkspaces().find((w) => w.name === "Standalone Space");
    expect(standalone).toBeDefined();
    expect(standalone!.parentWorkspaceId).toBeUndefined();
    expect(getActiveWorkspaceId()).toBe(standalone!.id);
  });

  it("keeps the workspace management dialog free of search boxes and bulk-select checkboxes", async () => {
    await createWorkspace("Alpha");
    await createWorkspace("Beta");
    await createWorkspace("Gamma");

    await renderNode(
      <>
        <WorkspaceSwitcher onChanged={() => {}} />
        <ToastContainer />
        <ConfirmDialogHost />
      </>
    );

    const activeChip = host!.querySelector<HTMLButtonElement>(
      '[data-testid="workspace-selector"] [aria-current="page"]'
    );
    expect(activeChip).not.toBeNull();

    await act(async () => {
      activeChip!.click();
    });

    const dialog = document.body.querySelector('[data-testid="workspace-manage-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector("input.workspace-search")).toBeNull();
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull();
    expect(dialog.textContent).toContain("Alpha");
    expect(dialog.textContent).toContain("Beta");
    expect(dialog.textContent).toContain("Gamma");
  });

  it("archives and restores workspaces inside the workspace management dialog without a search box", async () => {
    const a1 = await createWorkspace("Client Work");
    const a2 = await createWorkspace("Side Quest");
    expect(a1.id).toBeTruthy();
    expect(a2.id).toBeTruthy();

    await renderNode(
      <>
        <WorkspaceSwitcher onChanged={() => {}} />
        <ToastContainer />
        <ConfirmDialogHost />
      </>
    );

    await act(async () => {
      host!.querySelector<HTMLButtonElement>('[data-testid="workspace-selector"] .sk-scroll-chip-active')!.click();
    });

    const dlg = document.body.querySelector<HTMLElement>('[data-testid="workspace-manage-dialog"]')!;
    expect(dlg).not.toBeNull();
    expect(dlg.getAttribute("role")).toBe("dialog");
    expect(dlg.querySelector("input.workspace-search")).toBeNull();

    // Archive Client Work and Side Quest via row Archive buttons
    await act(async () => {
      dlg.querySelector<HTMLButtonElement>('button[aria-label="Archive Client Work"]')!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    await act(async () => {
      dlg.querySelector<HTMLButtonElement>('button[aria-label="Archive Side Quest"]')!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(dlg.textContent).toContain("Archived (2)");

    // Restore Client Work from Archived (2) section
    await act(async () => {
      dlg.querySelector<HTMLButtonElement>('button[aria-label="Restore Client Work"]')!.click();
    });

    const { listActiveWorkspaces, listArchivedWorkspaces } = await import("../../data/workspaceState");
    expect(listActiveWorkspaces().map((w) => w.name).sort()).toEqual(["Client Work", "Main"]);
    expect(listArchivedWorkspaces().map((w) => w.name)).toEqual(["Side Quest"]);
  });

  it("supports inline row Rename inside the workspace management dialog", async () => {
    await createWorkspace("Studio");

    await renderNode(
      <>
        <WorkspaceSwitcher onChanged={() => {}} />
        <ToastContainer />
        <ConfirmDialogHost />
      </>
    );

    await act(async () => {
      host!.querySelector<HTMLButtonElement>('[data-testid="workspace-selector"] .sk-scroll-chip-active')!.click();
    });

    const dlg = document.body.querySelector<HTMLElement>('[data-testid="workspace-manage-dialog"]')!;
    await act(async () => {
      dlg.querySelector<HTMLButtonElement>('button[aria-label="Rename Studio"]')!.click();
    });

    const renameInput = dlg.querySelector<HTMLInputElement>('input[aria-label="Rename Studio"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(renameInput, "Studio Pro");
      renameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      renameInput.closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });

    const { listWorkspaces } = await import("../../data/workspaceState");
    expect(listWorkspaces().map((w) => w.name)).toContain("Studio Pro");
  });
});

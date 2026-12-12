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

  it("renders separate '+ Add workspace' button, opens dialog with top-right x and bottom Close, and closes on Escape", async () => {
    await renderNode(
      <>
        <WorkspaceSwitcher onChanged={() => {}} />
        <ConfirmDialogHost />
      </>
    );

    const addBtn = host!.querySelector<HTMLButtonElement>("button.workspace-add-btn");
    expect(addBtn).not.toBeNull();
    expect(addBtn!.textContent).toContain("+ Add workspace");

    await act(async () => {
      addBtn!.click();
    });

    const dialog = host!.querySelector('[role="dialog"][aria-label="Add workspace"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.querySelector("button.modal-close-x")).not.toBeNull();
    expect([...dialog!.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Close")).toBe(true);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(host!.querySelector('[role="dialog"][aria-label="Add workspace"]')).toBeNull();
  });

  it("defaults new workspace to top-level even when inside another workspace, nesting only when explicitly selected", async () => {
    const dev = await createWorkspace("Backend Lab");
    await switchWorkspace(dev.id);

    await renderNode(
      <>
        <WorkspaceSwitcher onChanged={() => {}} />
        <ConfirmDialogHost />
      </>
    );

    const addBtn = host!.querySelector<HTMLButtonElement>("button.workspace-add-btn")!;
    await act(async () => {
      addBtn.click();
    });

    const parentSelect = host!.querySelector<HTMLSelectElement>('select[aria-label="Parent workspace"]')!;
    const nameInput = host!.querySelector<HTMLInputElement>('input[aria-label="New workspace name"]')!;
    expect(parentSelect.value).toBe("");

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

    const { listWorkspaces } = await import("../../data/workspaceState");
    const standalone = listWorkspaces().find((w) => w.name === "Standalone Space");
    expect(standalone).toBeDefined();
    expect(standalone!.parentWorkspaceId).toBeUndefined();

    // Now reopen and explicitly select Backend Lab as parent to verify opt-in subworkspace creation
    await act(async () => {
      host!.querySelector<HTMLButtonElement>("button.workspace-add-btn")!.click();
    });
    const parentSelect2 = host!.querySelector<HTMLSelectElement>('select[aria-label="Parent workspace"]')!;
    const nameInput2 = host!.querySelector<HTMLInputElement>('input[aria-label="New workspace name"]')!;
    expect(parentSelect2.value).toBe("");

    await act(async () => {
      parentSelect2.value = dev.id;
      parentSelect2.dispatchEvent(new Event("change", { bubbles: true }));
      inputSetter.call(nameInput2, "API Subworkspace");
      nameInput2.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      nameInput2.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    const nested = listWorkspaces().find((w) => w.name === "API Subworkspace");
    expect(nested).toBeDefined();
    expect(nested!.parentWorkspaceId).toBe(dev.id);
  });

  it("opens the workspace switcher without auto-focusing the filter input", async () => {
    await renderNode(
      <>
        <WorkspaceSwitcher onChanged={() => {}} />
        <ConfirmDialogHost />
      </>
    );

    const trigger = host!.querySelector<HTMLButtonElement>("button.workspace-trigger");
    expect(trigger).not.toBeNull();

    await act(async () => {
      trigger!.click();
    });

    const searchInput = host!.querySelector<HTMLInputElement>("input.workspace-search");
    expect(searchInput).not.toBeNull();
    expect(document.activeElement).not.toBe(searchInput);
  });

  it("replaces Manage workspaces with direct single/multi-select and top Delete and Move to parent options", async () => {
    const alpha = await createWorkspace("Alpha");
    const beta = await createWorkspace("Beta");
    await createWorkspace("Gamma");
    expect(alpha.id).toBeTruthy();

    await renderNode(
      <>
        <WorkspaceSwitcher onChanged={() => {}} />
        <ToastContainer />
        <ConfirmDialogHost />
      </>
    );

    await act(async () => {
      host!.querySelector<HTMLButtonElement>("button.workspace-trigger")!.click();
    });

    // No Manage workspaces button/tab exists anymore.
    const manageBtn = [...host!.querySelectorAll("button")].find((b) =>
      b.textContent?.trim() === "Manage workspaces"
    );
    expect(manageBtn).toBeUndefined();

    // Top actions exist atop the list right away (Move to parent, Archive, Delete).
    const topBar = host!.querySelector('[role="region"][aria-label="Workspace actions"]')!;
    expect(topBar).not.toBeNull();
    const moveTopBtn = [...topBar.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Move to parent"
    ) as HTMLButtonElement;
    const archiveTopBtn = [...topBar.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Archive"
    ) as HTMLButtonElement;
    const deleteTopBtn = [...topBar.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Delete"
    ) as HTMLButtonElement;
    expect(moveTopBtn.disabled).toBe(true);
    expect(archiveTopBtn.disabled).toBe(true);
    expect(deleteTopBtn.disabled).toBe(true);

    // Main (Global) cannot be selected; custom workspaces get checkboxes directly in the list.
    expect(host!.querySelector('input[aria-label="Select Main"]')).toBeNull();
    const checkAlpha = host!.querySelector<HTMLInputElement>('input[aria-label="Select Alpha"]')!;
    const checkBeta = host!.querySelector<HTMLInputElement>('input[aria-label="Select Beta"]')!;
    const checkGamma = host!.querySelector<HTMLInputElement>('input[aria-label="Select Gamma"]')!;
    expect(checkAlpha).not.toBeNull();
    expect(checkBeta).not.toBeNull();
    expect(checkGamma).not.toBeNull();

    // Select Alpha & Gamma -> Move to parent (under Beta)
    await act(async () => {
      checkAlpha.click();
      checkGamma.click();
    });
    expect(topBar.textContent).toContain("2 selected");
    expect(moveTopBtn.disabled).toBe(false);
    expect(archiveTopBtn.disabled).toBe(false);
    expect(deleteTopBtn.disabled).toBe(false);

    await act(async () => {
      moveTopBtn.click();
    });
    const parentSelect = host!.querySelector<HTMLSelectElement>('select[aria-label="Select parent workspace"]')!;
    expect(parentSelect).not.toBeNull();
    await act(async () => {
      parentSelect.value = beta.id;
      parentSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      parentSelect.closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });

    const { listWorkspaces, getActiveWorkspaceId } = await import("../../data/workspaceState");
    expect(listWorkspaces().find((w) => w.id === alpha.id)?.parentWorkspaceId).toBe(beta.id);
    expect(listWorkspaces().find((w) => w.name === "Gamma")?.parentWorkspaceId).toBe(beta.id);

    // Re-select Alpha & Gamma -> Delete via top Delete action
    await act(async () => {
      host!.querySelector<HTMLInputElement>('input[aria-label="Select Alpha"]')!.click();
      host!.querySelector<HTMLInputElement>('input[aria-label="Select Gamma"]')!.click();
    });
    const delBtnAfter = [...host!.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Delete"
    ) as HTMLButtonElement;
    await act(async () => {
      delBtnAfter.click();
    });

    const confirmDialog = host!.querySelector('[role="dialog"][aria-label="Delete 2 workspaces?"]');
    expect(confirmDialog).not.toBeNull();
    const confirmBtn = [...confirmDialog!.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Delete 2"
    );
    await act(async () => {
      confirmBtn!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });

    const remainingNames = listWorkspaces().map((w) => w.name);
    expect(remainingNames).toEqual(["Main", "Beta"]);
    expect(remainingNames).not.toContain("Alpha");
    expect(remainingNames).not.toContain("Gamma");
    expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
  });

  it("places archive icon right above filter workspaces box and supports single/multi-select archive & unarchive atop", async () => {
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
      host!.querySelector<HTMLButtonElement>("button.workspace-trigger")!.click();
    });

    // Archive icon button sits in the header row immediately above the filter input.
    const menu = host!.querySelector(".workspace-menu")!;
    const headRow = menu.querySelector(".panel-head-row")!;
    const searchInput = menu.querySelector<HTMLInputElement>("input.workspace-search")!;
    const archiveToggle = headRow.querySelector<HTMLButtonElement>("button.workspace-archive-toggle")!;
    expect(archiveToggle).not.toBeNull();
    expect(headRow.nextElementSibling).toBe(searchInput);

    // Select a single workspace directly and archive it via top Archive button.
    await act(async () => {
      menu.querySelector<HTMLInputElement>('input[aria-label="Select Client Work"]')!.click();
    });
    const archiveBtn = [...menu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Archive")!;
    await act(async () => {
      archiveBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(menu.querySelector('input[aria-label="Select Client Work"]')).toBeNull();
    expect(archiveToggle.textContent?.trim()).toBe("1");

    // Select Side Quest and Archive via top Archive button.
    await act(async () => {
      menu.querySelector<HTMLInputElement>('input[aria-label="Select Side Quest"]')!.click();
    });
    await act(async () => {
      [...menu.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Archive")!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(archiveToggle.textContent?.trim()).toBe("2");

    // Click archive toggle above filter box, select Client Work, and Unarchive via top bar.
    await act(async () => {
      archiveToggle.click();
    });
    expect(searchInput.placeholder).toBe("Filter archived workspaces…");
    await act(async () => {
      menu.querySelector<HTMLInputElement>('input[aria-label="Select Client Work"]')!.click();
    });
    const unarchiveBtn = [...menu.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Unarchive"
    )!;
    await act(async () => {
      unarchiveBtn.click();
    });

    const { listActiveWorkspaces, listArchivedWorkspaces } = await import("../../data/workspaceState");
    expect(listActiveWorkspaces().map((w) => w.name).sort()).toEqual(["Client Work", "Main"]);
    expect(listArchivedWorkspaces().map((w) => w.name)).toEqual(["Side Quest"]);
  });

  it("supports row Rename & Share menu without Manage workspaces mode", async () => {
    await createWorkspace("Studio");

    await renderNode(
      <>
        <WorkspaceSwitcher onChanged={() => {}} />
        <ToastContainer />
        <ConfirmDialogHost />
      </>
    );

    await act(async () => {
      host!.querySelector<HTMLButtonElement>("button.workspace-trigger")!.click();
    });

    const actionsBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Actions for Studio"]')!;
    expect(actionsBtn).not.toBeNull();
    await act(async () => {
      actionsBtn.click();
    });

    const renameBtn = [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Rename")!;
    await act(async () => {
      renameBtn.click();
    });

    const renameInput = host!.querySelector<HTMLInputElement>('input[aria-label="Rename Studio"]')!;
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

import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WorkspaceSwitcher from "../WorkspaceSwitcher";
import { clearAllLocalData } from "../../data/db";
import { createNote } from "../../data/notes";
import { createTask } from "../../data/tasks";
import { createTaskList } from "../../data/taskLists";
import {
  DEFAULT_WORKSPACE_ID,
  createWorkspace,
  getActiveWorkspaceId,
  listActiveWorkspaces,
  listArchivedWorkspaces,
  listDeletedWorkspaces,
  switchWorkspace,
} from "../../data/workspaces";
import { resetGuestSession } from "../../auth/session";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
  await clearAllLocalData();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.restoreAllMocks();
});

describe("WorkspaceSwitcher scrolling chips & management dialog", () => {
  it("protects the last remaining active workspace with a short message on archive and delete", async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <WorkspaceSwitcher compact onChanged={() => {}} />
        </MemoryRouter>
      );
    });
    await settle();

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="workspace-selector"] .sk-scroll-chip-active')!.click();
    });

    const dlg = document.body.querySelector<HTMLElement>('[data-testid="workspace-manage-dialog"]')!;
    await act(async () => {
      dlg.querySelector<HTMLButtonElement>('button[aria-label="Archive Global"]')!.click();
    });
    expect(dlg.querySelector('[data-testid="workspace-manage-notice"]')?.textContent).toMatch(
      /last remaining active workspace/i
    );

    await act(async () => {
      dlg.querySelector<HTMLButtonElement>('button[aria-label="Delete Global"]')!.click();
    });
    expect(dlg.querySelector('[data-testid="workspace-manage-notice"]')?.textContent).toMatch(
      /last remaining active workspace/i
    );
    expect(document.body.querySelector('[data-testid="workspace-delete-confirm"]')).toBeNull();
  });

  it("opens New workspace from + chip, validates rename (empty/>40/duplicate/Esc), deletes with item counts to Recently deleted, restores, and deletes forever with confirmation", async () => {
    const onChanged = vi.fn();
    await act(async () => {
      root.render(
        <MemoryRouter>
          <WorkspaceSwitcher compact onChanged={onChanged} />
        </MemoryRouter>
      );
    });
    await settle();

    // + chip opens dialog with New workspace input focused
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="workspace-add-chip"]')!.click();
    });
    await settle(20);
    const dlg = document.body.querySelector<HTMLElement>('[data-testid="workspace-manage-dialog"]')!;
    const newInput = dlg.querySelector<HTMLInputElement>("#sk-ws-new-input")!;
    expect(document.activeElement).toBe(newInput);

    // Create "Alpha"
    await act(async () => {
      setInputValue(newInput, "Alpha");
    });
    await act(async () => {
      newInput.closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    await settle(60);
    expect(document.body.querySelector('[data-testid="workspace-manage-dialog"]')).toBeNull();
    expect(getActiveWorkspaceId()).not.toBe(DEFAULT_WORKSPACE_ID);

    // Seed items inside Alpha so delete confirmation shows item counts
    const list = await createTaskList({ title: "Sprint" });
    await createTask({ listId: list.id, title: "Write tests" });
    await createNote({ folderId: null, title: "Design note", body: "hi" });

    // Create "Beta"
    const beta = await createWorkspace("Beta");
    await switchWorkspace(listActiveWorkspaces().find((w) => w.name === "Alpha")!.id);
    await settle(40);

    // Open manage dialog via active chip
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="workspace-selector"] .sk-scroll-chip-active')!.click();
    });
    await settle(20);
    const openDlg = document.body.querySelector<HTMLElement>('[data-testid="workspace-manage-dialog"]')!;

    // Inline rename validations on Alpha
    await act(async () => {
      openDlg.querySelector<HTMLButtonElement>('button[aria-label="Rename Alpha"]')!.click();
    });
    await settle(10);
    let renameInput = openDlg.querySelector<HTMLInputElement>('input[aria-label="Rename Alpha"]')!;
    await act(async () => {
      setInputValue(renameInput, "");
      renameInput.closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    expect(openDlg.textContent).toMatch(/cannot be empty/i);

    await act(async () => {
      setInputValue(renameInput, "a".repeat(41));
      renameInput.closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    expect(openDlg.textContent).toMatch(/40 characters/i);

    await act(async () => {
      setInputValue(renameInput, "Beta");
      renameInput.closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    expect(openDlg.textContent).toMatch(/already exists/i);

    // Esc cancels rename without closing dialog
    await act(async () => {
      renameInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector('[data-testid="workspace-manage-dialog"]')).not.toBeNull();
    expect(openDlg.querySelector('input[aria-label="Rename Alpha"]')).toBeNull();

    // Valid rename Alpha -> Alpha One
    await act(async () => {
      openDlg.querySelector<HTMLButtonElement>('button[aria-label="Rename Alpha"]')!.click();
    });
    await settle(10);
    renameInput = openDlg.querySelector<HTMLInputElement>('input[aria-label="Rename Alpha"]')!;
    await act(async () => {
      setInputValue(renameInput, "Alpha One");
      renameInput.closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });
    await settle(20);
    expect(listActiveWorkspaces().map((w) => w.name)).toContain("Alpha One");

    // Delete Alpha One -> confirmation shows item counts and 30-day notice
    await act(async () => {
      openDlg.querySelector<HTMLButtonElement>('button[aria-label="Delete Alpha One"]')!.click();
    });
    await settle(60);
    const confirmDlg = document.body.querySelector<HTMLElement>('[data-testid="workspace-delete-confirm"]')!;
    expect(confirmDlg).not.toBeNull();
    expect(confirmDlg.textContent).toContain("Alpha One");
    expect(confirmDlg.querySelector('[data-testid="workspace-delete-counts"]')?.textContent).toContain("1 task");
    expect(confirmDlg.querySelector('[data-testid="workspace-delete-counts"]')?.textContent).toContain("1 note");
    expect(confirmDlg.textContent).toContain("30 days");

    await act(async () => {
      confirmDlg.querySelector<HTMLButtonElement>('[data-testid="workspace-confirm-delete-btn"]')!.click();
    });
    await settle(60);

    // Switched to nearest active workspace (Beta) and Alpha One moved to Recently deleted (1)
    expect(getActiveWorkspaceId()).toBe(beta.id);
    expect(listDeletedWorkspaces().map((w) => w.name)).toEqual(["Alpha One"]);
    expect(openDlg.textContent).toContain("Recently deleted (1)");
    expect(openDlg.textContent).toContain("30 days left");

    // Restore from Recently deleted returns it to active row
    await act(async () => {
      openDlg.querySelector<HTMLButtonElement>('button[aria-label="Restore Alpha One"]')!.click();
    });
    await settle(30);
    expect(listDeletedWorkspaces()).toHaveLength(0);
    expect(listActiveWorkspaces().map((w) => w.name)).toContain("Alpha One");
    expect(listArchivedWorkspaces()).toHaveLength(0);

    // Soft-delete again, then Delete forever with confirmation
    await act(async () => {
      openDlg.querySelector<HTMLButtonElement>('button[aria-label="Delete Alpha One"]')!.click();
    });
    await settle(60);
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="workspace-confirm-delete-btn"]')!.click();
    });
    await settle(60);
    await act(async () => {
      openDlg.querySelector<HTMLButtonElement>('button[aria-label="Delete forever Alpha One"]')!.click();
    });
    await settle(40);
    const foreverDlg = document.body.querySelector<HTMLElement>('[data-testid="workspace-delete-forever-confirm"]')!;
    expect(foreverDlg).not.toBeNull();
    await act(async () => {
      foreverDlg.querySelector<HTMLButtonElement>('[data-testid="workspace-confirm-delete-forever-btn"]')!.click();
    });
    await settle(60);
    expect(listDeletedWorkspaces()).toHaveLength(0);
    expect(listActiveWorkspaces().map((w) => w.name)).not.toContain("Alpha One");
  });
});

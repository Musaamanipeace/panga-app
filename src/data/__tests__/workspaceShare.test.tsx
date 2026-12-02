import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setGuestMode } from "../../auth/session";
import WorkspaceSwitcher from "../../components/WorkspaceSwitcher";
import { ConfirmDialogHost, ToastContainer } from "../../components/ui";
import { shareApp } from "../../utils/shareApp";
import { accountDb, ensureAccountDbReady } from "../accountDb";
import { db } from "../db";
import { createNote } from "../notes";
import {
  buildWorkspaceShareFilename,
  exportWorkspaceBundle,
  importWorkspaceBundle,
  parseWorkspaceBundle,
} from "../workspaceShare";
import { getActiveWorkspaceId, listWorkspaces } from "../workspaceState";
import { createWorkspace, switchWorkspace } from "../workspaces";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement | null = null;
let root: Root | null = null;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

beforeEach(async () => {
  localStorage.clear();
  await setGuestMode();
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  localStorage.clear();
});

describe("shareApp & sanitized workspace sharing", () => {
  it("shareApp uses Web Share when supported and falls back to clipboard when unavailable", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const shareMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", {
      value: shareMock,
      configurable: true,
    });

    expect(await shareApp()).toBe("shared");
    expect(shareMock).toHaveBeenCalledTimes(1);

    Object.defineProperty(navigator, "share", {
      value: undefined,
      configurable: true,
    });
    expect(await shareApp()).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(window.location.origin);
  });

  it("exports sanitized workspace bundle stripping secrets, chat history & userId and excludes reminders unless requested", async () => {
    const ws = await createWorkspace("Study Sprint");
    await switchWorkspace(ws.id);
    await createNote({ folderId: null, title: "Shared Study Note", body: "Key concepts" });
    await db.settings.put({ key: "geminiApiKey", value: "SECRET-KEY-DO-NOT-SHARE" });
    await db.settings.put({ key: "customUiPref", value: "compact" });

    await ensureAccountDbReady();
    await accountDb.reminderFolders.put({
      id: "rf_share_1",
      title: "Study Reminders",
      parentFolderId: null,
      order: 0,
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });
    await accountDb.reminders.put({
      id: "rem_share_1",
      message: "Review flashcards",
      triggerAt: Date.now() + 60_000,
      linkedEntityType: null,
      linkedEntityId: null,
      status: "pending",
      workspaceId: ws.id,
      folderId: "rf_share_1",
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });

    const withoutRem = await exportWorkspaceBundle(ws.id);
    expect(buildWorkspaceShareFilename("Study Sprint")).toBe("study-sprint.panga-workspace.json");
    expect(withoutRem.workspace.name).toBe("Study Sprint");
    expect((withoutRem.data.notes as any[]).map((n) => n.title)).toContain("Shared Study Note");
    expect((withoutRem.data.notes as any[])[0].userId).toBeUndefined();
    expect((withoutRem.data.settings as any[]).some((s) => s.key === "geminiApiKey")).toBe(false);
    expect((withoutRem.data.settings as any[]).some((s) => s.key === "customUiPref")).toBe(true);
    expect(withoutRem.reminders).toBeUndefined();

    const withRem = await exportWorkspaceBundle(ws.id, { includeReminders: true });
    expect(withRem.reminders).toHaveLength(1);
    expect(withRem.reminderFolders).toHaveLength(1);
    expect(withRem.reminders![0].userId).toBeUndefined();

    await switchWorkspace("default");
    const existingCount = listWorkspaces().length;

    const importedWs = await importWorkspaceBundle(JSON.stringify(withRem));
    expect(importedWs.id).not.toBe(ws.id);
    expect(getActiveWorkspaceId()).toBe(importedWs.id);
    expect(listWorkspaces().length).toBe(existingCount + 1);

    const importedNotes = await db.notes.toArray();
    expect(importedNotes.map((n) => n.title)).toContain("Shared Study Note");

    const remappedReminders = (await accountDb.reminders.toArray()).filter(
      (r) => r.workspaceId === importedWs.id
    );
    expect(remappedReminders).toHaveLength(1);
    expect(remappedReminders[0].id).not.toBe("rem_share_1");
    expect(remappedReminders[0].folderId).not.toBe("rf_share_1");
  });

  it("rejects non-workspace bundle files clearly", () => {
    expect(() => parseWorkspaceBundle("{}")).toThrow("not a valid Panga shared workspace");
  });

  it("renders Share workspace action in Manage workspaces and Import shared workspace in Add workspace", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <>
          <WorkspaceSwitcher onChanged={() => {}} />
          <ToastContainer />
          <ConfirmDialogHost />
        </>
      );
    });
    await settle();

    const trigger = host.querySelector("button.workspace-trigger") as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });
    await settle();

    const manageBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Manage workspaces")
    ) as HTMLButtonElement;
    await act(async () => {
      manageBtn.click();
    });
    await settle();

    const shareBtn = host.querySelector('button[aria-label^="Share "]') as HTMLButtonElement;
    expect(shareBtn).not.toBeNull();
    await act(async () => {
      shareBtn.click();
    });
    await settle();

    const dialog = host.querySelector('[role="dialog"][aria-label^="Share workspace"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Share / Download bundle");

    const closeBtn = [...dialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Close") as HTMLButtonElement;
    await act(async () => {
      closeBtn.click();
    });
    await settle();

    const addBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("+ Add workspace")
    ) as HTMLButtonElement;
    await act(async () => {
      addBtn.click();
    });
    await settle();

    expect(host.textContent).toContain("Import shared workspace");
  });
});

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { resetGuestSession } from "../../auth/session";
import { db, PangaDB, getWorkspaceDbName, switchWorkspaceDb } from "../../data/db";
import { addThought, listThoughts, updateThought } from "../../data/thoughts";
import { createWorkspace, switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, replaceWorkspaceEntries } from "../../data/workspaceState";
import { isMobileOrConstrainedDevice, warmupVoiceModel } from "../../voice/warmup";
import * as localWhisper from "../../voice/engines/localWhisper";
import ThoughtStream from "../home/ThoughtStream";
import ThoughtTrain from "../ThoughtTrain";
import GlobalWorkspacePrompt from "../GlobalWorkspacePrompt";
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

function setNativeTextareaValue(el: HTMLTextAreaElement, val: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(el, val);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Inline thought editing, workspace filing preservation, and mobile voice warmup guard", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await resetGuestSession();
    replaceWorkspaceEntries([{ id: DEFAULT_WORKSPACE_ID, name: "Main" }]);
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    await switchWorkspaceDb();
    await db.open();
    await Promise.all([db.trainOfThought.clear(), db.tasks.clear(), db.notes.clear()]);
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

  it("updateThought trims updated text and ignores blank/whitespace-only updates", async () => {
    const th = await addThought("Original idea");
    await updateThought(th.id, { text: "   " });
    let items = await listThoughts();
    expect(items[0].text).toBe("Original idea");

    await updateThought(th.id, { text: "  Refined idea  " });
    items = await listThoughts();
    expect(items[0].text).toBe("Refined idea");
  });

  it("ThoughtStream supports inline Edit, Save, and Cancel on saved thoughts", async () => {
    await addThought("First saved thought");

    await renderNode(
      <MemoryRouter>
        <ThoughtStream />
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>
    );

    const editBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]');
    expect(editBtn).not.toBeNull();

    await act(async () => {
      editBtn!.click();
    });

    const editArea = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]');
    expect(editArea).not.toBeNull();
    expect(editArea!.value).toBe("First saved thought");

    // Cancel leaves text unchanged
    await act(async () => {
      setNativeTextareaValue(editArea!, "Temporary change");
    });
    const cancelBtn = [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancel");
    expect(cancelBtn).toBeDefined();
    await act(async () => {
      cancelBtn!.click();
    });
    expect(host!.textContent).toContain("First saved thought");
    expect(host!.querySelector('textarea[aria-label="Edit thought text"]')).toBeNull();

    // Edit and Save persists new text
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]')!.click();
    });
    const editArea2 = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    await act(async () => {
      setNativeTextareaValue(editArea2, "Edited saved thought");
    });
    const saveBtn = [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save");
    expect(saveBtn).toBeDefined();
    await act(async () => {
      saveBtn!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(host!.textContent).toContain("Edited saved thought");
    const items = await listThoughts();
    expect(items[0].text).toBe("Edited saved thought");
  });

  it("ThoughtStream keeps GlobalWorkspacePrompt option to file new thoughts into a specific workspace", async () => {
    const dev = await createWorkspace("Work Lab");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    await renderNode(
      <MemoryRouter>
        <GlobalWorkspacePrompt />
        <ThoughtStream />
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>
    );

    const capture = host!.querySelector<HTMLTextAreaElement>("#panga-capture-input")!;
    await act(async () => {
      setNativeTextareaValue(capture, "File this thought to Work Lab");
    });
    const addBtn = [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Add")!;
    await act(async () => {
      addBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const banner = host!.querySelector('[aria-label="Move item from Global workspace"]');
    expect(banner).not.toBeNull();
    const moveBtn = [...banner!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Move")!;
    await act(async () => {
      moveBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });

    // Thought was moved to Work Lab DB and removed from Main DB
    expect(await listThoughts()).toHaveLength(0);
    const targetDb = new PangaDB(getWorkspaceDbName(dev.id));
    await targetDb.open();
    try {
      const moved = await targetDb.trainOfThought.toArray();
      expect(moved).toHaveLength(1);
      expect(moved[0].text).toBe("File this thought to Work Lab");
    } finally {
      targetDb.close();
    }
  });

  it("ThoughtTrain edits thoughts inline and Escape cancels editing without closing the drawer", async () => {
    await addThought("Drawer thought");
    const onClose = vi.fn();

    await renderNode(
      <MemoryRouter>
        <ThoughtTrain open={true} onClose={onClose} />
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>
    );

    const editBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]')!;
    await act(async () => {
      editBtn.click();
    });

    const editArea = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    expect(editArea).not.toBeNull();

    // Pressing Escape cancels editing without triggering onClose
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(host!.querySelector('textarea[aria-label="Edit thought text"]')).toBeNull();

    // Re-open edit and save
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]')!.click();
    });
    const editArea2 = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    await act(async () => {
      setNativeTextareaValue(editArea2, "Updated drawer thought");
    });
    const saveBtn = [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save")!;
    await act(async () => {
      saveBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(host!.textContent).toContain("Updated drawer thought");
    expect((await listThoughts())[0].text).toBe("Updated drawer thought");
  });

  it("places ThoughtTrain close × button right next to the Thought train heading inside the title row", async () => {
    const onClose = vi.fn();

    await renderNode(
      <MemoryRouter>
        <ThoughtTrain open={true} onClose={onClose} />
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>
    );

    const header = host!.querySelector(".thought-panel-header");
    expect(header).not.toBeNull();
    const titleRow = header!.querySelector(".thought-panel-title-row");
    expect(titleRow).not.toBeNull();
    const heading = titleRow!.querySelector("h2");
    const closeBtn = titleRow!.querySelector<HTMLButtonElement>('button.modal-close-x[aria-label="Close"]');
    expect(heading?.textContent).toBe("Thought train");
    expect(closeBtn).not.toBeNull();
    expect(heading!.nextElementSibling).toBe(closeBtn);
    expect(header!.querySelectorAll('button.modal-close-x[aria-label="Close"]')).toHaveLength(1);

    await act(async () => {
      closeBtn!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("skips automatic startup voice model warmup on mobile / constrained devices", () => {
    const preloadSpy = vi.spyOn(localWhisper, "preloadWhisperModel").mockResolvedValue();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36"
    );

    expect(isMobileOrConstrainedDevice()).toBe(true);
    warmupVoiceModel();
    expect(preloadSpy).not.toHaveBeenCalled();
  });
});

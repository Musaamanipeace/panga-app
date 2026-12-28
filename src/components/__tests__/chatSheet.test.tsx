import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import AssistantPanel from "../AssistantPanel";
import PlanCard from "../assistant/PlanCard";
import { formatAssistantText } from "../assistant/formatAssistantText";
import { ConfirmDialogHost, ToastContainer } from "../ui";
import { resetGuestSession } from "../../auth/session";
import { db, switchWorkspaceDb } from "../../data/db";
import { setAssistantAutonomy } from "../../data/accountSettings";
import { listAllNotes } from "../../data/notes";
import { listAllTasks } from "../../data/tasks";
import * as agent from "../../ai/agent";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
}

async function mountAssistant(route = "/home?tab=Notes") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[route]}>
        <AssistantPanel />
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>
    );
  });
  await settle();
  await act(async () => {
    host.querySelector<HTMLButtonElement>(".assistant-fab")!.click();
  });
  await settle();
  await act(async () => {
    buttonByText("New")!.click();
  });
  await settle();
}

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
  await switchWorkspaceDb();
  await db.open();
  await Promise.all([db.conversations.clear(), db.messages.clear(), db.notes.clear(), db.tasks.clear()]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("Phase 2 ChatSheet redesign", () => {
  it("formats paragraphs, bold, inline code, lists, and code blocks safely without raw HTML", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        <div>
          {formatAssistantText(
            "Hello **world** with `code` <script>bad</script>\n\n- item one\n- item two\n\n1. step a\n2. step b\n\n```ts\nconst x = 1;\n```"
          )}
        </div>
      );
    });
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("strong")?.textContent).toBe("world");
    expect(host.querySelector("code.assistant-inline-code")?.textContent).toBe("code");
    expect(host.querySelectorAll("ul li")).toHaveLength(2);
    expect(host.querySelectorAll("ol li")).toHaveLength(2);
    expect(host.querySelector("pre.assistant-code-block code")?.textContent).toBe("const x = 1;");
  });

  it("PlanCard groups safe changes by type, keeps deletions in separate red confirmation, and supports per-item Review", async () => {
    const onApproveIds = vi.fn().mockResolvedValue(undefined);
    const onDismissIds = vi.fn();

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        <>
          <PlanCard
            approvals={[
              { id: "a1", destructive: false, action: { type: "create_task", description: "Add task 1", data: { title: "1" } } },
              { id: "a2", destructive: false, action: { type: "create_task", description: "Add task 2", data: { title: "2" } } },
              { id: "a3", destructive: false, action: { type: "create_note", description: "Add note", data: { title: "N" } } },
              { id: "d1", destructive: true, action: { type: "delete_note", description: "Delete old note", data: { id: "x" } } },
            ]}
            onApproveIds={onApproveIds}
            onDismissIds={onDismissIds}
          />
          <ConfirmDialogHost />
        </>
      );
    });

    const card = host.querySelector(".assistant-plan-card")!;
    expect(card.textContent).toContain("Plan · 4 changes");
    expect(card.textContent).toContain("Tasks: 2");
    expect(card.textContent).toContain("Notes: 1");

    // Approve all only triggers safe actions, never deletion d1
    await act(async () => {
      buttonByText("Approve all (3)")!.click();
    });
    expect(onApproveIds).toHaveBeenCalledWith(["a1", "a2", "a3"]);

    // Red Deletions section confirms through modal before running
    const delSection = host.querySelector(".assistant-plan-deletions")!;
    expect(delSection.textContent).toContain("Delete old note");
    await act(async () => {
      buttonByText("Approve deletion")!.click();
    });
    const confirmDialog = host.querySelector('[role="dialog"]')!;
    expect(confirmDialog.textContent).toContain("Confirm 1 deletion?");
    await act(async () => {
      buttonByText("Delete item")!.click();
    });
    expect(onApproveIds).toHaveBeenLastCalledWith(["d1"]);
  });

  it("renders workspace chip, suggestion chips, tool-step chip, Regenerate, Save as note/task, and Stop button", async () => {
    let abortSignalSeen: AbortSignal | undefined;
    const turnSpy = vi
      .spyOn(agent, "runAgentTurn")
      .mockImplementationOnce(async (_m, _r, _n, opts) => {
        abortSignalSeen = opts?.signal;
        if (opts?.signal?.aborted) {
          throw new DOMException("Stopped", "AbortError");
        }
        return new Promise((_res, rej) => {
          opts?.signal?.addEventListener("abort", () => {
            rej(new DOMException("Stopped", "AbortError"));
          });
        });
      })
      .mockResolvedValueOnce({
        cleanText: "",
        uiSummaries: [],
        actions: [],
        clarify: { question: "Apply to folder?", options: ["Inbox", "Archive"] },
      })
      .mockResolvedValueOnce({
        cleanText: "Here is **your** note summary.",
        uiSummaries: ["Opened Notes"],
        readSummaries: ["Read notes"],
        actions: [],
        clarify: null,
      })
      .mockResolvedValueOnce({
        cleanText: "Fresh regenerated answer.",
        uiSummaries: [],
        actions: [],
        clarify: null,
      });

    await mountAssistant("/home?tab=Notes");
    expect(host.querySelector(".assistant-workspace-chip")?.textContent).toContain("Main");
    expect(host.querySelectorAll(".assistant-suggestion-chip").length).toBeGreaterThan(0);

    // Send and click Stop mid-turn
    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
    await act(async () => {
      setInputValue(input, "First attempt");
    });
    await act(async () => {
      buttonByText("Send")!.click();
    });
    await settle(15);
    expect(buttonByText("Stop")).toBeDefined();
    await act(async () => {
      buttonByText("Stop")!.click();
    });
    await settle();
    expect(abortSignalSeen?.aborted).toBe(true);

    // Send normally -> triggers clarify chips
    const input2 = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
    await act(async () => {
      setInputValue(input2, "Summarize");
    });
    await act(async () => {
      buttonByText("Send")!.click();
    });
    await settle();

    // Clarifying chips
    expect(host.querySelector(".assistant-clarify-dock")?.textContent).toContain("Apply to folder?");
    await act(async () => {
      buttonByText("Inbox")!.click();
    });
    await settle();

    // Tool-step chip and formatted assistant message
    const toolChip = host.querySelector(".assistant-tool-chip");
    expect(toolChip?.textContent).toContain("Read notes · Opened Notes");
    const assistantMsg = host.querySelector(".assistant-message-assistant")!;
    expect(assistantMsg.textContent).toContain("Here is your note summary.");

    // Regenerate re-runs without duplicating the user message
    const userCountBefore = host.querySelectorAll(".assistant-message-user").length;
    await act(async () => {
      buttonByText("Regenerate")!.click();
    });
    await settle();
    expect(host.querySelectorAll(".assistant-message-user").length).toBe(userCountBefore);
    expect(host.textContent).toContain("Fresh regenerated answer.");

    // Save as note & Save as task
    const saveNoteButtons = [...host.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Save as note");
    await act(async () => {
      saveNoteButtons[saveNoteButtons.length - 1].click();
    });
    await settle();
    expect((await listAllNotes()).some((n) => n.body.includes("Fresh regenerated answer."))).toBe(true);

    const saveTaskButtons = [...host.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Save as task");
    await act(async () => {
      saveTaskButtons[saveTaskButtons.length - 1].click();
    });
    await settle();
    expect((await listAllTasks()).some((t) => t.title.includes("Fresh regenerated answer."))).toBe(true);
    expect(turnSpy).toHaveBeenCalledTimes(4);
  });

  it("respects Assistant autonomy modes: auto_all_safe auto-runs creates/updates while keeping deletes behind confirmation", async () => {
    setAssistantAutonomy("auto_all_safe");

    vi.spyOn(agent, "runAgentTurn").mockResolvedValue({
      cleanText: "Drafted changes.",
      uiSummaries: [],
      actions: [
        { type: "create_task", description: "Create task Alpha", data: { title: "Alpha" } },
        { type: "delete_note", description: "Delete note Beta", data: { id: "missing-note" } },
      ],
      clarify: null,
    });

    await mountAssistant("/home");
    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
    await act(async () => {
      setInputValue(input, "Do both");
    });
    await act(async () => {
      buttonByText("Send")!.click();
    });
    await settle();

    // Task Alpha executed automatically
    const tasks = await listAllTasks();
    expect(tasks.some((t) => t.title === "Alpha")).toBe(true);

    // Deletion stayed inside the red Deletions confirmation block
    const deletions = host.querySelector(".assistant-plan-deletions");
    expect(deletions).not.toBeNull();
    expect(deletions!.textContent).toContain("Delete note Beta");
  });

  it("links recognized item mentions and [[ref:...]] tokens inside assistant replies while skipping code blocks", async () => {
    const { createWorkspace, getActiveWorkspaceId, switchWorkspace } = await import(
      "../../data/workspaces"
    );
    const { DEFAULT_WORKSPACE_ID } = await import("../../data/workspaceState");
    const { createTaskList } = await import("../../data/taskLists");
    const { createTask } = await import("../../data/tasks");
    const { loadReferenceIndex } = await import("../../data/referenceRoutes");

    const opsWs = await createWorkspace("WorkAlpha");
    const list = await createTaskList({ title: "Ops Checklist" });
    const task = await createTask({ listId: list.id, title: "Rotate production keys" });
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    const index = await loadReferenceIndex();
    const onOpenRef = vi.fn();

    // Pure formatter check: prose & bold get clickable refs, inline code & fenced code do not.
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        <div>
          {formatAssistantText(
            "Please finish **Rotate production keys** and [[ref:task:" +
              task.id +
              "|Key rotation]] or check `Rotate production keys`.\n\n```ts\nconst x = 'Rotate production keys';\n```",
            { referenceIndex: index, activeWorkspaceId: DEFAULT_WORKSPACE_ID, onOpenReference: onOpenRef }
          )}
        </div>
      );
    });

    const links = [...host.querySelectorAll<HTMLButtonElement>(".ref-inline-link")];
    expect(links.map((b) => b.textContent)).toEqual(["Rotate production keys", "Key rotation"]);
    expect(host.querySelector("code.assistant-inline-code .ref-inline-link")).toBeNull();
    expect(host.querySelector("pre.assistant-code-block .ref-inline-link")).toBeNull();

    await act(async () => {
      links[0].click();
    });
    expect(onOpenRef).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: opsWs.id,
        listId: list.id,
        taskId: task.id,
      })
    );

    await act(async () => root?.unmount());
    host.remove();
    root = null;

    // End-to-end inside ChatSheet: clicking mention switches workspace and closes sheet.
    vi.spyOn(agent, "runAgentTurn").mockResolvedValue({
      cleanText: "Your next task is Rotate production keys.",
      uiSummaries: [],
      actions: [],
      clarify: null,
    });

    await mountAssistant("/home?tab=Notes");
    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
    await act(async () => {
      setInputValue(input, "What is next?");
    });
    await act(async () => {
      buttonByText("Send")!.click();
    });
    await settle(60);

    const chatRefBtn = [...host.querySelectorAll<HTMLButtonElement>(".ref-inline-link")].find(
      (b) => b.textContent === "Rotate production keys"
    );
    expect(chatRefBtn).toBeDefined();
    await act(async () => {
      chatRefBtn!.click();
    });
    await settle(60);

    expect(getActiveWorkspaceId()).toBe(opsWs.id);
    expect(host.querySelector("#assistant-panel")).toBeNull();
  });
});

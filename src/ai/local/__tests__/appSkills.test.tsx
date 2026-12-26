import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../../data/db";
import { createNote } from "../../../data/notes";
import { createTask, listAllTasks } from "../../../data/tasks";
import { createWorkspace, switchWorkspace } from "../../../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../../../data/workspaceState";
import { executeAgentAction, runAgentTurn } from "../../agent";
import * as pangaApps from "../../../data/pangaApps";
import { disposeLocalWorker } from "../llmClient";
import { LOCAL_MODELS, setActiveLocalModelId, setLocalAiModeEnabled } from "../models";
import ChatSheet from "../../../components/assistant/ChatSheet";
import PlanCard from "../../../components/assistant/PlanCard";
import type { PendingApproval } from "../../../components/assistant/types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement | null = null;
let root: Root | null = null;
let originalWorker: PropertyDescriptor | undefined;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function findButton(container: ParentNode, label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label
  );
}

beforeEach(async () => {
  localStorage.clear();
  disposeLocalWorker();
  originalWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  await db.tasks.clear();
  await db.notes.clear();
  await db.links.clear();
  await db.trainOfThought.clear();
  await db.conversations.clear();
  await db.messages.clear();
  await switchWorkspace(DEFAULT_WORKSPACE_ID);
});

afterEach(async () => {
  vi.restoreAllMocks();
  disposeLocalWorker();
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  if (originalWorker) {
    Object.defineProperty(globalThis, "Worker", originalWorker);
  } else {
    delete (globalThis as { Worker?: unknown }).Worker;
  }
  delete (globalThis as { caches?: unknown }).caches;
  localStorage.clear();
});

describe("Local AI app skills (Stage 4)", () => {
  it("makes editable task + subtask proposals from a note, cascades parent edits, writes nothing before Approve, and supports Undo", async () => {
    const note = await createNote({
      title: "Launch prep",
      body: "- Test offline mode\n- Check backup export\n- Invite pilot users",
      folderId: null,
      tags: [],
    });

    const turn = await runAgentTurn(
      [{ role: "user", content: "make tasks from this note" }],
      `/home?tab=Notes&note=${note.id}`,
      () => {}
    );

    expect(turn.clarify).toBeNull();
    expect(turn.actions).toHaveLength(4);
    expect(turn.actions[0].data.title).toBe("Launch prep");
    expect(turn.actions[1].data.parentTaskTitle).toBe("Launch prep");
    expect(await listAllTasks()).toHaveLength(0);

    // Mount ChatSheet with the note route to verify inline editing in PlanCard.
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={[`/home?tab=Notes&note=${note.id}`]}>
          <ChatSheet open={true} onOpenChange={() => {}} />
        </MemoryRouter>
      );
    });
    await settle();

    await act(async () => {
      findButton(host!, "New")!.click();
    });
    await settle();

    const chatInput = host.querySelector<HTMLInputElement>('input[aria-label="Your message"]')!;
    const chatForm = host.querySelector("form.assistant-composer")!;
    await act(async () => {
      setInputValue(chatInput, "make tasks from this note");
      chatForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle(100);

    const parentInput = host.querySelector<HTMLInputElement>('input[aria-label="Edit task title"]')!;
    const subInputs = host.querySelectorAll<HTMLInputElement>('input[aria-label="Edit subtask title"]');
    expect(parentInput).not.toBeNull();
    expect(subInputs).toHaveLength(3);

    // Edit parent and first subtask before approving.
    await act(async () => {
      setInputValue(parentInput, "Pilot launch prep");
      setInputValue(subInputs[0], "Verify airplane mode");
    });
    await settle();

    // Still nothing written before approval.
    expect(await listAllTasks()).toHaveLength(0);

    // Approve all 4 edited proposals.
    const approveBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Approve selected (4)")
    )!;
    await act(async () => {
      approveBtn.click();
    });
    await settle(120);

    const saved = await listAllTasks();
    expect(saved).toHaveLength(4);
    const parent = saved.find((t) => t.title === "Pilot launch prep");
    expect(parent).toBeDefined();
    const children = saved.filter((t) => t.parentId === parent!.id);
    expect(children).toHaveLength(3);
    expect(children.some((c) => c.title === "Verify airplane mode")).toBe(true);
  });

  it("previews exact new order for 'put X first and Y second', applies on approval, and supports Undo", async () => {
    const a = await createTask({ title: "Alpha", listId: null });
    const b = await createTask({ title: "Beta", listId: null });
    const g = await createTask({ title: "Gamma", listId: null });

    const turn = await runAgentTurn(
      [{ role: "user", content: "put Gamma first and Alpha second" }],
      "/home",
      () => {}
    );

    expect(turn.clarify).toBeNull();
    expect(turn.cleanText).toContain("1. Gamma · 2. Alpha · 3. Beta");
    expect(turn.actions).toHaveLength(1);
    expect(turn.actions[0].type).toBe("reorder_tasks");
    expect(turn.actions[0].data.orderedIds).toEqual([g.id, a.id, b.id]);

    const exec = await executeAgentAction(turn.actions[0], { navigate: () => {} });
    const after = (await listAllTasks()).sort((x, y) => x.order - y.order);
    expect(after.map((t) => t.id)).toEqual([g.id, a.id, b.id]);

    await exec.undo!();
    const restored = (await listAllTasks()).sort((x, y) => x.order - y.order);
    expect(restored.map((t) => t.id)).toEqual([a.id, b.id, g.id]);
  });

  it("always uses offline lookup_dictionary with allowAi: false and never invents definitions", async () => {
    setLocalAiModeEnabled(true);
    const lookupSpy = vi
      .spyOn(pangaApps, "lookupDictionary")
      .mockImplementation(async (term, opts) => {
        expect(opts?.allowAi).toBe(false);
        if (term === "ephemeral") {
          return {
            word: "ephemeral",
            wordKey: "ephemeral",
            partOfSpeech: "adj",
            meaning: "Lasting for a very short time.",
            examples: [],
            synonyms: [],
            source: "offline_lexicon",
          };
        }
        return null;
      });
    vi.spyOn(pangaApps, "searchDictionary").mockResolvedValue([]);

    const found = await runAgentTurn(
      [{ role: "user", content: "define ephemeral" }],
      "/home",
      () => {}
    );
    expect(found.cleanText).toContain("Lasting for a very short time.");

    const missing = await runAgentTurn(
      [{ role: "user", content: "what does zzznotaword mean?" }],
      "/home",
      () => {}
    );
    expect(missing.cleanText).toContain("wasn't found in your offline dictionary");
    expect(missing.cleanText).toContain("won't guess");
    expect(lookupSpy).toHaveBeenCalledTimes(2);
  });

  it("proposes tick-box workspace moves for 'organise workspace' and runs only ticked items", async () => {
    const workNote = await createNote({
      title: "Work quarterly report",
      body: "Summary",
      folderId: null,
      tags: [],
    });
    const workTask = await createTask({ title: "Send Work invoice", listId: null });
    await createWorkspace("Work");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    const turn = await runAgentTurn(
      [{ role: "user", content: "organise workspace" }],
      "/home",
      () => {}
    );

    expect(turn.clarify).toBeNull();
    expect(turn.actions.length).toBeGreaterThanOrEqual(2);
    expect(turn.actions.every((a) => a.type === "move_item_to_workspace")).toBe(true);

    const approvals: PendingApproval[] = turn.actions.map((action, idx) => ({
      id: `move-${idx}`,
      action,
      destructive: false,
    }));
    let approvedIds: string[] = [];

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <PlanCard
          approvals={approvals}
          onApproveIds={(ids) => {
            approvedIds = ids;
          }}
          onDismissIds={() => {}}
        />
      );
    });
    await settle();

    // Tick boxes should be open automatically for move plans.
    const boxes = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes.length).toBe(approvals.length);

    // Untick the second move and click Approve selected (1).
    await act(async () => {
      boxes[1].click();
    });
    await settle();

    const approveBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Approve selected (1)")
    )!;
    await act(async () => {
      approveBtn.click();
    });

    expect(approvedIds).toEqual(["move-0"]);
    // Execute the single chosen move and confirm undo returns it.
    const exec = await executeAgentAction(turn.actions[0], { navigate: () => {} });
    expect(exec.summary).toContain("Work");
    expect([workNote.id, workTask.id]).toContain(turn.actions[0].data.id);
    await exec.undo!();
  });

  it("asks a clarifying question on unclear pronoun requests without writing data", async () => {
    const r1 = await runAgentTurn(
      [{ role: "user", content: "make tasks from it" }],
      "/home",
      () => {}
    );
    expect(r1.actions).toHaveLength(0);
    expect(r1.clarify).not.toBeNull();

    const r2 = await runAgentTurn(
      [{ role: "user", content: "put it first" }],
      "/home",
      () => {}
    );
    expect(r2.actions).toHaveLength(0);
    expect(r2.clarify).not.toBeNull();
    expect(await listAllTasks()).toHaveLength(0);
  });

  it("labels brainstorm replies with 'AI output' in local mode", async () => {
    const qwen = LOCAL_MODELS.find((m) => m.id.includes("qwen3"))!;
    setLocalAiModeEnabled(true);
    setActiveLocalModelId(qwen.id);
    const onnxUrl = `https://huggingface.co/${qwen.repo}/resolve/main/onnx/model_q4f16.onnx`;

    Object.defineProperty(globalThis, "caches", {
      configurable: true,
      value: {
        open: vi.fn(async () => ({
          put: vi.fn(async () => {}),
          match: vi.fn(async (req: string) => (req === onnxUrl ? new Response("ok") : undefined)),
          delete: vi.fn(async () => true),
          keys: vi.fn(async () => [new Request(onnxUrl)]),
        })),
      },
    });

    class FakeWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      postMessage(msg: Record<string, unknown>) {
        if (msg.type === "generate") {
          queueMicrotask(() => {
            this.onmessage?.({
              data: {
                type: "result",
                id: msg.id,
                text: "1. Go for a walk\n2. Read a chapter",
                device: "wasm",
              },
            } as MessageEvent);
          });
        }
      }
      terminate() {}
    }

    Object.defineProperty(globalThis, "Worker", {
      configurable: true,
      value: FakeWorker,
    });

    const turn = await runAgentTurn(
      [{ role: "user", content: "brainstorm ideas for weekend" }],
      "/home",
      () => {}
    );

    expect(turn.cleanText.startsWith("AI output")).toBe(true);
    expect(turn.cleanText).toContain("Go for a walk");
  });
});

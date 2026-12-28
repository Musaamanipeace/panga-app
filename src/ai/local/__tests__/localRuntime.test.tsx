import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../../data/db";
import { listAllTasks } from "../../../data/tasks";
import { setAIApiKey } from "../../../data/settings";
import { clearAccountSettings, setAssistantAutonomy } from "../../../data/accountSettings";
import { chatCompletion } from "../../chat";
import { executeAgentAction, runAgentTurn } from "../../agent";
import {
  disposeLocalWorker,
  formatLocalModelError,
  LocalModelError,
  runLocalModelWithWorker,
} from "../llmClient";
import {
  LOCAL_MODELS,
  setActiveLocalModelId,
  setLocalAiModeEnabled,
} from "../models";
import {
  buildLocalSystemPrompt,
  detectModelAdapterKind,
  MAX_LOCAL_TOOLS,
  parseLocalModelReply,
  selectLocalTools,
} from "../toolAdapters";
import ChatSheet from "../../../components/assistant/ChatSheet";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface FakeWorkerInstance {
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  posted: unknown[];
  postMessage: (msg: unknown) => void;
  terminate: () => void;
}

let lastWorker: FakeWorkerInstance | null = null;
let workerBehavior: ((worker: FakeWorkerInstance, msg: Record<string, unknown>) => void) | null = null;
let originalWorker: PropertyDescriptor | undefined;
let host: HTMLElement | null = null;
let root: Root | null = null;

function installFakeWorker() {
  class FakeWorker implements FakeWorkerInstance {
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: ErrorEvent) => void) | null = null;
    posted: unknown[] = [];

    constructor() {
      lastWorker = this;
    }

    postMessage(msg: unknown) {
      this.posted.push(msg);
      if (workerBehavior && msg && typeof msg === "object") {
        workerBehavior(this, msg as Record<string, unknown>);
      }
    }

    terminate() {
      // no-op
    }
  }

  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    value: FakeWorker,
  });
}

import * as offlineStore from "../../../offline/store";

function installFakeCaches(urls: string[] = []) {
  const stored = new Set(urls);
  vi.spyOn(offlineStore, "getPackStatus").mockResolvedValue({
    ready: true,
    cachedFiles: 10,
    totalFiles: 10,
    cachedBytes: 100,
    totalBytes: 100,
    ortReady: true,
    missingFiles: [],
  });
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: {
      open: vi.fn(async () => ({
        put: vi.fn(async () => {}),
        match: vi.fn(async (req: string) => (stored.has(req) ? new Response("ok") : undefined)),
        delete: vi.fn(async () => true),
        keys: vi.fn(async () => Array.from(stored).map((u) => new Request(u))),
      })),
    },
  });
}

function localDateIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

beforeEach(async () => {
  localStorage.clear();
  clearAccountSettings();
  disposeLocalWorker();
  lastWorker = null;
  workerBehavior = null;
  originalWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  installFakeWorker();
  await db.tasks.clear();
  await db.conversations.clear();
  await db.messages.clear();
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
  clearAccountSettings();
});

describe("Local AI runtime (Stage 3)", () => {
  it("routes chatCompletion to local mode and NEVER falls back to cloud even with an API key saved", async () => {
    await setAIApiKey("openrouter", "sk-test-never-use");
    setLocalAiModeEnabled(true);
    installFakeCaches([]);

    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await expect(
      chatCompletion([{ role: "user", content: "Hello" }])
    ).rejects.toThrow(LocalModelError);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("parses Qwen3, LFM2.5, SmolLM2, and Panga ACTION tool-call formats cleanly", () => {
    const allowed = new Set(["create_task", "create_note", "lookup_dictionary"]);

    // Qwen3 with <think> block and <tool_call> JSON
    const qwen = LOCAL_MODELS.find((m) => m.id.includes("qwen3"))!;
    expect(detectModelAdapterKind(qwen)).toBe("qwen3");
    const qwenParsed = parseLocalModelReply(
      '<think>The user wants a task.</think>\nSure!\n<tool_call>{"name":"create_task","arguments":{"title":"Call mum","dueDate":"2026-12-27"}}</tool_call>',
      qwen,
      allowed
    );
    expect(qwenParsed.cleanText).toBe("Sure!");
    expect(qwenParsed.actions).toHaveLength(1);
    expect(qwenParsed.actions[0].type).toBe("create_task");
    expect(qwenParsed.actions[0].data).toEqual({ title: "Call mum", dueDate: "2026-12-27" });
    expect(qwenParsed.invalidIssues).toHaveLength(0);

    // LFM2.5 pythonic <|tool_call_start|>[...]<|tool_call_end|>
    const lfm = LOCAL_MODELS.find((m) => m.id.includes("lfm2.5"))!;
    expect(detectModelAdapterKind(lfm)).toBe("lfm2");
    const lfmParsed = parseLocalModelReply(
      '<|tool_call_start|>[create_task(title="Call mum", dueDate="2026-12-27")]<|tool_call_end|>\nAdding that task.',
      lfm,
      allowed
    );
    expect(lfmParsed.cleanText).toBe("Adding that task.");
    expect(lfmParsed.actions[0]).toMatchObject({
      type: "create_task",
      data: { title: "Call mum", dueDate: "2026-12-27" },
    });

    // SmolLM2 fenced JSON
    const smol = LOCAL_MODELS.find((m) => m.id.includes("smollm2"))!;
    expect(detectModelAdapterKind(smol)).toBe("smollm2");
    const smolParsed = parseLocalModelReply(
      '```json\n{"name":"lookup_dictionary","arguments":{"word":"ephemeral"}}\n```',
      smol,
      allowed
    );
    expect(smolParsed.reads).toEqual([{ tool: "lookup_dictionary", word: "ephemeral" }]);

    // Panga ACTION: fallback
    const genericParsed = parseLocalModelReply(
      'Done.\nACTION:{"type":"create_note","description":"Save note","data":{"title":"Hi","body":"Note body"}}',
      null,
      allowed
    );
    expect(genericParsed.cleanText).toBe("Done.");
    expect(genericParsed.actions[0]).toMatchObject({
      type: "create_note",
      data: { title: "Hi", body: "Note body" },
    });
  });

  it("keeps compact local prompts capped at 8 tools or fewer", () => {
    const prompts = [
      ["/home", "add a task to call mum tomorrow"],
      ["/home?tab=Notes", "create a note summarizing my meeting"],
      ["/home", "define ephemeral"],
      ["/home", "move my budget note to work and list tasks"],
    ];

    for (const [route, query] of prompts) {
      const tools = selectLocalTools(route, query);
      expect(tools.length).toBeGreaterThan(0);
      expect(tools.length).toBeLessThanOrEqual(MAX_LOCAL_TOOLS);
      const sys = buildLocalSystemPrompt({
        model: LOCAL_MODELS[0],
        activeWorkspaceLabel: "Main",
        tools,
      });
      expect(sys).toContain("Today is");
      expect(sys.length).toBeLessThan(1800);
    }
  });

  it("retries once on unknown tool or invalid fields, then clarifies on second failure or recovers", async () => {
    const qwen = LOCAL_MODELS.find((m) => m.id.includes("qwen3"))!;
    setLocalAiModeEnabled(true);
    setActiveLocalModelId(qwen.id);
    const onnxUrl = `https://huggingface.co/${qwen.repo}/resolve/main/onnx/model_q4f16.onnx`;
    installFakeCaches([onnxUrl]);

    // Case 1: Invalid twice -> retries exactly once, returns clarify with zero actions.
    let callCount = 0;
    workerBehavior = (w, msg) => {
      if (msg.type === "generate") {
        callCount += 1;
        queueMicrotask(() => {
          w.onmessage?.({
            data: {
              type: "result",
              id: msg.id,
              text: '<tool_call>{"name":"delete_everything_now","arguments":{}}</tool_call>',
              device: "wasm",
            },
          } as MessageEvent);
        });
      }
    };

    const failedTurn = await runAgentTurn(
      [{ role: "user", content: "could you make sure buying tea is tracked as a task" }],
      "/home",
      () => {}
    );
    expect(callCount).toBe(2);
    expect(failedTurn.actions).toHaveLength(0);
    expect(failedTurn.clarify).not.toBeNull();

    // Case 2: Invalid (missing title) first, valid on retry -> returns valid task card.
    callCount = 0;
    workerBehavior = (w, msg) => {
      if (msg.type === "generate") {
        callCount += 1;
        const reply =
          callCount === 1
            ? '<tool_call>{"name":"create_task","arguments":{"title":""}}</tool_call>'
            : '<tool_call>{"name":"create_task","arguments":{"title":"Buy tea"}}</tool_call>';
        queueMicrotask(() => {
          w.onmessage?.({
            data: { type: "result", id: msg.id, text: reply, device: "wasm" },
          } as MessageEvent);
        });
      }
    };

    const recoveredTurn = await runAgentTurn(
      [{ role: "user", content: "could you make sure buying tea is tracked as a task" }],
      "/home",
      () => {}
    );
    expect(callCount).toBe(2);
    expect(recoveredTurn.clarify).toBeNull();
    expect(recoveredTurn.actions).toHaveLength(1);
    expect(recoveredTurn.actions[0].type).toBe("create_task");
    expect(recoveredTurn.actions[0].data.title).toBe("Buy tea");
  });

  it("produces an approval card for 'add a task to call mum tomorrow' with no write before approval and working Undo", async () => {
    const lfm = LOCAL_MODELS.find((m) => m.id.includes("lfm2.5"))!;
    const tomorrow = localDateIso(1);
    setLocalAiModeEnabled(true);
    setActiveLocalModelId(lfm.id);
    const onnxUrl = `https://huggingface.co/${lfm.repo}/resolve/main/onnx/model_q4.onnx`;
    installFakeCaches([onnxUrl]);

    workerBehavior = (w, msg) => {
      if (msg.type === "generate") {
        queueMicrotask(() => {
          w.onmessage?.({
            data: {
              type: "result",
              id: msg.id,
              text: `<|tool_call_start|>[create_task(title="Call mum", dueDate="${tomorrow}")]<|tool_call_end|>\nReady to add that task.`,
              device: "webgpu",
            },
          } as MessageEvent);
        });
      }
    };

    const turn = await runAgentTurn(
      [{ role: "user", content: "add a task to call mum tomorrow" }],
      "/home",
      () => {}
    );

    expect(turn.actions).toHaveLength(1);
    expect(turn.actions[0].type).toBe("create_task");
    expect(turn.actions[0].data.title).toBe("Call mum");
    expect(turn.actions[0].data.dueDate).toBe(tomorrow);
    // Nothing written before approval.
    expect(await listAllTasks()).toHaveLength(0);

    // Approve -> creates task.
    const exec = await executeAgentAction(turn.actions[0], { navigate: () => {} });
    const afterApprove = await listAllTasks();
    expect(afterApprove).toHaveLength(1);
    expect(afterApprove[0].title).toBe("Call mum");

    // Undo -> deletes task.
    expect(exec.undo).toBeDefined();
    await exec.undo!();
    expect(await listAllTasks()).toHaveLength(0);
  });

  it("forces approval cards in ChatSheet when local mode is enabled even if autonomy is auto_all_safe", async () => {
    const qwen = LOCAL_MODELS.find((m) => m.id.includes("qwen3"))!;
    setAssistantAutonomy("auto_all_safe");
    setLocalAiModeEnabled(true);
    setActiveLocalModelId(qwen.id);
    const onnxUrl = `https://huggingface.co/${qwen.repo}/resolve/main/onnx/model_q4f16.onnx`;
    installFakeCaches([onnxUrl]);

    workerBehavior = (w, msg) => {
      if (msg.type === "generate") {
        queueMicrotask(() => {
          w.onmessage?.({
            data: {
              type: "result",
              id: msg.id,
              text: '<tool_call>{"name":"create_task","arguments":{"title":"Call mum"}}</tool_call>',
              device: "wasm",
            },
          } as MessageEvent);
        });
      }
    };

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter>
          <ChatSheet open={true} onOpenChange={() => {}} />
        </MemoryRouter>
      );
    });
    await settle();

    // Header badge shows on-device mode.
    expect(host.textContent).toContain("On-device");

    // Start new conversation and send prompt.
    const newBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "New")!;
    await act(async () => {
      newBtn.click();
    });
    await settle();

    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
    const form = host.querySelector("form.assistant-composer")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(input, "add a task to call mum");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle(100);

    // Task must NOT be auto-written; PlanCard Approve button must be shown.
    expect(await listAllTasks()).toHaveLength(0);
    expect(host.textContent).toContain("Approve");
  });

  it("streams tokens, handles Stop abort, and formats low-memory & unsupported-browser errors cleanly", async () => {
    const model = LOCAL_MODELS[0];
    const deltas: string[] = [];

    workerBehavior = (w, msg) => {
      if (msg.type === "generate") {
        queueMicrotask(() => {
          w.onmessage?.({
            data: { type: "token", id: msg.id, delta: "Hel", text: "Hel" },
          } as MessageEvent);
          w.onmessage?.({
            data: { type: "token", id: msg.id, delta: "lo!", text: "Hello!" },
          } as MessageEvent);
          w.onmessage?.({
            data: { type: "result", id: msg.id, text: "Hello!", device: "wasm" },
          } as MessageEvent);
        });
      }
    };

    const output = await runLocalModelWithWorker(
      model,
      [{ role: "user", content: "Say hi" }],
      { onToken: (delta) => deltas.push(delta) }
    );
    expect(output).toBe("Hello!");
    expect(deltas).toEqual(["Hel", "lo!"]);

    // Abort mid-generation sends stop to worker and rejects with AbortError.
    workerBehavior = () => {
      // Hold open until aborted.
    };
    const ac = new AbortController();
    const pending = runLocalModelWithWorker(
      model,
      [{ role: "user", content: "Long reply" }],
      { signal: ac.signal }
    );
    ac.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(lastWorker?.posted.some((p) => (p as { type?: string }).type === "stop")).toBe(true);

    // Plain-English error formatting.
    expect(formatLocalModelError(new Error("RangeError: out of memory")).code).toBe("out_of_memory");
    expect(formatLocalModelError(new Error("SharedArrayBuffer is not defined")).code).toBe("unsupported");
    expect(formatLocalModelError(new Error("Failed to fetch model")).code).toBe("load_failed");
  });
});

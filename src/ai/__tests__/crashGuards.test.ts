import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  disposeLocalWorker,
  runLocalModelWithWorker,
  unloadLocalModel,
} from "../local/llmClient";
import {
  LOCAL_MODELS,
  setActiveLocalModelId,
  setLocalAiModeEnabled,
} from "../local/models";
import { CRASH_TRACE_STORAGE_KEY } from "../../pwa/crashTrace";
import * as offlineStore from "../../offline/store";
import { getCachedResponseSize } from "../../offline/store";
import { filterAssistantReply } from "../replyFilter";
import { runAgentTurn } from "../agent";

interface FakeWorkerInstance {
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  posted: unknown[];
  terminated: boolean;
  postMessage: (msg: unknown) => void;
  terminate: () => void;
}

let lastWorker: FakeWorkerInstance | null = null;
let originalWorker: PropertyDescriptor | undefined;

function installFakeWorker(
  onPost?: (worker: FakeWorkerInstance, msg: Record<string, unknown>) => void
) {
  class FakeWorker implements FakeWorkerInstance {
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: ErrorEvent) => void) | null = null;
    posted: unknown[] = [];
    terminated = false;

    constructor() {
      lastWorker = this;
    }

    postMessage(msg: unknown) {
      this.posted.push(msg);
      if (onPost && msg && typeof msg === "object") {
        onPost(this, msg as Record<string, unknown>);
      }
    }

    terminate() {
      this.terminated = true;
    }
  }

  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    value: FakeWorker,
  });
}

describe("crash guards (ERR-OOM-003, ERR-OOM-004, ERR-WORKER-003, ERR-PARSE-002, ERR-RENDER-002)", () => {
  beforeEach(() => {
    localStorage.clear();
    lastWorker = null;
    originalWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
    disposeLocalWorker();
  });

  afterEach(() => {
    disposeLocalWorker();
    setLocalAiModeEnabled(false);
    if (originalWorker) {
      Object.defineProperty(globalThis, "Worker", originalWorker);
    } else {
      delete (globalThis as { Worker?: unknown }).Worker;
    }
    vi.restoreAllMocks();
  });

  it("ERR-OOM-003: unloadLocalModel terminates an idle worker to release WASM linear memory", async () => {
    installFakeWorker((worker, msg) => {
      if (msg.type === "generate") {
        queueMicrotask(() => {
          worker.onmessage?.({
            data: { type: "result", id: msg.id, text: "done", device: "wasm" },
          } as MessageEvent);
        });
      }
    });

    const out = await runLocalModelWithWorker(LOCAL_MODELS[0], [
      { role: "user", content: "hi" },
    ]);
    expect(out).toBe("done");
    expect(lastWorker?.terminated).toBe(false);

    unloadLocalModel();
    expect(lastWorker?.terminated).toBe(true);
    expect(
      lastWorker?.posted.some((m) => (m as { type?: string }).type === "unload")
    ).toBe(false);
  });

  it("ERR-WORKER-003: runLocalModelWithWorker writes crash breadcrumb synchronously before worker reply", async () => {
    let traceDuringPost: string | null = null;
    installFakeWorker((worker, msg) => {
      traceDuringPost = localStorage.getItem(CRASH_TRACE_STORAGE_KEY);
      if (msg.type === "generate") {
        queueMicrotask(() => {
          worker.onmessage?.({
            data: { type: "result", id: msg.id, text: "ok", device: "wasm" },
          } as MessageEvent);
        });
      }
    });

    const promise = runLocalModelWithWorker(LOCAL_MODELS[0], [
      { role: "user", content: "hello" },
    ]);

    // Must already be stored synchronously right after starting the call.
    const immediateRaw = localStorage.getItem(CRASH_TRACE_STORAGE_KEY);
    expect(immediateRaw).toBeTruthy();
    const immediate = JSON.parse(immediateRaw as string) as {
      feature: string;
      step: string;
      model: string;
    };
    expect(immediate.feature).toBe("assistant");
    expect(immediate.step).toBe("loading");
    expect(immediate.model).toBe(LOCAL_MODELS[0].label);

    await promise;
    expect(traceDuringPost).toBeTruthy();
    // Cleared on clean finish.
    expect(localStorage.getItem(CRASH_TRACE_STORAGE_KEY)).toBeNull();
  });

  it("ERR-OOM-004: getCachedResponseSize falls back to blob().size without calling arrayBuffer()", async () => {
    const arrayBufferSpy = vi.fn(async () => new ArrayBuffer(12));
    const blobSpy = vi.fn(async () => new Blob(["hello world!"]));
    const fakeResponse = {
      headers: new Headers(), // no content-length header
      blob: blobSpy,
      arrayBuffer: arrayBufferSpy,
      clone() {
        return fakeResponse;
      },
    } as unknown as Response;

    const fakeCache = {
      match: vi.fn(async () => fakeResponse),
    } as unknown as Cache;

    const size = await getCachedResponseSize(fakeCache, "https://example.invalid/model.onnx");
    expect(size).toBe(12);
    expect(blobSpy).toHaveBeenCalledTimes(1);
    expect(arrayBufferSpy).not.toHaveBeenCalled();
  });

  it("ERR-PARSE-002: filterAssistantReply parses ACTION/READ/UI directives without regex lookbehind", () => {
    const res = filterAssistantReply(
      'Sure!\n- ACTION: {"type":"create_task","description":"Add task","data":{"title":"Buy milk"}}\nREAD: {"type":"list_tasks","args":{}}\nUI: {"type":"navigate","route":"/home?tab=Notes"}'
    );
    expect(res.actions).toHaveLength(1);
    expect(res.actions[0]).toMatchObject({
      type: "create_task",
      data: { title: "Buy milk" },
    });
    expect(res.cleanText).toBe("Sure!");
  });

  it("ERR-RENDER-002: runAgentTurn deduplicates unchanged streaming preview emissions", async () => {
    setActiveLocalModelId(LOCAL_MODELS[0].id);
    setLocalAiModeEnabled(true);
    vi.spyOn(offlineStore, "getPackStatus").mockResolvedValue({
      ready: true,
      cachedFiles: 10,
      totalFiles: 10,
      cachedBytes: 100,
      totalBytes: 100,
      ortReady: true,
      missingFiles: [],
    });

    installFakeWorker((worker, msg) => {
      if (msg.type === "generate") {
        queueMicrotask(() => {
          const id = msg.id;
          const frames = [
            "Sure! ",
            'Sure! ACTION:{"type":"create_task"',
            'Sure! ACTION:{"type":"create_task","title":"Test"}',
            'Sure! ACTION:{"type":"create_task","title":"Test"}\nDone.',
          ];
          for (const text of frames) {
            worker.onmessage?.({
              data: { type: "token", id, delta: "x", text },
            } as MessageEvent);
          }
          worker.onmessage?.({
            data: { type: "result", id, text: frames[frames.length - 1], device: "wasm" },
          } as MessageEvent);
        });
      }
    });

    const emittedPreviews: string[] = [];
    await runAgentTurn(
      [{ role: "user", content: "say hello and explain" }],
      "/home?tab=TaskFlow",
      () => {},
      {
        onToken: (_delta, fullText) => {
          emittedPreviews.push(fullText);
        },
      }
    );

    expect(emittedPreviews.length).toBeGreaterThan(0);
    for (let i = 1; i < emittedPreviews.length; i++) {
      expect(emittedPreviews[i]).not.toBe(emittedPreviews[i - 1]);
    }
    expect(emittedPreviews.every((p) => !p.includes("ACTION:"))).toBe(true);
  });
});

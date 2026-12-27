// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../../data/db";
import { LOCAL_MODELS } from "../models";
import {
  BENCHMARK_CASES,
  BENCHMARK_STORAGE_KEY,
  clearBenchmarkResults,
  formatBenchmarkReport,
  loadBenchmarkResults,
  runModelBenchmark,
  runTryBoth,
  saveBenchmarkResult,
} from "../modelBenchmark";
import { selectLocalTools } from "../toolAdapters";

const mocks = vi.hoisted(() => ({
  getPackStatus: vi.fn(),
  runLocalModelWithWorker: vi.fn(),
  unloadLocalModel: vi.fn(),
  listDownloadedModelIds: vi.fn(),
  estimateStorageSpace: vi.fn(),
  getStoragePersistenceState: vi.fn(),
}));

vi.mock("../llmClient", async () => {
  const actual = await vi.importActual<typeof import("../llmClient")>("../llmClient");
  return {
    ...actual,
    runLocalModelWithWorker: mocks.runLocalModelWithWorker,
    unloadLocalModel: mocks.unloadLocalModel,
  };
});

vi.mock("../../../offline/store", async () => {
  const actual = await vi.importActual<typeof import("../../../offline/store")>("../../../offline/store");
  return {
    ...actual,
    getPackStatus: mocks.getPackStatus,
  };
});

vi.mock("../modelCache", async () => {
  const actual = await vi.importActual<typeof import("../modelCache")>("../modelCache");
  return {
    ...actual,
    listDownloadedModelIds: mocks.listDownloadedModelIds,
    estimateStorageSpace: mocks.estimateStorageSpace,
    getStoragePersistenceState: mocks.getStoragePersistenceState,
  };
});

import LocalAISettings from "../LocalAISettings";

const lfm = LOCAL_MODELS[0];
const qwen = LOCAL_MODELS[1];

function setNativeValue(el: HTMLInputElement, value: string) {
  const proto = HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Stage 5: Local AI model benchmark & comparison", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    window.history.replaceState(null, "", "/?debug=1");
    localStorage.clear();
    clearBenchmarkResults();
    vi.clearAllMocks();
    mocks.getPackStatus.mockResolvedValue({ ready: true });
    mocks.listDownloadedModelIds.mockResolvedValue(new Set([lfm.id, qwen.id]));
    mocks.estimateStorageSpace.mockResolvedValue({
      supported: true,
      usageBytes: 100 * 1024 * 1024,
      quotaBytes: 2 * 1024 * 1024 * 1024,
      freeBytes: 1.9 * 1024 * 1024 * 1024,
    });
    mocks.getStoragePersistenceState.mockResolvedValue("not_persistent");

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
  });

  it("hides the Test tab unless ?debug=1 is present", async () => {
    window.history.replaceState(null, "", "/");
    await act(async () => {
      root.render(<LocalAISettings />);
    });
    await act(async () => {
      await Promise.resolve();
    });
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.find((b) => b.textContent?.trim() === "Test")).toBeUndefined();
  });

  it("includes 20 fixed commands (15 EN, 5 SW), matches tool selection, and never writes real Dexie data", async () => {
    expect(BENCHMARK_CASES).toHaveLength(20);
    const swCount = BENCHMARK_CASES.filter((c) => c.language === "sw").length;
    const enCount = BENCHMARK_CASES.filter((c) => c.language === "en").length;
    expect(enCount).toBe(15);
    expect(swCount).toBe(5);

    for (const c of BENCHMARK_CASES) {
      const selected = selectLocalTools("/home", c.prompt).map((t) => t.name);
      expect(selected, `Expected tool ${c.expectedTool} for "${c.prompt}"`).toContain(
        c.expectedTool
      );
    }

    const beforeNotes = await db.notes.count();
    const beforeTasks = await db.tasks.count();

    mocks.runLocalModelWithWorker.mockImplementation(async (_model, messages) => {
      const prompt = messages[0]?.content ?? "";
      if (prompt.includes("call mum")) {
        return `<|tool_call_start|>[create_task(title="Call mum")]<|tool_call_end|>`;
      }
      return "Not sure.";
    });

    const res = await runModelBenchmark(lfm);
    expect(res.totalCount).toBe(20);
    expect(res.swahiliTotalCount).toBe(5);
    expect(res.correctCount).toBe(1);

    expect(await db.notes.count()).toBe(beforeNotes);
    expect(await db.tasks.count()).toBe(beforeTasks);
  });

  it("computes accurate scorecard metrics (correct/20, Swahili/5, failures, errors) and persists in localStorage", async () => {
    let callIdx = 0;
    mocks.runLocalModelWithWorker.mockImplementation(async (_model, messages) => {
      callIdx += 1;
      const prompt = messages[0]?.content ?? "";
      if (prompt.includes("call mum")) {
        return `<|tool_call_start|>[create_task(title="Call mum")]<|tool_call_end|>`;
      }
      if (prompt.includes("kumpigia mama")) {
        return `<|tool_call_start|>[create_task(title="Kumpigia mama")]<|tool_call_end|>`;
      }
      if (prompt.includes("Tafuta maana ya neno rafiki")) {
        return `<|tool_call_start|>[lookup_dictionary(word="rafiki")]<|tool_call_end|>`;
      }
      if (callIdx === 2) {
        return `<|tool_call_start|>[not_a_real_tool(x=1)]<|tool_call_end|>`;
      }
      if (callIdx === 3) {
        throw new Error("out of memory");
      }
      return `<|tool_call_start|>[search(query="unrelated")]<|tool_call_end|>`;
    });

    const run = await runModelBenchmark(lfm);
    expect(run.correctCount).toBe(3);
    expect(run.totalCount).toBe(20);
    expect(run.swahiliCorrectCount).toBe(2);
    expect(run.swahiliTotalCount).toBe(5);
    expect(run.runtimeErrorCount).toBe(1);
    expect(run.failureCount).toBe(17);
    expect(run.sizeLabel).toBe(lfm.sizeLabel);
    expect(run.avgReplyMs).toBeGreaterThanOrEqual(0);

    saveBenchmarkResult(run);
    const reloaded = loadBenchmarkResults();
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0].correctCount).toBe(3);
    expect(localStorage.getItem(BENCHMARK_STORAGE_KEY)).toBeTruthy();
  });

  it("runs Try both strictly sequentially, unloads Model A before Model B, and renders side by side", async () => {
    const events: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    mocks.unloadLocalModel.mockImplementation(() => {
      events.push("unload");
    });

    mocks.runLocalModelWithWorker.mockImplementation(async (model) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push(`start:${model.id}`);
      await Promise.resolve();
      events.push(`end:${model.id}`);
      inFlight -= 1;
      return model.id === lfm.id
        ? `<|tool_call_start|>[create_task(title="Call mum")]<|tool_call_end|>`
        : `<tool_call>{"name":"create_task","arguments":{"title":"Call mum"}}</tool_call>`;
    });

    const out = await runTryBoth(lfm, qwen, "Add a task to call mum tomorrow");
    expect(maxInFlight).toBe(1);
    expect(events).toEqual([
      `start:${lfm.id}`,
      `end:${lfm.id}`,
      "unload",
      `start:${qwen.id}`,
      `end:${qwen.id}`,
    ]);
    expect(out.a.parsedSummary).toContain("ACTION create_task");
    expect(out.b.parsedSummary).toContain("ACTION create_task");

    await act(async () => {
      root.render(<LocalAISettings />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    const testTabBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
      (b) => b.textContent?.trim() === "Test"
    );
    expect(testTabBtn).toBeTruthy();
    await act(async () => {
      testTabBtn?.click();
    });

    const promptInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Prompt to test on both models"]'
    );
    expect(promptInput).toBeTruthy();
    await act(async () => {
      if (promptInput) setNativeValue(promptInput, "Add a task to call mum tomorrow");
    });

    const tryBothBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === "Try both"
    );
    expect(tryBothBtn).toBeTruthy();
    await act(async () => {
      tryBothBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const sideBySide = container.querySelector('[data-testid="local-ai-try-both-results"]');
    expect(sideBySide).toBeTruthy();
    expect(sideBySide?.textContent).toContain("Model A:");
    expect(sideBySide?.textContent).toContain("Model B:");
    expect(sideBySide?.textContent).toContain("ACTION create_task");
  });

  it("handles abort mid-benchmark and rejects uncached models with zero cloud fetch calls", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    mocks.getPackStatus.mockResolvedValueOnce({ ready: false });
    await expect(runModelBenchmark(lfm)).rejects.toThrow(/not downloaded/i);
    expect(fetchSpy).not.toHaveBeenCalled();

    const controller = new AbortController();
    mocks.getPackStatus.mockResolvedValue({ ready: true });
    mocks.runLocalModelWithWorker.mockImplementation(async () => {
      controller.abort();
      throw new DOMException("Stopped", "AbortError");
    });

    await expect(runModelBenchmark(lfm, { signal: controller.signal })).rejects.toThrow(/Stopped/i);
    expect(loadBenchmarkResults()).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("copies formatted plain-text benchmark summary manually without network calls", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    saveBenchmarkResult({
      id: "run-1",
      modelId: lfm.id,
      modelLabel: lfm.label,
      repo: lfm.repo,
      dtype: lfm.dtype,
      sizeLabel: lfm.sizeLabel,
      sizeBytes: lfm.sizeBytes,
      ranAt: Date.now(),
      correctCount: 16,
      totalCount: 20,
      swahiliCorrectCount: 4,
      swahiliTotalCount: 5,
      avgReplyMs: 2450,
      failureCount: 4,
      runtimeErrorCount: 0,
      deviceHint: "Android browser",
      cases: [],
    });

    await act(async () => {
      root.render(<LocalAISettings />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    const testTabBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
      (b) => b.textContent?.trim() === "Test"
    );
    await act(async () => {
      testTabBtn?.click();
    });

    const copyBtn = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === "Copy results"
    );
    expect(copyBtn).toBeTruthy();

    await act(async () => {
      copyBtn?.click();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    const report = writeText.mock.calls[0][0] as string;
    expect(report).toContain(lfm.label);
    expect(report).toContain("16/20 correct");
    expect(report).toContain("Kiswahili 4/5");
    expect(report).toContain("2.5 s");
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(formatBenchmarkReport([])).toContain("No benchmark results saved yet.");
  });
});

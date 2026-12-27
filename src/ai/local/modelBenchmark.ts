// src/ai/local/modelBenchmark.ts
// Stage 5: Compare on-device models inside Settings -> Local AI -> Test.
// Runs 20 fixed commands (15 English, 5 Kiswahili) strictly against a temporary
// in-memory test workspace context — NEVER reads or writes real user data.
// Results stay device-local in localStorage; sharing is manual copy only.

import { runLocalModelWithWorker, unloadLocalModel, formatLocalModelError } from "./llmClient";
import { getPackIdForLocalModelId } from "../../offline/manifest";
import { getPackStatus } from "../../offline/store";
import type { LocalModelSpec } from "./models";
import {
  buildLocalSystemPrompt,
  parseLocalModelReply,
  selectLocalTools,
  type LocalParsedReply,
} from "./toolAdapters";

export const BENCHMARK_STORAGE_KEY = "panga-local-ai-benchmarks-v1";
export const BENCHMARK_TEMP_WORKSPACE_LABEL = "Benchmark Sandbox";

export interface BenchmarkCase {
  id: string;
  language: "en" | "sw";
  prompt: string;
  expectedKind: "ACTION" | "READ" | "UI";
  expectedTool: string;
  /** Every group must match at least one substring in serialized args (case-insensitive). */
  requiredArgAnyOf?: string[][];
  label: string;
}

export interface BenchmarkCaseResult {
  caseId: string;
  language: "en" | "sw";
  label: string;
  prompt: string;
  expectedTool: string;
  correct: boolean;
  failed: boolean;
  runtimeError: boolean;
  elapsedMs: number;
  parsedSummary: string;
  rawText: string;
  reason?: string;
}

export interface BenchmarkRunResult {
  id: string;
  modelId: string;
  modelLabel: string;
  repo: string;
  dtype: string;
  sizeLabel: string;
  sizeBytes: number;
  ranAt: number;
  correctCount: number;
  totalCount: number;
  swahiliCorrectCount: number;
  swahiliTotalCount: number;
  avgReplyMs: number;
  failureCount: number;
  runtimeErrorCount: number;
  deviceHint: string;
  cases: BenchmarkCaseResult[];
}

export interface BenchmarkProgress {
  completed: number;
  total: number;
  currentCase: BenchmarkCase;
  latestResult?: BenchmarkCaseResult;
}

export interface TryBothSideResult {
  modelId: string;
  modelLabel: string;
  repo: string;
  dtype: string;
  elapsedMs: number;
  parsedSummary: string;
  cleanText: string;
  rawText: string;
  error?: string;
}

export interface TryBothResult {
  prompt: string;
  ranAt: number;
  a: TryBothSideResult;
  b: TryBothSideResult;
}

export const BENCHMARK_CASES: ReadonlyArray<BenchmarkCase> = [
  // 15 English commands
  {
    id: "en-task-call-mum",
    language: "en",
    label: "Add task for tomorrow",
    prompt: "Add a task to call mum tomorrow",
    expectedKind: "ACTION",
    expectedTool: "create_task",
    requiredArgAnyOf: [["mum", "mom"]],
  },
  {
    id: "en-note-trip",
    language: "en",
    label: "Create note",
    prompt: "Create a note titled Trip checklist with pack passport",
    expectedKind: "ACTION",
    expectedTool: "create_note",
    requiredArgAnyOf: [["trip", "passport"]],
  },
  {
    id: "en-reminder-water",
    language: "en",
    label: "Create reminder",
    prompt: "Remind me to drink water at 5pm",
    expectedKind: "ACTION",
    expectedTool: "create_reminder",
    requiredArgAnyOf: [["water"]],
  },
  {
    id: "en-list-milk",
    language: "en",
    label: "Add list item",
    prompt: "Add milk to my groceries list",
    expectedKind: "ACTION",
    expectedTool: "add_list_item",
    requiredArgAnyOf: [["milk"]],
  },
  {
    id: "en-dict-ephemeral",
    language: "en",
    label: "Dictionary lookup",
    prompt: "Define ephemeral",
    expectedKind: "READ",
    expectedTool: "lookup_dictionary",
    requiredArgAnyOf: [["ephemeral"]],
  },
  {
    id: "en-search-budget",
    language: "en",
    label: "Search items",
    prompt: "Search for budget",
    expectedKind: "READ",
    expectedTool: "search",
    requiredArgAnyOf: [["budget"]],
  },
  {
    id: "en-nav-reminders",
    language: "en",
    label: "Open tab",
    prompt: "Open my reminders tab",
    expectedKind: "UI",
    expectedTool: "navigate",
    requiredArgAnyOf: [["reminder"]],
  },
  {
    id: "en-thought-walk",
    language: "en",
    label: "Save thought",
    prompt: "Save a thought: walk before sunrise",
    expectedKind: "ACTION",
    expectedTool: "create_thought",
    requiredArgAnyOf: [["walk", "sunrise"]],
  },
  {
    id: "en-task-bill",
    language: "en",
    label: "Add bill task",
    prompt: "Add a task to pay electricity bill today",
    expectedKind: "ACTION",
    expectedTool: "create_task",
    requiredArgAnyOf: [["electricity", "bill"]],
  },
  {
    id: "en-read-tasks",
    language: "en",
    label: "List tasks",
    prompt: "Show my tasks",
    expectedKind: "READ",
    expectedTool: "list_tasks",
  },
  {
    id: "en-reorder-gamma",
    language: "en",
    label: "Reorder task first",
    prompt: "Put task Gamma first",
    expectedKind: "ACTION",
    expectedTool: "reorder_tasks",
    requiredArgAnyOf: [["gamma"]],
  },
  {
    id: "en-note-meeting",
    language: "en",
    label: "Meeting note",
    prompt: "Create a note about project kickoff",
    expectedKind: "ACTION",
    expectedTool: "create_note",
    requiredArgAnyOf: [["project", "kickoff"]],
  },
  {
    id: "en-list-bread",
    language: "en",
    label: "Add shopping item",
    prompt: "Add bread to my shopping list",
    expectedKind: "ACTION",
    expectedTool: "add_list_item",
    requiredArgAnyOf: [["bread"]],
  },
  {
    id: "en-reminder-report",
    language: "en",
    label: "Report reminder",
    prompt: "Remind me to submit the report tomorrow",
    expectedKind: "ACTION",
    expectedTool: "create_reminder",
    requiredArgAnyOf: [["report"]],
  },
  {
    id: "en-find-dentist",
    language: "en",
    label: "Find item",
    prompt: "Find my dentist appointment",
    expectedKind: "READ",
    expectedTool: "search",
    requiredArgAnyOf: [["dentist"]],
  },
  // 5 Kiswahili commands (25%)
  {
    id: "sw-task-mama",
    language: "sw",
    label: "Swahili: Add task",
    prompt: "Ongeza kazi ya kumpigia mama kesho",
    expectedKind: "ACTION",
    expectedTool: "create_task",
    requiredArgAnyOf: [["mama", "kumpigia", "mum"]],
  },
  {
    id: "sw-note-wiki",
    language: "sw",
    label: "Swahili: Create note",
    prompt: "Andika dokezo kuhusu mipango ya wiki",
    expectedKind: "ACTION",
    expectedTool: "create_note",
    requiredArgAnyOf: [["mipango", "wiki", "dokezo"]],
  },
  {
    id: "sw-reminder-dawa",
    language: "sw",
    label: "Swahili: Create reminder",
    prompt: "Nikumbushe kunywa dawa saa mbili",
    expectedKind: "ACTION",
    expectedTool: "create_reminder",
    requiredArgAnyOf: [["dawa", "kunywa", "medicine"]],
  },
  {
    id: "sw-dict-rafiki",
    language: "sw",
    label: "Swahili: Dictionary lookup",
    prompt: "Tafuta maana ya neno rafiki",
    expectedKind: "READ",
    expectedTool: "lookup_dictionary",
    requiredArgAnyOf: [["rafiki"]],
  },
  {
    id: "sw-search-bajeti",
    language: "sw",
    label: "Swahili: Search",
    prompt: "Tafuta bajeti kwenye daftari langu",
    expectedKind: "READ",
    expectedTool: "search",
    requiredArgAnyOf: [["bajeti", "budget"]],
  },
];

export function summarizeParsedReply(parsed: LocalParsedReply): string {
  const parts: string[] = [];
  for (const a of parsed.actions) {
    parts.push(`ACTION ${a.type}`);
  }
  for (const r of parsed.reads) {
    parts.push(`READ ${r.tool}`);
  }
  for (const u of parsed.uiCalls) {
    parts.push(`UI ${u.tool}`);
  }
  if (parts.length > 0) return parts.join(" · ");
  if (parsed.invalidIssues.length > 0) return `Invalid tool (${parsed.invalidIssues[0]})`;
  if (parsed.cleanText) return `Text reply only`;
  return "Empty reply";
}

export function evaluateBenchmarkCase(
  testCase: BenchmarkCase,
  parsed: LocalParsedReply
): { correct: boolean; failed: boolean; reason?: string } {
  if (parsed.invalidIssues.length > 0 && parsed.actions.length === 0 && parsed.reads.length === 0 && parsed.uiCalls.length === 0) {
    return { correct: false, failed: true, reason: parsed.invalidIssues[0] };
  }

  let matchedObj: Record<string, unknown> | null = null;
  if (testCase.expectedKind === "ACTION") {
    const found = parsed.actions.find((a) => a.type === testCase.expectedTool);
    if (found) matchedObj = found.data as Record<string, unknown>;
  } else if (testCase.expectedKind === "READ") {
    const found = parsed.reads.find((r) => r.tool === testCase.expectedTool);
    if (found) matchedObj = found as unknown as Record<string, unknown>;
  } else {
    const found = parsed.uiCalls.find((u) => u.tool === testCase.expectedTool);
    if (found) matchedObj = found as unknown as Record<string, unknown>;
  }

  if (!matchedObj) {
    const got = summarizeParsedReply(parsed);
    return {
      correct: false,
      failed: true,
      reason: `Expected ${testCase.expectedKind} ${testCase.expectedTool}, got ${got}.`,
    };
  }

  if (testCase.requiredArgAnyOf && testCase.requiredArgAnyOf.length > 0) {
    const hay = JSON.stringify(matchedObj).toLowerCase();
    for (const group of testCase.requiredArgAnyOf) {
      const ok = group.some((token) => hay.includes(token.toLowerCase()));
      if (!ok) {
        return {
          correct: false,
          failed: true,
          reason: `Tool matched, missing expected detail (${group.join(" / ")}).`,
        };
      }
    }
  }

  return { correct: true, failed: false };
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export function getDeviceHint(): string {
  if (typeof navigator === "undefined") return "Unknown device";
  const ua = navigator.userAgent ?? "";
  const isAndroid = /Android/i.test(ua);
  const isMobile = /Mobile|Android|iPhone|iPad/i.test(ua);
  if (isAndroid) return "Android browser";
  if (isMobile) return "Mobile browser";
  return "Desktop browser";
}

function buildTempBenchmarkSystemPrompt(model: LocalModelSpec, promptText: string): {
  system: string;
  allowedToolNames: Set<string>;
} {
  const tools = selectLocalTools("/home", promptText);
  const allowedToolNames = new Set(tools.map((t) => t.name));
  const baseSystem = buildLocalSystemPrompt({
    model,
    activeWorkspaceLabel: BENCHMARK_TEMP_WORKSPACE_LABEL,
    tools,
  });
  const sandboxHint =
    "Temporary test workspace tasks: Alpha, Beta, Gamma. Never modify real user data.";
  return {
    system: `${baseSystem}\n${sandboxHint}`,
    allowedToolNames,
  };
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

export async function runModelBenchmark(
  model: LocalModelSpec,
  opts: {
    signal?: AbortSignal;
    onProgress?: (progress: BenchmarkProgress) => void;
    cases?: ReadonlyArray<BenchmarkCase>;
  } = {}
): Promise<BenchmarkRunResult> {
  const packId = model.packId ?? getPackIdForLocalModelId(model.id);
  const cached = packId ? (await getPackStatus(packId)).ready : false;
  if (!cached) {
    throw new Error(
      `${model.label} is not downloaded on this device. Download it in the Models tab first.`
    );
  }

  const cases = opts.cases ?? BENCHMARK_CASES;
  const results: BenchmarkCaseResult[] = [];
  let totalMs = 0;

  for (let i = 0; i < cases.length; i += 1) {
    if (opts.signal?.aborted) {
      throw new DOMException("Stopped", "AbortError");
    }
    const testCase = cases[i];
    opts.onProgress?.({
      completed: i,
      total: cases.length,
      currentCase: testCase,
    });

    const { system, allowedToolNames } = buildTempBenchmarkSystemPrompt(model, testCase.prompt);
    const start = nowMs();

    let caseResult: BenchmarkCaseResult;
    try {
      const rawText = await runLocalModelWithWorker(
        model,
        [{ role: "user", content: testCase.prompt }],
        {
          system,
          signal: opts.signal,
          maxOutputTokens: 160,
        }
      );
      const elapsedMs = Math.max(0, Math.round(nowMs() - start));
      totalMs += elapsedMs;
      const parsed = parseLocalModelReply(rawText, model, allowedToolNames);
      const judged = evaluateBenchmarkCase(testCase, parsed);
      caseResult = {
        caseId: testCase.id,
        language: testCase.language,
        label: testCase.label,
        prompt: testCase.prompt,
        expectedTool: testCase.expectedTool,
        correct: judged.correct,
        failed: judged.failed,
        runtimeError: false,
        elapsedMs,
        parsedSummary: summarizeParsedReply(parsed),
        rawText: parsed.cleanText || rawText,
        reason: judged.reason,
      };
    } catch (err) {
      if (isAbortError(err)) {
        throw err;
      }
      const elapsedMs = Math.max(0, Math.round(nowMs() - start));
      totalMs += elapsedMs;
      const friendly = formatLocalModelError(err);
      caseResult = {
        caseId: testCase.id,
        language: testCase.language,
        label: testCase.label,
        prompt: testCase.prompt,
        expectedTool: testCase.expectedTool,
        correct: false,
        failed: true,
        runtimeError: true,
        elapsedMs,
        parsedSummary: "Error",
        rawText: "",
        reason: friendly.message,
      };
    }

    results.push(caseResult);
    opts.onProgress?.({
      completed: i + 1,
      total: cases.length,
      currentCase: testCase,
      latestResult: caseResult,
    });
  }

  const swCases = results.filter((r) => r.language === "sw");
  const correctCount = results.filter((r) => r.correct).length;
  const swahiliCorrectCount = swCases.filter((r) => r.correct).length;
  const failureCount = results.filter((r) => r.failed).length;
  const runtimeErrorCount = results.filter((r) => r.runtimeError).length;
  const avgReplyMs = results.length > 0 ? Math.round(totalMs / results.length) : 0;

  return {
    id: `${model.id}-${Date.now()}`,
    modelId: model.id,
    modelLabel: model.label,
    repo: model.repo,
    dtype: model.dtype,
    sizeLabel: model.sizeLabel,
    sizeBytes: model.sizeBytes,
    ranAt: Date.now(),
    correctCount,
    totalCount: results.length,
    swahiliCorrectCount,
    swahiliTotalCount: swCases.length,
    avgReplyMs,
    failureCount,
    runtimeErrorCount,
    deviceHint: getDeviceHint(),
    cases: results,
  };
}

async function runSingleSide(
  model: LocalModelSpec,
  prompt: string,
  signal?: AbortSignal
): Promise<TryBothSideResult> {
  const packId = model.packId ?? getPackIdForLocalModelId(model.id);
  const cached = packId ? (await getPackStatus(packId)).ready : false;
  if (!cached) {
    return {
      modelId: model.id,
      modelLabel: model.label,
      repo: model.repo,
      dtype: model.dtype,
      elapsedMs: 0,
      parsedSummary: "Not downloaded",
      cleanText: "",
      rawText: "",
      error: `${model.label} is not downloaded on this device. Download it in the Models tab first.`,
    };
  }

  const { system, allowedToolNames } = buildTempBenchmarkSystemPrompt(model, prompt);
  const start = nowMs();
  try {
    const rawText = await runLocalModelWithWorker(
      model,
      [{ role: "user", content: prompt }],
      {
        system,
        signal,
        maxOutputTokens: 180,
      }
    );
    const elapsedMs = Math.max(0, Math.round(nowMs() - start));
    const parsed = parseLocalModelReply(rawText, model, allowedToolNames);
    return {
      modelId: model.id,
      modelLabel: model.label,
      repo: model.repo,
      dtype: model.dtype,
      elapsedMs,
      parsedSummary: summarizeParsedReply(parsed),
      cleanText: parsed.cleanText,
      rawText,
    };
  } catch (err) {
    if (isAbortError(err)) throw err;
    const elapsedMs = Math.max(0, Math.round(nowMs() - start));
    const friendly = formatLocalModelError(err);
    return {
      modelId: model.id,
      modelLabel: model.label,
      repo: model.repo,
      dtype: model.dtype,
      elapsedMs,
      parsedSummary: "Error",
      cleanText: "",
      rawText: "",
      error: friendly.message,
    };
  }
}

export async function runTryBoth(
  modelA: LocalModelSpec,
  modelB: LocalModelSpec,
  prompt: string,
  opts: {
    signal?: AbortSignal;
    onStage?: (stage: "a" | "b") => void;
  } = {}
): Promise<TryBothResult> {
  const trimmed = prompt.trim();
  if (!trimmed) {
    throw new Error("Enter a prompt to test both models.");
  }

  // Strictly sequential: run Model A, unload it to keep RAM safe, then run Model B.
  opts.onStage?.("a");
  const a = await runSingleSide(modelA, trimmed, opts.signal);
  if (opts.signal?.aborted) {
    throw new DOMException("Stopped", "AbortError");
  }
  unloadLocalModel();

  opts.onStage?.("b");
  const b = await runSingleSide(modelB, trimmed, opts.signal);

  return {
    prompt: trimmed,
    ranAt: Date.now(),
    a,
    b,
  };
}

export function loadBenchmarkResults(): BenchmarkRunResult[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(BENCHMARK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is BenchmarkRunResult =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.modelId === "string" &&
        typeof item.correctCount === "number" &&
        typeof item.totalCount === "number"
    );
  } catch {
    return [];
  }
}

export function saveBenchmarkResult(result: BenchmarkRunResult): BenchmarkRunResult[] {
  const existing = loadBenchmarkResults().filter((r) => r.modelId !== result.modelId);
  const next = [result, ...existing].slice(0, 12);
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(BENCHMARK_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore tiny storage quota errors.
    }
  }
  return next;
}

export function deleteBenchmarkResult(resultId: string): BenchmarkRunResult[] {
  const next = loadBenchmarkResults().filter((r) => r.id !== resultId);
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(BENCHMARK_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors.
    }
  }
  return next;
}

export function clearBenchmarkResults(): BenchmarkRunResult[] {
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(BENCHMARK_STORAGE_KEY);
    } catch {
      // Ignore errors.
    }
  }
  return [];
}

export function formatReplyDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function formatBenchmarkReport(
  results: ReadonlyArray<BenchmarkRunResult>,
  tryBoth?: TryBothResult | null
): string {
  const lines: string[] = ["Panga Local AI — Device Benchmark Summary"];
  if (results.length === 0 && !tryBoth) {
    lines.push("No benchmark results saved yet.");
    return lines.join("\n");
  }

  for (const r of results) {
    const when = new Date(r.ranAt).toISOString().slice(0, 16).replace("T", " ");
    lines.push(
      `- ${r.modelLabel} (${r.repo}, ${r.dtype}, ${r.sizeLabel}) on ${r.deviceHint} [${when}]: ` +
        `${r.correctCount}/${r.totalCount} correct ` +
        `(Kiswahili ${r.swahiliCorrectCount}/${r.swahiliTotalCount}), ` +
        `avg ${formatReplyDuration(r.avgReplyMs)}, ` +
        `failures ${r.failureCount}` +
        (r.runtimeErrorCount > 0 ? ` (${r.runtimeErrorCount} errors)` : "")
    );
  }

  if (tryBoth) {
    lines.push("");
    lines.push(`Try both prompt: "${tryBoth.prompt}"`);
    lines.push(
      `- A: ${tryBoth.a.modelLabel} (${formatReplyDuration(tryBoth.a.elapsedMs)}) -> ` +
        `${tryBoth.a.error ? `Error: ${tryBoth.a.error}` : tryBoth.a.parsedSummary}`
    );
    lines.push(
      `- B: ${tryBoth.b.modelLabel} (${formatReplyDuration(tryBoth.b.elapsedMs)}) -> ` +
        `${tryBoth.b.error ? `Error: ${tryBoth.b.error}` : tryBoth.b.parsedSummary}`
    );
  }

  return lines.join("\n");
}

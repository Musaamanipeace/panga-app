// src/ai/local/llmClient.ts
// Main-thread client for llm.worker.ts. Never falls back to any cloud provider.

import { getManifestPack, getPackIdForLocalModelId } from "../../offline/manifest";
import { getPackStatus } from "../../offline/store";
import { MISSING_MODEL_MSG } from "../../offline/pinnedModelFetch";
import { clearCrashTrace, recordCrashTrace } from "../../pwa/crashTrace";
import { getActiveLocalModel, type LocalModelSpec } from "./models";

const FIRST_WORD_TIMEOUT_MS = 90_000;
const FIRST_WORD_TIMEOUT_MSG = "This phone could not start the model. Try a smaller one.";

export interface LocalChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LocalGenerateOptions {
  system?: string;
  signal?: AbortSignal;
  maxOutputTokens?: number;
  onToken?: (delta: string, fullText: string) => void;
  onProgress?: (progress: unknown) => void;
  onNotice?: (message: string) => void;
}

export class LocalModelError extends Error {
  readonly code:
    | "no_model"
    | "not_downloaded"
    | "unsupported"
    | "out_of_memory"
    | "load_failed"
    | "generate_failed";

  constructor(code: LocalModelError["code"], message: string) {
    super(message);
    this.name = "LocalModelError";
    this.code = code;
  }
}

export function formatLocalModelError(raw: unknown): LocalModelError {
  if (raw instanceof LocalModelError) return raw;
  const msg = raw instanceof Error ? raw.message : String(raw ?? "");
  const lower = msg.toLowerCase();

  if (
    lower.includes("out of memory") ||
    lower.includes("oom") ||
    lower.includes("allocation failed") ||
    lower.includes("cannot enlarge memory") ||
    lower.includes("rangeerror")
  ) {
    return new LocalModelError(
      "out_of_memory",
      "Your device ran low on memory while running the local model. Close other tabs or pick a smaller model in Settings → Local AI."
    );
  }

  if (
    lower.includes("webassembly") ||
    (lower.includes("wasm") && lower.includes("not supported")) ||
    lower.includes("worker is not defined") ||
    lower.includes("sharedarraybuffer") ||
    (lower.includes("webgpu") && lower.includes("not supported"))
  ) {
    return new LocalModelError(
      "unsupported",
      "This browser cannot run local AI models. Try a newer browser (Chrome, Edge, or Firefox) or use slash commands like /task and /note."
    );
  }

  if (
    lower.includes("gatherblockquantized") ||
    lower.includes("could not find an implementation") ||
    lower.includes("error_code: 9")
  ) {
    return new LocalModelError(
      "unsupported",
      "This device's AI runtime cannot run that model format. Refresh the app while online so it fetches the updated runtime, pick another model in Settings → Local AI, or use slash commands like /task."
    );
  }

  if (lower.includes("could not locate file")) {
    return new LocalModelError("load_failed", MISSING_MODEL_MSG);
  }

  if (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("404") ||
    lower.includes("not found")
  ) {
    return new LocalModelError(
      "load_failed",
      "Could not load the local model files from this device. Re-download it while online in Settings → Local AI."
    );
  }

  return new LocalModelError(
    "generate_failed",
    msg.trim()
      ? `Local model error: ${msg.trim()}`
      : "The local model could not finish this reply. Try a shorter request or slash command like /task."
  );
}

type WorkerOutMsg =
  | { type: "progress"; id?: number; p: unknown }
  | { type: "notice"; message: string }
  | { type: "ready"; id: number; device: "webgpu" | "wasm" }
  | { type: "token"; id: number; delta: string; text: string }
  | { type: "result"; id: number; text: string; device: "webgpu" | "wasm" }
  | { type: "aborted"; id: number }
  | { type: "error"; id?: number; message: string }
  | { type: "unloaded" };

interface PendingJob {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  onToken?: (delta: string, fullText: string) => void;
  onProgress?: (progress: unknown) => void;
  onNotice?: (message: string) => void;
  cleanup: () => void;
}

let workerInstance: Worker | null = null;
let nextJobId = 1;
const pendingJobs = new Map<number, PendingJob>();

function getOrCreateWorker(): Worker {
  if (workerInstance) return workerInstance;
  if (typeof Worker === "undefined") {
    throw new LocalModelError(
      "unsupported",
      "This browser does not support background workers required for local AI models."
    );
  }
  const worker = new Worker(new URL("./llm.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<WorkerOutMsg>) => {
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "notice") {
      for (const job of pendingJobs.values()) {
        job.onNotice?.(msg.message);
      }
      return;
    }

    if (msg.type === "progress") {
      const target = msg.id !== undefined ? pendingJobs.get(msg.id) : undefined;
      target?.onProgress?.(msg.p);
      return;
    }

    if (msg.type === "token") {
      const job = pendingJobs.get(msg.id);
      job?.onToken?.(msg.delta, msg.text);
      return;
    }

    if (msg.type === "result") {
      const job = pendingJobs.get(msg.id);
      if (!job) return;
      pendingJobs.delete(msg.id);
      job.cleanup();
      job.resolve(msg.text);
      return;
    }

    if (msg.type === "aborted") {
      const job = pendingJobs.get(msg.id);
      if (!job) return;
      pendingJobs.delete(msg.id);
      job.cleanup();
      job.reject(new DOMException("Stopped", "AbortError"));
      return;
    }

    if (msg.type === "error") {
      if (msg.id !== undefined) {
        const job = pendingJobs.get(msg.id);
        if (!job) return;
        pendingJobs.delete(msg.id);
        job.cleanup();
        job.reject(formatLocalModelError(msg.message));
      } else {
        const err = formatLocalModelError(msg.message);
        for (const [id, job] of pendingJobs.entries()) {
          pendingJobs.delete(id);
          job.cleanup();
          job.reject(err);
        }
      }
    }
  };

  worker.onerror = (event) => {
    const err = formatLocalModelError(event.message || "Worker failed to start.");
    for (const [id, job] of pendingJobs.entries()) {
      pendingJobs.delete(id);
      job.cleanup();
      job.reject(err);
    }
    disposeLocalWorker();
  };

  workerInstance = worker;
  return worker;
}

export function disposeLocalWorker(): void {
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // Ignore termination errors.
    }
    workerInstance = null;
  }
  for (const [id, job] of pendingJobs.entries()) {
    pendingJobs.delete(id);
    job.cleanup();
    job.reject(new DOMException("Stopped", "AbortError"));
  }
}

export function unloadLocalModel(): void {
  if (!workerInstance) return;
  if (pendingJobs.size === 0) {
    // Terminating releases WASM linear memory back to the OS (dispose() does not shrink the heap).
    disposeLocalWorker();
    return;
  }
  try {
    workerInstance.postMessage({ type: "unload" });
  } catch {
    disposeLocalWorker();
  }
}

function buildWorkerMessages(messages: LocalChatMessage[], system?: string): LocalChatMessage[] {
  const out: LocalChatMessage[] = [];
  if (system?.trim()) {
    out.push({ role: "system", content: system.trim() });
  }
  for (const m of messages) {
    out.push({ role: m.role, content: m.content });
  }
  return out;
}

export async function runLocalModelWithWorker(
  model: LocalModelSpec,
  messages: LocalChatMessage[],
  opts: LocalGenerateOptions = {}
): Promise<string> {
  if (opts.signal?.aborted) {
    throw new DOMException("Stopped", "AbortError");
  }

  // Keep only one ML model in memory on phones / low-RAM devices.
  // Await unload before starting the LLM worker so both WASM heaps never overlap.
  const isConstrained =
    typeof navigator !== "undefined" &&
    (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "") ||
      ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4);
  if (isConstrained) {
    try {
      const whisper = await import("../../voice/engines/localWhisper");
      whisper.unloadWhisperModel();
    } catch {
      // Ignore unload failures when speech module is unavailable.
    }
    if (opts.signal?.aborted) {
      throw new DOMException("Stopped", "AbortError");
    }
  }

  // Persist crash breadcrumb synchronously BEFORE spawning/posting to the worker.
  recordCrashTrace({
    feature: "assistant",
    model: model.label,
    step: "loading",
    percent: null,
  });

  const packId = model.packId ?? getPackIdForLocalModelId(model.id);
  const revision = (packId ? getManifestPack(packId)?.revision : undefined) ?? model.revision;
  let recordedGenerating = false;
  let sawFirstToken = false;

  const worker = getOrCreateWorker();
  const id = nextJobId++;
  const workerMessages = buildWorkerMessages(messages, opts.system);

  return new Promise<string>((resolve, reject) => {
    const clearTrace = () => {
      clearCrashTrace();
    };

    const firstWordTimer = setTimeout(() => {
      if (sawFirstToken) return;
      try {
        worker.postMessage({ type: "stop", id });
      } catch {
        // Ignore postMessage errors when timing out.
      }
      pendingJobs.delete(id);
      cleanup();
      clearTrace();
      reject(new LocalModelError("load_failed", FIRST_WORD_TIMEOUT_MSG));
    }, FIRST_WORD_TIMEOUT_MS);

    const onAbort = () => {
      try {
        worker.postMessage({ type: "stop", id });
      } catch {
        // Ignore postMessage errors when tearing down.
      }
      pendingJobs.delete(id);
      cleanup();
      clearTrace();
      reject(new DOMException("Stopped", "AbortError"));
    };

    const cleanup = () => {
      clearTimeout(firstWordTimer);
      opts.signal?.removeEventListener("abort", onAbort);
    };

    pendingJobs.set(id, {
      resolve: (text) => {
        clearTrace();
        resolve(text);
      },
      reject: (err) => {
        clearTrace();
        reject(err);
      },
      onToken: (delta, fullText) => {
        if (!sawFirstToken) {
          sawFirstToken = true;
          clearTimeout(firstWordTimer);
        }
        if (!recordedGenerating) {
          recordedGenerating = true;
          recordCrashTrace({
            feature: "assistant",
            model: model.label,
            step: "generating",
            percent: null,
          });
        }
        opts.onToken?.(delta, fullText);
      },
      onProgress: opts.onProgress,
      onNotice: opts.onNotice,
      cleanup,
    });

    opts.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      worker.postMessage({
        type: "generate",
        id,
        repo: model.repo,
        dtype: model.dtype,
        ...(revision ? { revision } : {}),
        messages: workerMessages,
        maxNewTokens: opts.maxOutputTokens ?? 512,
      });
    } catch (err) {
      pendingJobs.delete(id);
      cleanup();
      clearTrace();
      reject(formatLocalModelError(err));
    }
  });
}

export async function runLocalChatCompletion(
  messages: LocalChatMessage[],
  opts: LocalGenerateOptions = {}
): Promise<{ text: string; provider: "local"; model: string }> {
  const model = getActiveLocalModel();
  if (!model) {
    throw new LocalModelError(
      "no_model",
      "No local model is selected yet. Open Settings → Local AI to download and select one (local mode never falls back to cloud providers)."
    );
  }

  const packId = model.packId ?? getPackIdForLocalModelId(model.id);
  const cached = packId ? (await getPackStatus(packId)).ready : false;
  if (!cached) {
    throw new LocalModelError(
      "not_downloaded",
      `${model.label} is not downloaded on this device. Open Settings → Local AI to download it (local mode never falls back to cloud providers).`
    );
  }

  const text = await runLocalModelWithWorker(model, messages, opts);
  return { text, provider: "local", model: model.repo };
}

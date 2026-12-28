// src/ai/local/llm.worker.ts
// Runs a single local ONNX text-generation model off the main thread.
// WebGPU first with automatic WASM fallback; reuses self-hosted /ort/ runtime.

import {
  env,
  InterruptableStoppingCriteria,
  pipeline,
  TextStreamer,
} from "@huggingface/transformers";
import { createCacheOnlyFetch, pinModelRevision } from "../../offline/pinnedModelFetch";

type ChatMsg = { role: "system" | "user" | "assistant"; content: string };

type WorkerRequest =
  | { type: "load"; id: number; repo: string; dtype: "q4" | "q4f16" | "q8"; revision?: string }
  | {
      type: "generate";
      id: number;
      repo: string;
      dtype: "q4" | "q4f16" | "q8";
      revision?: string;
      messages: ChatMsg[];
      maxNewTokens?: number;
    }
  | { type: "stop"; id: number }
  | { type: "unload" };

const ctx = self as unknown as {
  postMessage(message: unknown): void;
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
};

function isOldSafari(): boolean {
  const ua = navigator.userAgent;
  if (!/Safari\//.test(ua) || /Chrome|Chromium|Edg|Android|OPR/.test(ua)) return false;
  const m = /Version\/(\d+)/.exec(ua);
  return !!m && Number(m[1]) < 26 && !("gpu" in navigator);
}

function isConstrainedDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof mem === "number" && mem <= 4;
}

function shouldUsePlainWasm(): boolean {
  return (
    isConstrainedDevice() ||
    isOldSafari() ||
    typeof navigator === "undefined" ||
    !("gpu" in navigator)
  );
}

function setOrtWasmPaths(plain: boolean): void {
  const s = plain ? "" : ".asyncify";
  onnxEnv.wasm.wasmPaths = {
    mjs: `${self.location.origin}/ort/ort-wasm-simd-threaded${s}.mjs`,
    wasm: `${self.location.origin}/ort/ort-wasm-simd-threaded${s}.wasm`,
  };
}

env.allowLocalModels = false;
env.useWasmCache = false;
const host = import.meta.env.VITE_MODEL_HOST as string | undefined;
if (host) env.remoteHost = host.endsWith("/") ? host : `${host}/`;

const onnxEnv = env.backends.onnx as unknown as {
  wasm: { wasmPaths: unknown; numThreads?: number; proxy?: boolean };
};
setOrtWasmPaths(shouldUsePlainWasm());
onnxEnv.wasm.numThreads =
  !isConstrainedDevice() &&
  (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated
    ? Math.min(4, navigator.hardwareConcurrency || 2)
    : 1;
onnxEnv.wasm.proxy = false;

env.fetch = createCacheOnlyFetch(globalThis.fetch.bind(globalThis), self.location.origin);

type GeneratorPipeline = {
  tokenizer?: unknown;
  dispose?: () => Promise<void> | void;
  (
    input: ChatMsg[] | string,
    options?: Record<string, unknown>
  ): Promise<Array<{ generated_text?: unknown }> | { generated_text?: unknown }>;
};

let activeGenerator: GeneratorPipeline | null = null;
let loadedKey = "";
let activeDevice: "webgpu" | "wasm" = "wasm";
const stopCriteriaByJob = new Map<number, InterruptableStoppingCriteria>();
const stoppedJobs = new Set<number>();

async function unloadCurrentModel(): Promise<void> {
  const prev = activeGenerator;
  activeGenerator = null;
  loadedKey = "";
  if (prev && typeof prev.dispose === "function") {
    try {
      await prev.dispose();
    } catch {
      // Ignore disposal errors from half-initialized sessions.
    }
  }
}

async function ensureModelLoaded(
  repo: string,
  dtype: "q4" | "q4f16" | "q8",
  revision: string | undefined,
  onProgress: (p: unknown) => void
): Promise<GeneratorPipeline> {
  const nextKey = `${repo}::${dtype}::${revision ?? "main"}`;
  if (activeGenerator && loadedKey === nextKey) {
    return activeGenerator;
  }

  // Strictly keep at most one model in memory at a time.
  await unloadCurrentModel();
  pinModelRevision(env, revision);

  const constrained = isConstrainedDevice();
  const gpu =
    !constrained && typeof navigator !== "undefined"
      ? (
          navigator as Navigator & {
            gpu?: {
              requestAdapter: () => Promise<{ features?: { has?: (f: string) => boolean } } | null>;
            };
          }
        ).gpu
      : undefined;

  if (gpu) {
    try {
      const adapter = await gpu.requestAdapter();
      const supportsF16 = Boolean(adapter?.features?.has?.("shader-f16"));
      const canUseWebGpu = Boolean(adapter) && (dtype !== "q4f16" || supportsF16);
      if (canUseWebGpu) {
        const gen = (await (pipeline as unknown as (...args: unknown[]) => Promise<GeneratorPipeline>)(
          "text-generation",
          repo,
          {
            device: "webgpu",
            dtype,
            ...(revision ? { revision } : {}),
            progress_callback: onProgress,
          }
        )) as GeneratorPipeline;
        activeGenerator = gen;
        loadedKey = nextKey;
        activeDevice = "webgpu";
        return gen;
      }
    } catch {
      ctx.postMessage({
        type: "notice",
        message: "WebGPU is unavailable for this model — switching to WASM.",
      });
    }
  }

  if (!activeGenerator) {
    setOrtWasmPaths(true);
  }
  const gen = (await (pipeline as unknown as (...args: unknown[]) => Promise<GeneratorPipeline>)(
    "text-generation",
    repo,
    {
      device: "wasm",
      dtype,
      ...(revision ? { revision } : {}),
      progress_callback: onProgress,
    }
  )) as GeneratorPipeline;
  activeGenerator = gen;
  loadedKey = nextKey;
  activeDevice = "wasm";
  return gen;
}

function extractGeneratedText(output: unknown, inputCount: number): string {
  const first = Array.isArray(output) ? output[0] : output;
  if (!first || typeof first !== "object") return "";
  const generated = (first as { generated_text?: unknown }).generated_text;
  if (typeof generated === "string") return generated;
  if (Array.isArray(generated)) {
    const last = generated[generated.length - 1];
    if (last && typeof last === "object" && "content" in last && typeof last.content === "string") {
      return last.content;
    }
    if (generated.length > inputCount) {
      const tail = generated.slice(inputCount);
      return tail
        .map((m) => (m && typeof m === "object" && "content" in m ? String(m.content ?? "") : ""))
        .join("\n")
        .trim();
    }
  }
  return "";
}

ctx.onmessage = async (event) => {
  const msg = event.data;

  if (msg.type === "stop") {
    stoppedJobs.add(msg.id);
    stopCriteriaByJob.get(msg.id)?.interrupt();
    return;
  }

  if (msg.type === "unload") {
    await unloadCurrentModel();
    ctx.postMessage({ type: "unloaded" });
    return;
  }

  if (msg.type === "load") {
    try {
      await ensureModelLoaded(msg.repo, msg.dtype, msg.revision, (p) => {
        ctx.postMessage({ type: "progress", id: msg.id, p });
      });
      ctx.postMessage({ type: "ready", id: msg.id, device: activeDevice });
    } catch (err) {
      ctx.postMessage({
        type: "error",
        id: msg.id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === "generate") {
    const { id, repo, dtype, revision, messages, maxNewTokens = 512 } = msg;
    const stopper = new InterruptableStoppingCriteria();
    stopCriteriaByJob.set(id, stopper);
    stoppedJobs.delete(id);

    try {
      const gen = await ensureModelLoaded(repo, dtype, revision, (p) => {
        ctx.postMessage({ type: "progress", id, p });
      });

      if (stoppedJobs.has(id)) {
        ctx.postMessage({ type: "aborted", id });
        return;
      }

      let streamed = "";
      const streamer = gen.tokenizer
        ? new TextStreamer(gen.tokenizer as ConstructorParameters<typeof TextStreamer>[0], {
            skip_prompt: true,
            // Keep tool markers (<|tool_call_start|>, <|tool_call_end|>, <tool_call>) for the parser.
            // Non-tool special tokens are stripped by replyFilter before anything reaches the screen.
            skip_special_tokens: false,
            callback_function: (chunk: string) => {
              if (!chunk || stoppedJobs.has(id)) return;
              streamed += chunk;
              ctx.postMessage({ type: "token", id, delta: chunk, text: streamed });
            },
          })
        : undefined;

      const output = await gen(messages, {
        max_new_tokens: maxNewTokens,
        do_sample: false,
        return_full_text: false,
        stopping_criteria: [stopper],
        ...(streamer ? { streamer } : {}),
      });

      if (stoppedJobs.has(id)) {
        ctx.postMessage({ type: "aborted", id });
        return;
      }

      const finalText = streamed.trim() || extractGeneratedText(output, messages.length).trim();
      ctx.postMessage({ type: "result", id, text: finalText, device: activeDevice });
    } catch (err) {
      if (stoppedJobs.has(id)) {
        ctx.postMessage({ type: "aborted", id });
      } else {
        ctx.postMessage({
          type: "error",
          id,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      stopCriteriaByJob.delete(id);
      stoppedJobs.delete(id);
    }
  }
};

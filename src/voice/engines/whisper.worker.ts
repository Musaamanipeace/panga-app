// Runs the Whisper speech model off the main thread so the UI never freezes.
import { pipeline, env } from "@huggingface/transformers";
import { createCacheOnlyFetch, pinModelRevision } from "../../offline/pinnedModelFetch";

type Msg =
  | { type: "load"; repo: string; revision?: string }
  | { type: "transcribe"; id: number; audio: Float32Array; language?: string; partial?: boolean };

const ctx = self as unknown as {
  postMessage(message: unknown): void;
  onmessage: ((e: MessageEvent<Msg>) => void) | null;
};

// Serve the WebAssembly runtime from our own origin (see scripts/copy-ort.mjs)
// instead of a public CDN. useWasmCache=false makes the runtime load straight
// from these URLs, so the service worker (not a blob: import) caches them.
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
const usePlainWasm =
  isConstrainedDevice() || isOldSafari() || typeof navigator === "undefined" || !("gpu" in navigator);
const suffix = usePlainWasm ? "" : ".asyncify";
env.allowLocalModels = false;
env.useWasmCache = false;
const host = import.meta.env.VITE_MODEL_HOST as string | undefined;
if (host) env.remoteHost = host.endsWith("/") ? host : host + "/";
const onnxEnv = env.backends.onnx as unknown as {
  wasm: { wasmPaths: unknown; numThreads?: number; proxy?: boolean };
};
onnxEnv.wasm.wasmPaths = {
  mjs: `${self.location.origin}/ort/ort-wasm-simd-threaded${suffix}.mjs`,
  wasm: `${self.location.origin}/ort/ort-wasm-simd-threaded${suffix}.wasm`,
};
onnxEnv.wasm.numThreads =
  !isConstrainedDevice() &&
  (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated
    ? Math.min(4, navigator.hardwareConcurrency || 2)
    : 1;
onnxEnv.wasm.proxy = false;

env.fetch = createCacheOnlyFetch(globalThis.fetch.bind(globalThis), self.location.origin);

let transcriber: any = null;
let loadedKey = "";
const device = "wasm";
let job: Promise<unknown> = Promise.resolve();

async function build(repo: string, revision: string | undefined, progress_callback: (p: unknown) => void) {
  pinModelRevision(env, revision);
  const model = await (pipeline as any)("automatic-speech-recognition", repo, {
    device: "wasm",
    dtype: "q8",
    ...(revision ? { revision } : {}),
    progress_callback,
  });
  return model;
}

ctx.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "load") {
      const nextKey = `${m.repo}::${m.revision ?? "main"}`;
      if (!transcriber || loadedKey !== nextKey) {
        transcriber = null;
        transcriber = await build(m.repo, m.revision, (p: unknown) => ctx.postMessage({ type: "progress", p }));
        loadedKey = nextKey;
      }
      ctx.postMessage({ type: "ready", device });
    } else if (m.type === "transcribe") {
      const id = m.id;
      const partial = !!m.partial;
      // One job at a time: the model cannot be called concurrently.
      job = job
        .then(async () => {
          if (!transcriber) throw new Error("Speech model is not loaded");
          const out = await transcriber(m.audio, {
            ...(m.language ? { language: m.language } : {}),
            task: "transcribe",
            chunk_length_s: partial ? 10 : 15,
            return_timestamps: false,
          });
          const text = Array.isArray(out) ? out.map((o: { text: string }) => o.text).join(" ") : out.text;
          ctx.postMessage({ type: "result", id, text, partial });
        })
        .catch((err: unknown) => {
          ctx.postMessage({ type: "error", id, message: err instanceof Error ? err.message : String(err) });
        });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.postMessage({ type: "error", id: m.type === "transcribe" ? m.id : undefined, message });
  }
};

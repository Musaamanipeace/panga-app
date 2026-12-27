// Runs the Whisper speech model off the main thread so the UI never freezes.
import { pipeline, env } from "@huggingface/transformers";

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
const suffix = isOldSafari() ? "" : ".asyncify";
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
onnxEnv.wasm.numThreads = (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated
  ? Math.min(4, navigator.hardwareConcurrency || 2)
  : 1;
onnxEnv.wasm.proxy = false;

const nativeFetch = globalThis.fetch.bind(globalThis);
const MISSING_MODEL_MSG = "This model file is missing. Open Downloads and tap Repair.";
env.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  // Allow same-origin runtime files (/ort/*). Model files must already live in transformers-cache.
  if (url.startsWith(self.location.origin) || url.startsWith("/")) {
    return nativeFetch(input, init);
  }
  throw new Error(MISSING_MODEL_MSG);
};

let transcriber: any = null;
let loadedKey = "";
const device = "wasm";
let job: Promise<unknown> = Promise.resolve();

async function build(repo: string, revision: string | undefined, progress_callback: (p: unknown) => void) {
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

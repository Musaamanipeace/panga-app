import { useEffect, useState } from "react";
import { WHISPER_MODELS, LANGUAGES, type WhisperModelKey } from "../models";
import { startSegmentedCapture, isCaptureSupported, type CaptureHandle } from "../audio";
import { cleanTranscript } from "../transcript";
import { markModelReady, getVoicePrefs } from "../prefs";
import { formatPackSize, getManifestPack, getPackIdForVoiceModelKey } from "../../offline/manifest";
import { getPackStatus } from "../../offline/store";
import {
  clearOfflineDownloadControls,
  makeDownloadKey,
  removeOfflineDownload,
  upsertOfflineDownload,
} from "../../pwa/offlineDownloads";
import type { EngineEvents, EngineOptions, VoiceEngine } from "../types";

const IDLE_TERMINATE_MS = 5 * 60 * 1000;

type Progress = (fraction: number | null) => void;

export type WhisperLoadPhase = "idle" | "downloading" | "loading" | "ready" | "error";

export interface WhisperDownloadState {
  phase: WhisperLoadPhase;
  busy: boolean;
  model: WhisperModelKey | null;
  progress: number | null;
  error: string | null;
}

const whisperDlListeners = new Set<() => void>();
let whisperDlState: WhisperDownloadState = {
  phase: "idle",
  busy: false,
  model: null,
  progress: null,
  error: null,
};

function setWhisperDlState(next: WhisperDownloadState) {
  whisperDlState = next;
  for (const listener of whisperDlListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

export function getWhisperDownloadState(): WhisperDownloadState {
  return whisperDlState;
}

export function subscribeWhisperDownloadState(listener: () => void): () => void {
  whisperDlListeners.add(listener);
  return () => {
    whisperDlListeners.delete(listener);
  };
}

export function useWhisperDownloadState(): WhisperDownloadState {
  const [state, setState] = useState<WhisperDownloadState>(() => getWhisperDownloadState());
  useEffect(() => {
    setState(getWhisperDownloadState());
    return subscribeWhisperDownloadState(() => {
      setState(getWhisperDownloadState());
    });
  }, []);
  return state;
}

function isConstrainedDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof mem === "number" && mem <= 4;
}

/** Owns the Whisper web worker: loads a model once, then transcribes phrases. */
class WhisperClient {
  private worker: Worker | null = null;
  private loadedRepo = "";
  private nextId = 1;
  private loadToken = 0;
  private pending = new Map<number, { resolve(t: string): void; reject(e: Error): void }>();
  private loadWaiter: { token: number; resolve(): void; reject(e: Error): void } | null = null;
  private loadPromise: Promise<void> | null = null;
  private loadingRepo = "";
  private loadingModel: WhisperModelKey | null = null;
  private files = new Map<string, { loaded: number; total: number }>();
  private progressListeners = new Set<Progress>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private runtimeDevice = "wasm";
  private notice = "";

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./whisper.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent) => this.onMessage(e.data);
    w.onerror = (e) => this.failAll(new Error(e.message || "Speech worker crashed"));
    this.worker = w;
    return w;
  }

  private emitProgress(fraction: number | null) {
    for (const cb of this.progressListeners) {
      try {
        cb(fraction);
      } catch {
        // Ignore listener errors.
      }
    }
    if (this.loadingModel) {
      const pct = fraction === null ? null : Math.min(99, Math.round(fraction * 100));
      const phase: WhisperLoadPhase = "loading";
      setWhisperDlState({
        phase,
        busy: true,
        model: this.loadingModel,
        progress: fraction,
        error: null,
      });
      void import("../../pwa/crashTrace")
        .then((m) =>
          m.recordCrashTrace({
            feature: "speech",
            model: WHISPER_MODELS[this.loadingModel!].label,
            step: phase === "loading" ? "loading" : "downloading",
            percent: pct,
          })
        )
        .catch(() => {});
      upsertOfflineDownload({
        id: this.loadingModel,
        kind: "speech",
        label: `Speech · ${WHISPER_MODELS[this.loadingModel].label}`,
        status: phase === "loading" ? "loading" : "downloading",
        transport: "streaming",
        percent: pct,
        route: "/downloads?tab=files&focus=voice",
        error: null,
      });
    }
  }

  private onMessage(m: any) {
    if (m.type === "notice") {
      this.notice = m.message ?? "";
    } else if (m.type === "progress") {
      const p = m.p ?? {};
      if (p.status === "reset") {
        this.files.clear();
        this.emitProgress(null);
      } else if (p.status === "progress" && p.file && typeof p.total === "number") {
        this.files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
        let loaded = 0;
        let total = 0;
        this.files.forEach((f) => {
          loaded += f.loaded;
          total += f.total;
        });
        this.emitProgress(total > 0 ? Math.min(1, loaded / total) : null);
      }
    } else if (m.type === "ready") {
      this.runtimeDevice = m.device ?? "wasm";
      const waiter = this.loadWaiter;
      this.loadWaiter = null;
      waiter?.resolve();
    } else if (m.type === "result") {
      this.pending.get(m.id)?.resolve(m.text ?? "");
      this.pending.delete(m.id);
    } else if (m.type === "error") {
      const err = new Error(m.message || "Speech recognition failed");
      if (m.id !== undefined && this.pending.has(m.id)) {
        this.pending.get(m.id)!.reject(err);
        this.pending.delete(m.id);
      } else {
        const waiter = this.loadWaiter;
        this.loadWaiter = null;
        waiter?.reject(err);
      }
    }
  }

  private failAll(err: Error) {
    const waiter = this.loadWaiter;
    this.loadWaiter = null;
    waiter?.reject(err);
    this.pending.forEach((p) => p.reject(err));
    this.pending.clear();
    this.dispose();
  }

  async load(model: WhisperModelKey, onProgress?: Progress): Promise<void> {
    const packId = getPackIdForVoiceModelKey(model);
    const pack = packId ? getManifestPack(packId) : undefined;
    if (packId) {
      const status = await getPackStatus(packId);
      if (!status.ready) {
        const sizeLabel = pack ? formatPackSize(pack.totalBytes) : `${WHISPER_MODELS[model].approxMb} MB`;
        throw new Error(`Voice typing needs a ${sizeLabel} download`);
      }
    }
    const repo = pack?.repo ?? WHISPER_MODELS[model].repo;
    const revision = pack?.revision ?? WHISPER_MODELS[model].revision;
    this.touch();
    if (this.worker && this.loadedRepo === repo) {
      setWhisperDlState({ phase: "ready", busy: false, model, progress: 1, error: null });
      return Promise.resolve();
    }

    if (onProgress) this.progressListeners.add(onProgress);

    // Deduplicate concurrent calls for the same model so background warmup and Downloads
    // share one live progress stream instead of clobbering each other.
    if (this.loadPromise && this.loadingRepo === repo) {
      if (onProgress && whisperDlState.progress !== null) {
        onProgress(whisperDlState.progress);
      }
      return this.loadPromise.finally(() => {
        if (onProgress) this.progressListeners.delete(onProgress);
      });
    }

    // If a different model load is already in flight, cleanly cancel & reject the first
    // waiter and terminate the old worker so neither model stays stuck forever.
    if (this.loadWaiter) {
      const superseded = this.loadWaiter;
      this.loadWaiter = null;
      superseded.reject(new DOMException("Replaced by another speech model", "AbortError"));
      this.worker?.terminate();
      this.worker = null;
      this.loadedRepo = "";
      if (this.loadingModel) {
        const prevKey = makeDownloadKey("speech", this.loadingModel);
        clearOfflineDownloadControls(prevKey);
        removeOfflineDownload(prevKey);
      }
    }

    // Keep only one ML model in memory on phones / low-RAM devices.
    const isConstrained = isConstrainedDevice();
    const releaseOther = isConstrained
      ? import("../../ai/local/llmClient")
          .then((m) => m.unloadLocalModel())
          .catch(() => {})
      : null;

    const token = ++this.loadToken;
    this.files.clear();
    this.loadingRepo = repo;
    this.loadingModel = model;
    const key = makeDownloadKey("speech", model);
    const initialPhase: WhisperLoadPhase = "loading";

    setWhisperDlState({ phase: initialPhase, busy: true, model, progress: null, error: null });
    void import("../../pwa/crashTrace")
      .then((m) =>
        m.recordCrashTrace({
          feature: "speech",
          model: WHISPER_MODELS[model].label,
          step: initialPhase === "loading" ? "loading" : "downloading",
          percent: null,
        })
      )
      .catch(() => {});
    upsertOfflineDownload({
      id: model,
      kind: "speech",
      label: `Speech · ${WHISPER_MODELS[model].label}`,
      status: initialPhase === "loading" ? "loading" : "downloading",
      transport: "streaming",
      percent: null,
      route: "/downloads?tab=files&focus=voice",
      error: null,
    });

    const w = this.ensureWorker();
    const promise = new Promise<void>((resolve, reject) => {
      this.loadWaiter = {
        token,
        resolve: () => {
          if (this.loadToken !== token) {
            resolve();
            return;
          }
          this.loadedRepo = repo;
          markModelReady(model);
          setWhisperDlState({ phase: "ready", busy: false, model, progress: 1, error: null });
          void import("../../pwa/crashTrace").then((m) => m.clearCrashTrace()).catch(() => {});
          clearOfflineDownloadControls(key);
          removeOfflineDownload(key);
          resolve();
        },
        reject: (err: Error) => {
          if (this.loadToken !== token) {
            reject(err);
            return;
          }
          const isAbort = err.name === "AbortError";
          const message = isAbort ? "Canceled" : err.message || "Speech model failed to load";
          setWhisperDlState({
            phase: isAbort ? "idle" : "error",
            busy: false,
            model,
            progress: null,
            error: isAbort ? null : message,
          });
          void import("../../pwa/crashTrace").then((m) => m.clearCrashTrace()).catch(() => {});
          clearOfflineDownloadControls(key);
          if (isAbort) {
            removeOfflineDownload(key);
          } else {
            upsertOfflineDownload({
              id: model,
              kind: "speech",
              label: `Speech · ${WHISPER_MODELS[model].label}`,
              status: "error",
              transport: "streaming",
              percent:
                whisperDlState.progress === null ? null : Math.round(whisperDlState.progress * 100),
              route: "/downloads?tab=files&focus=voice",
              error: message,
            });
          }
          reject(err);
        },
      };
      if (releaseOther) {
        void releaseOther.then(() => {
          if (this.loadToken === token) {
            w.postMessage({ type: "load", repo, revision });
          }
        });
      } else {
        w.postMessage({ type: "load", repo, revision });
      }
    }).finally(() => {
      if (this.loadToken === token && this.loadPromise === promise) {
        this.loadPromise = null;
        this.loadingRepo = "";
        this.loadingModel = null;
        this.progressListeners.clear();
      } else if (onProgress) {
        this.progressListeners.delete(onProgress);
      }
    });

    this.loadPromise = promise;
    return promise;
  }

  cancelLoad(): void {
    if (!this.loadWaiter) return;
    const waiter = this.loadWaiter;
    this.loadWaiter = null;
    this.loadToken++;
    if (this.loadingModel) {
      const key = makeDownloadKey("speech", this.loadingModel);
      clearOfflineDownloadControls(key);
      removeOfflineDownload(key);
    }
    this.worker?.terminate();
    this.worker = null;
    this.loadedRepo = "";
    this.loadPromise = null;
    this.loadingRepo = "";
    this.loadingModel = null;
    this.progressListeners.clear();
    setWhisperDlState({ phase: "idle", busy: false, model: null, progress: null, error: null });
    void import("../../pwa/crashTrace").then((m) => m.clearCrashTrace()).catch(() => {});
    waiter.reject(new DOMException("Canceled", "AbortError"));
  }

  transcribe(pcm: Float32Array, language?: string, partial = false): Promise<string> {
    this.touch();
    const w = this.ensureWorker();
    const id = this.nextId++;
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      w.postMessage({ type: "transcribe", id, audio: pcm, language, partial }, [pcm.buffer]);
    });
  }

  /** Free the model's memory after a few idle minutes; reloading from cache is fast. */
  private touch() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.loadPromise) this.dispose();
    }, IDLE_TERMINATE_MS);
  }

  getRuntime(): { device: string; notice: string } {
    return { device: this.runtimeDevice, notice: this.notice };
  }

  dispose() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.worker?.terminate();
    this.worker = null;
    this.loadedRepo = "";
    this.loadPromise = null;
    this.loadingRepo = "";
    this.loadingModel = null;
    this.progressListeners.clear();
  }
}

const client = new WhisperClient();

/** Downloads/loads a model into the speech worker (used on dictation or manual retry). */
export function preloadWhisperModel(model: WhisperModelKey, onProgress?: Progress): Promise<void> {
  return client.load(model, onProgress);
}

/** Cancels any active speech model load cleanly. */
export function cancelWhisperLoad(): void {
  client.cancelLoad();
}

/** Frees speech model memory so another large model can run safely on phones. */
export function unloadWhisperModel(): void {
  client.dispose();
}

/** Runtime actually in use after the model loaded (WebGPU or WASM fallback). */
export function getWhisperRuntime(): { device: string; notice: string } {
  return client.getRuntime();
}

export function isLocalWhisperSupported(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof WebAssembly !== "undefined" &&
    typeof indexedDB !== "undefined" &&
    isCaptureSupported()
  );
}

export function createLocalWhisperEngine(): VoiceEngine {
  let capture: CaptureHandle | null = null;
  let queue: Promise<void> = Promise.resolve();
  let partialQueue: Promise<void> = Promise.resolve();
  let inflight = 0;
  let events: EngineEvents | null = null;
  let stopped = true;
  let phraseId = 0;

  return {
    id: "local",

    async start(ev: EngineEvents, options: EngineOptions) {
      events = ev;
      stopped = false;
      const { model } = getVoicePrefs();
      const spec = WHISPER_MODELS[model];
      const language = spec.multilingual
        ? LANGUAGES.find((l) => l.code === options.lang)?.whisper
        : undefined;

      ev.onStatus({ kind: "loading", progress: null });
      await client.load(model, (p) => {
        if (!stopped) ev.onStatus({ kind: "loading", progress: p });
      });
      if (stopped) return;

      capture = await startSegmentedCapture({
        onPartial(pcm) {
          if (stopped || inflight > 0) return;
          const id = phraseId;
          partialQueue = partialQueue.then(async () => {
            if (stopped || id !== phraseId || inflight > 0) return;
            try {
              const text = cleanTranscript(await client.transcribe(pcm, language, true));
              if (text && id === phraseId && inflight === 0) events?.onInterim(text);
            } catch {
              /* partial transcription is best-effort */
            }
          });
        },
        onSegment(pcm) {
          phraseId++;
          inflight++;
          ev.onInterim("");
          events?.onStatus({ kind: "transcribing" });
          queue = queue.then(async () => {
            try {
              const text = cleanTranscript(await client.transcribe(pcm, language));
              if (text) events?.onFinal(text);
            } catch (err) {
              events?.onError(err instanceof Error ? err.message : "Transcription failed");
            } finally {
              inflight--;
              if (inflight === 0) events?.onStatus(stopped ? { kind: "idle" } : { kind: "listening" });
            }
          });
        },
      });
      if (stopped) {
        capture.stop();
        capture = null;
        return;
      }
      ev.onStatus({ kind: "listening" });
    },

    async stop() {
      stopped = true;
      capture?.stop(); // flushes the phrase in progress into the queue
      capture = null;
      await queue;
      await partialQueue;
      events?.onStatus({ kind: "idle" });
    },
  };
}

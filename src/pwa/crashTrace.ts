// src/pwa/crashTrace.ts
// Stores a tiny device-local breadcrumb before risky model operations so if a phone
// OS kills the tab ("Aw, Snap"), the user can copy what step was running at next start.
// Never uploaded anywhere.

export type CrashTraceStep = "downloading" | "saving" | "loading" | "generating";
export type CrashTraceFeature = "assistant" | "speech" | "dictionary";

export interface CrashTraceEntry {
  feature: CrashTraceFeature;
  model: string;
  step: CrashTraceStep;
  percent: number | null;
  at: number;
}

export const CRASH_TRACE_STORAGE_KEY = "panga_crash_trace_v1";

type Listener = () => void;
const listeners = new Set<Listener>();
let activeThisSession = false;

function readRaw(): CrashTraceEntry | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(CRASH_TRACE_STORAGE_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw) as Partial<CrashTraceEntry>;
    if (
      (obj.feature !== "assistant" && obj.feature !== "speech" && obj.feature !== "dictionary") ||
      typeof obj.model !== "string" ||
      (obj.step !== "downloading" &&
        obj.step !== "saving" &&
        obj.step !== "loading" &&
        obj.step !== "generating")
    ) {
      return null;
    }
    return {
      feature: obj.feature,
      model: obj.model,
      step: obj.step,
      percent: typeof obj.percent === "number" ? Math.max(0, Math.min(100, Math.round(obj.percent))) : null,
      at: typeof obj.at === "number" ? obj.at : Date.now(),
    };
  } catch {
    return null;
  }
}

// Snapshot any leftover trace from a *previous* crashed session once at module load.
let pendingCrashTrace: CrashTraceEntry | null = readRaw();

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

export function subscribeCrashTrace(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function recordCrashTrace(entry: Omit<CrashTraceEntry, "at"> & { at?: number }): void {
  if (typeof localStorage === "undefined") return;
  activeThisSession = true;
  const next: CrashTraceEntry = {
    feature: entry.feature,
    model: entry.model,
    step: entry.step,
    percent: entry.percent === null ? null : Math.max(0, Math.min(100, Math.round(entry.percent))),
    at: entry.at ?? Date.now(),
  };
  try {
    localStorage.setItem(CRASH_TRACE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors.
  }
}

export function clearCrashTrace(): void {
  activeThisSession = false;
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(CRASH_TRACE_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function getPendingCrashTrace(): CrashTraceEntry | null {
  return pendingCrashTrace;
}

export function dismissPendingCrashTrace(): void {
  pendingCrashTrace = null;
  if (!activeThisSession) {
    clearCrashTrace();
  }
  emit();
}

export function reloadPendingCrashTraceForTests(): void {
  activeThisSession = false;
  pendingCrashTrace = readRaw();
  emit();
}

export function formatCrashTraceMessage(trace: CrashTraceEntry): string {
  const pct = trace.percent !== null ? ` at ${trace.percent}%` : "";
  return `Panga closed during ${trace.step} of ${trace.model}${pct}.`;
}

export function formatCrashTraceCopyText(trace: CrashTraceEntry): string {
  const when = new Date(trace.at).toISOString();
  const pct = trace.percent !== null ? `${trace.percent}%` : "unknown";
  return [
    `Panga crash report (device-local, not uploaded)`,
    `Message: ${formatCrashTraceMessage(trace)}`,
    `Feature: ${trace.feature}`,
    `Model: ${trace.model}`,
    `Step: ${trace.step}`,
    `Percent: ${pct}`,
    `Time: ${when}`,
  ].join("\n");
}

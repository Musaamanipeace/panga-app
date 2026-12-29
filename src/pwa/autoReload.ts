// src/pwa/autoReload.ts
// Manages Service Worker updates WITHOUT interrupting the user:
// - Never auto-reloads when hopping back from another app or during downloads.
// - Surfaces an "Update available" prompt via reactive state (Update now / Later).
// - Activates the waiting SW and reloads exactly once when the user accepts.

import { useEffect, useState } from "react";

const RELOAD_GUARD_KEY = "panga_sw_reload_at";
const RELOAD_COOLDOWN_MS = 10_000;
const UPDATE_THROTTLE_MS = 60_000;
const PERIODIC_UPDATE_MS = 30 * 60_000;

export interface PwaUpdateState {
  updateAvailable: boolean;
  dismissed: boolean;
  applying: boolean;
  checking: boolean;
  preloadFailed: boolean;
}

export type ManualUpdateCheckResult =
  | { status: "update-available" }
  | { status: "up-to-date" }
  | { status: "offline" }
  | { status: "unsupported" }
  | { status: "error" }
  | { status: "busy" };

type UpdateListener = () => void;
const updateListeners = new Set<UpdateListener>();
let updateState: PwaUpdateState = {
  updateAvailable: false,
  dismissed: false,
  applying: false,
  checking: false,
  preloadFailed: false,
};
let pendingApplyFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let waitingRegistration: ServiceWorkerRegistration | null = null;

function setUpdateState(patch: Partial<PwaUpdateState>): void {
  updateState = { ...updateState, ...patch };
  for (const listener of updateListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

export function getPwaUpdateState(): PwaUpdateState {
  return updateState;
}

export function subscribePwaUpdateState(listener: UpdateListener): () => void {
  updateListeners.add(listener);
  return () => {
    updateListeners.delete(listener);
  };
}

export function usePwaUpdateState(): PwaUpdateState {
  const [snap, setSnap] = useState<PwaUpdateState>(() => getPwaUpdateState());
  useEffect(() => {
    setSnap(getPwaUpdateState());
    return subscribePwaUpdateState(() => setSnap(getPwaUpdateState()));
  }, []);
  return snap;
}

export function dismissPwaUpdate(): void {
  setUpdateState({ dismissed: true });
}

const INSTALL_WAIT_MS = 12_000;

function waitForInstallingWorker(
  worker: ServiceWorker,
): Promise<"update-available" | "up-to-date" | "error"> {
  if (worker.state === "installed") {
    return Promise.resolve(
      navigator.serviceWorker.controller ? "update-available" : "up-to-date",
    );
  }
  if (worker.state === "redundant") {
    return Promise.resolve("error");
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome: "update-available" | "up-to-date" | "error") => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      worker.removeEventListener("statechange", onStateChange);
      resolve(outcome);
    };
    const onStateChange = () => {
      if (worker.state === "installed") {
        finish(navigator.serviceWorker.controller ? "update-available" : "up-to-date");
      } else if (worker.state === "redundant") {
        finish("error");
      }
    };
    const timer = window.setTimeout(() => finish("up-to-date"), INSTALL_WAIT_MS);
    worker.addEventListener("statechange", onStateChange);
  });
}

export async function checkForPwaUpdate(): Promise<ManualUpdateCheckResult> {
  if (updateState.checking || updateState.applying) {
    return { status: "busy" };
  }
  if (updateState.updateAvailable) {
    setUpdateState({ dismissed: false });
    return { status: "update-available" };
  }
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return { status: "unsupported" };
  }
  if (navigator.onLine === false) {
    return { status: "offline" };
  }

  setUpdateState({ checking: true });
  try {
    let reg = waitingRegistration;
    if (!reg && typeof navigator.serviceWorker.getRegistration === "function") {
      reg = (await navigator.serviceWorker.getRegistration()) ?? null;
      if (reg) waitingRegistration = reg;
    }
    if (!reg) {
      return { status: "unsupported" };
    }
    if (reg.waiting) {
      setUpdateState({ updateAvailable: true, dismissed: false });
      return { status: "update-available" };
    }

    await reg.update();

    if (reg.waiting) {
      setUpdateState({ updateAvailable: true, dismissed: false });
      return { status: "update-available" };
    }
    if (reg.installing) {
      const outcome = await waitForInstallingWorker(reg.installing);
      if (outcome === "update-available") {
        setUpdateState({ updateAvailable: true, dismissed: false });
      }
      return { status: outcome };
    }
    return { status: "up-to-date" };
  } catch {
    return { status: "error" };
  } finally {
    setUpdateState({ checking: false });
  }
}

export async function applyPwaUpdate(reload: () => void = () => window.location.reload()): Promise<void> {
  if (updateState.applying) return;
  setUpdateState({ applying: true });

  const applyFn = pendingApplyFn;
  if (waitingRegistration?.waiting) {
    try {
      waitingRegistration.waiting.postMessage({ type: "SKIP_WAITING" });
    } catch {
      // Fall through to reload.
    }
  }

  if (applyFn) {
    try {
      await applyFn(true);
      return;
    } catch {
      // Fall back to direct reload below.
    }
  }

  reload();
}

export function __setPwaUpdateStateForTests(patch: Partial<PwaUpdateState>): void {
  setUpdateState(patch);
}

export function __resetPwaUpdateStateForTests(): void {
  updateState = {
    updateAvailable: false,
    dismissed: false,
    applying: false,
    checking: false,
    preloadFailed: false,
  };
  pendingApplyFn = null;
  waitingRegistration = null;
}

export function isUserTyping(doc: Document = document): boolean {
  const el = doc.activeElement;
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    return !el.disabled && !(el instanceof HTMLTextAreaElement && el.readOnly);
  }
  if (el instanceof HTMLInputElement) {
    if (el.disabled || el.readOnly) return false;
    const nonTextTypes = new Set([
      "button",
      "checkbox",
      "file",
      "hidden",
      "image",
      "radio",
      "reset",
      "submit",
    ]);
    return !nonTextTypes.has(el.type);
  }
  return (el as HTMLElement).isContentEditable === true;
}

export interface AutoReloadOptions {
  reload?: () => void;
  now?: () => number;
}

export function createAutoReloadController(options: AutoReloadOptions = {}) {
  const doReload = options.reload ?? (() => window.location.reload());
  const now = options.now ?? (() => Date.now());
  let reloading = false;
  let pendingReload = false;
  let blurAttached = false;

  function withinCooldown(ts: number): boolean {
    try {
      const raw = window.sessionStorage.getItem(RELOAD_GUARD_KEY);
      if (!raw) return false;
      const prev = Number(raw);
      return Number.isFinite(prev) && ts - prev < RELOAD_COOLDOWN_MS;
    } catch {
      return false;
    }
  }

  function markReloaded(ts: number): void {
    try {
      window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(ts));
    } catch {
      // sessionStorage unavailable (private browsing / restricted storage)
    }
  }

  function attemptReload(): boolean {
    if (reloading) return false;
    const ts = now();
    if (withinCooldown(ts)) return false;

    if (isUserTyping()) {
      pendingReload = true;
      if (!blurAttached) {
        blurAttached = true;
        const onResume = () => {
          if (!pendingReload || isUserTyping()) return;
          document.removeEventListener("focusout", onResume, true);
          document.removeEventListener("visibilitychange", onResume);
          blurAttached = false;
          attemptReload();
        };
        document.addEventListener("focusout", onResume, true);
        document.addEventListener("visibilitychange", onResume);
      }
      return false;
    }

    pendingReload = false;
    reloading = true;
    markReloaded(ts);
    doReload();
    return true;
  }

  return {
    scheduleReload: attemptReload,
    isPending: () => pendingReload,
  };
}

export interface RegisterSWOptionsLike {
  immediate?: boolean;
  onNeedRefresh?: () => void;
  onRegisteredSW?: (swUrl: string, registration: ServiceWorkerRegistration | undefined) => void;
  onOfflineReady?: () => void;
  onRegisterError?: (error: unknown) => void;
}

export type RegisterSWLoader = () => Promise<{
  registerSW: (options?: RegisterSWOptionsLike) => (reloadPage?: boolean) => Promise<void>;
}>;

let initialized = false;

export function setupAutoUpdateReload(loadRegisterSW?: RegisterSWLoader): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  // Never auto-reload on chunk preload failure; offer a manual Update/Reload prompt instead.
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    setUpdateState({
      updateAvailable: true,
      dismissed: false,
      preloadFailed: true,
    });
  });

  if (!("serviceWorker" in navigator) || !loadRegisterSW) return;

  const registerOnLoad = () => {
    loadRegisterSW()
      .then(({ registerSW }) => {
        let lastCheckAt = Date.now();
        const updateSW = registerSW({
          immediate: true,
          onNeedRefresh() {
            setUpdateState({ updateAvailable: true, dismissed: false });
          },
          onRegisteredSW(_swUrl, registration) {
            if (!registration) return;
            waitingRegistration = registration;
            if (registration.waiting) {
              setUpdateState({ updateAvailable: true, dismissed: false });
            }
            const checkForUpdate = () => {
              const ts = Date.now();
              if (ts - lastCheckAt < UPDATE_THROTTLE_MS) return;
              lastCheckAt = ts;
              void registration.update().catch(() => {
                /* offline or aborted update check */
              });
            };
            document.addEventListener("visibilitychange", () => {
              if (document.visibilityState === "visible") {
                checkForUpdate();
              }
            });
            window.addEventListener("online", checkForUpdate);
            window.setInterval(checkForUpdate, PERIODIC_UPDATE_MS);
          },
          onOfflineReady() {
            // App shell is cached for offline use.
          },
          onRegisterError(err) {
            console.warn("PWA registration error:", err);
          },
        });
        pendingApplyFn = updateSW;
      })
      .catch((err) => console.warn("PWA register import error:", err));
  };

  if (document.readyState === "complete") {
    registerOnLoad();
  } else {
    window.addEventListener("load", registerOnLoad, { once: true });
  }
}

// src/sync/userIdle.ts
// Tracks whether the user is actively typing, composing, dragging, or inside a modal
// so background sync never steals focus, moves the caret, or interrupts interaction.

export const INPUT_IDLE_COOLDOWN_MS = 3000;

export type UserBusyReason =
  | "composition"
  | "focused_input"
  | "recent_input"
  | "modal"
  | "drag"
  | null;

const MODAL_SELECTOR = [
  '[role="dialog"][aria-modal="true"]',
  ".confirm-backdrop",
  ".sk-bottom-panel-backdrop",
  ".drive-review-backdrop",
  ".assistant-sheet-backdrop",
  ".thought-editor-backdrop",
].join(", ");

const DRAG_SELECTOR = [
  ".pg-orb-dragging",
  ".pg-customize-slot-dragging",
  '[data-dragging="true"]',
].join(", ");

let initialized = false;
let lastInputAt = 0;
let composing = false;
let modalDepth = 0;
const activeDrags = new Set<string>();
const waiters = new Set<() => void>();
let modalObserver: MutationObserver | null = null;
let cooldownTimer: ReturnType<typeof setTimeout> | null = null;

function isEditableElement(el: Element | null): boolean {
  if (!el || typeof HTMLElement === "undefined") return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  const ce = el.getAttribute?.("contenteditable");
  return ce === "" || ce === "true";
}

function hasOpenModalDom(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector(MODAL_SELECTOR));
}

function hasActiveDragDom(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector(DRAG_SELECTOR));
}

function clearCooldownTimer(): void {
  if (cooldownTimer !== null) {
    clearTimeout(cooldownTimer);
    cooldownTimer = null;
  }
}

function scheduleCooldownRecheck(nowMs = Date.now()): void {
  clearCooldownTimer();
  if (waiters.size === 0) return;
  const elapsed = nowMs - lastInputAt;
  if (lastInputAt > 0 && elapsed >= 0 && elapsed < INPUT_IDLE_COOLDOWN_MS) {
    const remaining = INPUT_IDLE_COOLDOWN_MS - elapsed + 10;
    cooldownTimer = setTimeout(() => {
      cooldownTimer = null;
      notifyWaiters();
    }, remaining);
  }
}

function ensureObserver(): void {
  if (modalObserver || typeof MutationObserver === "undefined" || typeof document === "undefined" || !document.body) {
    return;
  }
  modalObserver = new MutationObserver(() => {
    notifyWaiters();
  });
  modalObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "aria-modal", "data-dragging", "role"],
  });
}

function teardownObserverIfUnused(): void {
  if (waiters.size === 0) {
    if (modalObserver) {
      modalObserver.disconnect();
      modalObserver = null;
    }
    clearCooldownTimer();
  }
}

function notifyWaiters(): void {
  if (waiters.size === 0) {
    teardownObserverIfUnused();
    return;
  }
  if (isUserBusy()) {
    scheduleCooldownRecheck();
    return;
  }
  const pending = [...waiters];
  waiters.clear();
  teardownObserverIfUnused();
  for (const resolve of pending) {
    resolve();
  }
}

function onKeyOrInput(): void {
  lastInputAt = Date.now();
  scheduleCooldownRecheck(lastInputAt);
}

function onCompositionStart(): void {
  composing = true;
  lastInputAt = Date.now();
}

function onCompositionEnd(): void {
  composing = false;
  lastInputAt = Date.now();
  notifyWaiters();
}

function onFocusOut(): void {
  if (typeof queueMicrotask === "function") {
    queueMicrotask(() => notifyWaiters());
  } else {
    void Promise.resolve().then(() => notifyWaiters());
  }
}

function onPointerEnd(): void {
  if (typeof queueMicrotask === "function") {
    queueMicrotask(() => notifyWaiters());
  } else {
    void Promise.resolve().then(() => notifyWaiters());
  }
}

export function initUserActivityMonitor(): void {
  if (initialized || typeof document === "undefined") return;
  initialized = true;
  document.addEventListener("keydown", onKeyOrInput, true);
  document.addEventListener("input", onKeyOrInput, true);
  document.addEventListener("compositionstart", onCompositionStart, true);
  document.addEventListener("compositionend", onCompositionEnd, true);
  document.addEventListener("focusout", onFocusOut, true);
  if (typeof window !== "undefined") {
    window.addEventListener("pointerup", onPointerEnd, true);
    window.addEventListener("pointercancel", onPointerEnd, true);
  }
}

export function setModalBusy(active: boolean): void {
  modalDepth = Math.max(0, modalDepth + (active ? 1 : -1));
  notifyWaiters();
}

export function setDragBusy(id: string, active: boolean): void {
  if (active) {
    activeDrags.add(id);
  } else {
    activeDrags.delete(id);
    notifyWaiters();
  }
}

export function getUserBusyReason(nowMs = Date.now()): UserBusyReason {
  initUserActivityMonitor();
  if (composing) return "composition";
  if (modalDepth > 0 || hasOpenModalDom()) return "modal";
  if (activeDrags.size > 0 || hasActiveDragDom()) return "drag";
  if (typeof document !== "undefined" && isEditableElement(document.activeElement)) {
    return "focused_input";
  }
  if (lastInputAt > 0 && nowMs - lastInputAt < INPUT_IDLE_COOLDOWN_MS) {
    return "recent_input";
  }
  return null;
}

export function isUserBusy(nowMs = Date.now()): boolean {
  return getUserBusyReason(nowMs) !== null;
}

export function whenIdle(opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<boolean> {
  initUserActivityMonitor();
  if (opts?.signal?.aborted) return Promise.resolve(false);
  if (!isUserBusy()) return Promise.resolve(true);

  return new Promise<boolean>((resolve) => {
    let settled = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      waiters.delete(onReady);
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      opts?.signal?.removeEventListener("abort", onAbort);
      teardownObserverIfUnused();
    };

    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(true);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(false);
    };

    waiters.add(onReady);
    ensureObserver();
    scheduleCooldownRecheck();

    if (opts?.signal) {
      opts.signal.addEventListener("abort", onAbort, { once: true });
    }
    if (typeof opts?.timeoutMs === "number" && opts.timeoutMs >= 0) {
      timeoutHandle = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(!isUserBusy());
      }, opts.timeoutMs);
    }
  });
}

export function _resetUserIdleForTests(): void {
  lastInputAt = 0;
  composing = false;
  modalDepth = 0;
  activeDrags.clear();
  waiters.clear();
  teardownObserverIfUnused();
  if (initialized && typeof document !== "undefined") {
    document.removeEventListener("keydown", onKeyOrInput, true);
    document.removeEventListener("input", onKeyOrInput, true);
    document.removeEventListener("compositionstart", onCompositionStart, true);
    document.removeEventListener("compositionend", onCompositionEnd, true);
    document.removeEventListener("focusout", onFocusOut, true);
    if (typeof window !== "undefined") {
      window.removeEventListener("pointerup", onPointerEnd, true);
      window.removeEventListener("pointercancel", onPointerEnd, true);
    }
    initialized = false;
  }
}

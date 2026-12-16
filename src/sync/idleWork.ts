// src/sync/idleWork.ts
// Idle-time chunk runner using requestIdleCallback (with setTimeout fallback)
// so heavy sync export, digest, and stringify work yields between steps and never
// starts while the user is actively typing, composing, dragging, or in a modal.

import { isUserBusy, whenIdle } from "./userIdle";

export interface IdleSliceOptions {
  /** True only when flushing on page hide/unload or an explicit user click. */
  bypassIdleWait?: boolean;
  /** Maximum time to wait for requestIdleCallback before proceeding (ms). */
  idleTimeoutMs?: number;
}

export function requestIdleSlice(idleTimeoutMs = 250): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof window !== "undefined" && typeof (window as any).requestIdleCallback === "function") {
      (window as any).requestIdleCallback(() => resolve(), { timeout: idleTimeoutMs });
      return;
    }
    setTimeout(resolve, 0);
  });
}

export async function waitForIdleSlice(opts?: IdleSliceOptions): Promise<boolean> {
  if (opts?.bypassIdleWait) {
    return true;
  }
  if (isUserBusy()) {
    const becameIdle = await whenIdle();
    if (!becameIdle) return false;
  }
  await requestIdleSlice(opts?.idleTimeoutMs ?? 250);
  if (!opts?.bypassIdleWait && isUserBusy()) {
    return whenIdle();
  }
  return true;
}

export async function runInIdleChunks<T>(
  steps: Array<() => T | Promise<T>>,
  opts?: IdleSliceOptions
): Promise<{ completed: boolean; results: T[] }> {
  const results: T[] = [];
  for (const step of steps) {
    const ready = await waitForIdleSlice(opts);
    if (!ready) {
      return { completed: false, results };
    }
    results.push(await step());
  }
  return { completed: true, results };
}

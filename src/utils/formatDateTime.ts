// src/utils/formatDateTime.ts
// Shared date & time sorting and display helpers for Panga resources.

export interface TimestampedResource {
  updatedAt?: number | null;
  createdAt?: number | null;
  triggerAt?: number | null;
}

/**
 * Returns the primary sortable epoch timestamp (ms) for a resource,
 * preferring last update, then creation, then scheduled trigger time.
 */
export function getResourceTimestamp(item: TimestampedResource | null | undefined): number {
  if (!item) return 0;
  const candidate = item.updatedAt ?? item.createdAt ?? item.triggerAt ?? 0;
  return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : 0;
}

/**
 * Comparator ordering resources from newest date & time to oldest.
 */
export function compareByDateTimeDesc(a: TimestampedResource, b: TimestampedResource): number {
  const diff = getResourceTimestamp(b) - getResourceTimestamp(a);
  if (diff !== 0) return diff;
  return (b.createdAt ?? 0) - (a.createdAt ?? 0);
}

/**
 * Formats an epoch timestamp (ms) into a concise locale date & time string,
 * e.g. "Dec 12, 04:57 AM" (or "Dec 12, 2025, 04:57 AM" for another year).
 */
export function formatDateTime(epochMs: number | null | undefined, nowMs = Date.now()): string {
  if (typeof epochMs !== "number" || !Number.isFinite(epochMs) || epochMs <= 0) {
    return "";
  }
  const d = new Date(epochMs);
  if (!Number.isFinite(d.getTime())) return "";
  const sameYear = d.getFullYear() === new Date(nowMs).getFullYear();
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
  });
}

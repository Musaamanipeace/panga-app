// src/cloud/syncStorage.ts
// Persisted offline push queue, sync cursor/baseline, conflict list, and device ID
// for Stage E Supabase autosync. Strictly scoped per signed-in Supabase user ID.

import type {
  CloudSyncBaseline,
  CloudSyncConflict,
  CloudSyncQueueEntry,
} from "./syncTypes";

const DEVICE_ID_KEY = "panga_cloud_device_id";
const QUEUE_PREFIX = "panga_cloud_queue_";
const BASELINE_PREFIX = "panga_cloud_baseline_";
const CONFLICTS_PREFIX = "panga_cloud_conflicts_";

function hasStorage(): boolean {
  return typeof window !== "undefined" && Boolean(window.localStorage);
}

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getOrCreateCloudDeviceId(): string {
  if (!hasStorage()) return "device-memory";
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.trim()) return existing.trim();
    const fresh = generateId();
    localStorage.setItem(DEVICE_ID_KEY, fresh);
    return fresh;
  } catch {
    return "device-memory";
  }
}

export function loadCloudQueue(userId: string): Record<string, CloudSyncQueueEntry> {
  if (!hasStorage() || !userId) return {};
  try {
    const raw = localStorage.getItem(`${QUEUE_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, CloudSyncQueueEntry>)
      : {};
  } catch {
    return {};
  }
}

export function saveCloudQueue(userId: string, queue: Record<string, CloudSyncQueueEntry>): void {
  if (!hasStorage() || !userId) return;
  try {
    const key = `${QUEUE_PREFIX}${userId}`;
    if (Object.keys(queue).length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(queue));
    }
  } catch {
    // Ignore storage quota errors; in-memory queue stays active for the session.
  }
}

export function createEmptyBaseline(): CloudSyncBaseline {
  return {
    initialized: false,
    lastPulledAt: null,
    lastSyncedAt: null,
    recordUpdatedAt: {},
  };
}

export function loadCloudBaseline(userId: string): CloudSyncBaseline {
  if (!hasStorage() || !userId) return createEmptyBaseline();
  try {
    const raw = localStorage.getItem(`${BASELINE_PREFIX}${userId}`);
    if (!raw) return createEmptyBaseline();
    const parsed = JSON.parse(raw) as Partial<CloudSyncBaseline> | null;
    if (!parsed || typeof parsed !== "object") return createEmptyBaseline();
    return {
      initialized: parsed.initialized === true,
      lastPulledAt: typeof parsed.lastPulledAt === "string" ? parsed.lastPulledAt : null,
      lastSyncedAt: typeof parsed.lastSyncedAt === "string" ? parsed.lastSyncedAt : null,
      recordUpdatedAt:
        parsed.recordUpdatedAt && typeof parsed.recordUpdatedAt === "object"
          ? (parsed.recordUpdatedAt as Record<string, string>)
          : {},
    };
  } catch {
    return createEmptyBaseline();
  }
}

export function saveCloudBaseline(userId: string, baseline: CloudSyncBaseline): void {
  if (!hasStorage() || !userId) return;
  try {
    localStorage.setItem(`${BASELINE_PREFIX}${userId}`, JSON.stringify(baseline));
  } catch {
    // Ignore quota failures
  }
}

export function loadCloudConflicts(userId: string): CloudSyncConflict[] {
  if (!hasStorage() || !userId) return [];
  try {
    const raw = localStorage.getItem(`${CONFLICTS_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CloudSyncConflict[]) : [];
  } catch {
    return [];
  }
}

export function saveCloudConflicts(userId: string, conflicts: CloudSyncConflict[]): void {
  if (!hasStorage() || !userId) return;
  try {
    const key = `${CONFLICTS_PREFIX}${userId}`;
    if (conflicts.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(conflicts));
    }
  } catch {
    // Ignore quota failures
  }
}

/** Removes persisted cloud queue, baseline, and conflict state (used on sign-out). */
export function clearCloudUserState(userId?: string | null): void {
  if (!hasStorage()) return;
  try {
    if (userId) {
      localStorage.removeItem(`${QUEUE_PREFIX}${userId}`);
      localStorage.removeItem(`${BASELINE_PREFIX}${userId}`);
      localStorage.removeItem(`${CONFLICTS_PREFIX}${userId}`);
      return;
    }
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith(QUEUE_PREFIX) ||
          k.startsWith(BASELINE_PREFIX) ||
          k.startsWith(CONFLICTS_PREFIX))
      ) {
        doomed.push(k);
      }
    }
    for (const k of doomed) localStorage.removeItem(k);
  } catch {
    // Ignore storage removal errors
  }
}

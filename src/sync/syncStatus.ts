// src/sync/syncStatus.ts
// Reactive view of backup/sync status across local storage and Google Drive.

import { useEffect, useState } from "react";
import { getGoogleAuthState, subscribeGoogleAuth, type GoogleAuthState } from "./googleAuth";
import {
  getDriveSyncBaseline,
  getLastLocalMutationAt,
  getPendingLocalChangesCount,
  type DriveSyncBaseline,
  type DriveSyncStatus,
} from "./googleDriveSync";

export type SyncIndicatorState =
  | "local"
  | "synced"
  | "syncing"
  | "pending"
  | "offline"
  | "paused"
  | "conflict"
  | "error";

export interface SyncIndicator {
  state: SyncIndicatorState;
  label: string;
  detail: string;
  finishingStartupBackup: boolean;
  waitingChanges: number;
  relativeSummary: string;
}

interface DriveSyncRuntime {
  syncing: boolean;
  finishingStartupBackup: boolean;
  deferredRemoteUpdate?: boolean;
  reportStatus: DriveSyncStatus | null;
  error: string | null;
}

let runtime: DriveSyncRuntime = {
  syncing: false,
  finishingStartupBackup: false,
  deferredRemoteUpdate: false,
  reportStatus: null,
  error: null,
};

const listeners = new Set<() => void>();

export function notifySyncStatusListeners(): void {
  listeners.forEach((fn) => fn());
}

export function setDriveSyncRuntime(patch: Partial<DriveSyncRuntime>): void {
  runtime = { ...runtime, ...patch };
  notifySyncStatusListeners();
}

export function resetDriveSyncRuntime(): void {
  runtime = {
    syncing: false,
    finishingStartupBackup: false,
    deferredRemoteUpdate: false,
    reportStatus: null,
    error: null,
  };
  notifySyncStatusListeners();
}

export function formatRelativeAge(isoOrMs: string | number | null | undefined, nowMs = Date.now()): string {
  if (!isoOrMs) return "";
  const ms = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays} d ago`;
}

export function formatHonestSyncSummary(params: {
  auth: GoogleAuthState;
  baseline: DriveSyncBaseline | null;
  waitingChanges: number;
  nowMs?: number;
}): string {
  const { auth, baseline, waitingChanges, nowMs } = params;
  if (!auth.user) return "Saved on this device only";
  const age = baseline?.lastSyncedAt ? formatRelativeAge(baseline.lastSyncedAt, nowMs) : "";
  const baseText = age ? `Last backed up ${age}` : "Not backed up to Drive yet";
  if (waitingChanges > 0) {
    return `${baseText}, ${waitingChanges} change${waitingChanges === 1 ? "" : "s"} waiting`;
  }
  return baseText;
}

export function deriveSyncIndicator(params: {
  auth: GoogleAuthState;
  online: boolean;
  baseline: DriveSyncBaseline | null;
  lastLocalMutationAt: number;
  runtime: DriveSyncRuntime;
  pendingChanges?: number;
}): SyncIndicator {
  const { auth, online, baseline, lastLocalMutationAt, runtime: rt, pendingChanges = 0 } = params;
  const baselineSyncedMs = baseline?.lastSyncedAt ? Date.parse(baseline.lastSyncedAt) || 0 : 0;
  const hasDirty =
    Boolean(auth.user) &&
    (rt.reportStatus === "local_ahead" ||
      rt.reportStatus === "no_remote" ||
      !baseline ||
      lastLocalMutationAt > baselineSyncedMs ||
      pendingChanges > 0);
  const waitingChanges = hasDirty ? Math.max(1, pendingChanges) : 0;
  const relativeSummary = formatHonestSyncSummary({ auth, baseline, waitingChanges });

  if (auth.signingIn || rt.syncing) {
    return {
      state: "syncing",
      label: "Syncing…",
      detail: "Checking or syncing backup with Google Drive.",
      finishingStartupBackup: Boolean(rt.finishingStartupBackup),
      waitingChanges,
      relativeSummary,
    };
  }

  if (!auth.user) {
    return {
      state: "local",
      label: "Local only",
      detail: "Saved on this device only. Sign in with Google in Menu or Settings to sync.",
      finishingStartupBackup: false,
      waitingChanges: 0,
      relativeSummary,
    };
  }

  if (auth.needsAuth) {
    return {
      state: "paused",
      label: "Reconnect Google Drive",
      detail: "Google Drive access expired. Tap to reconnect and resume syncing.",
      finishingStartupBackup: false,
      waitingChanges,
      relativeSummary,
    };
  }

  if (!online) {
    return {
      state: "offline",
      label: "Sync offline",
      detail: "Offline. Changes are saved locally and will sync when reconnected.",
      finishingStartupBackup: false,
      waitingChanges,
      relativeSummary,
    };
  }

  if (rt.error) {
    return {
      state: "error",
      label: "Sync error",
      detail: rt.error,
      finishingStartupBackup: false,
      waitingChanges,
      relativeSummary,
    };
  }

  if (rt.reportStatus === "conflict") {
    return {
      state: "conflict",
      label: "Conflict",
      detail: "Both this device and Google Drive have changes. Tap to review.",
      finishingStartupBackup: false,
      waitingChanges: Math.max(1, waitingChanges),
      relativeSummary,
    };
  }

  if (rt.deferredRemoteUpdate || rt.reportStatus === "remote_ahead") {
    return {
      state: "pending",
      label: "Update ready",
      detail: rt.deferredRemoteUpdate
        ? "Waiting for a pause to apply a Google Drive update."
        : "A newer backup is available on Google Drive.",
      finishingStartupBackup: false,
      waitingChanges,
      relativeSummary,
    };
  }

  if (hasDirty) {
    return {
      state: "pending",
      label: "Pending sync",
      detail: baseline
        ? "Local changes waiting to sync to Google Drive."
        : "Signed in; waiting for initial Google Drive backup sync.",
      finishingStartupBackup: Boolean(rt.finishingStartupBackup),
      waitingChanges,
      relativeSummary,
    };
  }

  return {
    state: "synced",
    label: "Synced",
    detail: baseline?.lastSyncedAt
      ? `Last synced ${new Date(baseline.lastSyncedAt).toLocaleString()}`
      : "Up to date with Google Drive.",
    finishingStartupBackup: false,
    waitingChanges: 0,
    relativeSummary,
  };
}

export function getSyncIndicator(): SyncIndicator {
  const auth = getGoogleAuthState();
  const online = typeof navigator !== "undefined" ? navigator.onLine : true;
  const baseline = getDriveSyncBaseline(auth.user?.uid);
  const lastLocalMutationAt = getLastLocalMutationAt();
  const pendingChanges = getPendingLocalChangesCount();
  return deriveSyncIndicator({
    auth,
    online,
    baseline,
    lastLocalMutationAt,
    runtime,
    pendingChanges,
  });
}

export type SyncReadinessStatus = "synced" | "dirty" | "blocked" | "local_only";

export type SyncReadinessReason =
  | "synced"
  | "dirty"
  | "offline"
  | "needs_auth"
  | "error"
  | "conflict"
  | "local_only";

export interface SyncReadiness {
  status: SyncReadinessStatus;
  waitingChanges: number;
  reason: SyncReadinessReason;
}

export function deriveSyncReadiness(params: {
  auth: GoogleAuthState;
  online: boolean;
  baseline: DriveSyncBaseline | null;
  lastLocalMutationAt: number;
  runtime: DriveSyncRuntime;
  pendingChanges: number;
}): SyncReadiness {
  const { auth, online, baseline, lastLocalMutationAt, runtime: rt, pendingChanges } = params;
  const indicator = deriveSyncIndicator({
    auth,
    online,
    baseline,
    lastLocalMutationAt,
    runtime: rt,
  });

  if (indicator.state === "local") {
    return { status: "local_only", waitingChanges: 0, reason: "local_only" };
  }

  const baselineSyncedMs = baseline?.lastSyncedAt ? Date.parse(baseline.lastSyncedAt) || 0 : 0;
  const hasLocalDirtySignal =
    rt.reportStatus === "local_ahead" ||
    rt.reportStatus === "no_remote" ||
    !baseline ||
    lastLocalMutationAt > baselineSyncedMs ||
    pendingChanges > 0;
  const waitingChanges = hasLocalDirtySignal ? Math.max(1, pendingChanges) : 0;

  if (indicator.state === "paused") {
    return { status: "blocked", waitingChanges, reason: "needs_auth" };
  }
  if (indicator.state === "offline") {
    return { status: "blocked", waitingChanges, reason: "offline" };
  }
  if (indicator.state === "error") {
    return { status: "blocked", waitingChanges, reason: "error" };
  }
  if (indicator.state === "conflict") {
    return { status: "blocked", waitingChanges: Math.max(1, pendingChanges), reason: "conflict" };
  }
  if (indicator.state === "syncing") {
    return hasLocalDirtySignal
      ? { status: "dirty", waitingChanges, reason: "dirty" }
      : { status: "synced", waitingChanges: 0, reason: "synced" };
  }
  if (indicator.state === "pending" || hasLocalDirtySignal) {
    if (rt.reportStatus === "remote_ahead" && !hasLocalDirtySignal) {
      return { status: "synced", waitingChanges: 0, reason: "synced" };
    }
    return { status: "dirty", waitingChanges, reason: "dirty" };
  }

  return { status: "synced", waitingChanges: 0, reason: "synced" };
}

export function getSyncReadiness(): SyncReadiness {
  const auth = getGoogleAuthState();
  const online = typeof navigator !== "undefined" ? navigator.onLine : true;
  const baseline = getDriveSyncBaseline(auth.user?.uid);
  const lastLocalMutationAt = getLastLocalMutationAt();
  const pendingChanges = getPendingLocalChangesCount();
  return deriveSyncReadiness({
    auth,
    online,
    baseline,
    lastLocalMutationAt,
    runtime,
    pendingChanges,
  });
}

export function useSyncIndicator(): SyncIndicator {
  const [indicator, setIndicator] = useState<SyncIndicator>(() => getSyncIndicator());

  useEffect(() => {
    const refresh = () => setIndicator(getSyncIndicator());
    refresh();
    listeners.add(refresh);
    const unsubAuth = subscribeGoogleAuth(refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    window.addEventListener("panga-local-mutated", refresh);
    window.addEventListener("panga-drive-sync-updated", refresh);
    return () => {
      listeners.delete(refresh);
      unsubAuth();
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
      window.removeEventListener("panga-local-mutated", refresh);
      window.removeEventListener("panga-drive-sync-updated", refresh);
    };
  }, []);

  return indicator;
}

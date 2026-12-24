// src/sync/useGoogleDriveSync.ts
// Shared React hook coordinating Google Auth state, read-only Drive preflight checks,
// quiet debounced background auto-sync (prompting only on conflict), and user-confirmed actions.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  getDriveAccessToken,
  getGoogleAuthState,
  getTokenRenewalDelayMs,
  googleSignIn,
  googleSignOut,
  initGoogleAuth,
  subscribeGoogleAuth,
  trySilentRefreshToken,
  type GoogleAuthState,
} from "./googleAuth";
import {
  deleteDriveBackup,
  DriveAuthExpiredError,
  getDriveSyncBaseline,
  inspectDriveSync,
  markLocalMutation,
  mergeAndSyncDrive,
  pullSnapshotFromDrive,
  pushSnapshotToDrive,
  type DriveSyncBaseline,
  type DriveSyncReport,
} from "./googleDriveSync";
import { getDriveAutoSyncEnabled } from "../data/accountSettings";
import { runBackgroundMediaLane } from "../data/media";
import { confirmAction, confirmChoice, showToast } from "../components/ui";
import { reportUserError } from "../utils/userMessages";
import { downloadSnapshot } from "./snapshot";
import {
  getSyncReadiness,
  notifySyncStatusListeners,
  resetDriveSyncRuntime,
  setDriveSyncRuntime,
} from "./syncStatus";
import {
  applyOrDeferRemoteSnapshot,
  flushDeferredRemoteApply,
  hasDeferredRemoteApply,
  localMutationStamp,
} from "./remoteApply";
import { listPendingRemote } from "./openEditorHold";
import { isUserBusy, whenIdle } from "./userIdle";

const AUTO_SYNC_DEBOUNCE_MS = 2200;
export const POLL_BASE_MS = 25_000;
export const POLL_MAX_MS = 120_000;
export const POLL_JITTER_MS = 3_000;
export const AUTO_SYNC_MAX_WAIT_MS = 18_000;
export const DEFAULT_SYNC_BEFORE_LEAVE_TIMEOUT_MS = 10_000;

export function computeNextPollIntervalMs(
  unchangedStreak: number,
  jitterRatio = Math.random()
): number {
  const exp = Math.min(4, Math.max(0, Math.floor(unchangedStreak)));
  const base = Math.min(POLL_MAX_MS, POLL_BASE_MS * Math.pow(2, exp));
  const clampedRatio = Math.max(0, Math.min(1, jitterRatio));
  const jitterOffset = (clampedRatio * 2 - 1) * POLL_JITTER_MS;
  return Math.max(5_000, Math.min(POLL_MAX_MS, Math.round(base + jitterOffset)));
}

function startDevLongTaskObserver(): (() => void) | null {
  if (!import.meta.env.DEV) return null;
  if (typeof PerformanceObserver === "undefined") return null;
  try {
    const supported = PerformanceObserver.supportedEntryTypes;
    if (!Array.isArray(supported) || !supported.includes("longtask")) return null;
    const tasks: Array<{ name: string; duration: number; startTime: number }> = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        tasks.push({
          name: entry.name,
          duration: Math.round(entry.duration),
          startTime: Math.round(entry.startTime),
        });
      }
    });
    observer.observe({ entryTypes: ["longtask"] });
    return () => {
      observer.disconnect();
      if (tasks.length > 0 && typeof console !== "undefined") {
        console.info("[panga-sync][longtask]", {
          count: tasks.length,
          maxMs: Math.max(...tasks.map((t) => t.duration)),
          tasks,
        });
      }
    };
  } catch {
    return null;
  }
}

export type SyncBeforeLeaveOutcome =
  | "done"
  | "conflict"
  | "offline"
  | "needsAuth"
  | "error"
  | "timeout";

let sharedAutoSyncInFlight: Promise<"unchanged" | "changed" | "skipped"> | null = null;
let sharedAutoSyncPendingAgain = false;

async function executeSyncBeforeLeaveCore(): Promise<{
  outcome: SyncBeforeLeaveOutcome;
  report?: DriveSyncReport;
  baseline?: DriveSyncBaseline | null;
  errorMessage?: string;
}> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { outcome: "offline" };
  }

  const auth = getGoogleAuthState();
  if (!auth.user) {
    return { outcome: "done" };
  }
  if (auth.needsAuth) {
    return { outcome: "needsAuth" };
  }

  const token = await getDriveAccessToken();
  if (!token) {
    return { outcome: "needsAuth" };
  }

  setDriveSyncRuntime({ syncing: true, error: null });
  try {
    if (sharedAutoSyncInFlight) {
      await sharedAutoSyncInFlight.catch(() => {});
    }

    const rep = await inspectDriveSync(token, auth.user.uid);

    if (rep.status === "no_remote" || rep.status === "local_ahead") {
      const next = await pushSnapshotToDrive(token, {
        uid: auth.user.uid,
        fileId: rep.remoteFile?.id ?? null,
        snapshot: rep.localSnapshot,
        ...(rep.remoteFile?.modifiedTime ? { expectedRemoteModifiedTime: rep.remoteFile.modifiedTime } : {}),
        ...(rep.remoteSnapshot ? { remoteSnapshot: rep.remoteSnapshot } : {}),
      });
      setDriveSyncRuntime({ syncing: false, reportStatus: "in_sync", error: null });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("panga-drive-sync-updated"));
      }
      return { outcome: "done", report: rep, baseline: next };
    }

    if (rep.status === "remote_ahead" && rep.remoteFile && rep.remoteSnapshot) {
      const next = await pullSnapshotFromDrive({
        uid: auth.user.uid,
        remoteFile: rep.remoteFile,
        remoteSnapshot: rep.remoteSnapshot,
      });
      setDriveSyncRuntime({ syncing: false, reportStatus: "in_sync", error: null });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("panga-drive-sync-updated"));
      }
      return { outcome: "done", report: rep, baseline: next };
    }

    if (rep.status === "conflict") {
      setDriveSyncRuntime({ syncing: false, reportStatus: "conflict", error: null });
      return { outcome: "conflict", report: rep };
    }

    setDriveSyncRuntime({ syncing: false, reportStatus: rep.status, error: null });
    return { outcome: "done", report: rep };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Could not sync with Google Drive.";
    setDriveSyncRuntime({ syncing: false, error: msg });
    if (err instanceof DriveAuthExpiredError) {
      return { outcome: "needsAuth", errorMessage: msg };
    }
    return { outcome: "error", errorMessage: msg };
  } finally {
    setDriveSyncRuntime({ syncing: false });
  }
}

async function runSyncBeforeLeaveWithTimeout(opts?: { timeoutMs?: number }): Promise<{
  outcome: SyncBeforeLeaveOutcome;
  report?: DriveSyncReport;
  baseline?: DriveSyncBaseline | null;
  errorMessage?: string;
}> {
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_SYNC_BEFORE_LEAVE_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<{ outcome: "timeout" }>((resolve) => {
    timer = setTimeout(() => {
      setDriveSyncRuntime({ syncing: false });
      resolve({ outcome: "timeout" });
    }, Math.max(0, timeoutMs));
  });

  try {
    return await Promise.race([executeSyncBeforeLeaveCore(), timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function syncBeforeLeave(opts?: {
  timeoutMs?: number;
}): Promise<SyncBeforeLeaveOutcome> {
  const res = await runSyncBeforeLeaveWithTimeout(opts);
  return res.outcome;
}

export async function guardUnsyncedOverwrite(opts: {
  title: string;
  detail: string;
  proceedLabel: string;
}): Promise<boolean> {
  const readiness = getSyncReadiness();
  if (readiness.status === "local_only" || readiness.status === "synced") {
    return true;
  }

  const count = Math.max(1, readiness.waitingChanges);
  const choice = await confirmChoice<"download" | "proceed" | "cancel">({
    title: opts.title,
    message: `${count} change${count === 1 ? "" : "s"} aren't backed up to Google Drive yet. ${opts.detail}`,
    choices: [
      { value: "download", label: "Download JSON backup" },
      { value: "proceed", label: opts.proceedLabel, danger: true },
      { value: "cancel", label: "Cancel", primary: true },
    ],
    cancelValue: "cancel",
  });

  if (choice === "download") {
    await downloadSnapshot();
    showToast("JSON backup downloaded.", "success");
    return false;
  }
  return choice === "proceed";
}

export interface UseGoogleDriveSyncOptions {
  /** Only AppShell should pass true so background listeners run once app-wide. */
  enableAutoSync?: boolean;
}

export interface SyncNowResult {
  report: DriveSyncReport;
  pulled: boolean;
}

export function useGoogleDriveSync(options?: UseGoogleDriveSyncOptions) {
  const enableAutoSync = Boolean(options?.enableAutoSync);
  const [auth, setAuth] = useState<GoogleAuthState>(() => getGoogleAuthState());
  const [report, setReport] = useState<DriveSyncReport | null>(null);
  const [baseline, setBaseline] = useState<DriveSyncBaseline | null>(() =>
    getDriveSyncBaseline(getGoogleAuthState().user?.uid)
  );
  const [modalOpen, setModalOpenState] = useState(false);
  const [pendingLeaveAction, setPendingLeaveAction] = useState<"signout" | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const modalOpenRef = useRef(modalOpen);
  const busyRef = useRef(busy);
  const pendingLeaveRef = useRef(pendingLeaveAction);
  modalOpenRef.current = modalOpen;
  busyRef.current = busy;
  pendingLeaveRef.current = pendingLeaveAction;

  const setModalOpen = useCallback((open: boolean) => {
    setModalOpenState(open);
    if (!open) {
      setPendingLeaveAction(null);
    }
  }, []);

  const notifySyncStateUpdated = () => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("panga-drive-sync-updated"));
    }
  };

  useEffect(() => {
    initGoogleAuth();
    const unsub = subscribeGoogleAuth((next) => {
      setAuth(next);
      setBaseline(getDriveSyncBaseline(next.user?.uid));
    });
    const onSyncUpdate = () => {
      setBaseline(getDriveSyncBaseline(getGoogleAuthState().user?.uid));
    };
    window.addEventListener("panga-drive-sync-updated", onSyncUpdate);
    return () => {
      unsub();
      window.removeEventListener("panga-drive-sync-updated", onSyncUpdate);
    };
  }, []);

  const ensureTokenInteractive = useCallback(async (): Promise<{ token: string; uid: string; email: string | null } | null> => {
    const authState = getGoogleAuthState();
    if (!authState.needsAuth && authState.hasAccessToken) {
      const existingToken = await getDriveAccessToken();
      if (existingToken && authState.user) {
        return { token: existingToken, uid: authState.user.uid, email: authState.user.email };
      }
    }
    const res = await googleSignIn();
    return { token: res.accessToken, uid: res.user.uid, email: res.user.email };
  }, []);

  const refreshInspection = useCallback(
    async (opts?: { interactive?: boolean; openReview?: boolean }): Promise<DriveSyncReport | null> => {
      setError(null);
      setChecking(true);
      setDriveSyncRuntime({ syncing: true, error: null });
      try {
        let token = await getDriveAccessToken();
        let uid = getGoogleAuthState().user?.uid ?? null;
        if (!token) {
          if (!opts?.interactive) {
            setDriveSyncRuntime({ syncing: false });
            return null;
          }
          const signedIn = await googleSignIn();
          token = signedIn.accessToken;
          uid = signedIn.user.uid;
        }
        const nextReport = await inspectDriveSync(token, uid);
        setReport(nextReport);
        setBaseline(getDriveSyncBaseline(uid));
        setDriveSyncRuntime({ syncing: false, reportStatus: nextReport.status, error: null });
        if (opts?.openReview) {
          setModalOpen(true);
        }
        return nextReport;
      } catch (err: unknown) {
        const msg = reportUserError(err, { action: "check Google Drive", area: "drive", scope: "driveSync.inspect" });
        setError(msg);
        setDriveSyncRuntime({ syncing: false, error: msg });
        if (err instanceof DriveAuthExpiredError) {
          if (!isUserBusy()) showToast(msg, "error", 5200);
        } else if ((opts?.interactive || opts?.openReview) && !isUserBusy()) {
          showToast(msg, "error", 5200);
        }
        return null;
      } finally {
        setChecking(false);
        setDriveSyncRuntime({ syncing: false });
      }
    },
    []
  );

  const runQuietAutoSync = useCallback(
    async (opts?: {
      bypassIdleWait?: boolean;
      reason?: string;
    }): Promise<"unchanged" | "changed" | "skipped"> => {
      if (!getDriveAutoSyncEnabled()) return "skipped";
      if (typeof navigator !== "undefined" && navigator.onLine === false) return "skipped";
      if (modalOpenRef.current || busyRef.current) return "skipped";
      const bypassIdleWait = Boolean(opts?.bypassIdleWait);
      if (!bypassIdleWait && isUserBusy()) return "skipped";
      // A remote change is waiting for an editor to close; checking now would report a false conflict.
      if (!bypassIdleWait && listPendingRemote().length > 0) return "skipped";

      const curAuth = getGoogleAuthState();
      const uid = curAuth.user?.uid ?? null;
      if (!uid) return "skipped";

      let token = await getDriveAccessToken();
      if (!token && !curAuth.needsAuth && !bypassIdleWait) {
        token = await trySilentRefreshToken();
      }
      if (!token) return "skipped";

      if (sharedAutoSyncInFlight) {
        sharedAutoSyncPendingAgain = true;
        return sharedAutoSyncInFlight;
      }

      const execute = async (): Promise<"unchanged" | "changed" | "skipped"> => {
        const stopLongTaskLog = startDevLongTaskObserver();
        setDriveSyncRuntime({ syncing: true, error: null });
        try {
          const localStamp = localMutationStamp();
          const rep = await inspectDriveSync(token, uid, {
            quietFastPath: true,
            bypassIdleWait,
          });
          setReport(rep);
          setBaseline(getDriveSyncBaseline(uid));

          if (rep.status === "no_remote" || rep.status === "local_ahead") {
            const next = await pushSnapshotToDrive(token, {
              uid,
              fileId: rep.remoteFile?.id ?? null,
              snapshot: rep.localSnapshot,
              ...(rep.remoteFile?.modifiedTime ? { expectedRemoteModifiedTime: rep.remoteFile.modifiedTime } : {}),
              ...(rep.remoteSnapshot ? { remoteSnapshot: rep.remoteSnapshot } : {}),
              bypassIdleWait,
            });
            setBaseline(next);
            setDriveSyncRuntime({ syncing: false, finishingStartupBackup: false, reportStatus: "in_sync", error: null });
            notifySyncStateUpdated();
            return "changed";
          }
          if (rep.status === "remote_ahead" && rep.remoteFile && rep.remoteSnapshot) {
            const applied = await applyOrDeferRemoteSnapshot(rep.remoteSnapshot, {
              preserveDeviceState: true,
              uid,
              remoteFile: rep.remoteFile,
              localStamp,
            });
            if (applied.result?.stale) {
              // Edited while downloading: compare both sides again.
              sharedAutoSyncPendingAgain = true;
              setDriveSyncRuntime({ syncing: false, finishingStartupBackup: false });
            } else if (applied.result && applied.result.heldCount > 0) {
              setDriveSyncRuntime({ syncing: false, finishingStartupBackup: false });
              notifySyncStateUpdated();
            } else if (!applied.deferred) {
              if (applied.result?.baseline) {
                setBaseline(applied.result.baseline);
              } else {
                setBaseline(getDriveSyncBaseline(uid));
              }
              setDriveSyncRuntime({
                syncing: false,
                finishingStartupBackup: false,
                deferredRemoteUpdate: false,
                reportStatus: "in_sync",
                error: null,
              });
              notifySyncStateUpdated();
            } else {
              setDriveSyncRuntime({ syncing: false, finishingStartupBackup: false });
            }
            return "changed";
          }
          if (rep.status === "conflict") {
            // Record conflict without popping up a modal while typing; Home & Orb surface it cleanly.
            setDriveSyncRuntime({ syncing: false, finishingStartupBackup: false, reportStatus: "conflict", error: null });
            notifySyncStateUpdated();
            return "changed";
          }
          setDriveSyncRuntime({ syncing: false, finishingStartupBackup: false, reportStatus: rep.status, error: null });
          return "unchanged";
        } catch (err: unknown) {
          if (err instanceof DriveAuthExpiredError) {
            setError(reportUserError(err, { action: "sync with Google Drive", area: "drive", scope: "driveSync.background" }));
            setDriveSyncRuntime({ syncing: false, finishingStartupBackup: false, error: null });
          } else {
            setDriveSyncRuntime({ syncing: false, finishingStartupBackup: false });
          }
          // Keep background errors non-intrusive; next edit or reconnect retries cleanly.
          return "skipped";
        } finally {
          stopLongTaskLog?.();
        }
      };

      sharedAutoSyncInFlight = execute().finally(() => {
        sharedAutoSyncInFlight = null;
        if (sharedAutoSyncPendingAgain) {
          sharedAutoSyncPendingAgain = false;
          void runQuietAutoSync({ bypassIdleWait });
        }
      });
      return sharedAutoSyncInFlight;
    },
    []
  );

  // Quiet background auto-sync coordinator (active in AppShell).
  useEffect(() => {
    if (!enableAutoSync) return;
    let disposed = false;
    let debounceTimer: number | undefined;
    let maxWaitTimer: number | undefined;
    let pollTimer: number | undefined;
    let unchangedStreak = 0;

    function clearPendingTimer() {
      if (debounceTimer !== undefined) {
        window.clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
    }

    function clearMaxWaitTimer() {
      if (maxWaitTimer !== undefined) {
        window.clearTimeout(maxWaitTimer);
        maxWaitTimer = undefined;
      }
    }

    function clearPollTimer() {
      if (pollTimer !== undefined) {
        window.clearTimeout(pollTimer);
        pollTimer = undefined;
      }
    }

    function canPollNow(): boolean {
      if (disposed) return false;
      if (!getDriveAutoSyncEnabled()) return false;
      const curAuth = getGoogleAuthState();
      if (!curAuth.user || !curAuth.hasAccessToken || curAuth.needsAuth) return false;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return false;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
      return true;
    }

    function scheduleNextPoll() {
      clearPollTimer();
      if (!canPollNow()) return;
      const delayMs = computeNextPollIntervalMs(unchangedStreak);
      pollTimer = window.setTimeout(() => {
        pollTimer = undefined;
        if (!canPollNow()) return;
        if (isUserBusy()) {
          scheduleNextPoll();
          return;
        }
        void runQuietAutoSync({ reason: "poll" }).then((outcome) => {
          if (outcome === "changed") {
            unchangedStreak = 0;
          } else if (outcome === "unchanged") {
            unchangedStreak += 1;
          }
          scheduleNextPoll();
        });
      }, delayMs);
    }

    function executeScheduledRun(reason: string) {
      clearMaxWaitTimer();
      const runNow = () => {
        if (disposed) return;
        void runQuietAutoSync({ reason }).then((outcome) => {
          if (outcome === "changed") {
            unchangedStreak = 0;
          } else if (outcome === "unchanged") {
            unchangedStreak += 1;
          }
          scheduleNextPoll();
        });
      };
      if (isUserBusy()) {
        void whenIdle().then(() => runNow());
      } else {
        runNow();
      }
    }

    function scheduleSync(delayMs = AUTO_SYNC_DEBOUNCE_MS, reason = "debounce") {
      if (!getDriveAutoSyncEnabled()) return;
      clearPendingTimer();
      debounceTimer = window.setTimeout(() => {
        debounceTimer = undefined;
        executeScheduledRun(reason);
      }, delayMs);
    }

    function onLocalMutated() {
      markLocalMutation();
      notifySyncStatusListeners();
      unchangedStreak = 0;
      scheduleSync(AUTO_SYNC_DEBOUNCE_MS, "local");
      if (maxWaitTimer === undefined && getDriveAutoSyncEnabled()) {
        maxWaitTimer = window.setTimeout(() => {
          maxWaitTimer = undefined;
          if (!getDriveAutoSyncEnabled() || disposed) return;
          const flushAtNextPause = () => {
            if (disposed || !getDriveAutoSyncEnabled()) return;
            clearPendingTimer();
            void runQuietAutoSync({ reason: "maxWait" }).then((outcome) => {
              if (outcome === "changed") unchangedStreak = 0;
              scheduleNextPoll();
            });
          };
          if (isUserBusy()) {
            void whenIdle().then(() => flushAtNextPause());
          } else {
            flushAtNextPause();
          }
        }, AUTO_SYNC_MAX_WAIT_MS);
      }
    }

    function onOnline() {
      unchangedStreak = 0;
      scheduleSync(400, "online");
      scheduleNextPoll();
    }

    function onOffline() {
      clearPollTimer();
    }

    function flushIfDirty() {
      if (!getDriveAutoSyncEnabled()) return;
      if (getSyncReadiness().status !== "dirty") return;
      clearPendingTimer();
      clearMaxWaitTimer();
      void runQuietAutoSync({ bypassIdleWait: true, reason: "leave" });
    }

    function onVisibilityChange() {
      if (document.visibilityState === "hidden") {
        clearPollTimer();
        flushIfDirty();
      } else {
        unchangedStreak = 0;
        scheduleSync(250, "visible");
        scheduleNextPoll();
      }
    }

    function onFocus() {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      unchangedStreak = 0;
      scheduleSync(250, "focus");
    }

    function onPageHide() {
      clearPollTimer();
      flushIfDirty();
    }

    scheduleNextPoll();
    window.addEventListener("panga-local-mutated", onLocalMutated);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      disposed = true;
      clearPendingTimer();
      clearMaxWaitTimer();
      clearPollTimer();
      window.removeEventListener("panga-local-mutated", onLocalMutated);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [enableAutoSync, auth.user?.uid, auth.hasAccessToken, auth.needsAuth, runQuietAutoSync]);

  // Proactive Google access-token renewal ~5 minutes before expiry (never while busy).
  useEffect(() => {
    if (!enableAutoSync) return;
    if (!auth.user || !auth.hasAccessToken || auth.needsAuth) return;
    let disposed = false;
    let renewTimer: number | undefined;

    function scheduleRenewal() {
      if (disposed) return;
      if (renewTimer !== undefined) {
        window.clearTimeout(renewTimer);
        renewTimer = undefined;
      }
      const delayMs = getTokenRenewalDelayMs();
      if (delayMs === null) return;
      renewTimer = window.setTimeout(() => {
        renewTimer = undefined;
        if (disposed) return;
        const runRefresh = () => {
          if (disposed) return;
          void trySilentRefreshToken({ force: true }).then((nextToken) => {
            if (!disposed && nextToken) {
              scheduleRenewal();
            }
          });
        };
        if (isUserBusy()) {
          void whenIdle().then(() => runRefresh());
        } else {
          runRefresh();
        }
      }, delayMs);
    }

    scheduleRenewal();
    return () => {
      disposed = true;
      if (renewTimer !== undefined) {
        window.clearTimeout(renewTimer);
      }
    };
  }, [enableAutoSync, auth.user?.uid, auth.hasAccessToken, auth.needsAuth]);

  // Trigger startup backup immediately if dirty, otherwise gentle initial check when token is ready.
  useEffect(() => {
    if (!enableAutoSync) return;
    if (!auth.user || !auth.hasAccessToken) return;
    const readiness = getSyncReadiness();
    if (readiness.status === "dirty" && getDriveAutoSyncEnabled()) {
      setDriveSyncRuntime({ finishingStartupBackup: true });
      void runQuietAutoSync({ reason: "startup" }).finally(() => {
        setDriveSyncRuntime({ finishingStartupBackup: false });
      });
      return;
    }
    const t = window.setTimeout(() => {
      void runQuietAutoSync({ reason: "startup" });
    }, 350);
    return () => window.clearTimeout(t);
  }, [enableAutoSync, auth.user, auth.hasAccessToken, runQuietAutoSync]);

  // Independent background media upload lane (`SYNC.D1-D2`): never blocks JSON sync or waits on sync lock.
  useEffect(() => {
    if (!enableAutoSync) return;
    if (!auth.user || !auth.hasAccessToken || auth.needsAuth) return;
    if (!getDriveAutoSyncEnabled()) return;
    let disposed = false;
    let timer: number | undefined;

    function scheduleMediaLane(delayMs = 1500) {
      if (disposed || !getDriveAutoSyncEnabled()) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        if (disposed || !getDriveAutoSyncEnabled()) return;
        const kick = () => {
          if (disposed || !getDriveAutoSyncEnabled()) return;
          void runBackgroundMediaLane();
        };
        if (isUserBusy()) {
          void whenIdle().then(() => kick());
        } else {
          kick();
        }
      }, delayMs);
    }

    const onOnline = () => scheduleMediaLane(500);
    const onMutated = () => scheduleMediaLane(3000);
    scheduleMediaLane(1500);
    window.addEventListener("online", onOnline);
    window.addEventListener("panga-local-mutated", onMutated);
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("panga-local-mutated", onMutated);
    };
  }, [enableAutoSync, auth.user?.uid, auth.hasAccessToken, auth.needsAuth]);

  const handleSignInOnly = useCallback(async () => {
    setError(null);
    try {
      const signed = await googleSignIn();
      setBaseline(getDriveSyncBaseline(signed.user.uid));
      showToast(`Signed in as ${signed.user.email || "Google user"}.`, "success");
      return signed;
    } catch (err: unknown) {
      const msg = reportUserError(err, { action: "sign in with Google", area: "drive", scope: "driveSync.signIn" });
      setError(msg);
      showToast(msg, "error", 5200);
      return null;
    }
  }, []);

  const openSyncReview = useCallback(async () => {
    return refreshInspection({ interactive: true, openReview: true });
  }, [refreshInspection]);

  const applyDeferredUpdate = useCallback(async (): Promise<boolean> => {
    if (!hasDeferredRemoteApply()) return false;
    setError(null);
    setDriveSyncRuntime({ syncing: true, error: null });
    try {
      const res = await flushDeferredRemoteApply();
      if (res?.stale || (res && res.heldCount > 0)) {
        setDriveSyncRuntime({ syncing: false });
        if (res.stale) void runQuietAutoSync({ reason: "stale" });
        return false;
      }
      if (res?.baseline) {
        setBaseline(res.baseline);
      } else {
        setBaseline(getDriveSyncBaseline(getGoogleAuthState().user?.uid));
      }
      setDriveSyncRuntime({
        syncing: false,
        deferredRemoteUpdate: false,
        reportStatus: "in_sync",
        error: null,
      });
      notifySyncStateUpdated();
      return true;
    } catch (err: unknown) {
      const msg = reportUserError(err, { action: "apply the Google Drive update", area: "drive", scope: "driveSync.applyDeferred" });
      setError(msg);
      setDriveSyncRuntime({ syncing: false, error: msg });
      showToast(msg, "error", 5200);
      return false;
    }
  }, [runQuietAutoSync]);

  const syncNow = useCallback(async (): Promise<SyncNowResult | null> => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      showToast("Offline — changes stay on this device and will sync once reconnected.", "info");
      return null;
    }
    if (modalOpenRef.current || busyRef.current) return null;

    if (sharedAutoSyncInFlight) {
      await sharedAutoSyncInFlight.catch(() => {});
    }

    setError(null);
    setChecking(true);
    setDriveSyncRuntime({ syncing: true, error: null });
    try {
      const session = await ensureTokenInteractive();
      if (!session) return null;
      const { token, uid } = session;

      // Kick off media lane in background without holding or delaying JSON sync.
      if (getDriveAutoSyncEnabled()) {
        void runBackgroundMediaLane(token);
      }

      const rep = await inspectDriveSync(token, uid);
      setReport(rep);
      setBaseline(getDriveSyncBaseline(uid));

      if (rep.status === "no_remote" || rep.status === "local_ahead") {
        const next = await pushSnapshotToDrive(token, {
          uid,
          fileId: rep.remoteFile?.id ?? null,
          snapshot: rep.localSnapshot,
          ...(rep.remoteFile?.modifiedTime ? { expectedRemoteModifiedTime: rep.remoteFile.modifiedTime } : {}),
          ...(rep.remoteSnapshot ? { remoteSnapshot: rep.remoteSnapshot } : {}),
        });
        setBaseline(next);
        setDriveSyncRuntime({ syncing: false, reportStatus: "in_sync", error: null });
        notifySyncStateUpdated();
        showToast("Synced with Google Drive.", "success");
        return { report: rep, pulled: false };
      }

      if (rep.status === "remote_ahead" && rep.remoteFile && rep.remoteSnapshot) {
        const next = await pullSnapshotFromDrive({
          uid,
          remoteFile: rep.remoteFile,
          remoteSnapshot: rep.remoteSnapshot,
        });
        setBaseline(next);
        setDriveSyncRuntime({ syncing: false, reportStatus: "in_sync", error: null });
        notifySyncStateUpdated();
        showToast("Updated from Google Drive.", "success");
        return { report: rep, pulled: true };
      }

      if (rep.status === "conflict") {
        setDriveSyncRuntime({ syncing: false, reportStatus: "conflict", error: null });
        setModalOpen(true);
        return { report: rep, pulled: false };
      }

      setDriveSyncRuntime({ syncing: false, reportStatus: "in_sync", error: null });
      notifySyncStateUpdated();
      showToast("Synced — up to date with Google Drive.", "success");
      return { report: rep, pulled: false };
    } catch (err: unknown) {
      const msg = reportUserError(err, { action: "sync with Google Drive", area: "drive", scope: "driveSync.syncNow" });
      setError(msg);
      setDriveSyncRuntime({ syncing: false, error: msg });
      showToast(msg, "error", 5200);
      return null;
    } finally {
      setChecking(false);
      setDriveSyncRuntime({ syncing: false });
    }
  }, [ensureTokenInteractive]);

  const handleMerge = useCallback(async (): Promise<boolean> => {
    if (!report) return false;
    setBusy(true);
    setError(null);
    setDriveSyncRuntime({ syncing: true, error: null });
    try {
      const session = await ensureTokenInteractive();
      if (!session) return false;
      const next = await mergeAndSyncDrive(session.token, { uid: session.uid, report });
      setBaseline(next);
      setModalOpen(false);
      setDriveSyncRuntime({ syncing: false, reportStatus: "in_sync", error: null });
      notifySyncStateUpdated();
      showToast("Merged local and Google Drive backups.", "success");
      return true;
    } catch (err: unknown) {
      const msg = reportUserError(err, { action: "merge with Google Drive", area: "drive", scope: "driveSync.merge" });
      setError(msg);
      setDriveSyncRuntime({ syncing: false, error: msg });
      showToast(msg, "error", 5200);
      return false;
    } finally {
      setBusy(false);
      setDriveSyncRuntime({ syncing: false });
    }
  }, [report, ensureTokenInteractive]);

  const handlePushLocal = useCallback(async (): Promise<boolean> => {
    if (!report) return false;
    if (report.remoteFile || report.remoteSnapshot) {
      showToast(
        "Google Drive already has a backup. Merge both or choose which files and versions to keep.",
        "info"
      );
      return false;
    }
    setBusy(true);
    setError(null);
    setDriveSyncRuntime({ syncing: true, error: null });
    try {
      const session = await ensureTokenInteractive();
      if (!session) return false;
      const next = await pushSnapshotToDrive(session.token, {
        uid: session.uid,
        fileId: null,
        snapshot: report.localSnapshot,
      });
      setBaseline(next);
      setModalOpen(false);
      setDriveSyncRuntime({ syncing: false, reportStatus: "in_sync", error: null });
      notifySyncStateUpdated();
      showToast("Saved backup to Google Drive.", "success");
      return true;
    } catch (err: unknown) {
      const msg = reportUserError(err, { action: "save your backup to Google Drive", area: "drive", scope: "driveSync.push" });
      setError(msg);
      setDriveSyncRuntime({ syncing: false, error: msg });
      showToast(msg, "error", 5200);
      return false;
    } finally {
      setBusy(false);
      setDriveSyncRuntime({ syncing: false });
    }
  }, [report, ensureTokenInteractive]);

  const handlePullRemote = useCallback(async (): Promise<boolean> => {
    if (!report?.remoteFile || !report.remoteSnapshot) return false;
    setBusy(true);
    setError(null);
    setDriveSyncRuntime({ syncing: true, error: null });
    try {
      const uid = getGoogleAuthState().user?.uid ?? null;
      const next = await pullSnapshotFromDrive({
        uid,
        remoteFile: report.remoteFile,
        remoteSnapshot: report.remoteSnapshot,
      });
      setBaseline(next);
      setModalOpen(false);
      setDriveSyncRuntime({ syncing: false, reportStatus: "in_sync", error: null });
      notifySyncStateUpdated();
      showToast("Restored backup from Google Drive.", "success");
      return true;
    } catch (err: unknown) {
      const msg = reportUserError(err, { action: "restore your backup from Google Drive", area: "drive", scope: "driveSync.pull" });
      setError(msg);
      setDriveSyncRuntime({ syncing: false, error: msg });
      showToast(msg, "error", 5200);
      return false;
    } finally {
      setBusy(false);
      setDriveSyncRuntime({ syncing: false });
    }
  }, [report]);

  const handleDeleteRemoteBackup = useCallback(async (): Promise<boolean> => {
    setError(null);
    setBusy(true);
    setDriveSyncRuntime({ syncing: true, error: null });
    try {
      const session = await ensureTokenInteractive();
      if (!session) return false;
      const current = await inspectDriveSync(session.token, session.uid);
      if (!current.remoteFile) {
        showToast("No Google Drive backup file was found to delete.", "info");
        return false;
      }
      const confirmed = await confirmAction({
        title: "Delete Google Drive backup?",
        message: `This will permanently delete "${current.remoteFile.name}" from your Google Drive. Local data on this device will stay intact.`,
        confirmLabel: "Delete backup",
        cancelLabel: "Cancel",
        danger: true,
      });
      if (!confirmed) return false;
      await deleteDriveBackup(session.token, { uid: session.uid, fileId: current.remoteFile.id });
      setBaseline(null);
      setReport(null);
      setDriveSyncRuntime({ syncing: false, reportStatus: "no_remote", error: null });
      notifySyncStateUpdated();
      showToast("Deleted Google Drive backup.", "info");
      return true;
    } catch (err: unknown) {
      const msg = reportUserError(err, { action: "delete the Google Drive backup", area: "drive", scope: "driveSync.delete" });
      setError(msg);
      setDriveSyncRuntime({ syncing: false, error: msg });
      showToast(msg, "error", 5200);
      return false;
    } finally {
      setBusy(false);
      setDriveSyncRuntime({ syncing: false });
    }
  }, [ensureTokenInteractive]);

  const finishSignOut = useCallback(async () => {
    await googleSignOut();
    const { clearPlaceHistory } = await import("../utils/placeHistory");
    clearPlaceHistory();
    setReport(null);
    setModalOpenState(false);
    setPendingLeaveAction(null);
    setError(null);
    resetDriveSyncRuntime();
    notifySyncStateUpdated();
    showToast("Signed out of Google.", "info");
  }, []);

  const hookSyncBeforeLeave = useCallback(
    async (opts?: { timeoutMs?: number }): Promise<SyncBeforeLeaveOutcome> => {
      setError(null);
      setChecking(true);
      try {
        const res = await runSyncBeforeLeaveWithTimeout(opts);
        if (res.report) setReport(res.report);
        if (res.baseline !== undefined) setBaseline(res.baseline);
        if (res.errorMessage) {
          setError(reportUserError(res.errorMessage, { action: "sync before leaving", area: "drive", scope: "driveSync.beforeLeave" }));
        }
        return res.outcome;
      } finally {
        setChecking(false);
      }
    },
    []
  );

  const handleSignOut = useCallback(async () => {
    const readiness = getSyncReadiness();
    if (readiness.status === "local_only" || readiness.status === "synced") {
      await finishSignOut();
      return;
    }

    let conflictDetected = readiness.reason === "conflict";
    if (readiness.status === "dirty") {
      showToast("Saving to Google Drive...", "info");
      const outcome = await hookSyncBeforeLeave();
      if (outcome === "done") {
        await finishSignOut();
        return;
      }
      if (outcome === "conflict") {
        conflictDetected = true;
      }
    }

    if (conflictDetected) {
      if (report) {
        setPendingLeaveAction("signout");
        setModalOpenState(true);
        return;
      }
      const checked = await refreshInspection({ interactive: false, openReview: false });
      if (checked?.status === "conflict") {
        setPendingLeaveAction("signout");
        setModalOpenState(true);
        return;
      }
    }

    const latest = getSyncReadiness();
    const count = Math.max(1, latest.waitingChanges || readiness.waitingChanges);
    const choice = await confirmChoice<"download" | "leave" | "stay">({
      title: "Changes not backed up to Drive",
      message: `${count} change${count === 1 ? "" : "s"} aren't backed up to Drive yet. Signing out stops syncing until you sign in again, and local data stays on this device.`,
      choices: [
        { value: "download", label: "Download JSON backup" },
        { value: "leave", label: "Sign out anyway", danger: true },
        { value: "stay", label: "Stay", primary: true },
      ],
      cancelValue: "stay",
    });

    if (choice === "download") {
      await downloadSnapshot();
      showToast("JSON backup downloaded.", "success");
      return;
    }
    if (choice === "leave") {
      await finishSignOut();
    }
  }, [finishSignOut, hookSyncBeforeLeave, refreshInspection, report]);

  const handleMergeGuarded = useCallback(async (): Promise<boolean> => {
    const ok = await handleMerge();
    if (ok && pendingLeaveRef.current === "signout") {
      await finishSignOut();
    }
    return ok;
  }, [handleMerge, finishSignOut]);

  const handlePushLocalGuarded = useCallback(async (): Promise<boolean> => {
    const ok = await handlePushLocal();
    if (ok && pendingLeaveRef.current === "signout") {
      await finishSignOut();
    }
    return ok;
  }, [handlePushLocal, finishSignOut]);

  const handlePullRemoteGuarded = useCallback(async (): Promise<boolean> => {
    const ok = await handlePullRemote();
    if (ok && pendingLeaveRef.current === "signout") {
      await finishSignOut();
    }
    return ok;
  }, [handlePullRemote, finishSignOut]);

  return {
    auth,
    report,
    baseline,
    modalOpen,
    checking,
    busy,
    error,
    setModalOpen,
    handleSignInOnly,
    refreshInspection,
    runQuietAutoSync,
    applyDeferredUpdate,
    syncNow,
    syncBeforeLeave: hookSyncBeforeLeave,
    openSyncReview,
    handleMerge: handleMergeGuarded,
    handlePushLocal: handlePushLocalGuarded,
    handlePullRemote: handlePullRemoteGuarded,
    handleDeleteRemoteBackup,
    handleSignOut,
    leaveActionLabel: pendingLeaveAction === "signout" ? "Sign out anyway" : undefined,
    onLeaveAnyway: pendingLeaveAction === "signout" ? () => void finishSignOut() : undefined,
  };
}

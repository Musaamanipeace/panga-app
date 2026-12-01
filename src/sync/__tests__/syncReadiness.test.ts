import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearPendingLocalChanges,
  markLocalMutation,
  saveDriveSyncBaseline,
  type DriveSyncBaseline,
} from "../googleDriveSync";
import * as googleAuth from "../googleAuth";
import {
  deriveSyncReadiness,
  getSyncReadiness,
  resetDriveSyncRuntime,
  setDriveSyncRuntime,
} from "../syncStatus";

const signedInAuth: googleAuth.GoogleAuthState = {
  ready: true,
  user: { uid: "u-1", email: "a@b.com", displayName: "A" },
  hasAccessToken: true,
  needsAuth: false,
  signingIn: false,
  error: null,
};

const baseline: DriveSyncBaseline = {
  uid: "u-1",
  fileId: "file-1",
  fileName: "panga-backup.json",
  remoteModifiedTime: "2026-12-01T10:00:00.000Z",
  lastSyncedAt: "2026-12-01T10:00:00.000Z",
  lastSyncedDigest: "digest-1",
};

describe("getSyncReadiness / deriveSyncReadiness", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDriveSyncRuntime();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns local_only with 0 waitingChanges when signed out", () => {
    const res = deriveSyncReadiness({
      auth: { ...signedInAuth, user: null, hasAccessToken: false },
      online: true,
      baseline: null,
      lastLocalMutationAt: 9999999999999,
      runtime: { syncing: false, reportStatus: null, error: null, finishingStartupBackup: false },
      pendingChanges: 3,
    });
    expect(res).toEqual({ status: "local_only", waitingChanges: 0, reason: "local_only" });
  });

  it("returns synced with 0 waitingChanges when baseline is current and no mutations occurred", () => {
    const res = deriveSyncReadiness({
      auth: signedInAuth,
      online: true,
      baseline,
      lastLocalMutationAt: Date.parse(baseline.lastSyncedAt) - 1000,
      runtime: { syncing: false, reportStatus: "in_sync", error: null, finishingStartupBackup: false },
      pendingChanges: 0,
    });
    expect(res).toEqual({ status: "synced", waitingChanges: 0, reason: "synced" });
  });

  it("returns dirty with waitingChanges count when local mutations happened after baseline", () => {
    const res = deriveSyncReadiness({
      auth: signedInAuth,
      online: true,
      baseline,
      lastLocalMutationAt: Date.parse(baseline.lastSyncedAt) + 5000,
      runtime: { syncing: false, reportStatus: null, error: null, finishingStartupBackup: false },
      pendingChanges: 4,
    });
    expect(res).toEqual({ status: "dirty", waitingChanges: 4, reason: "dirty" });
  });

  it("returns dirty with at least 1 waitingChange when no baseline exists yet", () => {
    const res = deriveSyncReadiness({
      auth: signedInAuth,
      online: true,
      baseline: null,
      lastLocalMutationAt: 0,
      runtime: { syncing: false, reportStatus: null, error: null, finishingStartupBackup: false },
      pendingChanges: 0,
    });
    expect(res).toEqual({ status: "dirty", waitingChanges: 1, reason: "dirty" });
  });

  it("returns blocked for offline, needs_auth, error, and conflict states", () => {
    const dirtyTs = Date.parse(baseline.lastSyncedAt) + 1000;
    expect(
      deriveSyncReadiness({
        auth: signedInAuth,
        online: false,
        baseline,
        lastLocalMutationAt: dirtyTs,
        runtime: { syncing: false, reportStatus: null, error: null, finishingStartupBackup: false },
        pendingChanges: 2,
      })
    ).toEqual({ status: "blocked", waitingChanges: 2, reason: "offline" });

    expect(
      deriveSyncReadiness({
        auth: { ...signedInAuth, needsAuth: true, hasAccessToken: false },
        online: true,
        baseline,
        lastLocalMutationAt: dirtyTs,
        runtime: { syncing: false, reportStatus: null, error: null, finishingStartupBackup: false },
        pendingChanges: 2,
      })
    ).toEqual({ status: "blocked", waitingChanges: 2, reason: "needs_auth" });

    expect(
      deriveSyncReadiness({
        auth: signedInAuth,
        online: true,
        baseline,
        lastLocalMutationAt: dirtyTs,
        runtime: { syncing: false, reportStatus: null, error: "Network fail", finishingStartupBackup: false },
        pendingChanges: 2,
      })
    ).toEqual({ status: "blocked", waitingChanges: 2, reason: "error" });

    expect(
      deriveSyncReadiness({
        auth: signedInAuth,
        online: true,
        baseline,
        lastLocalMutationAt: dirtyTs,
        runtime: { syncing: false, reportStatus: "conflict", error: null, finishingStartupBackup: false },
        pendingChanges: 2,
      })
    ).toEqual({ status: "blocked", waitingChanges: 2, reason: "conflict" });
  });

  it("reads live storage and runtime in getSyncReadiness() and resets count on baseline save", () => {
    vi.spyOn(googleAuth, "getGoogleAuthState").mockReturnValue(signedInAuth);
    saveDriveSyncBaseline(baseline);
    expect(getSyncReadiness()).toEqual({ status: "synced", waitingChanges: 0, reason: "synced" });

    markLocalMutation();
    markLocalMutation();
    expect(getSyncReadiness()).toEqual({ status: "dirty", waitingChanges: 2, reason: "dirty" });

    setDriveSyncRuntime({ reportStatus: "conflict" });
    expect(getSyncReadiness()).toEqual({ status: "blocked", waitingChanges: 2, reason: "conflict" });

    clearPendingLocalChanges();
    saveDriveSyncBaseline({ ...baseline, lastSyncedAt: new Date(Date.now() + 10_000).toISOString() });
    setDriveSyncRuntime({ reportStatus: "in_sync" });
    expect(getSyncReadiness()).toEqual({ status: "synced", waitingChanges: 0, reason: "synced" });
  });
});

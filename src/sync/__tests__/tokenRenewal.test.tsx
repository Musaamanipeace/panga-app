import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { resetGuestSession } from "../../auth/session";
import { db, notifyLocalDataMutated, switchWorkspaceDb } from "../../data/db";
import { setDriveAutoSyncEnabled } from "../../data/accountSettings";
import * as googleAuth from "../googleAuth";
import * as driveSync from "../googleDriveSync";
import { getSyncIndicator } from "../syncStatus";
import { _resetUserIdleForTests } from "../userIdle";
import { useGoogleDriveSync } from "../useGoogleDriveSync";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let latestHook: ReturnType<typeof useGoogleDriveSync> | null = null;
function HookHarness() {
  latestHook = useGoogleDriveSync({ enableAutoSync: true });
  return null;
}

let root: Root | null = null;
let host: HTMLElement | null = null;

describe("Stage C: Silent token renewal, 401 retry, and Reconnect queue preservation", () => {
  beforeEach(async () => {
    _resetUserIdleForTests();
    localStorage.clear();
    sessionStorage.clear();
    await resetGuestSession();
    await switchWorkspaceDb();
    await db.open();
    setDriveAutoSyncEnabled(true);
    latestHook = null;
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com");
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    _resetUserIdleForTests();
    if (root) {
      await act(async () => root!.unmount());
    }
    host?.remove();
    root = null;
    host = null;
    await googleAuth.googleSignOut();
    vi.restoreAllMocks();
  });

  it("renews token silently ~5 minutes before 1h expiry via prompt '' when idle", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });

    const requestAccessToken = vi.fn();
    let tokenSeq = 0;
    let initConfig: { callback: (r: any) => void } | null = null;
    (window as any).google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((cfg: any) => {
            initConfig = cfg;
            return {
              requestAccessToken: (opts: any) => {
                requestAccessToken(opts);
                tokenSeq += 1;
                cfg.callback({
                  access_token: `tok-${tokenSeq}`,
                  expires_in: 3600,
                });
              },
            };
          }),
          hasGrantedAllScopes: () => true,
        },
      },
    };
    expect(initConfig === null).toBe(true);

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (String(url).includes("userinfo")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ sub: "u-renew", email: "renew@example.com", name: "Renew" }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ files: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    // Prevent background sync inspection from interfering with renewal timing checks
    vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValue({
      status: "in_sync",
      localSnapshot: { metadata: { version: "1.0", exportedAt: "2026-12-15T10:00:00Z", appName: "Panga", dbVersion: 19 }, data: {} },
      localSummary: { exportedAt: null, latestRecordAt: 0, workspaces: 1, tasks: 0, taskLists: 0, notes: 0, links: 0, reminders: 0, clips: 0, thoughts: 0, media: 0 },
      localDigest: "d",
      remoteFile: null,
      remoteSnapshot: null,
      remoteSummary: null,
      remoteDigest: null,
      baseline: null,
      checkedAt: "2026-12-15T10:00:00Z",
    });

    googleAuth.initGoogleAuth();
    await googleAuth.googleSignIn();
    expect(googleAuth.getTokenRenewalDelayMs()).toBe(55 * 60 * 1000);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<HookHarness />);
    });

    // Advance 54 minutes -> not renewed yet
    await act(async () => {
      await vi.advanceTimersByTimeAsync(54 * 60 * 1000);
    });
    expect(requestAccessToken).toHaveBeenCalledTimes(1);

    // Advance past 55 minutes -> renewed silently with prompt: ""
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    });
    expect(requestAccessToken).toHaveBeenCalledTimes(2);
    expect(requestAccessToken.mock.calls[1][0]).toEqual({
      prompt: "",
      hint: "renew@example.com",
    });
    expect(await googleAuth.getDriveAccessToken()).toBe("tok-2");
    expect(googleAuth.getGoogleAuthState().needsAuth).toBe(false);
  });

  it("retries Drive 401 once after silent renewal, and preserves pending queue if renewal fails", async () => {
    const refreshSpy = vi
      .spyOn(googleAuth, "trySilentRefreshToken")
      .mockResolvedValueOnce("fresh-tok-after-401");

    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve(new Response("Unauthorized", { status: 401 }));
        }
        const authHdr = (init?.headers as Record<string, string>)?.Authorization;
        expect(authHdr).toBe("Bearer fresh-tok-after-401");
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "file-1",
              name: "panga-backup.json",
              modifiedTime: "2026-12-15T10:00:00Z",
              version: "2",
              md5Checksum: "m2",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        );
      })
    );

    const meta = await driveSync.probeDriveBackupMeta("stale-tok", "file-1");
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(meta?.id).toBe("file-1");

    // Now simulate renewal failing while a local mutation waits in the queue
    driveSync.markLocalMutation();
    const pendingBefore = driveSync.getPendingLocalChangesCount();
    expect(pendingBefore).toBeGreaterThan(0);

    refreshSpy.mockResolvedValueOnce(null);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("Unauthorized", { status: 401 }))
    );

    await expect(driveSync.probeDriveBackupMeta("stale-2", "file-1")).rejects.toThrow(
      driveSync.DriveAuthExpiredError
    );
    expect(driveSync.getPendingLocalChangesCount()).toBe(pendingBefore);
  });

  it("keeps pending queue on failed silent refresh and pushes waiting changes when Reconnect taps syncNow", async () => {
    vi.spyOn(googleAuth, "initGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "subscribeGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "getGoogleAuthState").mockReturnValue({
      ready: true,
      user: { uid: "u-rec", email: "rec@example.com", displayName: "Rec" },
      hasAccessToken: false,
      needsAuth: true,
      signingIn: false,
      error: null,
    });
    vi.spyOn(googleAuth, "getDriveAccessToken").mockResolvedValue(null);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<HookHarness />);
    });

    notifyLocalDataMutated();
    const beforePending = driveSync.getPendingLocalChangesCount();
    expect(beforePending).toBeGreaterThan(0);
    expect(getSyncIndicator().label).toBe("Reconnect Google Drive");

    const signInSpy = vi.spyOn(googleAuth, "googleSignIn").mockResolvedValue({
      user: { uid: "u-rec", email: "rec@example.com", displayName: "Rec" },
      accessToken: "reconnected-tok",
    });
    vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValue({
      status: "local_ahead",
      localSnapshot: {
        metadata: { version: "1.0", exportedAt: "2026-12-15T10:00:00Z", appName: "Panga", dbVersion: 19 },
        data: { tasks: [{ id: "t-rec", title: "Waiting offline", updatedAt: 500 }] },
      },
      localSummary: { exportedAt: null, latestRecordAt: 500, workspaces: 1, tasks: 1, taskLists: 0, notes: 0, links: 0, reminders: 0, clips: 0, thoughts: 0, media: 0 },
      localDigest: "d-rec",
      remoteFile: { id: "rf-rec", name: "panga-backup.json", modifiedTime: "2026-12-15T09:00:00Z", size: 50 },
      remoteSnapshot: { metadata: { version: "1.0", exportedAt: "2026-12-15T09:00:00Z", appName: "Panga", dbVersion: 19 }, data: {} },
      remoteSummary: { exportedAt: null, latestRecordAt: 0, workspaces: 1, tasks: 0, taskLists: 0, notes: 0, links: 0, reminders: 0, clips: 0, thoughts: 0, media: 0 },
      remoteDigest: "d-0",
      baseline: null,
      checkedAt: "2026-12-15T10:00:00Z",
    });
    const pushSpy = vi.spyOn(driveSync, "pushSnapshotToDrive").mockImplementation(async () => {
      const b: driveSync.DriveSyncBaseline = {
        uid: "u-rec",
        fileId: "rf-rec",
        fileName: "panga-backup.json",
        remoteModifiedTime: "2026-12-15T10:01:00Z",
        lastSyncedAt: "2026-12-15T10:01:00Z",
        lastSyncedDigest: "d-rec",
      };
      driveSync.saveDriveSyncBaseline(b);
      return b;
    });

    await act(async () => {
      await latestHook!.syncNow();
    });

    expect(signInSpy).toHaveBeenCalledTimes(1);
    expect(pushSpy).toHaveBeenCalledWith(
      "reconnected-tok",
      expect.objectContaining({ uid: "u-rec", fileId: "rf-rec" })
    );
    expect(driveSync.getPendingLocalChangesCount()).toBe(0);
  });
});

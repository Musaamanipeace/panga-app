import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { resetGuestSession } from "../../auth/session";
import { db, notifyLocalDataMutated, switchWorkspaceDb } from "../../data/db";
import { setDriveAutoSyncEnabled } from "../../data/accountSettings";
import * as googleAuth from "../googleAuth";
import * as driveSync from "../googleDriveSync";
import * as snapshotMod from "../snapshot";
import { _resetUserIdleForTests } from "../userIdle";
import {
  AUTO_SYNC_MAX_WAIT_MS,
  computeNextPollIntervalMs,
  POLL_BASE_MS,
  POLL_JITTER_MS,
  POLL_MAX_MS,
  useGoogleDriveSync,
} from "../useGoogleDriveSync";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function makeSnapshot(tasks: any[] = []): snapshotMod.Snapshot {
  return {
    metadata: {
      version: "1.0",
      exportedAt: "2026-12-15T10:00:00.000Z",
      appName: "Panga",
      dbVersion: 19,
    },
    data: {
      tasks,
      taskLists: [],
      notes: [],
      links: [],
      reminders: [],
      clips: [],
      thoughts: [],
      settings: [],
      mediaItems: [],
    },
  };
}

function makeSummary(tasksCount: number): driveSync.SnapshotSummary {
  return {
    exportedAt: "2026-12-15T10:00:00.000Z",
    latestRecordAt: 100,
    workspaces: 1,
    tasks: tasksCount,
    taskLists: 0,
    notes: 0,
    links: 0,
    reminders: 0,
    clips: 0,
    thoughts: 0,
    media: 0,
  };
}

function Harness() {
  useGoogleDriveSync({ enableAutoSync: true });
  return null;
}

let root: Root | null = null;
let host: HTMLElement | null = null;

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

describe("Stage B polling, metadata probe, backoff, busy guard, and maxWait", () => {
  beforeEach(async () => {
    _resetUserIdleForTests();
    localStorage.clear();
    sessionStorage.clear();
    setVisibility("visible");
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    await resetGuestSession();
    await switchWorkspaceDb();
    await db.open();
    setDriveAutoSyncEnabled(true);

    vi.spyOn(googleAuth, "initGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "subscribeGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "getGoogleAuthState").mockReturnValue({
      ready: true,
      user: { uid: "u-stageb", email: "b@example.com", displayName: "Stage B" },
      hasAccessToken: true,
      needsAuth: false,
      signingIn: false,
      error: null,
    });
    vi.spyOn(googleAuth, "getDriveAccessToken").mockResolvedValue("tok-b");
  });

  afterEach(async () => {
    vi.useRealTimers();
    _resetUserIdleForTests();
    if (root) {
      await act(async () => root!.unmount());
    }
    host?.remove();
    root = null;
    host = null;
    vi.restoreAllMocks();
  });

  async function mount() {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Harness />);
    });
  }

  it("skips exportSnapshot and downloadDriveBackup when Drive probe matches baseline", async () => {
    const uid = "u-stageb";
    driveSync.saveDriveSyncBaseline({
      uid,
      fileId: "file-probe-1",
      fileName: "panga-backup.json",
      remoteModifiedTime: "2026-12-15T10:00:00Z",
      remoteVersion: "7",
      remoteMd5Checksum: "abc123",
      lastSyncedAt: "2026-12-15T10:00:00Z",
      lastSyncedDigest: "digest-same",
    });

    const exportSpy = vi.spyOn(snapshotMod, "exportSnapshot");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "file-probe-1",
          name: "panga-backup.json",
          modifiedTime: "2026-12-15T10:00:00Z",
          version: "7",
          md5Checksum: "abc123",
          size: "1024",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const report = await driveSync.inspectDriveSync("tok-b", uid, {
      quietFastPath: true,
      bypassIdleWait: true,
    });

    expect(report.status).toBe("in_sync");
    expect(report.remoteSnapshot).toBeNull();
    expect(exportSpy).not.toHaveBeenCalled();
    // Only 1 metadata probe request; no alt=media download.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("fields=id,name,version,modifiedTime,md5Checksum,size");
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("alt=media");
  });

  it("clears the poll timer while hidden so no background Drive requests fire", async () => {
    driveSync.saveDriveSyncBaseline({
      uid: "u-stageb",
      fileId: "f1",
      fileName: "panga-backup.json",
      remoteModifiedTime: "2026-12-15T10:00:00Z",
      lastSyncedAt: new Date().toISOString(),
      lastSyncedDigest: "d0",
    });
    const inspectSpy = vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValue({
      status: "in_sync",
      localSnapshot: makeSnapshot(),
      localSummary: makeSummary(0),
      localDigest: "d0",
      remoteFile: { id: "f1", name: "panga-backup.json", modifiedTime: "2026-12-15T10:00:00Z", size: 10 },
      remoteSnapshot: null,
      remoteSummary: null,
      remoteDigest: "d0",
      baseline: null,
      checkedAt: "2026-12-15T10:00:00Z",
    });

    await mount();
    // Initial startup check at 350ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    const baselineCalls = inspectSpy.mock.calls.length;
    expect(baselineCalls).toBe(1);

    // Hide tab -> timer must be cleared, 0 calls across 5 minutes hidden
    setVisibility("hidden");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    });
    expect(inspectSpy.mock.calls.length).toBe(baselineCalls);

    // Become visible -> triggers prompt remote check
    setVisibility("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(inspectSpy.mock.calls.length).toBe(baselineCalls + 1);
  });

  it("backs off poll interval toward 2 minutes on unchanged checks and resets on change", async () => {
    expect(computeNextPollIntervalMs(0, 0.5)).toBe(POLL_BASE_MS);
    expect(computeNextPollIntervalMs(0, 0)).toBe(POLL_BASE_MS - POLL_JITTER_MS);
    expect(computeNextPollIntervalMs(0, 1)).toBe(POLL_BASE_MS + POLL_JITTER_MS);
    expect(computeNextPollIntervalMs(1, 0.5)).toBe(50_000);
    expect(computeNextPollIntervalMs(2, 0.5)).toBe(100_000);
    expect(computeNextPollIntervalMs(3, 0.5)).toBe(POLL_MAX_MS);

    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const inspectSpy = vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValue({
      status: "in_sync",
      localSnapshot: makeSnapshot(),
      localSummary: makeSummary(0),
      localDigest: "d0",
      remoteFile: { id: "f1", name: "panga-backup.json", modifiedTime: "2026-12-15T10:00:00Z", size: 10 },
      remoteSnapshot: null,
      remoteSummary: null,
      remoteDigest: "d0",
      baseline: null,
      checkedAt: "2026-12-15T10:00:00Z",
    });

    await mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500); // startup check
    });
    const afterStartup = inspectSpy.mock.calls.length;

    // Poll #1 at 25s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    expect(inspectSpy.mock.calls.length).toBe(afterStartup + 1);

    // Should NOT poll again after 25s (backed off to 50s)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(26_000);
    });
    expect(inspectSpy.mock.calls.length).toBe(afterStartup + 1);

    // Poll #2 completes at 50s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    expect(inspectSpy.mock.calls.length).toBe(afterStartup + 2);

    // Focus resets streak and checks promptly
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(inspectSpy.mock.calls.length).toBe(afterStartup + 3);
  });

  it("never starts background sync while user is busy, and triggers on online event once idle", async () => {
    const inspectSpy = vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValue({
      status: "in_sync",
      localSnapshot: makeSnapshot(),
      localSummary: makeSummary(0),
      localDigest: "d0",
      remoteFile: { id: "f1", name: "panga-backup.json", modifiedTime: "2026-12-15T10:00:00Z", size: 10 },
      remoteSnapshot: null,
      remoteSummary: null,
      remoteDigest: "d0",
      baseline: null,
      checkedAt: "2026-12-15T10:00:00Z",
    });

    const input = document.createElement("textarea");
    document.body.appendChild(input);
    input.focus();

    await mount();
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(35_000);
    });
    // Still focused in textarea -> zero inspect calls
    expect(inspectSpy).not.toHaveBeenCalled();

    // Blur -> triggers waiting run once idle
    await act(async () => {
      input.blur();
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(inspectSpy).toHaveBeenCalled();
    input.remove();
  });

  it("flushes sustained mutations at AUTO_SYNC_MAX_WAIT_MS on the next pause", async () => {
    const inspectSpy = vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValue({
      status: "local_ahead",
      localSnapshot: makeSnapshot([{ id: "t1", title: "Long session", updatedAt: 100 }]),
      localSummary: makeSummary(1),
      localDigest: "d1",
      remoteFile: { id: "f1", name: "panga-backup.json", modifiedTime: "2026-12-15T10:00:00Z", size: 10 },
      remoteSnapshot: makeSnapshot(),
      remoteSummary: makeSummary(0),
      remoteDigest: "d0",
      baseline: null,
      checkedAt: "2026-12-15T10:00:00Z",
    });
    const pushSpy = vi.spyOn(driveSync, "pushSnapshotToDrive").mockResolvedValue({
      uid: "u-stageb",
      fileId: "f1",
      fileName: "panga-backup.json",
      remoteModifiedTime: "2026-12-15T10:05:00Z",
      lastSyncedAt: "2026-12-15T10:05:00Z",
      lastSyncedDigest: "d1",
    });

    await mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500); // startup check
    });
    const pushesBefore = pushSpy.mock.calls.length;

    // Keep firing mutations every 1.5s so the 2.2s debounce keeps resetting past 18s
    for (let t = 0; t < AUTO_SYNC_MAX_WAIT_MS; t += 1500) {
      await act(async () => {
        notifyLocalDataMutated();
        await vi.advanceTimersByTimeAsync(1500);
      });
    }

    // maxWait should have flushed at ~18s even though debounce kept resetting
    expect(inspectSpy).toHaveBeenCalled();
    expect(pushSpy.mock.calls.length).toBeGreaterThan(pushesBefore);
  });
});

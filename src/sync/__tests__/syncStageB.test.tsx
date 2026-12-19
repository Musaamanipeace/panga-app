import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { resetGuestSession } from "../../auth/session";
import { db, notifyLocalDataMutated, switchWorkspaceDb } from "../../data/db";
import { setDriveAutoSyncEnabled } from "../../data/accountSettings";
import { ConfirmDialogHost, ToastContainer } from "../../components/ui";
import AppShell from "../../components/AppShell";
import PangaHome from "../../pages/PangaHome";
import * as googleAuth from "../googleAuth";
import * as driveSync from "../googleDriveSync";
import {
  formatHonestSyncSummary,
  formatRelativeAge,
  resetDriveSyncRuntime,
  setDriveSyncRuntime,
} from "../syncStatus";
import type { Snapshot } from "../snapshot";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function makeSnapshot(): Snapshot {
  return {
    metadata: {
      version: "1.0",
      exportedAt: "2026-12-01T10:00:00.000Z",
      appName: "Panga",
      dbVersion: 16,
    },
    data: {
      tasks: [],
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

function makeSummary(): driveSync.SnapshotSummary {
  return {
    exportedAt: "2026-12-01T10:00:00.000Z",
    latestRecordAt: 100,
    workspaces: 1,
    tasks: 0,
    taskLists: 0,
    notes: 0,
    links: 0,
    reminders: 0,
    clips: 0,
    thoughts: 0,
    media: 0,
  };
}

let root: Root | null = null;
let host: HTMLElement | null = null;

function mountShellHome() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      <MemoryRouter initialEntries={["/home"]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/home" element={<PangaHome />} />
          </Route>
        </Routes>
        <ConfirmDialogHost />
        <ToastContainer />
      </MemoryRouter>
    );
  });
}

describe("Phase 1C Stage B: sync sooner, startup finish, honest summary", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    resetDriveSyncRuntime();
    await resetGuestSession();
    await switchWorkspaceDb();
    await db.open();
    setDriveAutoSyncEnabled(true);
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });

    vi.spyOn(googleAuth, "initGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "subscribeGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "getGoogleAuthState").mockReturnValue({
      ready: true,
      user: { uid: "u-stageb", email: "stageb@example.com", displayName: "StageB" },
      hasAccessToken: true,
      needsAuth: false,
      signingIn: false,
      error: null,
    });
    vi.spyOn(googleAuth, "getDriveAccessToken").mockResolvedValue("token-stageb");
  });

  afterEach(async () => {
    vi.useRealTimers();
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
    vi.restoreAllMocks();
  });

  it("formats relative backup age and honest waiting count summary", () => {
    const now = Date.parse("2026-12-01T10:10:00.000Z");
    expect(formatRelativeAge("2026-12-01T10:07:00.000Z", now)).toBe("3 min ago");
    expect(
      formatHonestSyncSummary({
        auth: {
          ready: true,
          user: { uid: "u1", email: "a@b.c", displayName: "A" },
          hasAccessToken: true,
          needsAuth: false,
          signingIn: false,
          error: null,
        },
        baseline: {
          uid: "u1",
          fileId: "f1",
          fileName: "panga-backup.json",
          remoteModifiedTime: null,
          lastSyncedAt: "2026-12-01T10:07:00.000Z",
          lastSyncedDigest: "d0",
        },
        waitingChanges: 2,
        nowMs: now,
      })
    ).toBe("Last backed up 3 min ago, 2 changes waiting");
  });

  it("flushes dirty edits immediately on visibilitychange (hidden) and pagehide without waiting 2.2s", async () => {
    vi.useFakeTimers();
    driveSync.saveDriveSyncBaseline({
      uid: "u-stageb",
      fileId: "f1",
      fileName: "panga-backup.json",
      remoteModifiedTime: null,
      lastSyncedAt: new Date(Date.now() - 60_000).toISOString(),
      lastSyncedDigest: "d0",
    });

    const inspectSpy = vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValue({
      status: "local_ahead",
      localSnapshot: makeSnapshot(),
      localSummary: makeSummary(),
      localDigest: "d1",
      remoteFile: { id: "f1", name: "panga-backup.json", modifiedTime: null, size: null },
      remoteSnapshot: makeSnapshot(),
      remoteSummary: makeSummary(),
      remoteDigest: "d0",
      baseline: null,
      checkedAt: new Date().toISOString(),
    });
    const pushSpy = vi.spyOn(driveSync, "pushSnapshotToDrive").mockResolvedValue({
      uid: "u-stageb",
      fileId: "f1",
      fileName: "panga-backup.json",
      remoteModifiedTime: null,
      lastSyncedAt: new Date().toISOString(),
      lastSyncedDigest: "d1",
    });

    mountShellHome();
    // Advance past initial 350ms check (1st inspect + push)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    const baseCalls = pushSpy.mock.calls.length;

    notifyLocalDataMutated();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    expect(inspectSpy.mock.calls.length).toBeGreaterThan(baseCalls);
    expect(pushSpy.mock.calls.length).toBeGreaterThan(baseCalls);

    // Also flush on pagehide
    notifyLocalDataMutated();
    const afterVisCalls = pushSpy.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(pushSpy.mock.calls.length).toBeGreaterThan(afterVisCalls);
  });

  it("shows Finishing your last backup banner on dirty startup, and persistent Sync needs review card on conflict", async () => {
    driveSync.saveDriveSyncBaseline({
      uid: "u-stageb",
      fileId: "f1",
      fileName: "panga-backup.json",
      remoteModifiedTime: null,
      lastSyncedAt: new Date(Date.now() - 180_000).toISOString(),
      lastSyncedDigest: "d0",
    });
    driveSync.markLocalMutation();

    let resolveInspect: ((r: driveSync.DriveSyncReport) => void) | undefined;
    vi.spyOn(driveSync, "inspectDriveSync").mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveInspect = res;
        })
    );

    mountShellHome();
    expect(host!.querySelector('[aria-label="Finishing your last backup"]')?.textContent).toContain(
      "Finishing your last backup"
    );

    await vi.waitFor(() => {
      expect(resolveInspect).toBeTypeOf("function");
    });

    await act(async () => {
      resolveInspect!({
        status: "conflict",
        localSnapshot: makeSnapshot(),
        localSummary: makeSummary(),
        localDigest: "d-local",
        remoteFile: { id: "f1", name: "panga-backup.json", modifiedTime: null, size: null },
        remoteSnapshot: makeSnapshot(),
        remoteSummary: makeSummary(),
        remoteDigest: "d-remote",
        baseline: null,
        checkedAt: new Date().toISOString(),
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // No surprise modal popped up automatically
    expect(host!.querySelector('[aria-label="Resolve conflict between local and Google Drive"]')).toBeNull();
    // Persistent Home conflict card is shown
    const reviewCard = host!.querySelector('[aria-label="Sync needs review"]');
    expect(reviewCard).not.toBeNull();
    expect(reviewCard?.textContent).toContain("Sync needs review");
  });

  it("shows Local only and no Exit badge in Menu when signed out of Supabase (Drive is media only)", async () => {
    driveSync.saveDriveSyncBaseline({
      uid: "u-stageb",
      fileId: "f1",
      fileName: "panga-backup.json",
      remoteModifiedTime: null,
      lastSyncedAt: new Date(Date.now() - 180_000).toISOString(),
      lastSyncedDigest: "d0",
    });
    driveSync.markLocalMutation();
    setDriveSyncRuntime({ reportStatus: "local_ahead" });

    mountShellHome();
    const menuBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Menu"]')!;
    act(() => {
      menuBtn.click();
    });

    const menu = host!.querySelector('[role="menu"][aria-label="App menu"]')!;
    expect(menu.textContent).toContain("Local only");
    expect(menu.querySelector(".pg-exit-badge")).toBeNull();
    expect(menu.querySelector('[role="group"][aria-label="Media"]')?.textContent).toContain(
      "Disconnect Google Drive",
    );
  });
});

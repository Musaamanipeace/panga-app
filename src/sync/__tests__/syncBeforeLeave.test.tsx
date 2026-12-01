import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { resetGuestSession } from "../../auth/session";
import { db, switchWorkspaceDb } from "../../data/db";
import { ConfirmDialogHost, ToastContainer } from "../../components/ui";
import DriveSyncReviewModal from "../../components/DriveSyncReviewModal";
import AppShell from "../../components/AppShell";
import * as googleAuth from "../googleAuth";
import * as driveSync from "../googleDriveSync";
import * as snapshotMod from "../snapshot";
import { resetDriveSyncRuntime, setDriveSyncRuntime } from "../syncStatus";
import {
  DEFAULT_SYNC_BEFORE_LEAVE_TIMEOUT_MS,
  guardUnsyncedOverwrite,
  syncBeforeLeave,
  useGoogleDriveSync,
} from "../useGoogleDriveSync";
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

let latestHook: ReturnType<typeof useGoogleDriveSync> | null = null;
function SignOutHarness() {
  latestHook = useGoogleDriveSync();
  return (
    <>
      <button type="button" onClick={() => void latestHook?.handleSignOut()}>
        Sign out
      </button>
      <DriveSyncReviewModal
        open={latestHook.modalOpen}
        report={latestHook.report}
        busy={latestHook.busy}
        accountEmail={latestHook.auth.user?.email}
        leaveActionLabel={latestHook.leaveActionLabel}
        onLeaveAnyway={latestHook.onLeaveAnyway}
        onMerge={() => void latestHook?.handleMerge()}
        onPushLocal={() => void latestHook?.handlePushLocal()}
        onPullRemote={() => void latestHook?.handlePullRemote()}
        onClose={() => latestHook?.setModalOpen(false)}
      />
      <ConfirmDialogHost />
      <ToastContainer />
    </>
  );
}

let root: Root | null = null;
let host: HTMLElement | null = null;

function mountHarness(ui: React.ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(ui);
  });
}

describe("Phase 1C Stage A: syncBeforeLeave & leave/overwrite guards", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    resetDriveSyncRuntime();
    await resetGuestSession();
    await switchWorkspaceDb();
    await db.open();
    latestHook = null;

    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });

    vi.spyOn(googleAuth, "initGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "subscribeGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "getGoogleAuthState").mockReturnValue({
      ready: true,
      user: { uid: "u-leave", email: "leave@example.com", displayName: "Leave User" },
      hasAccessToken: true,
      needsAuth: false,
      signingIn: false,
      error: null,
    });
    vi.spyOn(googleAuth, "getDriveAccessToken").mockResolvedValue("token-leave");
    vi.spyOn(googleAuth, "googleSignOut").mockResolvedValue();
    vi.spyOn(snapshotMod, "downloadSnapshot").mockResolvedValue(new Blob(["{}"], { type: "application/json" }));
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

  it("syncBeforeLeave returns done, offline, needsAuth, conflict, error, and timeout", async () => {
    // offline
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    expect(await syncBeforeLeave()).toBe("offline");
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });

    // needsAuth
    vi.spyOn(googleAuth, "getDriveAccessToken").mockResolvedValueOnce(null);
    expect(await syncBeforeLeave()).toBe("needsAuth");

    // local_ahead -> done
    const snap = makeSnapshot();
    vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValueOnce({
      status: "local_ahead",
      localSnapshot: snap,
      localSummary: makeSummary(),
      localDigest: "d1",
      remoteFile: { id: "f1", name: "panga-backup.json", modifiedTime: null, size: null },
      remoteSnapshot: snap,
      remoteSummary: makeSummary(),
      remoteDigest: "d0",
      baseline: null,
      checkedAt: new Date().toISOString(),
    });
    const pushSpy = vi.spyOn(driveSync, "pushSnapshotToDrive").mockResolvedValueOnce({
      uid: "u-leave",
      fileId: "f1",
      fileName: "panga-backup.json",
      remoteModifiedTime: null,
      lastSyncedAt: new Date().toISOString(),
      lastSyncedDigest: "d1",
    });
    expect(await syncBeforeLeave()).toBe("done");
    expect(pushSpy).toHaveBeenCalledTimes(1);

    // conflict
    vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValueOnce({
      status: "conflict",
      localSnapshot: snap,
      localSummary: makeSummary(),
      localDigest: "d2",
      remoteFile: { id: "f1", name: "panga-backup.json", modifiedTime: null, size: null },
      remoteSnapshot: snap,
      remoteSummary: makeSummary(),
      remoteDigest: "d3",
      baseline: null,
      checkedAt: new Date().toISOString(),
    });
    expect(await syncBeforeLeave()).toBe("conflict");

    // error
    vi.spyOn(driveSync, "inspectDriveSync").mockRejectedValueOnce(new Error("Boom"));
    expect(await syncBeforeLeave()).toBe("error");

    // timeout with fake timers
    vi.useFakeTimers();
    vi.spyOn(driveSync, "inspectDriveSync").mockImplementationOnce(() => new Promise(() => {}));
    const pending = syncBeforeLeave({ timeoutMs: DEFAULT_SYNC_BEFORE_LEAVE_TIMEOUT_MS });
    await vi.advanceTimersByTimeAsync(DEFAULT_SYNC_BEFORE_LEAVE_TIMEOUT_MS);
    await expect(pending).resolves.toBe("timeout");
  });

  it("handleSignOut waits for sync to finish BEFORE clearing the Google token", async () => {
    const events: string[] = [];
    driveSync.saveDriveSyncBaseline({
      uid: "u-leave",
      fileId: "f1",
      fileName: "panga-backup.json",
      remoteModifiedTime: null,
      lastSyncedAt: new Date(Date.now() - 60_000).toISOString(),
      lastSyncedDigest: "d0",
    });
    driveSync.markLocalMutation();

    let resolvePush!: (b: driveSync.DriveSyncBaseline) => void;
    const snap = makeSnapshot();
    vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValueOnce({
      status: "local_ahead",
      localSnapshot: snap,
      localSummary: makeSummary(),
      localDigest: "d1",
      remoteFile: { id: "f1", name: "panga-backup.json", modifiedTime: null, size: null },
      remoteSnapshot: snap,
      remoteSummary: makeSummary(),
      remoteDigest: "d0",
      baseline: null,
      checkedAt: new Date().toISOString(),
    });
    vi.spyOn(driveSync, "pushSnapshotToDrive").mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolvePush = (b) => {
            events.push("push_done");
            res(b);
          };
        })
    );
    const signOutSpy = vi.spyOn(googleAuth, "googleSignOut").mockImplementation(async () => {
      events.push("sign_out");
    });

    mountHarness(<SignOutHarness />);
    const btn = Array.from(host!.querySelectorAll("button")).find((b) => b.textContent === "Sign out")!;
    act(() => {
      btn.click();
    });

    // Give inspectDriveSync microtask a tick to reach pushSnapshotToDrive
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(signOutSpy).not.toHaveBeenCalled();

    await act(async () => {
      resolvePush({
        uid: "u-leave",
        fileId: "f1",
        fileName: "panga-backup.json",
        remoteModifiedTime: null,
        lastSyncedAt: new Date().toISOString(),
        lastSyncedDigest: "d1",
      });
    });

    expect(events).toEqual(["push_done", "sign_out"]);
  });

  it("handleSignOut shows 3-choice dialog on timeout and keeps token if Stay is chosen", async () => {
    vi.useFakeTimers();
    driveSync.markLocalMutation();
    vi.spyOn(driveSync, "inspectDriveSync").mockImplementationOnce(() => new Promise(() => {}));
    const signOutSpy = vi.spyOn(googleAuth, "googleSignOut");

    mountHarness(<SignOutHarness />);
    const btn = Array.from(host!.querySelectorAll("button")).find((b) => b.textContent === "Sign out")!;

    act(() => {
      btn.click();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_SYNC_BEFORE_LEAVE_TIMEOUT_MS + 50);
    });

    const dialog = host!.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("aren't backed up to Drive yet");
    expect(dialog?.textContent).toContain("Signing out stops syncing until you sign in again");
    expect(signOutSpy).not.toHaveBeenCalled();

    const stayBtn = Array.from(dialog!.querySelectorAll("button")).find((b) => b.textContent === "Stay")!;
    await act(async () => {
      stayBtn.click();
    });
    expect(signOutSpy).not.toHaveBeenCalled();
  });

  it("AppShell Exit guards dirty/offline changes with Download JSON, Exit anyway, and Stay", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    driveSync.markLocalMutation();

    mountHarness(
      <MemoryRouter initialEntries={["/home"]}>
        <Routes>
          <Route path="/" element={<div data-testid="landing-page">Landing</div>} />
          <Route path="/home" element={<AppShell />} />
        </Routes>
        <ConfirmDialogHost />
        <ToastContainer />
      </MemoryRouter>
    );

    const menuBtn = Array.from(host!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Menu"
    ) as HTMLButtonElement;
    act(() => {
      menuBtn.click();
    });
    const exitBtn = Array.from(host!.querySelectorAll('[role="menuitem"]')).find(
      (b) => b.textContent?.trim().startsWith("Exit")
    ) as HTMLButtonElement;
    await act(async () => {
      exitBtn.click();
    });

    const dialog = host!.querySelector('[role="dialog"][aria-label="Changes not backed up to Drive"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Download JSON backup");
    expect(dialog?.textContent).toContain("Exit anyway (kept on this device)");
    expect(dialog?.textContent).toContain("Stay");

    const exitAnyway = Array.from(dialog!.querySelectorAll("button")).find(
      (b) => b.textContent === "Exit anyway (kept on this device)"
    ) as HTMLButtonElement;
    await act(async () => {
      exitAnyway.click();
    });
    expect(host!.querySelector('[data-testid="landing-page"]')).not.toBeNull();
  });

  it("guardUnsyncedOverwrite blocks overwrite until confirmed or downloads JSON first", async () => {
    driveSync.markLocalMutation();
    setDriveSyncRuntime({ reportStatus: "local_ahead" });

    mountHarness(
      <>
        <ConfirmDialogHost />
        <ToastContainer />
      </>
    );

    let promise1!: Promise<boolean>;
    await act(async () => {
      promise1 = guardUnsyncedOverwrite({
        title: "Replace unsynced local data?",
        detail: "Uploading a JSON backup will replace your current local data.",
        proceedLabel: "Upload anyway",
      });
    });

    const dlBtn = Array.from(host!.querySelectorAll('[role="dialog"] button')).find(
      (b) => b.textContent === "Download JSON backup"
    ) as HTMLButtonElement;
    await act(async () => {
      dlBtn.click();
    });
    await expect(promise1).resolves.toBe(false);
    expect(snapshotMod.downloadSnapshot).toHaveBeenCalledTimes(1);

    let promise2!: Promise<boolean>;
    await act(async () => {
      promise2 = guardUnsyncedOverwrite({
        title: "Replace unsynced local data?",
        detail: "Uploading a JSON backup will replace your current local data.",
        proceedLabel: "Upload anyway",
      });
    });
    const proceedBtn = Array.from(host!.querySelectorAll('[role="dialog"] button')).find(
      (b) => b.textContent === "Upload anyway"
    ) as HTMLButtonElement;
    await act(async () => {
      proceedBtn.click();
    });
    await expect(promise2).resolves.toBe(true);
  });
});

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { resetGuestSession } from "../../auth/session";
import { setDriveAutoSyncEnabled } from "../../data/accountSettings";
import { db, switchWorkspaceDb } from "../../data/db";
import { cacheMediaBlob, runBackgroundMediaLane } from "../../data/media";
import * as googleAuth from "../googleAuth";
import * as driveMedia from "../googleDriveMedia";
import * as driveSync from "../googleDriveSync";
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

describe("Stage D: Separate media upload lane and >5MB resumable uploads", () => {
  beforeEach(async () => {
    _resetUserIdleForTests();
    localStorage.clear();
    sessionStorage.clear();
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      get: () => ({ saveData: false }),
    });
    await resetGuestSession();
    await switchWorkspaceDb();
    await db.open();
    setDriveAutoSyncEnabled(true);
    latestHook = null;

    vi.spyOn(googleAuth, "initGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "subscribeGoogleAuth").mockImplementation(() => () => {});
    vi.spyOn(googleAuth, "getGoogleAuthState").mockReturnValue({
      ready: true,
      user: { uid: "u-media", email: "m@example.com", displayName: "Media" },
      hasAccessToken: true,
      needsAuth: false,
      signingIn: false,
      error: null,
    });
    vi.spyOn(googleAuth, "getDriveAccessToken").mockResolvedValue("tok-media");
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

  it("does not delay JSON syncNow push when a 6 MB pending media upload is slow/hanging", async () => {
    driveSync.saveDriveSyncBaseline({
      uid: "u-media",
      fileId: "f-json",
      fileName: "panga-backup.json",
      remoteModifiedTime: "2026-12-15T09:00:00Z",
      lastSyncedAt: "2026-12-15T09:00:00Z",
      lastSyncedDigest: "d-0",
    });
    await db.mediaItems.put({
      id: "m-slow-6mb",
      title: "Big Photo",
      fileName: "big.bin",
      mimeType: "application/octet-stream",
      kind: "image",
      size: 6 * 1024 * 1024,
      durationSeconds: null,
      driveFileId: null,
      driveUrl: null,
      driveRoute: "panga/media/big.bin",
      uploadStatus: "pending",
      uploadError: null,
      tags: [],
      createdAt: 100,
      updatedAt: 100,
      syncStatus: "pending",
    });
    await cacheMediaBlob("m-slow-6mb", new Blob([new Uint8Array(64)], { type: "image/png" }), "image/png");

    // Slow pending media upload that resolves only when released
    let resolveUpload!: (v: driveMedia.UploadedDriveMedia) => void;
    let uploadSettled = false;
    const mediaUploadSpy = vi.spyOn(driveMedia, "uploadMediaFileToDrive").mockImplementation(
      () =>
        new Promise<driveMedia.UploadedDriveMedia>((resolve) => {
          resolveUpload = (v) => {
            uploadSettled = true;
            resolve(v);
          };
        })
    );

    vi.spyOn(driveSync, "inspectDriveSync").mockResolvedValue({
      status: "local_ahead",
      localSnapshot: {
        metadata: { version: "1.0", exportedAt: "2026-12-15T10:00:00Z", appName: "Panga", dbVersion: 19 },
        data: { tasks: [{ id: "t1", title: "Fast text", updatedAt: 100 }] },
      },
      localSummary: { exportedAt: null, latestRecordAt: 100, workspaces: 1, tasks: 1, taskLists: 0, notes: 0, links: 0, reminders: 0, clips: 0, thoughts: 0, media: 1 },
      localDigest: "d-fast",
      remoteFile: { id: "f-json", name: "panga-backup.json", modifiedTime: "2026-12-15T09:00:00Z", size: 50 },
      remoteSnapshot: { metadata: { version: "1.0", exportedAt: "2026-12-15T09:00:00Z", appName: "Panga", dbVersion: 19 }, data: {} },
      remoteSummary: { exportedAt: null, latestRecordAt: 0, workspaces: 1, tasks: 0, taskLists: 0, notes: 0, links: 0, reminders: 0, clips: 0, thoughts: 0, media: 0 },
      remoteDigest: "d-0",
      baseline: null,
      checkedAt: "2026-12-15T10:00:00Z",
    });
    const pushSpy = vi.spyOn(driveSync, "pushSnapshotToDrive").mockResolvedValue({
      uid: "u-media",
      fileId: "f-json",
      fileName: "panga-backup.json",
      remoteModifiedTime: "2026-12-15T10:05:00Z",
      lastSyncedAt: "2026-12-15T10:05:00Z",
      lastSyncedDigest: "d-fast",
    });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<HookHarness />);
    });

    let result: any = null;
    await act(async () => {
      result = await latestHook!.syncNow();
    });

    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(result?.report?.status).toBe("local_ahead");
    expect(uploadSettled).toBe(false);
    await vi.waitFor(() => {
      expect(mediaUploadSpy).toHaveBeenCalled();
    });
    // Settle the background media lane so subsequent tests start cleanly
    await act(async () => {
      resolveUpload({
        driveFileId: "d-slow",
        driveUrl: "https://drive.google.com/file/d/d-slow/view",
        driveRoute: "panga/media/big.bin",
        mimeType: "application/octet-stream",
        size: 6 * 1024 * 1024,
      });
    });
  });

  it("pauses media lane offline and under saveData, then resumes when back online", async () => {
    await db.mediaItems.put({
      id: "m-offline",
      title: "Offline Clip",
      fileName: "clip.png",
      mimeType: "image/png",
      kind: "image",
      size: 1024,
      durationSeconds: null,
      driveFileId: null,
      driveUrl: null,
      driveRoute: "panga/media/clip.png",
      uploadStatus: "pending",
      uploadError: null,
      tags: [],
      createdAt: 100,
      updatedAt: 100,
      syncStatus: "pending",
    });
    await cacheMediaBlob("m-offline", new Blob(["img"], { type: "image/png" }), "image/png");

    const uploadSpy = vi.spyOn(driveMedia, "uploadMediaFileToDrive").mockResolvedValue({
      driveFileId: "dm-1",
      driveUrl: "https://drive.google.com/file/d/dm-1/view",
      driveRoute: "panga/media/clip.png",
      mimeType: "image/png",
      size: 3,
    });

    // Save-Data pauses auto-upload
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      get: () => ({ saveData: true }),
    });
    const saveDataRes = await runBackgroundMediaLane("tok-media");
    expect(saveDataRes.paused).toBe(true);
    expect(uploadSpy).not.toHaveBeenCalled();

    // Offline pauses auto-upload
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      get: () => ({ saveData: false }),
    });
    let online = false;
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
    const offlineRes = await runBackgroundMediaLane("tok-media");
    expect(offlineRes.paused).toBe(true);
    expect(uploadSpy).not.toHaveBeenCalled();

    // Back online resumes and uploads pending item
    online = true;
    const resumed = await runBackgroundMediaLane("tok-media");
    expect(resumed.paused).toBe(false);
    expect(resumed.uploaded).toBe(1);
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    const updated = await db.mediaItems.get("m-offline");
    expect(updated?.uploadStatus).toBe("uploaded");
  });

  it("uses resumable upload for >5 MB blobs and resumes from Drive 308 Range offset after interruption", async () => {
    const size = 5 * 1024 * 1024 + 512 * 1024; // 5.5 MB
    const bigBlob = new Blob([new Uint8Array(size)], { type: "application/octet-stream" });
    const sessionUrl = "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=sess-1";
    const chunkStarts: number[] = [];
    let attempt = 0;

    vi.spyOn(driveSync, "ensureDriveFolder").mockResolvedValue("folder-panga");
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("files?") && u.includes("mimeType") && !u.includes("upload")) {
        return Promise.resolve(
          new Response(JSON.stringify({ files: [{ id: "folder-media" }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (u.includes("uploadType=resumable") && init?.method === "POST") {
        return Promise.resolve(
          new Response(null, {
            status: 200,
            headers: { Location: sessionUrl },
          })
        );
      }
      if (u === sessionUrl && init?.method === "PUT") {
        const cr = (init.headers as Record<string, string>)["Content-Range"] || "";
        if (cr.startsWith("bytes */")) {
          // Resume probe says first 1 MB already received
          return Promise.resolve(
            new Response(null, {
              status: 308,
              headers: { Range: "bytes=0-1048575" },
            })
          );
        }
        const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(cr);
        const start = Number(m?.[1] ?? 0);
        const end = Number(m?.[2] ?? 0);
        const total = Number(m?.[3] ?? size);
        chunkStarts.push(start);
        attempt += 1;
        // Drop connection right after acknowledging first 1 MB chunk
        if (attempt === 2) {
          return Promise.reject(new Error("Network dropped"));
        }
        if (end + 1 >= total) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ id: "drive-big-1", name: "large.bin", size: String(total) }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            )
          );
        }
        return Promise.resolve(
          new Response(null, {
            status: 308,
            headers: { Range: `bytes=0-${end}` },
          })
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    // First attempt drops on chunk 2 after persisting offset 1048576
    await expect(
      driveMedia.uploadMediaFileToDrive("tok-media", bigBlob, "large.bin", "application/octet-stream", {
        resumeKey: "item-big-1",
      })
    ).rejects.toThrow("Network dropped");

    // Second attempt resumes directly from 1048576 instead of byte 0
    chunkStarts.length = 0;
    const uploaded = await driveMedia.uploadMediaFileToDrive(
      "tok-media",
      bigBlob,
      "large.bin",
      "application/octet-stream",
      { resumeKey: "item-big-1" }
    );

    expect(uploaded.driveFileId).toBe("drive-big-1");
    expect(chunkStarts[0]).toBe(1048576);
    expect(chunkStarts).not.toContain(0);
  });
});

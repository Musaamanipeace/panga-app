import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetGuestSession } from "../../auth/session";
import { db, exportDbState, runInWorkspaceDb, switchWorkspaceDb } from "../db";
import { createWorkspace } from "../workspaces";
import { exportSnapshot } from "../../sync/snapshot";
import {
  cacheMediaBlob,
  createMediaFromFile,
  getCachedMediaBlob,
  inferMediaKind,
  listMediaItems,
  loadMediaPreviewBlob,
  MAX_CACHED_MEDIA_BLOBS,
  pruneMediaBlobCache,
  pruneMediaBlobCacheInDb,
  readTextBlobPreview,
  uploadMediaItemToDrive,
} from "../media";

describe("media routes, Drive upload/hydration & LRU cache", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await resetGuestSession();
    await switchWorkspaceDb();
    await db.open();
    await db.mediaItems.clear();
    await db.mediaBlobs.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("infers image, audio, and text kinds accurately and rejects unsupported binary files", async () => {
    expect(inferMediaKind({ type: "image/webp", name: "photo.webp" })).toBe("image");
    expect(inferMediaKind({ type: "", name: "voice-memo.mp3" })).toBe("audio");
    expect(inferMediaKind({ type: "text/plain", name: "readme.txt" })).toBe("text");
    expect(inferMediaKind({ type: "", name: "notes.md" })).toBe("text");
    expect(inferMediaKind({ type: "application/octet-stream", name: "deploy.sh" })).toBe("text");
    expect(inferMediaKind({ type: "text/html", name: "page.html" })).toBe("text");
    expect(inferMediaKind({ type: "", name: "sheet.csv" })).toBe("text");
    expect(inferMediaKind({ type: "", name: ".env.local" })).toBe("text");
    expect(inferMediaKind({ type: "application/octet-stream", name: "installer.exe" })).toBeNull();

    await expect(
      createMediaFromFile(new File([new Uint8Array([0x4d, 0x5a])], "installer.exe", { type: "application/octet-stream" }))
    ).rejects.toThrow("Unsupported file type");

    const mdItem = await createMediaFromFile(new File(["# Title\nBody"], "notes.md", { type: "" }));
    expect(mdItem.kind).toBe("text");
    expect(mdItem.mimeType).toBe("text/markdown");
    expect(mdItem.driveRoute).toBe("panga/media/notes.md");

    const shItem = await createMediaFromFile(new File(["#!/bin/sh\necho hi"], "deploy.sh", { type: "" }));
    expect(shItem.kind).toBe("text");
    expect(shItem.mimeType).toBe("application/x-sh");

    const blob = await getCachedMediaBlob(shItem.id);
    expect(blob).not.toBeNull();
    const preview = await readTextBlobPreview(blob!, 8);
    expect(preview).toEqual({ text: "#!/bin/s", truncated: true });
  });

  it("stores only lightweight metadata & Drive route in JSON snapshots while caching binary preview locally", async () => {
    const file = new File([new Uint8Array([137, 80, 78, 71])], "sketch.png", { type: "image/png" });
    const item = await createMediaFromFile(file, { title: "Sketch" });

    expect(item.driveRoute).toBe("panga/media/sketch.png");
    expect(item.uploadStatus).toBe("pending");
    expect(await db.mediaBlobs.get(item.id)).toBeDefined();

    const dbExport = await exportDbState();
    expect(dbExport.mediaItems).toHaveLength(1);
    expect(dbExport.mediaItems[0].driveRoute).toBe("panga/media/sketch.png");
    expect(dbExport.mediaBlobs).toBeUndefined();

    const snap = await exportSnapshot();
    expect(snap.data.mediaItems).toHaveLength(1);
    expect(snap.data.mediaBlobs).toBeUndefined();
    const jsonString = JSON.stringify(snap);
    expect(jsonString).toContain("panga/media/sketch.png");
  });

  it("uploads media multipart to Google Drive, updates route metadata, and re-hydrates cleared preview cache from Drive", async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4])], "clip.ogg", { type: "audio/ogg" });
    const created = await createMediaFromFile(file);

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("files?") && url.includes("name+%3D+%27panga%27")) {
        return new Response(JSON.stringify({ files: [{ id: "root-folder-1" }] }), { status: 200 });
      }
      if (url.includes("files?") && url.includes("name+%3D+%27media%27")) {
        return new Response(JSON.stringify({ files: [{ id: "media-folder-1" }] }), { status: 200 });
      }
      if (url.includes("upload/drive/v3/files") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            id: "drive-media-99",
            name: "clip.ogg",
            webViewLink: "https://drive.google.com/file/d/drive-media-99/view",
            mimeType: "audio/ogg",
            size: "4",
          }),
          { status: 200 }
        );
      }
      if (url.includes("/files/drive-media-99?alt=media")) {
        return new Response("downloaded-audio", {
          status: 200,
          headers: { "Content-Type": "audio/ogg" },
        });
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const uploaded = await uploadMediaItemToDrive(created.id, "mock-drive-token");
    expect(uploaded).not.toBeNull();
    expect(uploaded!.uploadStatus).toBe("uploaded");
    expect(uploaded!.driveFileId).toBe("drive-media-99");
    expect(uploaded!.driveUrl).toBe("https://drive.google.com/file/d/drive-media-99/view");
    expect(uploaded!.driveRoute).toBe("panga/media/clip.ogg");

    // Evict local cached preview blob, then hydrate cleanly from Drive
    await db.mediaBlobs.delete(created.id);
    const list = await listMediaItems();
    const hydrated = await loadMediaPreviewBlob(list[0], "mock-drive-token");
    expect(hydrated).not.toBeNull();
    expect(hydrated!.source).toBe("drive");
    expect(await db.mediaBlobs.get(created.id)).toBeDefined();
  });

  it("evicts oldest cached media blobs when count exceeds MAX_CACHED_MEDIA_BLOBS", async () => {
    const totalToInsert = MAX_CACHED_MEDIA_BLOBS + 5;
    for (let i = 0; i < totalToInsert; i++) {
      await cacheMediaBlob(`blob-${i}`, new Blob(["x"], { type: "image/png" }), "image/png");
    }
    await pruneMediaBlobCache();
    const count = await db.mediaBlobs.count();
    expect(count).toBe(MAX_CACHED_MEDIA_BLOBS);
  });

  it("never evicts pending or error media blobs while still evicting old uploaded items across workspaces", async () => {
    const uploadedIds: string[] = [];
    const pendingIds: string[] = [];
    const baseTime = Date.now() - 100_000;

    for (let i = 0; i < 4; i++) {
      const id = `uploaded-${i}`;
      uploadedIds.push(id);
      await db.mediaItems.put({
        id,
        title: id,
        fileName: `${id}.png`,
        mimeType: "image/png",
        kind: "image",
        size: 10,
        durationSeconds: null,
        driveFileId: `drive-${i}`,
        driveUrl: `https://drive.google.com/file/d/drive-${i}/view`,
        driveRoute: `panga/media/${id}.png`,
        uploadStatus: "uploaded",
        uploadError: null,
        tags: [],
        createdAt: baseTime + i,
        updatedAt: baseTime + i,
        syncStatus: "synced",
      });
      await db.mediaBlobs.put({
        id,
        mimeType: "image/png",
        size: 10,
        blob: new Blob(["u"], { type: "image/png" }),
        updatedAt: baseTime + i,
      });
    }

    for (let i = 0; i < MAX_CACHED_MEDIA_BLOBS + 1; i++) {
      const id = `pending-${i}`;
      pendingIds.push(id);
      await db.mediaItems.put({
        id,
        title: id,
        fileName: `${id}.png`,
        mimeType: "image/png",
        kind: "image",
        size: 10,
        durationSeconds: null,
        driveFileId: null,
        driveUrl: null,
        driveRoute: `panga/media/${id}.png`,
        uploadStatus: i === 0 ? "error" : "pending",
        uploadError: i === 0 ? "Network down" : null,
        tags: [],
        createdAt: baseTime + 100 + i,
        updatedAt: baseTime + 100 + i,
        syncStatus: "pending",
      });
      await db.mediaBlobs.put({
        id,
        mimeType: "image/png",
        size: 10,
        blob: new Blob(["p"], { type: "image/png" }),
        updatedAt: baseTime + 100 + i,
      });
    }

    await pruneMediaBlobCache();

    // All 41 pending/error blobs survive, while all 4 old uploaded blobs are evicted.
    for (const id of pendingIds) {
      expect(await db.mediaBlobs.get(id)).toBeDefined();
    }
    for (const id of uploadedIds) {
      expect(await db.mediaBlobs.get(id)).toBeUndefined();
    }

    // Apply the exact same protection in other workspace DBs.
    const ws = await createWorkspace("Media Archive");
    await runInWorkspaceDb(
      ws.id,
      async (conn) => {
        await conn.mediaItems.put({
          id: "ws-uploaded-old",
          title: "Old uploaded",
          fileName: "old.png",
          mimeType: "image/png",
          kind: "image",
          size: 10,
          durationSeconds: null,
          driveFileId: "drive-old",
          driveUrl: null,
          driveRoute: "panga/media/old.png",
          uploadStatus: "uploaded",
          uploadError: null,
          tags: [],
          createdAt: baseTime,
          updatedAt: baseTime,
          syncStatus: "synced",
        });
        await conn.mediaBlobs.put({
          id: "ws-uploaded-old",
          mimeType: "image/png",
          size: 10,
          blob: new Blob(["old"], { type: "image/png" }),
          updatedAt: baseTime,
        });
        for (let i = 0; i < MAX_CACHED_MEDIA_BLOBS + 1; i++) {
          const id = `ws-pending-${i}`;
          await conn.mediaItems.put({
            id,
            title: id,
            fileName: `${id}.png`,
            mimeType: "image/png",
            kind: "image",
            size: 10,
            durationSeconds: null,
            driveFileId: null,
            driveUrl: null,
            driveRoute: `panga/media/${id}.png`,
            uploadStatus: "pending",
            uploadError: null,
            tags: [],
            createdAt: baseTime + 10 + i,
            updatedAt: baseTime + 10 + i,
            syncStatus: "pending",
          });
          await conn.mediaBlobs.put({
            id,
            mimeType: "image/png",
            size: 10,
            blob: new Blob(["p"], { type: "image/png" }),
            updatedAt: baseTime + 10 + i,
          });
        }
        await pruneMediaBlobCacheInDb(conn);
        expect(await conn.mediaBlobs.get("ws-uploaded-old")).toBeUndefined();
        for (let i = 0; i < MAX_CACHED_MEDIA_BLOBS + 1; i++) {
          expect(await conn.mediaBlobs.get(`ws-pending-${i}`)).toBeDefined();
        }
      },
      { ensureExists: true }
    );
  });

  it("supports mobile HEIC/3GPP media types and recovers from IndexedDB DataCloneError using Uint8Array bytes", async () => {
    expect(inferMediaKind({ type: "image/heic", name: "IMG_1024.HEIC" })).toBe("image");
    expect(inferMediaKind({ type: "", name: "camera-roll.heif" })).toBe("image");
    expect(inferMediaKind({ type: "audio/mp4", name: "Voice 001.m4a" })).toBe("audio");
    expect(inferMediaKind({ type: "", name: "memo.3gp" })).toBe("audio");

    const putSpy = vi
      .spyOn(db.mediaBlobs, "put")
      .mockRejectedValueOnce(new DOMException("The object could not be cloned.", "DataCloneError"));

    const bytes = new Uint8Array([10, 20, 30, 40]);
    const file = new File([bytes], "photo.heic", { type: "image/heic" });
    const item = await createMediaFromFile(file);

    expect(putSpy).toHaveBeenCalled();
    const cachedRow = await db.mediaBlobs.get(item.id);
    expect(cachedRow).toBeDefined();
    expect(cachedRow!.bytes).toBeDefined();
    const restored = await getCachedMediaBlob(item.id);
    expect(restored).not.toBeNull();
    expect(restored!.size).toBe(4);
  });
});

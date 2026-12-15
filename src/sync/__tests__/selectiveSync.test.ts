// src/sync/__tests__/selectiveSync.test.ts
// Acceptance tests for Phase 5a (Drive versions & exports browser) and
// Phase 5b (selection-aware push, workspace leave-out, modifiedTime abort guard, and Drive-only media).

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearAllLocalData,
  db,
  exportWorkspaceDbState,
  importWorkspaceDbState,
} from "../../data/db";
import { createWorkspace, switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, listWorkspaces } from "../../data/workspaceState";
import {
  clearAllTombstones,
  getTombstones,
  recordTombstone,
} from "../../data/historyCore";
import {
  exportSnapshot,
  SNAPSHOT_VERSION,
  type Snapshot,
} from "../snapshot";
import {
  mergeSnapshots,
  pushSnapshotToDrive,
  pullSnapshotFromDrive,
} from "../googleDriveSync";
import {
  downloadDriveExportFile,
  listDriveBackupRevisions,
  listDriveExports,
  pinDriveRevision,
  restoreWorkspacesFromRevision,
} from "../driveRevisions";
import {
  clearSyncSelection,
  DriveRemoteChangedError,
  getSyncSelection,
  removeWorkspaceFromThisDeviceOnly,
  setMediaKeepOnDriveOnly,
} from "../selection";
import {
  cacheMediaBlob,
  getCachedMediaBlob,
  loadMediaPreviewBlob,
  MediaOfflineDriveOnlyError,
} from "../../data/media";

function makeSnapshotWithWorkspaces(
  wsItems: Array<{ id: string; name: string; tasks: Array<{ id: string; title: string; updatedAt: number }> }>,
  tombstones?: Record<string, number>
): Snapshot {
  const items = wsItems.map((w) => ({
    id: w.id,
    name: w.name,
    data: {
      tasks: w.tasks.map((t) => ({
        id: t.id,
        taskListId: "tl-1",
        title: t.title,
        status: "todo",
        priority: "medium",
        createdAt: t.updatedAt,
        updatedAt: t.updatedAt,
        syncStatus: "synced",
      })),
    },
  }));
  return {
    metadata: {
      version: SNAPSHOT_VERSION,
      exportedAt: "2026-12-15T10:00:00.000Z",
      appName: "Panga",
      dbVersion: db.verno,
    },
    data: items[0].data,
    workspaces: {
      activeId: items[0].id,
      items,
    },
    ...(tombstones ? { tombstones } : {}),
  };
}

describe("Selective sync — Phase 5a (Drive versions & exports) & Phase 5b (selection-aware push & media)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    localStorage.clear();
    clearSyncSelection();
    clearAllTombstones();
    await clearAllLocalData();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    Object.defineProperty(navigator, "onLine", {
      value: true,
      configurable: true,
    });
  });

  it("lists revisions with exact Drive v3 fields, pins with keepForever, and lists/downloads panga/exports", async () => {
    const requests: Array<{ url: string; method: string; body?: string }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const decodedUrl = decodeURIComponent(url.replace(/\+/g, " "));
      const method = init?.method || "GET";
      requests.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });

      if (url.includes("/revisions?") && method === "GET") {
        return new Response(
          JSON.stringify({
            revisions: [
              { id: "rev-1", modifiedTime: "2026-12-10T08:00:00.000Z", size: "1200", keepForever: false },
              { id: "rev-2", modifiedTime: "2026-12-14T18:00:00.000Z", size: "1450", keepForever: true },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/revisions/rev-1") && method === "PATCH") {
        return new Response(
          JSON.stringify({
            id: "rev-1",
            modifiedTime: "2026-12-10T08:00:00.000Z",
            size: "1200",
            keepForever: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (decodedUrl.includes("name = 'panga'")) {
        return new Response(JSON.stringify({ files: [{ id: "folder-root", name: "panga" }] }), { status: 200 });
      }
      if (decodedUrl.includes("name = 'exports'")) {
        return new Response(JSON.stringify({ files: [{ id: "folder-exports", name: "exports" }] }), { status: 200 });
      }
      if (decodedUrl.includes("'folder-exports' in parents")) {
        return new Response(
          JSON.stringify({
            files: [
              {
                id: "exp-1",
                name: "notes-summary.md",
                mimeType: "text/markdown",
                modifiedTime: "2026-12-14T12:00:00.000Z",
                size: "512",
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/files/exp-1?alt=media")) {
        return new Response("# Exported Note\nHello", {
          status: 200,
          headers: { "Content-Type": "text/markdown" },
        });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const revs = await listDriveBackupRevisions("tok", "file-backup-1");
    expect(revs.map((r) => r.id)).toEqual(["rev-2", "rev-1"]);
    expect(requests[0].url).toContain(
      "fields=revisions%28id%2CmodifiedTime%2Csize%2CkeepForever%29"
    );

    const pinned = await pinDriveRevision("tok", "file-backup-1", "rev-1", true);
    expect(pinned.keepForever).toBe(true);
    const patchReq = requests.find((r) => r.method === "PATCH");
    expect(patchReq?.body).toBe(JSON.stringify({ keepForever: true }));

    const exportsList = await listDriveExports("tok");
    expect(exportsList).toHaveLength(1);
    expect(exportsList[0].name).toBe("notes-summary.md");

    const blob = await downloadDriveExportFile("tok", "exp-1");
    expect(await blob.text()).toContain("# Exported Note");
  });

  it("restoring one workspace with replace clears its tombstones and survives the next mergeSnapshots", async () => {
    const wsWork = await createWorkspace("Work");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    // Put a task in Main that must remain untouched
    await importWorkspaceDbState(
      DEFAULT_WORKSPACE_ID,
      {
        tasks: [
          {
            id: "main-task-1",
            taskListId: "tl-main",
            title: "Keep Main untouched",
            status: "todo",
            priority: "medium",
            createdAt: 1000,
            updatedAt: 5000,
            syncStatus: "pending",
          },
        ],
      },
      { includeSecrets: true }
    );

    // Record a recent deletion tombstone for an older Work task ("work-task-old")
    const deletedAt = Date.now();
    recordTombstone("workspace", wsWork.id, "tasks", "work-task-old", deletedAt);
    expect(getTombstones()[`workspace:${wsWork.id}:tasks:work-task-old`]).toBe(deletedAt);

    // Older Drive revision contains "work-task-old" in Work and a stale version of Main
    const olderRevision = makeSnapshotWithWorkspaces([
      { id: DEFAULT_WORKSPACE_ID, name: "Main", tasks: [{ id: "main-stale", title: "Old Main", updatedAt: 100 }] },
      { id: wsWork.id, name: "Work", tasks: [{ id: "work-task-old", title: "Restored from Tuesday", updatedAt: 2000 }] },
    ]);

    await restoreWorkspacesFromRevision(olderRevision, {
      workspaceIds: [wsWork.id],
      mode: "replace",
    });

    // Main was NOT replaced
    const mainData = await exportWorkspaceDbState(DEFAULT_WORKSPACE_ID, { includeSecrets: true });
    expect((mainData.tasks as Array<{ id: string }>).map((t) => t.id)).toEqual(["main-task-1"]);

    // Work WAS replaced and its tombstones were cleared
    const workData = await exportWorkspaceDbState(wsWork.id, { includeSecrets: true });
    expect((workData.tasks as Array<{ id: string }>).map((t) => t.id)).toEqual(["work-task-old"]);
    expect(getTombstones()[`workspace:${wsWork.id}:tasks:work-task-old`]).toBeUndefined();

    // Subsequent mergeSnapshots with a remote snapshot that lacks the restored task MUST keep it!
    const localAfterRestore = await exportSnapshot();
    const remoteCurrent = makeSnapshotWithWorkspaces([
      { id: DEFAULT_WORKSPACE_ID, name: "Main", tasks: [{ id: "main-task-1", title: "Keep Main untouched", updatedAt: 5000 }] },
      { id: wsWork.id, name: "Work", tasks: [] },
    ]);
    const merged = mergeSnapshots(localAfterRestore, remoteCurrent);
    const mergedWork = merged.workspaces?.items.find((w) => w.id === wsWork.id);
    expect((mergedWork?.data.tasks as Array<{ id: string }>).map((t) => t.id)).toContain(
      "work-task-old"
    );
  });

  it("Device 1 leaves out Workspace B and pushes: Drive still keeps Workspace B unchanged for Device 2", async () => {
    const wsB = await createWorkspace("Archive B");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    const driveInitial = makeSnapshotWithWorkspaces([
      { id: DEFAULT_WORKSPACE_ID, name: "Main", tasks: [{ id: "t-main-1", title: "Initial Main", updatedAt: 1000 }] },
      { id: wsB.id, name: "Archive B", tasks: [{ id: "t-b-secret", title: "Keep on Drive", updatedAt: 2000 }] },
    ]);

    // Device 1 removes Workspace B from THIS device only (no tombstones recorded!)
    await removeWorkspaceFromThisDeviceOnly(wsB.id);
    expect(listWorkspaces().some((w) => w.id === wsB.id)).toBe(false);
    expect(getSyncSelection().excludedWorkspaceIds).toContain(wsB.id);
    expect(Object.keys(getTombstones())).toHaveLength(0);

    // Device 1 updates Main locally
    await importWorkspaceDbState(
      DEFAULT_WORKSPACE_ID,
      {
        tasks: [
          {
            id: "t-main-2",
            taskListId: "tl-1",
            title: "Edited on Device 1",
            status: "todo",
            priority: "medium",
            createdAt: 3000,
            updatedAt: 3000,
            syncStatus: "pending",
          },
        ],
      },
      { includeSecrets: true }
    );

    let uploadedJson = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || "GET";
      if (url.includes("/files/file-1?fields=id,name,modifiedTime")) {
        return new Response(
          JSON.stringify({ id: "file-1", name: "panga-backup.json", modifiedTime: "2026-12-15T01:00:00.000Z" }),
          { status: 200 }
        );
      }
      if (url.includes("/files/file-1?alt=media")) {
        return new Response(JSON.stringify(driveInitial), { status: 200 });
      }
      if (url.includes("/upload/drive/v3/files/file-1") && method === "PATCH") {
        const body = String(init?.body ?? "");
        // Extract JSON snapshot part from multipart body
        const parts = body.split("\r\n\r\n");
        uploadedJson = parts[2]?.split("\r\n--")[0] ?? "";
        return new Response(
          JSON.stringify({ id: "file-1", name: "panga-backup.json", modifiedTime: "2026-12-15T02:00:00.000Z" }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const device1Snap = await exportSnapshot();
    await pushSnapshotToDrive("tok", {
      uid: "u1",
      fileId: "file-1",
      snapshot: device1Snap,
      expectedRemoteModifiedTime: "2026-12-15T01:00:00.000Z",
    });

    const uploadedSnap = JSON.parse(uploadedJson) as Snapshot;
    const uploadedMain = uploadedSnap.workspaces?.items.find((w) => w.id === DEFAULT_WORKSPACE_ID);
    const uploadedWsB = uploadedSnap.workspaces?.items.find((w) => w.id === wsB.id);

    expect((uploadedMain?.data.tasks as Array<{ id: string }>).map((t) => t.id)).toEqual(["t-main-2"]);
    // Workspace B is preserved byte-for-byte unchanged on Drive!
    expect(uploadedWsB).toEqual(driveInitial.workspaces!.items[1]);

    // Device 2 (fresh selection) pulls from Drive and gets both Main and Workspace B cleanly
    clearSyncSelection();
    await pullSnapshotFromDrive({
      uid: "u1",
      remoteFile: { id: "file-1", name: "panga-backup.json", modifiedTime: "2026-12-15T02:00:00.000Z", size: 2048 },
      remoteSnapshot: uploadedSnap,
    });
    expect(listWorkspaces().some((w) => w.id === wsB.id)).toBe(true);
    const wsBOnDevice2 = await exportWorkspaceDbState(wsB.id, { includeSecrets: true });
    expect((wsBOnDevice2.tasks as Array<{ id: string }>).map((t) => t.id)).toEqual(["t-b-secret"]);
  });

  it("aborts selective push with DriveRemoteChangedError and zero uploads if remote modifiedTime changed", async () => {
    const wsB = await createWorkspace("Other");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    await removeWorkspaceFromThisDeviceOnly(wsB.id);

    const driveInitial = makeSnapshotWithWorkspaces([
      { id: DEFAULT_WORKSPACE_ID, name: "Main", tasks: [] },
      { id: wsB.id, name: "Other", tasks: [] },
    ]);

    let uploadCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || "GET";
      if (url.includes("/files/file-1?fields=id,name,modifiedTime")) {
        // Remote changed to a newer timestamp between download and upload!
        return new Response(
          JSON.stringify({ id: "file-1", name: "panga-backup.json", modifiedTime: "2026-12-15T09:99:00.000Z" }),
          { status: 200 }
        );
      }
      if (url.includes("/files/file-1?alt=media")) {
        return new Response(JSON.stringify(driveInitial), { status: 200 });
      }
      if (method === "PATCH" || method === "POST") {
        uploadCalls++;
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const snap = await exportSnapshot();
    await expect(
      pushSnapshotToDrive("tok", {
        uid: "u1",
        fileId: "file-1",
        snapshot: snap,
        expectedRemoteModifiedTime: "2026-12-15T01:00:00.000Z",
      })
    ).rejects.toBeInstanceOf(DriveRemoteChangedError);

    expect(uploadCalls).toBe(0);
  });

  it("Keep-on-Drive-only deletes local mediaBlobs cache while preserving mediaItems route and shows clear offline error", async () => {
    if (!db.isOpen()) await db.open();
    const mediaItem = {
      id: "media-drive-only-1",
      title: "Receipt scan",
      fileName: "receipt.png",
      mimeType: "image/png",
      kind: "image" as const,
      size: 16,
      durationSeconds: null,
      driveFileId: "drive-file-99",
      driveUrl: "https://drive.google.com/file/d/drive-file-99/view",
      driveRoute: "panga/media/receipt.png",
      uploadStatus: "uploaded" as const,
      uploadError: null,
      tags: [],
      createdAt: 1000,
      updatedAt: 1000,
      syncStatus: "synced" as const,
    };
    await db.mediaItems.put(mediaItem);
    await cacheMediaBlob(mediaItem.id, new Blob(["png-bytes"], { type: "image/png" }), "image/png");
    expect(await getCachedMediaBlob(mediaItem.id)).not.toBeNull();

    const res = await setMediaKeepOnDriveOnly(mediaItem.id, true);
    expect(res.ok).toBe(true);

    // Local blob evicted, route preserved
    expect(await getCachedMediaBlob(mediaItem.id)).toBeNull();
    expect(await db.mediaItems.get(mediaItem.id)).toBeDefined();

    // Opening while offline fails with clear message
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    await expect(loadMediaPreviewBlob(mediaItem, null)).rejects.toBeInstanceOf(
      MediaOfflineDriveOnlyError
    );
  });
});

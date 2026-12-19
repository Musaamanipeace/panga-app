// src/components/__tests__/SyncChooserSheet.test.tsx
// Component tests for DriveSyncReviewModal's "Choose what to sync…" trigger and SyncChooserSheet tabs.

import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DriveSyncReviewModal from "../DriveSyncReviewModal";
import SyncChooserSheet from "../SyncChooserSheet";
import { clearAllLocalData, db } from "../../data/db";
import { DEFAULT_WORKSPACE_ID } from "../../data/workspaceState";
import { SNAPSHOT_VERSION, type Snapshot } from "../../sync/snapshot";
import type { DriveSyncReport } from "../../sync/googleDriveSync";
import { clearSyncSelection, setWorkspaceExcluded } from "../../sync/selection";
import * as googleAuth from "../../sync/googleAuth";

const SAMPLE_REMOTE_SNAPSHOT: Snapshot = {
  metadata: {
    version: SNAPSHOT_VERSION,
    exportedAt: "2026-12-15T10:00:00.000Z",
    appName: "Panga",
    dbVersion: db.verno,
  },
  data: { tasks: [] },
  workspaces: {
    activeId: DEFAULT_WORKSPACE_ID,
    items: [
      { id: DEFAULT_WORKSPACE_ID, name: "Main", data: { tasks: [] } },
      {
        id: "ws-side",
        name: "Side Project",
        data: {
          tasks: [
            {
              id: "t1",
              taskListId: "tl1",
              title: "Ship Phase 5",
              status: "todo",
              priority: "medium",
              createdAt: 1000,
              updatedAt: 1000,
            },
          ],
        },
      },
    ],
  },
};

const SAMPLE_REPORT: DriveSyncReport = {
  status: "in_sync",
  localSnapshot: SAMPLE_REMOTE_SNAPSHOT,
  remoteSnapshot: SAMPLE_REMOTE_SNAPSHOT,
  localDigest: "digest-1",
  remoteDigest: "digest-1",
  checkedAt: "2026-12-15T10:00:00.000Z",
  remoteFile: {
    id: "file-backup-1",
    name: "panga-backup.json",
    modifiedTime: "2026-12-15T10:00:00.000Z",
    size: 2048,
  },
  baseline: null,
  localSummary: {
    exportedAt: "2026-12-15T10:00:00.000Z",
    latestRecordAt: 1700000000000,
    workspaces: 2,
    taskLists: 0,
    lists: 0,
    tasks: 1,
    notes: 0,
    links: 0,
    reminders: 0,
    clips: 0,
    thoughts: 0,
    media: 0,
  },
  remoteSummary: {
    exportedAt: "2026-12-15T10:00:00.000Z",
    latestRecordAt: 1700000000000,
    workspaces: 2,
    taskLists: 0,
    lists: 0,
    tasks: 1,
    notes: 0,
    links: 0,
    reminders: 0,
    clips: 0,
    thoughts: 0,
    media: 0,
  },
};

describe("SyncChooserSheet & DriveSyncReviewModal entry", () => {
  let host: HTMLDivElement;
  let root: Root;
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    localStorage.clear();
    clearSyncSelection();
    await clearAllLocalData();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("renders a single Choose what to sync… button without Overwrite Drive with local when a remote backup exists", async () => {
    const onOpenChooser = vi.fn();
    await act(async () => {
      root.render(
        <DriveSyncReviewModal
          open={true}
          report={{ ...SAMPLE_REPORT, status: "conflict" }}
          busy={false}
          onMerge={() => {}}
          onPushLocal={() => {}}
          onPullRemote={() => {}}
          onOpenChooser={onOpenChooser}
          onClose={() => {}}
        />
      );
    });

    expect(host.textContent).not.toContain("Overwrite Drive with local");
    expect(host.textContent).not.toContain("Save backup to Drive");
    expect(host.textContent).toContain("Merge both & sync");
    expect(host.textContent).toContain("Restore Drive to device");

    const chooserBtns = host.querySelectorAll<HTMLButtonElement>(
      "[data-testid='drive-choose-what-to-sync-btn']"
    );
    expect(chooserBtns).toHaveLength(1);
    expect(chooserBtns[0].textContent).toContain("Choose what to sync");

    await act(async () => {
      chooserBtns[0].click();
    });
    expect(onOpenChooser).toHaveBeenCalledTimes(1);
  });

  it("renders Save backup to Drive only when no remote Drive backup exists", async () => {
    const onPushLocal = vi.fn();
    await act(async () => {
      root.render(
        <DriveSyncReviewModal
          open={true}
          report={{
            ...SAMPLE_REPORT,
            status: "no_remote",
            remoteFile: null,
            remoteSnapshot: null,
            remoteSummary: null,
            remoteDigest: null,
          }}
          busy={false}
          onMerge={() => {}}
          onPushLocal={onPushLocal}
          onPullRemote={() => {}}
          onOpenChooser={() => {}}
          onClose={() => {}}
        />
      );
    });

    expect(host.textContent).not.toContain("Overwrite Drive with local");
    expect(host.textContent).not.toContain("Merge both & sync");
    expect(host.textContent).not.toContain("Restore Drive to device");

    const saveBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Save backup to Drive"
    );
    expect(saveBtn).toBeDefined();
    await act(async () => {
      saveBtn!.click();
    });
    expect(onPushLocal).toHaveBeenCalledTimes(1);
  });

  it("switches across Workspaces, Media, Exports, and Versions tabs and previews a Drive revision", async () => {
    setWorkspaceExcluded("ws-side", true);
    vi.spyOn(googleAuth, "getDriveAccessToken").mockResolvedValue("tok");
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const decodedUrl = decodeURIComponent(url.replace(/\+/g, " "));
      if (url.includes("/revisions?")) {
        return new Response(
          JSON.stringify({
            revisions: [
              { id: "rev-old", modifiedTime: "2026-12-12T09:00:00.000Z", size: "980", keepForever: false },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/revisions/rev-old?alt=media")) {
        return new Response(JSON.stringify(SAMPLE_REMOTE_SNAPSHOT), { status: 200 });
      }
      if (decodedUrl.includes("name = 'panga'")) {
        return new Response(JSON.stringify({ files: [{ id: "f-root" }] }), { status: 200 });
      }
      if (decodedUrl.includes("name = 'exports'")) {
        return new Response(JSON.stringify({ files: [{ id: "f-exp" }] }), { status: 200 });
      }
      if (decodedUrl.includes("'f-exp' in parents")) {
        return new Response(
          JSON.stringify({
            files: [
              { id: "e1", name: "journal.md", mimeType: "text/markdown", modifiedTime: "2026-12-14T10:00:00.000Z", size: "220" },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const onClose = vi.fn();
    await act(async () => {
      root.render(
        <SyncChooserSheet open={true} report={SAMPLE_REPORT} onClose={onClose} />
      );
    });

    // Workspaces tab shows "Stays on Drive, not on this device" for excluded workspace
    const wsPanel = document.body.querySelector("[data-testid='sync-chooser-workspaces']");
    expect(wsPanel?.textContent).toContain("Side Project");
    expect(wsPanel?.textContent).toContain("Stays on Drive, not on this device");

    const tabs = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(".sync-chooser-tab")
    );

    // Switch to Exports tab
    const exportsTab = tabs.find((b) => b.textContent?.trim() === "Exports");
    await act(async () => {
      exportsTab!.click();
    });
    expect(document.body.querySelector("[data-testid='sync-chooser-exports']")?.textContent).toContain(
      "journal.md"
    );

    // Switch to Versions tab
    const versionsTab = tabs.find((b) => b.textContent?.trim() === "Versions");
    await act(async () => {
      versionsTab!.click();
    });
    const versionsPanel = document.body.querySelector("[data-testid='sync-chooser-versions']");
    expect(versionsPanel?.textContent).toContain("Versions Drive still has");

    // Select the revision radio to preview workspaces
    const revRadio = document.body.querySelector<HTMLInputElement>("input[name='drive-revision']");
    expect(revRadio).not.toBeNull();
    await act(async () => {
      revRadio!.click();
    });

    const preview = document.body.querySelector("[data-testid='sync-version-preview']");
    expect(preview?.textContent).toContain("Side Project");
    expect(preview?.textContent).toContain("Download JSON backup");

    // Close button works
    const closeBtn = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(".sync-chooser-footer button")
    ).find((b) => b.textContent?.trim() === "Close");
    await act(async () => {
      closeBtn!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

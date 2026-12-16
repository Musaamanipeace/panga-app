// src/sync/remoteApply.ts
// Safe, non-interrupting in-place application of remote Drive snapshots (Stage A).
// Never touches active workspace, session, undo history, route history, secrets, or device settings.

import {
  applyAccountDbDelta,
  applySingleAccountRecordDelta,
  type AccountDataDump,
} from "../data/accountDb";
import {
  applySingleWorkspaceRecordDelta,
  applyWorkspaceDbDelta,
} from "../data/db";
import { getTombstones, setTombstones } from "../data/historyCore";
import {
  DEFAULT_WORKSPACE_ID,
  DEFAULT_WORKSPACE_NAME,
  mergeWorkspaceEntriesPreservingActive,
  type WorkspaceInfo,
} from "../data/workspaceState";
import {
  computeSnapshotDigest,
  getLastLocalMutationAt,
  getPendingLocalChangesCount,
  saveDriveSyncBaseline,
  type DriveFileMeta,
  type DriveSyncBaseline,
} from "./googleDriveSync";
import {
  holdPendingRemote,
  isRecordOpenInEditor,
  listPendingRemote,
  setPendingRemoteFlusher,
  type PendingRemoteRecord,
} from "./openEditorHold";
import { dispatchRemoteApplied } from "./remoteEvents";
import { filterSnapshotForDeviceSelection, getSyncSelection } from "./selection";
import { exportSnapshot, type Snapshot } from "./snapshot";
import { setDriveSyncRuntime } from "./syncStatus";
import { isUserBusy, whenIdle } from "./userIdle";

export interface ApplyRemoteSnapshotOptions {
  preserveDeviceState?: boolean;
  uid?: string | null;
  remoteFile?: DriveFileMeta | null;
  /** `localMutationStamp()` taken when the remote copy was found to be newer. */
  localStamp?: string;
}

export interface ApplyRemoteSnapshotResult {
  workspaceIds: string[];
  stores: string[];
  ids: string[];
  heldCount: number;
  baseline: DriveSyncBaseline | null;
  /** True when this device was edited after the check, so nothing was applied. */
  stale?: boolean;
}

let deferredApplyJob: {
  remote: Snapshot;
  options: ApplyRemoteSnapshotOptions;
} | null = null;
let deferredWaiterActive = false;
/** Baseline to save once every held record has been applied. */
let heldBaseline: { uid: string; remoteFile: DriveFileMeta; localStamp: string } | null = null;

/** Changes whenever a local edit is recorded on this device. */
export function localMutationStamp(): string {
  return `${getLastLocalMutationAt()}:${getPendingLocalChangesCount()}`;
}

/**
 * Record that local data now matches `remoteFile`. Skipped if this device was edited
 * meanwhile, so the next sync run compares both sides again.
 */
async function commitBaseline(
  uid: string,
  remoteFile: DriveFileMeta,
  localStamp: string
): Promise<DriveSyncBaseline | null> {
  const digest = computeSnapshotDigest(await exportSnapshot());
  if (localMutationStamp() !== localStamp) return null;
  const baseline: DriveSyncBaseline = {
    uid,
    fileId: remoteFile.id,
    fileName: remoteFile.name,
    remoteModifiedTime: remoteFile.modifiedTime,
    ...(remoteFile.version !== undefined ? { remoteVersion: remoteFile.version } : {}),
    ...(remoteFile.md5Checksum !== undefined ? { remoteMd5Checksum: remoteFile.md5Checksum } : {}),
    lastSyncedAt: new Date().toISOString(),
    lastSyncedDigest: digest,
  };
  saveDriveSyncBaseline(baseline);
  return baseline;
}

async function flushHeldPendingRecords(entries: PendingRemoteRecord[]): Promise<void> {
  if (entries.length === 0) return;
  const workspaceIds = new Set<string>();
  const stores = new Set<string>();
  const ids = new Set<string>();
  let editedSinceHeld = false;

  for (const entry of entries) {
    if (entry.scope === "account") {
      const ok = await applySingleAccountRecordDelta({
        store: entry.store,
        id: entry.id,
        op: entry.op,
        row: entry.row,
        base: entry.base,
      });
      if (ok === "edited") {
        editedSinceHeld = true;
      } else if (ok) {
        stores.add(entry.store);
        ids.add(entry.id);
      }
    } else if (entry.workspaceId) {
      const ok = await applySingleWorkspaceRecordDelta({
        workspaceId: entry.workspaceId,
        store: entry.store,
        id: entry.id,
        op: entry.op,
        row: entry.row,
        base: entry.base,
      });
      if (ok === "edited") {
        editedSinceHeld = true;
      } else if (ok) {
        workspaceIds.add(entry.workspaceId);
        stores.add(entry.store);
        ids.add(entry.id);
      }
    }
  }

  if (stores.size > 0 || ids.size > 0) {
    dispatchRemoteApplied({
      workspaceIds: [...workspaceIds],
      stores: [...stores],
      ids: [...ids],
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("panga-drive-sync-updated"));
    }
  }

  if (editedSinceHeld) {
    // Both devices changed this record. Keep the old baseline so it surfaces as Conflict.
    heldBaseline = null;
    setDriveSyncRuntime({ deferredRemoteUpdate: false, reportStatus: "conflict" });
  } else if (heldBaseline && listPendingRemote().length === 0) {
    const pending = heldBaseline;
    heldBaseline = null;
    await commitBaseline(pending.uid, pending.remoteFile, pending.localStamp);
    setDriveSyncRuntime({ deferredRemoteUpdate: false, reportStatus: "in_sync" });
  }
}

setPendingRemoteFlusher(flushHeldPendingRecords);

/**
 * Apply a remote snapshot per-record in-place while preserving device-local state:
 * active workspace, session, undo history, place history, BYOK secrets, and device settings.
 */
export async function applyRemoteSnapshot(
  remote: Snapshot,
  options: ApplyRemoteSnapshotOptions = { preserveDeviceState: true }
): Promise<ApplyRemoteSnapshotResult> {
  setPendingRemoteFlusher(flushHeldPendingRecords);

  const localStamp = options.localStamp ?? localMutationStamp();
  if (localMutationStamp() !== localStamp) {
    return { workspaceIds: [], stores: [], ids: [], heldCount: 0, baseline: null, stale: true };
  }

  const excludedWorkspaceIds = getSyncSelection().excludedWorkspaceIds;
  const localTargetSnapshot =
    excludedWorkspaceIds.length > 0
      ? filterSnapshotForDeviceSelection(remote, excludedWorkspaceIds)
      : remote;

  const tombstones = localTargetSnapshot.tombstones ?? {};
  const changedWorkspaceIds = new Set<string>();
  const changedStores = new Set<string>();
  const changedIds = new Set<string>();
  let heldCount = 0;

  if (localTargetSnapshot.workspaces?.items && localTargetSnapshot.workspaces.items.length > 0) {
    const wsEntries: WorkspaceInfo[] = localTargetSnapshot.workspaces.items.map((w) => ({
      id: w.id,
      name: w.name || DEFAULT_WORKSPACE_NAME,
      ...(w.parentWorkspaceId !== undefined ? { parentWorkspaceId: w.parentWorkspaceId } : {}),
      ...(w.archived === true ? { archived: true } : {}),
    }));
    if (mergeWorkspaceEntriesPreservingActive(wsEntries)) {
      for (const w of wsEntries) changedWorkspaceIds.add(w.id);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("panga-workspaces-updated"));
      }
    }

    for (const ws of localTargetSnapshot.workspaces.items) {
      const delta = await applyWorkspaceDbDelta(ws.id, ws.data || {}, {
        tombstones,
        isHeld: (store, id) => isRecordOpenInEditor("workspace", ws.id, store, id),
      });
      for (const h of delta.held) {
        heldCount++;
        holdPendingRemote({
          scope: "workspace",
          workspaceId: ws.id,
          store: h.store,
          id: h.id,
          op: h.op,
          row: h.row,
          deletedAt: h.deletedAt,
          base: h.base,
        });
      }
      if (delta.changedIds.length > 0) {
        changedWorkspaceIds.add(ws.id);
        for (const s of delta.changedStores) changedStores.add(s);
        for (const id of delta.changedIds) changedIds.add(id);
      }
    }
  } else {
    const delta = await applyWorkspaceDbDelta(DEFAULT_WORKSPACE_ID, localTargetSnapshot.data || {}, {
      tombstones,
      isHeld: (store, id) => isRecordOpenInEditor("workspace", DEFAULT_WORKSPACE_ID, store, id),
    });
    for (const h of delta.held) {
      heldCount++;
      holdPendingRemote({
        scope: "workspace",
        workspaceId: DEFAULT_WORKSPACE_ID,
        store: h.store,
        id: h.id,
        op: h.op,
        row: h.row,
        deletedAt: h.deletedAt,
        base: h.base,
      });
    }
    if (delta.changedIds.length > 0) {
      changedWorkspaceIds.add(DEFAULT_WORKSPACE_ID);
      for (const s of delta.changedStores) changedStores.add(s);
      for (const id of delta.changedIds) changedIds.add(id);
    }
  }

  if (localTargetSnapshot.accountData) {
    const accountData: Partial<AccountDataDump> = localTargetSnapshot.accountData;
    const accountDelta = await applyAccountDbDelta(accountData, {
      tombstones,
      isHeld: (store, id) => isRecordOpenInEditor("account", null, store, id),
    });
    for (const h of accountDelta.held) {
      heldCount++;
      holdPendingRemote({
        scope: "account",
        workspaceId: null,
        store: h.store,
        id: h.id,
        op: h.op,
        row: h.row,
        deletedAt: h.deletedAt,
        base: h.base,
      });
    }
    if (accountDelta.changedIds.length > 0) {
      for (const s of accountDelta.changedStores) changedStores.add(s);
      for (const id of accountDelta.changedIds) changedIds.add(id);
    }
  }

  if (Object.keys(tombstones).length > 0) {
    const mergedTombstones = { ...getTombstones() };
    for (const [k, v] of Object.entries(tombstones)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        mergedTombstones[k] = Math.max(mergedTombstones[k] ?? 0, v);
      }
    }
    setTombstones(mergedTombstones);
  }

  let baseline: DriveSyncBaseline | null = null;
  heldBaseline = null;
  if (options.remoteFile) {
    const uid = options.uid || "default";
    if (heldCount > 0) {
      heldBaseline = { uid, remoteFile: options.remoteFile, localStamp };
    } else {
      baseline = await commitBaseline(uid, options.remoteFile, localStamp);
    }
  }

  if (changedStores.size > 0 || changedIds.size > 0 || changedWorkspaceIds.size > 0) {
    dispatchRemoteApplied({
      workspaceIds: [...changedWorkspaceIds],
      stores: [...changedStores],
      ids: [...changedIds],
    });
  }

  return {
    workspaceIds: [...changedWorkspaceIds],
    stores: [...changedStores],
    ids: [...changedIds],
    heldCount,
    baseline,
  };
}

function setRuntimeAfterApply(result: ApplyRemoteSnapshotResult): void {
  if (result.stale) {
    // Leave the status for the next sync run to decide; it now sees local edits.
    setDriveSyncRuntime({ deferredRemoteUpdate: false, reportStatus: null, error: null });
    return;
  }
  const held = result.heldCount > 0;
  setDriveSyncRuntime({
    deferredRemoteUpdate: held,
    reportStatus: held ? "remote_ahead" : "in_sync",
    error: null,
  });
}

export function hasDeferredRemoteApply(): boolean {
  return deferredApplyJob !== null;
}

export async function flushDeferredRemoteApply(): Promise<ApplyRemoteSnapshotResult | null> {
  const job = deferredApplyJob;
  if (!job) return null;
  deferredApplyJob = null;
  const result = await applyRemoteSnapshot(job.remote, job.options);
  setRuntimeAfterApply(result);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-drive-sync-updated"));
  }
  return result;
}

async function pumpDeferredApplyWhenIdle(): Promise<void> {
  if (deferredWaiterActive) return;
  deferredWaiterActive = true;
  try {
    while (deferredApplyJob) {
      const ready = await whenIdle();
      if (!ready || !deferredApplyJob) break;
      if (isUserBusy()) continue;
      await flushDeferredRemoteApply();
    }
  } finally {
    deferredWaiterActive = false;
  }
}

export async function applyOrDeferRemoteSnapshot(
  remote: Snapshot,
  options: ApplyRemoteSnapshotOptions = { preserveDeviceState: true }
): Promise<{ deferred: boolean; result: ApplyRemoteSnapshotResult | null }> {
  if (isUserBusy()) {
    deferredApplyJob = { remote, options: { localStamp: localMutationStamp(), ...options } };
    setDriveSyncRuntime({
      syncing: false,
      finishingStartupBackup: false,
      deferredRemoteUpdate: true,
      reportStatus: "remote_ahead",
      error: null,
    });
    void pumpDeferredApplyWhenIdle();
    return { deferred: true, result: null };
  }

  deferredApplyJob = null;
  const result = await applyRemoteSnapshot(remote, options);
  setRuntimeAfterApply(result);
  return { deferred: false, result };
}

export function _clearDeferredRemoteApplyForTests(): void {
  deferredApplyJob = null;
  deferredWaiterActive = false;
  heldBaseline = null;
}

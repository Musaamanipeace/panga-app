// src/components/SyncChooserSheet.tsx
// Lazy-loaded "Choose what to sync" sheet for Phases 5a & 5b:
//   - Workspaces: keep workspaces on this device or leave them on Drive only
//   - Media: keep uploaded media cached on this device or on Drive only
//   - Exports: browse & download files stored in panga/exports on Google Drive
//   - Versions: browse, preview, pin, and selectively restore older Drive revisions

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BottomPanel } from "./skeleton/AddFabAndPanel";
import { confirmAction, showToast } from "./ui";
import { db, type MediaItem } from "../data/db";
import { formatBytes, loadMediaPreviewBlob } from "../data/media";
import { DEFAULT_WORKSPACE_ID, listWorkspaces } from "../data/workspaceState";
import { getDriveAccessToken, getGoogleAuthState, googleSignIn } from "../sync/googleAuth";
import {
  downloadDriveBackup,
  DriveAuthExpiredError,
  findDriveBackupFile,
  getDriveSyncBaseline,
  type DriveSyncReport,
} from "../sync/googleDriveSync";
import { downloadSnapshot, type Snapshot } from "../sync/snapshot";
import {
  downloadDriveExportFile,
  downloadDriveRevision,
  listDriveBackupRevisions,
  listDriveExports,
  pinDriveRevision,
  restoreWorkspacesFromRevision,
  summarizeSnapshotWorkspaces,
  type DriveExportFileMeta,
  type DriveRevisionMeta,
  type SnapshotWorkspaceSummary,
} from "../sync/driveRevisions";
import {
  getSyncSelection,
  removeWorkspaceFromThisDeviceOnly,
  setMediaKeepOnDriveOnly,
  setWorkspaceExcluded,
} from "../sync/selection";

export type SyncChooserTab = "workspaces" | "media" | "exports" | "versions";

export interface SyncChooserSheetProps {
  open: boolean;
  onClose: () => void;
  /** Optional current Drive inspection report if opened from DriveSyncReviewModal. */
  report?: DriveSyncReport | null;
  initialTab?: SyncChooserTab;
  /** Called after restoring or removing workspaces so parent views refresh. */
  onChanged?: () => void;
}

function formatDateTime(iso?: string): string {
  if (!iso) return "Unknown date";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return new Date(ts).toISOString();
  }
}

export default function SyncChooserSheet({
  open,
  onClose,
  report,
  initialTab = "workspaces",
  onChanged,
}: SyncChooserSheetProps) {
  const [tab, setTab] = useState<SyncChooserTab>(initialTab);
  const [selection, setSelection] = useState(() => getSyncSelection());
  const [fileId, setFileId] = useState<string | null>(
    report?.remoteFile?.id ?? getDriveSyncBaseline(getGoogleAuthState().user?.uid)?.fileId ?? null
  );
  const [remoteSnapshot, setRemoteSnapshot] = useState<Snapshot | null>(
    report?.remoteSnapshot ?? null
  );

  // Versions tab state
  const [revisions, setRevisions] = useState<DriveRevisionMeta[]>([]);
  const [revisionsLoading, setRevisionsLoading] = useState(false);
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [restoreMode, setRestoreMode] = useState<"merge" | "replace">("merge");
  const [selectedRestoreWsIds, setSelectedRestoreWsIds] = useState<string[]>([]);
  const [restoring, setRestoring] = useState(false);
  const [pinningId, setPinningId] = useState<string | null>(null);
  const revisionCacheRef = useRef<Map<string, Snapshot>>(new Map());
  const [previewSnapshot, setPreviewSnapshot] = useState<Snapshot | null>(null);

  // Exports tab state
  const [exportsList, setExportsList] = useState<DriveExportFileMeta[]>([]);
  const [exportsLoading, setExportsLoading] = useState(false);
  const [downloadingExportId, setDownloadingExportId] = useState<string | null>(null);

  // Media tab state
  const [mediaRows, setMediaRows] = useState<Array<{ item: MediaItem; cached: boolean }>>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [busyMediaId, setBusyMediaId] = useState<string | null>(null);

  // Workspaces tab state
  const [localWorkspaces, setLocalWorkspaces] = useState(() => listWorkspaces());
  const [busyWorkspaceId, setBusyWorkspaceId] = useState<string | null>(null);

  // Shared error & auth expiry recovery state (preserves current tab & selection!)
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);

  const baseline = useMemo(
    () => getDriveSyncBaseline(getGoogleAuthState().user?.uid),
    [open]
  );

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setSelection(getSyncSelection());
    setLocalWorkspaces(listWorkspaces());
    if (report?.remoteFile?.id) setFileId(report.remoteFile.id);
    if (report?.remoteSnapshot) setRemoteSnapshot(report.remoteSnapshot);
    setErrorMsg(null);
  }, [open, initialTab, report]);

  const resolveFileId = useCallback(
    async (token: string): Promise<string | null> => {
      if (fileId) return fileId;
      const meta = await findDriveBackupFile(token);
      if (meta?.id) {
        setFileId(meta.id);
        return meta.id;
      }
      return null;
    },
    [fileId]
  );

  const loadLocalMedia = useCallback(async () => {
    setMediaLoading(true);
    try {
      if (!db.isOpen()) await db.open();
      const [items, blobs] = await Promise.all([
        db.mediaItems.orderBy("createdAt").reverse().toArray(),
        db.mediaBlobs.toArray(),
      ]);
      const cachedSet = new Set(blobs.map((b) => b.id));
      setMediaRows(items.map((item) => ({ item, cached: cachedSet.has(item.id) })));
    } finally {
      setMediaLoading(false);
    }
  }, []);

  const loadRemoteSnapshotIfNeeded = useCallback(async () => {
    if (remoteSnapshot) return;
    const token = await getDriveAccessToken();
    if (!token) return;
    try {
      const fid = await resolveFileId(token);
      if (!fid) return;
      const snap = await downloadDriveBackup(token, fid);
      setRemoteSnapshot(snap);
    } catch (err: unknown) {
      if (err instanceof DriveAuthExpiredError) {
        setNeedsReconnect(true);
        setErrorMsg(err.message);
      }
    }
  }, [remoteSnapshot, resolveFileId]);

  const loadRevisions = useCallback(async () => {
    setRevisionsLoading(true);
    setErrorMsg(null);
    try {
      const token = await getDriveAccessToken();
      if (!token) {
        setNeedsReconnect(true);
        return;
      }
      const fid = await resolveFileId(token);
      if (!fid) {
        setRevisions([]);
        return;
      }
      const list = await listDriveBackupRevisions(token, fid);
      setRevisions(list);
      setNeedsReconnect(false);
    } catch (err: unknown) {
      if (err instanceof DriveAuthExpiredError) {
        setNeedsReconnect(true);
      }
      setErrorMsg(err instanceof Error ? err.message : "Could not load Drive versions.");
    } finally {
      setRevisionsLoading(false);
    }
  }, [resolveFileId]);

  const loadExports = useCallback(async () => {
    setExportsLoading(true);
    setErrorMsg(null);
    try {
      const token = await getDriveAccessToken();
      if (!token) {
        setNeedsReconnect(true);
        return;
      }
      const list = await listDriveExports(token);
      setExportsList(list);
      setNeedsReconnect(false);
    } catch (err: unknown) {
      if (err instanceof DriveAuthExpiredError) {
        setNeedsReconnect(true);
      }
      setErrorMsg(err instanceof Error ? err.message : "Could not load Drive exports.");
    } finally {
      setExportsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    if (tab === "workspaces") {
      setLocalWorkspaces(listWorkspaces());
      void loadRemoteSnapshotIfNeeded();
    } else if (tab === "media") {
      void loadLocalMedia();
    } else if (tab === "exports") {
      void loadExports();
    } else if (tab === "versions") {
      void loadRevisions();
    }
  }, [open, tab, loadRemoteSnapshotIfNeeded, loadLocalMedia, loadExports, loadRevisions]);

  async function handleReconnectDrive() {
    setReconnecting(true);
    setErrorMsg(null);
    try {
      await googleSignIn();
      setNeedsReconnect(false);
      if (tab === "versions") await loadRevisions();
      else if (tab === "exports") await loadExports();
      else if (tab === "workspaces") await loadRemoteSnapshotIfNeeded();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Could not reconnect Google Drive.");
    } finally {
      setReconnecting(false);
    }
  }

  async function handleSelectRevision(revId: string) {
    setSelectedRevisionId(revId);
    setErrorMsg(null);
    const cached = revisionCacheRef.current.get(revId);
    if (cached) {
      setPreviewSnapshot(cached);
      const ws = summarizeSnapshotWorkspaces(cached);
      setSelectedRestoreWsIds(ws.map((w) => w.id));
      return;
    }
    setPreviewLoading(true);
    try {
      const token = await getDriveAccessToken();
      if (!token || !fileId) {
        setNeedsReconnect(true);
        return;
      }
      const snap = await downloadDriveRevision(token, fileId, revId);
      revisionCacheRef.current.set(revId, snap);
      setPreviewSnapshot(snap);
      const ws = summarizeSnapshotWorkspaces(snap);
      setSelectedRestoreWsIds(ws.map((w) => w.id));
      setNeedsReconnect(false);
    } catch (err: unknown) {
      if (err instanceof DriveAuthExpiredError) setNeedsReconnect(true);
      setErrorMsg(err instanceof Error ? err.message : "Could not preview that version.");
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleTogglePinRevision(rev: DriveRevisionMeta) {
    if (!fileId) return;
    setPinningId(rev.id);
    setErrorMsg(null);
    try {
      const token = await getDriveAccessToken();
      if (!token) {
        setNeedsReconnect(true);
        return;
      }
      const updated = await pinDriveRevision(token, fileId, rev.id, !rev.keepForever);
      setRevisions((prev) =>
        prev.map((item) => (item.id === rev.id ? { ...item, keepForever: updated.keepForever } : item))
      );
    } catch (err: unknown) {
      if (err instanceof DriveAuthExpiredError) setNeedsReconnect(true);
      setErrorMsg(err instanceof Error ? err.message : "Could not update version pin.");
    } finally {
      setPinningId(null);
    }
  }

  async function handleRestoreSelectedVersion() {
    if (!previewSnapshot || selectedRestoreWsIds.length === 0) return;
    setRestoring(true);
    setErrorMsg(null);
    try {
      const res = await restoreWorkspacesFromRevision(previewSnapshot, {
        workspaceIds: selectedRestoreWsIds,
        mode: restoreMode,
      });
      setSelection(getSyncSelection());
      setLocalWorkspaces(listWorkspaces());
      onChanged?.();
      if (res.restoredCount > 0) {
        showToast(
          `Restored ${res.restoredCount} workspace${res.restoredCount === 1 ? "" : "s"} (${restoreMode}).`,
          "info"
        );
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Could not restore selected workspaces.");
    } finally {
      setRestoring(false);
    }
  }

  async function handleDownloadExport(item: DriveExportFileMeta) {
    setDownloadingExportId(item.id);
    setErrorMsg(null);
    try {
      const token = await getDriveAccessToken();
      if (!token) {
        setNeedsReconnect(true);
        return;
      }
      const blob = await downloadDriveExportFile(token, item.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: unknown) {
      if (err instanceof DriveAuthExpiredError) setNeedsReconnect(true);
      setErrorMsg(err instanceof Error ? err.message : "Could not download export.");
    } finally {
      setDownloadingExportId(null);
    }
  }

  async function handleToggleWorkspaceOnDevice(wsId: string, wsName: string, currentlyIncluded: boolean) {
    if (wsId === DEFAULT_WORKSPACE_ID) return;
    setBusyWorkspaceId(wsId);
    setErrorMsg(null);
    try {
      if (currentlyIncluded) {
        const ok = await confirmAction({
          title: `Leave "${wsName}" on Google Drive only?`,
          message:
            "Stays on Drive, not on this device. Removing it frees storage here without deleting it from Google Drive or other devices.",
          confirmLabel: "Keep on Drive only",
          cancelLabel: "Cancel",
          danger: true,
        });
        if (!ok) return;
        await removeWorkspaceFromThisDeviceOnly(wsId);
        setSelection(getSyncSelection());
        setLocalWorkspaces(listWorkspaces());
        onChanged?.();
      } else {
        setWorkspaceExcluded(wsId, false);
        setSelection(getSyncSelection());
        if (remoteSnapshot) {
          await restoreWorkspacesFromRevision(remoteSnapshot, {
            workspaceIds: [wsId],
            mode: "merge",
          });
          setLocalWorkspaces(listWorkspaces());
          onChanged?.();
        }
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update workspace sync choice.");
    } finally {
      setBusyWorkspaceId(null);
    }
  }

  async function handleToggleMediaDriveOnly(item: MediaItem, makeDriveOnly: boolean) {
    setBusyMediaId(item.id);
    setErrorMsg(null);
    try {
      const res = await setMediaKeepOnDriveOnly(item.id, makeDriveOnly);
      if (!res.ok) {
        setErrorMsg(res.reason || "Could not update media storage setting.");
        return;
      }
      if (!makeDriveOnly && item.driveFileId && navigator.onLine !== false) {
        const token = await getDriveAccessToken();
        if (token) {
          await loadMediaPreviewBlob(item, token).catch(() => {});
        }
      }
      setSelection(getSyncSelection());
      await loadLocalMedia();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update media setting.");
    } finally {
      setBusyMediaId(null);
    }
  }

  const combinedWorkspaces = useMemo(() => {
    const remoteSummaries = remoteSnapshot ? summarizeSnapshotWorkspaces(remoteSnapshot) : [];
    const remoteMap = new Map<string, SnapshotWorkspaceSummary>(
      remoteSummaries.map((w) => [w.id, w])
    );
    const localMap = new Map(localWorkspaces.map((w) => [w.id, w]));
    const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
    const rows: Array<{
      id: string;
      name: string;
      onDevice: boolean;
      onDrive: boolean;
      excluded: boolean;
      itemCount?: number;
    }> = [];
    for (const id of allIds) {
      const loc = localMap.get(id);
      const rem = remoteMap.get(id);
      const excluded = selection.excludedWorkspaceIds.includes(id);
      rows.push({
        id,
        name: loc?.name || rem?.name || (id === DEFAULT_WORKSPACE_ID ? "Main" : "Workspace"),
        onDevice: Boolean(loc),
        onDrive: Boolean(rem),
        excluded,
        itemCount: rem?.itemCount,
      });
    }
    rows.sort((a, b) => {
      if (a.id === DEFAULT_WORKSPACE_ID) return -1;
      if (b.id === DEFAULT_WORKSPACE_ID) return 1;
      return a.name.localeCompare(b.name);
    });
    return rows;
  }, [localWorkspaces, remoteSnapshot, selection.excludedWorkspaceIds]);

  const previewWorkspaces = useMemo(
    () => (previewSnapshot ? summarizeSnapshotWorkspaces(previewSnapshot) : []),
    [previewSnapshot]
  );

  return (
    <BottomPanel
      open={open}
      onClose={onClose}
      title="Choose what to sync"
    >
      <div className="sync-chooser-body sync-chooser-sheet" data-testid="sync-chooser-sheet">
        <div className="sync-chooser-tabs" role="tablist" aria-label="Selective sync sections">
          {(
            [
              { id: "workspaces", label: "Workspaces" },
              { id: "media", label: "Media" },
              { id: "exports", label: "Exports" },
              { id: "versions", label: "Versions" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`sync-chooser-tab clickable${tab === t.id ? " active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {needsReconnect && (
          <div className="sync-chooser-reconnect" role="status">
            <span>Google Drive session expired or not connected. Your current selections are preserved.</span>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              disabled={reconnecting}
              onClick={() => void handleReconnectDrive()}
            >
              {reconnecting ? "Connecting…" : "Reconnect Google Drive"}
            </button>
          </div>
        )}

        {errorMsg && (
          <p className="sync-chooser-error" role="alert">
            {errorMsg}
          </p>
        )}

        {tab === "workspaces" && (
          <div className="sync-chooser-section" data-testid="sync-chooser-workspaces">
            <p className="sync-chooser-intro">
              Choose which workspaces stay on this device. Unchecked workspaces stay safely on Google Drive and are not deleted on other devices.
            </p>
            <div className="sync-chooser-list">
              {combinedWorkspaces.map((ws) => {
                const isMain = ws.id === DEFAULT_WORKSPACE_ID;
                const includedOnDevice = ws.onDevice && !ws.excluded;
                return (
                  <div key={ws.id} className="sync-chooser-row">
                    <div className="sync-chooser-row-main">
                      <strong>{ws.name}</strong>
                      <span className="sync-chooser-row-sub">
                        {isMain
                          ? "Always synced on this device"
                          : includedOnDevice
                            ? ws.onDrive
                              ? "On this device & Drive"
                              : "On this device (not yet on Drive)"
                            : "Stays on Drive, not on this device"}
                        {typeof ws.itemCount === "number" ? ` · ${ws.itemCount} items on Drive` : ""}
                      </span>
                    </div>
                    {!isMain && (
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={busyWorkspaceId === ws.id || (!ws.onDrive && includedOnDevice)}
                        title={
                          !ws.onDrive && includedOnDevice
                            ? "Sync this workspace to Google Drive first before removing it from this device."
                            : undefined
                        }
                        onClick={() => void handleToggleWorkspaceOnDevice(ws.id, ws.name, includedOnDevice)}
                      >
                        {busyWorkspaceId === ws.id
                          ? "Updating…"
                          : includedOnDevice
                            ? "Keep on Drive only"
                            : "Sync to this device"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === "media" && (
          <div className="sync-chooser-section" data-testid="sync-chooser-media">
            <p className="sync-chooser-intro">
              Free space on this device by keeping uploaded files on Google Drive only. Their entries remain in Media and open on demand when online.
            </p>
            {mediaLoading ? (
              <p className="pg-muted">Loading media items…</p>
            ) : mediaRows.length === 0 ? (
              <p className="pg-muted">No media items in the active workspace.</p>
            ) : (
              <div className="sync-chooser-list">
                {mediaRows.map(({ item, cached }) => {
                  const driveOnly = selection.driveOnlyMediaIds.includes(item.id);
                  const canEvict = Boolean(item.driveFileId);
                  return (
                    <div key={item.id} className="sync-chooser-row">
                      <div className="sync-chooser-row-main">
                        <strong>{item.title || item.fileName}</strong>
                        <span className="sync-chooser-row-sub">
                          {formatBytes(item.size)} ·{" "}
                          {driveOnly
                            ? "Drive only (opens when online)"
                            : cached
                              ? "Cached on this device"
                              : item.driveFileId
                                ? "On Drive (not cached locally)"
                                : "Pending upload to Drive"}
                        </span>
                      </div>
                      {canEvict ? (
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable"
                          disabled={busyMediaId === item.id}
                          onClick={() => void handleToggleMediaDriveOnly(item, !driveOnly)}
                        >
                          {busyMediaId === item.id
                            ? "Updating…"
                            : driveOnly
                              ? "Keep on this device"
                              : "Keep on Drive only"}
                        </button>
                      ) : (
                        <span className="sync-chooser-row-sub">Upload first</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "exports" && (
          <div className="sync-chooser-section" data-testid="sync-chooser-exports">
            <p className="sync-chooser-intro">
              Exported documents saved in <code>panga/exports</code> on Google Drive.
            </p>
            {exportsLoading ? (
              <p className="pg-muted">Loading Drive exports…</p>
            ) : exportsList.length === 0 ? (
              <p className="pg-muted">No files found in panga/exports on Google Drive.</p>
            ) : (
              <div className="sync-chooser-list">
                {exportsList.map((file) => (
                  <div key={file.id} className="sync-chooser-row">
                    <div className="sync-chooser-row-main">
                      <strong>{file.name}</strong>
                      <span className="sync-chooser-row-sub">
                        {formatDateTime(file.modifiedTime)}
                        {typeof file.size === "number" ? ` · ${formatBytes(file.size)}` : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={downloadingExportId === file.id}
                      onClick={() => void handleDownloadExport(file)}
                    >
                      {downloadingExportId === file.id ? "Downloading…" : "Download"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "versions" && (
          <div className="sync-chooser-section" data-testid="sync-chooser-versions">
            <h4 className="sync-chooser-subheading">Versions Drive still has</h4>
            <p className="sync-chooser-intro">
              Google Drive keeps recent versions of your backup (typically ~30 days unless pinned). Pick a version to preview and restore individual workspaces.
            </p>
            {revisionsLoading ? (
              <p className="pg-muted">Loading Drive versions…</p>
            ) : revisions.length === 0 ? (
              <p className="pg-muted">No previous backup versions were found on Google Drive yet.</p>
            ) : (
              <div className="sync-chooser-list">
                {revisions.map((rev) => {
                  const isCurrent =
                    Boolean(baseline?.remoteModifiedTime) &&
                    rev.modifiedTime === baseline?.remoteModifiedTime;
                  const isSelected = selectedRevisionId === rev.id;
                  return (
                    <div
                      key={rev.id}
                      className={`sync-chooser-row sync-version-row${isSelected ? " selected" : ""}`}
                    >
                      <label className="sync-version-radio-label">
                        <input
                          type="radio"
                          name="drive-revision"
                          checked={isSelected}
                          onChange={() => void handleSelectRevision(rev.id)}
                        />
                        <span className="sync-chooser-row-main">
                          <strong>{formatDateTime(rev.modifiedTime)}</strong>
                          <span className="sync-chooser-row-sub">
                            {typeof rev.size === "number" ? formatBytes(rev.size) : "Backup snapshot"}
                            {rev.keepForever ? " · pinned" : ""}
                            {isCurrent ? " · this device" : ""}
                          </span>
                        </span>
                      </label>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={pinningId === rev.id}
                        onClick={() => void handleTogglePinRevision(rev)}
                      >
                        {pinningId === rev.id
                          ? "Saving…"
                          : rev.keepForever
                            ? "Unpin"
                            : "Pin version"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {previewLoading && <p className="pg-muted">Loading version preview…</p>}

            {previewSnapshot && !previewLoading && (
              <div className="sync-version-preview" data-testid="sync-version-preview">
                <h5 style={{ margin: "0 0 8px", fontSize: 14 }}>Choose workspaces to restore</h5>
                <div className="sync-version-ws-list">
                  {previewWorkspaces.map((ws) => {
                    const checked = selectedRestoreWsIds.includes(ws.id);
                    return (
                      <label key={ws.id} className="sync-version-ws-check">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setSelectedRestoreWsIds((prev) =>
                              e.target.checked
                                ? [...new Set([...prev, ws.id])]
                                : prev.filter((id) => id !== ws.id)
                            );
                          }}
                        />
                        <span>
                          <strong>{ws.name}</strong> ({ws.itemCount} items: {ws.tasks} tasks, {ws.notes} notes, {ws.links} links)
                        </span>
                      </label>
                    );
                  })}
                </div>

                <div className="sync-version-mode">
                  <label>
                    <input
                      type="radio"
                      name="restore-mode"
                      checked={restoreMode === "merge"}
                      onChange={() => setRestoreMode("merge")}
                    />
                    <span>Merge (keeps items from both; latest edit wins)</span>
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="restore-mode"
                      checked={restoreMode === "replace"}
                      onChange={() => setRestoreMode("replace")}
                    />
                    <span>Replace chosen workspaces (overwrites local rows and clears delete markers)</span>
                  </label>
                </div>

                <div className="sync-version-actions">
                  <button
                    type="button"
                    className="btn-primary btn-small clickable"
                    disabled={restoring || selectedRestoreWsIds.length === 0}
                    onClick={() => void handleRestoreSelectedVersion()}
                  >
                    {restoring ? "Restoring…" : "Restore selected"}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={() => void downloadSnapshot()}
                  >
                    Download JSON backup
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="sync-chooser-footer">
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => void downloadSnapshot()}
          >
            Download JSON backup
          </button>
          <button
            type="button"
            className="btn-secondary clickable"
            data-orb-avoid="true"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </BottomPanel>
  );
}

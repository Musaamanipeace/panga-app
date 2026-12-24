import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  collectGlobalWorkspaceSnapshot,
  deleteMediaItemInWorkspace,
  isGodWorkspaceMode,
  loadMediaPreviewBlobInWorkspace,
  migrateExistingDriveMediaToWorkspaceFolders,
  updateMediaItemInWorkspace,
  uploadMediaItemToDriveInWorkspace,
  uploadPendingMediaToDriveAcrossWorkspaces,
} from "../../data/globalWorkspace";
import {
  createMediaFromFile,
  formatBytes,
  listMediaItems,
  MEDIA_FILE_ACCEPT,
  readTextBlobPreview,
  uploadPendingMediaToDrive,
  type MediaItem,
  type MediaKind,
} from "../../data/media";
import { switchWorkspace } from "../../data/workspaces";
import { getActiveWorkspaceId, getWorkspaceById } from "../../data/workspaceState";
import { isOrbUiTarget } from "../orb/orbUi";
import {
  getDriveAccessToken,
  googleSignIn,
  subscribeGoogleAuth,
  type GoogleAuthState,
} from "../../sync/googleAuth";
import { ensureDriveMediaFolderUrl } from "../../sync/googleDriveMedia";
import {
  MoveMultipleWorkspacesModal,
  MoveWorkspaceModal,
  canMoveAcrossWorkspaces,
} from "../MoveToWorkspaceButton";
import { CopyButton, copyToClipboard, showErrorToast, showToast } from "../ui";
import { formatUserError } from "../../utils/userMessages";
import { withHistory } from "../../data/history";
import { registerOpenEditor } from "../../sync/openEditorHold";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";
import {
  BottomNavBar,
  BottomPanel,
  BulkActionBar,
  IconBell,
  IconFolder,
  IconMedia,
  IconNotes,
  IconOverview,
  SectionShell,
  SkeletonCard,
  useMultiSelect,
  type BulkActionItem,
  type SkeletonMenuItem,
} from "../skeleton";
import {
  buildRefToken,
  descriptorForHomeTabRoute,
  extractTargetToClipboard,
  isScreenLinkExtractActive,
  useRouteReference,
} from "../../data/routeLinkExtractor";
import { compareByDateTimeDesc, formatDateTime, getResourceTimestamp } from "../../utils/formatDateTime";
import { openResourceQuickTask } from "../../data/resourceQuickTask";

interface ScopedMediaEntry {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  item: MediaItem;
}

function formatDuration(sec?: number | null): string {
  if (!sec || !Number.isFinite(sec)) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function HomeMediaTab({
  initialMediaId,
  initialView,
}: {
  initialMediaId?: string | null;
  initialView?: string | null;
}) {
  const [godMode, setGodMode] = useState(false);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => getActiveWorkspaceId());
  const [entries, setEntries] = useState<ScopedMediaEntry[]>([]);
  const [filter, setFilter] = useState<"all" | MediaKind>(() =>
    initialView === "image" || initialView === "audio" || initialView === "text" || initialView === "document"
      ? initialView
      : "all"
  );
  const [driveFolderUrl, setDriveFolderUrl] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadPanelOpen, setUploadPanelOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [textPreviews, setTextPreviews] = useState<
    Record<string, { text: string; truncated: boolean }>
  >({});
  const [lightboxEntry, setLightboxEntry] = useState<ScopedMediaEntry | null>(null);
  const [editTarget, setEditTarget] = useState<ScopedMediaEntry | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [moveTarget, setMoveTarget] = useState<ScopedMediaEntry | null>(null);
  const [auth, setAuth] = useState<GoogleAuthState | null>(null);
  const {
    selectMode,
    selectedKeys,
    enterSelectMode,
    exitSelectMode,
    toggleKey,
    selectAllKeys,
    clearSelection,
    isSelected,
  } = useMultiSelect();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMoveWsOpen, setBulkMoveWsOpen] = useState(false);
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const urlsRef = useRef<Record<string, string>>({});
  const loadedTextIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return subscribeGoogleAuth(setAuth);
  }, []);

  useEffect(() => {
    if (
      initialView === "all" ||
      initialView === "image" ||
      initialView === "audio" ||
      initialView === "text" ||
      initialView === "document"
    ) {
      setFilter(initialView);
    }
  }, [initialView]);

  useRouteReference(
    "home:media",
    lightboxEntry
      ? {
          token: buildRefToken(
            "media",
            lightboxEntry.item.id,
            lightboxEntry.item.title || lightboxEntry.item.fileName
          ),
          label: lightboxEntry.item.title || lightboxEntry.item.fileName,
          route: `/home?tab=Media&media=${encodeURIComponent(lightboxEntry.item.id)}`,
        }
      : descriptorForHomeTabRoute("Media"),
    2
  );

  const reload = useCallback(async () => {
    if (isGodWorkspaceMode()) {
      const snap = await collectGlobalWorkspaceSnapshot();
      const next: ScopedMediaEntry[] = [];
      for (const g of snap.groups) {
        const sorted = g.tables.mediaItems.slice().sort(compareByDateTimeDesc);
        for (const item of sorted) {
          next.push({
            workspaceId: g.workspace.id,
            workspaceName: g.label,
            isMain: g.isMain,
            item,
          });
        }
      }
      setGodMode(true);
      setActiveWorkspaceId(getActiveWorkspaceId());
      setEntries(next);
      return;
    }

    const all = (await listMediaItems()).slice().sort(compareByDateTimeDesc);
    const wsId = getActiveWorkspaceId();
    setGodMode(false);
    setActiveWorkspaceId(wsId);
    setEntries(
      all.map((item) => ({
        workspaceId: wsId,
        workspaceName: "Main",
        isMain: true,
        item,
      }))
    );
  }, []);

  const items = useMemo(() => entries.map((e) => e.item), [entries]);

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_file") {
      setUploadPanelOpen(true);
      fileInputRef.current?.click();
      return;
    }
    if (action === "upload_pending") {
      if (items.filter((m) => m.uploadStatus !== "uploaded").length === 0) {
        showToast("All media files are already on Google Drive.", "info");
        return;
      }
      void handleUploadPending();
      return;
    }
    if (action === "cycle_filter") {
      const order: Array<"all" | MediaKind> = ["all", "image", "audio", "text", "document"];
      const labels: Record<"all" | MediaKind, string> = {
        all: "All",
        image: "Images",
        audio: "Audio",
        text: "Text",
        document: "Documents",
      };
      const next = order[(order.indexOf(filter) + 1) % order.length];
      setFilter(next);
      showToast(`Media filter: ${labels[next]}`, "info");
    }
  };

  useEffect(() => {
    if (!editTarget) return;
    return registerOpenEditor({
      scope: "workspace",
      workspaceId: editTarget.workspaceId,
      store: "mediaItems",
      id: editTarget.item.id,
    });
  }, [editTarget]);

  useEffect(() => {
    void reload();
    const onUpdate = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["mediaItems"] })) {
        void reload();
      }
    };
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "media" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-workspaces-updated", onUpdate);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("panga-workspaces-updated", onUpdate);
      window.removeEventListener("panga-context-action", onContextAction);
    };
  }, [reload]);

  useEffect(() => {
    if (!auth?.hasAccessToken) {
      setDriveFolderUrl(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const token = await getDriveAccessToken();
      if (!token || cancelled) return;
      try {
        const url = await ensureDriveMediaFolderUrl(
          token,
          godMode ? null : { workspaceId: activeWorkspaceId, workspaceName: getWorkspaceById(activeWorkspaceId)?.name ?? "Global" }
        );
        if (!cancelled) setDriveFolderUrl(url);
      } catch {
        // Leave folder link unavailable if offline/Drive unreachable
      }
      try {
        const moved = await migrateExistingDriveMediaToWorkspaceFolders(token);
        if (moved > 0 && !cancelled) {
          await reload();
        }
      } catch {
        // Best-effort one-time migration
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [auth?.hasAccessToken, godMode, activeWorkspaceId, reload]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const token = await getDriveAccessToken();
      for (const entry of entries) {
        const { item, workspaceId } = entry;
        if (cancelled) return;
        if (item.kind === "document") continue;
        if (item.kind === "text") {
          if (loadedTextIdsRef.current.has(item.id)) continue;
          try {
            const loaded = await loadMediaPreviewBlobInWorkspace(workspaceId, item, token);
            if (cancelled || !loaded) continue;
            const preview = await readTextBlobPreview(loaded.blob, 60_000);
            if (cancelled) continue;
            loadedTextIdsRef.current.add(item.id);
            setTextPreviews((prev) => ({ ...prev, [item.id]: preview }));
          } catch {
            /* offline */
          }
          continue;
        }
        if (urlsRef.current[item.id]) continue;
        try {
          const loaded = await loadMediaPreviewBlobInWorkspace(workspaceId, item, token);
          if (cancelled || !loaded) continue;
          const url = URL.createObjectURL(loaded.blob);
          urlsRef.current[item.id] = url;
          setPreviewUrls((prev) => ({ ...prev, [item.id]: url }));
        } catch {
          /* offline */
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [entries, auth?.hasAccessToken]);

  useEffect(() => {
    if (!lightboxEntry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isScreenLinkExtractActive()) return;
        setLightboxEntry(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxEntry]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(urlsRef.current)) {
        URL.revokeObjectURL(url);
      }
      urlsRef.current = {};
    };
  }, []);

  async function handleFiles(fileList: FileList | File[] | null) {
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0) return;
    setUploading(true);
    let savedCount = 0;
    let uploadedCount = 0;
    let failedCount = 0;
    let firstError: string | null = null;
    try {
      const token = await getDriveAccessToken();
      for (const file of files) {
        try {
          const item = await createMediaFromFile(file, { token });
          savedCount++;
          if (item.uploadStatus === "uploaded") {
            uploadedCount++;
          } else if (item.uploadStatus === "error") {
            failedCount++;
            if (!firstError && item.uploadError) firstError = item.uploadError;
          }
        } catch (err: unknown) {
          showErrorToast(err, { action: `add ${file.name}`, area: "storage", scope: "HomeMediaTab.addFile" });
        }
      }
      await reload();
      if (savedCount > 0) {
        setUploadPanelOpen(false);
        if (uploadedCount === savedCount) {
          showToast(
            `Saved ${savedCount} file${savedCount > 1 ? "s" : ""} to Google Drive.`,
            "success"
          );
        } else if (failedCount > 0) {
          showErrorToast(firstError || "Upload failed", {
            action: `upload ${failedCount} file${failedCount > 1 ? "s" : ""} to Google Drive`,
            area: "drive",
            scope: "HomeMediaTab.uploadBatch",
          });
        } else if (uploadedCount > 0) {
          showToast(
            `Uploaded ${uploadedCount} to Drive; ${savedCount - uploadedCount} queued locally.`,
            "info"
          );
        } else {
          showToast(
            `Cached ${savedCount} file${savedCount > 1 ? "s" : ""} locally. Connect Google Drive to upload.`,
            "info"
          );
        }
      }
    } finally {
      setUploading(false);
    }
  }

  async function handleUploadPending() {
    setUploading(true);
    try {
      let token = await getDriveAccessToken();
      if (!token) {
        const res = await googleSignIn();
        token = res.accessToken;
      }
      const { uploaded, failed } = godMode
        ? await uploadPendingMediaToDriveAcrossWorkspaces(token)
        : await uploadPendingMediaToDrive(token);
      await reload();
      if (uploaded > 0) {
        showToast(`Uploaded ${uploaded} media file${uploaded > 1 ? "s" : ""} to Drive.`, "success");
      } else if (failed > 0) {
        showToast(
          `Couldn't upload ${failed} file${failed > 1 ? "s" : ""} to Google Drive. Your files are safe on this device. Tap Retry upload to try again.`,
          "error",
          5200
        );
      } else {
        showToast("All media files are already on Google Drive.", "info");
      }
    } catch (err: unknown) {
      showErrorToast(err, { action: "connect Google Drive", area: "drive", scope: "HomeMediaTab.uploadPending" });
    } finally {
      setUploading(false);
    }
  }

  async function handleRetryOne(entry: ScopedMediaEntry) {
    setUploading(true);
    try {
      let token = await getDriveAccessToken();
      if (!token) {
        const res = await googleSignIn();
        token = res.accessToken;
      }
      await uploadMediaItemToDriveInWorkspace(entry.workspaceId, entry.item.id, token);
      await reload();
      showToast(`Uploaded "${entry.item.title}" to Google Drive.`, "success");
    } catch (err: unknown) {
      await reload();
      showErrorToast(err, { action: "upload this file to Google Drive", area: "drive", scope: "HomeMediaTab.retryOne" });
    } finally {
      setUploading(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget || !editTitle.trim()) return;
    try {
      await updateMediaItemInWorkspace(editTarget.workspaceId, editTarget.item.id, {
        title: editTitle.trim(),
        notes: editNotes.trim() || undefined,
      });
      setEditTarget(null);
      await reload();
    } catch (err) {
      showErrorToast(err, { action: "save that media item", area: "storage", scope: "HomeMediaTab.saveEdit" });
    }
  }

  async function handleDelete(entry: ScopedMediaEntry) {
    const { item, workspaceId } = entry;
    if (urlsRef.current[item.id]) {
      URL.revokeObjectURL(urlsRef.current[item.id]);
      delete urlsRef.current[item.id];
      setPreviewUrls((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
    if (loadedTextIdsRef.current.has(item.id)) {
      loadedTextIdsRef.current.delete(item.id);
      setTextPreviews((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
    await deleteMediaItemInWorkspace(workspaceId, item.id);
    if (lightboxEntry?.item.id === item.id) setLightboxEntry(null);
    await reload();
  }

  async function handleDownloadItem(entry: ScopedMediaEntry) {
    try {
      const token = await getDriveAccessToken();
      const loaded = await loadMediaPreviewBlobInWorkspace(entry.workspaceId, entry.item, token);
      if (!loaded) {
        showToast("Connect Google Drive to download this file.", "info");
        return;
      }
      const url = URL.createObjectURL(loaded.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = entry.item.fileName || entry.item.title;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: unknown) {
      showErrorToast(err, { action: "download this file", area: "drive", scope: "HomeMediaTab.download" });
    }
  }

  const q = searchQuery.trim().toLowerCase();
  const filteredEntries = useMemo(() => {
    const byKind = filter === "all" ? entries : entries.filter((e) => e.item.kind === filter);
    if (!q) return byKind;
    return byKind.filter(
      ({ item, workspaceName }) =>
        item.title.toLowerCase().includes(q) ||
        item.fileName.toLowerCase().includes(q) ||
        (item.notes ?? "").toLowerCase().includes(q) ||
        workspaceName.toLowerCase().includes(q)
    );
  }, [entries, filter, q]);

  const groupedEntries = useMemo(() => {
    if (!godMode) return [];
    const byWs = new Map<
      string,
      { workspaceId: string; workspaceName: string; isMain: boolean; entries: ScopedMediaEntry[] }
    >();
    for (const entry of filteredEntries) {
      let grp = byWs.get(entry.workspaceId);
      if (!grp) {
        grp = {
          workspaceId: entry.workspaceId,
          workspaceName: entry.workspaceName,
          isMain: entry.isMain,
          entries: [],
        };
        byWs.set(entry.workspaceId, grp);
      }
      grp.entries.push(entry);
    }
    return [...byWs.values()];
  }, [godMode, filteredEntries]);

  const pendingCount = useMemo(
    () => items.filter((m) => m.uploadStatus !== "uploaded").length,
    [items]
  );

  const { visibleSelectKeys, visibleEntryMap } = useMemo(() => {
    const keys: string[] = [];
    const map = new Map<string, ScopedMediaEntry>();
    for (const entry of filteredEntries) {
      const key = `media::${entry.workspaceId}::${entry.item.id}`;
      keys.push(key);
      map.set(key, entry);
    }
    return { visibleSelectKeys: keys, visibleEntryMap: map };
  }, [filteredEntries]);

  const selectedEntries = useMemo(
    () =>
      Array.from(selectedKeys)
        .map((k) => visibleEntryMap.get(k))
        .filter((e): e is ScopedMediaEntry => Boolean(e)),
    [selectedKeys, visibleEntryMap]
  );

  const selectedVisibleCount = selectedEntries.length;
  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  useEffect(() => {
    exitSelectMode();
  }, [filter, exitSelectMode]);

  async function handleBulkDelete() {
    if (selectedEntries.length === 0 || bulkBusy) return;
    const count = selectedEntries.length;
    setBulkBusy(true);
    try {
      const removedIds = new Set<string>();
      await withHistory(`delete ${count} media ${count === 1 ? "item" : "items"}`, async () => {
        for (const entry of selectedEntries) {
          const { item, workspaceId } = entry;
          if (urlsRef.current[item.id]) {
            URL.revokeObjectURL(urlsRef.current[item.id]);
            delete urlsRef.current[item.id];
          }
          loadedTextIdsRef.current.delete(item.id);
          removedIds.add(item.id);
          await deleteMediaItemInWorkspace(workspaceId, item.id);
        }
      });
      setPreviewUrls((prev) => {
        const next = { ...prev };
        for (const id of removedIds) delete next[id];
        return next;
      });
      setTextPreviews((prev) => {
        const next = { ...prev };
        for (const id of removedIds) delete next[id];
        return next;
      });
      if (lightboxEntry && removedIds.has(lightboxEntry.item.id)) {
        setLightboxEntry(null);
      }
      exitSelectMode();
      await reload();
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkUploadPending() {
    const pending = selectedEntries.filter((e) => e.item.uploadStatus !== "uploaded");
    if (pending.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    setUploading(true);
    try {
      let token = await getDriveAccessToken();
      if (!token) {
        const res = await googleSignIn();
        token = res.accessToken;
      }
      let okCount = 0;
      for (const entry of pending) {
        try {
          await uploadMediaItemToDriveInWorkspace(entry.workspaceId, entry.item.id, token);
          okCount++;
        } catch {
          /* continue uploading rest */
        }
      }
      exitSelectMode();
      await reload();
      if (okCount > 0) {
        showToast(`Uploaded ${okCount} of ${pending.length} media file(s) to Drive.`, "success");
      } else {
        showToast(
          "Couldn't upload the selected files to Google Drive. Your files are safe on this device. Check your connection and try again.",
          "error",
          5200
        );
      }
    } catch (err: unknown) {
      showErrorToast(err, { action: "connect Google Drive", area: "drive", scope: "HomeMediaTab.bulkUpload" });
    } finally {
      setUploading(false);
      setBulkBusy(false);
    }
  }

  async function handleBulkCopyRoutes() {
    if (selectedEntries.length === 0) return;
    const routes = selectedEntries
      .map((entry) => entry.item.driveUrl || entry.item.driveRoute)
      .filter(Boolean)
      .join("\n");
    if (routes) {
      await copyToClipboard(routes);
    } else {
      showToast("Selected items do not have Drive routes yet.", "info");
    }
  }

  function mediaMenuItems(entry: ScopedMediaEntry): SkeletonMenuItem[] {
    const { item } = entry;
    const selectKey = `media::${entry.workspaceId}::${item.id}`;
    const textPreview = textPreviews[item.id];
    const menu: SkeletonMenuItem[] = [
      {
        id: "select-multiple",
        label: "Select multiple",
        onSelect: () => enterSelectMode(selectKey),
      },
    ];

    if (item.kind !== "audio" || textPreview || previewUrls[item.id]) {
      menu.push({
        id: "preview",
        label: "Preview",
        onSelect: () => setLightboxEntry(entry),
      });
    }
    if (item.kind === "text" && textPreview) {
      menu.push({
        id: "copy-text",
        label: "Copy text",
        onSelect: () => void copyToClipboard(textPreview.text),
      });
    } else {
      menu.push({
        id: "copy-route",
        label: "Copy route",
        onSelect: () => void copyToClipboard(item.driveUrl || item.driveRoute),
      });
    }
    menu.push({
      id: "download",
      label: "Download",
      onSelect: () => void handleDownloadItem(entry),
    });
    if (item.uploadStatus !== "uploaded") {
      menu.push({
        id: "upload",
        label: "Upload to Drive",
        disabled: uploading,
        onSelect: () => void handleRetryOne(entry),
      });
    }
    menu.push({
      id: "quick-task",
      label: "Quick task",
      onSelect: () => {
        const label = item.title || item.fileName;
        const refToken = buildRefToken("media", item.id, label);
        openResourceQuickTask({
          title: label,
          notes: [item.notes?.trim() ?? "", refToken].filter(Boolean).join("\n\n"),
          workspaceId: entry.workspaceId,
          sourceKind: "media",
        });
      },
    });
    menu.push({
      id: "edit",
      label: "Edit",
      onSelect: () => {
        setEditTarget(entry);
        setEditTitle(item.title);
        setEditNotes(item.notes ?? "");
      },
    });
    if (canMoveAcrossWorkspaces()) {
      menu.push({
        id: "move",
        label: "Move",
        onSelect: () => setMoveTarget(entry),
      });
    }
    menu.push(
      {
        id: "extract-link",
        label: "Extract link to clipboard",
        onSelect: () =>
          void extractTargetToClipboard(
            buildRefToken("media", item.id, item.title || item.fileName),
            item.title || item.fileName
          ),
      },
      {
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleDelete(entry),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} }
    );
    return menu;
  }

  function renderMediaCard(entry: ScopedMediaEntry) {
    const { item } = entry;
    const selectKey = `media::${entry.workspaceId}::${item.id}`;
    const url = previewUrls[item.id];
    const statusLabel =
      item.uploadStatus === "uploaded"
        ? "On Google Drive"
        : item.uploadStatus === "error"
          ? "Upload failed"
          : "Cached locally";
    const stamp = formatDateTime(getResourceTimestamp(item));
    const metaNodes: Array<{ key: string; node: ReactNode }> = [
      {
        key: "kind",
        node: (
          <span>
            {item.kind === "audio"
              ? "Audio"
              : item.kind === "text"
                ? "Text"
                : item.kind === "document"
                  ? "Document"
                  : "Image"}
          </span>
        ),
      },
      { key: "size", node: <span>{formatBytes(item.size)}</span> },
    ];
    if (item.durationSeconds) {
      metaNodes.push({ key: "duration", node: <span>{formatDuration(item.durationSeconds)}</span> });
    }
    metaNodes.push({ key: "status", node: <span>{statusLabel}</span> });
    if (stamp) {
      metaNodes.push({ key: "stamp", node: <span className="sk-meta-date">{stamp}</span> });
    }
    if (item.notes?.trim()) {
      metaNodes.push({ key: "notes", node: <span>{item.notes.trim()}</span> });
    }

    const textPreview = textPreviews[item.id];
    const quickCopyText =
      item.kind === "text" && textPreview
        ? textPreview.text
        : item.driveUrl || item.driveRoute || item.title;
    const mediaLabel = item.title || item.fileName;
    const driveActionNode: ReactNode = (
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
        {item.driveUrl ? (
          <a
            href={item.driveUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-secondary btn-small clickable"
            onClick={(e) => e.stopPropagation()}
          >
            Open in Drive
          </a>
        ) : item.uploadStatus === "error" ? (
          <>
            <span style={{ fontSize: 12, color: "var(--color-danger, #b91c1c)" }}>
              {formatUserError(item.uploadError || "Upload failed", {
                action: "upload this file to Google Drive",
                area: "drive",
              })}
            </span>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={uploading}
              onClick={(e) => {
                e.stopPropagation();
                void handleRetryOne(entry);
              }}
            >
              Retry upload
            </button>
          </>
        ) : (
          <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
            Waiting to upload
          </span>
        )}
      </div>
    );
    const mediaContent: ReactNode = (
      <>
        {item.kind === "image" && url ? (
          <button
            type="button"
            className="sk-card-media-img-btn clickable"
            aria-label={`Preview ${item.title}`}
            onClick={() => setLightboxEntry(entry)}
          >
            <img src={url} alt={item.title} />
          </button>
        ) : item.kind === "audio" && url ? (
          <audio controls preload="metadata" src={url} className="media-audio-player" />
        ) : item.kind === "text" && textPreview ? (
          <pre className="sk-card-media-text">{textPreview.text}</pre>
        ) : null}
        {driveActionNode}
      </>
    );

    return (
      <SkeletonCard
        key={`${entry.workspaceId}:${item.id}`}
        highlighted={initialMediaId === item.id}
        selectable={selectMode}
        selected={isSelected(selectKey)}
        selectAriaLabel={`Select ${item.title}`}
        onToggleSelect={() => toggleKey(selectKey)}
        leading={
          item.kind === "image" && url ? undefined : item.kind === "audio" ? (
            <IconBell />
          ) : item.kind === "text" ? (
            <IconNotes />
          ) : item.kind === "document" ? (
            <IconFolder />
          ) : (
            <IconMedia />
          )
        }
        title={item.title}
        subtitle={metaNodes.map((part, idx) => (
          <Fragment key={part.key}>
            {idx > 0 && <span aria-hidden="true">·</span>}
            {part.node}
          </Fragment>
        ))}
        media={mediaContent}
        onPress={() => setLightboxEntry(entry)}
        onCopy={() => void copyToClipboard(quickCopyText)}
        copyAriaLabel={`Copy ${mediaLabel}`}
        extractToken={buildRefToken("media", item.id, mediaLabel)}
        extractLabel={mediaLabel}
        extractRoute={`/home?tab=Media&media=${encodeURIComponent(item.id)}`}
        menuTriggerMode="dots"
        menuAriaLabel={`Actions for ${item.title}`}
        menuItems={mediaMenuItems(entry)}
      />
    );
  }

  const pageTitle = "Media";

  const pageActions: SkeletonMenuItem[] = [
    {
      id: "select-mode",
      label: selectMode ? "Done selecting" : "Select",
      disabled: filteredEntries.length === 0 && !selectMode,
      onSelect: () => (selectMode ? exitSelectMode() : enterSelectMode()),
    },
    {
      id: "add-file",
      label: "Upload file",
      onSelect: () => setUploadPanelOpen(true),
    },
    ...(pendingCount > 0
      ? [
          {
            id: "upload-pending",
            label: auth?.hasAccessToken
              ? `Upload pending (${pendingCount})`
              : `Connect Drive & upload (${pendingCount})`,
            disabled: uploading,
            onSelect: () => void handleUploadPending(),
          },
        ]
      : []),
    { id: "cancel", label: "Cancel", onSelect: () => {} },
  ];

  const canMoveWs = canMoveAcrossWorkspaces();
  const hasPendingSelected = selectedEntries.some((e) => e.item.uploadStatus !== "uploaded");
  const bulkPrimaryActions: BulkActionItem[] = canMoveWs
    ? [
        {
          id: "move-ws",
          label: "Move",
          onSelect: () => setBulkMoveWsOpen(true),
        },
        {
          id: "delete",
          label: "Delete",
          danger: true,
          onSelect: handleBulkDelete,
        },
      ]
    : [
        ...(hasPendingSelected
          ? [
              {
                id: "upload-pending",
                label: "Upload to Drive",
                onSelect: handleBulkUploadPending,
              },
            ]
          : [
              {
                id: "copy-routes",
                label: "Copy routes",
                onSelect: handleBulkCopyRoutes,
              },
            ]),
        {
          id: "delete",
          label: "Delete",
          danger: true,
          onSelect: handleBulkDelete,
        },
      ];

  const bulkMoreActions: BulkActionItem[] = [
    ...(canMoveWs && hasPendingSelected
      ? [
          {
            id: "upload-pending",
            label: "Upload pending to Drive",
            onSelect: handleBulkUploadPending,
          },
        ]
      : []),
    ...(canMoveWs || hasPendingSelected
      ? [
          {
            id: "copy-routes",
            label: "Copy routes",
            onSelect: handleBulkCopyRoutes,
          },
        ]
      : []),
  ];

  return (
    <>
      <input
        ref={fileInputRef}
        id={fileInputId}
        type="file"
        accept={MEDIA_FILE_ACCEPT}
        multiple
        disabled={uploading}
        aria-label="Add image, audio, text, or document files"
        className="sr-only"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (picked.length > 0) void handleFiles(picked);
        }}
      />

      <SectionShell
        sectionName="Media"
        onWorkspaceChanged={async () => {
          exitSelectMode();
          await reload();
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Filter media…"
        pageTitle={pageTitle}
        pageActions={pageActions}
        pencilAriaLabel="Media actions"
        addAction={
          !selectMode
            ? {
                ariaLabel: "Upload media",
                onClick: () => setUploadPanelOpen(true),
              }
            : null
        }
        hasBottomBar
        viewBar={
          <BottomNavBar
            ariaLabel="Filter media"
            items={(() => {
              const mediaDesc = descriptorForHomeTabRoute("Media");
              return [
                {
                  id: "all",
                  label: `All (${items.length})`,
                  icon: <IconOverview />,
                  active: filter === "all",
                  onClick: () => setFilter("all"),
                  extractToken: mediaDesc.token,
                  extractLabel: mediaDesc.label,
                  extractRoute: mediaDesc.route,
                },
                {
                  id: "image",
                  label: `Images (${items.filter((m) => m.kind === "image").length})`,
                  icon: <IconMedia />,
                  active: filter === "image",
                  onClick: () => setFilter("image"),
                  extractToken: mediaDesc.token,
                  extractLabel: mediaDesc.label,
                  extractRoute: mediaDesc.route,
                },
                {
                  id: "audio",
                  label: `Audio (${items.filter((m) => m.kind === "audio").length})`,
                  icon: <IconBell />,
                  active: filter === "audio",
                  onClick: () => setFilter("audio"),
                  extractToken: mediaDesc.token,
                  extractLabel: mediaDesc.label,
                  extractRoute: mediaDesc.route,
                },
                {
                  id: "text",
                  label: `Text (${items.filter((m) => m.kind === "text").length})`,
                  icon: <IconNotes />,
                  active: filter === "text",
                  onClick: () => setFilter("text"),
                  extractToken: mediaDesc.token,
                  extractLabel: mediaDesc.label,
                  extractRoute: mediaDesc.route,
                },
                {
                  id: "document",
                  label: `Documents (${items.filter((m) => m.kind === "document").length})`,
                  icon: <IconFolder />,
                  active: filter === "document",
                  onClick: () => setFilter("document"),
                  extractToken: mediaDesc.token,
                  extractLabel: mediaDesc.label,
                  extractRoute: mediaDesc.route,
                },
              ];
            })()}
          />
        }
      >
        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", marginBottom: 4 }}>
          {driveFolderUrl ? (
            <a
              href={driveFolderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary btn-small clickable"
            >
              Open Drive folder
            </a>
          ) : (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={async () => {
                if (!auth?.hasAccessToken) {
                  await googleSignIn();
                  return;
                }
                const token = await getDriveAccessToken();
                if (!token) {
                  showToast("Connect Google Drive to open your media folder.", "info");
                  return;
                }
                try {
                  const wsId = getActiveWorkspaceId();
                  const wsName = getWorkspaceById(wsId)?.name ?? "Global";
                  const url = await ensureDriveMediaFolderUrl(
                    token,
                    godMode ? null : { workspaceId: wsId, workspaceName: wsName }
                  );
                  setDriveFolderUrl(url);
                  showToast("Drive folder ready — tap Open Drive folder again.", "info");
                } catch (err) {
                  showErrorToast(err, { action: "open your Drive folder", area: "drive", scope: "HomeMediaTab.openFolder" });
                }
              }}
            >
              Open Drive folder
            </button>
          )}
        </div>

        {filteredEntries.length === 0 ? (
          <p className="empty-state">
            {q
              ? "No matching media items."
              : items.length === 0
                ? "No files yet. Tap + to add an image, sound recording, text file, spreadsheet, or PDF."
                : `No ${filter} files in this workspace.`}
          </p>
        ) : godMode ? (
          <div className="sk-cards-stack">
            {groupedEntries.map((g) => (
              <div key={g.workspaceId} className="sk-cards-stack">
                <div className="sk-group-header">
                  <span>{g.workspaceName}</span>
                  {!g.isMain && (
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => void switchWorkspace(g.workspaceId)}
                    >
                      Open workspace
                    </button>
                  )}
                </div>
                {g.entries.map((entry) => renderMediaCard(entry))}
              </div>
            ))}
          </div>
        ) : (
          <div className="sk-cards-stack">
            {filteredEntries.map((entry) => renderMediaCard(entry))}
          </div>
        )}
      </SectionShell>

      <BulkActionBar
        open={selectMode}
        selectedCount={selectedVisibleCount}
        totalVisibleCount={visibleSelectKeys.length}
        allSelected={allVisibleSelected}
        hasBottomBar
        busy={bulkBusy || uploading}
        onToggleSelectAll={() =>
          allVisibleSelected ? clearSelection() : selectAllKeys(visibleSelectKeys)
        }
        onDone={exitSelectMode}
        primaryActions={bulkPrimaryActions}
        moreActions={bulkMoreActions}
      />

      <BottomPanel
        open={uploadPanelOpen}
        title="Upload media"
        onClose={() => setUploadPanelOpen(false)}
      >
        <div className="sk-cards-stack">
          <div
            className={`media-dropzone${dragActive ? " media-dropzone-active" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const dropped = Array.from(e.dataTransfer?.files ?? []);
              if (dropped.length > 0) void handleFiles(dropped);
            }}
          >
            <span>
              Save images, audio, text, spreadsheets &amp; PDFs to Google Drive (<code>panga/media/&lt;workspace&gt;</code>). JSON backups store routes while recent files cache locally.
            </span>
            <span className="media-drive-state">
              {auth?.hasAccessToken
                ? "Google Drive connected"
                : auth?.needsAuth
                  ? "Reconnect Google Drive to upload directly"
                  : "Previews cache offline until Drive is connected"}
            </span>
          </div>

          <div className="panel-foot-row">
            {pendingCount > 0 && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={uploading}
                onClick={() => void handleUploadPending()}
              >
                {auth?.hasAccessToken
                  ? `Upload pending (${pendingCount})`
                  : `Connect Drive & upload (${pendingCount})`}
              </button>
            )}
            <label
              htmlFor={uploading ? undefined : fileInputId}
              role="button"
              tabIndex={uploading ? -1 : 0}
              aria-disabled={uploading}
              className={`btn-primary btn-small clickable${uploading ? " disabled" : ""}`}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !uploading) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
            >
              {uploading ? "Uploading…" : "+ Add file"}
            </label>
          </div>
        </div>
      </BottomPanel>

      <BottomPanel
        open={Boolean(editTarget)}
        title="Edit media item"
        onClose={() => setEditTarget(null)}
      >
        {editTarget && (
          <form className="sk-cards-stack" onSubmit={(e) => void handleSaveEdit(e)}>
            <div>
              <label htmlFor="media-edit-title" className="sk-field-label">Title</label>
              <input
                id="media-edit-title"
                autoFocus
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                aria-label="Media title"
              />
            </div>
            <div>
              <label htmlFor="media-edit-notes" className="sk-field-label">Notes</label>
              <input
                id="media-edit-notes"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Notes (optional)"
                aria-label="Media notes"
              />
            </div>
            <div className="panel-foot-row">
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => setEditTarget(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary btn-small clickable">
                Save
              </button>
            </div>
          </form>
        )}
      </BottomPanel>

      {lightboxEntry && (
        <div
          className="confirm-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxEntry.item.title}
          onClick={(e) => {
            if (isScreenLinkExtractActive() || isOrbUiTarget(e.target)) return;
            setLightboxEntry(null);
          }}
        >
          <div className="confirm-dialog media-lightbox" onClick={(e) => e.stopPropagation()}>
            <div className="panel-head-row">
              <strong className="panel-head-title">{lightboxEntry.item.title}</strong>
              <button
                type="button"
                className="modal-close-x clickable"
                aria-label="Close preview"
                onClick={() => setLightboxEntry(null)}
              >
                ×
              </button>
            </div>
            {lightboxEntry.item.kind === "document" ? (
              <p className="media-placeholder">
                Documents (.xlsx, .xls, .ods, .pdf) preview in Google Drive.
              </p>
            ) : lightboxEntry.item.kind === "text" ? (
              <>
                {textPreviews[lightboxEntry.item.id]?.truncated && (
                  <p className="media-drive-state" style={{ margin: "0 0 6px" }}>
                    Showing first 60,000 characters. Use Download for the full file.
                  </p>
                )}
                <pre className="media-lightbox-text">
                  {textPreviews[lightboxEntry.item.id]?.text ?? "Text preview unavailable offline."}
                </pre>
              </>
            ) : lightboxEntry.item.kind === "audio" ? (
              previewUrls[lightboxEntry.item.id] ? (
                <audio
                  controls
                  preload="metadata"
                  src={previewUrls[lightboxEntry.item.id]}
                  className="media-audio-player"
                />
              ) : (
                <p className="media-placeholder">Audio preview unavailable offline.</p>
              )
            ) : (
              previewUrls[lightboxEntry.item.id] && (
                <img
                  src={previewUrls[lightboxEntry.item.id]}
                  alt={lightboxEntry.item.title}
                  className="media-lightbox-img"
                />
              )
            )}
            <div className="panel-foot-row" style={{ flexWrap: "wrap" }}>
              {lightboxEntry.item.driveUrl ? (
                <a
                  href={lightboxEntry.item.driveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-primary btn-small clickable"
                >
                  Open in Drive
                </a>
              ) : lightboxEntry.item.uploadStatus === "error" ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginRight: "auto", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 12, color: "var(--color-danger, #b91c1c)" }}>
                    {formatUserError(lightboxEntry.item.uploadError || "Upload failed", {
                      action: "upload this file to Google Drive",
                      area: "drive",
                    })}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    disabled={uploading}
                    onClick={() => void handleRetryOne(lightboxEntry)}
                  >
                    Retry upload
                  </button>
                </div>
              ) : (
                <span style={{ fontSize: 12, color: "var(--color-text-muted)", marginRight: "auto" }}>
                  Waiting to upload
                </span>
              )}
              {lightboxEntry.item.kind === "text" && textPreviews[lightboxEntry.item.id] && (
                <CopyButton text={textPreviews[lightboxEntry.item.id].text} label="Copy text" />
              )}
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => void handleDownloadItem(lightboxEntry)}
              >
                Download
              </button>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => setLightboxEntry(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {moveTarget && (
        <MoveWorkspaceModal
          open
          kind="media"
          id={moveTarget.item.id}
          itemLabel={moveTarget.item.title}
          sourceWorkspaceId={moveTarget.workspaceId}
          onMoved={async () => {
            setMoveTarget(null);
            await reload();
          }}
          onClose={() => setMoveTarget(null)}
        />
      )}

      <MoveMultipleWorkspacesModal
        open={bulkMoveWsOpen}
        kind="media"
        items={selectedEntries.map((e) => ({ id: e.item.id, sourceWorkspaceId: e.workspaceId }))}
        itemTypeLabel="media items"
        onMoved={async () => {
          setBulkMoveWsOpen(false);
          exitSelectMode();
          await reload();
        }}
        onClose={() => setBulkMoveWsOpen(false)}
      />
    </>
  );
}

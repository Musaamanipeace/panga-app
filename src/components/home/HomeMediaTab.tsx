import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  collectGlobalWorkspaceSnapshot,
  deleteMediaItemInWorkspace,
  isGodWorkspaceMode,
  loadMediaPreviewBlobInWorkspace,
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
import { getActiveWorkspaceId } from "../../data/workspaceState";
import { getDriveAccessToken, googleSignIn, subscribeGoogleAuth, type GoogleAuthState } from "../../sync/googleAuth";
import MoveToWorkspaceButton from "../MoveToWorkspaceButton";
import { CopyButton, confirmDelete, showToast } from "../ui";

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
  initialView: _initialView,
}: {
  initialMediaId?: string | null;
  initialView?: string | null;
}) {
  const [godMode, setGodMode] = useState(false);
  const [entries, setEntries] = useState<ScopedMediaEntry[]>([]);
  const [filter, setFilter] = useState<"all" | MediaKind>("all");
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [textPreviews, setTextPreviews] = useState<Record<string, { text: string; truncated: boolean }>>({});
  const [lightboxEntry, setLightboxEntry] = useState<ScopedMediaEntry | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [auth, setAuth] = useState<GoogleAuthState | null>(null);
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const urlsRef = useRef<Record<string, string>>({});
  const loadedTextIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return subscribeGoogleAuth(setAuth);
  }, []);

  const reload = useCallback(async () => {
    if (isGodWorkspaceMode()) {
      const snap = await collectGlobalWorkspaceSnapshot();
      const next: ScopedMediaEntry[] = [];
      for (const g of snap.groups) {
        const sorted = g.tables.mediaItems.slice().sort((a, b) => b.createdAt - a.createdAt);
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
      setEntries(next);
      return;
    }

    const all = await listMediaItems();
    const wsId = getActiveWorkspaceId();
    setGodMode(false);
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
      const order: Array<"all" | MediaKind> = ["all", "image", "audio", "text"];
      const labels: Record<"all" | MediaKind, string> = {
        all: "All",
        image: "Images",
        audio: "Audio",
        text: "Text",
      };
      const next = order[(order.indexOf(filter) + 1) % order.length];
      setFilter(next);
      showToast(`Media filter: ${labels[next]}`, "info");
    }
  };

  useEffect(() => {
    void reload();
    const onUpdate = () => void reload();
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "media" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-workspaces-updated", onUpdate);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("panga-workspaces-updated", onUpdate);
      window.removeEventListener("panga-context-action", onContextAction);
    };
  }, [reload]);

  // Resolve cached / Drive preview object URLs (image/audio) and plain-text snippets (text).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const token = await getDriveAccessToken();
      for (const entry of entries) {
        const { item, workspaceId } = entry;
        if (cancelled) return;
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
            /* text preview unavailable offline until Drive token/connection is live */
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
          /* preview unavailable offline until Drive token/connection is live */
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [entries, auth?.hasAccessToken]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(urlsRef.current)) {
        URL.revokeObjectURL(url);
      }
      urlsRef.current = {};
    };
  }, []);

  useEffect(() => {
    if (!lightboxEntry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxEntry(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxEntry]);

  async function handleFiles(fileList: FileList | File[] | null) {
    // Snapshot into a static array synchronously before any await or input reset clears the live FileList.
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0) return;
    setUploading(true);
    let savedCount = 0;
    let uploadedCount = 0;
    try {
      const token = await getDriveAccessToken();
      for (const file of files) {
        try {
          const item = await createMediaFromFile(file, { token });
          savedCount++;
          if (item.uploadStatus === "uploaded") uploadedCount++;
        } catch (err: unknown) {
          showToast(err instanceof Error ? err.message : `Could not add ${file.name}`, "error");
        }
      }
      await reload();
      if (savedCount > 0) {
        if (uploadedCount === savedCount) {
          showToast(`Saved ${savedCount} file${savedCount > 1 ? "s" : ""} to Google Drive.`, "success");
        } else if (uploadedCount > 0) {
          showToast(`Uploaded ${uploadedCount} to Drive; ${savedCount - uploadedCount} queued locally.`, "info");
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
      if (uploaded > 0) showToast(`Uploaded ${uploaded} media file${uploaded > 1 ? "s" : ""} to Drive.`, "success");
      else if (failed > 0) showToast(`${failed} upload(s) failed — please try again.`, "error");
      else showToast("All media files are already on Google Drive.", "info");
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Could not connect Google Drive.", "error");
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
      showToast(err instanceof Error ? err.message : "Drive upload failed.", "error");
    } finally {
      setUploading(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent, entry: ScopedMediaEntry) {
    e.preventDefault();
    if (!editTitle.trim()) return;
    await updateMediaItemInWorkspace(entry.workspaceId, entry.item.id, {
      title: editTitle.trim(),
      notes: editNotes.trim() || undefined,
    });
    setEditingId(null);
    await reload();
  }

  async function handleDelete(entry: ScopedMediaEntry) {
    const { item, workspaceId } = entry;
    if (
      !(await confirmDelete({
        kind: "media item",
        name: item.title,
        detail: "Removes the saved Drive route and local preview cache from this workspace.",
      }))
    ) {
      return;
    }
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
      showToast(err instanceof Error ? err.message : "Download failed.", "error");
    }
  }

  const filteredEntries = useMemo(
    () => (filter === "all" ? entries : entries.filter((e) => e.item.kind === filter)),
    [entries, filter]
  );
  const groupedEntries = useMemo(() => {
    if (!godMode) return [];
    const byWs = new Map<string, { workspaceId: string; workspaceName: string; isMain: boolean; entries: ScopedMediaEntry[] }>();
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

  function renderMediaCard(entry: ScopedMediaEntry) {
    const item = entry.item;
    const url = previewUrls[item.id];
    const textPreview = textPreviews[item.id];
    const isHighlighted = initialMediaId === item.id;
    const isEditing = editingId === item.id;
    return (
      <li
        key={`${entry.workspaceId}:${item.id}`}
        className={`media-card${isHighlighted ? " media-card-highlight" : ""}`}
      >
        {item.kind === "image" ? (
          <div className="media-thumb-wrap">
            {url ? (
              <button
                type="button"
                className="media-thumb-btn clickable"
                onClick={() => setLightboxEntry(entry)}
                aria-label={`Preview ${item.title}`}
              >
                <img src={url} alt={item.title} className="media-thumb" />
              </button>
            ) : (
              <div className="media-placeholder">
                {item.driveFileId
                  ? auth?.hasAccessToken
                    ? "Loading preview…"
                    : "Connect Drive to load image"
                  : "Preview unavailable offline"}
              </div>
            )}
          </div>
        ) : item.kind === "text" ? (
          <div className="media-text-wrap">
            {textPreview ? (
              <button
                type="button"
                className="media-text-btn clickable"
                onClick={() => setLightboxEntry(entry)}
                aria-label={`Preview ${item.title}`}
              >
                <pre className="media-text-preview">{textPreview.text.slice(0, 600)}</pre>
              </button>
            ) : (
              <div className="media-placeholder">
                {item.driveFileId
                  ? auth?.hasAccessToken
                    ? "Loading text…"
                    : "Connect Drive to load text file"
                  : "Text cached pending"}
              </div>
            )}
          </div>
        ) : (
          <div className="media-audio-wrap">
            {url ? (
              <audio controls preload="metadata" src={url} className="media-audio-player" />
            ) : (
              <div className="media-placeholder">
                {item.driveFileId
                  ? auth?.hasAccessToken
                    ? "Loading audio…"
                    : "Connect Drive to play audio"
                  : "Audio cached pending"}
              </div>
            )}
          </div>
        )}

        {isEditing ? (
          <form className="stack" onSubmit={(e) => void handleSaveEdit(e, entry)}>
            <input
              autoFocus
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              aria-label="Media title"
            />
            <input
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              placeholder="Notes (optional)"
              aria-label="Media notes"
            />
            <div className="btn-row">
              <button type="submit" className="btn-primary btn-small clickable">Save</button>
              <button type="button" className="btn-secondary btn-small clickable" onClick={() => setEditingId(null)}>Cancel</button>
            </div>
          </form>
        ) : (
          <div className="media-card-body">
            <div className="media-card-title">{item.title}</div>
            <div className="media-card-meta">
              <span>{item.kind === "audio" ? "Audio" : item.kind === "text" ? "Text" : "Image"}</span>
              <span>· {formatBytes(item.size)}</span>
              {item.durationSeconds ? <span>· {formatDuration(item.durationSeconds)}</span> : null}
              <span>
                ·{" "}
                {item.uploadStatus === "uploaded"
                  ? "On Google Drive"
                  : item.uploadStatus === "error"
                    ? "Upload failed"
                    : "Cached locally"}
              </span>
            </div>
            <div className="media-card-route" title={item.driveRoute}>
              {item.driveUrl ? (
                <a href={item.driveUrl} target="_blank" rel="noopener noreferrer" className="pg-link">
                  {item.driveRoute}
                </a>
              ) : (
                <span>{item.driveRoute}</span>
              )}
            </div>
            {item.uploadError && item.uploadStatus === "error" && (
              <p className="rem-form-error">{item.uploadError}</p>
            )}
            {item.notes && <p className="media-card-notes">{item.notes}</p>}
          </div>
        )}

        <div className="media-card-actions">
          <CopyButton text={item.driveUrl || item.driveRoute} label="Copy route" />
          {item.kind === "text" && textPreview && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => setLightboxEntry(entry)}
            >
              View
            </button>
          )}
          {item.uploadStatus !== "uploaded" && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={uploading}
              onClick={() => void handleRetryOne(entry)}
            >
              Upload
            </button>
          )}
          <MoveToWorkspaceButton
            kind="media"
            id={item.id}
            itemLabel={item.title}
            sourceWorkspaceId={entry.workspaceId}
            onMoved={() => reload()}
          />
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => {
              setEditingId(item.id);
              setEditTitle(item.title);
              setEditNotes(item.notes ?? "");
            }}
          >
            Edit
          </button>
          <button
            type="button"
            className="btn-secondary btn-small clickable tl-danger"
            onClick={() => void handleDelete(entry)}
          >
            Delete
          </button>
        </div>
      </li>
    );
  }

  return (
    <div className="media-tab">
      <header className="tl-pane-head">
        <div>
          <h2>Media</h2>
          <p className="tl-empty" style={{ margin: "4px 0 0" }}>
            Save images, audio &amp; text files to Google Drive (<code>panga/media</code>). JSON backups store routes only while recent files cache locally.
          </p>
        </div>
        <div className="tl-head-actions">
          {pendingCount > 0 && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={uploading}
              onClick={() => void handleUploadPending()}
            >
              {auth?.hasAccessToken ? `Upload pending (${pendingCount})` : `Connect Drive & upload (${pendingCount})`}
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
      </header>

      <input
        ref={fileInputRef}
        id={fileInputId}
        type="file"
        accept={MEDIA_FILE_ACCEPT}
        multiple
        disabled={uploading}
        aria-label="Add image, audio, or text files"
        className="sr-only"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (picked.length > 0) {
            void handleFiles(picked);
          }
        }}
      />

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
          if (dropped.length > 0) {
            void handleFiles(dropped);
          }
        }}
      >
        <span>
          Drop image, audio, or text files (<code>.md</code>, <code>.sh</code>, <code>.txt</code>, <code>.html</code>, …) here, or click <strong>+ Add file</strong>.
        </span>
        <span className="media-drive-state">
          {auth?.hasAccessToken
            ? "Google Drive connected"
            : auth?.needsAuth
              ? "Reconnect Google Drive to upload directly"
              : "Previews cache offline until Drive is connected"}
        </span>
      </div>

      <div className="rem-toolbar" style={{ marginTop: 12 }}>
        <div className="rem-view-tabs" role="tablist" aria-label="Filter media">
          <button
            type="button"
            role="tab"
            aria-selected={filter === "all"}
            className={`rem-view-tab${filter === "all" ? " rem-view-tab-active" : ""}`}
            onClick={() => setFilter("all")}
          >
            All ({items.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "image"}
            className={`rem-view-tab${filter === "image" ? " rem-view-tab-active" : ""}`}
            onClick={() => setFilter("image")}
          >
            Images ({items.filter((m) => m.kind === "image").length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "audio"}
            className={`rem-view-tab${filter === "audio" ? " rem-view-tab-active" : ""}`}
            onClick={() => setFilter("audio")}
          >
            Audio ({items.filter((m) => m.kind === "audio").length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "text"}
            className={`rem-view-tab${filter === "text" ? " rem-view-tab-active" : ""}`}
            onClick={() => setFilter("text")}
          >
            Text ({items.filter((m) => m.kind === "text").length})
          </button>
        </div>
      </div>

      {filteredEntries.length === 0 ? (
        <p className="tl-empty tl-empty-pane">
          {items.length === 0
            ? "No files yet. Add an image, sound recording, or text file to save its route here and upload to Drive."
            : `No ${filter} files in this workspace.`}
        </p>
      ) : godMode ? (
        <div className="god-ws-sections" style={{ marginTop: 12 }}>
          {groupedEntries.map((g) => (
            <section key={g.workspaceId} className="god-ws-group" aria-label={`Media in ${g.workspaceName}`}>
              <header className="god-ws-head">
                <strong className="god-ws-title">{g.workspaceName}</strong>
                <span className="god-ws-count">{g.entries.length}</span>
                {!g.isMain && (
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={() => void switchWorkspace(g.workspaceId)}
                  >
                    Open workspace
                  </button>
                )}
              </header>
              <ul className="media-grid">
                {g.entries.map((entry) => renderMediaCard(entry))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <ul className="media-grid">
          {filteredEntries.map((entry) => renderMediaCard(entry))}
        </ul>
      )}

      {lightboxEntry && (
        <div
          className="confirm-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxEntry.item.title}
          onClick={() => setLightboxEntry(null)}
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
            {lightboxEntry.item.kind === "text" ? (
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
            ) : (
              previewUrls[lightboxEntry.item.id] && (
                <img src={previewUrls[lightboxEntry.item.id]} alt={lightboxEntry.item.title} className="media-lightbox-img" />
              )
            )}
            <div className="panel-foot-row">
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
              <button type="button" className="btn-secondary btn-small clickable" onClick={() => setLightboxEntry(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

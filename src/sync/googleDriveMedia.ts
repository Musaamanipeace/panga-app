// src/sync/googleDriveMedia.ts
// Uploads, downloads, and deletes user image/audio files inside "panga/media" on Google Drive
// using the existing drive.file OAuth access token. Binary payloads live on Drive, never in JSON.

import { invalidateDriveAccessToken, trySilentRefreshToken } from "./googleAuth";
import { DriveAuthExpiredError, ensureDriveFolder, findDriveFolder } from "./googleDriveSync";
import { isUserBusy } from "./userIdle";

export const DRIVE_MEDIA_FOLDER_NAME = "media";
export const DRIVE_WORKSPACE_APP_PROP = "pangaWorkspaceId";
export const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 5 * 1024 * 1024;
export const RESUMABLE_CHUNK_BYTES = 1024 * 1024; // multiple of 256 KiB per Drive resumable spec
const RESUMABLE_SESSION_PREFIX = "panga_media_resumable_";
const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
const DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export function sanitizeDriveFolderSegment(name: string): string {
  const cleaned = name.replace(/[\\/]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.slice(0, 100) || "workspace";
}

export function getDriveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

export function formatWorkspaceMediaRoute(workspaceName: string, fileName: string): string {
  return `panga/${DRIVE_MEDIA_FOLDER_NAME}/${sanitizeDriveFolderSegment(workspaceName)}/${fileName}`;
}

async function driveFetch(
  url: string,
  token: string,
  init?: RequestInit,
  retryCount = 0
): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    if (retryCount === 0 && !isUserBusy()) {
      const renewed = await trySilentRefreshToken({ force: true }).catch(() => null);
      if (renewed) {
        return driveFetch(url, renewed, init, 1);
      }
    }
    invalidateDriveAccessToken();
    throw new DriveAuthExpiredError();
  }
  return res;
}

export async function findDriveMediaFolder(token: string): Promise<string | null> {
  const rootId = await findDriveFolder(token);
  if (!rootId) return null;
  const params = new URLSearchParams({
    q: `name = '${DRIVE_MEDIA_FOLDER_NAME}' and '${rootId}' in parents and mimeType = '${DRIVE_FOLDER_MIME}' and trashed = false`,
    spaces: "drive",
    orderBy: "createdTime",
    pageSize: "1",
    fields: "files(id,name)",
  });
  const res = await driveFetch(`${DRIVE_FILES_API}?${params.toString()}`, token);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not inspect Google Drive media folder (${res.status}): ${text || res.statusText}`);
  }
  const json = (await res.json()) as { files?: Array<{ id: string }> };
  return json.files?.[0]?.id ?? null;
}

export async function ensureDriveMediaFolder(token: string): Promise<string> {
  const rootId = await ensureDriveFolder(token);
  const existing = await findDriveMediaFolder(token);
  if (existing) return existing;

  const res = await driveFetch(`${DRIVE_FILES_API}?fields=id`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({
      name: DRIVE_MEDIA_FOLDER_NAME,
      mimeType: DRIVE_FOLDER_MIME,
      parents: [rootId],
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not create "panga/${DRIVE_MEDIA_FOLDER_NAME}" in Google Drive (${res.status}): ${text || res.statusText}`);
  }
  const created = (await res.json()) as { id: string };
  return created.id;
}

export interface DriveWorkspaceFolder {
  id: string;
  name: string;
  url: string;
}

export async function findDriveWorkspaceMediaFolder(
  token: string,
  workspaceId: string
): Promise<DriveWorkspaceFolder | null> {
  const mediaRootId = await findDriveMediaFolder(token);
  if (!mediaRootId) return null;
  const escapedId = escapeDriveQuery(workspaceId);
  const params = new URLSearchParams({
    q: `'${mediaRootId}' in parents and mimeType = '${DRIVE_FOLDER_MIME}' and trashed = false and appProperties has { key='${DRIVE_WORKSPACE_APP_PROP}' and value='${escapedId}' }`,
    spaces: "drive",
    orderBy: "createdTime",
    pageSize: "1",
    fields: "files(id,name)",
  });
  const res = await driveFetch(`${DRIVE_FILES_API}?${params.toString()}`, token);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not inspect workspace Drive folder (${res.status}): ${text || res.statusText}`);
  }
  const json = (await res.json()) as { files?: Array<{ id: string; name?: string }> };
  const match = json.files?.[0];
  if (!match) return null;
  return {
    id: match.id,
    name: match.name || workspaceId,
    url: getDriveFolderUrl(match.id),
  };
}

export async function ensureDriveWorkspaceMediaFolder(
  token: string,
  workspaceId: string,
  workspaceName: string
): Promise<DriveWorkspaceFolder> {
  const existing = await findDriveWorkspaceMediaFolder(token, workspaceId);
  if (existing) return existing;

  const mediaRootId = await ensureDriveMediaFolder(token);
  const safeName = sanitizeDriveFolderSegment(workspaceName);
  const res = await driveFetch(`${DRIVE_FILES_API}?fields=id,name`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({
      name: safeName,
      mimeType: DRIVE_FOLDER_MIME,
      parents: [mediaRootId],
      appProperties: {
        [DRIVE_WORKSPACE_APP_PROP]: workspaceId,
      },
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Could not create "panga/${DRIVE_MEDIA_FOLDER_NAME}/${safeName}" in Google Drive (${res.status}): ${text || res.statusText}`
    );
  }
  const created = (await res.json()) as { id: string; name?: string };
  return {
    id: created.id,
    name: created.name || safeName,
    url: getDriveFolderUrl(created.id),
  };
}

export async function ensureDriveMediaFolderUrl(
  token: string,
  workspace?: { workspaceId: string; workspaceName: string } | null
): Promise<string> {
  if (workspace?.workspaceId) {
    const folder = await ensureDriveWorkspaceMediaFolder(
      token,
      workspace.workspaceId,
      workspace.workspaceName
    );
    return folder.url;
  }
  const rootMediaId = await ensureDriveMediaFolder(token);
  return getDriveFolderUrl(rootMediaId);
}

export async function renameDriveWorkspaceMediaFolder(
  token: string,
  workspaceId: string,
  newWorkspaceName: string
): Promise<DriveWorkspaceFolder | null> {
  const existing = await findDriveWorkspaceMediaFolder(token, workspaceId);
  if (!existing) return null;
  const safeName = sanitizeDriveFolderSegment(newWorkspaceName);
  if (existing.name === safeName) return existing;
  const res = await driveFetch(`${DRIVE_FILES_API}/${encodeURIComponent(existing.id)}?fields=id,name`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({ name: safeName }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not rename Drive folder (${res.status}): ${text || res.statusText}`);
  }
  const updated = (await res.json()) as { id: string; name?: string };
  return {
    id: updated.id,
    name: updated.name || safeName,
    url: getDriveFolderUrl(updated.id),
  };
}

export async function moveDriveMediaFileToWorkspaceFolder(
  token: string,
  driveFileId: string,
  targetWorkspaceId: string,
  targetWorkspaceName: string
): Promise<{ folder: DriveWorkspaceFolder; routePrefix: string } | null> {
  const targetFolder = await ensureDriveWorkspaceMediaFolder(
    token,
    targetWorkspaceId,
    targetWorkspaceName
  );
  const metaRes = await driveFetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(driveFileId)}?fields=id,parents`,
    token
  );
  if (metaRes.status === 404) return null;
  if (!metaRes.ok) {
    const text = await metaRes.text().catch(() => "");
    throw new Error(`Could not read Drive file parents (${metaRes.status}): ${text || metaRes.statusText}`);
  }
  const meta = (await metaRes.json()) as { id: string; parents?: string[] };
  const currentParents = meta.parents ?? [];
  if (currentParents.length === 1 && currentParents[0] === targetFolder.id) {
    return {
      folder: targetFolder,
      routePrefix: `panga/${DRIVE_MEDIA_FOLDER_NAME}/${targetFolder.name}`,
    };
  }
  const removeParents = currentParents.filter((p) => p !== targetFolder.id);
  const params = new URLSearchParams({
    addParents: targetFolder.id,
    fields: "id,parents",
  });
  if (removeParents.length > 0) {
    params.set("removeParents", removeParents.join(","));
  }
  const moveRes = await driveFetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(driveFileId)}?${params.toString()}`,
    token,
    { method: "PATCH" }
  );
  if (!moveRes.ok) {
    const text = await moveRes.text().catch(() => "");
    throw new Error(`Could not move Drive file (${moveRes.status}): ${text || moveRes.statusText}`);
  }
  return {
    folder: targetFolder,
    routePrefix: `panga/${DRIVE_MEDIA_FOLDER_NAME}/${targetFolder.name}`,
  };
}

/**
 * One-time migration: moves any Drive file sitting directly inside panga/media
 * into its owning workspace folder without ever deleting a file.
 */
export async function migrateLegacyDriveMediaFilesToWorkspaceFolders(
  token: string,
  entries: Array<{
    workspaceId: string;
    workspaceName: string;
    items: Array<{ id: string; driveFileId: string | null; fileName: string }>;
  }>
): Promise<Array<{ workspaceId: string; itemId: string; driveRoute: string }>> {
  const rootMediaId = await findDriveMediaFolder(token);
  if (!rootMediaId) return [];

  const moved: Array<{ workspaceId: string; itemId: string; driveRoute: string }> = [];
  for (const ws of entries) {
    for (const item of ws.items) {
      if (!item.driveFileId) continue;
      const metaRes = await driveFetch(
        `${DRIVE_FILES_API}/${encodeURIComponent(item.driveFileId)}?fields=id,name,parents`,
        token
      );
      if (!metaRes.ok) continue;
      const meta = (await metaRes.json()) as { id: string; name?: string; parents?: string[] };
      const parents = meta.parents ?? [];
      if (!parents.includes(rootMediaId)) continue;
      const res = await moveDriveMediaFileToWorkspaceFolder(
        token,
        item.driveFileId,
        ws.workspaceId,
        ws.workspaceName
      );
      if (res) {
        moved.push({
          workspaceId: ws.workspaceId,
          itemId: item.id,
          driveRoute: `${res.routePrefix}/${meta.name || item.fileName}`,
        });
      }
    }
  }
  return moved;
}

export interface UploadedDriveMedia {
  driveFileId: string;
  driveUrl: string;
  driveRoute: string;
  mimeType: string;
  size: number;
}

interface StoredResumableSession {
  sessionUri: string;
  size: number;
  offset: number;
}

function readStoredResumableSession(resumeKey?: string): StoredResumableSession | null {
  if (!resumeKey || typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${RESUMABLE_SESSION_PREFIX}${resumeKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredResumableSession>;
    if (
      parsed &&
      typeof parsed.sessionUri === "string" &&
      parsed.sessionUri &&
      typeof parsed.size === "number" &&
      typeof parsed.offset === "number"
    ) {
      return { sessionUri: parsed.sessionUri, size: parsed.size, offset: parsed.offset };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeStoredResumableSession(resumeKey: string | undefined, session: StoredResumableSession | null): void {
  if (!resumeKey || typeof window === "undefined" || !window.localStorage) return;
  try {
    const key = `${RESUMABLE_SESSION_PREFIX}${resumeKey}`;
    if (!session) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

function parseRangeEndByte(rangeHeader: string | null): number | null {
  if (!rangeHeader) return null;
  const match = /bytes=\d+-(\d+)/i.exec(rangeHeader);
  if (!match) return null;
  const end = Number(match[1]);
  return Number.isFinite(end) && end >= 0 ? end : null;
}

function normalizeUploadMimeType(mimeType?: string | null, blobType?: string | null): string {
  const candidate = (mimeType || blobType || "").split(";")[0].replace(/[\r\n]+/g, "").trim().toLowerCase();
  return candidate && candidate.includes("/") ? candidate : "application/octet-stream";
}

async function queryResumableOffset(
  token: string,
  sessionUri: string,
  totalSize: number
): Promise<{ status: "active"; nextOffset: number } | { status: "expired" } | { status: "complete"; response: Response }> {
  const probe = await driveFetch(sessionUri, token, {
    method: "PUT",
    headers: {
      "Content-Range": `bytes */${totalSize}`,
    },
  });
  if (probe.status === 200 || probe.status === 201) {
    return { status: "complete", response: probe };
  }
  if (probe.status === 308) {
    const endByte = parseRangeEndByte(probe.headers.get("Range"));
    return { status: "active", nextOffset: endByte !== null ? endByte + 1 : 0 };
  }
  if (probe.status === 400 || probe.status === 403 || probe.status === 404 || probe.status === 410) {
    return { status: "expired" };
  }
  throw new Error(`Could not resume media upload (${probe.status}).`);
}

function parseUploadedDriveResponse(
  uploaded: {
    id: string;
    name?: string;
    webViewLink?: string;
    mimeType?: string;
    size?: string;
  },
  safeName: string,
  safeMime: string,
  fallbackSize: number,
  folderName?: string | null
): UploadedDriveMedia {
  const name = uploaded.name || safeName;
  const route = folderName
    ? `panga/${DRIVE_MEDIA_FOLDER_NAME}/${folderName}/${name}`
    : `panga/${DRIVE_MEDIA_FOLDER_NAME}/${name}`;
  return {
    driveFileId: uploaded.id,
    driveUrl: uploaded.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(uploaded.id)}/view`,
    driveRoute: route,
    mimeType: uploaded.mimeType || safeMime,
    size: uploaded.size ? Number(uploaded.size) : fallbackSize,
  };
}

export async function uploadMediaResumableToDrive(
  token: string,
  blob: Blob,
  safeName: string,
  safeMime: string,
  opts?: { resumeKey?: string; chunkSizeBytes?: number; workspaceId?: string; workspaceName?: string }
): Promise<UploadedDriveMedia> {
  const normalizedMime = normalizeUploadMimeType(safeMime, blob.type);
  const totalSize = blob.size;
  const chunkSize = Math.max(256 * 1024, opts?.chunkSizeBytes ?? RESUMABLE_CHUNK_BYTES);
  const resolvedFolderName = opts?.workspaceId
    ? sanitizeDriveFolderSegment(opts.workspaceName || opts.workspaceId)
    : null;

  let stored = readStoredResumableSession(opts?.resumeKey);
  if (stored && stored.size !== totalSize) {
    stored = null;
    writeStoredResumableSession(opts?.resumeKey, null);
  }

  let sessionUri = stored?.sessionUri ?? "";
  let offset = 0;

  if (sessionUri) {
    try {
      const probed = await queryResumableOffset(token, sessionUri, totalSize);
      if (probed.status === "complete") {
        writeStoredResumableSession(opts?.resumeKey, null);
        const uploaded = (await probed.response.json()) as {
          id: string;
          name?: string;
          webViewLink?: string;
          mimeType?: string;
          size?: string;
        };
        return parseUploadedDriveResponse(uploaded, safeName, normalizedMime, totalSize, resolvedFolderName);
      }
      if (probed.status === "active") {
        offset = Math.min(totalSize, Math.max(0, probed.nextOffset));
      } else {
        sessionUri = "";
        writeStoredResumableSession(opts?.resumeKey, null);
      }
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) throw err;
      if (typeof navigator !== "undefined" && navigator.onLine === false) throw err;
      // Clear broken/CORS-blocked resumable session so retry starts a fresh upload instead of staying stuck.
      sessionUri = "";
      writeStoredResumableSession(opts?.resumeKey, null);
    }
  }

  let effectiveMime = normalizedMime;

  if (!sessionUri) {
    const targetFolder = opts?.workspaceId
      ? await ensureDriveWorkspaceMediaFolder(token, opts.workspaceId, opts.workspaceName || opts.workspaceId)
      : null;
    const folderId = targetFolder ? targetFolder.id : await ensureDriveMediaFolder(token);
    const startSession = (uploadMime: string) =>
      driveFetch(
        `${DRIVE_UPLOAD_API}?uploadType=resumable&fields=id,name,webViewLink,mimeType,size`,
        token,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Type": uploadMime,
            "X-Upload-Content-Length": String(totalSize),
          },
          body: JSON.stringify({
            name: safeName,
            mimeType: uploadMime,
            parents: [folderId],
          }),
        }
      );
    let startRes = await startSession(effectiveMime);
    if ((startRes.status === 400 || startRes.status === 415) && effectiveMime !== "application/octet-stream") {
      effectiveMime = "application/octet-stream";
      startRes = await startSession(effectiveMime);
    }
    if (!startRes.ok) {
      const text = await startRes.text().catch(() => "");
      throw new Error(`Could not start resumable upload for "${safeName}" (${startRes.status}): ${text || startRes.statusText}`);
    }
    sessionUri = startRes.headers.get("Location") || "";
    if (!sessionUri) {
      throw new Error(`Google Drive did not return a resumable upload session URL for "${safeName}".`);
    }
    offset = 0;
    writeStoredResumableSession(opts?.resumeKey, { sessionUri, size: totalSize, offset: 0 });
  }

  while (offset < totalSize) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new Error(`Upload paused offline for "${safeName}".`);
    }
    const end = Math.min(offset + chunkSize, totalSize);
    const chunk = blob.slice(offset, end);
    const res = await driveFetch(sessionUri, token, {
      method: "PUT",
      headers: {
        "Content-Type": effectiveMime,
        "Content-Range": `bytes ${offset}-${end - 1}/${totalSize}`,
      },
      body: chunk,
    });

    if (res.status === 308) {
      const ackEnd = parseRangeEndByte(res.headers.get("Range"));
      offset = ackEnd !== null ? Math.min(totalSize, ackEnd + 1) : end;
      writeStoredResumableSession(opts?.resumeKey, { sessionUri, size: totalSize, offset });
      continue;
    }

    if (res.status === 200 || res.status === 201) {
      writeStoredResumableSession(opts?.resumeKey, null);
      const uploaded = (await res.json()) as {
        id: string;
        name?: string;
        webViewLink?: string;
        mimeType?: string;
        size?: string;
      };
      return parseUploadedDriveResponse(uploaded, safeName, normalizedMime, totalSize, resolvedFolderName);
    }

    if (res.status === 404 || res.status === 410) {
      writeStoredResumableSession(opts?.resumeKey, null);
      throw new Error(`Resumable upload session expired for "${safeName}". Retry to restart upload.`);
    }

    const text = await res.text().catch(() => "");
    throw new Error(`Could not upload "${safeName}" to Google Drive (${res.status}): ${text || res.statusText}`);
  }

  writeStoredResumableSession(opts?.resumeKey, null);
  throw new Error(`Could not complete resumable upload for "${safeName}".`);
}

export async function uploadMediaFileToDrive(
  token: string,
  blob: Blob,
  fileName: string,
  mimeType: string,
  opts?: { resumeKey?: string; workspaceId?: string; workspaceName?: string }
): Promise<UploadedDriveMedia> {
  const safeName = fileName.trim() || `media-${Date.now()}`;
  const safeMime = normalizeUploadMimeType(mimeType, blob.type);

  if (blob.size > RESUMABLE_UPLOAD_THRESHOLD_BYTES) {
    return uploadMediaResumableToDrive(token, blob, safeName, safeMime, opts);
  }

  // Materialize bytes up front so mobile document/audio picker File handles stored in IndexedDB
  // never fail with NotReadableError during multipart upload.
  const materializedBlob =
    typeof blob.arrayBuffer === "function"
      ? new Blob([await blob.arrayBuffer()], { type: safeMime })
      : blob;

  const targetFolder = opts?.workspaceId
    ? await ensureDriveWorkspaceMediaFolder(token, opts.workspaceId, opts.workspaceName || opts.workspaceId)
    : null;
  const folderId = targetFolder ? targetFolder.id : await ensureDriveMediaFolder(token);

  const sendMultipart = async (partMime: string): Promise<Response> => {
    const boundary = `panga_media_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const metadataPart = JSON.stringify({
      name: safeName,
      mimeType: partMime,
      parents: [folderId],
    });
    const bodyBlob = new Blob(
      [
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n`,
        `--${boundary}\r\nContent-Type: ${partMime}\r\n\r\n`,
        materializedBlob,
        `\r\n--${boundary}--`,
      ],
      { type: `multipart/related; boundary=${boundary}` }
    );
    return driveFetch(
      `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,webViewLink,mimeType,size`,
      token,
      {
        method: "POST",
        headers: {
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body: bodyBlob,
      }
    );
  };

  let res = await sendMultipart(safeMime);

  // If Google Drive rejects a non-standard MIME type or multipart framing for non-image files,
  // retry cleanly as application/octet-stream (resumable for non-empty blobs, multipart for empty blobs).
  if ((res.status === 400 || res.status === 415) && safeMime !== "application/octet-stream") {
    if (materializedBlob.size > 0) {
      return uploadMediaResumableToDrive(token, materializedBlob, safeName, "application/octet-stream", opts);
    }
    res = await sendMultipart("application/octet-stream");
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not upload "${safeName}" to Google Drive (${res.status}): ${text || res.statusText}`);
  }

  const uploaded = (await res.json()) as {
    id: string;
    name?: string;
    webViewLink?: string;
    mimeType?: string;
    size?: string;
  };

  return parseUploadedDriveResponse(uploaded, safeName, safeMime, materializedBlob.size, targetFolder?.name ?? null);
}

export async function downloadMediaBlobFromDrive(token: string, driveFileId: string): Promise<Blob> {
  const res = await driveFetch(`${DRIVE_FILES_API}/${encodeURIComponent(driveFileId)}?alt=media`, token);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not download media from Google Drive (${res.status}): ${text || res.statusText}`);
  }
  return res.blob();
}

export async function deleteMediaFileFromDrive(token: string, driveFileId: string): Promise<void> {
  const res = await driveFetch(`${DRIVE_FILES_API}/${encodeURIComponent(driveFileId)}`, token, {
    method: "DELETE",
  });
  if (!res.ok && res.status !== 404) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not delete media file from Google Drive (${res.status}): ${text || res.statusText}`);
  }
}

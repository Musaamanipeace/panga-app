// src/sync/googleDriveMedia.ts
// Uploads, downloads, and deletes user image/audio files inside "panga/media" on Google Drive
// using the existing drive.file OAuth access token. Binary payloads live on Drive, never in JSON.

import { invalidateDriveAccessToken, trySilentRefreshToken } from "./googleAuth";
import { DriveAuthExpiredError, ensureDriveFolder, findDriveFolder } from "./googleDriveSync";
import { isUserBusy } from "./userIdle";

export const DRIVE_MEDIA_FOLDER_NAME = "media";
export const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 5 * 1024 * 1024;
export const RESUMABLE_CHUNK_BYTES = 1024 * 1024; // multiple of 256 KiB per Drive resumable spec
const RESUMABLE_SESSION_PREFIX = "panga_media_resumable_";
const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
const DRIVE_FILES_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";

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

async function queryResumableOffset(
  sessionUri: string,
  totalSize: number
): Promise<{ status: "active"; nextOffset: number } | { status: "expired" } | { status: "complete"; response: Response }> {
  const probe = await fetch(sessionUri, {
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
  if (probe.status === 404 || probe.status === 410) {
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
  fallbackSize: number
): UploadedDriveMedia {
  return {
    driveFileId: uploaded.id,
    driveUrl: uploaded.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(uploaded.id)}/view`,
    driveRoute: `panga/${DRIVE_MEDIA_FOLDER_NAME}/${uploaded.name || safeName}`,
    mimeType: uploaded.mimeType || safeMime,
    size: uploaded.size ? Number(uploaded.size) : fallbackSize,
  };
}

export async function uploadMediaResumableToDrive(
  token: string,
  blob: Blob,
  safeName: string,
  safeMime: string,
  opts?: { resumeKey?: string; chunkSizeBytes?: number }
): Promise<UploadedDriveMedia> {
  const totalSize = blob.size;
  const chunkSize = Math.max(256 * 1024, opts?.chunkSizeBytes ?? RESUMABLE_CHUNK_BYTES);

  let stored = readStoredResumableSession(opts?.resumeKey);
  if (stored && stored.size !== totalSize) {
    stored = null;
    writeStoredResumableSession(opts?.resumeKey, null);
  }

  let sessionUri = stored?.sessionUri ?? "";
  let offset = 0;

  if (sessionUri) {
    const probed = await queryResumableOffset(sessionUri, totalSize);
    if (probed.status === "complete") {
      writeStoredResumableSession(opts?.resumeKey, null);
      const uploaded = (await probed.response.json()) as {
        id: string;
        name?: string;
        webViewLink?: string;
        mimeType?: string;
        size?: string;
      };
      return parseUploadedDriveResponse(uploaded, safeName, safeMime, totalSize);
    }
    if (probed.status === "active") {
      offset = Math.min(totalSize, Math.max(0, probed.nextOffset));
    } else {
      sessionUri = "";
      writeStoredResumableSession(opts?.resumeKey, null);
    }
  }

  if (!sessionUri) {
    const folderId = await ensureDriveMediaFolder(token);
    const startRes = await driveFetch(
      `${DRIVE_UPLOAD_API}?uploadType=resumable&fields=id,name,webViewLink,mimeType,size`,
      token,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": safeMime,
          "X-Upload-Content-Length": String(totalSize),
        },
        body: JSON.stringify({
          name: safeName,
          mimeType: safeMime,
          parents: [folderId],
        }),
      }
    );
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
    const res = await fetch(sessionUri, {
      method: "PUT",
      headers: {
        "Content-Type": safeMime,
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
      return parseUploadedDriveResponse(uploaded, safeName, safeMime, totalSize);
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
  opts?: { resumeKey?: string }
): Promise<UploadedDriveMedia> {
  const safeName = fileName.trim() || `media-${Date.now()}`;
  const safeMime = mimeType || blob.type || "application/octet-stream";

  if (blob.size > RESUMABLE_UPLOAD_THRESHOLD_BYTES) {
    return uploadMediaResumableToDrive(token, blob, safeName, safeMime, opts);
  }

  const folderId = await ensureDriveMediaFolder(token);
  const boundary = `panga_media_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const metadataPart = JSON.stringify({
    name: safeName,
    mimeType: safeMime,
    parents: [folderId],
  });

  const bodyBlob = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n`,
      `--${boundary}\r\nContent-Type: ${safeMime}\r\n\r\n`,
      blob,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` }
  );

  const res = await driveFetch(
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

  return parseUploadedDriveResponse(uploaded, safeName, safeMime, blob.size);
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

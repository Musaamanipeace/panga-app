// src/data/workspaceShare.ts
// Sanitized workspace bundle export and additive import (.panga-workspace.json).
// Never includes AI API keys, OAuth tokens, AI chat history, local binary blobs, or other workspaces.

import { accountDb, ensureAccountDbReady } from "./accountDb";
import { isAccountSettingKey } from "./accountSettings";
import {
  PangaDB,
  db,
  getWorkspaceDbName,
  importDbState,
  isSensitiveSettingKey,
  notifyLocalDataMutated,
} from "./db";
import { getActiveWorkspaceId, listWorkspaces, type WorkspaceInfo } from "./workspaceState";
import { createWorkspace } from "./workspaces";

export const WORKSPACE_BUNDLE_FORMAT = "panga-workspace";

const SHARE_WORKSPACE_TABLES = [
  "projects",
  "taskLists",
  "taskListFolders",
  "tasks",
  "lists",
  "listItems",
  "linkFolders",
  "noteFolders",
  "links",
  "notes",
  "resources",
  "docEntries",
  "milestones",
  "issues",
  "contacts",
  "calendarEvents",
  "scheduleItems",
  "insights",
  "drafts",
  "trainOfThought",
  "mediaItems",
  "settings",
] as const;

const EXCLUDED_SETTING_KEYS = new Set([
  "appInitialized",
  "legacySeedPurged",
  "remindersMovedToAccount",
]);

export interface WorkspaceShareBundle {
  metadata: {
    format: typeof WORKSPACE_BUNDLE_FORMAT;
    version: "1.0";
    exportedAt: string;
    appName: "Panga";
  };
  workspace: {
    name: string;
  };
  data: Record<string, unknown[]>;
  reminders?: Record<string, unknown>[];
  reminderFolders?: Record<string, unknown>[];
}

export function slugifyWorkspaceName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "workspace";
}

function sanitizeSettingRow(row: { key?: unknown }): boolean {
  if (typeof row?.key !== "string" || !row.key) return false;
  if (EXCLUDED_SETTING_KEYS.has(row.key)) return false;
  if (isSensitiveSettingKey(row.key)) return false;
  if (isAccountSettingKey(row.key)) return false;
  return true;
}

function stripUserField<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  if (!row || typeof row !== "object") return row;
  const { userId: _u, ...rest } = row;
  return rest;
}

async function withReadWorkspaceDb<T>(
  workspaceId: string,
  fn: (conn: PangaDB) => Promise<T>,
): Promise<T> {
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    return fn(db);
  }
  const conn = new PangaDB(getWorkspaceDbName(workspaceId));
  try {
    await conn.open();
    return await fn(conn);
  } finally {
    conn.close();
  }
}

export async function exportWorkspaceBundle(
  workspaceId: string,
  options: { includeReminders?: boolean } = {},
): Promise<WorkspaceShareBundle> {
  const info = listWorkspaces().find((w) => w.id === workspaceId);
  if (!info) {
    throw new Error("Workspace not found.");
  }

  const data = await withReadWorkspaceDb(workspaceId, async (conn) => {
    const out: Record<string, unknown[]> = {};
    for (const tableName of SHARE_WORKSPACE_TABLES) {
      try {
        const rows = await (conn as unknown as Record<string, { toArray: () => Promise<any[]> }>)[
          tableName
        ].toArray();
        if (tableName === "settings") {
          out[tableName] = rows.filter(sanitizeSettingRow);
        } else {
          out[tableName] = rows.map(stripUserField);
        }
      } catch {
        out[tableName] = [];
      }
    }
    return out;
  });

  const bundle: WorkspaceShareBundle = {
    metadata: {
      format: WORKSPACE_BUNDLE_FORMAT,
      version: "1.0",
      exportedAt: new Date().toISOString(),
      appName: "Panga",
    },
    workspace: {
      name: info.name,
    },
    data,
  };

  if (options.includeReminders) {
    await ensureAccountDbReady();
    const allReminders = await accountDb.reminders.toArray();
    const matched = allReminders.filter((r) => r.workspaceId === workspaceId);
    if (matched.length > 0) {
      const folderIds = new Set(
        matched.map((r) => r.folderId).filter((id): id is string => Boolean(id)),
      );
      const folders =
        folderIds.size > 0
          ? (await accountDb.reminderFolders.toArray()).filter((f) => folderIds.has(f.id))
          : [];
      bundle.reminders = matched.map((r) => stripUserField(r as unknown as Record<string, unknown>));
      if (folders.length > 0) {
        bundle.reminderFolders = folders.map((f) =>
          stripUserField(f as unknown as Record<string, unknown>),
        );
      }
    }
  }

  return bundle;
}

export function buildWorkspaceShareFilename(workspaceName: string): string {
  return `${slugifyWorkspaceName(workspaceName)}.panga-workspace.json`;
}

export async function shareOrDownloadWorkspaceBundle(
  workspaceId: string,
  options: { includeReminders?: boolean } = {},
): Promise<{ method: "shared" | "downloaded" | "cancelled"; fileName: string }> {
  const bundle = await exportWorkspaceBundle(workspaceId, options);
  const fileName = buildWorkspaceShareFilename(bundle.workspace.name);
  const json = JSON.stringify(bundle, null, 2);
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });

  if (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof File !== "undefined"
  ) {
    try {
      const file = new File([blob], fileName, { type: "application/json" });
      const canShareFiles =
        typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] });
      if (canShareFiles) {
        await navigator.share({
          title: `${bundle.workspace.name} — Panga workspace`,
          files: [file],
        });
        return { method: "shared", fileName };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { method: "cancelled", fileName };
      }
      // Fall through cleanly to direct download below.
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { method: "downloaded", fileName };
}

export function parseWorkspaceBundle(rawText: string): WorkspaceShareBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Could not read workspace file. Make sure it is valid JSON.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid workspace bundle file.");
  }

  const obj = parsed as Record<string, unknown>;
  const meta = obj.metadata as Record<string, unknown> | undefined;
  const ws = obj.workspace as Record<string, unknown> | undefined;
  const data = obj.data;

  if (
    !meta ||
    meta.format !== WORKSPACE_BUNDLE_FORMAT ||
    !ws ||
    typeof ws.name !== "string" ||
    !ws.name.trim() ||
    !data ||
    typeof data !== "object" ||
    Array.isArray(data)
  ) {
    throw new Error(
      "This file is not a valid Panga shared workspace (.panga-workspace.json). Full account backups use Upload JSON instead.",
    );
  }

  const sanitizedData: Record<string, unknown[]> = {};
  for (const tableName of SHARE_WORKSPACE_TABLES) {
    const rawRows = (data as Record<string, unknown>)[tableName];
    if (!Array.isArray(rawRows)) continue;
    if (tableName === "settings") {
      sanitizedData[tableName] = rawRows.filter((row) =>
        sanitizeSettingRow((row ?? {}) as { key?: unknown }),
      );
    } else {
      sanitizedData[tableName] = rawRows;
    }
  }

  return {
    metadata: {
      format: WORKSPACE_BUNDLE_FORMAT,
      version: "1.0",
      exportedAt: typeof meta.exportedAt === "string" ? meta.exportedAt : new Date().toISOString(),
      appName: "Panga",
    },
    workspace: { name: ws.name.trim().slice(0, 60) },
    data: sanitizedData,
    reminders: Array.isArray(obj.reminders)
      ? (obj.reminders as Record<string, unknown>[])
      : undefined,
    reminderFolders: Array.isArray(obj.reminderFolders)
      ? (obj.reminderFolders as Record<string, unknown>[])
      : undefined,
  };
}

export function pickUniqueTopLevelWorkspaceName(desiredName: string): string {
  const existingTopLevel = new Set(
    listWorkspaces()
      .filter((w) => !w.parentWorkspaceId)
      .map((w) => w.name.trim().toLowerCase())
  );
  const base = desiredName.trim().slice(0, 60) || "Imported Workspace";
  if (!existingTopLevel.has(base.toLowerCase())) return base;
  for (let i = 1; i <= 99; i++) {
    const suffix = i === 1 ? " (imported)" : ` (imported ${i})`;
    const candidate = `${base.slice(0, 60 - suffix.length)}${suffix}`;
    if (!existingTopLevel.has(candidate.toLowerCase())) return candidate;
  }
  return `${base.slice(0, 48)} (${Date.now().toString(36)})`;
}

export async function remapAndSaveWorkspaceReminders(params: {
  workspaceId: string;
  reminderFolders?: Record<string, unknown>[];
  reminders?: Record<string, unknown>[];
}): Promise<void> {
  const hasReminders = Boolean(params.reminders && params.reminders.length > 0);
  const hasFolders = Boolean(params.reminderFolders && params.reminderFolders.length > 0);
  if (!hasReminders && !hasFolders) return;

  await ensureAccountDbReady();
  const uidSuffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  const folderIdMap = new Map<string, string>();
  if (params.reminderFolders?.length) {
    const remappedFolders = params.reminderFolders.map((f) => {
      const oldId = typeof f.id === "string" ? f.id : `rf_${uidSuffix}`;
      const nextId = `${oldId}_${uidSuffix}`;
      folderIdMap.set(oldId, nextId);
      return {
        ...f,
        id: nextId,
      };
    });
    for (const f of remappedFolders as Record<string, unknown>[]) {
      if (typeof f.parentFolderId === "string" && folderIdMap.has(f.parentFolderId)) {
        f.parentFolderId = folderIdMap.get(f.parentFolderId);
      } else {
        f.parentFolderId = null;
      }
    }
    await accountDb.reminderFolders.bulkPut(remappedFolders as any[]);
  }
  if (params.reminders?.length) {
    const tagged = params.reminders.map((r, idx) => {
      const oldId = typeof r.id === "string" ? r.id : `rem_${idx}`;
      const nextFolderId =
        typeof r.folderId === "string" && folderIdMap.has(r.folderId)
          ? folderIdMap.get(r.folderId)!
          : null;
      return {
        ...r,
        id: `${oldId}_${uidSuffix}_${idx}`,
        folderId: nextFolderId,
        workspaceId: params.workspaceId,
      };
    });
    await accountDb.reminders.bulkPut(tagged as any[]);
  }
}

export async function importWorkspaceBundle(rawText: string): Promise<WorkspaceInfo> {
  const bundle = parseWorkspaceBundle(rawText);
  const created = await createWorkspace(pickUniqueTopLevelWorkspaceName(bundle.workspace.name), {
    parentWorkspaceId: null,
  });

  await importDbState(bundle.data as Record<string, any[]>, { includeSecrets: false });
  await db.settings.put({ key: "appInitialized", value: true });

  await remapAndSaveWorkspaceReminders({
    workspaceId: created.id,
    reminderFolders: bundle.reminderFolders,
    reminders: bundle.reminders,
  });

  notifyLocalDataMutated();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }
  return created;
}

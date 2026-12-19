// src/cloud/publicBundle.ts
// Builds strictly sanitized text-only public workspace bundles (never includes media,
// API keys, tokens, Drive IDs, chat history, drafts, or user IDs) and saves a
// public bundle into a brand new editable local workspace with fresh IDs.

import { accountDb, ensureAccountDbReady } from "../data/accountDb";
import { db, getWorkspaceDbName, notifyLocalDataMutated, PangaDB } from "../data/db";
import { PANGA_APPS_UPDATED_EVENT } from "../data/events";
import { newId, now } from "../data/utils";
import { createWorkspace } from "../data/workspaces";
import {
  getActiveWorkspaceId,
  listWorkspaces,
  MAX_WORKSPACE_NAME_LENGTH,
} from "../data/workspaceState";
import { scanTextForSecrets } from "./publicSafety";
import {
  MAX_PUBLIC_BUNDLE_BYTES,
  type BundleCategory,
  type PublicBundle,
  type PublicBundleCounts,
  type SecretScanHit,
} from "./publicTypes";

const STRIPPED_KEYS = new Set([
  "userId",
  "owner_id",
  "ownerId",
  "author_id",
  "driveFileId",
  "driveUrl",
  "driveLink",
  "webViewLink",
  "webContentLink",
  "apiKey",
  "geminiApiKey",
  "token",
  "accessToken",
  "refreshToken",
  "secret",
  "password",
  "blob",
  "dataUrl",
  "avatarDataUrl",
  "attachments",
  "media",
  "mediaItems",
  "mediaBlobs",
  "chatHistory",
  "draft",
]);

function stripForbiddenFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripForbiddenFields);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (STRIPPED_KEYS.has(k)) continue;
      const lower = k.toLowerCase();
      if (
        lower.includes("apikey") ||
        lower.includes("api_key") ||
        lower.includes("token") ||
        lower.includes("secret") ||
        lower.includes("password") ||
        lower.includes("drivefileid") ||
        lower.includes("driveurl")
      ) {
        continue;
      }
      out[k] = stripForbiddenFields(v);
    }
    return out;
  }
  return value;
}

function cleanRow(row: unknown): Record<string, unknown> {
  const cleaned = stripForbiddenFields(row);
  return cleaned && typeof cleaned === "object" ? (cleaned as Record<string, unknown>) : {};
}

async function withWorkspaceDb<T>(workspaceId: string, fn: (conn: PangaDB) => Promise<T>): Promise<T> {
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    return fn(db);
  }
  const conn = new PangaDB(getWorkspaceDbName(workspaceId), workspaceId);
  try {
    await conn.open();
    return await fn(conn);
  } finally {
    conn.close();
  }
}

export function estimateBundleBytes(bundle: PublicBundle): number {
  const json = JSON.stringify(bundle);
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(json).byteLength;
  }
  return json.length;
}

export function computeBundleCounts(bundle: PublicBundle): PublicBundleCounts {
  return {
    tasks: bundle.tasks?.length ?? 0,
    notes: bundle.notes?.length ?? 0,
    lists: bundle.lists?.length ?? 0,
    links: bundle.links?.length ?? 0,
    clipboard: bundle.clipboard?.length ?? 0,
    vocabulary: bundle.vocabulary?.length ?? 0,
    reminders: bundle.reminders?.length ?? 0,
    thoughts: bundle.thoughts?.length ?? 0,
    dailyInsights: bundle.dailyInsights?.length ?? 0,
    trackRecord: bundle.trackRecord?.length ?? 0,
  };
}

export function scanPublicBundleForSecrets(bundle: PublicBundle): SecretScanHit[] {
  const hits: SecretScanHit[] = [];
  const checkArr = (label: string, arr?: Array<Record<string, unknown>>) => {
    if (!arr?.length) return;
    for (const row of arr) {
      const text = JSON.stringify(row);
      const found = scanTextForSecrets(text, label);
      for (const hit of found) {
        hits.push(hit);
        if (hits.length >= 25) return;
      }
    }
  };
  checkArr("Tasks", bundle.tasks);
  checkArr("Notes", bundle.notes);
  checkArr("Lists", bundle.listItems);
  checkArr("Links", bundle.links);
  checkArr("Clipboard", bundle.clipboard);
  checkArr("Vocabulary", bundle.vocabulary);
  checkArr("Reminders", bundle.reminders);
  checkArr("Thoughts", bundle.thoughts);
  checkArr("Daily insights", bundle.dailyInsights);
  checkArr("Track record", bundle.trackRecord);
  return hits;
}

export async function buildPublicWorkspaceBundle(
  workspaceId: string,
  title: string,
  categories: BundleCategory[],
): Promise<{
  bundle: PublicBundle;
  counts: PublicBundleCounts;
  sizeBytes: number;
  tooLarge: boolean;
  secretHits: SecretScanHit[];
}> {
  const wanted = new Set<BundleCategory>(categories);
  await ensureAccountDbReady();

  const bundle: PublicBundle = {
    version: 1,
    title: title.trim() || "Workspace",
    exportedAt: new Date().toISOString(),
    categories: Array.from(wanted),
  };

  await withWorkspaceDb(workspaceId, async (conn) => {
    if (wanted.has("tasks") || wanted.has("trackRecord")) {
      const allTasks = await conn.tasks.toArray().catch(() => []);
      if (wanted.has("tasks")) {
        bundle.taskListFolders = (await conn.taskListFolders.toArray().catch(() => [])).map(cleanRow);
        bundle.taskLists = (await conn.taskLists.toArray().catch(() => [])).map(cleanRow);
        bundle.tasks = allTasks.filter((t) => !t.archivedAt).map(cleanRow);
      }
      if (wanted.has("trackRecord")) {
        bundle.trackRecord = allTasks
          .filter((t) => t.status === "completed" || Boolean(t.completedAt))
          .map(cleanRow);
      }
    }

    if (wanted.has("notes")) {
      bundle.noteFolders = (await conn.noteFolders.toArray().catch(() => [])).map(cleanRow);
      bundle.notes = (await conn.notes.toArray().catch(() => [])).map(cleanRow);
    }

    if (wanted.has("lists")) {
      bundle.lists = (await conn.lists.toArray().catch(() => [])).map(cleanRow);
      bundle.listItems = (await conn.listItems.toArray().catch(() => [])).map(cleanRow);
    }

    if (wanted.has("links")) {
      bundle.linkFolders = (await conn.linkFolders.toArray().catch(() => [])).map(cleanRow);
      bundle.links = (await conn.links.toArray().catch(() => [])).map(cleanRow);
    }

    if (wanted.has("clipboard")) {
      const clips = await conn.resources
        .where("category")
        .equals("clipboard")
        .toArray()
        .catch(() => []);
      bundle.clipboard = clips.map(cleanRow);
    }

    if (wanted.has("thoughts")) {
      bundle.thoughts = (await conn.trainOfThought.toArray().catch(() => [])).map(cleanRow);
    }

    if (wanted.has("vocabulary")) {
      const wsVocab = await conn.vocabEntries.toArray().catch(() => []);
      const acctVocab = await accountDb.vocabEntries
        .filter((v) => {
          const wid = (v as { workspaceId?: string }).workspaceId;
          return !wid || wid === workspaceId;
        })
        .toArray()
        .catch(() => []);
      const seen = new Set<string>();
      const merged: Array<Record<string, unknown>> = [];
      for (const row of [...wsVocab, ...acctVocab]) {
        const id = typeof row.id === "string" ? row.id : "";
        if (id && seen.has(id)) continue;
        if (id) seen.add(id);
        merged.push(cleanRow(row));
      }
      bundle.vocabulary = merged;
    }
  });

  if (wanted.has("reminders")) {
    const folders = await accountDb.reminderFolders
      .filter((f) => {
        const wid = (f as { workspaceId?: string }).workspaceId;
        return !wid || wid === workspaceId;
      })
      .toArray()
      .catch(() => []);
    const rems = await accountDb.reminders
      .filter((r) => r.workspaceId === workspaceId)
      .toArray()
      .catch(() => []);
    bundle.reminderFolders = folders.map(cleanRow);
    bundle.reminders = rems.map(cleanRow);
  }

  if (wanted.has("dailyInsights")) {
    const insights = await accountDb.dailyInsights.toArray().catch(() => []);
    bundle.dailyInsights = insights.map(cleanRow);
  }

  const counts = computeBundleCounts(bundle);
  const sizeBytes = estimateBundleBytes(bundle);
  const secretHits = scanPublicBundleForSecrets(bundle);
  return {
    bundle,
    counts,
    sizeBytes,
    tooLarge: sizeBytes > MAX_PUBLIC_BUNDLE_BYTES,
    secretHits,
  };
}

function makeUniqueWorkspaceName(baseTitle: string): string {
  const existingNames = new Set(
    listWorkspaces()
      .filter((w) => !w.deletedAt)
      .map((w) => w.name.trim().toLowerCase()),
  );
  const base = (baseTitle.trim() || "Saved workspace").slice(0, MAX_WORKSPACE_NAME_LENGTH);
  if (!existingNames.has(base.toLowerCase())) return base;
  for (let i = 2; i < 100; i++) {
    const suffix = ` (${i})`;
    const candidate = `${base.slice(0, MAX_WORKSPACE_NAME_LENGTH - suffix.length)}${suffix}`;
    if (!existingNames.has(candidate.toLowerCase())) return candidate;
  }
  return base.slice(0, MAX_WORKSPACE_NAME_LENGTH);
}

/**
 * Saves selected categories from a public bundle into a brand new editable
 * local workspace with freshly generated IDs. Never copies media or secrets.
 */
export async function savePublicBundleAsNewWorkspace(
  bundle: PublicBundle,
  desiredTitle: string,
  categories: BundleCategory[],
  reminderStartDate?: string | null,
): Promise<{ workspaceId: string; name: string }> {
  const wanted = new Set<BundleCategory>(categories);
  const name = makeUniqueWorkspaceName(desiredTitle || bundle.title || "Saved workspace");
  const ws = await createWorkspace(name);
  const ts = now();
  const mapId = (store: Map<string, string>, oldId: unknown): string => {
    const key = typeof oldId === "string" && oldId ? oldId : newId();
    let mapped = store.get(key);
    if (!mapped) {
      mapped = newId();
      store.set(key, mapped);
    }
    return mapped;
  };

  await withWorkspaceDb(ws.id, async (conn) => {
    if (wanted.has("tasks")) {
      const folderMap = new Map<string, string>();
      const listMap = new Map<string, string>();
      const taskMap = new Map<string, string>();

      for (const f of bundle.taskListFolders ?? []) {
        const cleaned = cleanRow(f);
        await conn.taskListFolders.put({
          ...cleaned,
          id: mapId(folderMap, f.id),
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
      for (const l of bundle.taskLists ?? []) {
        const cleaned = cleanRow(l);
        await conn.taskLists.put({
          ...cleaned,
          id: mapId(listMap, l.id),
          folderId: typeof l.folderId === "string" ? folderMap.get(l.folderId) ?? null : null,
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
      for (const t of bundle.tasks ?? []) {
        mapId(taskMap, t.id);
      }
      for (const t of bundle.tasks ?? []) {
        const cleaned = cleanRow(t);
        await conn.tasks.put({
          ...cleaned,
          id: mapId(taskMap, t.id),
          taskListId: typeof t.taskListId === "string" ? listMap.get(t.taskListId) ?? null : null,
          parentTaskId: typeof t.parentTaskId === "string" ? taskMap.get(t.parentTaskId) ?? null : null,
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
    }

    if (wanted.has("notes")) {
      const folderMap = new Map<string, string>();
      for (const f of bundle.noteFolders ?? []) {
        const cleaned = cleanRow(f);
        await conn.noteFolders.put({
          ...cleaned,
          id: mapId(folderMap, f.id),
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
      for (const n of bundle.notes ?? []) {
        const cleaned = cleanRow(n);
        await conn.notes.put({
          ...cleaned,
          id: newId(),
          folderId: typeof n.folderId === "string" ? folderMap.get(n.folderId) ?? null : null,
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
    }

    if (wanted.has("lists")) {
      const listMap = new Map<string, string>();
      for (const l of bundle.lists ?? []) {
        const cleaned = cleanRow(l);
        await conn.lists.put({
          ...cleaned,
          id: mapId(listMap, l.id),
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
      for (const item of bundle.listItems ?? []) {
        const mappedList = typeof item.listId === "string" ? listMap.get(item.listId) : undefined;
        if (!mappedList) continue;
        const cleaned = cleanRow(item);
        await conn.listItems.put({
          ...cleaned,
          id: newId(),
          listId: mappedList,
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
    }

    if (wanted.has("links")) {
      const folderMap = new Map<string, string>();
      for (const f of bundle.linkFolders ?? []) {
        const cleaned = cleanRow(f);
        await conn.linkFolders.put({
          ...cleaned,
          id: mapId(folderMap, f.id),
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
      for (const lk of bundle.links ?? []) {
        const cleaned = cleanRow(lk);
        await conn.links.put({
          ...cleaned,
          id: newId(),
          folderId: typeof lk.folderId === "string" ? folderMap.get(lk.folderId) ?? null : null,
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
    }

    if (wanted.has("clipboard")) {
      for (const c of bundle.clipboard ?? []) {
        const cleaned = cleanRow(c);
        await conn.resources.put({
          ...cleaned,
          id: newId(),
          category: "clipboard",
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
    }

    if (wanted.has("thoughts")) {
      for (const th of bundle.thoughts ?? []) {
        const cleaned = cleanRow(th);
        await conn.trainOfThought.put({
          ...cleaned,
          id: newId(),
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
    }

    if (wanted.has("vocabulary")) {
      await ensureAccountDbReady();
      for (const v of bundle.vocabulary ?? []) {
        const cleaned = cleanRow(v);
        await accountDb.vocabEntries.put({
          ...cleaned,
          id: newId(),
          workspaceId: ws.id,
          createdAt: ts,
          updatedAt: ts,
        } as never);
      }
    }
  });

  if (wanted.has("reminders") && bundle.reminders?.length) {
    await ensureAccountDbReady();
    const folderMap = new Map<string, string>();
    for (const f of bundle.reminderFolders ?? []) {
      const cleaned = cleanRow(f);
      await accountDb.reminderFolders.put({
        ...cleaned,
        id: mapId(folderMap, f.id),
        workspaceId: ws.id,
        createdAt: ts,
        updatedAt: ts,
      } as never);
    }

    const startMs = reminderStartDate ? Date.parse(`${reminderStartDate}T09:00:00`) : NaN;
    const validDueDates = bundle.reminders
      .map((r) => (typeof r.dueAt === "number" ? r.dueAt : typeof r.dueAt === "string" ? Date.parse(r.dueAt) : NaN))
      .filter((n) => Number.isFinite(n));
    const earliestDue = validDueDates.length ? Math.min(...validDueDates) : NaN;
    const deltaMs = Number.isFinite(startMs) && Number.isFinite(earliestDue) ? startMs - earliestDue : 0;

    for (const r of bundle.reminders) {
      const cleaned = cleanRow(r);
      const rawDue = typeof r.dueAt === "number" ? r.dueAt : typeof r.dueAt === "string" ? Date.parse(r.dueAt) : NaN;
      const nextDue = Number.isFinite(rawDue) ? rawDue + deltaMs : ts + 86_400_000;
      await accountDb.reminders.put({
        ...cleaned,
        id: newId(),
        workspaceId: ws.id,
        folderId: typeof r.folderId === "string" ? folderMap.get(r.folderId) ?? null : null,
        dueAt: nextDue,
        createdAt: ts,
        updatedAt: ts,
      } as never);
    }
  }

  notifyLocalDataMutated();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PANGA_APPS_UPDATED_EVENT));
    window.dispatchEvent(new Event("panga-workspaces-updated"));
  }
  return { workspaceId: ws.id, name: ws.name };
}

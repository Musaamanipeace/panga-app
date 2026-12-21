// src/data/workspaceState.ts
// Leaf module (only depends on the session id helper) that remembers which
// workspaces exist for the current account and which one is active. db.ts reads
// it at construction time to pick the IndexedDB name, so it must stay import-light.

import { getSessionUserId } from "../auth/sessionUserId";

export const DEFAULT_WORKSPACE_ID = "main";
export const DEFAULT_WORKSPACE_NAME = "Main";
export const MAX_WORKSPACE_NAME_LENGTH = 40;
export const DELETED_WORKSPACE_RETENTION_DAYS = 30;
export const DELETED_WORKSPACE_RETENTION_MS =
  DELETED_WORKSPACE_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export type WorkspaceTemplateId = "developer" | "daily-routine" | "social-events";

export interface WorkspaceInfo {
  id: string;
  name: string;
  parentWorkspaceId?: string | null;
  archived?: boolean;
  deletedAt?: number;
  templateId?: WorkspaceTemplateId;
}

const VALID_TEMPLATE_IDS = new Set<string>(["developer", "daily-routine", "social-events"]);

const LIST_KEY = "panga_workspaces";
const ACTIVE_KEY = "panga_active_workspace";

function scoped(key: string): string {
  return `${key}_${getSessionUserId() ?? "guest"}`;
}

function hasStorage(): boolean {
  return typeof window !== "undefined" && !!window.localStorage;
}

function normalizeEntry(raw: unknown): WorkspaceInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<WorkspaceInfo>;
  if (typeof candidate.id !== "string" || typeof candidate.name !== "string") return null;
  const out: WorkspaceInfo = { id: candidate.id, name: candidate.name };
  if (typeof candidate.parentWorkspaceId === "string" && candidate.parentWorkspaceId) {
    out.parentWorkspaceId = candidate.parentWorkspaceId;
  } else if (candidate.parentWorkspaceId === null) {
    out.parentWorkspaceId = null;
  }
  if (candidate.archived === true && candidate.id !== DEFAULT_WORKSPACE_ID) {
    out.archived = true;
  }
  if (
    candidate.id !== DEFAULT_WORKSPACE_ID &&
    typeof candidate.deletedAt === "number" &&
    Number.isFinite(candidate.deletedAt) &&
    candidate.deletedAt > 0
  ) {
    out.deletedAt = candidate.deletedAt;
  }
  if (typeof candidate.templateId === "string" && VALID_TEMPLATE_IDS.has(candidate.templateId)) {
    out.templateId = candidate.templateId as WorkspaceTemplateId;
  }
  return out;
}

function readList(): WorkspaceInfo[] {
  if (!hasStorage()) return [{ id: DEFAULT_WORKSPACE_ID, name: DEFAULT_WORKSPACE_NAME }];
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(localStorage.getItem(scoped(LIST_KEY)) ?? "null");
  } catch {
    parsed = null;
  }
  const items = Array.isArray(parsed)
    ? (parsed as unknown[]).map(normalizeEntry).filter((w): w is WorkspaceInfo => w !== null)
    : [];
  if (!items.some((w) => w.id === DEFAULT_WORKSPACE_ID)) {
    items.unshift({ id: DEFAULT_WORKSPACE_ID, name: DEFAULT_WORKSPACE_NAME });
  }
  return items;
}

function writeList(items: WorkspaceInfo[]): void {
  if (!hasStorage()) return;
  localStorage.setItem(scoped(LIST_KEY), JSON.stringify(items));
}

export function isWorkspaceDeleted(w: Pick<WorkspaceInfo, "id" | "deletedAt">): boolean {
  return (
    w.id !== DEFAULT_WORKSPACE_ID &&
    typeof w.deletedAt === "number" &&
    Number.isFinite(w.deletedAt) &&
    w.deletedAt > 0
  );
}

export function isWorkspaceArchived(
  w: Pick<WorkspaceInfo, "id" | "archived" | "deletedAt">
): boolean {
  return w.id !== DEFAULT_WORKSPACE_ID && w.archived === true && !isWorkspaceDeleted(w);
}

export function getDeletedWorkspaceDaysLeft(deletedAt: number, now: number = Date.now()): number {
  const remainingMs = deletedAt + DELETED_WORKSPACE_RETENTION_MS - now;
  return Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
}

/** Returns every stored workspace entry including soft-deleted entries. */
export function listAllWorkspaceEntries(): WorkspaceInfo[] {
  return readList();
}

/** Returns non-deleted workspaces (active and archived). */
export function listWorkspaces(): WorkspaceInfo[] {
  return readList().filter((w) => !isWorkspaceDeleted(w));
}

export function listActiveWorkspaces(): WorkspaceInfo[] {
  return readList().filter((w) => !isWorkspaceArchived(w) && !isWorkspaceDeleted(w));
}

export function listArchivedWorkspaces(): WorkspaceInfo[] {
  return readList().filter((w) => isWorkspaceArchived(w));
}

export function listDeletedWorkspaces(): WorkspaceInfo[] {
  return readList().filter((w) => isWorkspaceDeleted(w));
}

export function getActiveWorkspaceId(): string {
  if (!hasStorage()) return DEFAULT_WORKSPACE_ID;
  const id = localStorage.getItem(scoped(ACTIVE_KEY));
  const items = readList();
  return id && items.some((w) => w.id === id && !isWorkspaceDeleted(w))
    ? id
    : DEFAULT_WORKSPACE_ID;
}

export function getActiveWorkspace(): WorkspaceInfo {
  const id = getActiveWorkspaceId();
  return (
    readList().find((w) => w.id === id) ?? {
      id: DEFAULT_WORKSPACE_ID,
      name: DEFAULT_WORKSPACE_NAME,
    }
  );
}

export function getWorkspaceById(id: string): WorkspaceInfo | undefined {
  return readList().find((w) => w.id === id);
}

/** Returns IDs of all descendant sub-workspaces under `parentId` (cycle-safe BFS). */
export function listDescendantWorkspaceIds(parentId: string, activeOnly = true): string[] {
  const items = activeOnly ? listActiveWorkspaces() : listWorkspaces();
  const out: string[] = [];
  const visited = new Set<string>([parentId]);
  const queue = [parentId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const w of items) {
      if (w.parentWorkspaceId === cur && !visited.has(w.id)) {
        visited.add(w.id);
        out.push(w.id);
        queue.push(w.id);
      }
    }
  }
  return out;
}

export function setActiveWorkspaceId(id: string): void {
  if (!hasStorage()) return;
  localStorage.setItem(scoped(ACTIVE_KEY), id);
}

function newWorkspaceId(): string {
  return "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function normalizeWorkspaceParentId(parentWorkspaceId?: string | null): string | null {
  if (!parentWorkspaceId || parentWorkspaceId === DEFAULT_WORKSPACE_ID) return null;
  return parentWorkspaceId;
}

export function findDuplicateSiblingWorkspace(
  name: string,
  parentWorkspaceId?: string | null,
  excludeId?: string
): WorkspaceInfo | undefined {
  const cleanLower = name.trim().toLowerCase();
  if (!cleanLower) return undefined;
  const targetParent = normalizeWorkspaceParentId(parentWorkspaceId);
  return listWorkspaces().find(
    (w) =>
      w.id !== excludeId &&
      !isWorkspaceArchived(w) &&
      normalizeWorkspaceParentId(w.parentWorkspaceId) === targetParent &&
      w.name.trim().toLowerCase() === cleanLower
  );
}

export function assertUniqueSiblingWorkspaceName(
  name: string,
  parentWorkspaceId?: string | null,
  excludeId?: string
): string {
  const clean = name.trim();
  if (!clean) {
    throw new Error("Workspace name cannot be empty.");
  }
  if (clean.length > MAX_WORKSPACE_NAME_LENGTH) {
    throw new Error(`Workspace name must be ${MAX_WORKSPACE_NAME_LENGTH} characters or fewer.`);
  }
  const targetParent = normalizeWorkspaceParentId(parentWorkspaceId);
  const dup = findDuplicateSiblingWorkspace(clean, targetParent, excludeId);
  if (dup) {
    const parentName = targetParent
      ? listWorkspaces().find((w) => w.id === targetParent)?.name ?? "that parent workspace"
      : null;
    throw new Error(
      parentName
        ? `A workspace named "${dup.name}" already exists under "${parentName}".`
        : `A workspace named "${dup.name}" already exists.`
    );
  }
  return clean;
}

export function addWorkspaceEntry(
  name: string,
  options?: { parentWorkspaceId?: string | null; id?: string; templateId?: WorkspaceTemplateId }
): WorkspaceInfo {
  const targetParent = normalizeWorkspaceParentId(options?.parentWorkspaceId);
  const cleanName = assertUniqueSiblingWorkspaceName(name, targetParent, options?.id);
  const info: WorkspaceInfo = {
    id: options?.id ?? newWorkspaceId(),
    name: cleanName,
  };
  if (targetParent) {
    info.parentWorkspaceId = targetParent;
  }
  if (options?.templateId) {
    info.templateId = options.templateId;
  }
  writeList([...readList(), info]);
  return info;
}

export function renameWorkspaceEntry(id: string, name: string): void {
  const items = readList();
  const existing = items.find((w) => w.id === id);
  if (!existing) return;
  const clean = assertUniqueSiblingWorkspaceName(name, existing.parentWorkspaceId ?? null, id);
  writeList(items.map((w) => (w.id === id ? { ...w, name: clean } : w)));
}

export function setWorkspaceParentEntry(id: string, parentWorkspaceId: string | null): void {
  if (id === DEFAULT_WORKSPACE_ID) return;
  const items = readList();
  const existing = items.find((w) => w.id === id);
  if (!existing) return;
  const targetParent = normalizeWorkspaceParentId(parentWorkspaceId);
  // Prevent cycles: walk ancestors from proposed parent
  let cursor = targetParent;
  let guard = 0;
  while (cursor && guard++ < 25) {
    if (cursor === id) return;
    cursor = items.find((w) => w.id === cursor)?.parentWorkspaceId ?? null;
  }
  assertUniqueSiblingWorkspaceName(existing.name, targetParent, id);
  writeList(
    items.map((w) => {
      if (w.id !== id) return w;
      const next: WorkspaceInfo = {
        id: w.id,
        name: w.name,
        ...(w.archived ? { archived: true } : {}),
        ...(w.templateId ? { templateId: w.templateId } : {}),
      };
      if (targetParent) {
        next.parentWorkspaceId = targetParent;
      }
      return next;
    })
  );
}

export function setWorkspacesParentEntries(ids: string[], parentWorkspaceId: string | null): number {
  const uniqueIds = [...new Set(ids)].filter((id) => id !== DEFAULT_WORKSPACE_ID);
  if (uniqueIds.length === 0) return 0;

  const items = readList();
  const targetParent = normalizeWorkspaceParentId(parentWorkspaceId);
  const targetSet = new Set(uniqueIds);

  if (targetParent) {
    if (targetSet.has(targetParent)) {
      throw new Error("A workspace cannot be moved under itself.");
    }
    for (const id of uniqueIds) {
      let cursor: string | null | undefined = targetParent;
      let guard = 0;
      while (cursor && guard++ < 25) {
        if (cursor === id) {
          throw new Error("Cannot move a workspace under its own subworkspace.");
        }
        cursor = items.find((w) => w.id === cursor)?.parentWorkspaceId ?? null;
      }
    }
  }

  const seenBatchNames = new Set<string>();
  let changed = 0;
  for (const id of uniqueIds) {
    const existing = items.find((w) => w.id === id);
    if (!existing) continue;
    const cleanLower = existing.name.trim().toLowerCase();
    if (seenBatchNames.has(cleanLower)) {
      throw new Error(`Multiple selected workspaces are named "${existing.name}".`);
    }
    seenBatchNames.add(cleanLower);
    const conflict = items.find(
      (w) =>
        !targetSet.has(w.id) &&
        normalizeWorkspaceParentId(w.parentWorkspaceId) === targetParent &&
        w.name.trim().toLowerCase() === cleanLower
    );
    if (conflict) {
      const parentName = targetParent
        ? items.find((w) => w.id === targetParent)?.name ?? "that parent workspace"
        : null;
      throw new Error(
        parentName
          ? `A workspace named "${conflict.name}" already exists under "${parentName}".`
          : `A top-level workspace named "${conflict.name}" already exists.`
      );
    }
    if (normalizeWorkspaceParentId(existing.parentWorkspaceId) !== targetParent) {
      changed++;
    }
  }

  if (changed === 0) return 0;

  writeList(
    items.map((w) => {
      if (!targetSet.has(w.id)) return w;
      const next: WorkspaceInfo = {
        id: w.id,
        name: w.name,
        ...(w.archived ? { archived: true } : {}),
        ...(w.templateId ? { templateId: w.templateId } : {}),
      };
      if (targetParent) {
        next.parentWorkspaceId = targetParent;
      }
      return next;
    })
  );
  return changed;
}

export function setWorkspacesArchivedEntries(ids: string[], archived: boolean): number {
  const targetIds = new Set(ids.filter((id) => id !== DEFAULT_WORKSPACE_ID));
  if (targetIds.size === 0) return 0;
  let changed = 0;
  const next = readList().map((w) => {
    if (!targetIds.has(w.id) || isWorkspaceDeleted(w)) return w;
    const currentlyArchived = isWorkspaceArchived(w);
    if (currentlyArchived === archived) return w;
    changed++;
    const updated: WorkspaceInfo = {
      id: w.id,
      name: w.name,
      ...(w.parentWorkspaceId !== undefined ? { parentWorkspaceId: w.parentWorkspaceId } : {}),
      ...(w.templateId ? { templateId: w.templateId } : {}),
    };
    if (archived) updated.archived = true;
    return updated;
  });
  if (changed > 0) writeList(next);
  return changed;
}

export function setWorkspaceArchivedEntry(id: string, archived: boolean): boolean {
  return setWorkspacesArchivedEntries([id], archived) > 0;
}

export function softDeleteWorkspaceEntries(ids: string[], now: number = Date.now()): number {
  const targetIds = new Set(ids.filter((id) => id !== DEFAULT_WORKSPACE_ID));
  if (targetIds.size === 0) return 0;
  const items = readList();
  const byId = new Map(items.map((w) => [w.id, w]));

  const resolveSurvivingParent = (parentId?: string | null): string | null => {
    let cursor = parentId ?? null;
    const seen = new Set<string>();
    while (cursor && targetIds.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      cursor = byId.get(cursor)?.parentWorkspaceId ?? null;
    }
    return cursor && cursor !== DEFAULT_WORKSPACE_ID ? cursor : null;
  };

  let changed = 0;
  const next = items.map((w) => {
    if (targetIds.has(w.id) && !isWorkspaceDeleted(w)) {
      changed++;
      return {
        ...w,
        deletedAt: now,
      };
    }
    if (!targetIds.has(w.id) && w.parentWorkspaceId && targetIds.has(w.parentWorkspaceId)) {
      const nextParent = resolveSurvivingParent(w.parentWorkspaceId);
      const updated: WorkspaceInfo = {
        id: w.id,
        name: w.name,
        ...(w.archived ? { archived: true } : {}),
        ...(w.deletedAt ? { deletedAt: w.deletedAt } : {}),
        ...(w.templateId ? { templateId: w.templateId } : {}),
      };
      if (nextParent) updated.parentWorkspaceId = nextParent;
      return updated;
    }
    return w;
  });
  if (changed > 0) writeList(next);
  return changed;
}

export function restoreDeletedWorkspaceEntry(id: string): boolean {
  if (id === DEFAULT_WORKSPACE_ID) return false;
  let changed = false;
  const next = readList().map((w) => {
    if (w.id !== id || !isWorkspaceDeleted(w)) return w;
    changed = true;
    const restored: WorkspaceInfo = {
      id: w.id,
      name: w.name,
      ...(w.parentWorkspaceId !== undefined ? { parentWorkspaceId: w.parentWorkspaceId } : {}),
      ...(w.templateId ? { templateId: w.templateId } : {}),
    };
    return restored;
  });
  if (changed) writeList(next);
  return changed;
}

export function removeWorkspaceEntry(id: string): void {
  if (id === DEFAULT_WORKSPACE_ID) return;
  const items = readList();
  const target = items.find((w) => w.id === id);
  const nextParent = target?.parentWorkspaceId ?? null;
  writeList(
    items
      .filter((w) => w.id !== id)
      .map((w) => {
        if (w.parentWorkspaceId !== id) return w;
        const updated: WorkspaceInfo = {
          id: w.id,
          name: w.name,
          ...(w.archived ? { archived: true } : {}),
          ...(w.deletedAt ? { deletedAt: w.deletedAt } : {}),
          ...(w.templateId ? { templateId: w.templateId } : {}),
        };
        if (nextParent) updated.parentWorkspaceId = nextParent;
        return updated;
      })
  );
}

export function getWorkspacePath(id: string, items: WorkspaceInfo[] = readList()): WorkspaceInfo[] {
  const byId = new Map(items.map((w) => [w.id, w]));
  const chain: WorkspaceInfo[] = [];
  const seen = new Set<string>();
  let cur = byId.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentWorkspaceId ? byId.get(cur.parentWorkspaceId) : undefined;
  }
  return chain;
}

export function getWorkspaceDepth(id: string, items: WorkspaceInfo[] = readList()): number {
  return Math.max(0, getWorkspacePath(id, items).length - 1);
}

export function formatWorkspaceLabel(w: WorkspaceInfo, items: WorkspaceInfo[] = readList()): string {
  if (w.id === DEFAULT_WORKSPACE_ID) {
    return w.name === DEFAULT_WORKSPACE_NAME ? "Global" : w.name;
  }
  const path = getWorkspacePath(w.id, items);
  return path.map((x) => x.name).join(" / ") || w.name;
}

/** Replace the whole workspace list (used when restoring a snapshot). */
export function replaceWorkspaceEntries(items: WorkspaceInfo[]): void {
  writeList(items.map(normalizeEntry).filter((w): w is WorkspaceInfo => w !== null));
}

/** Merge remote workspace metadata without ever altering the active workspace or session. */
export function mergeWorkspaceEntriesPreservingActive(remoteItems: WorkspaceInfo[]): boolean {
  const current = readList();
  const activeId = getActiveWorkspaceId();
  const byId = new Map(current.map((w) => [w.id, w]));
  let changed = false;

  for (const raw of remoteItems) {
    const norm = normalizeEntry(raw);
    if (!norm) continue;
    const prev = byId.get(norm.id);
    if (!prev) {
      byId.set(norm.id, norm);
      changed = true;
      continue;
    }
    const nextEntry: WorkspaceInfo = {
      id: norm.id,
      name: norm.name,
      ...(norm.parentWorkspaceId !== undefined ? { parentWorkspaceId: norm.parentWorkspaceId } : {}),
      // Never archive the currently active workspace underneath the user during background sync.
      ...(norm.archived === true && norm.id !== DEFAULT_WORKSPACE_ID && norm.id !== activeId
        ? { archived: true }
        : prev.archived && norm.id === activeId
          ? { archived: true }
          : {}),
    };
    if (
      prev.name !== nextEntry.name ||
      (prev.parentWorkspaceId ?? null) !== (nextEntry.parentWorkspaceId ?? null) ||
      Boolean(prev.archived) !== Boolean(nextEntry.archived)
    ) {
      byId.set(norm.id, nextEntry);
      changed = true;
    }
  }

  if (changed) {
    writeList([...byId.values()]);
  }
  return changed;
}

/** IndexedDB name suffix for a workspace; the default workspace keeps the legacy name. */
export function workspaceDbSuffix(id: string = getActiveWorkspaceId()): string {
  return id === DEFAULT_WORKSPACE_ID ? "" : `__ws_${id}`;
}

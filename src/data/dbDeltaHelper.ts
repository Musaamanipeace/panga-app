// src/data/dbDeltaHelper.ts
// Shared pure row comparison and delta planning helper for per-record remote sync.

import { tombstoneKey, type HistoryScope } from "./historyCore";

export interface TableDeltaPlan {
  toPut: any[];
  toDelete: string[];
  held: Array<{ id: string; op: "upsert" | "delete"; row?: any; deletedAt?: number; base?: any }>;
  changedIds: string[];
}

export function deltaRowTimestamp(row: any): number {
  if (!row || typeof row !== "object") return 0;
  return Math.max(
    typeof row.updatedAt === "number" ? row.updatedAt : 0,
    typeof row.createdAt === "number" ? row.createdAt : 0
  );
}

export function stableDeepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!stableDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA).filter((k) => recA[k] !== undefined);
  const keysB = Object.keys(recB).filter((k) => recB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recB, k)) return false;
    if (!stableDeepEqual(recA[k], recB[k])) return false;
  }
  return true;
}

export function planTableDelta(params: {
  tableName: string;
  keyField?: string;
  scope: HistoryScope;
  workspaceId: string | null;
  localRows: any[];
  remoteRows: any[];
  tombstones?: Record<string, number>;
  isHeld?: (id: string) => boolean;
}): TableDeltaPlan {
  const {
    tableName,
    keyField = "id",
    scope,
    workspaceId,
    localRows,
    remoteRows,
    tombstones = {},
    isHeld,
  } = params;

  const localById = new Map<string, any>();
  for (const row of localRows) {
    const id = row && typeof row[keyField] === "string" ? row[keyField] : "";
    if (id) localById.set(id, row);
  }

  const toPut: any[] = [];
  const toDelete: string[] = [];
  const held: TableDeltaPlan["held"] = [];
  const changedIds: string[] = [];
  const seenRemoteIds = new Set<string>();

  for (const remoteRow of remoteRows) {
    const id = remoteRow && typeof remoteRow[keyField] === "string" ? remoteRow[keyField] : "";
    if (!id) continue;
    seenRemoteIds.add(id);

    const tKey = tombstoneKey(scope, workspaceId, tableName, id);
    const deletedAt = tombstones[tKey];
    if (typeof deletedAt === "number" && deletedAt > deltaRowTimestamp(remoteRow)) {
      continue;
    }

    const existing = localById.get(id);
    if (existing && stableDeepEqual(existing, remoteRow)) {
      continue;
    }

    if (isHeld?.(id)) {
      held.push({ id, op: "upsert", row: remoteRow, base: existing });
      continue;
    }

    toPut.push(remoteRow);
    changedIds.push(id);
  }

  if (Object.keys(tombstones).length > 0) {
    for (const [id, localRow] of localById.entries()) {
      const tKey = tombstoneKey(scope, workspaceId, tableName, id);
      const deletedAt = tombstones[tKey];
      if (typeof deletedAt === "number" && deletedAt > deltaRowTimestamp(localRow)) {
        if (isHeld?.(id)) {
          held.push({ id, op: "delete", deletedAt, base: localRow });
          continue;
        }
        toDelete.push(id);
        changedIds.push(id);
      }
    }
  }

  return { toPut, toDelete, held, changedIds };
}

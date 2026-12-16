// src/sync/openEditorHold.ts
// Tracks records currently open inside an editor and holds incoming remote updates
// (`pendingRemote`) until the editor closes or blurs.

import { getActiveWorkspaceId } from "../data/workspaceState";

export type OpenEditorScope = "workspace" | "account";

export interface OpenEditorRef {
  scope?: OpenEditorScope;
  workspaceId?: string | null;
  store: string;
  id: string;
}

export interface PendingRemoteRecord<T = any> {
  scope: OpenEditorScope;
  workspaceId: string | null;
  store: string;
  id: string;
  op: "upsert" | "delete";
  row?: T;
  deletedAt?: number;
  /** Local row at the moment the remote change was held. */
  base?: T;
}

type PendingFlusher = (entries: PendingRemoteRecord[]) => Promise<void>;

const openCounts = new Map<string, number>();
const pendingByKey = new Map<string, PendingRemoteRecord>();
let pendingFlusher: PendingFlusher | null = null;
let focusTrackingInstalled = false;

function recordKey(scope: OpenEditorScope, workspaceId: string | null | undefined, store: string, id: string): string {
  const ws = scope === "account" ? "account" : workspaceId || getActiveWorkspaceId();
  return `${scope}:${ws}:${store}:${id}`;
}

function readDomEditorRef(el: EventTarget | null): OpenEditorRef | null {
  if (!el || typeof Element === "undefined" || !(el instanceof Element)) return null;
  const target = el.closest?.("[data-sync-store][data-sync-id]");
  if (!target) return null;
  const store = target.getAttribute("data-sync-store")?.trim();
  const id = target.getAttribute("data-sync-id")?.trim();
  if (!store || !id) return null;
  const rawScope = target.getAttribute("data-sync-scope");
  const scope: OpenEditorScope = rawScope === "account" ? "account" : "workspace";
  const workspaceId = scope === "account" ? null : target.getAttribute("data-sync-ws")?.trim() || getActiveWorkspaceId();
  return { scope, workspaceId, store, id };
}

function onDomFocusOut(e: Event): void {
  const ref = readDomEditorRef(e.target);
  if (!ref) return;
  const scope = ref.scope ?? "workspace";
  const ws = scope === "account" ? null : ref.workspaceId ?? getActiveWorkspaceId();
  const key = recordKey(scope, ws, ref.store, ref.id);
  if ((openCounts.get(key) ?? 0) > 0) return;
  const held = pendingByKey.get(key);
  if (held && pendingFlusher) {
    pendingByKey.delete(key);
    void pendingFlusher([held]);
  }
}

export function ensureDomEditorHoldTracking(): void {
  if (focusTrackingInstalled || typeof document === "undefined") return;
  focusTrackingInstalled = true;
  document.addEventListener("focusout", onDomFocusOut, true);
}

export function setPendingRemoteFlusher(flusher: PendingFlusher | null): void {
  pendingFlusher = flusher;
}

export function registerOpenEditor(ref: OpenEditorRef): () => void {
  ensureDomEditorHoldTracking();
  const scope: OpenEditorScope = ref.scope ?? "workspace";
  const ws = scope === "account" ? null : ref.workspaceId ?? getActiveWorkspaceId();
  const key = recordKey(scope, ws, ref.store, ref.id);
  openCounts.set(key, (openCounts.get(key) ?? 0) + 1);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = (openCounts.get(key) ?? 1) - 1;
    if (next <= 0) {
      openCounts.delete(key);
      const held = pendingByKey.get(key);
      if (held && pendingFlusher) {
        pendingByKey.delete(key);
        void pendingFlusher([held]);
      }
    } else {
      openCounts.set(key, next);
    }
  };
}

export function isRecordOpenInEditor(
  scope: OpenEditorScope,
  workspaceId: string | null | undefined,
  store: string,
  id: string
): boolean {
  ensureDomEditorHoldTracking();
  const key = recordKey(scope, workspaceId, store, id);
  if ((openCounts.get(key) ?? 0) > 0) return true;
  if (typeof document !== "undefined") {
    const activeRef = readDomEditorRef(document.activeElement);
    if (activeRef) {
      const activeKey = recordKey(
        activeRef.scope ?? "workspace",
        activeRef.workspaceId,
        activeRef.store,
        activeRef.id
      );
      if (activeKey === key) return true;
    }
  }
  return false;
}

export function holdPendingRemote(entry: PendingRemoteRecord): void {
  const key = recordKey(entry.scope, entry.workspaceId, entry.store, entry.id);
  pendingByKey.set(key, entry);
}

export function getPendingRemote<T = any>(
  scope: OpenEditorScope,
  workspaceId: string | null | undefined,
  store: string,
  id: string
): PendingRemoteRecord<T> | null {
  return (pendingByKey.get(recordKey(scope, workspaceId, store, id)) as PendingRemoteRecord<T> | undefined) ?? null;
}

export function listPendingRemote(): PendingRemoteRecord[] {
  return [...pendingByKey.values()];
}

export function clearPendingRemoteForRecord(
  scope: OpenEditorScope,
  workspaceId: string | null | undefined,
  store: string,
  id: string
): void {
  pendingByKey.delete(recordKey(scope, workspaceId, store, id));
}

export async function flushPendingRemoteForRecord(
  scope: OpenEditorScope,
  workspaceId: string | null | undefined,
  store: string,
  id: string
): Promise<boolean> {
  const key = recordKey(scope, workspaceId, store, id);
  const held = pendingByKey.get(key);
  if (!held || !pendingFlusher) return false;
  pendingByKey.delete(key);
  await pendingFlusher([held]);
  return true;
}

export function _clearOpenEditorHoldsForTests(): void {
  openCounts.clear();
  pendingByKey.clear();
  if (focusTrackingInstalled && typeof document !== "undefined") {
    document.removeEventListener("focusout", onDomFocusOut, true);
    focusTrackingInstalled = false;
  }
}

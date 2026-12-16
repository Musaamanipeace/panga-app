// src/sync/remoteEvents.ts
// Scoped event emitted when remote Drive data is applied in-place so panels
// refresh only affected stores/workspaces without clobbering open editors.

export const PANGA_REMOTE_APPLIED_EVENT = "panga-remote-applied";

export interface RemoteAppliedDetail {
  workspaceIds: string[];
  stores: string[];
  ids: string[];
}

export function dispatchRemoteApplied(detail: RemoteAppliedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<RemoteAppliedDetail>(PANGA_REMOTE_APPLIED_EVENT, { detail }));
}

export function matchesRemoteApplied(
  event: Event,
  filter: {
    stores?: readonly string[];
    workspaceIds?: readonly string[];
  }
): boolean {
  const detail = (event as CustomEvent<RemoteAppliedDetail | undefined>).detail;
  if (!detail) return true;
  if (filter.stores && filter.stores.length > 0) {
    const storeHit = detail.stores.some((s) => filter.stores!.includes(s));
    if (!storeHit) return false;
  }
  if (filter.workspaceIds && filter.workspaceIds.length > 0) {
    const wsHit = detail.workspaceIds.some((w) => filter.workspaceIds!.includes(w));
    if (!wsHit) return false;
  }
  return true;
}

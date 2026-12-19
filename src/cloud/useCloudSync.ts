// src/cloud/useCloudSync.ts
// Reactive hooks binding the singleton Stage E CloudSyncEngine to React components.

import { useEffect, useState } from "react";
import { cloudSyncEngine } from "./syncEngine";
import type {
  CloudSyncSnapshot,
  ConflictResolutionChoice,
  FirstSignInChoice,
} from "./syncTypes";

/** Starts the global Supabase autosync engine once at AppShell mount. */
export function useCloudSyncLifecycle(): void {
  useEffect(() => {
    cloudSyncEngine.start();
    return () => {
      cloudSyncEngine.stop();
    };
  }, []);
}

/** Subscribes to reactive Supabase auth & autosync status. */
export function useCloudSyncSnapshot(): CloudSyncSnapshot {
  const [snap, setSnap] = useState<CloudSyncSnapshot>(() => cloudSyncEngine.getSnapshot());

  useEffect(() => {
    const sync = () => setSnap(cloudSyncEngine.getSnapshot());
    sync();
    return cloudSyncEngine.subscribe(sync);
  }, []);

  return snap;
}

export const cloudSyncActions = {
  syncNow: () => cloudSyncEngine.syncNow(),
  flushPushQueue: () => cloudSyncEngine.flushPushQueue(),
  applyFirstSignInChoice: (choice: FirstSignInChoice) =>
    cloudSyncEngine.applyFirstSignInChoice(choice),
  resolveConflict: (conflictId: string, choice: ConflictResolutionChoice) =>
    cloudSyncEngine.resolveConflict(conflictId, choice),
  signOutAndClear: () => cloudSyncEngine.signOutAndClear(),
};

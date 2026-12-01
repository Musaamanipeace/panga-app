import type { AgentAction } from "../../ai/agent";

export const UNDO_EXPIRY_MS = 24 * 60 * 60 * 1000;
export const UNDO_SNACKBAR_MS = 8000;

export interface PendingApproval {
  id: string;
  action: AgentAction;
  destructive: boolean;
}

export interface UndoEntry {
  id: string;
  summary: string;
  createdAt: number;
  undo: () => Promise<void>;
}

export function pruneExpiredUndo(entries: UndoEntry[], nowMs = Date.now()): UndoEntry[] {
  return entries.filter((e) => nowMs - e.createdAt < UNDO_EXPIRY_MS);
}

export function isCreateAction(type: AgentAction["type"]): boolean {
  return type.startsWith("create_") || type === "save_clip";
}

// src/data/resourceQuickTask.ts
// Lightweight event bridge for creating a task directly from any resource
// (Thoughts, Notes, Links, Clipboard, Lists, Media, Reminders, Vocabulary).

export type QuickTaskSourceKind =
  | "thought"
  | "note"
  | "link"
  | "clip"
  | "list"
  | "media"
  | "reminder"
  | "vocab";

export interface ResourceQuickTaskRequest {
  /** Suggested task title (editable in the Quick task dialog). */
  title: string;
  /** Optional task notes (e.g. excerpt, URL, or [[ref]] backlink to the source resource). */
  notes?: string;
  /** Optional due date in epoch milliseconds. */
  dueDate?: number | null;
  /** Workspace the source resource belongs to (defaults to active workspace). */
  workspaceId?: string;
  sourceKind: QuickTaskSourceKind;
  /** Optional callback fired right after the task is created inside the same Undo history step. */
  onCreated?: (task: {
    id: string;
    workspaceId: string;
    listId: string | null;
  }) => void | Promise<void>;
}

export const RESOURCE_QUICK_TASK_EVENT = "panga-resource-quick-task";

/**
 * Derive a clean single-line task title from freeform text (a thought, note selection,
 * clip, or list item), stripping common markdown prefixes.
 */
export function suggestTaskTitleFromText(raw: string, fallback = ""): string {
  const firstLine =
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";
  const cleaned = firstLine
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*•>]\s+/, "")
    .replace(/^\[[ xX]\]\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .trim();
  const base = cleaned || fallback.trim();
  return base.slice(0, 160);
}

/**
 * Open the shared Quick task modal pre-filled from a resource.
 */
export function openResourceQuickTask(request: ResourceQuickTaskRequest): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ResourceQuickTaskRequest>(RESOURCE_QUICK_TASK_EVENT, {
      detail: request,
    })
  );
}

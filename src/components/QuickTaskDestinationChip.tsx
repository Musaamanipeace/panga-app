// src/components/QuickTaskDestinationChip.tsx
// Displays a quick task's suggested destination path, confidence badge, and reason
// without repeating any label.

import type { QuickTaskConfidence, WorkspaceDestinationInfo } from "../data/quickTasks";

const CONFIDENCE_LABEL: Record<QuickTaskConfidence, string> = {
  sure: "sure",
  likely: "likely",
  unsure: "check me",
};

export interface QuickTaskDestinationChipProps {
  workspaceId: string;
  listId: string | null;
  newListTitle?: string | null;
  confidence: QuickTaskConfidence;
  reason?: string;
  destinations: WorkspaceDestinationInfo[];
}

export function formatQuickTaskDestinationPath(
  workspaceId: string,
  listId: string | null,
  newListTitle: string | null | undefined,
  destinations: WorkspaceDestinationInfo[]
): string {
  const dest = destinations.find((d) => d.workspace.id === workspaceId);
  const wsName = dest ? dest.workspace.name : "Main";
  if (newListTitle?.trim()) {
    return `${wsName} > New: ${newListTitle.trim()}`;
  }
  if (listId && dest) {
    const list = dest.lists.find((l) => l.id === listId);
    if (list) return `${wsName} > ${list.title}`;
  }
  return wsName;
}

export default function QuickTaskDestinationChip({
  workspaceId,
  listId,
  newListTitle,
  confidence,
  reason,
  destinations,
}: QuickTaskDestinationChipProps) {
  const path = formatQuickTaskDestinationPath(workspaceId, listId, newListTitle, destinations);
  const badgeText = CONFIDENCE_LABEL[confidence];

  return (
    <div className="qt-dest-chip" data-confidence={confidence}>
      <div className="qt-dest-chip-top">
        <span className="qt-dest-path">
          <span aria-hidden="true">→ </span>
          {path}
        </span>
        <span className={`qt-conf-badge qt-conf-${confidence}`}>{badgeText}</span>
      </div>
      {reason && <div className="qt-dest-reason">{reason}</div>}
    </div>
  );
}

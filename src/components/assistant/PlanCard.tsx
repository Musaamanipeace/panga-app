import { useMemo, useState } from "react";
import type { AgentActionType } from "../../ai/agent";
import { confirmAction } from "../ui";
import type { PendingApproval } from "./types";

interface Props {
  approvals: PendingApproval[];
  busy?: boolean;
  onApproveIds: (ids: string[]) => Promise<void> | void;
  onDismissIds: (ids: string[]) => void;
  onEditApprovalTitle?: (id: string, nextTitle: string) => void;
}

function actionCategoryLabel(type: AgentActionType): string {
  if (type.includes("folder")) return "Folders";
  if (type.includes("task_list")) return "Task lists";
  if (type.includes("task")) return "Tasks";
  if (type.includes("note")) return "Notes";
  if (type.includes("link")) return "Links";
  if (type.includes("reminder")) return "Reminders";
  if (type.includes("clip") || type.includes("clipboard") || type === "copy_text") return "Clipboard";
  if (type.includes("thought")) return "Thoughts";
  return "Other changes";
}

export default function PlanCard({
  approvals,
  busy = false,
  onApproveIds,
  onDismissIds,
  onEditApprovalTitle,
}: Props) {
  const autoOpenReview = useMemo(
    () =>
      approvals.some(
        (a) =>
          a.action.type === "move_item_to_workspace" ||
          (a.action.type === "create_task" && Boolean(a.action.data?.editable))
      ),
    [approvals]
  );
  const [reviewOpenState, setReviewOpen] = useState<boolean | null>(null);
  const reviewOpen = reviewOpenState ?? autoOpenReview;
  const [deselected, setDeselected] = useState<Set<string>>(() => new Set());

  const safeItems = useMemo(() => approvals.filter((a) => !a.destructive), [approvals]);
  const deleteItems = useMemo(() => approvals.filter((a) => a.destructive), [approvals]);

  const groupedCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of safeItems) {
      const cat = actionCategoryLabel(item.action.type);
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return [...counts.entries()];
  }, [safeItems]);

  const selectedSafeIds = useMemo(
    () => safeItems.filter((a) => !deselected.has(a.id)).map((a) => a.id),
    [safeItems, deselected]
  );

  if (approvals.length === 0) return null;

  function toggleItem(id: string) {
    setDeselected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleConfirmDeletions(ids: string[]) {
    const count = ids.length;
    const confirmed = await confirmAction({
      title: `Confirm ${count} deletion${count === 1 ? "" : "s"}?`,
      message:
        count === 1
          ? `This will run: ${deleteItems[0]?.action.description ?? "deletion"}.`
          : `This will permanently delete ${count} item(s). You can undo from the snackbar or Activity for 24h where supported.`,
      confirmLabel: count === 1 ? "Delete item" : `Approve ${count} deletions`,
      cancelLabel: "Cancel",
      danger: true,
    });
    if (confirmed) {
      await onApproveIds(ids);
    }
  }

  return (
    <div className="assistant-plan-card" role="region" aria-label="Pending assistant plan">
      <div className="assistant-plan-head">
        <div>
          <strong className="assistant-plan-title">
            Plan · {approvals.length} change{approvals.length === 1 ? "" : "s"}
          </strong>
          {groupedCounts.length > 0 && (
            <div className="assistant-plan-groups">
              {groupedCounts.map(([cat, count]) => (
                <span key={cat} className="assistant-plan-group-chip">
                  {cat}: {count}
                </span>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          className="btn-secondary btn-small clickable"
          disabled={busy}
          onClick={() => onDismissIds(approvals.map((a) => a.id))}
        >
          Dismiss
        </button>
      </div>

      {safeItems.length > 0 && (
        <div className="assistant-plan-safe">
          <div className="assistant-plan-actions">
            <button
              type="button"
              className="btn-primary btn-small clickable"
              disabled={busy || (reviewOpen && selectedSafeIds.length === 0)}
              onClick={() => void onApproveIds(reviewOpen ? selectedSafeIds : safeItems.map((a) => a.id))}
            >
              {reviewOpen
                ? `Approve selected (${selectedSafeIds.length})`
                : safeItems.length === 1
                  ? "Approve"
                  : `Approve all (${safeItems.length})`}
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              aria-expanded={reviewOpen}
              disabled={busy}
              onClick={() => setReviewOpen(!reviewOpen)}
            >
              {reviewOpen ? "Hide review" : "Review"}
            </button>
          </div>

          {reviewOpen && (
            <div className="assistant-plan-review-list">
              {safeItems.map((item) => {
                const checked = !deselected.has(item.id);
                const isEditableTask =
                  item.action.type === "create_task" &&
                  Boolean(item.action.data?.editable) &&
                  Boolean(onEditApprovalTitle);
                const isSubtask = Boolean(item.action.data?.parentTaskTitle);
                return (
                  <div key={item.id} className="assistant-plan-review-row">
                    <label className="assistant-plan-check">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={busy}
                        onChange={() => toggleItem(item.id)}
                      />
                      {isEditableTask ? (
                        <input
                          type="text"
                          className="assistant-plan-edit-input"
                          aria-label={isSubtask ? "Edit subtask title" : "Edit task title"}
                          value={String(item.action.data?.title ?? "")}
                          disabled={busy}
                          onChange={(e) => onEditApprovalTitle!(item.id, e.target.value)}
                        />
                      ) : (
                        <span>{item.action.description}</span>
                      )}
                    </label>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={busy}
                      onClick={() => onDismissIds([item.id])}
                    >
                      Dismiss
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {deleteItems.length > 0 && (
        <div className="assistant-plan-deletions" role="group" aria-label="Destructive deletions">
          <div className="assistant-plan-deletions-head">
            <strong>Deletions ({deleteItems.length})</strong>
            <div className="btn-row">
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={busy}
                onClick={() => onDismissIds(deleteItems.map((d) => d.id))}
              >
                Dismiss
              </button>
              <button
                type="button"
                className="btn-primary btn-small clickable assistant-delete-confirm-btn"
                disabled={busy}
                onClick={() => void handleConfirmDeletions(deleteItems.map((d) => d.id))}
              >
                {deleteItems.length === 1 ? "Approve deletion" : `Approve deletions (${deleteItems.length})`}
              </button>
            </div>
          </div>
          <ul className="assistant-plan-deletions-list">
            {deleteItems.map((d) => (
              <li key={d.id} className="assistant-plan-deletion-row">
                <span>{d.action.description}</span>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={busy}
                  onClick={() => void handleConfirmDeletions([d.id])}
                >
                  Approve
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

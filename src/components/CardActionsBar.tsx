import { useEffect, useRef, useState, type ReactNode } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import CardActionMenu, { type SkeletonMenuItem } from "./skeleton/CardActionMenu";
import ManageDialog from "./skeleton/ManageDialog";
import { copyToClipboard, showErrorToast, showToast } from "./ui";
import { openResourceQuickTask, suggestTaskTitleFromText } from "../data/resourceQuickTask";
import {
  addSavedListItemInWorkspace,
  createSavedListInWorkspace,
  deleteSavedListInWorkspace,
  saveClipAsNoteInWorkspace,
} from "../data/globalWorkspace";
import { getActiveWorkspaceId } from "../data/workspaceState";
import { findConfiguredAIProvider, getAIApiKey, getAIProvider } from "../data/settings";
import { chatCompletion } from "../ai/chat";
import { reportUserError } from "../utils/userMessages";

export type CardActionSourceKind = "note" | "clip" | "thought";

export interface CardActionsBarProps {
  text: string;
  title?: string;
  workspaceId?: string;
  sourceKind: CardActionSourceKind;
  onEdit: () => void;
  onCopy?: () => void;
  onTaskCreated?: (task: { id: string; workspaceId: string; listId: string | null }) => void | Promise<void>;
  /** Optional reference token appended to the Quick Task notes field. */
  refToken?: string;
  /** Label used for accessible button names (defaults to sourceKind). */
  itemLabel?: string;
  extraActions?: ReactNode;
  testId?: string;
}

function useSafeNavigate(): (to: string) => void {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return () => {};
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useNavigate();
}

/**
 * Turn raw freeform text into clean list lines by stripping common markdown
 * bullets, checkboxes, numbering, and heading markers while keeping order.
 */
export function parseLinesForList(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^#{1,6}\s+/, "")
        .replace(/^\[[ xX]\]\s+/, "")
        .replace(/^[-*•>]\s+/, "")
        .replace(/^\d+[.)]\s+/, "")
        .trim()
    )
    .filter((line) => line.length > 0);
}

function defaultListTitle(sourceKind: CardActionSourceKind, title?: string, text?: string): string {
  const cleanTitle = (title ?? "").trim();
  if (cleanTitle) return cleanTitle.slice(0, 80);
  const firstLine = suggestTaskTitleFromText(text ?? "", "");
  if (firstLine) return firstLine.slice(0, 80);
  if (sourceKind === "note") return "Note list";
  if (sourceKind === "clip") return "Clipboard list";
  return "Thought list";
}

function defaultInsightTitle(sourceKind: CardActionSourceKind, title?: string): string {
  const cleanTitle = (title ?? "").trim();
  if (cleanTitle) return `Insights: ${cleanTitle}`.slice(0, 100);
  if (sourceKind === "note") return "Note insights";
  if (sourceKind === "clip") return "Clipboard insights";
  return "Thought insights";
}

export default function CardActionsBar({
  text,
  title,
  workspaceId,
  sourceKind,
  onEdit,
  onCopy,
  onTaskCreated,
  refToken,
  itemLabel,
  extraActions,
  testId,
}: CardActionsBarProps) {
  const navigate = useSafeNavigate();
  const makeBtnRef = useRef<HTMLButtonElement>(null);
  const [makeOpen, setMakeOpen] = useState(false);

  // Make → List preview state
  const [listOpen, setListOpen] = useState(false);
  const [listTitle, setListTitle] = useState("");
  const [listLines, setListLines] = useState<string[]>([]);
  const [listBusy, setListBusy] = useState(false);

  // Make → Insights preview state
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [insightsState, setInsightsState] = useState<"idle" | "checking" | "no_key" | "loading" | "ready" | "error">("idle");
  const [insightsText, setInsightsText] = useState("");
  const [insightsError, setInsightsError] = useState("");
  const [insightsSaving, setInsightsSaving] = useState(false);
  const insightsReqIdRef = useRef(0);

  const label = itemLabel?.trim() || sourceKind;
  const targetWorkspaceId = workspaceId || getActiveWorkspaceId();
  const hasContent = Boolean((text || title || "").trim());

  useEffect(() => {
    if (!insightsOpen) {
      insightsReqIdRef.current += 1;
    }
  }, [insightsOpen]);

  function handleCopy() {
    if (onCopy) {
      onCopy();
      return;
    }
    void copyToClipboard(text || title || "");
  }

  function handleMakeTask() {
    const cleanTitle = (title ?? "").trim() || suggestTaskTitleFromText(text, `From ${sourceKind}`);
    const body = text.trim();
    const detail = body.length > cleanTitle.length || Boolean((title ?? "").trim()) ? body.slice(0, 600) : "";
    const notes = [detail, refToken].filter(Boolean).join("\n\n");
    openResourceQuickTask({
      title: cleanTitle,
      notes,
      workspaceId: targetWorkspaceId,
      sourceKind,
      onCreated: onTaskCreated,
    });
  }

  function openMakeListPreview() {
    const parsed = parseLinesForList(text);
    setListTitle(defaultListTitle(sourceKind, title, text));
    setListLines(parsed.length > 0 ? parsed : (title?.trim() ? [title.trim()] : [""]));
    setListOpen(true);
  }

  async function handleSaveList() {
    const cleanTitle = listTitle.trim();
    const cleanItems = listLines.map((l) => l.trim()).filter(Boolean);
    if (!cleanTitle || cleanItems.length === 0 || listBusy) return;
    setListBusy(true);
    try {
      const created = await createSavedListInWorkspace(targetWorkspaceId, { title: cleanTitle });
      if (!created) throw new Error("Could not create list.");
      for (let i = 0; i < cleanItems.length; i += 1) {
        await addSavedListItemInWorkspace(targetWorkspaceId, {
          listId: created.id,
          text: cleanItems[i],
          order: i,
        });
      }
      setListOpen(false);
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      showToast(`List "${created.title}" created`, "success", 5500, {
        label: "Undo",
        onClick: () => {
          void deleteSavedListInWorkspace(targetWorkspaceId, created.id).then(() => {
            window.dispatchEvent(new CustomEvent("panga-data-updated"));
          });
        },
      });
    } catch (err) {
      showErrorToast(err, { action: "create that list", area: "storage", scope: "CardActionsBar.makeList" });
    } finally {
      setListBusy(false);
    }
  }

  async function runInsightsPreview() {
    const reqId = ++insightsReqIdRef.current;
    setInsightsOpen(true);
    setInsightsText("");
    setInsightsError("");
    setInsightsState("checking");

    try {
      const active = await getAIProvider();
      const activeKey = (await getAIApiKey(active))?.trim() ?? "";
      const fallback = activeKey ? active : await findConfiguredAIProvider();
      if (reqId !== insightsReqIdRef.current) return;
      if (!fallback) {
        setInsightsState("no_key");
        return;
      }

      setInsightsState("loading");
      const sourceText = [title?.trim(), text.trim()].filter(Boolean).join("\n\n").slice(0, 6000);
      const res = await chatCompletion(
        [{ role: "user", content: sourceText }],
        {
          system:
            "Extract concise, practical insights and clear next steps from the user's text. Keep it brief with bullet points. Do not invent facts outside the text.",
          task: "insights",
          priority: "user",
          maxOutputTokens: 500,
        }
      );
      if (reqId !== insightsReqIdRef.current) return;
      const out = res.text.trim();
      if (!out) {
        setInsightsError("No insights were returned. Try again with a little more text.");
        setInsightsState("error");
        return;
      }
      setInsightsText(out);
      setInsightsState("ready");
    } catch (err) {
      if (reqId !== insightsReqIdRef.current) return;
      const message = reportUserError(err, {
        action: "generate insights",
        area: "ai",
        scope: "CardActionsBar.makeInsights",
      });
      setInsightsError(message);
      setInsightsState("error");
    }
  }

  async function handleSaveInsightsAsNote() {
    if (!insightsText.trim() || insightsSaving) return;
    setInsightsSaving(true);
    try {
      const noteTitle = defaultInsightTitle(sourceKind, title);
      const noteBody = `AI-generated insights\n\n${insightsText.trim()}`;
      await saveClipAsNoteInWorkspace(targetWorkspaceId, {
        title: noteTitle,
        body: noteBody,
      });
      setInsightsOpen(false);
      window.dispatchEvent(new CustomEvent("panga-data-updated"));
      showToast("Saved AI insights as a note", "success");
    } catch (err) {
      showErrorToast(err, { action: "save those insights as a note", area: "storage", scope: "CardActionsBar.saveInsights" });
    } finally {
      setInsightsSaving(false);
    }
  }

  const makeMenuItems: SkeletonMenuItem[] = [
    {
      id: "make-task",
      label: "Task",
      disabled: !hasContent,
      onSelect: handleMakeTask,
    },
    {
      id: "make-list",
      label: "List",
      disabled: !hasContent,
      onSelect: openMakeListPreview,
    },
    {
      id: "make-insights",
      label: "Insights",
      disabled: !hasContent,
      onSelect: () => void runInsightsPreview(),
    },
    { id: "cancel", label: "Cancel", onSelect: () => {} },
  ];

  const validLineCount = listLines.filter((l) => l.trim().length > 0).length;

  return (
    <>
      <div
        className="card-actions-bar"
        data-testid={testId ?? `card-actions-${sourceKind}`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="btn-secondary btn-small card-action-btn clickable"
          aria-label={`Copy ${label}`}
          disabled={!hasContent}
          onClick={handleCopy}
        >
          Copy
        </button>
        <button
          type="button"
          className="btn-secondary btn-small card-action-btn clickable"
          aria-label={`Edit ${label}`}
          onClick={onEdit}
        >
          Edit
        </button>
        <button
          ref={makeBtnRef}
          type="button"
          className="btn-secondary btn-small card-action-btn card-action-make-btn clickable"
          data-tutorial-target={sourceKind === "thought" ? "make-btn" : undefined}
          aria-label={`Make from ${label}`}
          aria-haspopup="menu"
          aria-expanded={makeOpen}
          disabled={!hasContent}
          onClick={() => setMakeOpen((open) => !open)}
        >
          Make <span aria-hidden="true">▾</span>
        </button>
        {extraActions}
      </div>

      <CardActionMenu
        open={makeOpen}
        anchorEl={makeBtnRef.current}
        ariaLabel="Make"
        items={makeMenuItems}
        onClose={() => setMakeOpen(false)}
      />

      <ManageDialog
        open={listOpen}
        title="Make list"
        onClose={() => {
          if (!listBusy) setListOpen(false);
        }}
        testId="make-list-dialog"
      >
        <div className="sk-cards-stack">
          <p className="make-preview-note">
            One item per line. Review before saving — your original {sourceKind} stays intact.
          </p>
          <label className="make-preview-field">
            <span>List title</span>
            <input
              type="text"
              value={listTitle}
              onChange={(e) => setListTitle(e.target.value)}
              aria-label="List title"
              placeholder="List title"
            />
          </label>
          <div className="make-list-preview-items" aria-label="List items preview">
            {listLines.map((line, idx) => (
              <div key={`line-${idx}`} className="make-list-preview-row">
                <input
                  type="text"
                  value={line}
                  aria-label={`List item ${idx + 1}`}
                  onChange={(e) => {
                    const value = e.target.value;
                    setListLines((prev) => prev.map((item, i) => (i === idx ? value : item)));
                  }}
                />
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  aria-label={`Remove item ${idx + 1}`}
                  onClick={() => setListLines((prev) => prev.filter((_, i) => i !== idx))}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
          <div className="make-preview-actions">
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => setListLines((prev) => [...prev, ""])}
            >
              Add line
            </button>
            <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={listBusy}
                onClick={() => setListOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary btn-small clickable"
                disabled={listBusy || !listTitle.trim() || validLineCount === 0}
                onClick={() => void handleSaveList()}
              >
                {listBusy ? "Saving…" : `Create list (${validLineCount})`}
              </button>
            </div>
          </div>
        </div>
      </ManageDialog>

      <ManageDialog
        open={insightsOpen}
        title="Make insights"
        onClose={() => {
          insightsReqIdRef.current += 1;
          setInsightsOpen(false);
        }}
        testId="make-insights-dialog"
      >
        <div className="sk-cards-stack">
          <div className="make-ai-badge-row">
            <span className="make-ai-badge">AI output</span>
            <span className="make-preview-note">
              Your original {sourceKind} stays intact.
            </span>
          </div>

          {insightsState === "checking" || insightsState === "loading" ? (
            <p className="make-preview-note" role="status">
              {insightsState === "checking" ? "Checking your AI key…" : "Generating insights…"}
            </p>
          ) : null}

          {insightsState === "no_key" && (
            <div className="sk-cards-stack" data-testid="make-insights-no-key">
              <p className="make-preview-note">
                Make insights uses your own AI key so your text stays private. Add a key in Settings to preview AI-generated insights here.
              </p>
              <div className="panel-foot-row">
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => setInsightsOpen(false)}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  onClick={() => {
                    setInsightsOpen(false);
                    navigate("/settings?section=ai");
                  }}
                >
                  Open AI settings
                </button>
              </div>
            </div>
          )}

          {insightsState === "error" && (
            <div className="sk-cards-stack" role="alert">
              <p className="error-note">{insightsError}</p>
              <div className="panel-foot-row">
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => setInsightsOpen(false)}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  onClick={() => void runInsightsPreview()}
                >
                  Try again
                </button>
              </div>
            </div>
          )}

          {insightsState === "ready" && (
            <div className="sk-cards-stack" data-testid="make-insights-preview">
              <textarea
                rows={7}
                className="make-insights-textarea"
                aria-label="AI-generated insights preview"
                value={insightsText}
                onChange={(e) => setInsightsText(e.target.value)}
              />
              <div className="panel-foot-row">
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => void copyToClipboard(`AI-generated insights\n\n${insightsText.trim()}`)}
                >
                  Copy
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={insightsSaving}
                  onClick={() => setInsightsOpen(false)}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  disabled={insightsSaving || !insightsText.trim()}
                  onClick={() => void handleSaveInsightsAsNote()}
                >
                  {insightsSaving ? "Saving…" : "Save as note"}
                </button>
              </div>
            </div>
          )}
        </div>
      </ManageDialog>
    </>
  );
}

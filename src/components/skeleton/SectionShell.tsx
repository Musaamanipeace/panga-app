import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import CardActionMenu, { type SkeletonMenuItem } from "./CardActionMenu";
import { IconBack, IconMoreDots, IconPlus } from "./SkeletonIcons";
import WorkspaceSwitcher from "../WorkspaceSwitcher";
import TabSelector from "./TabSelector";
import ScreenLinkExtractOverlay from "../ScreenLinkExtractOverlay";
import { startScreenLinkExtraction } from "../../data/routeLinkExtractor";
import { UndoRedoButtons } from "../UndoRedoControls";
import { PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";

export interface SectionAddAction {
  ariaLabel: string;
  title?: string;
  onClick: () => void;
  testId?: string;
}

interface SectionShellProps {
  sectionName: string;
  showWorkspaceSwitcher?: boolean;
  onWorkspaceChanged?: () => void;
  /** Kept for caller compatibility; search now lives in the header. */
  searchQuery?: string;
  onSearchChange?: (next: string) => void;
  searchPlaceholder?: string;
  /** Kept for caller compatibility; stacked steppers replace page title. */
  pageTitle?: string;
  pageSubtitle?: string;
  summaryText?: string;
  onPageBack?: () => void;
  pageBackLabel?: string;
  addAction?: SectionAddAction | null;
  pageActions?: SkeletonMenuItem[];
  onPencilClick?: () => void;
  pencilAriaLabel?: string;
  hasAddFab?: boolean;
  hasBottomBar?: boolean;
  viewBar?: ReactNode;
  children: ReactNode;
  className?: string;
}

export default function SectionShell({
  sectionName,
  showWorkspaceSwitcher = true,
  onWorkspaceChanged,
  pageTitle,
  pageSubtitle,
  summaryText,
  onPageBack,
  pageBackLabel = "Back",
  addAction = null,
  pageActions,
  onPencilClick,
  pencilAriaLabel = "Screen actions",
  hasAddFab = false,
  hasBottomBar = false,
  viewBar,
  children,
  className = "",
}: SectionShellProps) {
  const [actionsOpen, setActionsOpen] = useState(false);
  const [, bumpWorkspace] = useState(0);
  const actionsBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const refresh = () => bumpWorkspace((n) => n + 1);
    window.addEventListener("panga-data-updated", refresh);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, refresh);
    window.addEventListener("panga-workspaces-updated", refresh);
    window.addEventListener("panga-workspace-switched", refresh);
    return () => {
      window.removeEventListener("panga-data-updated", refresh);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, refresh);
      window.removeEventListener("panga-workspaces-updated", refresh);
      window.removeEventListener("panga-workspace-switched", refresh);
    };
  }, []);

  const resolvedPageActions = useMemo<SkeletonMenuItem[] | undefined>(() => {
    if (!pageActions || pageActions.length === 0) return pageActions;
    if (pageActions.some((item) => item.id === "extract-link")) return pageActions;
    const extractItem: SkeletonMenuItem = {
      id: "extract-link",
      label: "Extract link to clipboard",
      onSelect: () => {
        startScreenLinkExtraction();
      },
    };
    const cancelIdx = pageActions.findIndex((item) => item.id === "cancel");
    if (cancelIdx >= 0) {
      return [
        ...pageActions.slice(0, cancelIdx),
        extractItem,
        ...pageActions.slice(cancelIdx),
      ];
    }
    return [...pageActions, extractItem];
  }, [pageActions]);

  const hasActionsMenu = Boolean(resolvedPageActions && resolvedPageActions.length > 0);
  const showActions = hasActionsMenu || typeof onPencilClick === "function";
  const effectiveBottomBar = Boolean(viewBar) || hasBottomBar;
  const resolvedSummary = summaryText ?? pageSubtitle ?? "";
  const showDrillTitle = Boolean(onPageBack && pageTitle && pageTitle !== sectionName);

  const showSummaryRow = Boolean(onPageBack || showDrillTitle || resolvedSummary || showActions || addAction);

  return (
    <div
      className={`sk-section${effectiveBottomBar ? " sk-section-has-bar" : ""}${hasAddFab ? " sk-section-has-fab" : ""}${className ? ` ${className}` : ""}`}
    >
      <div className="sk-section-top">
        <div className="sk-stacked-steppers" role="region" aria-label={`${sectionName} navigation`}>
          {showWorkspaceSwitcher && (
            <div className="sk-stepper-row sk-ws-stepper-row">
              <WorkspaceSwitcher compact onChanged={onWorkspaceChanged ?? (() => {})} />
              <UndoRedoButtons />
            </div>
          )}
          <div className="sk-stepper-row sk-tab-stepper-row">
            <TabSelector sectionName={sectionName} />
            {!showWorkspaceSwitcher && (
              <div className="sk-undo-inline-only">
                <UndoRedoButtons />
              </div>
            )}
          </div>
        </div>
        {viewBar}
      </div>

      {showSummaryRow && (
        <div className="sk-summary-row" role="region" aria-label={`${sectionName} summary and actions`}>
          <div className="sk-summary-left">
            {onPageBack && (
              <button
                type="button"
                className="sk-plain-icon-btn sk-back-btn clickable"
                aria-label={pageBackLabel}
                title={pageBackLabel}
                onClick={onPageBack}
              >
                <IconBack />
              </button>
            )}
            {showDrillTitle && (
              <span className="sk-page-title sk-drill-title">{pageTitle}</span>
            )}
            {resolvedSummary && (
              <span className="sk-summary-text" data-testid="section-summary">
                {resolvedSummary}
              </span>
            )}
          </div>

          <div className="sk-summary-right">
            {showActions && (
              <button
                ref={actionsBtnRef}
                type="button"
                className="sk-plain-icon-btn sk-summary-dots-btn clickable"
                aria-label={pencilAriaLabel}
                title={pencilAriaLabel}
                aria-haspopup={hasActionsMenu ? "menu" : undefined}
                aria-expanded={hasActionsMenu ? actionsOpen : undefined}
                onClick={() => {
                  if (hasActionsMenu) {
                    setActionsOpen((v) => !v);
                  } else {
                    onPencilClick?.();
                  }
                }}
              >
                <IconMoreDots />
              </button>
            )}
            {addAction && (
              <button
                type="button"
                data-testid={addAction.testId ?? "skeleton-add-fab"}
                className="sk-add-pill clickable"
                aria-label={addAction.ariaLabel}
                title={addAction.title ?? addAction.ariaLabel}
                onClick={addAction.onClick}
              >
                <IconPlus width={16} height={16} />
                <span>Add</span>
              </button>
            )}
          </div>
        </div>
      )}

      {hasActionsMenu && (
        <CardActionMenu
          open={actionsOpen}
          anchorEl={actionsBtnRef.current}
          ariaLabel={pencilAriaLabel}
          items={resolvedPageActions!}
          onClose={() => setActionsOpen(false)}
        />
      )}

      <div className="sk-content">{children}</div>
      <ScreenLinkExtractOverlay />
    </div>
  );
}

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import CardActionMenu, { type SkeletonMenuItem } from "./CardActionMenu";
import { IconBack, IconClose, IconPencil, IconSearch } from "./SkeletonIcons";
import WorkspaceSwitcher from "../WorkspaceSwitcher";
import TabSelector from "./TabSelector";
import ScreenLinkExtractOverlay from "../ScreenLinkExtractOverlay";
import { startScreenLinkExtraction } from "../../data/routeLinkExtractor";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { useSyncIndicator } from "../../sync/syncStatus";

interface SectionShellProps {
  sectionName: string;
  showWorkspaceSwitcher?: boolean;
  onWorkspaceChanged?: () => void;
  searchQuery?: string;
  onSearchChange?: (next: string) => void;
  searchPlaceholder?: string;
  pageTitle?: string;
  pageSubtitle?: string;
  onPageBack?: () => void;
  pageBackLabel?: string;
  pageActions?: SkeletonMenuItem[];
  onPencilClick?: () => void;
  pencilAriaLabel?: string;
  hasAddFab?: boolean;
  hasBottomBar?: boolean;
  children: ReactNode;
  className?: string;
}

export default function SectionShell({
  sectionName,
  showWorkspaceSwitcher = true,
  onWorkspaceChanged,
  searchQuery,
  onSearchChange,
  searchPlaceholder,
  pageTitle,
  pageSubtitle,
  onPageBack,
  pageBackLabel = "Back",
  pageActions,
  onPencilClick,
  pencilAriaLabel = "Page actions",
  hasAddFab = false,
  hasBottomBar = false,
  children,
  className = "",
}: SectionShellProps) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [searchMode, setSearchMode] = useState(false);
  const [pencilOpen, setPencilOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pencilBtnRef = useRef<HTMLButtonElement>(null);
  const sync = useSyncIndicator();

  const canSearch = typeof onSearchChange === "function";
  const query = searchQuery ?? "";

  useEffect(() => {
    if (!searchMode) return;
    const t = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(t);
  }, [searchMode]);

  function closeSearch() {
    setSearchMode(false);
    onSearchChange?.("");
  }

  function openSearchEverywhere() {
    const q = query.trim();
    closeSearch();
    window.dispatchEvent(new CustomEvent("panga-open-search", { detail: { query: q } }));
  }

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

  const hasPencilMenu = Boolean(resolvedPageActions && resolvedPageActions.length > 0);
  const showPencil = hasPencilMenu || typeof onPencilClick === "function";

  return (
    <div
      className={`sk-section${hasBottomBar ? " sk-section-has-bar" : ""}${hasAddFab ? " sk-section-has-fab" : ""}${className ? ` ${className}` : ""}`}
    >
      <div className="sk-section-row" role="region" aria-label={`${sectionName} controls`}>
        {searchMode && canSearch ? (
          <div className="sk-inline-search-wrap">
            <input
              ref={searchInputRef}
              type="text"
              className="sk-inline-search-input"
              value={query}
              placeholder={searchPlaceholder ?? `Filter ${sectionName.toLowerCase()}…`}
              aria-label={`Search ${sectionName}`}
              onChange={(e) => onSearchChange!(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  closeSearch();
                }
              }}
              {...spellInput}
            />
            <button
              type="button"
              className="sk-icon-btn clickable"
              aria-label="Close section search"
              onClick={closeSearch}
            >
              <IconClose />
            </button>
          </div>
        ) : (
          <>
            <div className="sk-section-left">
              <TabSelector sectionName={sectionName} />
              <button
                type="button"
                className="pg-connection-status sk-section-sync clickable"
                data-sync={sync.state}
                aria-live="polite"
                aria-label={`Sync: ${sync.label}`}
                title={`Sync: ${sync.label} — ${sync.detail}`}
                disabled={sync.state === "syncing"}
                onClick={() => {
                  if (sync.state === "conflict") {
                    window.dispatchEvent(new Event("panga-drive-sync-review"));
                  } else {
                    window.dispatchEvent(new Event("panga-drive-sync-request"));
                  }
                }}
              >
                <span className="pg-status-dot" data-sync={sync.state} aria-hidden="true" />
                <span className="pg-connection-label">{sync.label}</span>
              </button>
            </div>
            {showWorkspaceSwitcher && (
              <div className="sk-section-ws">
                <WorkspaceSwitcher compact onChanged={onWorkspaceChanged ?? (() => {})} />
              </div>
            )}
            {canSearch && (
              <button
                type="button"
                className="sk-icon-btn sk-section-search-btn clickable"
                aria-label={`Search ${sectionName}`}
                title={`Search ${sectionName}`}
                onClick={() => setSearchMode(true)}
              >
                <IconSearch />
              </button>
            )}
          </>
        )}
      </div>

      {searchMode && canSearch && (
        <div className="sk-search-everywhere-bar">
          <button
            type="button"
            className="sk-search-everywhere-btn clickable"
            onClick={openSearchEverywhere}
          >
            <IconSearch width={15} height={15} />
            <span>
              {query.trim() ? `Search everywhere for “${query.trim()}”` : "Search everywhere"}
            </span>
          </button>
        </div>
      )}

      {pageTitle && (
        <div className="sk-page-title-row">
          <div className="sk-page-title-left">
            {onPageBack && (
              <button
                type="button"
                className="sk-icon-btn sk-back-btn clickable"
                aria-label={pageBackLabel}
                title={pageBackLabel}
                onClick={onPageBack}
              >
                <IconBack />
              </button>
            )}
            <div className="sk-page-title-text">
              <h1 className="sk-page-title">{pageTitle}</h1>
              {pageSubtitle && <p className="sk-page-subtitle">{pageSubtitle}</p>}
            </div>
          </div>

          {showPencil && (
            <button
              ref={pencilBtnRef}
              type="button"
              className="sk-icon-btn sk-pencil-btn clickable"
              aria-label={pencilAriaLabel}
              aria-haspopup={hasPencilMenu ? "menu" : undefined}
              aria-expanded={hasPencilMenu ? pencilOpen : undefined}
              onClick={() => {
                if (hasPencilMenu) {
                  setPencilOpen((v) => !v);
                } else {
                  onPencilClick?.();
                }
              }}
            >
              <IconPencil />
            </button>
          )}
        </div>
      )}

      {hasPencilMenu && (
        <CardActionMenu
          open={pencilOpen}
          anchorEl={pencilBtnRef.current}
          ariaLabel={pencilAriaLabel}
          items={resolvedPageActions!}
          onClose={() => setPencilOpen(false)}
        />
      )}

      <div className="sk-content">{children}</div>
      <ScreenLinkExtractOverlay />
    </div>
  );
}

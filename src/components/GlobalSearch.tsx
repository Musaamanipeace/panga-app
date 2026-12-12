import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { globalSearch, type SearchResult } from "../search/search";
import { getActiveWorkspaceId, switchWorkspace } from "../data/workspaces";
import { notifyWorkspaceUpdated } from "../data/events";
import { clearComposeTarget, focusComposerSync, publishComposeTarget, setOverlayOpen } from "./orb/orbCompose";
import { addClip } from "../data/clips";
import { showToast } from "./ui";
import { spellCheckInputProps, useSpellCheckEnabled } from "../data/useSpellCheck";
import { isOrbUiTarget } from "./orb/orbUi";
import { extractAttr, isScreenLinkExtractActive } from "../data/routeLinkExtractor";

const TYPE_LABEL: Record<SearchResult["type"], string> = {
  folder: "Folder",
  file: "Item",
  taskList: "Task list",
  list: "List",
  app: "App",
  tab: "Tab",
  settings: "Settings",
};

interface Props {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
  initialDetail?: { query?: string; focus?: boolean; nonce: number } | null;
}

export default function GlobalSearch({
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  initialDetail = null,
}: Props = {}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setUncontrolledOpen(next);
  };

  const [query, setQuery] = useState(() => initialDetail?.query ?? "");
  const [results, setResults] = useState<SearchResult[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const suppressAutoFocusRef = useRef(initialDetail?.focus === false);
  const lastAppliedDetailNonceRef = useRef<number | null>(initialDetail?.nonce ?? null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!initialDetail || initialDetail.nonce === lastAppliedDetailNonceRef.current) return;
    lastAppliedDetailNonceRef.current = initialDetail.nonce;
    if (typeof initialDetail.query === "string") setQuery(initialDetail.query);
    if (initialDetail.focus === false) suppressAutoFocusRef.current = true;
  }, [initialDetail]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isScreenLinkExtractActive()) return;
      if (controlledOpen === undefined && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setUncontrolledOpen((o) => !o);
      }
      if (e.key === "Escape" && open) {
        if (onOpenChange) onOpenChange(false);
        else setUncontrolledOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    const onAssistantSearch = (e: Event) => {
      const detail = (e as CustomEvent<{ query?: string; focus?: boolean }>).detail;
      const q = detail?.query;
      if (typeof q === "string") setQuery(q);
      if (detail?.focus === false) {
        suppressAutoFocusRef.current = true;
        if (open && inputRef.current) {
          if (document.activeElement === inputRef.current) {
            inputRef.current.blur();
          }
          publishComposeTarget(inputRef.current, "Search");
        }
      } else {
        suppressAutoFocusRef.current = false;
      }
      if (controlledOpen === undefined) setUncontrolledOpen(true);
    };
    window.addEventListener("panga-open-search", onAssistantSearch);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("panga-open-search", onAssistantSearch);
    };
  }, [controlledOpen, onOpenChange, open]);

  useEffect(() => {
    setOverlayOpen("globalSearch", open);
    if (open) {
      const suppressFocus = suppressAutoFocusRef.current;
      suppressAutoFocusRef.current = false;
      if (suppressFocus) {
        if (inputRef.current) {
          publishComposeTarget(inputRef.current, "Search");
        }
        return () => setOverlayOpen("globalSearch", false);
      }
      const t = window.setTimeout(() => {
        focusComposerSync(inputRef.current, { caretToEnd: true, label: "Search" });
      }, 0);
      return () => {
        window.clearTimeout(t);
        setOverlayOpen("globalSearch", false);
      };
    }
    suppressAutoFocusRef.current = false;
    clearComposeTarget(inputRef.current);
    return () => setOverlayOpen("globalSearch", false);
  }, [open]);

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (!open) return;
    if (action === "focus_search") {
      window.setTimeout(() => {
        focusComposerSync(inputRef.current, { caretToEnd: true, label: "Search" });
      }, 0);
      return;
    }
    if (action === "clear_query") {
      setQuery("");
      window.setTimeout(() => {
        focusComposerSync(inputRef.current, { label: "Search" });
      }, 0);
      return;
    }
    if (action === "close") {
      setOpen(false);
    }
  };

  useEffect(() => {
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "search" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except === "search" || except === "this_screen") return;
      if (open) setOpen(false);
    };
    window.addEventListener("panga-context-action", onContextAction);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    return () => {
      window.removeEventListener("panga-context-action", onContextAction);
      window.removeEventListener("panga-close-overlays", onCloseOverlays);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void globalSearch(query).then((r) => {
      if (!cancelled) setResults(r);
    });
    return () => {
      cancelled = true;
    };
  }, [query, open]);

  async function goTo(result: SearchResult) {
    if (!result.skipWorkspaceSwitch && result.workspaceId !== getActiveWorkspaceId()) {
      await switchWorkspace(result.workspaceId);
      notifyWorkspaceUpdated();
    }
    setOpen(false);
    setQuery("");
    navigate(result.route);
  }

  async function extractSearchResult(result: SearchResult) {
    const token = result.refToken || result.route;
    const res = await addClip(token, { title: result.title });
    if (res === "duplicate") {
      showToast(`"${result.title}" link is already at the top of Clipboard`, "info");
    } else if (res === "saved") {
      showToast(`Saved "${result.title}" link to Clipboard`, "success");
    }
  }

  return (
    <>
      {!hideTrigger && (
        <button
          type="button"
          className="global-search-trigger clickable"
          data-tip="Search across all workspaces"
          data-tip-pos="bottom"
          onClick={() => {
            if (!open) {
              window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "search" } }));
            }
            setOpen(true);
          }}
        >
          <span>Search</span>
          <kbd>Ctrl+K</kbd>
        </button>
      )}

      {open && (
        <div
          className="search-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Global cross-workspace search"
          onClick={(e) => {
            if (isScreenLinkExtractActive()) return;
            if (isOrbUiTarget(e.target)) return;
            setOpen(false);
          }}
        >
          <div className="search-panel search-panel-open" onClick={(e) => e.stopPropagation()}>
            <div className="search-head-row">
              <input
                ref={inputRef}
                type="text"
                placeholder="Search apps, tabs, settings & all workspaces…"
                aria-label="Search across all workspaces"
                value={query}
                onFocus={(e) => publishComposeTarget(e.currentTarget, "Search")}
                onChange={(e) => setQuery(e.target.value)}
                {...spellInput}
              />
              <button
                type="button"
                className="modal-close-x clickable"
                aria-label="Close search"
                onClick={() => setOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="search-results">
              {query.trim() === "" ? (
                <p className="empty-state">Start typing to search apps, tabs, settings, notes, lists, tasks, links, media, and folders.</p>
              ) : results.length === 0 ? (
                <p className="empty-state">No matches found.</p>
              ) : (
                results.map((r) => (
                  <div
                    key={r.key}
                    className="search-card-row"
                    {...(r.refToken ? extractAttr(r.refToken, r.title, r.route) : {})}
                  >
                    <button type="button" className="search-card clickable" onClick={() => void goTo(r)}>
                      <span className="search-card-icon">{TYPE_LABEL[r.type]}</span>
                      <span className="search-card-body">
                        <span className="search-card-title">{r.title}</span>
                        <span className="search-card-sub">
                          <span className="search-card-ws">{r.workspaceName}</span>
                          {" · "}
                          {r.subtitle}
                        </span>
                      </span>
                    </button>
                    {r.refToken && (
                      <button
                        type="button"
                        className="btn-secondary btn-small search-card-extract clickable"
                        aria-label={`Extract link for ${r.title} to clipboard`}
                        title="Extract link to clipboard"
                        onClick={() => void extractSearchResult(r)}
                      >
                        To clip
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
            <div className="panel-foot-row">
              <button type="button" className="btn-secondary btn-small clickable" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

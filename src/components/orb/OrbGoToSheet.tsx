import { useEffect, useRef, useState } from "react";
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import { HOME_TABS, homeTabRoute } from "../../shortcuts";
import {
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listWorkspaces,
  switchWorkspace,
} from "../../data/workspaces";
import { notifyWorkspaceUpdated } from "../../ai/agent";
import { showToast } from "../ui";
import type { OrbSide } from "./orbPrefs";

interface Props {
  open: boolean;
  side: OrbSide;
  onClose: () => void;
  onBack?: () => void;
}

function GoToRouterBridge({
  onSelectRoute,
}: {
  onSelectRoute: (route: string) => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const activeTabParam = new URLSearchParams(location.search).get("tab");
  const activeRoute =
    location.pathname === "/settings"
      ? "/settings"
      : location.pathname === "/apps"
        ? "/apps"
        : location.pathname === "/home"
          ? activeTabParam
            ? `/home?tab=${encodeURIComponent(activeTabParam)}`
            : "/home"
          : location.pathname;

  const workspaces = listWorkspaces();
  const activeWorkspaceId = getActiveWorkspaceId();

  return (
    <GoToContent
      activeRoute={activeRoute}
      workspaces={workspaces}
      activeWorkspaceId={activeWorkspaceId}
      onNavigate={(route) => {
        window.dispatchEvent(new CustomEvent("panga-close-overlays"));
        navigate(route);
        onSelectRoute(route);
      }}
    />
  );
}

function GoToContent({
  activeRoute,
  workspaces,
  activeWorkspaceId,
  onNavigate,
}: {
  activeRoute: string;
  workspaces: ReturnType<typeof listWorkspaces>;
  activeWorkspaceId: string;
  onNavigate: (route: string) => void;
}) {
  const [busyWsId, setBusyWsId] = useState<string | null>(null);

  return (
    <div className="pg-orb-sheet-body">
      <div className="pg-orb-sheet-section">
        <strong className="pg-orb-sheet-section-title">Sections</strong>
        <ul className="pg-orb-sheet-list">
          {HOME_TABS.map((tab) => {
            const route = homeTabRoute(tab.id);
            const active = activeRoute === route;
            return (
              <li key={tab.id}>
                <button
                  type="button"
                  className={`pg-orb-sheet-row clickable${active ? " pg-orb-sheet-row-active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => onNavigate(route)}
                >
                  <span className="pg-orb-sheet-row-title">{tab.id}</span>
                  <span className="pg-orb-sheet-row-sub">{tab.shortcut}</span>
                </button>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              className={`pg-orb-sheet-row clickable${activeRoute === "/apps" ? " pg-orb-sheet-row-active" : ""}`}
              aria-current={activeRoute === "/apps" ? "page" : undefined}
              onClick={() => onNavigate("/apps")}
            >
              <span className="pg-orb-sheet-row-title">Panga apps</span>
              <span className="pg-orb-sheet-row-sub">Greengo, Sus-app &amp; Dictionary</span>
            </button>
          </li>
          <li>
            <button
              type="button"
              className={`pg-orb-sheet-row clickable${activeRoute === "/settings" ? " pg-orb-sheet-row-active" : ""}`}
              aria-current={activeRoute === "/settings" ? "page" : undefined}
              onClick={() => onNavigate("/settings")}
            >
              <span className="pg-orb-sheet-row-title">Settings</span>
              <span className="pg-orb-sheet-row-sub">AI, Orb, Sync &amp; Voice</span>
            </button>
          </li>
        </ul>
      </div>

      <div className="pg-orb-sheet-section">
        <strong className="pg-orb-sheet-section-title">Workspaces</strong>
        <ul className="pg-orb-sheet-list">
          {workspaces.map((ws) => {
            const label = formatWorkspaceLabel(ws, workspaces);
            const active = ws.id === activeWorkspaceId;
            return (
              <li key={ws.id}>
                <button
                  type="button"
                  className={`pg-orb-sheet-row clickable${active ? " pg-orb-sheet-row-active" : ""}`}
                  aria-pressed={active}
                  disabled={busyWsId !== null}
                  onClick={async () => {
                    if (active) {
                      onNavigate(activeRoute);
                      return;
                    }
                    setBusyWsId(ws.id);
                    try {
                      await switchWorkspace(ws.id);
                      notifyWorkspaceUpdated();
                      onNavigate(activeRoute);
                    } catch (e) {
                      showToast(e instanceof Error ? e.message : "Could not switch workspace.", "error");
                    } finally {
                      setBusyWsId(null);
                    }
                  }}
                >
                  <span className="pg-orb-sheet-row-title">{label}</span>
                  {active && <span className="pg-orb-sheet-row-sub">Active</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export default function OrbGoToSheet({ open, side, onClose, onBack }: Props) {
  const inRouter = useInRouterContext();
  const sheetRef = useRef<HTMLDivElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const skipRestoreFocusRef = useRef(false);

  useEffect(() => {
    if (!open) {
      if (!skipRestoreFocusRef.current) {
        const prev = lastFocusedRef.current;
        if (prev && prev.isConnected) prev.focus();
      }
      skipRestoreFocusRef.current = false;
      lastFocusedRef.current = null;
      return;
    }
    skipRestoreFocusRef.current = false;
    lastFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusTimer = window.setTimeout(() => {
      sheetRef.current?.focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab" && sheetRef.current) {
        const focusables = [...sheetRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )].filter((el) => el.offsetParent !== null || document.activeElement === el);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === sheetRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  function handleBack() {
    skipRestoreFocusRef.current = true;
    onBack?.();
  }

  return (
    <div
      className={`pg-orb-sheet-backdrop pg-orb-sheet-side-${side}`}
      role="dialog"
      aria-modal="true"
      aria-label="Go to section or workspace"
      onClick={onClose}
    >
      <div ref={sheetRef} tabIndex={-1} className="pg-orb-sheet sweep-on-mount" onClick={(e) => e.stopPropagation()}>
        <header className="pg-orb-sheet-header">
          {onBack && (
            <button
              type="button"
              className="orb-sheet-back btn-secondary btn-small clickable"
              aria-label="Back to Orb remote"
              onClick={handleBack}
            >
              ← Back
            </button>
          )}
          <h2>Go to</h2>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Close Go to"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        {inRouter ? (
          <GoToRouterBridge
            onSelectRoute={() => {
              skipRestoreFocusRef.current = true;
              onClose();
            }}
          />
        ) : (
          <GoToContent
            activeRoute="/home"
            workspaces={listWorkspaces()}
            activeWorkspaceId={getActiveWorkspaceId()}
            onNavigate={(route) => {
              window.dispatchEvent(new CustomEvent("panga-close-overlays"));
              window.location.assign(route);
              onClose();
            }}
          />
        )}
      </div>
    </div>
  );
}

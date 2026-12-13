import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import AssistantPanel from "./AssistantPanel";
import Orb from "./orb/Orb";
import { isOrbUiTarget } from "./orb/orbUi";
import InstallButton from "./InstallButton";
import SelectionCopy from "./SelectionCopy";
import { IconMenu, IconPaste, IconThoughts } from "./skeleton/SkeletonIcons";
import { captureAccountSettings } from "../data/workspaces";
import { getTheme, toggleTheme, type ThemeId } from "../theme/theme";
import { pasteWithFeedback } from "./quickPaste";
import { migrateStash } from "../data/clips";
import { clearAllLocalData } from "../data/db";
import { exitToLanding, resetGuestSession } from "../auth/session";
import { downloadSnapshot, importSnapshot, readSnapshotFile } from "../sync/snapshot";
import { notifyWorkspaceUpdated } from "../data/events";
import { confirmAction, confirmChoice, showToast } from "./ui";
import { stopSpeaking } from "../speech/tts";
import { SHORTCUT_ENTRIES, homeTabRoute, matchShortcut } from "../shortcuts";
import { guardUnsyncedOverwrite, useGoogleDriveSync } from "../sync/useGoogleDriveSync";

const GlobalSearch = lazy(() => import("./GlobalSearch"));
const ThoughtTrain = lazy(() => import("./ThoughtTrain"));
const DriveSyncReviewModal = lazy(() => import("./DriveSyncReviewModal"));
import { getSyncReadiness, useSyncIndicator } from "../sync/syncStatus";
import { startReminderScheduler } from "../data/reminders";
import GlobalWorkspacePrompt from "./GlobalWorkspacePrompt";
import ReminderAlertBanner from "./alerts/ReminderAlertBanner";
import { shareApp } from "../utils/shareApp";
import { isTouchOnly } from "../wheel/device";
import { openWheelWindow } from "../wheel/openWindow";
import ScreenLinkExtractOverlay from "./ScreenLinkExtractOverlay";
import {
  isScreenLinkExtractActive,
  startScreenLinkExtraction,
} from "../data/routeLinkExtractor";

export default function AppShell() {
  const [thoughtsOpen, setThoughtsOpen] = useState(false);
  const [thoughtsOpened, setThoughtsOpened] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchOpened, setSearchOpened] = useState(false);
  const [searchInitialDetail, setSearchInitialDetail] = useState<{
    query?: string;
    focus?: boolean;
    nonce: number;
  } | null>(null);
  const searchDetailNonceRef = useRef(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pendingExitAfterModal, setPendingExitAfterModal] = useState(false);
  const [workspaceEpoch, setWorkspaceEpoch] = useState(0);
  const [theme, setThemeState] = useState<ThemeId>(() => getTheme());
  const menuRef = useRef<HTMLDivElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const drive = useGoogleDriveSync({ enableAutoSync: true });
  const { syncNow } = drive;
  const sync = useSyncIndicator();
  const handleContinueSync = useCallback(() => {
    void syncNow().then((res) => {
      if (res?.pulled) {
        notifyWorkspaceUpdated();
        setWorkspaceEpoch((n) => n + 1);
      }
    });
  }, [syncNow]);
  useEffect(() => {
    let cancelled = false;
    void migrateStash().catch(() => {});
    void captureAccountSettings().catch(() => {});
    void Promise.resolve(startReminderScheduler()).catch(() => {});
    let stopInsights: (() => void) | null = null;
    void import("../data/dailyInsights")
      .then((m) => {
        if (cancelled) return;
        m.startDailyInsightsScheduler();
        stopInsights = m.stopDailyInsightsScheduler;
      })
      .catch(() => {});
    const onSwitched = () => {
      if (!cancelled) setWorkspaceEpoch((n) => n + 1);
    };
    const onThemeUpdated = () => {
      if (!cancelled) setThemeState(getTheme());
    };
    window.addEventListener("panga-workspace-switched", onSwitched);
    window.addEventListener("panga-theme-updated", onThemeUpdated);
    window.addEventListener("panga-settings-updated", onThemeUpdated);
    return () => {
      cancelled = true;
      stopInsights?.();
      window.removeEventListener("panga-workspace-switched", onSwitched);
      window.removeEventListener("panga-theme-updated", onThemeUpdated);
      window.removeEventListener("panga-settings-updated", onThemeUpdated);
    };
  }, []);

  // Sync indicator stays active via AppShell polling; workspace switches trigger Outlet refresh.

  // Reading belongs to the page it started on; never let it follow navigation.
  useEffect(() => {
    stopSpeaking();
  }, [location.pathname]);

  // Global keyboard shortcuts across tabs, search, and the shortcuts popover.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isScreenLinkExtractActive()) return;
      if (e.key === "Escape") {
        setShortcutsOpen(false);
        setMenuOpen(false);
        return;
      }
      const match = matchShortcut(e);
      if (!match) return;
      e.preventDefault();
      if (match.type === "tab") {
        setShortcutsOpen(false);
        setMenuOpen(false);
        setSearchOpen(false);
        navigate(match.route ?? homeTabRoute(match.tabId));
      } else if (match.type === "search") {
        setShortcutsOpen(false);
        setMenuOpen(false);
        setSearchOpened(true);
        setSearchOpen((o) => !o);
      } else if (match.type === "shortcuts") {
        setMenuOpen(false);
        setSearchOpen(false);
        setShortcutsOpen((o) => !o);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    const onOpenThoughts = () => {
      setThoughtsOpened(true);
      setThoughtsOpen(true);
    };
    const onOpenSearch = (ev: Event) => {
      const detail = (ev as CustomEvent<{ query?: string; focus?: boolean }>).detail;
      if (detail && (typeof detail.query === "string" || detail.focus === false)) {
        searchDetailNonceRef.current += 1;
        setSearchInitialDetail({
          query: detail.query,
          focus: detail.focus,
          nonce: searchDetailNonceRef.current,
        });
      }
      setSearchOpened(true);
      setSearchOpen(true);
    };
    const onNavigate = (ev: Event) => {
      const to = (ev as CustomEvent<{ to?: string }>).detail?.to;
      if (to) navigate(to);
    };
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except !== "header_menu" && except !== "this_screen") setMenuOpen(false);
      if (except !== "header_shortcuts" && except !== "this_screen") setShortcutsOpen(false);
      if (except !== "thought" && except !== "this_screen") setThoughtsOpen(false);
      if (except !== "search" && except !== "this_screen") setSearchOpen(false);
    };
    const onDriveSyncRequest = () => handleContinueSync();
    const onDriveSyncReview = () => void drive.openSyncReview();
    window.addEventListener("panga-open-thoughts", onOpenThoughts);
    window.addEventListener("panga-open-search", onOpenSearch);
    window.addEventListener("panga-navigate", onNavigate);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    window.addEventListener("panga-drive-sync-request", onDriveSyncRequest);
    window.addEventListener("panga-drive-sync-review", onDriveSyncReview);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("panga-open-thoughts", onOpenThoughts);
      window.removeEventListener("panga-open-search", onOpenSearch);
      window.removeEventListener("panga-navigate", onNavigate);
      window.removeEventListener("panga-close-overlays", onCloseOverlays);
      window.removeEventListener("panga-drive-sync-request", onDriveSyncRequest);
      window.removeEventListener("panga-drive-sync-review", onDriveSyncReview);
    };
  }, [navigate, handleContinueSync, drive]);

  // Close popovers when clicking outside them.
  useEffect(() => {
    if (!shortcutsOpen && !menuOpen) return;
    function onPointerDown(e: MouseEvent | TouchEvent) {
      if (isScreenLinkExtractActive()) return;
      const target = e.target as Node | null;
      if (isOrbUiTarget(target)) return;
      if (target && menuRef.current && !menuRef.current.contains(target)) {
        setShortcutsOpen(false);
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
    };
  }, [shortcutsOpen, menuOpen]);

  const finishExit = useCallback(() => {
    setPendingExitAfterModal(false);
    exitToLanding();
    navigate("/", { replace: true });
  }, [navigate]);

  async function handleExit() {
    setMenuOpen(false);
    const readiness = getSyncReadiness();

    if (readiness.status === "local_only") {
      try {
        if (!localStorage.getItem("panga_local_exit_hint_seen")) {
          localStorage.setItem("panga_local_exit_hint_seen", "1");
          showToast(
            "Saved on this device only — nothing is backed up to Google Drive.",
            "info",
            5000,
            { label: "Download JSON", onClick: () => void downloadSnapshot() }
          );
        }
      } catch {
        // Ignore storage errors for the one-time hint
      }
      finishExit();
      return;
    }

    if (readiness.status === "synced") {
      finishExit();
      return;
    }

    let conflictDetected = readiness.reason === "conflict";
    if (readiness.status === "dirty") {
      showToast("Saving to Google Drive...", "info");
      const outcome = await drive.syncBeforeLeave();
      if (outcome === "done") {
        finishExit();
        return;
      }
      if (outcome === "conflict") {
        conflictDetected = true;
      }
    }

    if (conflictDetected) {
      setPendingExitAfterModal(true);
      if (drive.report) {
        drive.setModalOpen(true);
      } else {
        await drive.openSyncReview();
      }
      return;
    }

    const latest = getSyncReadiness();
    const count = Math.max(1, latest.waitingChanges || readiness.waitingChanges);
    const choice = await confirmChoice<"download" | "leave" | "stay">({
      title: "Changes not backed up to Drive",
      message: `${count} change${count === 1 ? "" : "s"} aren't backed up to Drive yet.`,
      choices: [
        { value: "download", label: "Download JSON backup" },
        { value: "leave", label: "Exit anyway (kept on this device)", danger: true },
        { value: "stay", label: "Stay", primary: true },
      ],
      cancelValue: "stay",
    });

    if (choice === "download") {
      await downloadSnapshot();
      showToast("JSON backup downloaded.", "success");
      return;
    }
    if (choice === "leave") {
      finishExit();
    }
  }

  async function handleMenuUploadJson(file: File) {
    try {
      const ok = await guardUnsyncedOverwrite({
        title: "Replace unsynced local data?",
        detail: "Uploading a JSON backup will replace your current local data.",
        proceedLabel: "Upload anyway",
      });
      if (!ok) return;
      const snapshot = await readSnapshotFile(file);
      await importSnapshot(snapshot);
      notifyWorkspaceUpdated();
      setWorkspaceEpoch((n) => n + 1);
      showToast("JSON backup restored.", "success");
      navigate("/home");
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : "Failed to import JSON backup.", "error");
    }
  }

  async function handleMenuStartAfresh() {
    setMenuOpen(false);
    const readiness = getSyncReadiness();
    if (readiness.status === "dirty" || readiness.status === "blocked") {
      const ok = await guardUnsyncedOverwrite({
        title: "Start afresh?",
        detail: "This will wipe all existing local tasks, notes, links, reminders, and settings on this device, in every workspace.",
        proceedLabel: "Start afresh anyway",
      });
      if (!ok) return;
    } else {
      const confirmed = await confirmAction({
        title: "Start afresh?",
        message: "This will wipe all existing local tasks, notes, links, reminders, and settings on this device, in every workspace.",
        confirmLabel: "Start afresh",
        cancelLabel: "Cancel",
        danger: true,
      });
      if (!confirmed) return;
    }

    try {
      await clearAllLocalData();
      await resetGuestSession();
      notifyWorkspaceUpdated();
      setWorkspaceEpoch((n) => n + 1);
      showToast("Started a fresh workspace.", "info");
      navigate("/home");
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : "Could not start fresh workspace.", "error");
    }
  }

  return (
    <div className="app-shell">
      <header className="app-header sk-header">
        <div className="sk-header-inner">
          <div className="sk-header-brand">
            <Link
              to="/home?tab=Home"
              className="sk-header-section-link clickable"
              aria-label="Panga — open Home"
              data-tip="Open Home"
              data-tip-pos="bottom"
              data-tip-align="left"
            >
              Panga
            </Link>

            <button
              type="button"
              className="pg-connection-status sk-header-sync clickable"
              data-sync={sync.state}
              aria-live="polite"
              aria-label={`Sync: ${sync.label}`}
              title={`Sync: ${sync.label} — ${sync.detail}`}
              disabled={sync.state === "syncing"}
              onClick={() => {
                if (sync.state === "conflict") {
                  void drive.openSyncReview();
                } else {
                  handleContinueSync();
                }
              }}
            >
              <span className="pg-status-dot" data-sync={sync.state} aria-hidden="true" />
              <span className="pg-connection-label">{sync.label}</span>
            </button>
          </div>

          <div className="sk-header-actions">
            <button
              type="button"
              className="sk-hdr-btn clickable"
              aria-label="Paste"
              onClick={() => void pasteWithFeedback()}
              data-tip="Save what is on your clipboard"
              data-tip-pos="bottom"
            >
              <IconPaste />
              <span className="sk-hdr-label">Paste</span>
            </button>

            <button
              type="button"
              className="sk-hdr-btn clickable"
              aria-label="Thoughts"
              onClick={() => {
                window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "thought" } }));
                setThoughtsOpen(true);
              }}
              data-tip="Thought train — capture notes quickly"
              data-tip-pos="bottom"
            >
              <IconThoughts />
              <span className="sk-hdr-label">Thoughts</span>
            </button>

            <div className="header-popover-wrap" ref={menuRef}>
              <button
                type="button"
                className="sk-hdr-btn clickable"
                aria-label="Menu"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => {
                  if (!menuOpen) {
                    window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "header_menu" } }));
                  }
                  setShortcutsOpen(false);
                  setMenuOpen((o) => !o);
                }}
              >
                <IconMenu />
                <span className="sk-hdr-label">Menu</span>
              </button>
              {menuOpen && (
                <div className="header-popover dropdown-anim" role="menu" aria-label="App menu">
                  <div className="panel-head-row">
                    <strong className="panel-head-title">Menu</strong>
                    <button
                      type="button"
                      className="modal-close-x clickable"
                      aria-label="Close menu"
                      onClick={() => setMenuOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <Link
                    to="/apps"
                    className="header-menu-item clickable"
                    role="menuitem"
                    onClick={() => setMenuOpen(false)}
                  >
                    Panga apps
                  </Link>
                  {!isTouchOnly() && (
                    <button
                      type="button"
                      className="header-menu-item clickable"
                      role="menuitem"
                      onClick={() => {
                        if (!openWheelWindow()) showToast("Allow pop-ups to open the window.", "error");
                        setMenuOpen(false);
                      }}
                    >
                      Wheel Typer window
                    </button>
                  )}
                  <Link
                    to="/settings"
                    className="header-menu-item clickable"
                    role="menuitem"
                    onClick={() => setMenuOpen(false)}
                  >
                    Settings
                  </Link>
                  <button
                    type="button"
                    className="header-menu-item clickable"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      startScreenLinkExtraction();
                    }}
                  >
                    Extract link to clipboard
                  </button>
                  <button
                    type="button"
                    className="header-menu-item clickable"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setShortcutsOpen(true);
                    }}
                  >
                    Shortcuts
                  </button>
                  <button
                    type="button"
                    className="header-menu-item clickable"
                    role="menuitem"
                    onClick={() => setThemeState(toggleTheme())}
                  >
                    Theme: {theme === "dark" ? "Dark" : "Light"}
                  </button>
                  <button
                    type="button"
                    className="header-menu-item clickable"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      jsonInputRef.current?.click();
                    }}
                  >
                    Upload JSON
                  </button>
                  <button
                    type="button"
                    className="header-menu-item header-menu-danger clickable"
                    role="menuitem"
                    onClick={() => void handleMenuStartAfresh()}
                  >
                    Start afresh
                  </button>
                  <div className="header-menu-status" title={drive.auth.user?.email ?? undefined} aria-live="polite">
                    {drive.auth.user
                      ? `Google Drive: ${drive.auth.user.email || drive.auth.user.displayName || "Signed in"}${drive.auth.needsAuth ? " (reconnect)" : ""}`
                      : "Google Drive: Signed out"}
                  </div>
                  {!drive.auth.user ? (
                    <button
                      type="button"
                      className="header-menu-item clickable"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        void drive.openSyncReview();
                      }}
                    >
                      Sign in with Google
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="header-menu-item clickable"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          void drive.openSyncReview();
                        }}
                      >
                        {drive.auth.needsAuth ? "Reconnect Google Drive" : "Sync Google Drive"}
                      </button>
                      <button
                        type="button"
                        className="header-menu-item clickable"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          void drive.handleSignOut();
                        }}
                      >
                        Sign out of Google
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="header-menu-item clickable"
                    role="menuitem"
                    style={{ whiteSpace: "nowrap" }}
                    onClick={() => {
                      setMenuOpen(false);
                      void shareApp();
                    }}
                  >
                    Share this app
                  </button>
                  <a
                    className="header-menu-item clickable"
                    role="menuitem"
                    href="/privacy.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ display: "block", textDecoration: "none", color: "inherit" }}
                    onClick={() => setMenuOpen(false)}
                  >
                    Privacy Policy
                  </a>
                  <button
                    type="button"
                    className="header-menu-item header-menu-status clickable"
                    role="menuitem"
                    aria-live="polite"
                    title={`${sync.detail} Click to continue syncing.`}
                    disabled={sync.state === "syncing"}
                    onClick={() => {
                      setMenuOpen(false);
                      handleContinueSync();
                    }}
                  >
                    <span>Sync: {sync.label}</span>
                    {drive.auth.user && (
                      <span style={{ display: "block", fontSize: 11, color: "var(--color-text-muted)", fontWeight: 400 }}>
                        {sync.relativeSummary}
                      </span>
                    )}
                  </button>
                  <div className="header-menu-install">
                    <InstallButton />
                  </div>
                  <button
                    type="button"
                    className="header-menu-item header-menu-danger clickable"
                    role="menuitem"
                    onClick={() => void handleExit()}
                    style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}
                  >
                    <span>Exit</span>
                    {sync.waitingChanges > 0 && (
                      <span
                        className="pg-exit-badge"
                        aria-label={`${sync.waitingChanges} changes waiting`}
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: "1px 6px",
                          borderRadius: 999,
                          background: "var(--color-accent-issue, #dc2626)",
                          color: "#fff",
                        }}
                      >
                        {sync.waitingChanges}
                      </span>
                    )}
                  </button>
                  <div className="panel-foot-row">
                    <button type="button" className="btn-secondary btn-small clickable" onClick={() => setMenuOpen(false)}>
                      Close
                    </button>
                  </div>
                </div>
              )}
              {shortcutsOpen && (
                <div className="header-popover dropdown-anim" role="dialog" aria-label="Keyboard shortcuts">
                  <div className="panel-head-row">
                    <span className="header-popover-title" style={{ margin: 0 }}>Keyboard shortcuts</span>
                    <button
                      type="button"
                      className="modal-close-x clickable"
                      aria-label="Close shortcuts"
                      onClick={() => setShortcutsOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <ul className="shortcut-list">
                    {SHORTCUT_ENTRIES.map((entry) => (
                      <li key={`${entry.keys}-${entry.action}`} className="shortcut-row">
                        <span>{entry.action}</span>
                        <kbd>{entry.keys}</kbd>
                      </li>
                    ))}
                  </ul>
                  <div className="panel-foot-row">
                    <button type="button" className="btn-secondary btn-small clickable" onClick={() => setShortcutsOpen(false)}>
                      Close
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
      {searchOpened && (
        <Suspense fallback={null}>
          <GlobalSearch
            open={searchOpen}
            onOpenChange={setSearchOpen}
            hideTrigger
            initialDetail={searchInitialDetail}
          />
        </Suspense>
      )}
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json,application/json"
        aria-label="Upload JSON backup"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleMenuUploadJson(f);
          e.target.value = "";
        }}
      />
      <main className="app-main">
        <Outlet key={workspaceEpoch} />
      </main>
      <AssistantPanel suppressFab />
      <Orb />
      {thoughtsOpened && (
        <Suspense fallback={null}>
          <ThoughtTrain open={thoughtsOpen} onClose={() => setThoughtsOpen(false)} />
        </Suspense>
      )}
      <GlobalWorkspacePrompt />
      <ReminderAlertBanner />
      <SelectionCopy />
      <ScreenLinkExtractOverlay />
      {drive.modalOpen && (
        <Suspense fallback={null}>
          <DriveSyncReviewModal
            open={drive.modalOpen}
            report={drive.report}
            busy={drive.busy}
            accountEmail={drive.auth.user?.email}
            leaveActionLabel={pendingExitAfterModal ? "Exit anyway" : drive.leaveActionLabel}
            onLeaveAnyway={
              pendingExitAfterModal
                ? () => {
                    drive.setModalOpen(false);
                    finishExit();
                  }
                : drive.onLeaveAnyway
            }
            onMerge={() => {
              void drive.handleMerge().then((ok) => {
                if (ok) {
                  notifyWorkspaceUpdated();
                  setWorkspaceEpoch((n) => n + 1);
                  if (pendingExitAfterModal) finishExit();
                }
              });
            }}
            onPushLocal={() => {
              void drive.handlePushLocal().then((ok) => {
                if (ok && pendingExitAfterModal) finishExit();
              });
            }}
            onPullRemote={() => {
              void drive.handlePullRemote().then((ok) => {
                if (ok) {
                  notifyWorkspaceUpdated();
                  setWorkspaceEpoch((n) => n + 1);
                  if (pendingExitAfterModal) finishExit();
                }
              });
            }}
            onClose={() => {
              setPendingExitAfterModal(false);
              drive.setModalOpen(false);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

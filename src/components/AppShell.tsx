import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import GlobalSearch from "./GlobalSearch";
import AssistantPanel from "./AssistantPanel";
import Orb from "./orb/Orb";
import ThoughtTrain from "./ThoughtTrain";
import InstallButton from "./InstallButton";
import SelectionCopy from "./SelectionCopy";
import { IconMenu, IconPaste, IconTabs, IconThoughts } from "./skeleton/SkeletonIcons";
import { captureAccountSettings } from "../data/workspaces";
import { getTheme, toggleTheme, type ThemeId } from "../theme/theme";
import { pasteWithFeedback } from "./quickPaste";
import { migrateStash } from "../data/clips";
import { clearAllLocalData } from "../data/db";
import { exitToLanding, resetGuestSession } from "../auth/session";
import { downloadSnapshot, importSnapshot, readSnapshotFile } from "../sync/snapshot";
import { notifyWorkspaceUpdated } from "../ai/agent";
import { confirmAction, confirmChoice, showToast } from "./ui";
import { stopSpeaking } from "../speech/tts";
import { HOME_TABS, SHORTCUT_ENTRIES, homeTabRoute, matchShortcut } from "../shortcuts";
import DriveSyncReviewModal from "./DriveSyncReviewModal";
import { guardUnsyncedOverwrite, useGoogleDriveSync } from "../sync/useGoogleDriveSync";
import { getSyncReadiness, useSyncIndicator } from "../sync/syncStatus";
import { startReminderScheduler } from "../data/reminders";
import { startDailyInsightsScheduler, stopDailyInsightsScheduler } from "../data/dailyInsights";
import GlobalWorkspacePrompt from "./GlobalWorkspacePrompt";
import ReminderAlertBanner from "./alerts/ReminderAlertBanner";
import { shareApp } from "../utils/shareApp";

export default function AppShell() {
  const [thoughtsOpen, setThoughtsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [tabsOpen, setTabsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pendingExitAfterModal, setPendingExitAfterModal] = useState(false);
  const [workspaceEpoch, setWorkspaceEpoch] = useState(0);
  const [theme, setThemeState] = useState<ThemeId>(() => getTheme());
  const tabsRef = useRef<HTMLDivElement>(null);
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
  const activeTabParam = new URLSearchParams(location.search).get("tab");
  const isHomeOverview = location.pathname === "/home" && activeTabParam === "Home";
  const activeHomeTab =
    location.pathname === "/home"
      ? isHomeOverview
        ? "Home"
        : HOME_TABS.some((t) => t.id === activeTabParam)
        ? (activeTabParam as string)
        : "Task lists"
      : null;

  const headerSectionTitle = (() => {
    if (location.pathname === "/apps") return "Panga apps";
    if (location.pathname === "/settings") return "Settings";
    if (location.pathname === "/customize") return "Customize Orb";
    if (isHomeOverview) return "Home";
    if (activeHomeTab === "Task lists" || !activeHomeTab) return "TaskFlow";
    return activeHomeTab;
  })();

  useEffect(() => {
    let cancelled = false;
    void migrateStash().catch(() => {});
    void captureAccountSettings().catch(() => {});
    void Promise.resolve(startReminderScheduler()).catch(() => {});
    startDailyInsightsScheduler();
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
      stopDailyInsightsScheduler();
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
      if (e.key === "Escape") {
        setTabsOpen(false);
        setShortcutsOpen(false);
        setMenuOpen(false);
        return;
      }
      const match = matchShortcut(e);
      if (!match) return;
      e.preventDefault();
      if (match.type === "tab") {
        setTabsOpen(false);
        setShortcutsOpen(false);
        setMenuOpen(false);
        setSearchOpen(false);
        navigate(homeTabRoute(match.tabId));
      } else if (match.type === "search") {
        setTabsOpen(false);
        setShortcutsOpen(false);
        setMenuOpen(false);
        setSearchOpen((o) => !o);
      } else if (match.type === "shortcuts") {
        setTabsOpen(false);
        setMenuOpen(false);
        setSearchOpen(false);
        setShortcutsOpen((o) => !o);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    const onOpenThoughts = () => setThoughtsOpen(true);
    const onOpenSearch = () => setSearchOpen(true);
    const onNavigate = (ev: Event) => {
      const to = (ev as CustomEvent<{ to?: string }>).detail?.to;
      if (to) navigate(to);
    };
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except !== "header_tabs") setTabsOpen(false);
      if (except !== "header_menu") setMenuOpen(false);
      if (except !== "header_shortcuts") setShortcutsOpen(false);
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
    if (!tabsOpen && !shortcutsOpen && !menuOpen) return;
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node | null;
      if (target && tabsRef.current && !tabsRef.current.contains(target)) {
        setTabsOpen(false);
      }
      if (target && menuRef.current && !menuRef.current.contains(target)) {
        setShortcutsOpen(false);
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [tabsOpen, shortcutsOpen, menuOpen]);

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
          <Link
            to="/home?tab=Home"
            className="sk-header-section-link clickable"
            aria-label={`${headerSectionTitle} — open Home`}
            data-tip="Open Home"
            data-tip-pos="bottom"
            data-tip-align="left"
          >
            {headerSectionTitle}
          </Link>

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

            <div className="header-popover-wrap" ref={tabsRef}>
              <button
                type="button"
                className="sk-hdr-btn clickable"
                aria-label="Tabs"
                aria-expanded={tabsOpen}
                aria-haspopup="menu"
                onClick={() => {
                  if (!tabsOpen) {
                    window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "header_tabs" } }));
                  }
                  setMenuOpen(false);
                  setShortcutsOpen(false);
                  setTabsOpen((o) => !o);
                }}
              >
                <IconTabs />
                <span className="sk-hdr-label">Tabs</span>
              </button>
              {tabsOpen && (
                <div className="header-popover dropdown-anim" role="menu" aria-label="Tab routes">
                  <div className="panel-head-row">
                    <strong className="panel-head-title">Tabs</strong>
                    <button
                      type="button"
                      className="modal-close-x clickable"
                      aria-label="Close tabs"
                      onClick={() => setTabsOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <Link
                    to="/home?tab=Home"
                    className={`header-menu-item header-tab-item clickable${activeHomeTab === "Home" ? " header-menu-item-active" : ""}`}
                    role="menuitem"
                    aria-current={activeHomeTab === "Home" ? "page" : undefined}
                    onClick={() => setTabsOpen(false)}
                  >
                    <span>Home</span>
                  </Link>
                  {HOME_TABS.map((t) => {
                    const isActive = activeHomeTab === t.id;
                    return (
                      <Link
                        key={t.id}
                        to={homeTabRoute(t.id)}
                        className={`header-menu-item header-tab-item clickable${isActive ? " header-menu-item-active" : ""}`}
                        role="menuitem"
                        aria-current={isActive ? "page" : undefined}
                        onClick={() => setTabsOpen(false)}
                      >
                        <span>{t.id}</span>
                        <kbd className="header-tab-kbd">{t.shortcut}</kbd>
                      </Link>
                    );
                  })}
                  <div className="panel-foot-row">
                    <button type="button" className="btn-secondary btn-small clickable" onClick={() => setTabsOpen(false)}>
                      Close
                    </button>
                  </div>
                </div>
              )}
            </div>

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
                  setTabsOpen(false);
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
      <GlobalSearch open={searchOpen} onOpenChange={setSearchOpen} hideTrigger />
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
      <ThoughtTrain open={thoughtsOpen} onClose={() => setThoughtsOpen(false)} />
      <GlobalWorkspacePrompt />
      <ReminderAlertBanner />
      <SelectionCopy />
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
    </div>
  );
}

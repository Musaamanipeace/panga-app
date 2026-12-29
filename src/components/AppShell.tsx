import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import AssistantPanel from "./AssistantPanel";
import Orb from "./orb/Orb";
import { setOrbHidden, useOrbPrefs } from "./orb/orbPrefs";
import { isOrbUiTarget } from "./orb/orbUi";
import InstallButton from "./InstallButton";
import AppUpdateButton from "./AppUpdateButton";
import SelectionCopy from "./SelectionCopy";
import PangaLogo from "./PangaLogo";
import { IconBack, IconMenu, IconSearch, IconThoughts } from "./skeleton/SkeletonIcons";
import {
  clearPlaceHistory,
  consumeBackPlace,
  peekBackPlace,
  PLACE_HISTORY_EVENT,
  recordPlaceNavigation,
  type PlaceEntry,
} from "../utils/placeHistory";
import { captureAccountSettings, purgeExpiredDeletedWorkspaces } from "../data/workspaces";
import { getTheme, toggleTheme, type ThemeId } from "../theme/theme";
import { migrateStash } from "../data/clips";
import { clearAllLocalData } from "../data/db";
import { getHistoryState, subscribeHistory, type HistoryState } from "../data/history";
import { performRedo, performUndo } from "./UndoRedoControls";
import { exitToLanding, resetGuestSession } from "../auth/session";
import { downloadSnapshot, importSnapshot, readSnapshotFile } from "../sync/snapshot";
import { notifyWorkspaceUpdated } from "../data/events";
import { confirmAction, confirmChoice, showErrorToast, showToast } from "./ui";
import { stopSpeaking } from "../speech/tts";
import { guardUnsyncedOverwrite, useGoogleDriveSync } from "../sync/useGoogleDriveSync";
import { getSyncReadiness } from "../sync/syncStatus";

const GlobalSearch = lazy(() => import("./GlobalSearch"));
const ThoughtTrain = lazy(() => import("./ThoughtTrain"));
const ResourceQuickTaskModal = lazy(() => import("./ResourceQuickTaskModal"));
const DriveSyncReviewModal = lazy(() => import("./DriveSyncReviewModal"));
const SyncChooserSheet = lazy(() => import("./SyncChooserSheet"));
const CloudFirstSignInModal = lazy(() => import("../cloud/CloudFirstSignInModal"));
const CloudConflictModal = lazy(() => import("../cloud/CloudConflictModal"));
const PangaKeyboard = lazy(() => import("../keyboard/PangaKeyboard"));
const TutorialOverlay = lazy(() => import("../tutorial/TutorialOverlay"));
import { useTutorialState } from "../tutorial/tutorialState";
import { startKeyboardInputModeManager } from "../keyboard/keyboardInputMode";
import { useKeyboardPrefs } from "../keyboard/keyboardPrefs";
import {
  getCloudConfigProblem,
  getCloudConfigProblemMessage,
  isCloudConfigured,
  signInWithGoogleCloud,
} from "../cloud/client";
import {
  cloudSyncActions,
  useCloudSyncLifecycle,
  useCloudSyncSnapshot,
} from "../cloud/useCloudSync";
import {
  RESOURCE_QUICK_TASK_EVENT,
  type ResourceQuickTaskRequest,
} from "../data/resourceQuickTask";
import { startReminderScheduler } from "../data/reminders";
import GlobalWorkspacePrompt from "./GlobalWorkspacePrompt";
import ReminderAlertBanner from "./alerts/ReminderAlertBanner";
import UpdateAvailableBanner from "./UpdateAvailableBanner";
import { clearLastRoute, saveLastRoute } from "../pwa/lastRoute";
import { shareApp } from "../utils/shareApp";
import ScreenLinkExtractOverlay from "./ScreenLinkExtractOverlay";
import { isScreenLinkExtractActive } from "../data/routeLinkExtractor";
import { getUserProfile, type UserProfile } from "../data/accountSettings";
import { getProfileInitials, isSafeAvatarDataUrl } from "../utils/profileUtils";
import {
  QUICK_ACTION_ITEMS,
  setQuickActionEnabled,
  useQuickActionsPrefs,
} from "../data/quickActionsPrefs";

function MenuRowIcon({ children }: { children: React.ReactNode }) {
  return (
    <span className="header-menu-icon" aria-hidden="true">
      {children}
    </span>
  );
}

export default function AppShell() {
  const [thoughtsOpen, setThoughtsOpen] = useState(false);
  const [thoughtsOpened, setThoughtsOpened] = useState(false);
  const [resourceQuickTask, setResourceQuickTask] = useState<ResourceQuickTaskRequest | null>(null);
  const [resourceQuickTaskOpened, setResourceQuickTaskOpened] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchOpened, setSearchOpened] = useState(false);
  const [searchInitialDetail, setSearchInitialDetail] = useState<{
    query?: string;
    focus?: boolean;
    nonce: number;
  } | null>(null);
  const [searchDetailNonceRef] = [useRef(0)];
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [syncChooserOpen, setSyncChooserOpen] = useState(false);
  const [syncChooserOpened, setSyncChooserOpened] = useState(false);
  const [pendingExitAfterModal, setPendingExitAfterModal] = useState(false);
  const [workspaceEpoch, setWorkspaceEpoch] = useState(0);
  const [theme, setThemeState] = useState<ThemeId>(() => getTheme());
  const [profile, setProfile] = useState<UserProfile>(() => getUserProfile());
  const [historyState, setHistoryState] = useState<HistoryState>(() => getHistoryState());
  const orbPrefs = useOrbPrefs();
  const quickActionsPrefs = useQuickActionsPrefs();
  const { enabled: pangaKeyboardEnabled } = useKeyboardPrefs();
  const tutorialState = useTutorialState();
  const menuRef = useRef<HTMLDivElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const [backPlace, setBackPlace] = useState<PlaceEntry | null>(() => peekBackPlace());
  const drive = useGoogleDriveSync({ enableAutoSync: true });
  useCloudSyncLifecycle();
  const cloud = useCloudSyncSnapshot();
  const [cloudConflictsOpen, setCloudConflictsOpen] = useState(false);
  const [cloudFirstSyncDismissed, setCloudFirstSyncDismissed] = useState(false);
  const isCloudSignedIn = Boolean(cloud.user);
  const cloudConfigured = isCloudConfigured();
  const cloudDotState = cloud.phase === "idle" || cloud.phase === "local" ? "local" : cloud.phase;
  const sync = isCloudSignedIn
    ? {
        state: cloudDotState,
        label: cloud.label,
        detail: cloud.detail,
        waitingChanges: cloud.pendingCount,
        relativeSummary: cloud.lastSyncedAt
          ? `Last synced ${new Date(cloud.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
          : "",
      }
    : {
        state: "local" as const,
        label: "Local only",
        detail: cloudConfigured
          ? "Saved on this device only. Sign in to sync across devices."
          : "Saved on this device only. Cloud sync is not configured.",
        waitingChanges: 0,
        relativeSummary: "",
      };
  const handleAccountSignIn = useCallback(async () => {
    if (!cloudConfigured) {
      showToast(
        getCloudConfigProblemMessage(getCloudConfigProblem()) ??
          "Account sign-in is not configured in this build yet.",
        "info",
      );
      return;
    }
    try {
      const redirectTo = typeof window !== "undefined" ? `${window.location.origin}/` : undefined;
      const { error } = await signInWithGoogleCloud(redirectTo);
      if (error) showErrorToast(error, { action: "sign in with Google", area: "auth", scope: "AppShell.signIn" });
    } catch (err) {
      showErrorToast(err, { action: "sign in with Google", area: "auth", scope: "AppShell.signIn" });
    }
  }, [cloudConfigured]);
  const handleAccountSignOut = useCallback(async () => {
    if (cloud.pendingCount > 0) {
      const ok = await confirmAction({
        title: "Sign out with waiting changes?",
        message: `${cloud.pendingCount} change${cloud.pendingCount === 1 ? "" : "s"} haven't synced to your account yet. Signing out clears this device's sync queue and local data.`,
        confirmLabel: "Sign out",
        cancelLabel: "Cancel",
        danger: true,
      });
      if (!ok) return;
    }
    await cloudSyncActions.signOutAndClear();
    clearLastRoute();
    showToast("Signed out.", "info");
  }, [cloud.pendingCount]);
  const handleContinueSync = useCallback(() => {
    if (cloud.user) {
      if (cloud.firstSignInPrompt) {
        setCloudFirstSyncDismissed(false);
        return;
      }
      if (cloud.conflicts.length > 0) {
        setCloudConflictsOpen(true);
        return;
      }
      void cloudSyncActions.syncNow();
      return;
    }
    showToast(
      cloudConfigured
        ? "Sign in from Menu → Account to sync across devices."
        : "Saved on this device only. Cloud sync is not configured.",
      "info",
    );
  }, [cloud.user, cloud.firstSignInPrompt, cloud.conflicts.length, cloudConfigured]);
  useEffect(() => {
    return startKeyboardInputModeManager();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void migrateStash().catch(() => {});
    void captureAccountSettings().catch(() => {});
    void purgeExpiredDeletedWorkspaces().catch(() => {});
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
      if (!cancelled) {
        setThemeState(getTheme());
        setProfile(getUserProfile());
      }
    };
    const onProfileUpdated = () => {
      if (!cancelled) setProfile(getUserProfile());
    };
    window.addEventListener("panga-workspace-switched", onSwitched);
    window.addEventListener("panga-theme-updated", onThemeUpdated);
    window.addEventListener("panga-settings-updated", onThemeUpdated);
    window.addEventListener("panga-profile-updated", onProfileUpdated);
    return () => {
      cancelled = true;
      stopInsights?.();
      window.removeEventListener("panga-workspace-switched", onSwitched);
      window.removeEventListener("panga-theme-updated", onThemeUpdated);
      window.removeEventListener("panga-settings-updated", onThemeUpdated);
      window.removeEventListener("panga-profile-updated", onProfileUpdated);
    };
  }, []);

  // Sync indicator stays active via AppShell polling; workspace switches trigger Outlet refresh.

  // Reading belongs to the page it started on; never let it follow navigation.
  useEffect(() => {
    stopSpeaking();
  }, [location.pathname]);

  useEffect(() => {
    setBackPlace(recordPlaceNavigation(location.pathname, location.search, location.hash));
    saveLastRoute(location.pathname, location.search, location.hash);
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    const syncBackPlace = () => setBackPlace(peekBackPlace());
    window.addEventListener(PLACE_HISTORY_EVENT, syncBackPlace);
    return () => window.removeEventListener(PLACE_HISTORY_EVENT, syncBackPlace);
  }, []);

  useEffect(() => {
    setHistoryState(getHistoryState());
    return subscribeHistory(() => setHistoryState(getHistoryState()));
  }, []);

  const openThoughts = useCallback(() => {
    setThoughtsOpened(true);
    setThoughtsOpen(true);
  }, []);

  // Close header popovers on Escape.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isScreenLinkExtractActive()) return;
      if (e.key === "Escape") {
        setQuickActionsOpen(false);
        setMenuOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    const onOpenThoughts = () => {
      openThoughts();
    };
    const onResourceQuickTask = (ev: Event) => {
      const detail = (ev as CustomEvent<ResourceQuickTaskRequest>).detail;
      if (!detail) return;
      setResourceQuickTaskOpened(true);
      setResourceQuickTask(detail);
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
      if (except !== "header_quick_actions" && except !== "this_screen") setQuickActionsOpen(false);
      if (except !== "thought" && except !== "this_screen") setThoughtsOpen(false);
      if (except !== "search" && except !== "this_screen") setSearchOpen(false);
    };
    const onDriveSyncRequest = () => handleContinueSync();
    const onDriveSyncReview = () => void drive.openSyncReview();
    window.addEventListener("panga-open-thoughts", onOpenThoughts);
    window.addEventListener(RESOURCE_QUICK_TASK_EVENT, onResourceQuickTask);
    window.addEventListener("panga-open-search", onOpenSearch);
    window.addEventListener("panga-navigate", onNavigate);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    window.addEventListener("panga-drive-sync-request", onDriveSyncRequest);
    window.addEventListener("panga-drive-sync-review", onDriveSyncReview);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("panga-open-thoughts", onOpenThoughts);
      window.removeEventListener(RESOURCE_QUICK_TASK_EVENT, onResourceQuickTask);
      window.removeEventListener("panga-open-search", onOpenSearch);
      window.removeEventListener("panga-navigate", onNavigate);
      window.removeEventListener("panga-close-overlays", onCloseOverlays);
      window.removeEventListener("panga-drive-sync-request", onDriveSyncRequest);
      window.removeEventListener("panga-drive-sync-review", onDriveSyncReview);
    };
  }, [navigate, handleContinueSync, drive, openThoughts]);

  // Close popovers when clicking outside them.
  useEffect(() => {
    if (!quickActionsOpen && !menuOpen) return;
    function onPointerDown(e: MouseEvent | TouchEvent) {
      if (isScreenLinkExtractActive()) return;
      const target = e.target as Node | null;
      if (isOrbUiTarget(target)) return;
      if (target && menuRef.current && !menuRef.current.contains(target)) {
        setQuickActionsOpen(false);
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
    };
  }, [quickActionsOpen, menuOpen]);

  const finishExit = useCallback(() => {
    setPendingExitAfterModal(false);
    clearLastRoute();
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
      clearPlaceHistory();
      notifyWorkspaceUpdated();
      setWorkspaceEpoch((n) => n + 1);
      showToast("JSON backup restored.", "success");
      navigate("/home?tab=Home");
    } catch (e: unknown) {
      showErrorToast(e, { action: "import that backup", area: "backup", scope: "AppShell.importJson" });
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
      navigate("/home?tab=Home");
    } catch (e: unknown) {
      showErrorToast(e, { action: "start a fresh workspace", area: "storage", scope: "AppShell.startAfresh" });
    }
  }

  return (
    <div className="app-shell">
      <header className="app-header sk-header">
        <div className="sk-header-inner">
          <div className="sk-header-brand">
            {backPlace && (
              <button
                type="button"
                className="sk-plain-icon-btn sk-header-back-btn clickable"
                aria-label={`Back to ${backPlace.label}`}
                title={`Back to ${backPlace.label}`}
                data-tip={`Back to ${backPlace.label}`}
                data-tip-pos="bottom"
                data-tip-align="left"
                onClick={() => {
                  const target = consumeBackPlace();
                  if (target) navigate(target.url);
                }}
              >
                <IconBack width={20} height={20} />
              </button>
            )}
            <Link
              to="/home?tab=Home"
              className="sk-header-section-link clickable"
              aria-label="Panga — open Home"
              data-tip="Open Home"
              data-tip-pos="bottom"
              data-tip-align="left"
            >
              <PangaLogo size={24} className="sk-header-logo" />
              <span>Panga</span>
            </Link>

            <button
              type="button"
              className="sk-plain-icon-btn sk-header-sync-dot clickable"
              data-sync={sync.state}
              aria-live="polite"
              aria-label={`Sync: ${sync.label}`}
              title={sync.detail ? `Sync: ${sync.label} — ${sync.detail}` : `Sync: ${sync.label}`}
              disabled={sync.state === "syncing"}
              onClick={() => {
                handleContinueSync();
              }}
            >
              <span className="pg-status-dot" data-sync={sync.state} aria-hidden="true" />
            </button>
          </div>

          <div className="sk-header-actions">
            <button
              type="button"
              className="sk-plain-icon-btn clickable"
              aria-label="Search"
              title="Search everywhere"
              onClick={() => {
                window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "search" } }));
                setSearchOpened(true);
                setSearchOpen(true);
              }}
            >
              <IconSearch width={20} height={20} />
            </button>

            <button
              type="button"
              className="sk-plain-icon-btn clickable"
              aria-label="Thoughts"
              title="Thought train"
              onClick={() => {
                window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "thought" } }));
                openThoughts();
              }}
            >
              <IconThoughts width={20} height={20} />
            </button>

            <div className="header-popover-wrap" ref={menuRef}>
              <button
                type="button"
                className="sk-plain-icon-btn clickable"
                aria-label="Menu"
                title="Menu"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => {
                  if (!menuOpen) {
                    window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "header_menu" } }));
                  }
                  setQuickActionsOpen(false);
                  setMenuOpen((o) => !o);
                }}
              >
                <IconMenu width={20} height={20} />
              </button>
              {menuOpen && (() => {
                const profileName =
                  profile.displayName.trim() ||
                  cloud.user?.displayName ||
                  cloud.user?.email ||
                  "Local Profile";
                const profileSub =
                  profile.bio.trim() ||
                  cloud.user?.email ||
                  "Edit name, photo & bio";
                const avatarSafe = isSafeAvatarDataUrl(profile.avatarDataUrl)
                  ? profile.avatarDataUrl
                  : "";
                const initials = getProfileInitials(profileName);

                return (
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

                    <div className="header-popover-scroll">
                      {/* Profile header row linking to /profile */}
                      <Link
                        to="/profile"
                        className="header-menu-profile-slot clickable"
                        role="menuitem"
                        data-testid="menu-profile-slot"
                        onClick={() => setMenuOpen(false)}
                      >
                        <span className="header-menu-profile-avatar" aria-hidden="true">
                          {avatarSafe ? (
                            <img src={avatarSafe} alt="" />
                          ) : (
                            initials
                          )}
                        </span>
                        <span className="header-menu-profile-meta">
                          <span className="header-menu-profile-name">{profileName}</span>
                          <span className="header-menu-profile-sub">{profileSub}</span>
                        </span>
                      </Link>

                      {/* Group 0: Quick actions (Undo / Redo always enabled) */}
                      <div className="header-menu-divider" role="separator" />
                      <div className="header-menu-group" role="group" aria-label="Quick actions">
                        <div className="header-menu-group-label">Quick actions</div>
                        <button
                          type="button"
                          className={`header-menu-item clickable${!historyState.canUndo ? " header-menu-item-muted" : ""}`}
                          role="menuitem"
                          onClick={() => {
                            if (historyState.canUndo) {
                              setMenuOpen(false);
                              void performUndo();
                            } else {
                              showToast("Nothing to undo", "info");
                            }
                          }}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M9 14 4 9l5-5" />
                              <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">
                            {historyState.undoLabel ? `Undo: ${historyState.undoLabel}` : "Nothing to undo"}
                          </span>
                        </button>
                        <button
                          type="button"
                          className={`header-menu-item clickable${!historyState.canRedo ? " header-menu-item-muted" : ""}`}
                          role="menuitem"
                          onClick={() => {
                            if (historyState.canRedo) {
                              setMenuOpen(false);
                              void performRedo();
                            } else {
                              showToast("Nothing to redo", "info");
                            }
                          }}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="m15 14 5-5-5-5" />
                              <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">
                            {historyState.redoLabel ? `Redo: ${historyState.redoLabel}` : "Nothing to redo"}
                          </span>
                        </button>
                      </div>

                      {/* Group 1: Navigate */}
                      <div className="header-menu-divider" role="separator" />
                      <div className="header-menu-group" role="group" aria-label="Navigate">
                        <div className="header-menu-group-label">Navigate</div>
                        <Link
                          to="/downloads"
                          className="header-menu-item clickable"
                          role="menuitem"
                          onClick={() => setMenuOpen(false)}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                              <polyline points="7 10 12 15 17 10" />
                              <line x1="12" y1="15" x2="12" y2="3" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">Downloads</span>
                        </Link>
                        <Link
                          to="/settings"
                          className="header-menu-item clickable"
                          role="menuitem"
                          onClick={() => setMenuOpen(false)}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="12" cy="12" r="3" />
                              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">Settings</span>
                        </Link>
                      </div>

                      {/* Group 2: Data and sync */}
                      <div className="header-menu-divider" role="separator" />
                      <div className="header-menu-group" role="group" aria-label="Data and sync">
                        <div className="header-menu-group-label">Data and sync</div>
                        <button
                          type="button"
                          className="header-menu-item clickable"
                          role="menuitem"
                          aria-live="polite"
                          title={sync.detail || undefined}
                          disabled={sync.state === "syncing"}
                          onClick={() => {
                            setMenuOpen(false);
                            handleContinueSync();
                          }}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="23 4 23 10 17 10" />
                              <polyline points="1 20 1 14 7 14" />
                              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-body">
                            <span className="header-menu-main">
                              <span className="header-menu-label">
                                {sync.state === "synced" ? (
                                  "Synced"
                                ) : (
                                  <>
                                    Sync<span className="sr-only">: </span>
                                  </>
                                )}
                              </span>
                              {sync.state !== "synced" && (
                                <span className="header-menu-value">{sync.label}</span>
                              )}
                            </span>
                            {isCloudSignedIn && (sync.relativeSummary || sync.state === "synced") && (
                              <>
                                <span className="sr-only"> — </span>
                                <span className="header-menu-sub">
                                  {sync.relativeSummary || "Up to date"}
                                </span>
                              </>
                            )}
                          </span>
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
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                              <polyline points="17 8 12 3 7 8" />
                              <line x1="12" y1="3" x2="12" y2="15" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">Upload JSON</span>
                        </button>
                        <button
                          type="button"
                          className="header-menu-item header-menu-danger clickable"
                          role="menuitem"
                          onClick={() => void handleMenuStartAfresh()}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="3 6 5 6 21 6" />
                              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                              <path d="M10 11v6M14 11v6" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">Start afresh</span>
                        </button>
                      </div>

                      {/* Group 2b: Media (Google Drive media storage only) */}
                      <div className="header-menu-divider" role="separator" />
                      <div className="header-menu-group" role="group" aria-label="Media">
                        <div className="header-menu-group-label">Media</div>
                        {!drive.auth.user ? (
                          <button
                            type="button"
                            className="header-menu-item clickable"
                            role="menuitem"
                            onClick={() => {
                              setMenuOpen(false);
                              void drive.handleSignInOnly();
                            }}
                          >
                            <MenuRowIcon>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                                <circle cx="8.5" cy="8.5" r="1.5" />
                                <polyline points="21 15 16 10 5 21" />
                              </svg>
                            </MenuRowIcon>
                            <span className="header-menu-label">Connect Google Drive (media)</span>
                          </button>
                        ) : (
                          <>
                            {drive.auth.needsAuth && (
                              <button
                                type="button"
                                className="header-menu-item clickable"
                                role="menuitem"
                                onClick={() => {
                                  setMenuOpen(false);
                                  void drive.handleSignInOnly();
                                }}
                              >
                                <MenuRowIcon>
                                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="23 4 23 10 17 10" />
                                    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                                  </svg>
                                </MenuRowIcon>
                                <span className="header-menu-label">Reconnect Google Drive (media)</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="header-menu-item clickable"
                              role="menuitem"
                              onClick={() => {
                                setMenuOpen(false);
                                void drive.handleSignOut();
                              }}
                            >
                              <MenuRowIcon>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                                  <polyline points="16 17 21 12 16 7" />
                                  <line x1="21" y1="12" x2="9" y2="12" />
                                </svg>
                              </MenuRowIcon>
                              <span className="header-menu-label">Disconnect Google Drive</span>
                            </button>
                          </>
                        )}
                      </div>

                      {/* Group 3: App */}
                      <div className="header-menu-divider" role="separator" />
                      <div className="header-menu-group" role="group" aria-label="App">
                        <div className="header-menu-group-label">App</div>
                        <button
                          type="button"
                          className="header-menu-item clickable"
                          role="menuitem"
                          aria-pressed={!orbPrefs.hidden}
                          onClick={() => setOrbHidden(!orbPrefs.hidden)}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="12" cy="12" r="9" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">
                            Orb<span className="sr-only">: </span>
                          </span>
                          <span className="header-menu-value">{orbPrefs.hidden ? "Hidden" : "Shown"}</span>
                        </button>
                        <button
                          type="button"
                          className="header-menu-item clickable"
                          role="menuitem"
                          onClick={() => setThemeState(toggleTheme())}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">
                            Theme<span className="sr-only">: </span>
                          </span>
                          <span className="header-menu-value">{theme === "dark" ? "Dark" : "Light"}</span>
                        </button>
                        <button
                          type="button"
                          className="header-menu-item clickable"
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            setQuickActionsOpen(true);
                          }}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">Show undo and redo</span>
                          <span className="header-menu-value">
                            {quickActionsPrefs.undoRedo ? "On" : "Off"}
                          </span>
                        </button>
                        <InstallButton variant="menu" onAfterClick={() => setMenuOpen(false)} />
                        <AppUpdateButton variant="menu" onAfterClick={() => setMenuOpen(false)} />
                        <button
                          type="button"
                          className="header-menu-item clickable"
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            void shareApp();
                          }}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="18" cy="5" r="3" />
                              <circle cx="6" cy="12" r="3" />
                              <circle cx="18" cy="19" r="3" />
                              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
                              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">Share this app</span>
                        </button>
                        <a
                          className="header-menu-item clickable"
                          role="menuitem"
                          href="/privacy.html"
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setMenuOpen(false)}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">Privacy Policy</span>
                        </a>
                      </div>

                      {/* Group 4: Account */}
                      <div className="header-menu-divider" role="separator" />
                      <div className="header-menu-group" role="group" aria-label="Account">
                        <div className="header-menu-group-label">Account</div>
                        {!isCloudSignedIn ? (
                          <button
                            type="button"
                            className="header-menu-item clickable"
                            role="menuitem"
                            onClick={() => {
                              setMenuOpen(false);
                              void handleAccountSignIn();
                            }}
                          >
                            <MenuRowIcon>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                                <polyline points="10 17 15 12 10 7" />
                                <line x1="15" y1="12" x2="3" y2="12" />
                              </svg>
                            </MenuRowIcon>
                            <span className="header-menu-label">Sign in with Google</span>
                          </button>
                        ) : (
                          <>
                            <div className="header-menu-status" data-testid="menu-account-status">
                              <span className="header-menu-label">
                                {cloud.user?.email || cloud.user?.displayName || "Signed in"}
                              </span>
                              <span className="header-menu-value">{cloud.label}</span>
                            </div>
                            <button
                              type="button"
                              className="header-menu-item clickable"
                              role="menuitem"
                              disabled={cloud.busy}
                              onClick={() => {
                                setMenuOpen(false);
                                void handleAccountSignOut();
                              }}
                            >
                              <MenuRowIcon>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                                  <polyline points="16 17 21 12 16 7" />
                                  <line x1="21" y1="12" x2="9" y2="12" />
                                </svg>
                              </MenuRowIcon>
                              <span className="header-menu-label">Sign out</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="header-menu-item header-menu-danger clickable"
                          role="menuitem"
                          onClick={() => void handleExit()}
                        >
                          <MenuRowIcon>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                              <polyline points="16 17 21 12 16 7" />
                              <line x1="21" y1="12" x2="9" y2="12" />
                            </svg>
                          </MenuRowIcon>
                          <span className="header-menu-label">Exit</span>
                          {sync.waitingChanges > 0 && (
                            <span
                              className="pg-exit-badge"
                              aria-label={`${sync.waitingChanges} changes waiting`}
                            >
                              {sync.waitingChanges}
                            </span>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="panel-foot-row">
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => setMenuOpen(false)}
                      >
                        Close
                      </button>
                    </div>
                  </div>
                );
              })()}
              {quickActionsOpen && (
                <div className="header-popover dropdown-anim" role="dialog" aria-label="Quick actions">
                  <div className="panel-head-row">
                    <span className="header-popover-title" style={{ margin: 0 }}>Quick actions</span>
                    <button
                      type="button"
                      className="modal-close-x clickable"
                      aria-label="Close quick actions"
                      onClick={() => setQuickActionsOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                  <div className="header-popover-scroll">
                    <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: "0 0 10px" }}>
                      Choose which quick buttons appear in the header on this device.
                    </p>
                    {QUICK_ACTION_ITEMS.map((item) => {
                      const checked = quickActionsPrefs[item.id];
                      return (
                        <label
                          key={item.id}
                          className="header-quick-action-row clickable"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => setQuickActionEnabled(item.id, e.target.checked)}
                          />
                          <span className="header-quick-action-text">
                            <span className="header-quick-action-title">{item.label}</span>
                            <span className="header-quick-action-desc">{item.description}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="panel-foot-row">
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => setQuickActionsOpen(false)}
                    >
                      Done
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
      {pangaKeyboardEnabled && (
        <Suspense fallback={null}>
          <PangaKeyboard />
        </Suspense>
      )}
      {thoughtsOpened && (
        <Suspense fallback={null}>
          <ThoughtTrain open={thoughtsOpen} onClose={() => setThoughtsOpen(false)} />
        </Suspense>
      )}
      {resourceQuickTaskOpened && (
        <Suspense fallback={null}>
          <ResourceQuickTaskModal
            request={resourceQuickTask}
            onClose={() => setResourceQuickTask(null)}
          />
        </Suspense>
      )}
      <GlobalWorkspacePrompt />
      <ReminderAlertBanner />
      <UpdateAvailableBanner />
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
            onOpenChooser={() => {
              drive.setModalOpen(false);
              setSyncChooserOpened(true);
              setSyncChooserOpen(true);
            }}
            onClose={() => {
              setPendingExitAfterModal(false);
              drive.setModalOpen(false);
            }}
          />
        </Suspense>
      )}
      {syncChooserOpened && (
        <Suspense fallback={null}>
          <SyncChooserSheet
            open={syncChooserOpen}
            report={drive.report}
            onChanged={() => {
              notifyWorkspaceUpdated();
              setWorkspaceEpoch((n) => n + 1);
            }}
            onClose={() => setSyncChooserOpen(false)}
          />
        </Suspense>
      )}
      {cloud.firstSignInPrompt && !cloudFirstSyncDismissed && (
        <Suspense fallback={null}>
          <CloudFirstSignInModal
            open
            prompt={cloud.firstSignInPrompt}
            accountEmail={cloud.user?.email}
            busy={cloud.busy}
            error={cloud.error}
            onChoose={(choice) => {
              void cloudSyncActions.applyFirstSignInChoice(choice).then((res) => {
                if (res.ok) {
                  notifyWorkspaceUpdated();
                  setWorkspaceEpoch((n) => n + 1);
                }
              });
            }}
            onClose={() => setCloudFirstSyncDismissed(true)}
          />
        </Suspense>
      )}
      {cloudConflictsOpen && cloud.conflicts.length > 0 && (
        <Suspense fallback={null}>
          <CloudConflictModal
            open={cloudConflictsOpen}
            conflicts={cloud.conflicts}
            busy={cloud.busy}
            onResolve={(id, choice) => {
              void cloudSyncActions.resolveConflict(id, choice).then((ok) => {
                if (ok) {
                  notifyWorkspaceUpdated();
                  setWorkspaceEpoch((n) => n + 1);
                }
              });
            }}
            onClose={() => setCloudConflictsOpen(false)}
          />
        </Suspense>
      )}
      {tutorialState.status === "active" && (
        <Suspense fallback={null}>
          <TutorialOverlay />
        </Suspense>
      )}
    </div>
  );
}

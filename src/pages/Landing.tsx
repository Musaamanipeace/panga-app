import { useState, useCallback, useEffect, useRef } from "react";
import InstallButton from "../components/InstallButton";
import GoogleSignInButton from "../components/GoogleSignInButton";
import { useNavigate } from "react-router-dom";
import { canUseApp, resetGuestSession, resumeLocalSession } from "../auth/session";
import { clearAllLocalData } from "../data/db";
import { importSnapshot, readSnapshotFile } from "../sync/snapshot";
import { guardUnsyncedOverwrite } from "../sync/useGoogleDriveSync";
import { getSyncReadiness } from "../sync/syncStatus";
import { confirmAction, useLoadingBorderSignal } from "../components/ui";
import PangaLogo from "../components/PangaLogo";
import { shareApp } from "../utils/shareApp";
import {
  getCloudConfigProblem,
  getCloudConfigProblemMessage,
  isCloudConfigured,
  signInWithGoogleCloud,
} from "../cloud/client";
import { cloudSyncActions, useCloudSyncLifecycle, useCloudSyncSnapshot } from "../cloud/useCloudSync";
import CloudEmailAuthForm from "../cloud/CloudEmailAuthForm";
import { reportUserError } from "../utils/userMessages";
import "../styles/landing.css";

const OAUTH_RETURN_KEY = "panga_oauth_return_pending";

function hasOAuthReturnParams(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const search = new URLSearchParams(window.location.search);
    if (search.has("code") || search.has("access_token")) return true;
    const hash = window.location.hash.replace(/^#/, "");
    const hashParams = new URLSearchParams(hash);
    return hashParams.has("access_token") || hashParams.has("refresh_token");
  } catch {
    return false;
  }
}

export default function Landing() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  useLoadingBorderSignal(loading || googleBusy);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [otherWaysOpen, setOtherWaysOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const enteredFromOAuthRef = useRef(false);
  const initialOAuthReturnRef = useRef<boolean>(false);

  if (!initialOAuthReturnRef.current && typeof window !== "undefined") {
    let pending = false;
    try {
      pending = sessionStorage.getItem(OAUTH_RETURN_KEY) === "1" || hasOAuthReturnParams();
    } catch {
      pending = hasOAuthReturnParams();
    }
    initialOAuthReturnRef.current = pending;
  }

  useCloudSyncLifecycle();
  const cloud = useCloudSyncSnapshot();
  const cloudConfigured = isCloudConfigured();

  useEffect(() => {
    if (canUseApp()) {
      void navigate("/home?tab=Home");
    }
  }, [navigate]);

  const enterApp = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      if (!canUseApp()) {
        await resumeLocalSession();
      }
      navigate("/home?tab=Home");
    } catch (e: unknown) {
      setError(reportUserError(e, { action: "open your workspace", area: "storage", scope: "Landing.enterApp" }));
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  // When returning from Supabase Google OAuth to "/", detect the signed-in user and enter Home
  // without calling switchUserAccount(); sign-in itself never alters which local DB is open.
  useEffect(() => {
    if (!cloud.user || enteredFromOAuthRef.current) return;
    if (!initialOAuthReturnRef.current) return;
    enteredFromOAuthRef.current = true;
    try {
      sessionStorage.removeItem(OAUTH_RETURN_KEY);
    } catch {
      // ignore storage errors
    }
    void enterApp();
  }, [cloud.user, enterApp]);

  async function handleGoogleCloudSignIn() {
    setError(null);
    setSuccessNotice(null);
    if (!cloudConfigured) {
      setError(
        getCloudConfigProblemMessage(getCloudConfigProblem()) ??
          "Account sign-in is not configured in this build yet.",
      );
      return;
    }
    setGoogleBusy(true);
    try {
      try {
        sessionStorage.setItem(OAUTH_RETURN_KEY, "1");
      } catch {
        // ignore storage errors
      }
      const redirectTo = `${window.location.origin}/`;
      const { error: authErr } = await signInWithGoogleCloud(redirectTo);
      if (authErr) {
        try {
          sessionStorage.removeItem(OAUTH_RETURN_KEY);
        } catch {
          // ignore
        }
        setError(reportUserError(authErr, { action: "sign in with Google", area: "auth", scope: "Landing.googleSignIn" }));
      }
    } catch (e: unknown) {
      try {
        sessionStorage.removeItem(OAUTH_RETURN_KEY);
      } catch {
        // ignore
      }
      setError(reportUserError(e, { action: "sign in with Google", area: "auth", scope: "Landing.googleSignIn" }));
    } finally {
      setGoogleBusy(false);
    }
  }

  async function handleCloudSignOut() {
    setError(null);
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
    setLoading(true);
    try {
      await cloudSyncActions.signOutAndClear();
      setSuccessNotice("Signed out.");
    } catch (e: unknown) {
      setError(reportUserError(e, { action: "sign out", area: "auth", scope: "Landing.signOut" }));
    } finally {
      setLoading(false);
    }
  }

  const handleJsonImport = useCallback(
    async (file: File) => {
      setLoading(true);
      setError(null);
      setSuccessNotice(null);
      try {
        const ok = await guardUnsyncedOverwrite({
          title: "Replace unsynced local data?",
          detail: "Uploading a JSON backup will replace your current local data.",
          proceedLabel: "Upload anyway",
        });
        if (!ok) return;
        const snapshot = await readSnapshotFile(file);
        await importSnapshot(snapshot);
        setSuccessNotice("Backup restored. Opening workspace...");
        setTimeout(() => navigate("/home?tab=Home"), 400);
      } catch (e: unknown) {
        setError(reportUserError(e, { action: "import that backup", area: "backup", scope: "Landing.importJson" }));
      } finally {
        setLoading(false);
      }
    },
    [navigate]
  );

  async function handleStartAfresh() {
    setError(null);
    const readiness = getSyncReadiness();
    if (readiness.status === "dirty" || readiness.status === "blocked") {
      const ok = await guardUnsyncedOverwrite({
        title: "Start afresh?",
        detail: "This will wipe all existing local tasks, notes, links, reminders, and settings on this device.",
        proceedLabel: "Start afresh anyway",
      });
      if (!ok) return;
    } else {
      const confirmed = await confirmAction({
        title: "Start afresh?",
        message: "This will wipe all existing local tasks, notes, links, reminders, and settings on this device.",
        confirmLabel: "Start afresh",
        cancelLabel: "Cancel",
        danger: true,
      });
      if (!confirmed) return;
    }

    setLoading(true);
    try {
      await clearAllLocalData();
      await resetGuestSession();
      navigate("/home?tab=Home");
    } catch (e: unknown) {
      setError(reportUserError(e, { action: "start a fresh workspace", area: "storage", scope: "Landing.startAfresh" }));
    } finally {
      setLoading(false);
    }
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    const f = e.dataTransfer.files?.[0];
    if (f && (f.name.endsWith(".json") || f.type === "application/json")) {
      void handleJsonImport(f);
    } else {
      setError("Please drop a .json backup file.");
    }
  }

  const isBusy = loading || googleBusy || cloud.busy;

  return (
    <div className="lp">
      <div className="lp-glow" aria-hidden="true" />
      <div className="lp-shell">
        <header className="lp-nav">
          <a className="lp-brand" href="/" aria-label="Panga">
            <PangaLogo size={32} className="lp-brand-icon" />
            <span className="lp-brand-name">Panga</span>
          </a>
          <nav className="lp-nav-links" aria-label="Sections">
            <a href="#lp-workspaces">Workspaces</a>
            <a href="#lp-notes-tasks">Notes &amp; Tasks</a>
            <a href="#lp-quick-copy">Quick Copy</a>
            <a href="#lp-mobile-sync">Mobile Sync</a>
            <a href="#lp-tools">Tools</a>
          </nav>
          <div className="lp-nav-actions">
            <InstallButton />
          </div>
        </header>

        <main>
          <section className="lp-hero">
            <p className="lp-badge">
              <span className="lp-badge-dot" aria-hidden="true" />
              All Offline-First Productivity
            </p>
            <h1 className="lp-title">
              Capture thoughts. Tick off tasks.
              <br />
              Organize <span className="lp-title-accent">everything.</span>
            </h1>
            <p className="lp-sub">
              Panga is your ultra-fast offline-first workspace. Task lists with subtasks, instant undo &amp; redo,
              quick copy-paste, local profiles, mobile navigation assist, Vocabulary, and Wheel Typer — built to stay
              local or sync across devices with your account, while Google Drive holds media files.
            </p>

            {cloud.user ? (
              <div className="lp-signed-in" data-testid="landing-signed-in">
                <p className="lp-signed-in-label">
                  Signed in as <strong>{cloud.user.email || cloud.user.displayName || "Panga account"}</strong>
                </p>
                <div className="lp-cta">
                  <button
                    type="button"
                    className="lp-btn lp-btn-primary"
                    disabled={isBusy}
                    onClick={() => void enterApp()}
                  >
                    {loading ? "Opening..." : "Open Panga"}
                  </button>
                  <button
                    type="button"
                    className="lp-btn lp-btn-ghost"
                    disabled={isBusy}
                    onClick={() => void handleCloudSignOut()}
                  >
                    Sign out
                  </button>
                  <InstallButton variant="large" />
                </div>
              </div>
            ) : (
              <>
                <div className="lp-cta">
                  <button
                    type="button"
                    className="lp-btn lp-btn-primary"
                    disabled={isBusy}
                    onClick={() => void enterApp()}
                  >
                    {loading ? "Opening..." : "Continue Local"}
                  </button>
                  <div className="lp-google">
                    <GoogleSignInButton
                      label="Continue with Google"
                      loading={googleBusy}
                      disabled={isBusy}
                      onClick={() => void handleGoogleCloudSignIn()}
                    />
                  </div>
                  <InstallButton variant="large" />
                </div>

                {cloudConfigured && (
                  <div className="lp-other-signin">
                    <button
                      type="button"
                      className="lp-link"
                      aria-expanded={otherWaysOpen}
                      onClick={() => setOtherWaysOpen((o) => !o)}
                    >
                      Other ways to sign in
                    </button>
                    {otherWaysOpen && (
                      <div className="lp-other-signin-panel">
                        <CloudEmailAuthForm
                          variant="landing"
                          redirectTo={`${window.location.origin}/`}
                          onSignedIn={() => void enterApp()}
                        />
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            <p className="lp-trust">Works fully on this device. Sign in only to sync across devices and share.</p>

            {error && <p className="otp-error lp-msg">{error}</p>}
            {successNotice && <p className="otp-success lp-msg">{successNotice}</p>}
          </section>

          {/* Illustration only: shows the real tab and workspace names, no user data. */}
          <div className="lp-preview" aria-hidden="true">
            <div className="lp-window">
              <div className="lp-window-bar">
                <i /><i /><i />
                <span>Panga</span>
              </div>
              <div className="lp-window-body">
                <ul className="lp-side">
                  <li className="is-on">Main</li>
                  <li>Work</li>
                  <li>Personal</li>
                  <li>Study</li>
                </ul>
                <div className="lp-tiles">
                  <span>Tasks</span>
                  <span>Notes</span>
                  <span>Lists</span>
                  <span>Links</span>
                  <span>Clipboard</span>
                  <span>Reminders</span>
                </div>
              </div>
            </div>
            <div className="lp-phone">
              <div className="lp-phone-notch" />
              <div className="lp-phone-row" />
              <div className="lp-phone-row short" />
              <div className="lp-phone-row" />
              <div className="lp-phone-orb"><span /></div>
            </div>
            <div className="lp-apps-float">
              <b>Built-in Tabs</b>
              <span>Vocabulary</span>
              <span>Wheel Typer</span>
              <span>Clipboard</span>
            </div>
          </div>

          <section className="lp-features" aria-label="Features">
            <article className="lp-card" id="lp-workspaces">
              <IconFolder />
              <h2>Multiple Workspaces</h2>
              <p>Separate context for work, life and ideas, with nested workspaces and your own local profile photo and bio.</p>
            </article>
            <article className="lp-card" id="lp-notes-tasks">
              <IconChecks />
              <h2>Notes &amp; Tasks</h2>
              <p>Task lists with subtasks, notes, links, lists and reminders in one place — with quiet saves and instant Undo &amp; Redo.</p>
            </article>
            <article className="lp-card" id="lp-quick-copy">
              <IconBolt />
              <h2>Quick Copy-Paste</h2>
              <p>An instant snippet clipboard you can save to and copy from in one tap.</p>
            </article>
            <article className="lp-card" id="lp-mobile-assist">
              <IconPhone />
              <h2>Mobile Assist</h2>
              <p>A thumb-reach Orb for voice, typing, search and switching tabs on the go.</p>
            </article>
            <article className="lp-card" id="lp-mobile-sync">
              <IconSync />
              <h2>Mobile Sync</h2>
              <p>Sign in to sync your workspaces across devices automatically. Connect Google Drive in Settings for media files, or move a JSON snapshot anytime.</p>
            </article>
            <article className="lp-card" id="lp-tools">
              <IconPuzzle />
              <h2>Vocabulary &amp; Wheel Typer</h2>
              <p>Built-in tabs for your personal dictionary log and mouse-wheel typing, also available in the Type Assistant.</p>
            </article>
          </section>

          <section className="lp-more" aria-label="More ways to start">
            <h2>More ways to start</h2>
            <div className="lp-more-grid">
              <div className="lp-more-item">
                <h3>Start afresh</h3>
                <p>Wipe local data after confirmation and start a clean workspace.</p>
                <button type="button" className="lp-btn lp-btn-ghost" disabled={isBusy} onClick={() => void handleStartAfresh()}>
                  Start afresh
                </button>
              </div>
              <div className="lp-more-item">
                <h3>Upload JSON</h3>
                <p>Restore a previously exported Panga JSON backup.</p>
                <div
                  className={`lp-drop ${loading ? "is-active" : ""}`}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={onDrop}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                >
                  <strong>Drop a .json file here or click to Upload JSON</strong>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleJsonImport(f);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>
            </div>
          </section>
        </main>

        <footer className="lp-footer">
          <button type="button" className="lp-link" onClick={() => void shareApp()}>
            Share this app
          </button>
          <span aria-hidden="true">•</span>
          <a href="/privacy.html" target="_blank" rel="noopener noreferrer">
            Privacy Policy
          </a>
        </footer>
      </div>
    </div>
  );
}

const iconProps = {
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  className: "lp-card-icon",
};

function IconFolder() {
  return (
    <svg {...iconProps}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}
function IconChecks() {
  return (
    <svg {...iconProps}>
      <path d="m4 7 2 2 3-3M4 17l2 2 3-3M13 8h7M13 18h7" />
    </svg>
  );
}
function IconBolt() {
  return (
    <svg {...iconProps}>
      <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
    </svg>
  );
}
function IconPhone() {
  return (
    <svg {...iconProps}>
      <rect x="7" y="2" width="10" height="20" rx="2.5" />
      <path d="M11 18h2" />
    </svg>
  );
}
function IconSync() {
  return (
    <svg {...iconProps}>
      <path d="M20 11a8 8 0 0 0-14.5-4M4 13a8 8 0 0 0 14.5 4M5 3v4h4M19 21v-4h-4" />
    </svg>
  );
}
function IconPuzzle() {
  return (
    <svg {...iconProps}>
      <path d="M10 4a2 2 0 1 1 4 0v2h4v4h-2a2 2 0 1 0 0 4h2v4h-4v-2a2 2 0 1 0-4 0v2H6v-4h2a2 2 0 1 0 0-4H6V6h4z" />
    </svg>
  );
}

import { lazy, Suspense, useState, useCallback, useEffect, useRef } from "react";
import InstallButton from "../components/InstallButton";
import GoogleSignInButton from "../components/GoogleSignInButton";

const DriveSyncReviewModal = lazy(() => import("../components/DriveSyncReviewModal"));
const SyncChooserSheet = lazy(() => import("../components/SyncChooserSheet"));
import { useNavigate } from "react-router-dom";
import { canUseApp, resetGuestSession, resumeLocalSession } from "../auth/session";
import { clearAllLocalData } from "../data/db";
import { importSnapshot, readSnapshotFile } from "../sync/snapshot";
import { guardUnsyncedOverwrite, useGoogleDriveSync } from "../sync/useGoogleDriveSync";
import { getSyncReadiness } from "../sync/syncStatus";
import { confirmAction, showToast } from "../components/ui";
import PangaLogo from "../components/PangaLogo";
import { shareApp } from "../utils/shareApp";
import "../styles/landing.css";

export default function Landing() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [chooserOpen, setChooserOpen] = useState(false);
  const [chooserMounted, setChooserMounted] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const drive = useGoogleDriveSync();

  useEffect(() => {
    if (canUseApp()) {
      void navigate("/home?tab=Home");
    }
  }, [navigate]);

  const enterAppAfterDrive = useCallback(async () => {
    if (!canUseApp()) {
      await resumeLocalSession();
    }
    navigate("/home?tab=Home");
  }, [navigate]);

  async function handleGoogleDriveAuth() {
    setError(null);
    setSuccessNotice(null);
    const rep = await drive.refreshInspection({ interactive: true, openReview: false });
    if (!rep) return;
    if (rep.status === "in_sync") {
      showToast("Google Drive backup matches your local workspace.", "success");
      await enterAppAfterDrive();
      return;
    }
    drive.setModalOpen(true);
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
        setError(e instanceof Error ? e.message : "Failed to import JSON. Check the file format.");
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
      setError(e instanceof Error ? e.message : "Could not start fresh workspace.");
    } finally {
      setLoading(false);
    }
  }

  async function handleContinueLocal() {
    setError(null);
    setLoading(true);
    try {
      await resumeLocalSession();
      navigate("/home?tab=Home");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open local workspace.");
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

  const isBusy = loading || drive.auth.signingIn || drive.checking || drive.busy;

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
              local or back up to Google Drive.
            </p>

            <div className="lp-cta">
              <button
                type="button"
                className="lp-btn lp-btn-primary"
                disabled={isBusy}
                onClick={() => void handleContinueLocal()}
              >
                {loading ? "Opening..." : "Continue Local"}
              </button>
              <div className="lp-google">
                <GoogleSignInButton
                  label={drive.auth.user && !drive.auth.needsAuth ? "Sync & open with Google Drive" : "Sign in with Google Drive"}
                  loading={drive.auth.signingIn || drive.checking}
                  disabled={isBusy}
                  onClick={() => void handleGoogleDriveAuth()}
                />
              </div>
              <InstallButton variant="large" />
            </div>
            <p className="lp-trust">100% Offline-First • Your data stays on your device • No account required</p>

            {(error || drive.error) && <p className="otp-error lp-msg">{error || drive.error}</p>}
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
              <p>Back up to Google Drive or move a JSON snapshot between your devices.</p>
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
              {drive.auth.user && (
                <div className="lp-more-item">
                  <h3>Google Drive</h3>
                  <p>Signed in as {drive.auth.user.email || drive.auth.user.displayName || "Google account"}.</p>
                  <button type="button" className="lp-btn lp-btn-ghost" disabled={isBusy} onClick={() => void drive.handleSignOut()}>
                    Sign out of Google
                  </button>
                </div>
              )}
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

      {drive.modalOpen && (
        <Suspense fallback={null}>
          <DriveSyncReviewModal
            open={drive.modalOpen}
            report={drive.report}
            busy={drive.busy}
            accountEmail={drive.auth.user?.email}
            leaveActionLabel={drive.leaveActionLabel}
            onLeaveAnyway={drive.onLeaveAnyway}
            onMerge={() => {
              void drive.handleMerge().then((ok) => {
                if (ok) void enterAppAfterDrive();
              });
            }}
            onPushLocal={() => {
              void drive.handlePushLocal().then((ok) => {
                if (ok) void enterAppAfterDrive();
              });
            }}
            onPullRemote={() => {
              void drive.handlePullRemote().then((ok) => {
                if (ok) void enterAppAfterDrive();
              });
            }}
            onOpenChooser={() => {
              drive.setModalOpen(false);
              setChooserMounted(true);
              setChooserOpen(true);
            }}
            onClose={() => drive.setModalOpen(false)}
          />
        </Suspense>
      )}
      {chooserMounted && (
        <Suspense fallback={null}>
          <SyncChooserSheet
            open={chooserOpen}
            report={drive.report}
            onClose={() => setChooserOpen(false)}
          />
        </Suspense>
      )}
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

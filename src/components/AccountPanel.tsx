// Settings & Profile section: local profile (avatar, display name, 200-grapheme plain-text bio)
// + JSON account username + Download JSON / Upload JSON + Google Drive sync.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  downloadSnapshot,
  getJsonAccountUsername,
  importSnapshot,
  readSnapshotFile,
  setJsonAccountUsername,
} from "../sync/snapshot";
import { guardUnsyncedOverwrite, useGoogleDriveSync } from "../sync/useGoogleDriveSync";
import { useSyncIndicator } from "../sync/syncStatus";
import {
  getDriveAutoSyncEnabled,
  getUserProfile,
  setDriveAutoSyncEnabled,
  setUserProfile,
  type UserProfile,
} from "../data/accountSettings";
import {
  clampGraphemes,
  countGraphemes,
  getProfileInitials,
  isSafeAvatarDataUrl,
  MAX_BIO_GRAPHEMES,
  MAX_DISPLAY_NAME_GRAPHEMES,
  processProfileAvatar,
} from "../utils/profileUtils";
import CloudAccountCard from "../cloud/CloudAccountCard";

const DriveSyncReviewModal = lazy(() => import("./DriveSyncReviewModal"));
const SyncChooserSheet = lazy(() => import("./SyncChooserSheet"));
const CloudProfileSection = lazy(() => import("../cloud/CloudProfileSection"));

const DRIVE_STATUS_TEXT: Record<string, string> = {
  no_remote: "No Drive backup file yet",
  in_sync: "Up to date with Google Drive",
  local_ahead: "Local changes pending upload",
  remote_ahead: "Newer backup available on Drive",
  conflict: "Conflict: local & Drive both changed",
};

export default function AccountPanel() {
  const [profile, setProfile] = useState<UserProfile>(() => getUserProfile());
  const [displayName, setDisplayName] = useState<string>(() => getUserProfile().displayName);
  const [bio, setBio] = useState<string>(() => getUserProfile().bio);
  const [profileStatus, setProfileStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [userStatus, setUserStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [backupStatus, setBackupStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [backupLoading, setBackupLoading] = useState(false);
  const [autoSync, setAutoSync] = useState<boolean>(() => getDriveAutoSyncEnabled());
  const [chooserOpen, setChooserOpen] = useState(false);
  const [chooserMounted, setChooserMounted] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const drive = useGoogleDriveSync();
  const sync = useSyncIndicator();

  useEffect(() => {
    void getJsonAccountUsername().then(setUsername);
    const onSettings = () => setAutoSync(getDriveAutoSyncEnabled());
    const onProfile = () => {
      const latest = getUserProfile();
      setProfile(latest);
      setDisplayName(latest.displayName);
      setBio(latest.bio);
    };
    window.addEventListener("panga-settings-updated", onSettings);
    window.addEventListener("panga-profile-updated", onProfile);
    return () => {
      window.removeEventListener("panga-settings-updated", onSettings);
      window.removeEventListener("panga-profile-updated", onProfile);
    };
  }, []);

  function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileStatus("saving");
    const saved = setUserProfile({
      displayName: clampGraphemes(displayName, MAX_DISPLAY_NAME_GRAPHEMES),
      bio: clampGraphemes(bio, MAX_BIO_GRAPHEMES),
    });
    setProfile(saved);
    setDisplayName(saved.displayName);
    setBio(saved.bio);
    setProfileStatus("saved");
    setTimeout(() => setProfileStatus("idle"), 2000);
  }

  async function handleAvatarFileChange(file: File) {
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const encoded = await processProfileAvatar(file);
      const saved = setUserProfile({ avatarDataUrl: encoded });
      setProfile(saved);
    } catch (err: unknown) {
      setAvatarError(err instanceof Error ? err.message : "Could not process that image.");
    } finally {
      setAvatarBusy(false);
    }
  }

  function handleRemoveAvatar() {
    setAvatarError(null);
    const saved = setUserProfile({ avatarDataUrl: null });
    setProfile(saved);
  }

  async function handleSaveUsername(e: React.FormEvent) {
    e.preventDefault();
    setUserStatus("saving");
    const saved = await setJsonAccountUsername(username);
    setUsername(saved);
    setUserStatus("saved");
    setTimeout(() => setUserStatus("idle"), 2000);
  }

  async function handleDownloadJson() {
    setBackupLoading(true);
    setBackupStatus("saving");
    setBackupMessage(null);
    try {
      await downloadSnapshot();
      setBackupStatus("saved");
      setBackupMessage("JSON backup downloaded.");
    } catch (err: unknown) {
      setBackupStatus("error");
      setBackupMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupLoading(false);
      setTimeout(() => setBackupStatus("idle"), 3000);
    }
  }

  async function handleUploadJson(file: File) {
    setBackupLoading(true);
    setBackupStatus("saving");
    setBackupMessage(null);
    try {
      const ok = await guardUnsyncedOverwrite({
        title: "Replace unsynced local data?",
        detail: "Uploading a JSON backup will replace your current local data.",
        proceedLabel: "Upload anyway",
      });
      if (!ok) {
        setBackupStatus("idle");
        return;
      }
      const snap = await readSnapshotFile(file);
      await importSnapshot(snap);
      const restoredName = await getJsonAccountUsername();
      setUsername(restoredName);
      const restoredProfile = getUserProfile();
      setProfile(restoredProfile);
      setDisplayName(restoredProfile.displayName);
      setBio(restoredProfile.bio);
      setBackupStatus("saved");
      setBackupMessage("JSON backup restored. Reloading...");
      setTimeout(() => window.location.reload(), 1000);
    } catch (err: unknown) {
      setBackupStatus("error");
      setBackupMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupLoading(false);
    }
  }

  const driveBusy = drive.auth.signingIn || drive.checking || drive.busy;
  const bioCount = countGraphemes(bio);
  const safeAvatarUrl = isSafeAvatarDataUrl(profile.avatarDataUrl) ? profile.avatarDataUrl : null;
  const effectiveLabel =
    displayName.trim() ||
    profile.displayName ||
    drive.auth.user?.displayName ||
    username.trim() ||
    drive.auth.user?.email ||
    "Local profile";
  const initials = getProfileInitials(effectiveLabel);

  return (
    <section id="account" className="settings-section" style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: 20 }}>
      <div className="profile-editor-block">
        <h2 style={{ margin: "0 0 6px", fontSize: 18 }}>Profile</h2>
        <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--color-text-muted)" }}>
          Saved on this device and carried in your account sync and JSON backups.
        </p>

        <div className="profile-avatar-row">
          <div className="profile-avatar-preview" aria-label="Profile photo preview">
            {safeAvatarUrl ? (
              <img src={safeAvatarUrl} alt="Profile" />
            ) : (
              <span aria-hidden="true">{initials}</span>
            )}
          </div>
          <div className="profile-avatar-controls">
            <div className="profile-avatar-actions">
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={avatarBusy}
                onClick={() => avatarInputRef.current?.click()}
              >
                {avatarBusy ? "Processing…" : safeAvatarUrl ? "Change photo" : "Upload photo"}
              </button>
              {safeAvatarUrl && (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={avatarBusy}
                  onClick={handleRemoveAvatar}
                >
                  Remove photo
                </button>
              )}
            </div>
            <p className="profile-avatar-hint">
              PNG, JPEG, WebP, or GIF up to 5 MB. Cropped to 256×256; photo metadata is stripped.
            </p>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp"
              aria-label="Upload profile photo"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleAvatarFileChange(f);
                e.target.value = "";
              }}
            />
          </div>
        </div>

        {avatarError && (
          <p className="profile-error" role="alert">
            {avatarError}
          </p>
        )}

        <form onSubmit={handleSaveProfile} className="profile-form">
          <label className="profile-field">
            <span>Display name</span>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(clampGraphemes(e.target.value, MAX_DISPLAY_NAME_GRAPHEMES))}
              placeholder="Your name"
              autoComplete="name"
            />
          </label>

          <label className="profile-field">
            <span className="profile-bio-label-row">
              <span>Bio</span>
              <span className="profile-bio-counter" aria-live="polite">
                {bioCount} / {MAX_BIO_GRAPHEMES}
              </span>
            </span>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(clampGraphemes(e.target.value, MAX_BIO_GRAPHEMES))}
              placeholder="A short note about yourself (plain text)"
            />
          </label>

          {profile.bio && (
            <div className="profile-bio-preview" aria-label="Saved bio">
              <span className="profile-bio-preview-label">Saved bio</span>
              <p className="profile-bio-preview-text">{profile.bio}</p>
            </div>
          )}

          <div>
            <button type="submit" className="btn-primary btn-small clickable" disabled={profileStatus === "saving"}>
              {profileStatus === "saving" ? "Saving…" : profileStatus === "saved" ? "Saved" : "Save profile"}
            </button>
          </div>
        </form>
      </div>

      <hr className="profile-section-divider" />

      <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>JSON backup</h2>
      <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--color-text-muted)" }}>
        Save or restore a local JSON snapshot anytime — browser storage can be cleared.
      </p>

      <form onSubmit={(e) => void handleSaveUsername(e)} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 16 }}>
        <label style={{ fontSize: 13, fontWeight: 600, flex: 1, minWidth: 200 }}>
          Username (saved in your JSON file)
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Your local username"
            autoComplete="username"
            style={{ display: "block", width: "100%", marginTop: 4, padding: "8px 10px" }}
          />
        </label>
        <button type="submit" className="btn-primary btn-small clickable" disabled={userStatus === "saving"}>
          {userStatus === "saving" ? "Saving..." : userStatus === "saved" ? "Saved" : "Save username"}
        </button>
      </form>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button type="button" className="btn-primary btn-small clickable" disabled={backupLoading} onClick={() => void handleDownloadJson()}>
          Download JSON
        </button>
        <button type="button" className="btn-secondary btn-small clickable" disabled={backupLoading} onClick={() => fileInputRef.current?.click()}>
          Upload JSON
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleUploadJson(f);
            e.target.value = "";
          }}
        />
      </div>

      {backupMessage && (
        <p style={{ margin: "10px 0 0", fontSize: 13, color: backupStatus === "error" ? "#b91c1c" : "var(--color-text-muted)" }}>
          {backupMessage}
        </p>
      )}

      <CloudAccountCard />
      <Suspense fallback={null}>
        <CloudProfileSection />
      </Suspense>

      <div className="drive-sync-section" data-testid="drive-media-section">
        <h3 style={{ margin: 0, fontSize: 16 }}>Google Drive (media storage)</h3>
        {!drive.auth.user ? (
          <>
            <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
              Connect Google Drive to store and preview image, audio, and text files from your Media tab. Only files Panga creates are accessible (<code>drive.file</code>).
            </p>
            <div>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={driveBusy}
                onClick={() => void drive.handleSignInOnly()}
              >
                {drive.auth.signingIn || drive.checking ? "Connecting…" : "Connect Google Drive (media)"}
              </button>
            </div>
          </>
        ) : (
          <>
            <div style={{ fontSize: 13, color: "var(--color-text)" }}>
              Connected to <strong>{drive.auth.user.email || drive.auth.user.displayName || "Google Drive"}</strong>
            </div>
            <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
              {drive.auth.needsAuth
                ? "Media storage permission needs re-confirmation after reload."
                : "Used for files uploaded in the Media tab."}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              {drive.auth.needsAuth && (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={driveBusy}
                  onClick={() => void drive.handleSignInOnly()}
                >
                  {drive.auth.signingIn || drive.checking ? "Connecting…" : "Reconnect Google Drive (media)"}
                </button>
              )}
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={driveBusy}
                onClick={() => void drive.handleSignOut()}
              >
                Disconnect Google Drive
              </button>
            </div>
            <details style={{ marginTop: 6 }}>
              <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--color-text-muted)" }}>
                Optional Drive JSON backup
              </summary>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
                <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                  {drive.report ? DRIVE_STATUS_TEXT[drive.report.status] : sync.relativeSummary}
                </div>
                <label className="rem-checkbox-label" style={{ fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={autoSync}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setAutoSync(next);
                      setDriveAutoSyncEnabled(next);
                    }}
                  />
                  <span>Auto-back up JSON quietly after edits (prompt only on conflicts)</span>
                </label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    disabled={driveBusy}
                    onClick={() => void drive.openSyncReview()}
                  >
                    {drive.checking ? "Checking..." : "Review Drive backup"}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    disabled={driveBusy}
                    onClick={() => void drive.refreshInspection({ interactive: true, openReview: false })}
                  >
                    Check status
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    data-testid="account-choose-what-to-sync-btn"
                    disabled={driveBusy}
                    onClick={() => {
                      setChooserMounted(true);
                      setChooserOpen(true);
                    }}
                  >
                    Choose what to sync…
                  </button>
                  {(drive.baseline?.fileId || drive.report?.remoteFile) && !drive.auth.needsAuth && (
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={driveBusy}
                      onClick={() => void drive.handleDeleteRemoteBackup()}
                      style={{ color: "var(--color-accent-issue)" }}
                    >
                      Delete Drive backup
                    </button>
                  )}
                </div>
              </div>
            </details>
          </>
        )}

        {drive.error && (
          <p style={{ margin: 0, fontSize: 13, color: "var(--color-accent-issue)" }}>{drive.error}</p>
        )}
        <a href="/privacy.html" target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, color: "var(--color-text-muted)", textDecoration: "underline" }}>
          Privacy Policy
        </a>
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
                if (ok) void getJsonAccountUsername().then(setUsername);
              });
            }}
            onPushLocal={() => void drive.handlePushLocal()}
            onPullRemote={() => {
              void drive.handlePullRemote().then((ok) => {
                if (ok) void getJsonAccountUsername().then(setUsername);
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
    </section>
  );
}

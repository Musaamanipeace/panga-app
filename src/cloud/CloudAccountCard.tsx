// src/cloud/CloudAccountCard.tsx
// Supabase account sign-in/out and autosync controls mounted inside AccountPanel (/profile & Settings).
// Email and password inputs stay normal browser inputs so password managers work.

import { lazy, Suspense, useState } from "react";
import {
  isCloudConfigured,
  signInWithGoogleCloud,
} from "./client";
import { cloudSyncActions, useCloudSyncSnapshot } from "./useCloudSync";
import { getGoogleAuthState } from "../sync/googleAuth";
import CloudEmailAuthForm from "./CloudEmailAuthForm";
import { confirmAction } from "../components/ui";
import { reportUserError } from "../utils/userMessages";

const CloudFirstSignInModal = lazy(() => import("./CloudFirstSignInModal"));
const CloudConflictModal = lazy(() => import("./CloudConflictModal"));

export default function CloudAccountCard() {
  const cloud = useCloudSyncSnapshot();
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [firstSyncOpen, setFirstSyncOpen] = useState(false);

  const configured = isCloudConfigured();
  const driveConnected = Boolean(getGoogleAuthState().user);

  async function handleGoogle() {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const redirectTo = typeof window !== "undefined" ? `${window.location.origin}/` : undefined;
      const { error } = await signInWithGoogleCloud(redirectTo);
      if (error) setAuthError(reportUserError(error, { action: "sign in with Google", area: "auth", scope: "cloud-google-auth" }));
    } catch (err) {
      setAuthError(reportUserError(err, { action: "sign in with Google", area: "auth", scope: "cloud-google-auth" }));
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut() {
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
  }

  return (
    <div className="drive-sync-section" data-testid="cloud-account-card">
      <h3 style={{ margin: 0, fontSize: 16 }}>Panga account &amp; sync</h3>

      {!configured ? (
        <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
          Account sync isn&apos;t set up in this build yet. Your work stays safe on this device. Keep using Panga locally, or back up with Download JSON in Settings.
        </p>
      ) : !cloud.user ? (
        <>
          <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
            Sign in to sync your tasks, notes, lists, links, reminders, and settings quietly across devices.
            AI API keys always stay on this device.
          </p>

          <div>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              disabled={authBusy}
              onClick={() => void handleGoogle()}
            >
              {authBusy ? "Opening…" : "Continue with Google"}
            </button>
          </div>

          <CloudEmailAuthForm
            redirectTo={typeof window !== "undefined" ? `${window.location.origin}/` : undefined}
          />
        </>
      ) : (
        <>
          <div style={{ fontSize: 13, color: "var(--color-text)" }}>
            Signed in as <strong>{cloud.user.email || cloud.user.displayName || "Panga account"}</strong>
          </div>
          <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
            {cloud.detail ? `${cloud.label} — ${cloud.detail}` : cloud.label}
          </div>
          {!driveConnected && (
            <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
              Media stays on this device until you connect Google Drive (media) below.
            </div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            {cloud.firstSignInPrompt ? (
              <button
                type="button"
                className="btn-primary btn-small clickable"
                disabled={cloud.busy}
                onClick={() => setFirstSyncOpen(true)}
              >
                Choose initial sync…
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary btn-small clickable"
                disabled={cloud.busy || cloud.phase === "syncing"}
                onClick={() => void cloudSyncActions.syncNow()}
              >
                {cloud.phase === "syncing" ? "Syncing…" : "Sync now"}
              </button>
            )}
            {cloud.conflicts.length > 0 && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => setConflictsOpen(true)}
              >
                Review conflicts ({cloud.conflicts.length})
              </button>
            )}
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={cloud.busy}
              onClick={() => void handleSignOut()}
            >
              Sign out &amp; clear device
            </button>
          </div>
        </>
      )}

      {authError && (
        <p style={{ margin: 0, fontSize: 13, color: "var(--color-accent-issue)" }} role="alert">
          {authError}
        </p>
      )}

      {cloud.firstSignInPrompt && firstSyncOpen && (
        <Suspense fallback={null}>
          <CloudFirstSignInModal
            open={firstSyncOpen}
            prompt={cloud.firstSignInPrompt}
            accountEmail={cloud.user?.email}
            busy={cloud.busy}
            error={cloud.error}
            onChoose={(choice) => {
              void cloudSyncActions.applyFirstSignInChoice(choice).then((res) => {
                if (res.ok) setFirstSyncOpen(false);
              });
            }}
            onClose={() => setFirstSyncOpen(false)}
          />
        </Suspense>
      )}

      {conflictsOpen && cloud.conflicts.length > 0 && (
        <Suspense fallback={null}>
          <CloudConflictModal
            open={conflictsOpen}
            conflicts={cloud.conflicts}
            busy={cloud.busy}
            onResolve={(id, choice) => void cloudSyncActions.resolveConflict(id, choice)}
            onClose={() => setConflictsOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

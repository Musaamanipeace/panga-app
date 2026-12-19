// src/cloud/CloudAccountCard.tsx
// Supabase account sign-in/out and autosync controls mounted inside AccountPanel (/profile & Settings).
// Email and password inputs stay normal browser inputs so password managers work.

import { lazy, Suspense, useState } from "react";
import {
  isCloudConfigured,
  requestPasswordResetCloud,
  signInWithEmailCloud,
  signInWithGoogleCloud,
  signUpWithEmailCloud,
} from "./client";
import { cloudSyncActions, useCloudSyncSnapshot } from "./useCloudSync";
import { getGoogleAuthState } from "../sync/googleAuth";

const CloudFirstSignInModal = lazy(() => import("./CloudFirstSignInModal"));
const CloudConflictModal = lazy(() => import("./CloudConflictModal"));

type AuthMode = "signin" | "signup" | "reset";

export default function CloudAccountCard() {
  const cloud = useCloudSyncSnapshot();
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authMsg, setAuthMsg] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [firstSyncOpen, setFirstSyncOpen] = useState(false);

  const configured = isCloudConfigured();
  const driveConnected = Boolean(getGoogleAuthState().user);

  async function handleGoogle() {
    setAuthBusy(true);
    setAuthError(null);
    setAuthMsg(null);
    try {
      const { error } = await signInWithGoogleCloud();
      if (error) setAuthError(error.message);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Google sign-in failed.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    setAuthMsg(null);
    try {
      if (mode === "signin") {
        const { error } = await signInWithEmailCloud(email, password);
        if (error) setAuthError(error.message);
      } else if (mode === "signup") {
        const { error } = await signUpWithEmailCloud(email, password);
        if (error) {
          setAuthError(error.message);
        } else {
          setAuthMsg("Check your email to confirm your account, then sign in.");
          setMode("signin");
        }
      } else {
        const { error } = await requestPasswordResetCloud(email);
        if (error) {
          setAuthError(error.message);
        } else {
          setAuthMsg("Password reset link sent if an account exists for that email.");
        }
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Could not complete request.");
    } finally {
      setAuthBusy(false);
    }
  }

  return (
    <div className="drive-sync-section" data-testid="cloud-account-card">
      <h3 style={{ margin: 0, fontSize: 16 }}>Cloud sync account</h3>

      {!configured ? (
        <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
          Cloud sync is not configured in this build yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to turn it on.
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

          <form onSubmit={(e) => void handleSubmit(e)} className="profile-form" style={{ marginTop: 6 }}>
            <label className="profile-field">
              <span>Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                inputMode="email"
              />
            </label>
            {mode !== "reset" && (
              <label className="profile-field">
                <span>Password</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                />
              </label>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <button type="submit" className="btn-secondary btn-small clickable" disabled={authBusy}>
                {mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Send reset link"}
              </button>
              {mode === "signin" ? (
                <>
                  <button type="button" className="btn-secondary btn-small clickable" onClick={() => setMode("signup")}>
                    Need an account?
                  </button>
                  <button type="button" className="btn-secondary btn-small clickable" onClick={() => setMode("reset")}>
                    Forgot password?
                  </button>
                </>
              ) : (
                <button type="button" className="btn-secondary btn-small clickable" onClick={() => setMode("signin")}>
                  Back to sign in
                </button>
              )}
            </div>
          </form>
        </>
      ) : (
        <>
          <div style={{ fontSize: 13, color: "var(--color-text)" }}>
            Signed in as <strong>{cloud.user.email || cloud.user.displayName || "Panga account"}</strong>
          </div>
          <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
            {cloud.label} — {cloud.detail}
          </div>
          {!driveConnected && (
            <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
              Media stays on this device until you connect Google Drive below.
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
              onClick={() => void cloudSyncActions.signOutAndClear()}
            >
              Sign out &amp; clear device
            </button>
          </div>
        </>
      )}

      {authMsg && (
        <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>{authMsg}</p>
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

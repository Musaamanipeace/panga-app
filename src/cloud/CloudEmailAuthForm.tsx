// src/cloud/CloudEmailAuthForm.tsx
// Shared Supabase email/password sign-in, sign-up, and password reset form
// used by both Landing ("Other ways to sign in") and CloudAccountCard (/profile & Settings).

import { useState } from "react";
import {
  requestPasswordResetCloud,
  signInWithEmailCloud,
  signUpWithEmailCloud,
} from "./client";
import { reportUserError } from "../utils/userMessages";

type AuthMode = "signin" | "signup" | "reset";

export interface CloudEmailAuthFormProps {
  /** Optional redirect URL for email confirmation and password reset links. */
  redirectTo?: string;
  /** Compact landing style class prefix override. */
  variant?: "app" | "landing";
  /** Optional callback invoked after a successful sign-in. */
  onSignedIn?: () => void;
}

export default function CloudEmailAuthForm({
  redirectTo,
  variant = "app",
  onSignedIn,
}: CloudEmailAuthFormProps) {
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      if (mode === "signin") {
        const { error: signInErr } = await signInWithEmailCloud(email, password);
        if (signInErr) {
          setError(reportUserError(signInErr, { action: "sign in", area: "auth", scope: "cloud-email-signin" }));
        } else {
          onSignedIn?.();
        }
      } else if (mode === "signup") {
        const { error: signUpErr } = await signUpWithEmailCloud(email, password, redirectTo);
        if (signUpErr) {
          setError(reportUserError(signUpErr, { action: "create your account", area: "auth", scope: "cloud-email-signup" }));
        } else {
          setMsg("Check your email to confirm your account, then sign in.");
          setMode("signin");
        }
      } else {
        const { error: resetErr } = await requestPasswordResetCloud(email, redirectTo);
        if (resetErr) {
          setError(reportUserError(resetErr, { action: "send the reset link", area: "auth", scope: "cloud-password-reset" }));
        } else {
          setMsg("Password reset link sent if an account exists for that email.");
        }
      }
    } catch (err) {
      setError(reportUserError(err, { action: "complete that request", area: "auth", scope: "cloud-email-auth" }));
    } finally {
      setBusy(false);
    }
  }

  const isLanding = variant === "landing";
  const primaryBtnClass = isLanding ? "lp-btn lp-btn-ghost" : "btn-secondary btn-small clickable";
  const secondaryBtnClass = isLanding ? "lp-link" : "btn-secondary btn-small clickable";

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className={isLanding ? "lp-email-form" : "profile-form"}
      style={isLanding ? undefined : { marginTop: 6 }}
      data-testid="cloud-email-auth-form"
    >
      <label className={isLanding ? "lp-email-field" : "profile-field"}>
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
        <label className={isLanding ? "lp-email-field" : "profile-field"}>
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
      <div className={isLanding ? "lp-email-actions" : undefined} style={isLanding ? undefined : { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <button type="submit" className={primaryBtnClass} disabled={busy}>
          {busy
            ? "Working…"
            : mode === "signin"
              ? "Sign in"
              : mode === "signup"
                ? "Create account"
                : "Send reset link"}
        </button>
        {mode === "signin" ? (
          <>
            <button
              type="button"
              className={secondaryBtnClass}
              onClick={() => {
                setError(null);
                setMsg(null);
                setMode("signup");
              }}
            >
              Need an account?
            </button>
            <button
              type="button"
              className={secondaryBtnClass}
              onClick={() => {
                setError(null);
                setMsg(null);
                setMode("reset");
              }}
            >
              Forgot password?
            </button>
          </>
        ) : (
          <button
            type="button"
            className={secondaryBtnClass}
            onClick={() => {
              setError(null);
              setMsg(null);
              setMode("signin");
            }}
          >
            Back to sign in
          </button>
        )}
      </div>
      {msg && (
        <p className={isLanding ? "lp-msg lp-email-msg" : undefined} style={isLanding ? undefined : { margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
          {msg}
        </p>
      )}
      {error && (
        <p className={isLanding ? "otp-error lp-msg" : undefined} style={isLanding ? undefined : { margin: 0, fontSize: 13, color: "var(--color-accent-issue)" }} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

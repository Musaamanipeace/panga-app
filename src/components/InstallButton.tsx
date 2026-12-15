import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { showToast } from "./ui";
import { isOrbUiTarget } from "./orb/orbUi";
import { installInstructions, promptInstall, useInstallState } from "../pwa/install";

function InstallHelp({ onClose }: { onClose: () => void }) {
  const state = useInstallState();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div
      role="presentation"
      onClick={(e) => {
        if (isOrbUiTarget(e.target)) return;
        onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.45)",
        zIndex: 9500,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Install Panga"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "var(--color-bg)",
          color: "var(--color-text)",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius)",
          padding: 20,
          maxWidth: 380,
          width: "100%",
          textAlign: "left",
        }}
      >
        <div className="panel-head-row" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Install Panga</h2>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Close install instructions"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        {!state.secure && (
          <p style={{ color: "#b45309", fontSize: 13 }}>
            Installing needs a secure (HTTPS) connection, and this page isn't served over one.
          </p>
        )}
        <ol style={{ margin: "0 0 14px 0", paddingLeft: 20, lineHeight: 1.5, fontSize: 14 }}>
          {installInstructions(state.platform).map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <p style={{ fontSize: 12.5, color: "var(--color-text-muted)", margin: "0 0 14px 0" }}>
          Your browser offers its own install button only when it decides the app is installable, so this may not always
          appear on its own.
        </p>
        <div className="panel-foot-row">
          <button type="button" className="btn-secondary btn-small clickable" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn-primary btn-small clickable" onClick={onClose} autoFocus>
            Got it
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * "Install app" button. Triggers the browser's install prompt when it is
 * available; otherwise opens step-by-step instructions for the user's browser.
 * Hidden once Panga is running as an installed app.
 */
export default function InstallButton({
  variant = "compact",
  onAfterClick,
}: {
  variant?: "compact" | "large" | "menu";
  onAfterClick?: () => void;
}) {
  const state = useInstallState();
  const [helpOpen, setHelpOpen] = useState(false);

  if (state.installed) return null;

  async function onClick() {
    if (!state.canPrompt) {
      setHelpOpen(true);
      onAfterClick?.();
      return;
    }
    const outcome = await promptInstall();
    onAfterClick?.();
    if (outcome === "accepted") showToast("Installing Panga…", "info");
  }

  if (variant === "menu") {
    return (
      <>
        <button
          type="button"
          className="header-menu-item clickable"
          role="menuitem"
          onClick={() => void onClick()}
          title="Install Panga as an app on this device"
        >
          <span className="header-menu-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </span>
          <span className="header-menu-label">Install app</span>
        </button>
        {helpOpen && <InstallHelp onClose={() => setHelpOpen(false)} />}
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        className={`btn-secondary ${variant === "large" ? "btn-large" : "btn-small"} clickable`}
        onClick={() => void onClick()}
        data-tip="Install Panga as an app on this device"
        data-tip-pos="bottom"
      >
        Install app
      </button>
      {helpOpen && <InstallHelp onClose={() => setHelpOpen(false)} />}
    </>
  );
}

import { useState } from "react";
import InstallButton from "./InstallButton";
import WheelExtensionModal from "./apps/WheelExtensionModal";
import { useInstallState } from "../pwa/install";
import { isTouchOnly } from "../wheel/device";

export default function InstallSettings() {
  const state = useInstallState();
  const [extModalOpen, setExtModalOpen] = useState(false);
  const touchOnly = isTouchOnly();
  return (
    <section className="settings-section">
      <h2>Install &amp; Offline</h2>
      <p className="settings-help">
        Install Panga to get its own window, a home-screen or taskbar icon, and full offline use. Your data stays on this
        device either way.
      </p>
      {state.installed ? (
        <p style={{ margin: 0, color: "green", fontSize: 14 }}>Panga is installed on this device.</p>
      ) : (
        <InstallButton variant="large" />
      )}

      {!touchOnly && (
        <>
          <div className="wt-ext-settings-block">
            <h3>Wheel Typer browser extension</h3>
            <p className="settings-help">
              Install Wheel Typer in Chrome, Edge, Brave, or Firefox to scroll-type into any webpage text box.
            </p>
            <button
              type="button"
              className="btn-secondary clickable"
              onClick={() => setExtModalOpen(true)}
            >
              Install browser extension
            </button>
          </div>

          <WheelExtensionModal open={extModalOpen} onClose={() => setExtModalOpen(false)} />
        </>
      )}
    </section>
  );
}

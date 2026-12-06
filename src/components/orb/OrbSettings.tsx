import { Link, useInRouterContext } from "react-router-dom";
import {
  ORB_DIAMETERS,
  resetOrbPosition,
  setOrbLeftHanded,
  setOrbSize,
  updateOrbPrefs,
  useOrbPrefs,
  type OrbSize,
} from "./orbPrefs";
import { confirmAction, showToast } from "../ui";

const SIZES: Array<{ id: OrbSize; label: string }> = [
  { id: "M", label: `M (${ORB_DIAMETERS.M}px)` },
  { id: "L", label: `L (${ORB_DIAMETERS.L}px)` },
  { id: "XL", label: `XL (${ORB_DIAMETERS.XL}px)` },
];

export default function OrbSettings() {
  const prefs = useOrbPrefs();
  const inRouter = useInRouterContext();

  return (
    <section
      data-settings-section="orb"
      className="settings-section"
      aria-label="Orb settings"
      style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: 20 }}
    >
      <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Orb</h2>
      <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--color-text-muted)" }}>
        Configure the floating Orb on this device. Position, size, handedness, and ring layout stay on this device and are not included in JSON backups.
      </p>

      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div>
          <strong style={{ display: "block", fontSize: 14, marginBottom: 8 }}>Orb size</strong>
          <div className="btn-row" role="radiogroup" aria-label="Orb size">
            {SIZES.map((s) => {
              const active = prefs.size === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`chip clickable${active ? " chip-active" : ""}`}
                  onClick={() => setOrbSize(s.id)}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={prefs.leftHanded}
            onChange={(e) => setOrbLeftHanded(e.target.checked)}
          />
          <span>Left-hand mode (default Orb side to left edge)</span>
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={prefs.largeControls}
            onChange={(e) => updateOrbPrefs({ largeControls: e.target.checked })}
          />
          <span>Large controls (larger 48–64px tap targets and wider spacing across Panga)</span>
        </label>

        <div>
          <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={prefs.remoteOnlyMode}
              onChange={async (e) => {
                const next = e.target.checked;
                if (next) {
                  const ok = await confirmAction({
                    title: "Hide the bottom tab bar?",
                    message:
                      "Remote-only mode hides the bottom tab bar so you navigate with Orb -> Go to. You can still reach tabs from the header Tabs menu or turn this off anytime in Settings.",
                    confirmLabel: "Enable Remote-only mode",
                    cancelLabel: "Keep tab bar",
                  });
                  if (!ok) return;
                }
                updateOrbPrefs({ remoteOnlyMode: next });
              }}
            />
            <span>Remote-only mode (hide bottom tab bar; navigate via Orb)</span>
          </label>
          <p style={{ margin: "4px 0 0 28px", fontSize: 12, color: "var(--color-text-muted)" }}>
            Use Orb → Go to or header Tabs to switch sections. Turn this off here anytime.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => {
              resetOrbPosition();
              showToast("Orb position reset.", "info");
            }}
          >
            Reset position
          </button>
          {inRouter ? (
            <Link to="/customize" className="btn-primary btn-small clickable" style={{ textDecoration: "none" }}>
              Customize Orb ring &amp; typing tools
            </Link>
          ) : (
            <a href="/customize" className="btn-primary btn-small clickable" style={{ textDecoration: "none" }}>
              Customize Orb ring &amp; typing tools
            </a>
          )}
        </div>
      </div>
    </section>
  );
}

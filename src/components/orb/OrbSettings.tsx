import {
  ALL_REMOTE_ITEM_IDS,
  DEFAULT_REMOTE_PAGE_1,
  DEFAULT_REMOTE_PAGE_2,
  ORB_DIAMETERS,
  resetOrbPosition,
  setOrbLeftHanded,
  setOrbSize,
  updateOrbPrefs,
  useOrbPrefs,
  type OrbRemoteItemId,
  type OrbSize,
} from "./orbPrefs";
import { REMOTE_ITEM_DEFS } from "./remoteItems";
import { confirmAction, showToast } from "../ui";

const SIZES: Array<{ id: OrbSize; label: string }> = [
  { id: "M", label: `M (${ORB_DIAMETERS.M}px)` },
  { id: "L", label: `L (${ORB_DIAMETERS.L}px)` },
  { id: "XL", label: `XL (${ORB_DIAMETERS.XL}px)` },
];

export default function OrbSettings() {
  const prefs = useOrbPrefs();

  function moveInPage(page: 1 | 2, index: number, delta: -1 | 1) {
    const list = page === 1 ? [...prefs.remoteItems] : [...prefs.remotePage2Items];
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target], list[index]];
    updateOrbPrefs(page === 1 ? { remoteItems: list } : { remotePage2Items: list });
  }

  function assignPage(id: OrbRemoteItemId, nextPage: 1 | 2) {
    const p1 = prefs.remoteItems.filter((x) => x !== id);
    const p2 = prefs.remotePage2Items.filter((x) => x !== id);
    if (nextPage === 1) {
      updateOrbPrefs({ remoteItems: [...p1, id], remotePage2Items: p2 });
    } else {
      updateOrbPrefs({ remoteItems: p1.length > 0 ? p1 : [id], remotePage2Items: p1.length > 0 ? [...p2, id] : p2 });
    }
  }

  return (
    <section
      data-settings-section="orb"
      className="settings-section"
      aria-label="Orb settings"
      style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: 20 }}
    >
      <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Orb</h2>
      <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--color-text-muted)" }}>
        Customize the floating Orb on this device. Position, size, and ring layout stay on this device and are not included in JSON backups.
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

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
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
          <a href="/customize" className="btn-primary btn-small clickable" style={{ textDecoration: "none" }}>
            Open Customize Orb screen
          </a>
        </div>

        <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            <strong style={{ fontSize: 14 }}>Orb remote items</strong>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() =>
                updateOrbPrefs({
                  remoteItems: [...DEFAULT_REMOTE_PAGE_1],
                  remotePage2Items: [...DEFAULT_REMOTE_PAGE_2],
                })
              }
            >
              Reset ring defaults
            </button>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--color-text-muted)", marginBottom: 6 }}>
                Page 1 ({prefs.remoteItems.length})
              </span>
              <ul className="pg-orb-settings-list">
                {prefs.remoteItems.map((id, idx) => (
                  <li key={id} className="pg-orb-settings-row">
                    <span>{REMOTE_ITEM_DEFS[id].label}</span>
                    <div className="btn-row">
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        aria-label={`Move ${REMOTE_ITEM_DEFS[id].label} earlier`}
                        disabled={idx === 0}
                        onClick={() => moveInPage(1, idx, -1)}
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        aria-label={`Move ${REMOTE_ITEM_DEFS[id].label} later`}
                        disabled={idx === prefs.remoteItems.length - 1}
                        onClick={() => moveInPage(1, idx, 1)}
                      >
                        Down
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        disabled={prefs.remoteItems.length <= 1}
                        onClick={() => assignPage(id, 2)}
                      >
                        To page 2
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--color-text-muted)", marginBottom: 6 }}>
                Page 2 ({prefs.remotePage2Items.length})
              </span>
              <ul className="pg-orb-settings-list">
                {prefs.remotePage2Items.map((id, idx) => (
                  <li key={id} className="pg-orb-settings-row">
                    <span>{REMOTE_ITEM_DEFS[id].label}</span>
                    <div className="btn-row">
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        aria-label={`Move ${REMOTE_ITEM_DEFS[id].label} earlier`}
                        disabled={idx === 0}
                        onClick={() => moveInPage(2, idx, -1)}
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        aria-label={`Move ${REMOTE_ITEM_DEFS[id].label} later`}
                        disabled={idx === prefs.remotePage2Items.length - 1}
                        onClick={() => moveInPage(2, idx, 1)}
                      >
                        Down
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => assignPage(id, 1)}
                      >
                        To page 1
                      </button>
                    </div>
                  </li>
                ))}
                {prefs.remotePage2Items.length === 0 && (
                  <li style={{ fontSize: 13, color: "var(--color-text-muted)" }}>
                    No items on Page 2. Available: {ALL_REMOTE_ITEM_IDS.length} items total.
                  </li>
                )}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

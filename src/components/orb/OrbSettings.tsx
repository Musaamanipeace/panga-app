import { Link, useInRouterContext } from "react-router-dom";
import {
  ALL_STATIC_TOOL_IDS,
  DEFAULT_STATIC_TOOLS,
  MAX_STATIC_TOOLS,
  ORB_DIAMETERS,
  resetOrbPosition,
  setOrbLeftHanded,
  setOrbSize,
  updateOrbPrefs,
  useOrbPrefs,
  type OrbSize,
  type OrbStaticToolId,
} from "./orbPrefs";
import { STATIC_TOOL_DEFS } from "./remoteItems";
import { OrbToolIcon } from "./OrbRemoteRing";
import OrbRingEditor from "./OrbRingEditor";
import { confirmAction, showToast } from "../ui";

const SIZES: Array<{ id: OrbSize; label: string }> = [
  { id: "M", label: `M (${ORB_DIAMETERS.M}px)` },
  { id: "L", label: `L (${ORB_DIAMETERS.L}px)` },
  { id: "XL", label: `XL (${ORB_DIAMETERS.XL}px)` },
];

export default function OrbSettings() {
  const prefs = useOrbPrefs();
  const inRouter = useInRouterContext();
  const selectedTools = prefs.staticTools;
  const availableTools = ALL_STATIC_TOOL_IDS.filter((id) => !selectedTools.includes(id));
  const atMaxStatic = selectedTools.length >= MAX_STATIC_TOOLS;
  const isDefaultStatic =
    selectedTools.length === DEFAULT_STATIC_TOOLS.length &&
    selectedTools.every((id, idx) => id === DEFAULT_STATIC_TOOLS[idx]);

  function addStaticTool(id: OrbStaticToolId) {
    if (selectedTools.includes(id) || selectedTools.length >= MAX_STATIC_TOOLS) return;
    updateOrbPrefs({ staticTools: [...selectedTools, id] });
  }

  function removeStaticTool(id: OrbStaticToolId) {
    updateOrbPrefs({ staticTools: selectedTools.filter((item) => item !== id) });
  }

  function replaceStaticTool(index: number, nextId: OrbStaticToolId) {
    if (selectedTools[index] === nextId) return;
    const next = [...selectedTools];
    const existingIdx = next.indexOf(nextId);
    if (existingIdx !== -1) {
      next[existingIdx] = next[index];
    }
    next[index] = nextId;
    updateOrbPrefs({ staticTools: next });
  }

  function moveStaticTool(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= selectedTools.length) return;
    const next = [...selectedTools];
    const [picked] = next.splice(index, 1);
    next.splice(target, 0, picked);
    updateOrbPrefs({ staticTools: next });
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
        Configure the floating Orb on this device. Position, size, handedness, static tools, and ring layout stay on this device and are not included in JSON backups.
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
                    title: "Hide the extra tab bar?",
                    message:
                      "Remote-only mode hides the extra tab bar so you navigate with Orb -> Go to. Each section's own view switcher (Tasks, Calendar, Reminders, Priority, Notes, Folders, Media, Links) stays visible, and you can turn this off anytime in Settings.",
                    confirmLabel: "Enable Remote-only mode",
                    cancelLabel: "Keep tab bar",
                  });
                  if (!ok) return;
                }
                updateOrbPrefs({ remoteOnlyMode: next });
              }}
            />
            <span>Remote-only mode (hide extra tab bar; navigate via Orb)</span>
          </label>
          <p style={{ margin: "4px 0 0 28px", fontSize: 12, color: "var(--color-text-muted)" }}>
            Use Orb → Go to or the Tabs row to switch sections. Section view switchers stay visible. Turn this off here anytime.
          </p>
        </div>

        <div className="pg-orb-static-settings" data-testid="orb-static-tools-settings">
          <div className="pg-orb-static-settings-head">
            <div>
              <strong style={{ display: "block", fontSize: 14 }}>
                Orb static bar tools ({selectedTools.length} / {MAX_STATIC_TOOLS})
              </strong>
              <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--color-text-muted)" }}>
                Select up to {MAX_STATIC_TOOLS} quick buttons always shown on the Orb bar (defaults: Search, Tabs).
              </p>
            </div>
            {!isDefaultStatic && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => updateOrbPrefs({ staticTools: [...DEFAULT_STATIC_TOOLS] })}
              >
                Reset static tools
              </button>
            )}
          </div>

          {selectedTools.length === 0 ? (
            <p style={{ margin: "10px 0 0", fontSize: 13, color: "var(--color-text-muted)" }}>
              No static bar tools selected. Add up to {MAX_STATIC_TOOLS} tools below.
            </p>
          ) : (
            <div className="pg-orb-static-slots" role="list" aria-label="Selected Orb static tools">
              {selectedTools.map((id, idx) => {
                const def = STATIC_TOOL_DEFS[id];
                const slotChoices: OrbStaticToolId[] = [
                  id,
                  ...availableTools,
                ];
                return (
                  <div key={`${id}-${idx}`} role="listitem" className="pg-orb-static-slot">
                    <span className="pg-orb-static-slot-num" aria-hidden="true">
                      {idx + 1}
                    </span>
                    <span className="pg-orb-static-slot-icon" aria-hidden="true">
                      <OrbToolIcon id={id} size={16} />
                    </span>
                    <select
                      aria-label={`Change Orb static tool ${idx + 1}`}
                      className="pg-orb-static-select"
                      value={id}
                      onChange={(e) => replaceStaticTool(idx, e.target.value as OrbStaticToolId)}
                    >
                      {slotChoices.map((choiceId) => (
                        <option key={choiceId} value={choiceId}>
                          {STATIC_TOOL_DEFS[choiceId].label}
                        </option>
                      ))}
                    </select>
                    {selectedTools.length > 1 && (
                      <>
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable pg-orb-static-icon-btn"
                          aria-label={`Move ${def.label} earlier`}
                          disabled={idx === 0}
                          onClick={() => moveStaticTool(idx, -1)}
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-small clickable pg-orb-static-icon-btn"
                          aria-label={`Move ${def.label} later`}
                          disabled={idx === selectedTools.length - 1}
                          onClick={() => moveStaticTool(idx, 1)}
                        >
                          →
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable pg-orb-static-icon-btn"
                      aria-label={`Remove ${def.label} from Orb bar`}
                      onClick={() => removeStaticTool(id)}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pg-orb-static-pool">
            <span className="pg-orb-static-pool-label">
              {atMaxStatic
                ? "Maximum 3 tools selected — remove one or use a dropdown above to change it."
                : `Add tool (${MAX_STATIC_TOOLS - selectedTools.length} slot${MAX_STATIC_TOOLS - selectedTools.length === 1 ? "" : "s"} left):`}
            </span>
            <div className="btn-row pg-orb-static-pool-chips">
              {availableTools.map((id) => {
                const def = STATIC_TOOL_DEFS[id];
                return (
                  <button
                    key={id}
                    type="button"
                    className="chip clickable pg-orb-static-add-chip"
                    aria-label={`Add ${def.label} to Orb bar`}
                    disabled={atMaxStatic}
                    onClick={() => addStaticTool(id)}
                  >
                    <OrbToolIcon id={id} size={14} />
                    <span>+ {def.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <OrbRingEditor embedded />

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
            <Link to="/customize#typing" className="btn-primary btn-small clickable" style={{ textDecoration: "none" }}>
              Customize Orb typing tools
            </Link>
          ) : (
            <a href="/customize#typing" className="btn-primary btn-small clickable" style={{ textDecoration: "none" }}>
              Customize Orb typing tools
            </a>
          )}
        </div>
      </div>
    </section>
  );
}

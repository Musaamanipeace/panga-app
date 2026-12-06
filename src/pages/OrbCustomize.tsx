import { useEffect } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  ALL_REMOTE_ITEM_IDS,
  ALL_TYPING_ASSISTANT_IDS,
  DEFAULT_REMOTE_PAGE_1,
  DEFAULT_REMOTE_PAGE_2,
  DEFAULT_TYPING_ASSISTANT_ITEMS,
  ORB_DIAMETERS,
  resetOrbPosition,
  setOrbLeftHanded,
  setOrbSize,
  updateOrbPrefs,
  useOrbPrefs,
  type OrbRemoteItemId,
  type OrbSize,
  type TypingAssistantItemId,
} from "../components/orb/orbPrefs";
import { REMOTE_ITEM_DEFS, TYPING_ITEM_DEFS } from "../components/orb/remoteItems";
import { confirmAction, showToast } from "../components/ui";

const SIZES: Array<{ id: OrbSize; label: string }> = [
  { id: "M", label: `M (${ORB_DIAMETERS.M}px)` },
  { id: "L", label: `L (${ORB_DIAMETERS.L}px)` },
  { id: "XL", label: `XL (${ORB_DIAMETERS.XL}px)` },
];

function useSafeNavigate(): (to: string | number) => void {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return (to) => {
      if (typeof to === "string") window.location.assign(to);
    };
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const nav = useNavigate();
  return (to) => {
    if (typeof to === "number") nav(to);
    else nav(to);
  };
}

export default function OrbCustomize() {
  const prefs = useOrbPrefs();
  const navigate = useSafeNavigate();

  function setSlotItem(page: 1 | 2, index: number, nextId: OrbRemoteItemId) {
    const p1 = [...prefs.remoteItems];
    const p2 = [...prefs.remotePage2Items];
    const currentId = page === 1 ? p1[index] : p2[index];
    if (!currentId || currentId === nextId) return;

    // Swap if nextId already sits somewhere on page 1 or page 2 so no duplicates occur.
    const idx1 = p1.indexOf(nextId);
    const idx2 = p2.indexOf(nextId);

    if (page === 1) {
      p1[index] = nextId;
      if (idx1 !== -1 && idx1 !== index) p1[idx1] = currentId;
      else if (idx2 !== -1) p2[idx2] = currentId;
    } else {
      p2[index] = nextId;
      if (idx2 !== -1 && idx2 !== index) p2[idx2] = currentId;
      else if (idx1 !== -1) p1[idx1] = currentId;
    }

    updateOrbPrefs({ remoteItems: p1, remotePage2Items: p2 });
  }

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
      updateOrbPrefs({
        remoteItems: p1.length > 0 ? p1 : [id],
        remotePage2Items: p1.length > 0 ? [...p2, id] : p2,
      });
    }
  }

  function toggleTypingTool(id: TypingAssistantItemId) {
    const has = prefs.typingAssistantItems.includes(id);
    const next = has
      ? prefs.typingAssistantItems.filter((x) => x !== id)
      : [...prefs.typingAssistantItems, id];
    updateOrbPrefs({ typingAssistantItems: next });
  }

  function moveTypingTool(id: TypingAssistantItemId, delta: -1 | 1) {
    const list = [...prefs.typingAssistantItems];
    const idx = list.indexOf(id);
    const target = idx + delta;
    if (idx === -1 || target < 0 || target >= list.length) return;
    [list[idx], list[target]] = [list[target], list[idx]];
    updateOrbPrefs({ typingAssistantItems: list });
  }

  useEffect(() => {
    const onAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "customize") return;
      if (detail.action === "reset_ring") {
        updateOrbPrefs({
          remoteItems: [...DEFAULT_REMOTE_PAGE_1],
          remotePage2Items: [...DEFAULT_REMOTE_PAGE_2],
        });
        showToast("Orb ring layout reset.", "success");
      } else if (detail.action === "reset_typing") {
        updateOrbPrefs({ typingAssistantItems: [...DEFAULT_TYPING_ASSISTANT_ITEMS] });
        showToast("Typing assistant layout reset.", "success");
      } else if (detail.action === "reset_position") {
        resetOrbPosition();
        showToast("Orb position reset.", "info");
      } else if (detail.action === "close") {
        navigate("/home");
      }
    };
    window.addEventListener("panga-context-action", onAction);
    return () => window.removeEventListener("panga-context-action", onAction);
  }, [navigate]);

  return (
    <div className="page pg-home" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <header className="pa-top-header">
        <div className="pa-title-block">
          <h1>Customize Orb</h1>
          <p>
            Choose what sits where on the Orb remote ring, configure surrounding typing assistant tools, and tune size & handedness.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-small clickable"
          onClick={() => navigate("/home")}
        >
          Back home
        </button>
      </header>

      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16 }}>Remote ring slots</h2>
            <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--color-text-muted)" }}>
              Pick which action sits at each slot around the Orb, or move items between Page 1 and Page 2.
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => {
              updateOrbPrefs({
                remoteItems: [...DEFAULT_REMOTE_PAGE_1],
                remotePage2Items: [...DEFAULT_REMOTE_PAGE_2],
              });
              showToast("Orb ring defaults restored.", "success");
            }}
          >
            Reset ring defaults
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <strong style={{ display: "block", fontSize: 13, marginBottom: 6 }}>
              Page 1 ({prefs.remoteItems.length})
            </strong>
            <ul className="pg-orb-settings-list">
              {prefs.remoteItems.map((id, idx) => (
                <li key={`p1-${id}`} className="pg-orb-settings-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="pa-state-label">Slot {idx + 1}</span>
                    <select
                      aria-label={`Page 1 slot ${idx + 1} item`}
                      value={id}
                      onChange={(e) => setSlotItem(1, idx, e.target.value as OrbRemoteItemId)}
                    >
                      {ALL_REMOTE_ITEM_IDS.map((opt) => (
                        <option key={opt} value={opt}>
                          {REMOTE_ITEM_DEFS[opt].label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={idx === 0}
                      aria-label={`Move ${REMOTE_ITEM_DEFS[id].label} earlier`}
                      onClick={() => moveInPage(1, idx, -1)}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={idx === prefs.remoteItems.length - 1}
                      aria-label={`Move ${REMOTE_ITEM_DEFS[id].label} later`}
                      onClick={() => moveInPage(1, idx, 1)}
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={prefs.remoteItems.length <= 1}
                      aria-label={`Send ${REMOTE_ITEM_DEFS[id].label} to Page 2`}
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
            <strong style={{ display: "block", fontSize: 13, marginBottom: 6 }}>
              Page 2 ({prefs.remotePage2Items.length})
            </strong>
            <ul className="pg-orb-settings-list">
              {prefs.remotePage2Items.map((id, idx) => (
                <li key={`p2-${id}`} className="pg-orb-settings-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="pa-state-label">Slot {idx + 1}</span>
                    <select
                      aria-label={`Page 2 slot ${idx + 1} item`}
                      value={id}
                      onChange={(e) => setSlotItem(2, idx, e.target.value as OrbRemoteItemId)}
                    >
                      {ALL_REMOTE_ITEM_IDS.map((opt) => (
                        <option key={opt} value={opt}>
                          {REMOTE_ITEM_DEFS[opt].label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={idx === 0}
                      aria-label={`Move ${REMOTE_ITEM_DEFS[id].label} earlier`}
                      onClick={() => moveInPage(2, idx, -1)}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={idx === prefs.remotePage2Items.length - 1}
                      aria-label={`Move ${REMOTE_ITEM_DEFS[id].label} later`}
                      onClick={() => moveInPage(2, idx, 1)}
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      aria-label={`Send ${REMOTE_ITEM_DEFS[id].label} to Page 1`}
                      onClick={() => assignPage(id, 1)}
                    >
                      To page 1
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16 }}>Typing assistant circular tools</h2>
            <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--color-text-muted)" }}>
              Save, Close, Type, and Mic sit in the core ring around the Orb while typing (Mic hides automatically when the on-screen keyboard is open). Choose which cursor and editing tools sit beside them:
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => {
              updateOrbPrefs({ typingAssistantItems: [...DEFAULT_TYPING_ASSISTANT_ITEMS] });
              showToast("Typing assistant defaults restored.", "success");
            }}
          >
            Reset typing defaults
          </button>
        </div>

        <ul className="pg-orb-settings-list">
          {prefs.typingAssistantItems.map((id, idx) => (
            <li key={`active-typing-${id}`} className="pg-orb-settings-row">
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={true}
                  onChange={() => toggleTypingTool(id)}
                />
                <span>
                  <strong>{TYPING_ITEM_DEFS[id].label}</strong>{" "}
                  <span style={{ color: "var(--color-text-muted)" }}>({TYPING_ITEM_DEFS[id].shortLabel})</span>
                </span>
              </label>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={idx === 0}
                  aria-label={`Move ${TYPING_ITEM_DEFS[id].label} earlier`}
                  onClick={() => moveTypingTool(id, -1)}
                >
                  Up
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={idx === prefs.typingAssistantItems.length - 1}
                  aria-label={`Move ${TYPING_ITEM_DEFS[id].label} later`}
                  onClick={() => moveTypingTool(id, 1)}
                >
                  Down
                </button>
              </div>
            </li>
          ))}
          {ALL_TYPING_ASSISTANT_IDS.filter((id) => !prefs.typingAssistantItems.includes(id)).map((id) => (
            <li key={`off-typing-${id}`} className="pg-orb-settings-row" style={{ opacity: 0.72 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={false}
                  onChange={() => toggleTypingTool(id)}
                />
                <span>
                  {TYPING_ITEM_DEFS[id].label}{" "}
                  <span style={{ color: "var(--color-text-muted)" }}>({TYPING_ITEM_DEFS[id].shortLabel})</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>Size, handedness & layout</h2>
        <div>
          <strong style={{ display: "block", fontSize: 13.5, marginBottom: 8 }}>Orb size</strong>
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
          <span>Large controls (larger 48–64px tap targets)</span>
        </label>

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
                    "Remote-only mode hides the bottom tab bar so you navigate with Orb -> Go to.",
                  confirmLabel: "Enable Remote-only mode",
                  cancelLabel: "Keep tab bar",
                });
                if (!ok) return;
              }
              updateOrbPrefs({ remoteOnlyMode: next });
            }}
          />
          <span>Remote-only mode (hide bottom tab bar)</span>
        </label>

        <div>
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
        </div>
      </section>

      <div className="panel-foot-row">
        <button
          type="button"
          className="btn-secondary btn-small clickable"
          onClick={() => navigate("/home")}
        >
          Close
        </button>
      </div>
    </div>
  );
}

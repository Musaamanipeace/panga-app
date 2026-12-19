import { isTouchOnly } from "../wheel/device";
import { useKeyboardPrefs } from "./keyboardPrefs";

export default function KeyboardSettings() {
  const { prefs, effectiveMode, updatePrefs } = useKeyboardPrefs();
  const touchDevice = isTouchOnly();

  return (
    <section
      data-settings-section="keyboard"
      className="settings-section"
      style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: 20 }}
    >
      <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Keyboard</h2>
      <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--color-text-muted)" }}>
        Use Panga&rsquo;s built-in mobile keyboard to keep the phone&rsquo;s native keyboard closed while writing, with English and Kiswahili swipe typing and non-autocorrect word suggestions. Sign-in fields (email and password) always use the phone&rsquo;s keyboard so password managers work.
      </p>

      <fieldset style={{ border: "none", padding: 0, margin: "0 0 16px" }}>
        <legend style={{ fontWeight: 600, fontSize: 14, marginBottom: 8 }}>
          Keyboard on this device
        </legend>
        <div style={{ display: "grid", gap: 8 }}>
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              fontSize: 14,
              cursor: "pointer",
              minHeight: 44,
            }}
          >
            <input
              type="radio"
              name="panga-keyboard-mode"
              checked={effectiveMode === "panga"}
              onChange={() => updatePrefs({ mode: "panga" })}
            />
            <span>
              <strong>Panga keyboard</strong> (blocks native phone keyboard)
            </span>
          </label>
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              fontSize: 14,
              cursor: "pointer",
              minHeight: 44,
            }}
          >
            <input
              type="radio"
              name="panga-keyboard-mode"
              checked={effectiveMode === "native"}
              onChange={() => updatePrefs({ mode: "native" })}
            />
            <span>
              <strong>Phone keyboard</strong> (system default{touchDevice ? "" : " — default on desktop"})
            </span>
          </label>
        </div>
      </fieldset>

      <fieldset style={{ border: "none", padding: 0, margin: "0 0 16px" }}>
        <legend style={{ fontWeight: 600, fontSize: 14, marginBottom: 8 }}>
          Suggestion &amp; swipe language
        </legend>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button
            type="button"
            className={prefs.language === "en" ? "btn-primary btn-small clickable" : "btn-secondary btn-small clickable"}
            aria-pressed={prefs.language === "en"}
            onClick={() => updatePrefs({ language: "en" })}
          >
            English
          </button>
          <button
            type="button"
            className={prefs.language === "sw" ? "btn-primary btn-small clickable" : "btn-secondary btn-small clickable"}
            aria-pressed={prefs.language === "sw"}
            onClick={() => updatePrefs({ language: "sw" })}
          >
            Kiswahili
          </button>
        </div>
      </fieldset>

      <div style={{ display: "grid", gap: 6 }}>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            fontSize: 14,
            cursor: "pointer",
            minHeight: 44,
          }}
        >
          <input
            type="checkbox"
            checked={prefs.backspaceSwipeDeleteWord}
            onChange={(e) => updatePrefs({ backspaceSwipeDeleteWord: e.target.checked })}
          />
          <span>Swipe left on Backspace to delete a word</span>
        </label>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            fontSize: 14,
            cursor: "pointer",
            minHeight: 44,
          }}
        >
          <input
            type="checkbox"
            checked={prefs.haptics}
            onChange={(e) => updatePrefs({ haptics: e.target.checked })}
          />
          <span>Key vibration (where supported)</span>
        </label>
        <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--color-text-muted)" }}>
          Drag horizontally on the Space bar at any time to move the cursor. These settings stay on this device.
        </p>
      </div>
    </section>
  );
}

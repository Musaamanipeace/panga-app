import { useEffect, useMemo, useState } from "react";
import {
  THEME_TOKEN_DEFS,
  contrastRatio,
  getCustomThemes,
  getResolvedPalette,
  getTheme,
  normalizeHex,
  pickContrastOnAccent,
  resetCustomTheme,
  setCustomThemeToken,
  setTheme,
  type ThemeId,
  type ThemeTokenKey,
  type ThemeTokenMeta,
} from "../../theme/theme";
import { confirmAction, showToast } from "../ui";

const TOKEN_GROUPS: ThemeTokenMeta["group"][] = [
  "Backgrounds & Surfaces",
  "Text",
  "Borders",
  "Accents & Buttons",
  "Brand & Orb",
];

export default function AppearanceSettings() {
  const [activeSlot, setActiveSlot] = useState<ThemeId>(() => getTheme());
  const [palette, setPalette] = useState(() => getResolvedPalette(activeSlot));
  const [hexDrafts, setHexDrafts] = useState<Record<string, string>>(() => ({
    ...getResolvedPalette(activeSlot),
  }));
  const [customStore, setCustomStore] = useState(() => getCustomThemes());

  useEffect(() => {
    const sync = () => {
      const current = getTheme();
      const custom = getCustomThemes();
      setCustomStore(custom);
      const resolved = getResolvedPalette(activeSlot);
      setPalette(resolved);
      setHexDrafts({ ...resolved });
      if (current !== activeSlot) {
        setActiveSlot(current);
        const curResolved = getResolvedPalette(current);
        setPalette(curResolved);
        setHexDrafts({ ...curResolved });
      }
    };
    window.addEventListener("panga-settings-updated", sync);
    window.addEventListener("panga-theme-changed", sync);
    window.addEventListener("panga-session-changed", sync);
    return () => {
      window.removeEventListener("panga-settings-updated", sync);
      window.removeEventListener("panga-theme-changed", sync);
      window.removeEventListener("panga-session-changed", sync);
    };
  }, [activeSlot]);

  function selectSlot(slot: ThemeId) {
    setActiveSlot(slot);
    setTheme(slot);
    const resolved = getResolvedPalette(slot);
    setPalette(resolved);
    setHexDrafts({ ...resolved });
    setCustomStore(getCustomThemes());
  }

  function handleColorPick(key: ThemeTokenKey, value: string) {
    if (!setCustomThemeToken(activeSlot, key, value)) return;
    const resolved = getResolvedPalette(activeSlot);
    setPalette(resolved);
    setHexDrafts({ ...resolved });
    setCustomStore(getCustomThemes());
  }

  async function handleResetSlot() {
    const label = activeSlot === "light" ? "Light" : "Dark";
    const ok = await confirmAction({
      title: `Reset ${label} colors to default?`,
      message: `Your custom colors for the ${label} theme will be cleared.`,
      confirmLabel: `Reset ${label}`,
    });
    if (!ok) return;
    resetCustomTheme(activeSlot);
    const resolved = getResolvedPalette(activeSlot);
    setPalette(resolved);
    setHexDrafts({ ...resolved });
    setCustomStore(getCustomThemes());
    showToast(`${label} theme reset to default.`, "info");
  }

  const textContrast = useMemo(
    () => contrastRatio(palette["--color-text"], palette["--color-bg"]),
    [palette],
  );
  const accentFg = useMemo(
    () => pickContrastOnAccent(palette["--color-accent-primary"]),
    [palette],
  );
  const accentContrast = useMemo(
    () => contrastRatio(accentFg, palette["--color-accent-primary"]),
    [accentFg, palette],
  );
  const warmAccentContrast = useMemo(
    () =>
      Math.min(
        contrastRatio(palette["--color-accent-warm"], palette["--color-page"]),
        contrastRatio(palette["--color-accent-warm"], palette["--color-surface"]),
      ),
    [palette],
  );
  const hasCustomOverrides = Boolean(customStore[activeSlot] && Object.keys(customStore[activeSlot]!).length > 0);

  return (
    <section
      data-settings-section="appearance"
      className="settings-section"
      style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: 20 }}
    >
      <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Appearance &amp; Color Schemes</h2>
      <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--color-text-muted)" }}>
        Customize any color in Light or Dark mode for free. Changes preview live and replace that Light or Dark theme cleanly.
      </p>

      <div className="theme-slot-bar" role="group" aria-label="Theme mode to customize">
        <button
          type="button"
          className={`chip clickable${activeSlot === "light" ? " chip-active" : ""}`}
          aria-pressed={activeSlot === "light"}
          onClick={() => selectSlot("light")}
        >
          Light theme
        </button>
        <button
          type="button"
          className={`chip clickable${activeSlot === "dark" ? " chip-active" : ""}`}
          aria-pressed={activeSlot === "dark"}
          onClick={() => selectSlot("dark")}
        >
          Dark theme
        </button>
        {hasCustomOverrides && (
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => void handleResetSlot()}
          >
            Reset {activeSlot === "light" ? "Light" : "Dark"} to default
          </button>
        )}
      </div>

      <div className="theme-contrast-summary" aria-live="polite">
        <span>
          Text on card contrast: <strong>{textContrast.toFixed(1)}:1</strong>
          {textContrast < 4.5 ? " (Low contrast warning: below 4.5:1)" : " (Readable)"}
        </span>
        <span>
          Button label contrast: <strong>{accentContrast.toFixed(1)}:1</strong>
          {accentContrast < 4.5 ? " (Low contrast warning: below 4.5:1)" : " (Readable)"}
        </span>
        <span>
          Tab &amp; workspace accent contrast: <strong>{warmAccentContrast.toFixed(1)}:1</strong>
          {warmAccentContrast < 4.5 ? " (Low contrast warning: below 4.5:1)" : " (Readable)"}
        </span>
      </div>

      <div className="theme-groups">
        {TOKEN_GROUPS.map((group) => {
          const items = THEME_TOKEN_DEFS.filter((t) => t.group === group);
          return (
            <div key={group} className="theme-group">
              <h3 className="theme-group-title">{group}</h3>
              <div className="theme-token-grid">
                {items.map((item) => {
                  const currentVal = palette[item.key];
                  const draftVal = hexDrafts[item.key] ?? currentVal;
                  return (
                    <div key={item.key} className="theme-token-row">
                      <label htmlFor={`color-${activeSlot}-${item.key}`} className="theme-token-label">
                        {item.label}
                      </label>
                      <div className="theme-token-controls">
                        <input
                          id={`color-${activeSlot}-${item.key}`}
                          type="color"
                          className="theme-color-swatch clickable"
                          value={currentVal}
                          aria-label={`${item.label} color picker`}
                          onChange={(e) => handleColorPick(item.key, e.target.value)}
                        />
                        <input
                          type="text"
                          className="theme-color-hex"
                          value={draftVal}
                          aria-label={`${item.label} hex code`}
                          spellCheck={false}
                          maxLength={7}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHexDrafts((prev) => ({ ...prev, [item.key]: val }));
                            const norm = normalizeHex(val);
                            if (norm) handleColorPick(item.key, norm);
                          }}
                          onBlur={() => {
                            const norm = normalizeHex(draftVal);
                            if (!norm) {
                              setHexDrafts((prev) => ({ ...prev, [item.key]: currentVal }));
                            }
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

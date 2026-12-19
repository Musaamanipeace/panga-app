// src/theme/theme.ts
// Light/dark theme choice plus customizable color token overrides persisted per account.

import { getAccountSetting, setAccountSetting } from "../data/accountSettings";

export type ThemeId = "dark" | "light";

export type ThemeTokenKey =
  | "--color-page"
  | "--color-bg"
  | "--color-bg-subtle"
  | "--color-surface"
  | "--color-text"
  | "--color-text-muted"
  | "--color-border"
  | "--color-border-strong"
  | "--color-hover"
  | "--color-tint"
  | "--color-danger-soft"
  | "--color-accent-primary"
  | "--color-accent-primary-hover"
  | "--color-accent-warm"
  | "--color-logo"
  | "--color-orb-start"
  | "--color-orb-mid"
  | "--color-orb-end";

export type ThemeTokenMap = Record<ThemeTokenKey, string>;

export interface ThemeTokenMeta {
  key: ThemeTokenKey;
  label: string;
  group: "Backgrounds & Surfaces" | "Text" | "Borders" | "Accents & Buttons" | "Brand & Orb";
}

export const THEME_TOKEN_DEFS: ThemeTokenMeta[] = [
  { key: "--color-page", label: "Page background", group: "Backgrounds & Surfaces" },
  { key: "--color-bg", label: "Card background", group: "Backgrounds & Surfaces" },
  { key: "--color-bg-subtle", label: "Input & subtle surface", group: "Backgrounds & Surfaces" },
  { key: "--color-surface", label: "Elevated surface", group: "Backgrounds & Surfaces" },
  { key: "--color-hover", label: "Hover surface", group: "Backgrounds & Surfaces" },
  { key: "--color-tint", label: "Soft highlight tint", group: "Backgrounds & Surfaces" },
  { key: "--color-danger-soft", label: "Danger background tint", group: "Backgrounds & Surfaces" },
  { key: "--color-text", label: "Primary text", group: "Text" },
  { key: "--color-text-muted", label: "Muted text", group: "Text" },
  { key: "--color-border", label: "Subtle border", group: "Borders" },
  { key: "--color-border-strong", label: "Strong border", group: "Borders" },
  { key: "--color-accent-primary", label: "Primary accent", group: "Accents & Buttons" },
  { key: "--color-accent-primary-hover", label: "Primary accent hover", group: "Accents & Buttons" },
  { key: "--color-accent-warm", label: "Tab & workspace name accent", group: "Accents & Buttons" },
  { key: "--color-logo", label: "Panga logo", group: "Brand & Orb" },
  { key: "--color-orb-start", label: "Orb highlight", group: "Brand & Orb" },
  { key: "--color-orb-mid", label: "Orb body", group: "Brand & Orb" },
  { key: "--color-orb-end", label: "Orb shadow tone", group: "Brand & Orb" },
];

export const DEFAULT_THEME_PALETTES: Record<ThemeId, ThemeTokenMap> = {
  light: {
    "--color-page": "#f4f3ff",
    "--color-bg": "#ffffff",
    "--color-bg-subtle": "#f4f3ff",
    "--color-surface": "#ffffff",
    "--color-text": "#1b1740",
    "--color-text-muted": "#625f87",
    "--color-border": "#d8d4f0",
    "--color-border-strong": "#bdb6e3",
    "--color-hover": "#ebe8fb",
    "--color-tint": "#f1edff",
    "--color-danger-soft": "#fee2e2",
    "--color-accent-primary": "#5b21b6",
    "--color-accent-primary-hover": "#4c1d95",
    "--color-accent-warm": "#c2410c",
    "--color-logo": "#15803d",
    "--color-orb-start": "#7c3aed",
    "--color-orb-mid": "#5b21b6",
    "--color-orb-end": "#3b0764",
  },
  dark: {
    "--color-page": "#080720",
    "--color-bg": "#121039",
    "--color-bg-subtle": "#0d0c2d",
    "--color-surface": "#17145a",
    "--color-text": "#ece9ff",
    "--color-text-muted": "#a8a4cf",
    "--color-border": "#2c2870",
    "--color-border-strong": "#4a43a8",
    "--color-hover": "#231f63",
    "--color-tint": "#1c1850",
    "--color-danger-soft": "#3b1230",
    "--color-accent-primary": "#7c2ee6",
    "--color-accent-primary-hover": "#6a1fd0",
    "--color-accent-warm": "#fb923c",
    "--color-logo": "#4ade80",
    "--color-orb-start": "#8b5cf6",
    "--color-orb-mid": "#6d28d9",
    "--color-orb-end": "#4c1d95",
  },
};

export type CustomThemesStore = {
  light?: Partial<ThemeTokenMap>;
  dark?: Partial<ThemeTokenMap>;
};

const THEME_KEY = "panga_theme";
const CUSTOM_THEMES_KEY = "customThemes";
const HEX_RE = /^#[0-9a-f]{6}$/i;

export function normalizeHex(input: string): string | null {
  const trimmed = input.trim();
  if (HEX_RE.test(trimmed)) return trimmed.toLowerCase();
  const short = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (!short) return null;
  const [r, g, b] = short[1].split("");
  return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const norm = normalizeHex(hex);
  if (!norm) return null;
  return [
    parseInt(norm.slice(1, 3), 16),
    parseInt(norm.slice(3, 5), 16),
    parseInt(norm.slice(5, 7), 16),
  ];
}

function channelLum(c: number): number {
  const srgb = c / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0;
  return 0.2126 * channelLum(rgb[0]) + 0.7152 * channelLum(rgb[1]) + 0.0722 * channelLum(rgb[2]);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickContrastOnAccent(accentHex: string): "#ffffff" | "#111827" {
  const whiteContrast = contrastRatio("#ffffff", accentHex);
  const darkContrast = contrastRatio("#111827", accentHex);
  return darkContrast > whiteContrast ? "#111827" : "#ffffff";
}

function sanitizeOverrides(raw: unknown): Partial<ThemeTokenMap> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Partial<ThemeTokenMap> = {};
  let hasAny = false;
  for (const def of THEME_TOKEN_DEFS) {
    const val = (raw as Record<string, unknown>)[def.key];
    if (typeof val === "string") {
      const norm = normalizeHex(val);
      if (norm) {
        out[def.key] = norm;
        hasAny = true;
      }
    }
  }
  return hasAny ? out : undefined;
}

export function getCustomThemes(): CustomThemesStore {
  const raw = getAccountSetting<unknown>(CUSTOM_THEMES_KEY);
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  const light = sanitizeOverrides(obj.light);
  const dark = sanitizeOverrides(obj.dark);
  const res: CustomThemesStore = {};
  if (light) res.light = light;
  if (dark) res.dark = dark;
  return res;
}

export function getResolvedPalette(theme: ThemeId): ThemeTokenMap {
  const custom = getCustomThemes()[theme] ?? {};
  return { ...DEFAULT_THEME_PALETTES[theme], ...custom };
}

export function setCustomThemeToken(theme: ThemeId, key: ThemeTokenKey, value: string): boolean {
  const norm = normalizeHex(value);
  if (!norm) return false;
  const current = getCustomThemes();
  const nextSlot: Partial<ThemeTokenMap> = { ...(current[theme] ?? {}), [key]: norm };
  const next: CustomThemesStore = { ...current, [theme]: nextSlot };
  setAccountSetting(CUSTOM_THEMES_KEY, next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-settings-updated"));
  }
  if (getTheme() === theme) applyTheme(theme);
  return true;
}

export function resetCustomTheme(theme: ThemeId): void {
  const current = getCustomThemes();
  if (!current[theme]) return;
  const next: CustomThemesStore = { ...current };
  delete next[theme];
  setAccountSetting(CUSTOM_THEMES_KEY, next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("panga-settings-updated"));
  }
  if (getTheme() === theme) applyTheme(theme);
}

export function getTheme(): ThemeId {
  if (typeof window === "undefined" || !window.localStorage) return "dark";
  const saved = localStorage.getItem(THEME_KEY);
  return saved === "light" ? "light" : "dark";
}

export function applyTheme(theme: ThemeId = getTheme()): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);

  const custom = getCustomThemes()[theme] ?? {};
  const resolved = { ...DEFAULT_THEME_PALETTES[theme], ...custom };

  for (const def of THEME_TOKEN_DEFS) {
    const override = custom[def.key];
    if (override) {
      root.style.setProperty(def.key, override);
    } else {
      root.style.removeProperty(def.key);
    }
  }

  // Keep primary button & chip labels legible regardless of chosen accent hue.
  if (custom["--color-accent-primary"]) {
    root.style.setProperty("--color-on-accent", pickContrastOnAccent(resolved["--color-accent-primary"]));
  } else {
    root.style.removeProperty("--color-on-accent");
  }

  // Derive subtle chrome tint when page/bg background is customized so sticky chrome matches.
  if (custom["--color-bg"] || custom["--color-page"]) {
    const baseHex = custom["--color-bg"] ?? resolved["--color-page"];
    const rgb = parseHexRgb(baseHex);
    if (rgb) {
      root.style.setProperty("--color-chrome", `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.97)`);
    }
  } else {
    root.style.removeProperty("--color-chrome");
  }

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", resolved["--color-page"]);
}

export function setTheme(theme: ThemeId): void {
  if (typeof window !== "undefined" && window.localStorage) {
    localStorage.setItem(THEME_KEY, theme);
  }
  applyTheme(theme);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-theme-changed", { detail: { theme } }));
    window.dispatchEvent(new Event("panga-theme-updated"));
  }
}

export function toggleTheme(): ThemeId {
  const next: ThemeId = getTheme() === "dark" ? "light" : "dark";
  setTheme(next);
  return next;
}

if (typeof window !== "undefined") {
  const refresh = () => applyTheme(getTheme());
  window.addEventListener("panga-settings-updated", refresh);
  window.addEventListener("panga-session-changed", refresh);
}

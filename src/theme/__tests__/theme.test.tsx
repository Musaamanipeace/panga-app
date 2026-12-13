import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import AppearanceSettings from "../../components/settings/AppearanceSettings";
import { ConfirmDialogHost, ToastContainer } from "../../components/ui";
import {
  applyTheme,
  contrastRatio,
  DEFAULT_THEME_PALETTES,
  getCustomThemes,
  getResolvedPalette,
  normalizeHex,
  pickContrastOnAccent,
  resetCustomTheme,
  setCustomThemeToken,
  setTheme,
} from "../theme";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement | null = null;
let root: Root | null = null;

async function settle(ms = 30) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  document.documentElement.removeAttribute("data-theme");
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  document.documentElement.removeAttribute("style");
  document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
  localStorage.clear();
});

describe("custom free theme palettes", () => {
  it("normalizes hex values and computes accurate contrast ratios and on-accent inks", () => {
    expect(normalizeHex(" #ABC ")).toBe("#aabbcc");
    expect(normalizeHex("#12ab34")).toBe("#12ab34");
    expect(normalizeHex("not-a-hex")).toBeNull();

    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(pickContrastOnAccent("#6d28d9")).toBe("#ffffff");
    expect(pickContrastOnAccent("#4ade80")).toBe("#111827");
    expect(DEFAULT_THEME_PALETTES.light["--color-accent-primary"]).toBe("#5b21b6");
    expect(contrastRatio(DEFAULT_THEME_PALETTES.light["--color-accent-primary"], "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("applies custom token overrides per theme slot, updates meta theme-color, and resets cleanly", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);

    setTheme("dark");
    expect(setCustomThemeToken("dark", "--color-accent-primary", "#4ade80")).toBe(true);
    expect(setCustomThemeToken("dark", "--color-page", "#101820")).toBe(true);

    expect(document.documentElement.style.getPropertyValue("--color-accent-primary")).toBe("#4ade80");
    expect(document.documentElement.style.getPropertyValue("--color-on-accent")).toBe("#111827");
    expect(document.documentElement.style.getPropertyValue("--color-page")).toBe("#101820");
    expect(meta.getAttribute("content")).toBe("#101820");

    // Switching to light mode leaves light defaults intact and removes dark overrides from DOM
    setTheme("light");
    expect(document.documentElement.style.getPropertyValue("--color-accent-primary")).toBe("");
    expect(getResolvedPalette("light")["--color-page"]).toBe(DEFAULT_THEME_PALETTES.light["--color-page"]);
    expect(meta.getAttribute("content")).toBe(DEFAULT_THEME_PALETTES.light["--color-page"]);

    // Switching back restores dark overrides, then resetting clears them
    setTheme("dark");
    expect(document.documentElement.style.getPropertyValue("--color-accent-primary")).toBe("#4ade80");
    resetCustomTheme("dark");
    expect(getCustomThemes().dark).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue("--color-accent-primary")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--color-on-accent")).toBe("");
    applyTheme("dark");
    expect(meta.getAttribute("content")).toBe(DEFAULT_THEME_PALETTES.dark["--color-page"]);
  });

  it("renders AppearanceSettings UI without paywalls and persists hex edits & reset", async () => {
    setTheme("light");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <>
          <AppearanceSettings />
          <ToastContainer />
          <ConfirmDialogHost />
        </>
      );
    });
    await settle();

    expect(host.textContent).toContain("Appearance & Color Schemes");
    expect(host.textContent).not.toContain("Upgrade");
    expect(host.textContent).not.toContain("PayPal");

    const hexInput = host.querySelector('input[aria-label="Primary accent hex code"]') as HTMLInputElement;
    expect(hexInput).not.toBeNull();

    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      inputSetter.call(hexInput, "#0f766e");
      hexInput.dispatchEvent(new Event("input", { bubbles: true }));
      hexInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();

    expect(getCustomThemes().light?.["--color-accent-primary"]).toBe("#0f766e");
    expect(document.documentElement.style.getPropertyValue("--color-accent-primary")).toBe("#0f766e");

    const resetBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Reset Light to default")
    ) as HTMLButtonElement;
    expect(resetBtn).toBeDefined();

    await act(async () => {
      resetBtn.click();
    });
    await settle();

    const confirmBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.trim() === "Reset Light"
    ) as HTMLButtonElement;
    expect(confirmBtn).toBeDefined();

    await act(async () => {
      confirmBtn.click();
    });
    await settle();

    expect(getCustomThemes().light).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue("--color-accent-primary")).toBe("");
  });
});

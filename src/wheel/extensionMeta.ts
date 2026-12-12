// Metadata, browser detection, and install instructions for the Wheel Typer browser extension.
import { EXTENSION_VERSION, type ExtensionTarget } from "./extension/manifest";

export { EXTENSION_VERSION, type ExtensionTarget };

export interface ExtensionInstallInfo {
  target: ExtensionTarget;
  label: string;
  shortLabel: string;
  zipUrl: string;
  zipFileName: string;
  storeUrl: string;
  storeLabel: string;
  browserPageUrl: string;
  browserPageLabel: string;
  steps: string[];
}

export function detectExtensionBrowser(
  userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "",
): ExtensionTarget {
  if (/firefox|fxios/i.test(userAgent)) return "firefox";
  return "chrome";
}

function readEnvUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : "";
}

export function getExtensionInstallInfo(
  target: ExtensionTarget,
  env: Record<string, unknown> = (import.meta as unknown as { env?: Record<string, unknown> }).env ?? {},
): ExtensionInstallInfo {
  if (target === "firefox") {
    return {
      target: "firefox",
      label: "Firefox",
      shortLabel: "Firefox",
      zipUrl: "/extensions/panga-wheel-typer-firefox.zip",
      zipFileName: "panga-wheel-typer-firefox.zip",
      storeUrl: readEnvUrl(env.VITE_WHEEL_FIREFOX_ADDON_URL),
      storeLabel: "Install from Firefox Add-ons",
      browserPageUrl: "about:debugging#/runtime/this-firefox",
      browserPageLabel: "about:debugging#/runtime/this-firefox",
      steps: [
        "Download the Firefox extension ZIP below.",
        "Open about:debugging#/runtime/this-firefox in Firefox.",
        "Click Load Temporary Add-on… and select the downloaded ZIP (or its manifest.json after unzipping).",
      ],
    };
  }

  return {
    target: "chrome",
    label: "Chrome / Edge / Brave",
    shortLabel: "Chrome",
    zipUrl: "/extensions/panga-wheel-typer-chrome.zip",
    zipFileName: "panga-wheel-typer-chrome.zip",
    storeUrl: readEnvUrl(env.VITE_WHEEL_CHROME_STORE_URL),
    storeLabel: "Install from Chrome Web Store",
    browserPageUrl: "chrome://extensions",
    browserPageLabel: "chrome://extensions",
    steps: [
      "Download and unzip the Chrome extension ZIP below.",
      "Open chrome://extensions (or edge://extensions) and switch on Developer mode.",
      "Click Load unpacked and choose the unzipped folder.",
    ],
  };
}

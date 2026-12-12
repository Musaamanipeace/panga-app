// Manifest V3 generator for Chrome (and Chromium browsers) and Firefox.

export type ExtensionTarget = "chrome" | "firefox";

export const EXTENSION_VERSION = "1.0.0";
export const FIREFOX_GECKO_ID = "wheel-typer@panga.app";

export interface ExtensionManifest {
  manifest_version: 3;
  name: string;
  short_name: string;
  version: string;
  description: string;
  permissions: string[];
  icons: Record<string, string>;
  action: {
    default_title: string;
    default_popup: string;
    default_icon: Record<string, string>;
  };
  background: { service_worker: string } | { scripts: string[] };
  commands: Record<
    string,
    {
      suggested_key: { default: string; mac?: string };
      description: string;
    }
  >;
  content_scripts: Array<{
    matches: string[];
    js: string[];
    run_at: string;
  }>;
  web_accessible_resources: Array<{
    resources: string[];
    matches: string[];
  }>;
  browser_specific_settings?: {
    gecko: {
      id: string;
      strict_min_version: string;
    };
  };
}

export function buildExtensionManifest(
  target: ExtensionTarget,
  version = EXTENSION_VERSION,
): ExtensionManifest {
  const base: Omit<ExtensionManifest, "background" | "browser_specific_settings"> = {
    manifest_version: 3,
    name: "Panga Wheel Typer",
    short_name: "Wheel Typer",
    version,
    description:
      "Type into any webpage text box with a mouse wheel, physical left/right scroller arrows, custom scroll speed, and English or Kiswahili word predictions.",
    permissions: ["storage", "activeTab"],
    icons: {
      "192": "icons/icon-192.png",
      "512": "icons/icon-512.png",
    },
    action: {
      default_title: "Panga Wheel Typer",
      default_popup: "popup.html",
      default_icon: {
        "192": "icons/icon-192.png",
      },
    },
    commands: {
      "toggle-wheel-typer": {
        suggested_key: {
          default: "Alt+Shift+W",
          mac: "Alt+Shift+W",
        },
        description: "Open or close Wheel Typer on the current page",
      },
    },
    content_scripts: [
      {
        matches: ["http://*/*", "https://*/*"],
        js: ["content.js"],
        run_at: "document_idle",
      },
    ],
    web_accessible_resources: [
      {
        resources: ["data/en.json", "data/sw.json"],
        matches: ["http://*/*", "https://*/*"],
      },
    ],
  };

  if (target === "firefox") {
    return {
      ...base,
      background: {
        scripts: ["background.js"],
      },
      browser_specific_settings: {
        gecko: {
          id: FIREFOX_GECKO_ID,
          strict_min_version: "109.0",
        },
      },
    };
  }

  return {
    ...base,
    background: {
      service_worker: "background.js",
    },
  };
}

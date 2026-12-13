import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import WheelExtensionModal from "../../components/apps/WheelExtensionModal";
import { ToastContainer } from "../../components/ui";
import { buildExtensionManifest, EXTENSION_VERSION, FIREFOX_GECKO_ID } from "../extension/manifest";
import {
  applyTargetText,
  describeTarget,
  EXTENSION_HOST_ATTR,
  isEditableTarget,
  readTargetSnapshot,
  resolveEditableTarget,
} from "../extension/targetBridge";
import { detectExtensionBrowser, getExtensionInstallInfo } from "../extensionMeta";
import {
  clampWheelSpeed,
  DEFAULT_WHEEL_SPEED,
  holdRepeatMs,
  MAX_WHEEL_SPEED,
  MIN_WHEEL_SPEED,
  normalizeWheelDeltaY,
  wheelSpeedLabel,
  wheelSpeedParams,
} from "../speed";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
  }
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
});

describe("Wheel Typer Chrome & Firefox MV3 browser extension", () => {
  it("computes consistent wheel speed parameters, hold intervals, labels, and wheel delta normalization", () => {
    expect(clampWheelSpeed(Number.NaN)).toBe(DEFAULT_WHEEL_SPEED);
    expect(clampWheelSpeed(-5)).toBe(MIN_WHEEL_SPEED);
    expect(clampWheelSpeed(150)).toBe(MAX_WHEEL_SPEED);

    expect(wheelSpeedParams(MAX_WHEEL_SPEED)).toEqual({ thresholdPx: 1, cooldownMs: 0 });
    expect(wheelSpeedParams(10).thresholdPx).toBeGreaterThan(wheelSpeedParams(80).thresholdPx);
    expect(holdRepeatMs(10)).toBeGreaterThan(holdRepeatMs(90));
    expect(wheelSpeedLabel(5)).toContain("Ultra slow");
    expect(wheelSpeedLabel(80)).toContain("Normal");
    expect(wheelSpeedLabel(95)).toContain("Fast");

    expect(normalizeWheelDeltaY({ deltaY: 12, deltaMode: 0 })).toBe(12);
    expect(normalizeWheelDeltaY({ deltaY: 2, deltaMode: 1 })).toBe(64);
    expect(normalizeWheelDeltaY({ deltaY: 1, deltaMode: 2 })).toBe(320);
  });

  it("generates valid Chrome and Firefox Manifest V3 definitions", () => {
    const chrome = buildExtensionManifest("chrome");
    expect(chrome.manifest_version).toBe(3);
    expect(chrome.version).toBe(EXTENSION_VERSION);
    expect(chrome.background).toEqual({ service_worker: "background.js" });
    expect(chrome.browser_specific_settings).toBeUndefined();
    expect(chrome.commands["toggle-wheel-typer"].suggested_key.default).toBe("Alt+Shift+W");
    expect(chrome.web_accessible_resources[0].resources).toEqual(["data/en.json", "data/sw.json"]);

    const firefox = buildExtensionManifest("firefox");
    expect(firefox.manifest_version).toBe(3);
    expect(firefox.background).toEqual({ scripts: ["background.js"] });
    expect(firefox.browser_specific_settings?.gecko.id).toBe(FIREFOX_GECKO_ID);
    expect(firefox.browser_specific_settings?.gecko.strict_min_version).toBe("109.0");
  });

  it("reads and updates <input>, <textarea>, and contenteditable targets while ignoring extension-owned nodes", () => {
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = "Search docs";
    input.value = "hello";
    document.body.appendChild(input);

    const textarea = document.createElement("textarea");
    textarea.setAttribute("aria-label", "Message box");
    textarea.value = "line 1";
    document.body.appendChild(textarea);

    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    editable.textContent = "draft";
    document.body.appendChild(editable);

    const password = document.createElement("input");
    password.type = "password";
    document.body.appendChild(password);

    const extHost = document.createElement("div");
    extHost.setAttribute(EXTENSION_HOST_ATTR, "1");
    const extInput = document.createElement("input");
    extHost.appendChild(extInput);
    document.body.appendChild(extHost);

    try {
      expect(isEditableTarget(input)).toBe(true);
      expect(isEditableTarget(textarea)).toBe(true);
      expect(isEditableTarget(editable)).toBe(true);
      expect(isEditableTarget(password)).toBe(false);
      expect(isEditableTarget(extInput)).toBe(false);
      expect(resolveEditableTarget(extInput)).toBeNull();

      expect(describeTarget(input)).toBe("Search docs");
      expect(describeTarget(textarea)).toBe("Message box");

      let inputEvents = 0;
      let selectEvents = 0;
      input.addEventListener("input", () => {
        inputEvents += 1;
      });
      input.addEventListener("select", () => {
        selectEvents += 1;
      });
      expect(readTargetSnapshot(input)).toEqual({ text: "hello", cursor: 5, isMultiline: false });
      expect(applyTargetText(input, "hello world", 11)).toBe(true);
      expect(input.value).toBe("hello world");
      expect(input.selectionStart).toBe(11);
      expect(inputEvents).toBe(1);

      // Moving the cursor without changing text updates selectionStart and skips redundant input events
      expect(applyTargetText(input, "hello world", 5)).toBe(true);
      expect(input.selectionStart).toBe(5);
      expect(inputEvents).toBe(1);
      expect(selectEvents).toBe(1);

      expect(applyTargetText(textarea, "line 1\nline 2", 13)).toBe(true);
      expect(textarea.value).toBe("line 1\nline 2");
      expect(readTargetSnapshot(textarea).isMultiline).toBe(true);

      expect(applyTargetText(editable, "draft updated", 13)).toBe(true);
      expect(editable.textContent).toBe("draft updated");
    } finally {
      input.remove();
      textarea.remove();
      editable.remove();
      password.remove();
      extHost.remove();
    }
  });

  it("detects Chrome vs Firefox user agents, provides install info, and verifies packaged ZIPs exist", () => {
    expect(detectExtensionBrowser("Mozilla/5.0 Firefox/131.0")).toBe("firefox");
    expect(detectExtensionBrowser("Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36")).toBe("chrome");

    const chromeInfo = getExtensionInstallInfo("chrome", {
      VITE_WHEEL_CHROME_STORE_URL: "https://chromewebstore.google.com/detail/example",
    });
    expect(chromeInfo.zipUrl).toBe("/extensions/panga-wheel-typer-chrome.zip");
    expect(chromeInfo.storeUrl).toBe("https://chromewebstore.google.com/detail/example");

    const firefoxInfo = getExtensionInstallInfo("firefox", {});
    expect(firefoxInfo.zipUrl).toBe("/extensions/panga-wheel-typer-firefox.zip");
    expect(firefoxInfo.browserPageUrl).toBe("about:debugging#/runtime/this-firefox");
    expect(firefoxInfo.storeUrl).toBe("");

    // Packaged ZIP artifacts built by scripts/build-wheel-extension.mjs start with ZIP magic bytes "PK"
    for (const name of ["panga-wheel-typer-chrome.zip", "panga-wheel-typer-firefox.zip"]) {
      const zipPath = path.resolve("public/extensions", name);
      expect(fs.existsSync(zipPath)).toBe(true);
      const buf = fs.readFileSync(zipPath);
      expect(buf.length).toBeGreaterThan(1024);
      expect(buf[0]).toBe(0x50); // 'P'
      expect(buf[1]).toBe(0x4b); // 'K'
    }
  });

  it("renders WheelExtensionModal with Chrome/Firefox tabs, download links, and copyable browser page button", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <>
          <WheelExtensionModal open onClose={() => {}} />
          <ToastContainer />
        </>
      );
    });

    const dialog = document.body.querySelector('[role="dialog"][aria-label="Install Wheel Typer extension"]')!;
    expect(dialog).not.toBeNull();

    const chromeDownload = dialog.querySelector<HTMLAnchorElement>('a[download="panga-wheel-typer-chrome.zip"]');
    expect(chromeDownload).not.toBeNull();
    expect(chromeDownload!.getAttribute("href")).toBe("/extensions/panga-wheel-typer-chrome.zip");

    const copyChromeBtn = [...dialog.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("chrome://extensions")
    )!;
    await act(async () => {
      copyChromeBtn.click();
    });
    expect(writeText).toHaveBeenCalledWith("chrome://extensions");

    const firefoxTab = [...dialog.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes("Firefox")
    ) as HTMLButtonElement;
    await act(async () => {
      firefoxTab.click();
    });
    expect(firefoxTab.getAttribute("aria-selected")).toBe("true");
    const firefoxDownload = dialog.querySelector<HTMLAnchorElement>('a[download="panga-wheel-typer-firefox.zip"]');
    expect(firefoxDownload).not.toBeNull();
    expect(firefoxDownload!.getAttribute("href")).toBe("/extensions/panga-wheel-typer-firefox.zip");
    expect(dialog.textContent).toContain("about:debugging#/runtime/this-firefox");
    expect(dialog.textContent).toContain("Alt+Shift+W");
  });
});

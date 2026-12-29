// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UpdateAvailableBanner from "../../components/UpdateAvailableBanner";
import AppUpdateButton from "../../components/AppUpdateButton";
import Downloads from "../../pages/Downloads";
import { ConfirmDialogHost } from "../../components/ui";
import {
  __resetPwaUpdateStateForTests,
  __setPwaUpdateStateForTests,
  checkForPwaUpdate,
  dismissPwaUpdate,
  getPwaUpdateState,
  setupAutoUpdateReload,
} from "../autoReload";
import {
  CRASH_TRACE_STORAGE_KEY,
  formatCrashTraceCopyText,
  formatCrashTraceMessage,
  getPendingCrashTrace,
  reloadPendingCrashTraceForTests,
} from "../crashTrace";
import {
  clearLastRoute,
  getSavedLastRoute,
  resolveColdStartRestoreRoute,
  saveLastRoute,
} from "../lastRoute";
import {
  ACTIVE_KEYBOARD_HEIGHT_VAR,
  setKeyboardDockState,
} from "../../keyboard/keyboardInputMode";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function settle(ms = 20) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

describe("Production PWA lifecycle, Downloads hub, crash traces & keyboard height", () => {
  let host: HTMLDivElement;
  let root: Root;
  let origUserAgent: PropertyDescriptor | undefined;

  beforeEach(() => {
    localStorage.clear();
    __resetPwaUpdateStateForTests();
    reloadPendingCrashTraceForTests();
    origUserAgent = Object.getOwnPropertyDescriptor(navigator, "userAgent");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
    setKeyboardDockState({ open: false, height: 0, target: null });
    __resetPwaUpdateStateForTests();
    if (origUserAgent) {
      Object.defineProperty(navigator, "userAgent", origUserAgent);
    }
  });

  it("shows a prompt-only update banner without auto-reloading", async () => {
    const origSw = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    try {
      let triggerNeedRefresh: (() => void) | undefined;
      const updateSW = vi.fn(async () => {});

      setupAutoUpdateReload(async () => ({
        registerSW: (opts) => {
          triggerNeedRefresh = opts?.onNeedRefresh;
          return updateSW;
        },
      }));
      await settle(25);

    expect(getPwaUpdateState().updateAvailable).toBe(false);

    await act(async () => {
      root.render(<UpdateAvailableBanner />);
    });
    expect(host.querySelector('[data-testid="pwa-update-banner"]')).toBeNull();

    await act(async () => {
      triggerNeedRefresh?.();
    });
    expect(getPwaUpdateState().updateAvailable).toBe(true);
    const banner = host.querySelector('[data-testid="pwa-update-banner"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain("Update now");
    expect(banner?.textContent).toContain("Later");
    expect(updateSW).not.toHaveBeenCalled();

      // Dismissing hides the banner without forcing a reload.
      await act(async () => {
        dismissPwaUpdate();
      });
      expect(host.querySelector('[data-testid="pwa-update-banner"]')).toBeNull();
    } finally {
      if (origSw) Object.defineProperty(navigator, "serviceWorker", origSw);
      else delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });

  it("saves, restores on generic cold start, respects deep links, and clears lastRoute", () => {
    saveLastRoute("/settings", "?section=voice", "");
    expect(getSavedLastRoute()).toBe("/settings?section=voice");

    // Restores on generic /home or /home?tab=Home launch.
    expect(resolveColdStartRestoreRoute("/home", "")).toBe("/settings?section=voice");
    expect(resolveColdStartRestoreRoute("/home", "?tab=Home")).toBe("/settings?section=voice");

    // Does NOT override an explicit deep link or shortcut tab.
    expect(resolveColdStartRestoreRoute("/downloads", "")).toBeNull();
    expect(resolveColdStartRestoreRoute("/home", "?tab=TaskFlow")).toBeNull();

    // Never records landing or wheel-window routes.
    saveLastRoute("/", "", "");
    expect(getSavedLastRoute()).toBe("/settings?section=voice");

    clearLastRoute();
    expect(getSavedLastRoute()).toBeNull();
  });

  it("surfaces leftover crash trace on Downloads with Copy details and Dismiss", async () => {
    localStorage.setItem(
      CRASH_TRACE_STORAGE_KEY,
      JSON.stringify({
        feature: "speech",
        model: "Whisper Base",
        step: "loading",
        percent: 80,
        at: Date.UTC(2026, 11, 26, 12, 0, 0),
      })
    );
    reloadPendingCrashTraceForTests();

    const trace = getPendingCrashTrace();
    expect(trace).not.toBeNull();
    expect(formatCrashTraceMessage(trace!)).toContain("Panga closed during loading of Whisper Base at 80%.");
    expect(formatCrashTraceCopyText(trace!)).toContain("device-local, not uploaded");

    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/downloads"]}>
          <Downloads />
        </MemoryRouter>
      );
    });
    await settle();

    const note = host.querySelector('[data-testid="downloads-crash-note"]')!;
    expect(note).not.toBeNull();
    expect(note.textContent).toContain("Panga closed during loading of Whisper Base at 80%.");

    const copyBtn = Array.from(note.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Copy details"
    )!;
    await act(async () => {
      copyBtn.click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);

    const dismissBtn = Array.from(note.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Dismiss"
    )!;
    await act(async () => {
      dismissBtn.click();
    });
    expect(host.querySelector('[data-testid="downloads-crash-note"]')).toBeNull();
  });

  it("shows >400 MB warning on phones in Downloads and filters tabs cleanly", async () => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (Linux; Android 14; SM-A075F) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36",
    });
    Object.defineProperty(navigator, "gpu", {
      configurable: true,
      value: {
        requestAdapter: vi.fn(async () => ({
          features: { has: (f: string) => f === "shader-f16" },
        })),
      },
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/downloads"]}>
          <Downloads />
          <ConfirmDialogHost />
        </MemoryRouter>
      );
    });
    await settle();

    // Two tabs render cleanly (Files and Backups).
    const tabLabels = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]')).map(
      (b) => b.textContent?.trim(),
    );
    expect(tabLabels).toEqual(["Files", "Backups"]);
    expect(host.textContent).toContain("Assistant");
    expect(host.textContent).toContain("Voice typing");

    // Large model (>400 MB) warns phone users before downloading.
    const largeCard = host.querySelector('[data-testid="pack-option-assistant-qwen"]')!;
    expect(largeCard).not.toBeNull();
    const dlBtn = Array.from(largeCard.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Download"
    )!;
    await act(async () => {
      dlBtn.click();
    });
    await settle();
    expect(document.body.textContent).toContain("Large download for phone");
    const cancelBtn = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Cancel"
    )!;
    await act(async () => {
      cancelBtn.click();
    });

    // Switching to Backups tab shows exports and hides Files groups.
    const backupsTab = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
      (b) => b.textContent?.trim() === "Backups"
    )!;
    await act(async () => {
      backupsTab.click();
    });
    expect(host.textContent).toContain("Full account backup");
    expect(host.textContent).not.toContain("Voice typing");
  });

  it("rejects cancelled/superseded Whisper load cleanly via cancelWhisperLoad", async () => {
    let terminated = false;
    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      postMessage() {}
      terminate() {
        terminated = true;
      }
    }
    vi.stubGlobal("Worker", MockWorker);
    vi.resetModules();
    vi.doMock("../../offline/store", async () => {
      const actual = await vi.importActual<typeof import("../../offline/store")>(
        "../../offline/store"
      );
      return {
        ...actual,
        getPackStatus: vi.fn(async () => ({
          ready: true,
          cachedFiles: 12,
          totalFiles: 12,
          cachedBytes: 77_500_000,
          totalBytes: 77_500_000,
          ortReady: true,
          missingFiles: [],
        })),
      };
    });
    const { preloadWhisperModel, cancelWhisperLoad, getWhisperDownloadState } = await import(
      "../../voice/engines/localWhisper"
    );

    const p = preloadWhisperModel("base");
    await settle(15);
    cancelWhisperLoad();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(terminated).toBe(true);
    expect(getWhisperDownloadState().busy).toBe(false);
    vi.doUnmock("../../offline/store");
  });

  it("updates --active-kb-height when Panga keyboard opens and closes", () => {
    setKeyboardDockState({ open: true, height: 280, floating: false });
    expect(document.documentElement.style.getPropertyValue(ACTIVE_KEYBOARD_HEIGHT_VAR)).toBe("280px");
    setKeyboardDockState({ open: false, height: 0 });
    expect(document.documentElement.style.getPropertyValue(ACTIVE_KEYBOARD_HEIGHT_VAR)).toBe("0px");
  });

  it("does not silently preload a speech model when it is not already downloaded", async () => {
    vi.useFakeTimers();
    const preloadSpy = vi.fn(async () => {});
    vi.resetModules();
    vi.doMock("../../voice/engines/localWhisper", () => ({
      isLocalWhisperSupported: () => true,
      preloadWhisperModel: preloadSpy,
    }));
    vi.doMock("../../voice/prefs", async () => {
      const actual = await vi.importActual<typeof import("../../voice/prefs")>("../../voice/prefs");
      return {
        ...actual,
        loadVoicePrefs: () => ({
          engine: "local",
          model: "base",
          ready: { tiny: false, base: false, small: false },
        }),
      };
    });
    const { warmupVoiceModel } = await import("../../voice/warmup");
    warmupVoiceModel();
    await vi.advanceTimersByTimeAsync(6000);
    expect(preloadSpy).not.toHaveBeenCalled();
    vi.doUnmock("../../voice/engines/localWhisper");
    vi.doUnmock("../../voice/prefs");
    vi.useRealTimers();
  });

  it("aborts legacy panga-dl: Background Fetch registrations on startup", async () => {
    vi.resetModules();
    const abortLegacy = vi.fn(async () => true);
    const abortOther = vi.fn(async () => true);
    const origSw = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        ready: Promise.resolve({
          backgroundFetch: {
            getIds: async () => ["panga-dl:transformers-cache:speech:base", "other-job"],
            get: async (id: string) =>
              id.startsWith("panga-dl:") ? { abort: abortLegacy } : { abort: abortOther },
          },
        }),
      },
    });

    try {
      const { abortLegacyBackgroundFetches } = await import("../../offline/download");
      await abortLegacyBackgroundFetches();
      expect(abortLegacy).toHaveBeenCalledTimes(1);
      expect(abortOther).not.toHaveBeenCalled();
    } finally {
      if (origSw) Object.defineProperty(navigator, "serviceWorker", origSw);
      else delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });

  it("renders AppErrorBoundary recovery UI with reload, cache reset, and copy actions", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { default: AppErrorBoundary } = await import("../../components/AppErrorBoundary");
    function Boom(): ReactElement {
      throw new Error("Simulated render crash");
    }
    await act(async () => {
      root.render(
        <AppErrorBoundary>
          <Boom />
        </AppErrorBoundary>
      );
    });
    expect(host.textContent).toContain("Panga hit an unexpected error");
    expect(host.textContent).toContain("Simulated render crash");
    expect(host.textContent).toContain("Reload app");
    expect(host.textContent).toContain("Clear app cache & reload");
    expect(host.textContent).toContain("Copy details");
    errSpy.mockRestore();
  });

  it("checks for updates manually via checkForPwaUpdate and updates AppUpdateButton labels", async () => {
    const origSw = Object.getOwnPropertyDescriptor(navigator, "serviceWorker");
    const origOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
    const updateMock = vi.fn(async () => {});
    const fakeReg = {
      waiting: null as ServiceWorker | null,
      installing: null as ServiceWorker | null,
      update: updateMock,
    };

    try {
      // Unsupported when no serviceWorker
      Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: undefined });
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
      expect(await checkForPwaUpdate()).toEqual({ status: "unsupported" });

      // Offline guard
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: {
          controller: {},
          getRegistration: vi.fn(async () => fakeReg),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        },
      });
      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      expect(await checkForPwaUpdate()).toEqual({ status: "offline" });

      // Up to date
      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      await act(async () => {
        root.render(
          <div>
            <AppUpdateButton variant="menu" />
            <AppUpdateButton variant="button" />
          </div>,
        );
      });
      const menuBtn = host.querySelector<HTMLButtonElement>('button[role="menuitem"]')!;
      const settingsBtn = host.querySelector<HTMLButtonElement>('[data-testid="settings-update-btn"]')!;
      expect(menuBtn.textContent).toContain("Check for updates");
      expect(settingsBtn.textContent).toContain("Check for updates");

      await act(async () => {
        settingsBtn.click();
      });
      await settle(25);
      expect(updateMock).toHaveBeenCalledTimes(1);
      expect(host.textContent).toContain("Panga is up to date.");

      // Waiting worker found -> shows Update now + Ready
      fakeReg.waiting = {} as ServiceWorker;
      await act(async () => {
        menuBtn.click();
      });
      await settle(25);
      expect(getPwaUpdateState().updateAvailable).toBe(true);
      expect(menuBtn.textContent).toContain("Update now");
      expect(menuBtn.textContent).toContain("Ready");
      expect(settingsBtn.textContent).toContain("Update now");

      __setPwaUpdateStateForTests({ updateAvailable: false, checking: false, applying: false });
    } finally {
      if (origSw) Object.defineProperty(navigator, "serviceWorker", origSw);
      else delete (navigator as { serviceWorker?: unknown }).serviceWorker;
      if (origOnLine) Object.defineProperty(navigator, "onLine", origOnLine);
      else delete (navigator as { onLine?: unknown }).onLine;
    }
  });
});

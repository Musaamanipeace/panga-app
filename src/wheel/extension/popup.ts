// Toolbar popup controller for Panga Wheel Typer (Chrome & Firefox MV3).
import type { Language } from "../predict";
import {
  clampWheelSpeed,
  MAX_WHEEL_SPEED,
  MIN_WHEEL_SPEED,
  SPEED_STEP,
  wheelSpeedLabel,
} from "../speed";
import {
  DEFAULT_EXTENSION_SETTINGS,
  type ExtensionSettings,
  isHostPaused,
  loadExtensionSettings,
  normalizeHost,
  queryActiveTab,
  saveExtensionSettings,
  sendTabMessage,
  toggleHostPaused,
} from "./browserApi";

interface PageStatus {
  ok?: boolean;
  open?: boolean;
  hasTarget?: boolean;
  host?: string;
  targetLabel?: string;
}

function extractHost(url?: string): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return normalizeHost(parsed.hostname);
  } catch {
    return "";
  }
}

async function initPopup() {
  const hostEl = document.getElementById("wt-ext-host");
  const toggleBtn = document.getElementById("wt-ext-toggle") as HTMLButtonElement | null;
  const statusEl = document.getElementById("wt-ext-status");
  const pauseRow = document.getElementById("wt-ext-pause-row");
  const pauseInput = document.getElementById("wt-ext-pause") as HTMLInputElement | null;
  const pauseLabel = document.getElementById("wt-ext-pause-label");
  const floatInput = document.getElementById("wt-ext-float") as HTMLInputElement | null;
  const langSelect = document.getElementById("wt-ext-lang") as HTMLSelectElement | null;
  const speedSlider = document.getElementById("wt-ext-speed") as HTMLInputElement | null;
  const speedDown = document.getElementById("wt-ext-speed-down") as HTMLButtonElement | null;
  const speedUp = document.getElementById("wt-ext-speed-up") as HTMLButtonElement | null;
  const speedValue = document.getElementById("wt-ext-speed-value");

  let settings: ExtensionSettings = { ...DEFAULT_EXTENSION_SETTINGS };
  try {
    settings = await loadExtensionSettings();
  } catch {
    // Keep defaults
  }

  const tab = await queryActiveTab();
  const tabId = tab?.id;
  const host = extractHost(tab?.url);
  let dockOpen = false;
  let pageReachable = false;

  if (tabId !== undefined && host) {
    const ping = await sendTabMessage<PageStatus>(tabId, { type: "panga-wheel-ping" });
    if (ping?.ok) {
      pageReachable = true;
      dockOpen = Boolean(ping.open);
    }
  }

  const render = () => {
    if (hostEl) {
      hostEl.textContent = host || "Browser page";
    }
    if (toggleBtn) {
      if (!host) {
        toggleBtn.disabled = true;
        toggleBtn.textContent = "Unavailable on this page";
      } else if (!pageReachable) {
        toggleBtn.disabled = true;
        toggleBtn.textContent = "Reload page to enable";
      } else {
        toggleBtn.disabled = false;
        toggleBtn.textContent = dockOpen ? "Close Wheel on this page" : "Open Wheel on this page";
      }
    }
    if (statusEl) {
      if (!host) {
        statusEl.textContent = "Extensions cannot run on internal browser pages.";
      } else if (!pageReachable) {
        statusEl.textContent = "Refresh this tab once after installing to activate Wheel Typer.";
      } else if (isHostPaused(host, settings.pausedHosts)) {
        statusEl.textContent = "Floating button is paused on this site. You can still open Wheel above.";
      } else {
        statusEl.textContent = "Scroll to pick letters or words, click to type, Esc to close.";
      }
    }
    if (pauseRow && pauseInput && pauseLabel) {
      if (!host) {
        pauseRow.hidden = true;
      } else {
        pauseRow.hidden = false;
        pauseInput.checked = isHostPaused(host, settings.pausedHosts);
        pauseLabel.textContent = `Pause on ${host}`;
      }
    }
    if (floatInput) {
      floatInput.checked = settings.floatingToggle;
    }
    if (langSelect) {
      langSelect.value = settings.language;
    }
    if (speedSlider) {
      speedSlider.min = String(MIN_WHEEL_SPEED);
      speedSlider.max = String(MAX_WHEEL_SPEED);
      speedSlider.value = String(settings.speed);
    }
    if (speedDown) speedDown.disabled = settings.speed <= MIN_WHEEL_SPEED;
    if (speedUp) speedUp.disabled = settings.speed >= MAX_WHEEL_SPEED;
    if (speedValue) {
      speedValue.textContent = wheelSpeedLabel(settings.speed);
    }
  };

  render();

  toggleBtn?.addEventListener("click", async () => {
    if (tabId === undefined || !pageReachable) return;
    const res = await sendTabMessage<PageStatus>(tabId, { type: "panga-wheel-toggle" });
    if (res?.ok) {
      dockOpen = Boolean(res.open);
      render();
      window.close();
    }
  });

  pauseInput?.addEventListener("change", async () => {
    if (!host) return;
    const nextPaused = toggleHostPaused(host, settings.pausedHosts);
    settings = await saveExtensionSettings({ pausedHosts: nextPaused });
    render();
  });

  floatInput?.addEventListener("change", async () => {
    settings = await saveExtensionSettings({ floatingToggle: Boolean(floatInput.checked) });
    render();
  });

  langSelect?.addEventListener("change", async () => {
    const next: Language = langSelect.value === "sw" ? "sw" : "en";
    settings = await saveExtensionSettings({ language: next });
    render();
  });

  const updateSpeed = async (next: number) => {
    const clamped = clampWheelSpeed(next);
    settings = await saveExtensionSettings({ speed: clamped });
    render();
  };

  speedSlider?.addEventListener("input", () => {
    void updateSpeed(Number(speedSlider.value));
  });
  speedDown?.addEventListener("click", () => {
    void updateSpeed(settings.speed - SPEED_STEP);
  });
  speedUp?.addEventListener("click", () => {
    void updateSpeed(settings.speed + SPEED_STEP);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => void initPopup(), { once: true });
} else {
  void initPopup();
}

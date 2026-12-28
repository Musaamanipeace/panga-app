import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import InstallSettings from "../../components/InstallSettings";
import {
  DEFAULT_OFFLINE_SETUP_PREFS,
  evaluateOfflineChecklist,
  muteOfflineSetupReminder,
  OFFLINE_SETUP_PREFS_KEY,
  OFFLINE_SNOOZE_MS,
  readOfflineSetupPrefs,
  resetOfflineSetupReminders,
  setOfflineStorageChoice,
  shouldShowOfflineSetupReminder,
  snoozeOfflineSetupReminder,
} from "../offlineSetup";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  localStorage.clear();
});

describe("offlineSetup helpers", () => {
  it("evaluates real checklist progress and next missing item in exact order", () => {
    const partial = evaluateOfflineChecklist({
      assistantReady: true,
      voiceModelReady: false,
      readAloudReady: false,
      dictPacksReady: 0,
    });
    expect(partial.readyCount).toBe(1);
    expect(partial.totalCount).toBe(4);
    expect(partial.allReady).toBe(false);
    expect(partial.missingLabels).toEqual(["voice typing", "read aloud", "dictionary"]);
    expect(partial.nextItem?.buttonLabel).toBe("Get voice typing");
    expect(partial.nextItem?.route).toBe("/downloads?tab=files&focus=voice");

    const skippingDownloading = evaluateOfflineChecklist({
      assistantReady: false,
      voiceModelReady: false,
      readAloudReady: false,
      dictPacksReady: 0,
      assistantDownloading: true,
      voiceModelDownloading: true,
    });
    expect(skippingDownloading.nextItem?.kind).toBe("read");

    const complete = evaluateOfflineChecklist({
      assistantReady: true,
      voiceModelReady: true,
      readAloudReady: true,
      dictPacksReady: 2,
    });
    expect(complete.readyCount).toBe(4);
    expect(complete.allReady).toBe(true);
    expect(complete.missingLabels).toEqual([]);
    expect(complete.nextItem).toBeNull();
  });

  it("reminds until ready while honoring Later snooze and Stop reminding", () => {
    const summary = evaluateOfflineChecklist({
      assistantReady: false,
      voiceModelReady: false,
      readAloudReady: false,
      dictPacksReady: 0,
    });
    const now = 1_700_000_000_000;

    expect(shouldShowOfflineSetupReminder(summary, DEFAULT_OFFLINE_SETUP_PREFS, now)).toBe(true);

    // Later hides reminder for 24h, then shows again until set up
    const snoozed = snoozeOfflineSetupReminder(now);
    expect(shouldShowOfflineSetupReminder(summary, snoozed, now + 60_000)).toBe(false);
    expect(shouldShowOfflineSetupReminder(summary, snoozed, now + OFFLINE_SNOOZE_MS + 1)).toBe(true);

    // Stop reminding hides permanently until turned back on
    const muted = muteOfflineSetupReminder();
    expect(shouldShowOfflineSetupReminder(summary, muted, now + OFFLINE_SNOOZE_MS * 30)).toBe(false);

    const restored = resetOfflineSetupReminders();
    expect(shouldShowOfflineSetupReminder(summary, restored, now)).toBe(true);

    // All ready never reminds
    const done = evaluateOfflineChecklist({
      assistantReady: true,
      voiceModelReady: true,
      readAloudReady: true,
      dictPacksReady: 1,
    });
    expect(shouldShowOfflineSetupReminder(done, restored, now)).toBe(false);
  });

  it("persists storage choice between device and Google Drive media", () => {
    expect(readOfflineSetupPrefs().storageChoice).toBe("device");
    setOfflineStorageChoice("drive_media");
    expect(readOfflineSetupPrefs().storageChoice).toBe("drive_media");
    expect(JSON.parse(localStorage.getItem(OFFLINE_SETUP_PREFS_KEY)!).storageChoice).toBe("drive_media");
  });
});

describe("InstallSettings offline workspace checklist", () => {
  it("renders 4-item checklist without courses row, reminder controls, and storage choice toggle", async () => {
    muteOfflineSetupReminder();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter>
          <InstallSettings />
        </MemoryRouter>,
      );
      await new Promise((r) => setTimeout(r, 30));
    });

    const checklist = host.querySelector('[data-testid="offline-workspace-checklist"]')!;
    expect(checklist).not.toBeNull();
    expect(checklist.textContent).toContain("Offline workspace");
    expect(checklist.textContent).toContain("Assistant");
    expect(checklist.textContent).toContain("Voice typing");
    expect(checklist.textContent).toContain("Read aloud");
    expect(checklist.textContent).toContain("Dictionary");
    expect(checklist.textContent).toContain("Documents & media on this device");
    expect(checklist.textContent).not.toContain("Courses & activities");

    // Re-enable reminders button appears because reminders are muted
    const resetBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Turn reminders back on"),
    )!;
    expect(resetBtn).toBeDefined();
    await act(async () => {
      resetBtn.click();
    });
    expect(readOfflineSetupPrefs().muted).toBe(false);

    // Storage choice switches cleanly between device and Google Drive media
    const radios = [...host.querySelectorAll<HTMLInputElement>('input[name="panga-storage-choice"]')];
    expect(radios).toHaveLength(2);
    expect(radios[0].checked).toBe(true);
    await act(async () => {
      radios[1].click();
    });
    expect(readOfflineSetupPrefs().storageChoice).toBe("drive_media");
  });
});

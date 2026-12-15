// src/components/__tests__/DictionaryPanel.test.tsx
// Component tests for the lazy-loaded Offline Dictionaries BottomPanel sheet.

import "fake-indexeddb/auto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DictionaryPanel from "../DictionaryPanel";
import { dictDb, getDictPrefs, setInstalledPackIds } from "../../dict/PangaDictDB";

describe("DictionaryPanel", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    localStorage.clear();
    if (!dictDb.isOpen()) await dictDb.open();
    await dictDb.entries.clear();
    await dictDb.packs.clear();
    setInstalledPackIds([]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            updatedAt: "2026-12-15T00:00:00.000Z",
            packs: [
              {
                id: "oewn-en",
                version: "2025",
                title: "English (Open English WordNet)",
                domain: "language",
                lang: "en",
                entries: 120000,
                bytes: 5200000,
                installedBytes: 18000000,
                license: {
                  name: "CC BY 4.0",
                  url: "https://creativecommons.org/licenses/by/4.0/",
                  attribution: "Open English WordNet contributors (CC BY 4.0)",
                },
                chunks: [{ file: "oewn-en/chunk-000.ndjson.gz", bytes: 5200000, sha256: "a".repeat(64) }],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it("renders storage summary, domain filter chips, pack licences, preferences, and closes cleanly", async () => {
    const onClose = vi.fn();
    await act(async () => {
      root.render(<DictionaryPanel open={true} onClose={onClose} />);
    });
    await vi.waitFor(() => {
      const enCard = document.body.querySelector("[data-testid='dict-pack-oewn-en']");
      const dlBtn = enCard?.querySelector<HTMLButtonElement>("button.btn-primary");
      expect(dlBtn?.textContent).toBe("Download");
      expect(dlBtn?.disabled).toBe(false);
    });

    const storageBar = document.body.querySelector("[data-testid='dict-storage-bar']");
    expect(storageBar?.textContent).toContain("Storage used by dictionaries:");

    // All 6 priority packs are visible initially
    expect(document.body.querySelector("[data-testid='dict-pack-oewn-en']")).not.toBeNull();
    expect(document.body.querySelector("[data-testid='dict-pack-medicine-biology']")).not.toBeNull();
    expect(document.body.querySelector("[data-testid='dict-pack-kiswahili']")).not.toBeNull();

    // Filter to Medicine domain only
    const tabs = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(".dict-domain-chip")
    );
    const medTab = tabs.find((b) => b.textContent?.trim() === "Medicine");
    expect(medTab).toBeDefined();
    await act(async () => {
      medTab!.click();
    });

    expect(document.body.querySelector("[data-testid='dict-pack-medicine-biology']")).not.toBeNull();
    expect(document.body.querySelector("[data-testid='dict-pack-oewn-en']")).toBeNull();

    // Licence link & about section exist
    const licenceLink = document.body.querySelector<HTMLAnchorElement>(
      "a[href='/dictionary-licences.html']"
    );
    expect(licenceLink).not.toBeNull();

    // Toggle Wi-Fi only preference
    const checkboxes = Array.from(
      document.body.querySelectorAll<HTMLInputElement>(".dict-pref-row input[type='checkbox']")
    );
    expect(checkboxes.length).toBeGreaterThanOrEqual(2);
    expect(getDictPrefs().wifiOnly).toBe(true);
    await act(async () => {
      checkboxes[0].click();
    });
    expect(getDictPrefs().wifiOnly).toBe(false);

    // Explicit Close button closes the sheet
    const closeBtn = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(".dict-panel-footer button")
    ).find((b) => b.textContent?.trim() === "Close");
    expect(closeBtn).toBeDefined();
    await act(async () => {
      closeBtn!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

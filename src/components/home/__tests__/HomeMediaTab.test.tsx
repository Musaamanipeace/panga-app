import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { resetGuestSession } from "../../../auth/session";
import { db, switchWorkspaceDb } from "../../../data/db";
import { createMediaFromFile } from "../../../data/media";
import HomeMediaTab from "../HomeMediaTab";
import { ConfirmDialogHost, ToastContainer } from "../../ui";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function renderMediaTab() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <>
        <HomeMediaTab />
        <ToastContainer />
        <ConfirmDialogHost />
      </>
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
}

describe("HomeMediaTab text file support", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await resetGuestSession();
    await switchWorkspaceDb();
    await db.open();
    await db.mediaItems.clear();
    await db.mediaBlobs.clear();
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:mock-url" });
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => {} });
    }
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount());
    }
    host?.remove();
    root = null;
    host = null;
    vi.restoreAllMocks();
  });

  it("filters text files (.md, .sh, .txt, .html), renders HTML safely as plain text, and opens text preview modal", async () => {
    await createMediaFromFile(new File([new Uint8Array([137, 80, 78, 71])], "cover.png", { type: "image/png" }));
    await createMediaFromFile(new File(["# Release Notes\nAll green."], "release.md", { type: "" }));
    await createMediaFromFile(new File(["#!/usr/bin/env bash\necho 'deploying'"], "deploy.sh", { type: "" }));
    await createMediaFromFile(new File(["Plain log line 1"], "notes.txt", { type: "text/plain" }));
    await createMediaFromFile(
      new File(["<h1>Hello</h1><script>window.__xss = true;</script>"], "snippet.html", { type: "text/html" })
    );

    await renderMediaTab();

    expect(host!.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Media");

    const tabs = Array.from(host!.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      "All (5)",
      "Images (1)",
      "Audio (0)",
      "Text (4)",
      "Documents (0)",
    ]);

    const textTab = tabs.find((t) => t.textContent?.includes("Text (4)"))!;
    await act(async () => {
      textTab.click();
    });

    expect(host!.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Media");
    const cards = Array.from(host!.querySelectorAll(".sk-card"));
    expect(cards).toHaveLength(4);

    // HTML file must be rendered strictly as escaped plain text, never executed as DOM nodes.
    expect(host!.querySelector(".sk-card script")).toBeNull();
    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined();

    const htmlCard = cards.find((c) => c.textContent?.includes("snippet"))!;
    await act(async () => {
      (htmlCard.querySelector("button.sk-card-body") as HTMLButtonElement).click();
    });
    const htmlDialog = host!.querySelector('[role="dialog"]')!;
    expect(htmlDialog).not.toBeNull();
    expect(htmlDialog.querySelector("script")).toBeNull();
    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined();
    expect(htmlDialog.querySelector(".media-lightbox-text")?.textContent).toContain("<h1>Hello</h1><script>");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(host!.querySelector('[role="dialog"]')).toBeNull();

    // Tap the deploy.sh card directly to open text preview modal.
    const deployCard = cards.find((c) => c.textContent?.includes("deploy"))!;
    const cardBtn = deployCard.querySelector("button.sk-card-body") as HTMLButtonElement;
    expect(cardBtn).not.toBeNull();
    await act(async () => {
      cardBtn.click();
    });

    const dialog = host!.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.querySelector(".media-lightbox-text")?.textContent).toContain("echo 'deploying'");
    expect(dialog!.textContent).toContain("Copy text");
    expect(dialog!.textContent).toContain("Download");

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(host!.querySelector('[role="dialog"]')).toBeNull();
  });

  it("renders audio player inside .sk-card and shows full notes without slicing", async () => {
    const longNote =
      "Detailed field recording note that exceeds sixty characters and should appear completely inside the card subtitle.";
    await createMediaFromFile(new File([new Uint8Array([1, 2, 3, 4])], "voice-memo.mp3", { type: "audio/mpeg" }), {
      notes: longNote,
    });

    await renderMediaTab();

    const audioCard = Array.from(host!.querySelectorAll(".sk-card")).find((c) =>
      c.textContent?.includes("voice-memo")
    );
    expect(audioCard).toBeDefined();
    const audioEl = audioCard!.querySelector(".sk-card-media audio");
    expect(audioEl).not.toBeNull();
    expect(audioCard!.contains(audioEl!)).toBe(true);
    expect(audioCard!.textContent).toContain(longNote);
  });

  it("shows Documents tab, Open Drive folder button, Open in Drive link, and Waiting to upload state", async () => {
    const pendingDoc = await createMediaFromFile(new File([new Uint8Array([80, 75])], "budget.xlsx", { type: "" }));
    const uploadedDoc = await createMediaFromFile(
      new File([new Uint8Array([37, 80, 68, 70])], "handbook.pdf", { type: "application/pdf" })
    );
    await db.mediaItems.update(uploadedDoc.id, {
      driveFileId: "drive-pdf-1",
      driveUrl: "https://drive.google.com/file/d/drive-pdf-1/view",
      uploadStatus: "uploaded",
    });

    await renderMediaTab();

    expect(host!.textContent).toContain("Open Drive folder");
    const docsTab = Array.from(host!.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((t) =>
      t.textContent?.includes("Documents (2)")
    )!;
    expect(docsTab).toBeDefined();
    await act(async () => {
      docsTab.click();
    });

    const cards = Array.from(host!.querySelectorAll(".sk-card"));
    expect(cards).toHaveLength(2);
    const pendingCard = cards.find((c) => c.textContent?.includes(pendingDoc.title))!;
    const uploadedCard = cards.find((c) => c.textContent?.includes(uploadedDoc.title))!;
    expect(pendingCard.textContent).toContain("Waiting to upload");
    const driveLink = uploadedCard.querySelector<HTMLAnchorElement>('a[href="https://drive.google.com/file/d/drive-pdf-1/view"]');
    expect(driveLink).not.toBeNull();
    expect(driveLink!.textContent?.trim()).toBe("Open in Drive");
    expect(driveLink!.getAttribute("target")).toBe("_blank");

    await act(async () => {
      (uploadedCard.querySelector("button.sk-card-body") as HTMLButtonElement).click();
    });
    const dialog = host!.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Documents (.xlsx, .xls, .ods, .pdf) preview in Google Drive.");
    const modalLink = dialog.querySelector<HTMLAnchorElement>('a[href="https://drive.google.com/file/d/drive-pdf-1/view"]');
    expect(modalLink?.textContent?.trim()).toBe("Open in Drive");
  });

  it("shows the actual uploadError and a Retry upload button when uploadStatus is error", async () => {
    const failedDoc = await createMediaFromFile(
      new File([new Uint8Array([37, 80, 68, 70])], "invoice.pdf", { type: "application/pdf" })
    );
    await db.mediaItems.update(failedDoc.id, {
      uploadStatus: "error",
      uploadError: 'Could not upload "invoice.pdf" to Google Drive (400): Bad Request',
    });

    await renderMediaTab();

    const failedCard = Array.from(host!.querySelectorAll(".sk-card")).find((c) =>
      c.textContent?.includes("invoice")
    )!;
    expect(failedCard).toBeDefined();
    expect(failedCard.textContent).not.toContain("(400)");
    expect(failedCard.textContent).not.toContain("Bad Request");
    expect(failedCard.textContent).toContain("Your work is safe on this device.");
    expect(failedCard.textContent).toContain("Retry upload");
    expect(failedCard.textContent).not.toContain("Waiting to upload");
  });
});

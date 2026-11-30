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

    const tabs = Array.from(host!.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(["All (5)", "Images (1)", "Audio (0)", "Text (4)"]);

    const textTab = tabs.find((t) => t.textContent?.includes("Text (4)"))!;
    await act(async () => {
      textTab.click();
    });

    const cards = Array.from(host!.querySelectorAll(".media-card"));
    expect(cards).toHaveLength(4);

    // HTML file must be rendered strictly as escaped plain text, never executed as DOM nodes.
    expect(host!.querySelector(".media-card script")).toBeNull();
    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined();
    expect(host!.textContent).toContain("<h1>Hello</h1><script>");

    // Open text preview modal via the View button on the deploy script card.
    const deployCard = cards.find((c) => c.textContent?.includes("deploy.sh"))!;
    const viewBtn = Array.from(deployCard.querySelectorAll("button")).find((b) => b.textContent?.trim() === "View")!;
    await act(async () => {
      viewBtn.click();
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
});

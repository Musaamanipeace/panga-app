import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AppShell from "../AppShell";
import PangaHome from "../../pages/PangaHome";
import { ConfirmDialogHost, ToastContainer } from "../ui";
import { resetGuestSession } from "../../auth/session";
import { db, switchWorkspaceDb } from "../../data/db";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem("panga_guest", "1");
  await resetGuestSession();
  await switchWorkspaceDb();
  await db.open();
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  localStorage.clear();
});

describe("Phase 4 startup bundle & lazy loading", () => {
  it("4.2 mounts AppShell without eager ChatSheet/GlobalSearch/ThoughtTrain DOM and lazy-loads them on demand", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home"]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/home" element={<PangaHome />} />
            </Route>
          </Routes>
          <ToastContainer />
          <ConfirmDialogHost />
        </MemoryRouter>,
      );
    });

    await vi.waitFor(() => {
      expect(host!.querySelector("header.app-header")).not.toBeNull();
    });

    expect(document.body.querySelector("#assistant-panel")).toBeNull();
    expect(document.body.querySelector(".search-overlay")).toBeNull();
    expect(document.body.querySelector(".thought-panel")).toBeNull();
    expect(document.body.querySelector(".drive-review-dialog")).toBeNull();

    // Open GlobalSearch lazily via event with initial query
    await act(async () => {
      window.dispatchEvent(new CustomEvent("panga-open-search", { detail: { query: "alpha" } }));
    });
    await vi.waitFor(() => {
      const input = document.body.querySelector<HTMLInputElement>(
        '.search-overlay input[aria-label="Search across all workspaces"]',
      );
      expect(input).not.toBeNull();
      expect(input!.value).toBe("alpha");
    });

    // Open ThoughtTrain lazily via event
    await act(async () => {
      window.dispatchEvent(new Event("panga-open-thoughts"));
    });
    await vi.waitFor(() => {
      expect(document.body.querySelector(".thought-panel")).not.toBeNull();
    });

    // Open Assistant ChatSheet lazily via event
    await act(async () => {
      window.dispatchEvent(new Event("panga-open-assistant"));
    });
    await vi.waitFor(() => {
      expect(document.body.querySelector("#assistant-panel")).not.toBeNull();
    });
  });

  it("4.1 keeps dist/assets/index-*.js main entry chunk strictly under 700 kB with SW precache when built", () => {
    const assetsDir = path.resolve(process.cwd(), "dist/assets");
    const swPath = path.resolve(process.cwd(), "dist/sw.js");
    if (!fs.existsSync(assetsDir)) return;

    const indexChunks = fs
      .readdirSync(assetsDir)
      .filter((f) => /^index-.*\.js$/.test(f));
    if (indexChunks.length === 0) return;

    const mainChunkPath = path.join(assetsDir, indexChunks[0]);
    const sizeBytes = fs.statSync(mainChunkPath).size;
    // Only assert against production minified build (unminified inspection builds are skipped)
    const sample = fs.readFileSync(mainChunkPath, "utf8").slice(0, 400);
    if (sample.includes("// src/")) return;

    expect(sizeBytes).toBeLessThan(700_000);
    expect(fs.existsSync(swPath)).toBe(true);
  });
});

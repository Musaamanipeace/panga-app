import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AppShell from "../../components/AppShell";
import Profile from "../Profile";
import { clearAllLocalData } from "../../data/db";
import { getUserProfile, setUserProfile } from "../../data/accountSettings";
import { exportSnapshot, importSnapshot } from "../../sync/snapshot";
import {
  MAX_AVATAR_FILE_BYTES,
  MAX_BIO_GRAPHEMES,
  clampGraphemes,
  countGraphemes,
  validateAvatarFile,
} from "../../utils/profileUtils";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

beforeEach(async () => {
  localStorage.clear();
  await clearAllLocalData();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

async function mountRouter(initialPath = "/profile") {
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/home" element={<div>Home page</div>} />
            <Route path="/profile" element={<Profile />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
  });
}

describe("Stage 6 Local Profile page & security validation", () => {
  it("rejects SVG uploads by MIME, extension, and XML/SVG magic bytes, and enforces 5 MB cap", async () => {
    const svgByMime = new File(["<svg></svg>"], "pic.png", { type: "image/svg+xml" });
    const r1 = await validateAvatarFile(svgByMime);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.error).toMatch(/SVG/i);

    const svgByExt = new File(["not-a-png"], "avatar.svg", { type: "image/png" });
    const r2 = await validateAvatarFile(svgByExt);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error).toMatch(/SVG/i);

    const xmlSpoofedAsPng = new File(
      ['<?xml version="1.0"?><svg onload="alert(1)"></svg>'],
      "innocent.png",
      { type: "image/png" }
    );
    const r3 = await validateAvatarFile(xmlSpoofedAsPng);
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.error).toMatch(/SVG/i);

    const hugeBytes = new Uint8Array(MAX_AVATAR_FILE_BYTES + 10);
    const oversized = new File([hugeBytes], "big.png", { type: "image/png" });
    const r4 = await validateAvatarFile(oversized);
    expect(r4.ok).toBe(false);
    if (!r4.ok) expect(r4.error).toMatch(/5 MB/i);
  });

  it("counts and hard-clamps bio at 200 graphemes including multi-codepoint emoji", () => {
    const familyEmoji = "👨‍👩‍👧‍👦";
    const over = familyEmoji.repeat(205);
    expect(countGraphemes(over)).toBe(205);
    const clamped = clampGraphemes(over, MAX_BIO_GRAPHEMES);
    expect(countGraphemes(clamped)).toBe(200);
  });

  it("renders bio strictly as plain text, persists in snapshots, links from Menu, and omits public workspace toggles", async () => {
    await mountRouter("/home");

    // Open Menu -> click Profile top header row -> navigates to /profile
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Menu"]')!.click();
    });
    const profileLink = host.querySelector<HTMLAnchorElement>('[data-testid="menu-profile-slot"]')!;
    expect(profileLink).not.toBeNull();
    await act(async () => {
      profileLink.click();
    });

    expect(host.querySelector('[data-testid="tab-selector"]')).not.toBeNull();
    expect(host.querySelector(".profile-form")).not.toBeNull();
    // Phase A only: NO public workspace toggle anywhere
    expect(host.textContent).not.toMatch(/public workspace|public gallery/i);

    const nameInput = host.querySelector<HTMLInputElement>('.profile-form input[placeholder="Your name"]')!;
    const bioInput = host.querySelector<HTMLTextAreaElement>(".profile-form textarea")!;
    const nameSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const bioSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;

    const rawBio = '<script>alert("xss")</script> <b>Plain bio</b>';
    await act(async () => {
      nameSetter.call(nameInput, "Amani");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
      bioSetter.call(bioInput, rawBio);
      bioInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.profile-form button[type="submit"]')!.click();
    });

    // Bio preview renders markup literally as text, never injecting <script> or <b> nodes
    const preview = host.querySelector(".profile-bio-preview-text")!;
    expect(preview.textContent).toBe(rawBio);
    expect(preview.querySelector("script")).toBeNull();
    expect(preview.querySelector("b")).toBeNull();

    // Persists in accountSettings and survives JSON snapshot export/import round-trip
    expect(getUserProfile().displayName).toBe("Amani");
    const snap = await exportSnapshot();
    setUserProfile({ displayName: "", bio: "", avatarDataUrl: null });
    expect(getUserProfile().displayName).toBe("");

    await importSnapshot(snap);
    expect(getUserProfile().displayName).toBe("Amani");
    expect(getUserProfile().bio).toBe(rawBio);
  });
});

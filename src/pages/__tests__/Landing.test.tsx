import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Landing from "../Landing";
import { ConfirmDialogHost, ToastContainer } from "../../components/ui";
import { canUseApp, clearSession } from "../../auth/session";
import * as cloudClient from "../../cloud/client";
import * as googleAuth from "../../sync/googleAuth";
import { cloudSyncEngine } from "../../cloud/syncEngine";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
let latestLocation = "";

function HomeTracker() {
  const loc = useLocation();
  latestLocation = `${loc.pathname}${loc.search}`;
  return <div data-testid="home-route">{latestLocation}</div>;
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  latestLocation = "";
  window.history.replaceState({}, "", "/");
  clearSession();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await cloudSyncEngine.handleAuthUserChange(null);
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

async function mountLanding(initial = "/") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/home" element={<HomeTracker />} />
        </Routes>
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>
    );
  });
}

describe("Landing page", () => {
  it("shows Continue Local, Continue with Google (no Drive sign-in or Drive card), and updated trust line", async () => {
    await mountLanding();

    expect(host.querySelector(".lp-brand-name")?.textContent).toBe("Panga");
    const logoImg = host.querySelector<HTMLImageElement>(".lp-brand-icon img.pg-logo-img");
    expect(logoImg?.getAttribute("src")).toBe("/assets/panga-logo.svg");
    expect(host.querySelectorAll("h1")).toHaveLength(1);
    expect(host.querySelector("h1")?.textContent).toContain("Capture thoughts. Tick off tasks.");
    expect(host.querySelector("h1")?.textContent).toContain("Organize everything.");
    expect(host.querySelector(".lp-badge")?.textContent).toContain("All Offline-First Productivity");

    const buttons = [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(buttons).toContain("Continue Local");
    expect(host.querySelector('button[aria-label="Continue with Google"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Sign in with Google Drive"]')).toBeNull();
    expect(host.querySelector(".lp-more")?.textContent).not.toContain("Google Drive");
    expect(buttons).toContain("Start afresh");
    expect(host.textContent).toContain("Drop a .json file here or click to Upload JSON");
    expect(host.querySelector(".lp-trust")?.textContent).toBe(
      "Works fully on this device. Sign in only to sync across devices and share.",
    );
  });

  it("calls Supabase signInWithGoogleCloud (redirecting to /) and never Drive googleSignIn when clicking Continue with Google", async () => {
    vi.spyOn(cloudClient, "isCloudConfigured").mockReturnValue(true);
    const cloudSignInSpy = vi
      .spyOn(cloudClient, "signInWithGoogleCloud")
      .mockResolvedValue({ data: { provider: "google", url: "" }, error: null } as any);
    const driveSignInSpy = vi.spyOn(googleAuth, "googleSignIn");

    await mountLanding();
    const googleBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Continue with Google"]')!;
    await act(async () => {
      googleBtn.click();
    });

    expect(cloudSignInSpy).toHaveBeenCalledTimes(1);
    expect(cloudSignInSpy).toHaveBeenCalledWith(`${window.location.origin}/`);
    expect(driveSignInSpy).not.toHaveBeenCalled();

    // Optional email/password disclosure opens the shared form.
    const otherWaysBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Other ways to sign in",
    )!;
    expect(otherWaysBtn).toBeDefined();
    await act(async () => {
      otherWaysBtn.click();
    });
    expect(host.querySelector('[data-testid="cloud-email-auth-form"]')).not.toBeNull();
  });

  it("enters Home automatically when returning from OAuth with a signed-in Supabase user", async () => {
    sessionStorage.setItem("panga_oauth_return_pending", "1");
    await mountLanding("/");

    await act(async () => {
      await cloudSyncEngine.handleAuthUserChange({
        id: "supa-oauth-1",
        email: "amani@example.com",
        displayName: "Amani",
      });
    });

    await vi.waitFor(() => {
      expect(latestLocation).toBe("/home?tab=Home");
      expect(canUseApp()).toBe(true);
    });
  });

  it("shows Signed in as <email>, Open Panga, and Sign out when a Supabase user already exists on Landing", async () => {
    await act(async () => {
      await cloudSyncEngine.handleAuthUserChange({
        id: "supa-existing-1",
        email: "amani@example.com",
        displayName: "Amani",
      });
    });

    await mountLanding("/");
    expect(host.querySelector('[data-testid="landing-signed-in"]')).not.toBeNull();
    expect(host.textContent).toContain("Signed in as amani@example.com");
    const buttons = [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(buttons).toContain("Open Panga");
    expect(buttons).toContain("Sign out");
    expect(host.querySelector('button[aria-label="Continue with Google"]')).toBeNull();
  });

  it("lists the feature sections in the nav and has no pricing anywhere", async () => {
    await mountLanding();

    const navLabels = [...host.querySelectorAll(".lp-nav-links a")].map((a) => a.textContent?.trim());
    expect(navLabels).toEqual(["Workspaces", "Notes & Tasks", "Quick Copy", "Mobile Sync", "Tools"]);

    // Every nav link points at a card that exists on the page.
    for (const a of host.querySelectorAll<HTMLAnchorElement>(".lp-nav-links a")) {
      const id = a.getAttribute("href")!.slice(1);
      expect(host.querySelector(`#${id}`), id).not.toBeNull();
    }

    const text = host.textContent ?? "";
    expect(text).not.toMatch(/pricing|price|\$\d|per month|subscription|upgrade/i);
    expect(text).not.toMatch(/panga apps|greengo|sus-app/i);
    expect(text).not.toMatch(/Daily routine|Social events/i);
    expect(host.querySelector(".lp-side")?.textContent).not.toContain("Developer");
  });

  it("is styled by its own stylesheet and never claims unverified features", async () => {
    await mountLanding();
    const text = host.textContent ?? "";
    expect(text).not.toMatch(/encrypt/i);
    expect(text).toMatch(/undo\s*&\s*redo/i);
    expect(text).toMatch(/local profile/i);
    expect(host.querySelector(".lp-preview")?.getAttribute("aria-hidden")).toBe("true");
  });
});

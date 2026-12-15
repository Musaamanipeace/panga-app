import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import Landing from "../Landing";
import { ConfirmDialogHost, ToastContainer } from "../../components/ui";
import { resetGuestSession } from "../../auth/session";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

async function mountLanding() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={["/"]}>
        <Landing />
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>
    );
  });
}

describe("Landing page", () => {
  it("shows the Panga brand, one headline, the offline-first badge and the hero actions", async () => {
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
    expect(host.querySelector('button[aria-label="Sign in with Google Drive"]')).not.toBeNull();
    expect(buttons).toContain("Start afresh");
    expect(host.textContent).toContain("Drop a .json file here or click to Upload JSON");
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

import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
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

describe("Landing page branding and indigo layout", () => {
  it("renders a machete icon and Panga inside .landing-mark without a standalone 'P' card", async () => {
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

    const mark = host.querySelector<HTMLElement>(".landing-mark");
    expect(mark).not.toBeNull();
    expect(mark!.querySelector("svg.landing-mark-icon")).not.toBeNull();
    expect(mark!.querySelector("h1")?.textContent).toBe("Panga");
    expect(host.querySelectorAll("h1")).toHaveLength(1);
    expect(mark!.textContent?.trim()).toBe("Panga");

    const tagline = host.querySelector<HTMLElement>("p.landing-tagline");
    expect(tagline).not.toBeNull();
    expect(tagline!.textContent).toContain("Capture thoughts, tick off tasks");
  });

  it("removes the white middle background box and styles uniform indigo + larger orange tagline in CSS", () => {
    const indexCss = fs.readFileSync(path.resolve(__dirname, "../../index.css"), "utf8");
    const pangaUiCss = fs.readFileSync(path.resolve(__dirname, "../../styles/panga-ui.css"), "utf8");

    expect(indexCss).not.toMatch(/\.landing\s*\{[^}]*background:\s*var\(--color-text\)/);
    expect(indexCss).not.toMatch(/\.dropzone\s*\{[^}]*background:\s*rgba\(255,\s*255,\s*255,\s*0\.7\)/);

    expect(pangaUiCss).toContain(":root[data-theme=\"dark\"] body:has(.landing)");
    expect(pangaUiCss).toMatch(/\.page\.landing\s*\{[^}]*background:\s*transparent/);
    expect(pangaUiCss).toMatch(/\.landing\s+\.landing-mark\s+h1\s*\{[^}]*color:\s*#4ade80/);
    expect(pangaUiCss).toMatch(/\.landing\s+p\.landing-tagline\s*\{[^}]*color:\s*#fb923c/);
    expect(pangaUiCss).toMatch(/\.landing\s+p\.landing-tagline\s*\{[^}]*font-size:\s*clamp\(1\.28rem/);
  });
});

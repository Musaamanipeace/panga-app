import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { Loading, useLoadingBorderSignal } from "../ui";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function SignalProbe({ active }: { active: boolean }) {
  useLoadingBorderSignal(active);
  return null;
}

const mounted: Array<{ root: Root; host: HTMLElement }> = [];

async function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  const entry = { root, host };
  mounted.push(entry);
  return async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    const idx = mounted.indexOf(entry);
    if (idx >= 0) mounted.splice(idx, 1);
  };
}

describe("loading border flash signaling", () => {
  afterEach(async () => {
    while (mounted.length > 0) {
      const entry = mounted.pop()!;
      await act(async () => {
        entry.root.unmount();
      });
      entry.host.remove();
    }
    delete document.documentElement.dataset.loadingCards;
  });

  it("sets data-loading-cards while Loading is mounted and clears it on unmount", async () => {
    expect(document.documentElement.dataset.loadingCards).toBeUndefined();
    const unmount = await mount(<Loading label="Loading…" />);
    expect(document.documentElement.dataset.loadingCards).toBe("true");
    await unmount();
    expect(document.documentElement.dataset.loadingCards).toBeUndefined();
  });

  it("ref-counts concurrent loading signals so borders keep flashing until all finish", async () => {
    const unmountFirst = await mount(<SignalProbe active />);
    const unmountSecond = await mount(<SignalProbe active />);
    expect(document.documentElement.dataset.loadingCards).toBe("true");

    await unmountFirst();
    expect(document.documentElement.dataset.loadingCards).toBe("true");

    await unmountSecond();
    expect(document.documentElement.dataset.loadingCards).toBeUndefined();
  });

  it("does not activate when active is false", async () => {
    await mount(<SignalProbe active={false} />);
    expect(document.documentElement.dataset.loadingCards).toBeUndefined();
  });

  it("replaces the old light sweep CSS with the bright orange loading border flash", () => {
    const css = fs.readFileSync(path.resolve("src/styles/panga-ui.css"), "utf8");
    expect(css).not.toContain("panga-sweep");
    expect(css).not.toContain("sweep-on-mount");
    expect(css).not.toContain("--sweep-color");
    expect(css).toContain("@keyframes panga-loading-border-flash");
    expect(css).toContain("--loading-border-orange");
    expect(css).toContain('html[data-loading-cards="true"]');
  });
});

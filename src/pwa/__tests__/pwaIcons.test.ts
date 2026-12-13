import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe("PWA installed app icons", () => {
  it("provides crisp PNG logo icons for all manifest and iOS sizes and wires them cleanly", () => {
    const icon192Path = path.resolve("public/icons/icon-192.png");
    const icon512Path = path.resolve("public/icons/icon-512.png");
    const iconMaskablePath = path.resolve("public/icons/icon-512-maskable.png");
    const appleTouchPath = path.resolve("public/apple-touch-icon.png");

    expect(readPngDimensions(icon192Path)).toEqual({ width: 192, height: 192 });
    expect(readPngDimensions(icon512Path)).toEqual({ width: 512, height: 512 });
    expect(readPngDimensions(iconMaskablePath)).toEqual({ width: 512, height: 512 });
    expect(readPngDimensions(appleTouchPath)).toEqual({ width: 180, height: 180 });

    // Confirm generated from detailed logo PNGs rather than flat placeholder circles.
    expect(fs.statSync(icon192Path).size).toBeGreaterThan(10_000);
    expect(fs.statSync(icon512Path).size).toBeGreaterThan(50_000);
    expect(fs.statSync(iconMaskablePath).size).toBeGreaterThan(50_000);
    expect(fs.statSync(appleTouchPath).size).toBeGreaterThan(10_000);

    const html = fs.readFileSync(path.resolve("index.html"), "utf8");
    expect(html).toContain('<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png" />');
    expect(html).toContain('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />');

    const viteConfig = fs.readFileSync(path.resolve("vite.config.ts"), "utf8");
    expect(viteConfig).toContain('{ src: "icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" }');
    expect(viteConfig).toContain('{ src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }');
    expect(viteConfig).toContain('{ src: "icons/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" }');
  });
});

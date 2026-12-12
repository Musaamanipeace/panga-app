// Builds Chrome & Firefox Manifest V3 packages for Panga Wheel Typer.
// Outputs:
//   dist-extension/chrome/   (unpacked Chrome / Edge / Brave / Chromium extension)
//   dist-extension/firefox/  (unpacked Firefox extension)
//   public/extensions/panga-wheel-typer-chrome.zip
//   public/extensions/panga-wheel-typer-firefox.zip

import { build } from "esbuild";
import { zipSync } from "fflate";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

const POPUP_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Panga Wheel Typer</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      width: 300px;
      padding: 14px;
      font: 13px/1.4 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #fff;
      color: #111;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #141416; color: #f4f4f6; }
    }
    .hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
    .title { font-size: 15px; font-weight: 700; margin: 0; }
    .host { font-size: 11px; opacity: 0.72; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .primary {
      width: 100%;
      padding: 9px 12px;
      border: 0;
      border-radius: 10px;
      background: #111;
      color: #fff;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    .primary:disabled { opacity: 0.45; cursor: not-allowed; }
    @media (prefers-color-scheme: dark) {
      .primary { background: #f4f4f6; color: #111; }
    }
    .status { margin: 8px 0 12px; font-size: 12px; opacity: 0.8; }
    .section { border-top: 1px solid rgba(127,127,127,0.22); padding-top: 10px; margin-top: 10px; display: flex; flex-direction: column; gap: 8px; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .check { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 12.5px; }
    select {
      font: inherit;
      padding: 4px 8px;
      border-radius: 7px;
      border: 1px solid rgba(127,127,127,0.35);
      background: transparent;
      color: inherit;
    }
    .speed-row { display: flex; align-items: center; gap: 6px; }
    .speed-row input[type="range"] { flex: 1; accent-color: #111; }
    @media (prefers-color-scheme: dark) {
      .speed-row input[type="range"] { accent-color: #f4f4f6; }
    }
    .step {
      width: 26px;
      height: 26px;
      border-radius: 7px;
      border: 1px solid rgba(127,127,127,0.35);
      background: transparent;
      color: inherit;
      font: inherit;
      font-weight: 700;
      cursor: pointer;
    }
    .step:disabled { opacity: 0.4; cursor: not-allowed; }
    .speed-val { font-size: 11.5px; opacity: 0.8; font-variant-numeric: tabular-nums; }
    .kbd { font-size: 11px; opacity: 0.7; margin-top: 4px; }
  </style>
</head>
<body>
  <div class="hdr">
    <h1 class="title">Wheel Typer</h1>
    <span id="wt-ext-host" class="host"></span>
  </div>

  <button id="wt-ext-toggle" type="button" class="primary">Open Wheel on this page</button>
  <p id="wt-ext-status" class="status"></p>

  <div class="section">
    <label id="wt-ext-pause-row" class="check">
      <input id="wt-ext-pause" type="checkbox" />
      <span id="wt-ext-pause-label">Pause on this site</span>
    </label>
    <label class="check">
      <input id="wt-ext-float" type="checkbox" checked />
      <span>Show floating Wheel button on text boxes</span>
    </label>
  </div>

  <div class="section">
    <div class="row">
      <label for="wt-ext-lang">Suggestions</label>
      <select id="wt-ext-lang" aria-label="Suggestion language">
        <option value="en">English</option>
        <option value="sw">Kiswahili</option>
      </select>
    </div>

    <div class="row">
      <label for="wt-ext-speed">Wheel speed</label>
      <span id="wt-ext-speed-value" class="speed-val"></span>
    </div>
    <div class="speed-row">
      <button id="wt-ext-speed-down" type="button" class="step" aria-label="Slower wheel speed">−</button>
      <input id="wt-ext-speed" type="range" min="1" max="100" step="1" value="100" aria-label="Wheel speed" />
      <button id="wt-ext-speed-up" type="button" class="step" aria-label="Faster wheel speed">+</button>
    </div>
    <div class="kbd">Shortcut: Alt+Shift+W</div>
  </div>

  <script src="popup.js"></script>
</body>
</html>
`;

async function loadManifestBuilder() {
  const res = await build({
    entryPoints: [path.join(root, "src/wheel/extension/manifest.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
  });
  const code = res.outputFiles[0].text;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(code, "utf8").toString("base64")}`);
  return mod.buildExtensionManifest;
}

async function bundleScript(entryRel) {
  const res = await build({
    entryPoints: [path.join(root, entryRel)],
    bundle: true,
    write: false,
    format: "iife",
    target: ["chrome114", "firefox109"],
    minify: true,
    legalComments: "none",
  });
  return res.outputFiles[0].contents;
}

async function main() {
  const buildExtensionManifest = await loadManifestBuilder();

  const [contentJs, popupJs, backgroundJs] = await Promise.all([
    bundleScript("src/wheel/extension/content.ts"),
    bundleScript("src/wheel/extension/popup.ts"),
    bundleScript("src/wheel/extension/background.ts"),
  ]);

  const icon192 = fs.readFileSync(path.join(root, "public/icons/icon-192.png"));
  const icon512 = fs.readFileSync(path.join(root, "public/icons/icon-512.png"));
  const enJson = fs.readFileSync(path.join(root, "src/wheel/data/en.json"));
  const swJson = fs.readFileSync(path.join(root, "src/wheel/data/sw.json"));
  const popupHtmlBytes = Buffer.from(POPUP_HTML, "utf8");

  const publicExtDir = path.join(root, "public/extensions");
  fs.mkdirSync(publicExtDir, { recursive: true });

  for (const target of ["chrome", "firefox"]) {
    const manifest = buildExtensionManifest(target);
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    const files = {
      "manifest.json": manifestBytes,
      "background.js": backgroundJs,
      "content.js": contentJs,
      "popup.js": popupJs,
      "popup.html": popupHtmlBytes,
      "icons/icon-192.png": icon192,
      "icons/icon-512.png": icon512,
      "data/en.json": enJson,
      "data/sw.json": swJson,
    };

    const unpackedDir = path.join(root, "dist-extension", target);
    fs.rmSync(unpackedDir, { recursive: true, force: true });
    for (const [relPath, bytes] of Object.entries(files)) {
      const fullPath = path.join(unpackedDir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, bytes);
    }

    const zipped = zipSync(files, { level: 6 });
    const zipPath = path.join(publicExtDir, `panga-wheel-typer-${target}.zip`);
    fs.writeFileSync(zipPath, zipped);
    console.log(
      `[wheel-extension] Built ${target}: ${path.relative(root, zipPath)} (${(zipped.byteLength / 1024).toFixed(1)} KB)`,
    );
  }
}

main().catch((err) => {
  console.error("[wheel-extension] Build failed:", err);
  process.exit(1);
});

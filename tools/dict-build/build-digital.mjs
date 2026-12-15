// tools/dict-build/build-digital.mjs
// Builds the "digital-computing" pack from MDN Web Docs glossary markdown files
// (CC BY-SA 2.5+/CC0) and an optional FOLDOC plain-text dictionary file (GFDL).
//
// Usage:
//   node tools/dict-build/build-digital.mjs --mdn path/to/mdn-content/files/en-us/glossary [--foldoc path/to/foldoc.txt] --out dist-dicts

import fs from "node:fs";
import path from "node:path";
import { writeDictionaryPack } from "./lib/packWriter.mjs";

function parseArgs(argv) {
  const out = { mdnDir: "", foldocFile: "", outDir: "dist-dicts", version: "2026.1" };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--mdn") out.mdnDir = argv[++i] || "";
    else if (argv[i] === "--foldoc") out.foldocFile = argv[++i] || "";
    else if (argv[i] === "--out") out.outDir = argv[++i] || out.outDir;
    else if (argv[i] === "--version") out.version = argv[++i] || out.version;
  }
  return out;
}

function stripMarkdown(text) {
  return text
    .replace(/\{\{[^}]+\}\}/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function collectMdnGlossary(dir, out) {
  if (!dir || !fs.existsSync(dir)) return;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      collectMdnGlossary(full, out);
    } else if (item.name === "index.md") {
      const content = fs.readFileSync(full, "utf8");
      const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
      if (!fmMatch) continue;
      const titleMatch = fmMatch[1].match(/^title:\s*["']?(.+?)["']?\s*$/m);
      const title = titleMatch ? titleMatch[1].trim() : "";
      if (!title) continue;
      const paragraphs = fmMatch[2]
        .split(/\r?\n\r?\n/)
        .map((p) => stripMarkdown(p))
        .filter((p) => p.length > 20 && !p.startsWith("#"));
      if (paragraphs.length === 0) continue;
      out.push({
        h: title,
        p: "term",
        d: [paragraphs[0]],
        t: ["digital", "web", "mdn"],
      });
    }
  }
}

function collectFoldoc(filePath, out) {
  if (!filePath || !fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, "utf8");
  const blocks = raw.split(/\r?\n(?=\S)/);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const headword = (lines[0] || "").trim();
    if (!headword || headword.startsWith("#")) continue;
    const body = lines
      .slice(1)
      .map((l) => l.trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (body.length < 12) continue;
    out.push({
      h: headword,
      p: "term",
      d: [body.slice(0, 420)],
      t: ["digital", "computing", "foldoc"],
    });
  }
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.mdnDir && !args.foldocFile) {
    console.error(
      "Usage: node tools/dict-build/build-digital.mjs --mdn <mdn-glossary-dir> [--foldoc <foldoc.txt>] [--out dist-dicts]"
    );
    process.exit(1);
  }
  const entries = [];
  collectMdnGlossary(args.mdnDir, entries);
  collectFoldoc(args.foldocFile, entries);

  writeDictionaryPack({
    outDir: args.outDir,
    id: "digital-computing",
    version: args.version,
    title: "Digital & programming (MDN + FOLDOC)",
    domain: "digital",
    lang: "en",
    license: {
      name: "CC BY-SA 4.0 & GFDL",
      url: "https://creativecommons.org/licenses/by-sa/4.0/",
      attribution:
        "MDN Web Docs contributors (CC BY-SA 2.5+/CC0) and FOLDOC (GNU Free Documentation License)",
    },
    entries,
  });
}

main();

// tools/dict-build/build-mesh.mjs
// Builds the "medicine-biology" pack from NLM MeSH descriptor XML (desc2026.xml).
// Licence: U.S. National Library of Medicine (Public Domain / courtesy NLM).
//
// Usage:
//   node tools/dict-build/build-mesh.mjs --input path/to/desc2026.xml --out dist-dicts --version 2026

import fs from "node:fs";
import zlib from "node:zlib";
import { writeDictionaryPack } from "./lib/packWriter.mjs";

function parseArgs(argv) {
  const out = { input: "", outDir: "dist-dicts", version: "2026" };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--input") out.input = argv[++i] || "";
    else if (argv[i] === "--out") out.outDir = argv[++i] || out.outDir;
    else if (argv[i] === "--version") out.version = argv[++i] || out.version;
  }
  return out;
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.input || !fs.existsSync(args.input)) {
    console.error(
      "Usage: node tools/dict-build/build-mesh.mjs --input <desc2026.xml[.gz]> [--out dist-dicts] [--version 2026]"
    );
    process.exit(1);
  }

  const rawBuf = fs.readFileSync(args.input);
  const xml = (args.input.endsWith(".gz") ? zlib.gunzipSync(rawBuf) : rawBuf).toString("utf8");
  const entries = [];
  const recordRegex = /<DescriptorRecord\b[\s\S]*?<\/DescriptorRecord>/g;
  let match;
  while ((match = recordRegex.exec(xml)) !== null) {
    const rec = match[0];
    const nameMatch = rec.match(/<DescriptorName>\s*<String>([\s\S]*?)<\/String>\s*<\/DescriptorName>/);
    const scopeMatch = rec.match(/<ScopeNote>([\s\S]*?)<\/ScopeNote>/);
    if (!nameMatch || !scopeMatch) continue;

    const headword = decodeXmlEntities(nameMatch[1]);
    const scopeNote = decodeXmlEntities(scopeMatch[1]);
    if (!headword || !scopeNote) continue;

    const synonyms = [];
    const termRegex = /<Term\b[\s\S]*?<String>([\s\S]*?)<\/String>[\s\S]*?<\/Term>/g;
    let tMatch;
    while ((tMatch = termRegex.exec(rec)) !== null) {
      const term = decodeXmlEntities(tMatch[1]);
      if (term && term.toLowerCase() !== headword.toLowerCase()) {
        synonyms.push(term);
      }
    }

    entries.push({
      h: headword,
      p: "noun",
      d: [scopeNote],
      s: synonyms.slice(0, 8),
      t: ["medicine", "biology", "mesh"],
    });
  }

  writeDictionaryPack({
    outDir: args.outDir,
    id: "medicine-biology",
    version: args.version,
    title: "Medicine & biology (MeSH)",
    domain: "medicine",
    lang: "en",
    license: {
      name: "NLM Public Domain",
      url: "https://www.nlm.nih.gov/databases/download/terms_and_conditions.html",
      attribution: "Medical Subject Headings (MeSH), courtesy of the U.S. National Library of Medicine",
    },
    entries,
  });
}

main();

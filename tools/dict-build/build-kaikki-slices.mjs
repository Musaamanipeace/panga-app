// tools/dict-build/build-kaikki-slices.mjs
// Streams Kaikki.org Wiktionary JSONL (.jsonl or .jsonl.gz) dumps to emit domain packs:
//   - mathematics (English Wiktionary math topics)
//   - literature (English Wiktionary literary & rhetoric topics)
//   - kiswahili (Swahili Wiktionary dump)
// Supports building multiple slices in one streaming pass (e.g. --slice mathematics,literature).
// Licence: CC BY-SA 4.0 & GFDL
//
// Usage:
//   node tools/dict-build/build-kaikki-slices.mjs --slice mathematics,literature --input kaikki-en.jsonl.gz --out dist-dicts
//   node tools/dict-build/build-kaikki-slices.mjs --slice kiswahili --input kaikki-sw.jsonl.gz --out dist-dicts

import fs from "node:fs";
import readline from "node:readline";
import zlib from "node:zlib";
import { writeDictionaryPack } from "./lib/packWriter.mjs";

const SLICE_CONFIG = {
  mathematics: {
    id: "mathematics",
    title: "Mathematics (Wiktionary)",
    domain: "math",
    lang: "en",
    topics: new Set([
      "mathematics",
      "algebra",
      "geometry",
      "calculus",
      "statistics",
      "probability",
      "topology",
      "number-theory",
      "arithmetic",
      "trigonometry",
      "linear-algebra",
      "logic",
    ]),
  },
  literature: {
    id: "literature",
    title: "Literary terms (Wiktionary)",
    domain: "literature",
    lang: "en",
    topics: new Set([
      "literature",
      "poetry",
      "rhetoric",
      "narratology",
      "prosody",
      "literary-theory",
      "drama",
      "fiction",
      "stylistics",
    ]),
  },
  kiswahili: {
    id: "kiswahili",
    title: "Kiswahili (Wiktionary)",
    domain: "kiswahili",
    lang: "sw",
    topics: null, // All entries from Swahili dump
  },
};

function parseArgs(argv) {
  const out = { slice: "", input: "", outDir: "dist-dicts", version: "2026.1" };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--slice") out.slice = argv[++i] || "";
    else if (argv[i] === "--input") out.input = argv[++i] || "";
    else if (argv[i] === "--out") out.outDir = argv[++i] || out.outDir;
    else if (argv[i] === "--version") out.version = argv[++i] || out.version;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv);
  const sliceNames = args.slice
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const activeSlices = sliceNames.map((name) => SLICE_CONFIG[name]).filter(Boolean);

  if (activeSlices.length === 0 || activeSlices.length !== sliceNames.length || !args.input || !fs.existsSync(args.input)) {
    console.error(
      "Usage: node tools/dict-build/build-kaikki-slices.mjs --slice mathematics[,literature]|kiswahili --input <kaikki.jsonl[.gz]> [--out dist-dicts] [--version 2026.1]"
    );
    process.exit(1);
  }

  const buckets = new Map(activeSlices.map((cfg) => [cfg.id, []]));
  const rawStream = fs.createReadStream(args.input);
  const stream = args.input.endsWith(".gz") ? rawStream.pipe(zlib.createGunzip()) : rawStream;
  const rl = readline.createInterface({
    input: stream,
    crlfDelay: Infinity,
  });

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const word = typeof obj.word === "string" ? obj.word.trim() : "";
    if (!word || !Array.isArray(obj.senses)) continue;
    const pos = typeof obj.pos === "string" && obj.pos.trim() ? obj.pos.trim() : "term";

    for (const cfg of activeSlices) {
      const matchedGlosses = [];
      const matchedExamples = [];
      const matchedSynonyms = [];
      const matchedTopics = new Set();

      for (const sense of obj.senses) {
        const topics = Array.isArray(sense.topics)
          ? sense.topics.map((t) => String(t).toLowerCase())
          : [];
        const tags = Array.isArray(sense.tags)
          ? sense.tags.map((t) => String(t).toLowerCase())
          : [];
        const allLabels = [...topics, ...tags];
        if (cfg.topics && !allLabels.some((lbl) => cfg.topics.has(lbl))) continue;

        for (const lbl of allLabels) {
          if (!cfg.topics || cfg.topics.has(lbl)) matchedTopics.add(lbl);
        }

        if (Array.isArray(sense.glosses)) {
          for (const g of sense.glosses) {
            const clean = String(g).trim();
            if (clean) matchedGlosses.push(clean);
          }
        }
        if (Array.isArray(sense.examples)) {
          for (const ex of sense.examples) {
            const text = typeof ex === "string" ? ex : ex?.text;
            if (typeof text === "string" && text.trim()) matchedExamples.push(text.trim());
          }
        }
        if (Array.isArray(sense.synonyms)) {
          for (const syn of sense.synonyms) {
            const w = typeof syn === "string" ? syn : syn?.word;
            if (typeof w === "string" && w.trim()) matchedSynonyms.push(w.trim());
          }
        }
      }

      if (matchedGlosses.length === 0) continue;
      buckets.get(cfg.id).push({
        h: word,
        p: pos,
        d: matchedGlosses,
        x: matchedExamples,
        s: matchedSynonyms,
        t: [...matchedTopics],
      });
    }
  }

  for (const cfg of activeSlices) {
    writeDictionaryPack({
      outDir: args.outDir,
      id: cfg.id,
      version: args.version,
      title: cfg.title,
      domain: cfg.domain,
      lang: cfg.lang,
      license: {
        name: "CC BY-SA 4.0 & GFDL",
        url: "https://creativecommons.org/licenses/by-sa/4.0/",
        attribution: "Wiktionary contributors via Kaikki.org (CC BY-SA 4.0 & GFDL)",
      },
      entries: buckets.get(cfg.id) || [],
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

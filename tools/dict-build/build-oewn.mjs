// tools/dict-build/build-oewn.mjs
// Builds the English general pack ("oewn-en") from either:
//   - Official Open English WordNet WN-LMF XML (.xml or .xml.gz, e.g. english-wordnet-2025.xml.gz), OR
//   - Pre-normalized NDJSON (.ndjson)
// Licence: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)
//
// Usage:
//   node tools/dict-build/build-oewn.mjs --input english-wordnet-2025.xml.gz --out dist-dicts --version 2025

import fs from "node:fs";
import readline from "node:readline";
import zlib from "node:zlib";
import { writeDictionaryPack } from "./lib/packWriter.mjs";

const POS_MAP = {
  n: "noun",
  v: "verb",
  a: "adjective",
  s: "adjective",
  r: "adverb",
};

function parseArgs(argv) {
  const out = { input: "", outDir: "dist-dicts", version: "2025" };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--input") out.input = argv[++i] || "";
    else if (argv[i] === "--out") out.outDir = argv[++i] || out.outDir;
    else if (argv[i] === "--version") out.version = argv[++i] || out.version;
  }
  return out;
}

function decodeXml(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function parseWnLmfXml(xml) {
  const synsets = new Map();
  const synsetRe = /<Synset\b([^>]*)>([\s\S]*?)<\/Synset>/g;
  let m;
  while ((m = synsetRe.exec(xml)) !== null) {
    const idMatch = m[1].match(/\bid="([^"]+)"/);
    if (!idMatch) continue;
    const id = idMatch[1];
    const body = m[2];
    const defs = [];
    const defRe = /<Definition\b[^>]*>([\s\S]*?)<\/Definition>/g;
    let dm;
    while ((dm = defRe.exec(body)) !== null) {
      const text = decodeXml(dm[1]);
      if (text) defs.push(text);
    }
    if (defs.length === 0) continue;

    const examples = [];
    const exRe = /<Example\b[^>]*>([\s\S]*?)<\/Example>/g;
    let em;
    while ((em = exRe.exec(body)) !== null) {
      const text = decodeXml(em[1]);
      if (text) examples.push(text);
    }
    synsets.set(id, { defs, examples, lemmas: [] });
  }

  const lexicalEntries = [];
  const entryRe = /<LexicalEntry\b[^>]*>([\s\S]*?)<\/LexicalEntry>/g;
  while ((m = entryRe.exec(xml)) !== null) {
    const body = m[1];
    const lemmaMatch = body.match(/<Lemma\b([^>]*)\/?>/);
    if (!lemmaMatch) continue;
    const attrs = lemmaMatch[1];
    const wfMatch = attrs.match(/\bwrittenForm="([^"]+)"/);
    const posMatch = attrs.match(/\bpartOfSpeech="([^"]+)"/);
    if (!wfMatch) continue;
    const word = decodeXml(wfMatch[1]);
    const posCode = (posMatch ? posMatch[1] : "").toLowerCase();
    const pos = POS_MAP[posCode] || posCode || "term";

    const synsetIds = [];
    const senseRe = /<Sense\b[^>]*\bsynset="([^"]+)"/g;
    let sm;
    while ((sm = senseRe.exec(body)) !== null) {
      const sid = sm[1];
      synsetIds.push(sid);
      const syn = synsets.get(sid);
      if (syn && !syn.lemmas.includes(word)) {
        syn.lemmas.push(word);
      }
    }
    if (synsetIds.length > 0) {
      lexicalEntries.push({ word, pos, synsetIds });
    }
  }

  const entries = [];
  for (const le of lexicalEntries) {
    const defs = [];
    const examples = [];
    const synonyms = [];
    for (const sid of le.synsetIds) {
      const syn = synsets.get(sid);
      if (!syn) continue;
      for (const d of syn.defs) defs.push(d);
      for (const ex of syn.examples) examples.push(ex);
      for (const other of syn.lemmas) {
        if (other.toLowerCase() !== le.word.toLowerCase()) synonyms.push(other);
      }
    }
    if (defs.length === 0) continue;
    entries.push({
      h: le.word,
      p: le.pos,
      d: defs,
      x: examples,
      s: synonyms,
      t: ["general"],
    });
  }
  return entries;
}

async function parseNdjson(inputPath) {
  const entries = [];
  const rawStream = fs.createReadStream(inputPath);
  const stream = inputPath.endsWith(".gz") ? rawStream.pipe(zlib.createGunzip()) : rawStream;
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const headword = obj.h || obj.word || obj.lemma;
    const glosses = Array.isArray(obj.d)
      ? obj.d
      : Array.isArray(obj.glosses)
        ? obj.glosses
        : typeof obj.definition === "string"
          ? [obj.definition]
          : [];
    if (!headword || glosses.length === 0) continue;
    entries.push({
      h: headword,
      p: obj.p || obj.pos || "term",
      d: glosses,
      x: Array.isArray(obj.x) ? obj.x : Array.isArray(obj.examples) ? obj.examples : [],
      s: Array.isArray(obj.s) ? obj.s : Array.isArray(obj.synonyms) ? obj.synonyms : [],
      t: Array.isArray(obj.t) ? obj.t : ["general"],
    });
  }
  return entries;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.input || !fs.existsSync(args.input)) {
    console.error(
      "Usage: node tools/dict-build/build-oewn.mjs --input <english-wordnet.xml.gz|oewn.ndjson> [--out dist-dicts] [--version 2025]"
    );
    process.exit(1);
  }

  let entries;
  if (args.input.endsWith(".xml") || args.input.endsWith(".xml.gz")) {
    const rawBuf = fs.readFileSync(args.input);
    const xml = (args.input.endsWith(".gz") ? zlib.gunzipSync(rawBuf) : rawBuf).toString("utf8");
    entries = parseWnLmfXml(xml);
  } else {
    entries = await parseNdjson(args.input);
  }

  writeDictionaryPack({
    outDir: args.outDir,
    id: "oewn-en",
    version: args.version,
    title: "English (Open English WordNet)",
    domain: "language",
    lang: "en",
    license: {
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Open English WordNet contributors (CC BY 4.0)",
    },
    entries,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

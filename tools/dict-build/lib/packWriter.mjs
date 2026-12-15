// tools/dict-build/lib/packWriter.mjs
// Shared zero-dependency builder that deduplicates entries, splits them into
// ~1.5 MB uncompressed NDJSON chunks, gzips each chunk, computes SHA-256 digests,
// and writes <outDir>/<packId>/manifest.json plus <outDir>/catalog.json.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";

const DEFAULT_MAX_CHUNK_BYTES = 1_500_000;

export function normalizeKey(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, "")
    .replace(/\s+/g, " ");
}

/**
 * Writes a verified, chunked offline dictionary pack and updates catalog.json.
 * @param {object} opts
 * @param {string} opts.outDir
 * @param {string} opts.id
 * @param {string} opts.version
 * @param {string} opts.title
 * @param {"language"|"digital"|"medicine"|"math"|"kiswahili"|"literature"} opts.domain
 * @param {string} opts.lang
 * @param {{ name: string, url: string, attribution: string }} opts.license
 * @param {Array<{ h: string, p?: string, d: string[], x?: string[], s?: string[], t?: string[] }>} opts.entries
 * @param {number} [opts.maxChunkBytes]
 */
export function writeDictionaryPack(opts) {
  const maxChunkBytes = opts.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES;
  const packDir = path.join(opts.outDir, opts.id);
  fs.mkdirSync(packDir, { recursive: true });

  // Deduplicate by normalized key + pos, merging glosses, examples, synonyms, tags
  const merged = new Map();
  for (const raw of opts.entries) {
    const h = String(raw?.h ?? "").trim();
    if (!h) continue;
    const key = normalizeKey(h);
    if (!key) continue;
    const p = String(raw?.p ?? "term").trim() || "term";
    const d = Array.isArray(raw?.d) ? raw.d.map((s) => String(s).trim()).filter(Boolean) : [];
    if (d.length === 0) continue;
    const x = Array.isArray(raw?.x) ? raw.x.map((s) => String(s).trim()).filter(Boolean) : [];
    const s = Array.isArray(raw?.s) ? raw.s.map((v) => String(v).trim()).filter(Boolean) : [];
    const t = Array.isArray(raw?.t) ? raw.t.map((v) => String(v).trim()).filter(Boolean) : [];

    const dedupeKey = `${key}::${p}`;
    const prev = merged.get(dedupeKey);
    if (!prev) {
      merged.set(dedupeKey, {
        h,
        p,
        d: [...new Set(d)].slice(0, 6),
        ...(x.length ? { x: [...new Set(x)].slice(0, 3) } : {}),
        ...(s.length ? { s: [...new Set(s)].slice(0, 10) } : {}),
        ...(t.length ? { t: [...new Set(t)].slice(0, 6) } : {}),
      });
    } else {
      prev.d = [...new Set([...prev.d, ...d])].slice(0, 6);
      if (x.length) prev.x = [...new Set([...(prev.x || []), ...x])].slice(0, 3);
      if (s.length) prev.s = [...new Set([...(prev.s || []), ...s])].slice(0, 10);
      if (t.length) prev.t = [...new Set([...(prev.t || []), ...t])].slice(0, 6);
    }
  }

  const ordered = [...merged.values()].sort((a, b) => a.h.localeCompare(b.h));

  // Remove old chunks if rebuilding
  for (const existing of fs.readdirSync(packDir)) {
    if (existing.endsWith(".ndjson.gz")) {
      fs.unlinkSync(path.join(packDir, existing));
    }
  }

  const chunks = [];
  let currentLines = [];
  let currentBytes = 0;
  let totalCompressedBytes = 0;
  let totalUncompressedBytes = 0;

  const flushChunk = () => {
    if (currentLines.length === 0) return;
    const idx = String(chunks.length).padStart(3, "0");
    const fileName = `chunk-${idx}.ndjson.gz`;
    const ndjson = `${currentLines.join("\n")}\n`;
    const uncompressedBuf = Buffer.from(ndjson, "utf8");
    const gzipped = zlib.gzipSync(uncompressedBuf, { level: 9 });
    const sha256 = crypto.createHash("sha256").update(gzipped).digest("hex");

    fs.writeFileSync(path.join(packDir, fileName), gzipped);
    totalCompressedBytes += gzipped.byteLength;
    totalUncompressedBytes += uncompressedBuf.byteLength;
    chunks.push({
      file: `${opts.id}/${fileName}`,
      bytes: gzipped.byteLength,
      sha256,
    });
    currentLines = [];
    currentBytes = 0;
  };

  for (const entry of ordered) {
    const line = JSON.stringify(entry);
    const lineBytes = Buffer.byteLength(line, "utf8") + 1;
    if (currentLines.length > 0 && currentBytes + lineBytes > maxChunkBytes) {
      flushChunk();
    }
    currentLines.push(line);
    currentBytes += lineBytes;
  }
  flushChunk();

  const manifest = {
    id: opts.id,
    version: opts.version,
    title: opts.title,
    domain: opts.domain,
    lang: opts.lang,
    entries: ordered.length,
    bytes: totalCompressedBytes,
    installedBytes: Math.round(totalUncompressedBytes * 1.4),
    license: opts.license,
    chunks,
  };

  fs.writeFileSync(
    path.join(packDir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8"
  );

  // Merge into top-level catalog.json
  const catalogPath = path.join(opts.outDir, "catalog.json");
  let catalog = { updatedAt: new Date().toISOString(), packs: [] };
  if (fs.existsSync(catalogPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
      if (Array.isArray(prev.packs)) {
        catalog.packs = prev.packs.filter((p) => p.id !== manifest.id);
      }
    } catch {
      // Rewrite cleanly
    }
  }
  catalog.updatedAt = new Date().toISOString();
  catalog.packs.push(manifest);
  fs.writeFileSync(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");

  console.log(
    `[dict-build] ${manifest.id} v${manifest.version}: ${manifest.entries} entries, ` +
      `${chunks.length} chunk(s), ${(totalCompressedBytes / 1024 / 1024).toFixed(2)} MB gzipped`
  );
  return manifest;
}

// src/dict/installerCore.ts
// Shared chunk verification (SHA-256), gzip decompression, NDJSON parsing, and
// batched IndexedDB writes used by both installer.worker.ts and main-thread fallback.

import { gunzipSync } from "fflate";
import { normalizeDictWord } from "../data/pangaAppsLexicon";
import { dictDb } from "./PangaDictDB";
import type { DictEntryRow, RawDictNdjsonEntry } from "./packTypes";

export const DICT_WRITE_BATCH_SIZE = 2500;

export class ChunkIntegrityError extends Error {
  readonly expected: string;
  readonly actual: string;

  constructor(chunkFile: string, expected: string, actual: string) {
    super(`Integrity check failed for ${chunkFile} (SHA-256 mismatch).`);
    this.name = "ChunkIntegrityError";
    this.expected = expected;
    this.actual = actual;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Computes lowercase SHA-256 hex digest using Web Crypto SubtleCrypto.
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto SubtleCrypto is not available to verify dictionary pack integrity.");
  }
  const digest = await subtle.digest("SHA-256", copy.buffer);
  return bytesToHex(new Uint8Array(digest));
}

function isGzipMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * Decompresses gzip bytes using native DecompressionStream when available,
 * falling back cleanly to fflate.gunzipSync.
 */
export async function decompressGzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (!isGzipMagic(bytes)) {
    return bytes;
  }
  if (typeof DecompressionStream !== "undefined") {
    try {
      const ds = new DecompressionStream("gzip");
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const writePromise = writer.write(copy).then(() => writer.close());
      const reader = ds.readable.getReader();
      const parts: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          parts.push(value);
          total += value.byteLength;
        }
      }
      await writePromise;
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const p of parts) {
        merged.set(p, offset);
        offset += p.byteLength;
      }
      return merged;
    } catch {
      // Fall through to fflate
    }
  }
  return gunzipSync(bytes);
}

/**
 * Parses NDJSON text into normalized DictEntryRow objects ready for Dexie bulkPut.
 */
export function parseNdjsonToEntries(ndjsonText: string, targetPackId: string): DictEntryRow[] {
  const lines = ndjsonText.split(/\r?\n/);
  const rows: DictEntryRow[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: RawDictNdjsonEntry;
    try {
      parsed = JSON.parse(line) as RawDictNdjsonEntry;
    } catch {
      continue;
    }
    const headword = typeof parsed.h === "string" ? parsed.h.trim() : "";
    if (!headword) continue;
    const key = normalizeDictWord(headword);
    if (!key) continue;
    const glosses = Array.isArray(parsed.d)
      ? parsed.d.map((g) => String(g).trim()).filter(Boolean)
      : [];
    if (glosses.length === 0) continue;

    rows.push({
      packId: targetPackId,
      key,
      headword,
      pos: typeof parsed.p === "string" && parsed.p.trim() ? parsed.p.trim() : "term",
      glosses,
      examples: Array.isArray(parsed.x)
        ? parsed.x.map((v) => String(v).trim()).filter(Boolean)
        : [],
      synonyms: Array.isArray(parsed.s)
        ? parsed.s.map((v) => String(v).trim()).filter(Boolean)
        : [],
      tags: Array.isArray(parsed.t)
        ? parsed.t.map((v) => String(v).trim()).filter(Boolean)
        : [],
    });
  }

  return rows;
}

/**
 * Verifies a single downloaded chunk's SHA-256, decompresses if gzipped,
 * parses NDJSON lines, and writes rows to PangaDictDB in bounded transactions.
 */
export async function verifyAndWriteChunk(params: {
  chunkFile: string;
  expectedSha256: string;
  rawBytes: Uint8Array;
  targetPackId: string;
  batchSize?: number;
}): Promise<{ entriesWritten: number; uncompressedBytes: number }> {
  const actualSha = await sha256Hex(params.rawBytes);
  const expectedNorm = params.expectedSha256.trim().toLowerCase();
  if (!expectedNorm || actualSha !== expectedNorm) {
    throw new ChunkIntegrityError(params.chunkFile, expectedNorm, actualSha);
  }

  const decompressed = await decompressGzipBytes(params.rawBytes);
  const text = new TextDecoder("utf-8").decode(decompressed);
  const rows = parseNdjsonToEntries(text, params.targetPackId);

  if (!dictDb.isOpen()) await dictDb.open();
  const batchSize = params.batchSize ?? DICT_WRITE_BATCH_SIZE;
  for (let i = 0; i < rows.length; i += batchSize) {
    const slice = rows.slice(i, i + batchSize);
    await dictDb.entries.bulkPut(slice);
  }

  return {
    entriesWritten: rows.length,
    uncompressedBytes: decompressed.byteLength,
  };
}

/**
 * Promotes entries written under a stagingPackId to the final packId in batches.
 */
export async function promoteStagingEntries(
  stagingPackId: string,
  finalPackId: string,
  batchSize = DICT_WRITE_BATCH_SIZE
): Promise<void> {
  if (!dictDb.isOpen()) await dictDb.open();
  for (;;) {
    const batch = await dictDb.entries
      .where("packId")
      .equals(stagingPackId)
      .limit(batchSize)
      .toArray();
    if (batch.length === 0) break;
    const promoted: DictEntryRow[] = batch.map((row) => ({
      packId: finalPackId,
      key: row.key,
      headword: row.headword,
      pos: row.pos,
      glosses: row.glosses,
      examples: row.examples,
      synonyms: row.synonyms,
      tags: row.tags,
    }));
    const oldKeys = batch
      .map((row) => row.id)
      .filter((id): id is number => typeof id === "number");
    await dictDb.transaction("rw", dictDb.entries, async () => {
      await dictDb.entries.bulkPut(promoted);
      if (oldKeys.length > 0) {
        await dictDb.entries.bulkDelete(oldKeys);
      }
    });
    if (batch.length < batchSize) break;
  }
}

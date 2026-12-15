// src/dict/PangaDictDB.ts
// Dedicated, device-only IndexedDB for downloadable offline dictionary packs.
// Kept strictly separate from workspace/account snapshots so JSON backups and
// Google Drive sync never carry multi-megabyte dictionary packs.

import Dexie, { type Table } from "dexie";
import { candidateStems, normalizeDictWord } from "../data/pangaAppsLexicon";
import type {
  DictDomain,
  DictEntryRow,
  DictPackLookupHit,
  DictPrefs,
  InstalledDictPack,
} from "./packTypes";

export const DICT_INSTALLED_IDS_KEY = "panga_dict_installed_packs_v1";
export const DICT_PREFS_KEY = "panga_dict_prefs_v1";

const DOMAIN_PRIORITY: Record<DictDomain, number> = {
  language: 0,
  digital: 1,
  medicine: 2,
  math: 3,
  kiswahili: 4,
  literature: 5,
};

export class PangaDictDB extends Dexie {
  packs!: Table<InstalledDictPack, string>;
  entries!: Table<DictEntryRow, number>;

  constructor() {
    super("PangaDictDB");
    this.version(1).stores({
      packs: "id, domain, status",
      entries: "++id, key, [packId+key], packId",
    });
  }
}

export const dictDb = new PangaDictDB();

function readStorage(key: string): string | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota errors in restricted modes
  }
}

/**
 * Fast synchronous list of ready pack IDs stored locally on this device.
 * Lets lookup paths skip opening PangaDictDB completely when no packs are installed.
 */
export function getInstalledPackIds(): string[] {
  const raw = readStorage(DICT_INSTALLED_IDS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && id.trim().length > 0);
  } catch {
    return [];
  }
}

export function setInstalledPackIds(ids: string[]): void {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  writeStorage(DICT_INSTALLED_IDS_KEY, unique.length > 0 ? JSON.stringify(unique) : null);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-dict-updated"));
  }
}

export async function syncInstalledPackIdsFromDb(): Promise<string[]> {
  if (!dictDb.isOpen()) await dictDb.open();
  const readyPacks = await dictDb.packs.where("status").equals("ready").toArray();
  const ids = readyPacks.map((p) => p.id);
  setInstalledPackIds(ids);
  return ids;
}

export const DEFAULT_DICT_CATALOG_BASE_URL =
  "https://raw.githubusercontent.com/Musaamanipeace/panga-app/dict-packs";

export function getDictPrefs(): DictPrefs {
  const envBase =
    typeof import.meta !== "undefined" &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_DICT_PACKS_BASE_URL
      ? String(
          (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_DICT_PACKS_BASE_URL ?? ""
        ).trim()
      : "";
  const defaults: DictPrefs = {
    wifiOnly: true,
    useForSpelling: false,
    catalogBaseUrl: envBase || DEFAULT_DICT_CATALOG_BASE_URL,
  };
  const raw = readStorage(DICT_PREFS_KEY);
  if (!raw) return defaults;
  try {
    const parsed = JSON.parse(raw) as Partial<DictPrefs>;
    return {
      wifiOnly: typeof parsed.wifiOnly === "boolean" ? parsed.wifiOnly : defaults.wifiOnly,
      useForSpelling:
        typeof parsed.useForSpelling === "boolean" ? parsed.useForSpelling : defaults.useForSpelling,
      catalogBaseUrl:
        typeof parsed.catalogBaseUrl === "string" && parsed.catalogBaseUrl.trim()
          ? parsed.catalogBaseUrl.trim()
          : defaults.catalogBaseUrl,
    };
  } catch {
    return defaults;
  }
}

export function setDictPrefs(patch: Partial<DictPrefs>): DictPrefs {
  const next: DictPrefs = {
    ...getDictPrefs(),
    ...patch,
    catalogBaseUrl:
      patch.catalogBaseUrl !== undefined ? patch.catalogBaseUrl.trim() : getDictPrefs().catalogBaseUrl,
  };
  writeStorage(DICT_PREFS_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-dict-updated"));
  }
  return next;
}

export async function listInstalledPacks(): Promise<InstalledDictPack[]> {
  if (!dictDb.isOpen()) await dictDb.open();
  return dictDb.packs.toArray();
}

function rowToHit(row: DictEntryRow, pack: InstalledDictPack): DictPackLookupHit {
  const glosses = Array.isArray(row.glosses) ? row.glosses.filter(Boolean) : [];
  const meaning = glosses.length > 0 ? glosses.join("; ") : "";
  return {
    word: row.headword,
    wordKey: row.key,
    partOfSpeech: row.pos || "term",
    meaning,
    glosses,
    examples: Array.isArray(row.examples) ? row.examples : [],
    synonyms: Array.isArray(row.synonyms) ? row.synonyms : [],
    tags: Array.isArray(row.tags) ? row.tags : [],
    packId: pack.id,
    packTitle: pack.title,
    packDomain: pack.domain,
    packVersion: pack.version,
  };
}

/**
 * Exact + stemmed indexed lookup across ready offline dictionary packs.
 * Never performs a full table scan.
 */
export async function lookupExactInPacks(
  rawWord: string,
  options?: { domain?: DictDomain | "all" }
): Promise<DictPackLookupHit | null> {
  const key = normalizeDictWord(rawWord);
  if (!key) return null;
  if (!dictDb.isOpen()) await dictDb.open();

  const readyPacks = await dictDb.packs.where("status").equals("ready").toArray();
  const domain = options?.domain && options.domain !== "all" ? options.domain : null;
  const packMap = new Map<string, InstalledDictPack>();
  for (const p of readyPacks) {
    if (domain && p.domain !== domain) continue;
    packMap.set(p.id, p);
  }
  if (packMap.size === 0) return null;

  const stems = candidateStems(key);
  const rows = await dictDb.entries.where("key").anyOf(stems).toArray();
  if (rows.length === 0) return null;

  const stemRank = new Map<string, number>();
  stems.forEach((s, idx) => stemRank.set(s, idx));

  const valid = rows
    .filter((r) => packMap.has(r.packId) && Array.isArray(r.glosses) && r.glosses.length > 0)
    .sort((a, b) => {
      const ra = stemRank.get(a.key) ?? 99;
      const rb = stemRank.get(b.key) ?? 99;
      if (ra !== rb) return ra - rb;
      const pa = packMap.get(a.packId)!;
      const pb = packMap.get(b.packId)!;
      return (DOMAIN_PRIORITY[pa.domain] ?? 99) - (DOMAIN_PRIORITY[pb.domain] ?? 99);
    });

  if (valid.length === 0) return null;
  const best = valid[0];
  return rowToHit(best, packMap.get(best.packId)!);
}

/**
 * Indexed prefix search across ready offline dictionary packs (strictly capped).
 */
export async function searchPrefixInPacks(
  rawQuery: string,
  limit = 16,
  options?: { domain?: DictDomain | "all" }
): Promise<DictPackLookupHit[]> {
  const q = normalizeDictWord(rawQuery);
  if (!dictDb.isOpen()) await dictDb.open();

  const readyPacks = await dictDb.packs.where("status").equals("ready").toArray();
  const domain = options?.domain && options.domain !== "all" ? options.domain : null;
  const packMap = new Map<string, InstalledDictPack>();
  for (const p of readyPacks) {
    if (domain && p.domain !== domain) continue;
    packMap.set(p.id, p);
  }
  if (packMap.size === 0) return [];

  const fetchCap = Math.max(limit * 4, 48);
  let candidates: DictEntryRow[];
  if (!q) {
    candidates = await dictDb.entries.limit(fetchCap).toArray();
  } else {
    const stems = candidateStems(q);
    const [exactRows, prefixRows] = await Promise.all([
      dictDb.entries.where("key").anyOf(stems).toArray(),
      dictDb.entries.where("key").startsWith(q).limit(fetchCap).toArray(),
    ]);
    candidates = [...exactRows, ...prefixRows];
  }

  const seen = new Set<string>();
  const hits: DictPackLookupHit[] = [];

  for (const row of candidates) {
    const pack = packMap.get(row.packId);
    if (!pack) continue;
    if (!Array.isArray(row.glosses) || row.glosses.length === 0) continue;
    const dedupeKey = `${row.packId}::${row.key}::${row.pos}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    hits.push(rowToHit(row, pack));
  }

  hits.sort((a, b) => {
    if (q) {
      const aExact = a.wordKey === q ? 0 : a.wordKey.startsWith(q) ? 1 : 2;
      const bExact = b.wordKey === q ? 0 : b.wordKey.startsWith(q) ? 1 : 2;
      if (aExact !== bExact) return aExact - bExact;
    }
    const domDiff = (DOMAIN_PRIORITY[a.packDomain] ?? 99) - (DOMAIN_PRIORITY[b.packDomain] ?? 99);
    if (domDiff !== 0) return domDiff;
    return a.word.localeCompare(b.word);
  });

  return hits.slice(0, limit);
}

/**
 * Deletes entries for a single packId in bounded batches so the UI stays responsive.
 */
export async function deletePackEntriesBatched(
  packId: string,
  batchSize = 2000
): Promise<number> {
  if (!dictDb.isOpen()) await dictDb.open();
  let totalDeleted = 0;
  for (;;) {
    const keys = await dictDb.entries
      .where("packId")
      .equals(packId)
      .limit(batchSize)
      .primaryKeys();
    if (keys.length === 0) break;
    await dictDb.entries.bulkDelete(keys);
    totalDeleted += keys.length;
    if (keys.length < batchSize) break;
  }
  return totalDeleted;
}

/**
 * Removes a single pack and all of its entries (plus any staged entries) cleanly.
 */
export async function removePackFromDb(packId: string): Promise<void> {
  if (!dictDb.isOpen()) await dictDb.open();
  const existing = await dictDb.packs.get(packId);
  await deletePackEntriesBatched(packId);
  if (existing?.stagingId) {
    await deletePackEntriesBatched(existing.stagingId);
  }
  await dictDb.packs.delete(packId);
  await syncInstalledPackIdsFromDb();
}

// src/dict/packTypes.ts
// Shared types and metadata for downloadable offline dictionary packs.

export type DictDomain =
  | "language"
  | "digital"
  | "medicine"
  | "math"
  | "kiswahili"
  | "literature";

export const DICT_DOMAINS: ReadonlyArray<{
  id: DictDomain;
  label: string;
  shortLabel: string;
}> = [
  { id: "language", label: "Language", shortLabel: "Language" },
  { id: "digital", label: "Digital & computing", shortLabel: "Digital" },
  { id: "medicine", label: "Medicine & biology", shortLabel: "Medicine" },
  { id: "math", label: "Mathematics", shortLabel: "Math" },
  { id: "kiswahili", label: "Kiswahili", shortLabel: "Kiswahili" },
  { id: "literature", label: "Literary terms", shortLabel: "Literature" },
];

export const DICT_DOMAIN_LABEL: Record<DictDomain, string> = {
  language: "Language",
  digital: "Digital",
  medicine: "Medicine",
  math: "Math",
  kiswahili: "Kiswahili",
  literature: "Literature",
};

export interface DictPackLicense {
  name: string;
  url: string;
  attribution: string;
}

export interface DictPackChunk {
  file: string;
  bytes: number;
  sha256: string;
}

export interface DictPackManifest {
  id: string;
  version: string;
  title: string;
  domain: DictDomain;
  lang: string;
  entries: number;
  bytes: number;
  installedBytes?: number;
  license: DictPackLicense;
  chunks: DictPackChunk[];
  /** Optional base URL overriding the catalog base when resolving chunk paths. */
  baseUrl?: string;
}

export interface DictCatalogManifest {
  updatedAt: string;
  packs: DictPackManifest[];
}

export type DictPackStatus = "downloading" | "paused" | "ready" | "error";

export interface InstalledDictPack {
  id: string;
  version: string;
  title: string;
  domain: DictDomain;
  lang: string;
  license: DictPackLicense;
  entries: number;
  bytes: number;
  installedBytes: number;
  status: DictPackStatus;
  chunksDone: number;
  chunksTotal: number;
  updatedAt: number;
  error?: string;
  /** When updating an installed pack, tracks the staging packId until swap completes. */
  stagingId?: string;
}

export interface DictEntryRow {
  id?: number;
  packId: string;
  key: string;
  headword: string;
  pos: string;
  glosses: string[];
  examples: string[];
  synonyms: string[];
  tags: string[];
}

/** Compact on-wire NDJSON line format produced by tools/dict-build/*. */
export interface RawDictNdjsonEntry {
  h: string;
  p?: string;
  d: string[];
  x?: string[];
  s?: string[];
  t?: string[];
}

export interface DictPackLookupHit {
  word: string;
  wordKey: string;
  partOfSpeech: string;
  meaning: string;
  glosses: string[];
  examples: string[];
  synonyms: string[];
  tags: string[];
  packId: string;
  packTitle: string;
  packDomain: DictDomain;
  packVersion: string;
}

export interface DictPrefs {
  wifiOnly: boolean;
  useForSpelling: boolean;
  catalogBaseUrl: string;
}

/**
 * Planned Hugging Face pack catalogue metadata in the user's priority order.
 * Chunks and byte counts remain empty until a built catalog.json is loaded from
 * the configured Hugging Face dataset repository.
 */
export const DEFAULT_PACK_CATALOG: ReadonlyArray<DictPackManifest> = [
  {
    id: "oewn-en",
    version: "2024",
    title: "English (Open English WordNet)",
    domain: "language",
    lang: "en",
    entries: 0,
    bytes: 0,
    installedBytes: 0,
    license: {
      name: "CC BY 4.0",
      url: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Open English WordNet contributors (CC BY 4.0)",
    },
    chunks: [],
  },
  {
    id: "digital-computing",
    version: "2026.1",
    title: "Digital & programming (MDN + FOLDOC + Wiktionary)",
    domain: "digital",
    lang: "en",
    entries: 0,
    bytes: 0,
    installedBytes: 0,
    license: {
      name: "CC BY-SA 4.0 & GFDL",
      url: "https://creativecommons.org/licenses/by-sa/4.0/",
      attribution:
        "MDN Web Docs contributors (CC BY-SA 2.5+/CC0), FOLDOC (GFDL), and Wiktionary contributors (CC BY-SA 4.0 & GFDL)",
    },
    chunks: [],
  },
  {
    id: "medicine-biology",
    version: "2026",
    title: "Medicine & biology (MeSH + Wiktionary)",
    domain: "medicine",
    lang: "en",
    entries: 0,
    bytes: 0,
    installedBytes: 0,
    license: {
      name: "NLM Public Domain & CC BY-SA 4.0",
      url: "https://www.nlm.nih.gov/databases/download/terms_and_conditions.html",
      attribution:
        "U.S. National Library of Medicine (MeSH, public domain; courtesy NLM) and Wiktionary contributors (CC BY-SA 4.0)",
    },
    chunks: [],
  },
  {
    id: "mathematics",
    version: "2026.1",
    title: "Mathematics (Wiktionary)",
    domain: "math",
    lang: "en",
    entries: 0,
    bytes: 0,
    installedBytes: 0,
    license: {
      name: "CC BY-SA 4.0 & GFDL",
      url: "https://creativecommons.org/licenses/by-sa/4.0/",
      attribution: "Wiktionary contributors via Kaikki.org (CC BY-SA 4.0 & GFDL)",
    },
    chunks: [],
  },
  {
    id: "kiswahili",
    version: "2026.1",
    title: "Kiswahili (Wiktionary)",
    domain: "kiswahili",
    lang: "sw",
    entries: 0,
    bytes: 0,
    installedBytes: 0,
    license: {
      name: "CC BY-SA 4.0 & GFDL",
      url: "https://creativecommons.org/licenses/by-sa/4.0/",
      attribution: "Wiktionary contributors via Kaikki.org (CC BY-SA 4.0 & GFDL)",
    },
    chunks: [],
  },
  {
    id: "literature",
    version: "2026.1",
    title: "Literary terms (Wiktionary)",
    domain: "literature",
    lang: "en",
    entries: 0,
    bytes: 0,
    installedBytes: 0,
    license: {
      name: "CC BY-SA 4.0 & GFDL",
      url: "https://creativecommons.org/licenses/by-sa/4.0/",
      attribution: "Wiktionary contributors via Kaikki.org (CC BY-SA 4.0 & GFDL)",
    },
    chunks: [],
  },
];

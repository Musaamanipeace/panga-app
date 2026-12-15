# Offline Dictionary Pack Build Pipeline (`tools/dict-build`)

Reproducible Node.js (ESM, zero npm dependencies) scripts that compile openly licensed dictionary datasets into chunked, SHA-256 verified `.ndjson.gz` packs for Panga's **Offline dictionaries** manager.

## 1. Easiest setup: 1-click GitHub Actions build (no keys or Hugging Face needed)

Panga defaults automatically to this repository's public `dict-packs` branch:
`https://raw.githubusercontent.com/Musaamanipeace/panga-app/dict-packs`

1. In GitHub, open **Actions → Build Offline Dictionary Packs**.
2. Click **Run workflow**.
3. The workflow automatically downloads all 6 open-source datasets below, builds verified ~1.5 MB `.ndjson.gz` chunks + `catalog.json`, and publishes them to the orphan `dict-packs` branch (without touching `main` or Vercel builds).
4. In Panga, open **Vocabulary → Get offline dictionaries** (or **Settings → Offline dictionaries**) and tap **Download** on any pack. No env vars or API keys are required.

## 2. Pack priority order & sources

| Priority | Pack ID | Source | Licence |
|---|---|---|---|
| 1 | `oewn-en` | Open English WordNet (`en-word.net`) | CC BY 4.0 |
| 2 | `digital-computing` | MDN Web Docs glossary (`mdn/content`) + FOLDOC (`foldoc.org`) | CC BY-SA 2.5+/CC0 & GFDL |
| 3 | `medicine-biology` | U.S. NLM MeSH Descriptor XML (`desc2026.xml`) | NLM Public Domain |
| 4 | `mathematics` | English Wiktionary via `kaikki.org` (math topics) | CC BY-SA 4.0 & GFDL |
| 5 | `kiswahili` | Swahili Wiktionary via `kaikki.org` | CC BY-SA 4.0 & GFDL |
| 6 | `literature` | English Wiktionary via `kaikki.org` (literature/rhetoric topics) | CC BY-SA 4.0 & GFDL |

## 3. Running builders locally (optional)

```bash
# 1. English general (Open English WordNet .xml.gz or .ndjson)
node tools/dict-build/build-oewn.mjs --input /path/to/english-wordnet-2025.xml.gz --out dist-dicts --version 2025

# 2. Digital & computing (MDN + FOLDOC)
node tools/dict-build/build-digital.mjs --mdn /path/to/mdn-content/files/en-us/glossary --foldoc /path/to/foldoc.txt --out dist-dicts

# 3. Medicine & biology (MeSH .xml or .xml.gz)
node tools/dict-build/build-mesh.mjs --input /path/to/desc2026.xml --out dist-dicts --version 2026

# 4–6. Mathematics, Kiswahili, Literature (Kaikki.org Wiktionary .jsonl or .jsonl.gz)
node tools/dict-build/build-kaikki-slices.mjs --slice mathematics,literature --input /path/to/kaikki-en.jsonl.gz --out dist-dicts
node tools/dict-build/build-kaikki-slices.mjs --slice kiswahili --input /path/to/kaikki-sw.jsonl.gz --out dist-dicts
```

Each script writes:
- `dist-dicts/<packId>/chunk-000.ndjson.gz` (and subsequent ~1.5 MB chunks)
- `dist-dicts/<packId>/manifest.json` (with exact byte counts, SHA-256 digests, and licence metadata)
- `dist-dicts/catalog.json` (merged index read by Panga)

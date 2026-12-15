# Panga app: implementation plan for instant tasks, offline dictionaries and selective sync

Dec 15, 2026 @panga

## Summary

Build the three features in six phases: instant tasks first (it reuses code Panga already has), the dictionary engine second, and selective sync last because it is the riskiest change to your data.

- **Instant tasks.** A ⚡ button (header, Orb and a keyboard shortcut) opens a sheet where you type or dictate one or many tasks. Each task gets a destination, meaning a workspace plus an optional task list. In **Ask me** mode you pick it per task. In **Suggest and confirm** mode Panga shows where each task will go and waits for you to approve it or open it for review. Writes use the existing `createTaskInWorkspace`, grouped so one Undo reverses the whole batch.
- **Offline dictionaries.** A download panel installs domain packs (English, programming and computing, mathematics, medicine and biology, Kiswahili) into a separate IndexedDB database that Drive backups never touch. Today's built-in dictionary is 347 hand-written entries; a real one is hundreds of thousands, so storage and search must change, not just the content.
- **Selective sync.** You choose which workspaces and media files each device keeps, and which Drive version of the backup to restore. Version browsing and restore ship first (pull-only, safe); partial push and a per-workspace file layout follow once they are proven.

Assumption to confirm: "files" means what Panga stores in Google Drive (the backup snapshot with its workspaces, files in `panga/media`, exports in `panga/exports`), and "versions" means Drive revisions of those files.

## Current state of the app

Panga already has most of the parts these features need; what is missing is a staging step for tasks, a real dictionary store, and a way to sync less than everything. This section lists what the code does today, read from the uploaded project.

| Area | What exists today | Where | What it means for the new work |
| --- | --- | --- | --- |
| Stack | React 19, Vite, Dexie (IndexedDB), Express server for AI proxy routes, PWA via vite-plugin-pwa | `package.json`, `vite.config.ts`, `server.ts` | No new framework needed; everything below is TypeScript in `src/` |
| Task writes | `createTask` writes to the active workspace; `createTaskInWorkspace(workspaceId, input)` writes to any workspace and accepts `listId: null` | `src/data/tasks.ts`, `src/data/globalWorkspace.ts` | The instant button can call the second function directly |
| Workspace prompt | After saving in Main (Global), `GlobalWorkspacePrompt` asks "File into a workspace?". Notes, lists, links, clips, media and vocab trigger it; tasks do not | `src/components/GlobalWorkspacePrompt.tsx`, `src/data/workspaceMove.ts` | Instant tasks need a before-save choice, not this after-save banner |
| Approval UI | The AI assistant proposes `create_task` actions; `PlanCard` lists them with per-item deselect and Approve | `src/ai/toolRegistry.ts`, `src/ai/agent.ts`, `src/components/assistant/PlanCard.tsx` | The review step can borrow this pattern and its types |
| Undo | Dexie hooks are attached in the `PangaDB` constructor; `withHistory(label, fn)` groups writes into one undo step (50-step cap) | `src/data/db.ts`, `src/data/historyCore.ts`, `src/data/history.ts` | One Undo for a batch is available; confirm it also covers temporary connections to other workspaces |
| Sheets and FAB | `BottomPanel`, `AddFab`, `AddChoicePanel` | `src/components/skeleton/AddFabAndPanel.tsx` | The new sheet reuses `BottomPanel` |
| Dictionary content | `OFFLINE_LEXICON`: 347 hand-written entries (counted in the file). Spellchecker adds a ~1,500-word core list | `src/data/pangaAppsLexicon.ts`, `src/data/spellCorrector.ts` | Not a real dictionary; every lookup beyond it falls to AI or fails offline |
| Dictionary lookup | `lookupDictionary`: saved vocab, then `dictionaryCache`, then the lexicon, then an AI call. `searchDictionary` loads the whole `dictionaryCache` table and filters with `includes` | `src/data/pangaApps.ts` | Fine for hundreds of rows, unusable for hundreds of thousands |
| Dictionary storage | `dictionaryCache` lives in `AccountDB` and is copied into every JSON snapshot and Drive backup | `src/data/accountDb.ts`, `src/sync/snapshot.ts` | Downloaded packs must live elsewhere or every backup balloons |
| Drive sync | One file, `panga/panga-backup.json`, with `drive.file` scope. Three actions: merge, overwrite Drive, restore Drive. Merge is record-level with deletion tombstones | `src/sync/googleDriveSync.ts`, `src/components/DriveSyncReviewModal.tsx` | No per-file or per-version choice exists; the single file is the main constraint |
| Media on Drive | Files in `panga/media`, with route metadata in the snapshot and a local cache of up to 40 items or 50 MB | `src/sync/googleDriveMedia.ts` | Media is already separable, so media selection is the easy half of selective sync |
| Tests and rules | 83 Vitest files; a startup bundle-size test; `AGENTS.md` requires reading `USER_RULES.md`, `PROGRESS.md` and `NEXT.md` first and ending with a completion report | `src/components/__tests__/phase4BundleSize.test.tsx`, `AGENTS.md` | New panels must be lazy-loaded; every phase updates the agent docs |

Your recorded rules that shape this plan: saving shows no toast (`USER_RULES.md`, 2026-12-14), deletes are instant with Undo, there is one Mic only (the Orb's), and each fact appears once on a screen (`ui-no-redundancy` skill).

## Feature 1: instant task button

One button captures any number of tasks in seconds, and nothing is written to a workspace you have not seen or chosen. The destination is either asked for or shown and held for your approval.

### How it behaves

1. **Open it three ways.** A ⚡ button in the header beside Thoughts and Paste, a "Quick task" item on the Orb remote, and `Alt+Q` (the Alt letters in use are T, N, U, L, C, M, V, W, I, K, R and S in `src/shortcuts.ts`, so Q is free). A PWA shortcut `?quicktask=1` can sit next to the existing `?capture=1`.
2. **Type or dictate into one box.** Each line is a task; an indented line or one starting with `-` under another is its subtask. Two inline tokens are enough for v1: `#Workspace/List` forces a destination and `!high`, `!med` or `!low` sets priority. Due date and notes are set in review. Dictation uses the Orb Mic only, as your rules require.
3. **Pick a mode** at the top of the sheet; the choice is remembered per device.
   - **Ask me.** After you press Add, every task shows a workspace dropdown, then a list dropdown ("No list", existing lists, "New list…"). An "Apply to all" control means a batch of ten needs one choice. The last-used destination is preselected, but nothing is saved until you press Confirm.
   - **Suggest and confirm.** Panga fills the destination itself and shows it as a chip with its reason ("matches list Sprint 12") and a confidence mark. Each task has Approve, Review (opens the full editor with title, notes, due date, priority and destination) and Discard. "Approve all confident" approves only high-confidence rows.
4. **Commit as one step.** `withHistory("Add N tasks", …)` wraps the writes, which go through `createTaskInWorkspace`, so a single Undo removes the batch. The sheet shows an inline result ("5 tasks added: Work 3, Home 2 · Undo") rather than a toast, to respect the quiet-saves rule.
5. **Keep unapproved drafts.** Drafts persist in `localStorage` under one key, so closing the sheet or reloading loses nothing. They are device-local and excluded from snapshots and Drive sync. A count badge on ⚡ shows how many wait.

### Destination engine for Suggest mode

First match wins; steps 1 to 3 need no AI.

1. An explicit `#Workspace/List` token.
2. A title match against list titles and workspace names (lowercased token overlap).
3. Learned history: counts of word to destination from your past quick tasks, stored locally and small.
4. Optional AI ranking through the existing gateway (`src/ai/gateway.ts`). It sends only task titles plus the names of active workspaces and their lists (capped), never notes or snapshots. Every returned id is validated against real workspaces and lists; an unknown id counts as no suggestion. It is skipped offline, without a key, or when you turn it off.
5. Fallback: Main (Global) with no list, marked "unsure". Unsure tasks are never included in "Approve all confident".

### Files

- New: `src/data/quickTasks.ts` (parse, drafts, commit), `src/data/quickTaskDestination.ts` (engine), `src/components/QuickTaskSheet.tsx` (lazy-loaded), `src/components/QuickTaskDestinationChip.tsx`.
- One-line hooks only in: `AppShell.tsx` (button and lazy mount), `orb/remoteItems.ts`, `shortcuts.ts`, `appRoutes.ts` (so Go to and link search find it), and `Settings.tsx` (default mode and the AI-ranking toggle).
- Guards: suppress `emitGlobalItemPrompt` during the batch (creating a new list fires it); keep Orb usable over the sheet with `isOrbUiTarget` and `data-orb-avoid`; Escape, × and a bottom Close all dismiss; verify at 360 px.

### Acceptance tests (Vitest with `fake-indexeddb`, like the existing suites)

- Three lines make three drafts, and Ask me writes nothing before Confirm.
- `#Work/Sprint` routes to that list; an unknown title lands in Main as unsure.
- Approve all confident skips unsure rows.
- One Undo removes tasks created in two different workspaces.
- Drafts survive a remount; an AI reply with an unknown id falls back cleanly.
- No `panga-global-prompt` event fires during a batch.

## Feature 2: downloadable offline dictionaries

The dictionary becomes a set of downloadable packs held in their own IndexedDB database, searched through an index, and kept out of every backup. The packs are built once on your computer, not inside Google AI Studio.

### Storage and search

- **New database `PangaDictDB`** (its own Dexie database, separate from the workspace databases and `AccountDB`). Table `packs`: id, version, title, domain, language, licence, entry count, bytes, status, chunks done. Table `entries`: auto id, `packId`, `key` (normalized headword), headword, part of speech, glosses, examples, synonyms, tags. Indexes: `key`, `[packId+key]`, `packId`.
- **Lookup** uses exact `key` match, then `where("key").startsWith(q)` for prefixes. Both are index range scans that load only the matches. Inflected forms reuse the stemmer already in `pangaAppsLexicon.ts`. Searching inside definition text is left out of v1; FlexSearch is already a dependency if you want it later.
- **Wiring.** In `pangaApps.ts`, add an "installed packs" tier to `lookupDictionary` before the AI call, and a capped pack query to `searchDictionary` after saved vocabulary and the cache. Add `"pack"` and a `packId` to `DictionaryLookupResult.source`, extend `formatSourceLabel` in `DictionarySearchTool.tsx` (for example "Medicine · MeSH 2026"), and add domain filter chips to the search box. The existing `dictionaryCache` keeps holding the AI definitions you save.
- **Never in backups.** `exportSnapshot` does not read `PangaDictDB`. Only the list of installed pack ids is stored as a device-local setting, so a second device can offer "install the packs you use elsewhere".

### Pack format and build pipeline

A pack is a manifest plus gzip chunks of one JSON entry per line, about 1 to 2 MB each, each with a SHA-256.

```json
{"id":"oewn-2024","version":"2024.1","title":"English (Open English WordNet)","domain":"language","lang":"en","entries":0,"bytes":0,
 "license":{"name":"CC BY 4.0","url":"","attribution":""},
 "chunks":[{"file":"chunk-0001.ndjson.gz","bytes":0,"sha256":""}]}
```

```json
{"h":"photosynthesis","p":"noun","d":["gloss"],"x":["example"],"s":["synonym"],"t":["biology"]}
```

The zeros and empty strings are placeholders the build script fills in; sizes are measured in the Phase 3 spike, not guessed.

- **Build** in `tools/dict-build/`, one script per source, run on your PC or in free GitHub Actions. It downloads the source, maps it to the entry shape, slices by domain, chunks, gzips, hashes and writes the manifest.
- **Install** in a Web Worker: fetch a chunk, verify SHA-256 with `crypto.subtle.digest`, stream-decompress with `DecompressionStream("gzip")` (`fflate` is already installed as a fallback), then `bulkPut` 2,000 to 5,000 rows per transaction. Store `chunksDone` so a dropped connection resumes, and mark the pack ready only after the last chunk verifies.
- **Update and remove.** Compare manifest versions; install the new version beside the old one, switch, then delete the old rows in batches, so a lookup never sees a half-installed pack.

### Pack catalogue

Licences below were checked on the source pages listed in Sources; anything marked "verify" was not checked.

| Pack | Domain | Source | Licence and duty | Build note |
| --- | --- | --- | --- | --- |
| English general | Language | Open English WordNet | CC BY 4.0; credit the authors | About 161,000 words in the 2022 record; the 2020 zip is 11 MB and the XML 99 MB |
| English by subject | Digital, mathematics, medicine, biology, literary terms | Wiktionary via kaikki.org | CC BY-SA and GFDL; keep the licence on the data | Extracted entries carry `topics` and `categories`, so one extractor and one licence yield every domain slice; term counts per slice must be measured |
| Web and programming | Digital | MDN Web Docs glossary | CC BY-SA 2.5 or later; credit "Mozilla Contributors"; code samples CC0 | Take glossary text only |
| Computing | Digital | FOLDOC | GFDL, no invariant sections; cite "The Free On-line Dictionary of Computing, foldoc.org, Editor Denis Howe" | Older, encyclopedic entries; check each for currency |
| Medicine | Medicine and biology | MeSH from the US National Library of Medicine | Free; acknowledge NLM, do not imply endorsement; redistribute the current version or state which one | Use descriptor scope notes as definitions; MeSH updates yearly |
| Kiswahili | Language | Wiktionary per-language extract | CC BY-SA and GFDL | Confirm Swahili entry count before promising it; Wheel Typer already ships English and Kiswahili suggestions with a `SOURCES.md` precedent |
| Mathematics sources beyond Wiktionary | Mathematics | ProofWiki, Encyclopedia of Mathematics | Licence not verified | Verify before use |
| Clinical coding systems | Medicine | SNOMED CT, ICD, UMLS | Licence not verified; assume restricted | Leave out of v1 |

No free general "literature" dictionary was verified, so the literary-terms pack comes from the Wiktionary subject slice until you name another source.

### Licence handling

Each manifest carries the licence name, URL and attribution text. The panel shows them under "About this pack", and a `public/dictionary-licences.html` page lists all packs. Share-alike terms attach to the dictionary data, not to your app code, but get the combination read by someone qualified; this plan is not legal advice.

### Hosting

- **Recommended: a Hugging Face dataset repo.** Your CSP in `vercel.json` and `server.ts` already allows `huggingface.co` and `*.hf.co` for speech models, and it costs nothing.
- Alternatives: GitHub Releases (CORS on asset redirects is unverified), Cloudflare R2 (your `NEXT.md` notes it may need a card), or same-origin `/dict/` on Vercel (bloats every deploy; not recommended).
- **Spike first.** Fetch one 1 MB file from the deployed origin and check CORS headers, size limits and caching before writing the downloader.
- **CSP lives in two places.** The `connect-src` lists in `vercel.json` and `server.ts` are separate strings and already differ, so update both. Cross-origin fetches are not intercepted by the service worker, so Workbox needs no change; if you host same-origin, add `dict/**` to `globIgnores`.

### Acceptance tests

- A real 20-entry excerpt from a licensed source, stored as a fixture, installs and is found by exact and prefix search.
- A dropped download resumes; a checksum mismatch aborts and leaves no half-installed pack.
- A backup JSON is the same size before and after installing a pack.
- Removing a pack deletes its rows only; offline `define <word>` in the assistant finds pack entries.
- Target to measure, not a result: p95 prefix lookup under 100 ms on your Galaxy A07 with a pack of about 150,000 entries.

## Feature 3: selective sync of files and versions

Today Drive sync moves one whole file, so choosing "some of it" is only safe if a device that leaves something out can never delete it from Drive. The plan ships a safe pull-only version browser first, then selection-aware push, then a per-workspace file layout.

### What you can choose

| Level | What you choose | Where it comes from today | Risk |
| --- | --- | --- | --- |
| Workspaces | Keep each workspace on this device or leave it out | `summarizeSnapshot` gives counts per workspace | High: touches push |
| Media files | Keep on this device, or keep on Drive only | `panga/media` files, route metadata and the 40-item, 50 MB local cache | Low: already separable |
| Exports | List files in `panga/exports` and download the ones you want | Drive folder listing | Low: read-only |
| Versions | Pick a Drive revision of the backup, preview it, restore all or only chosen workspaces, pin milestones | Drive `revisions` API on `panga-backup.json` | Medium: restore must not resurrect deleted rows |
| Dictionary packs | Not part of sync; chosen per device in the dictionary panel | `PangaDictDB` | None |

### The constraint that decides the design

Because the backup is one file, a device that leaves workspace "Work" out would export a snapshot without it, and pushing that would remove "Work" from Drive for every device. Four rules prevent this.

1. **Left out means not on this device, never deleted.** The selection is a device-local setting (`panga_sync_selection` in `localStorage`, excluded from snapshots like the quick-actions preference).
2. **Push is read, modify, write.** Download the current remote snapshot, replace only the selected workspaces with the merged result, copy every unselected workspace unchanged from the remote, and upload. If the remote changed since the download, stop without uploading; `classifyDriveSync` already tracks a baseline for this.
3. **No tombstones for unselected workspaces.** Removing a workspace from this device runs without history, after one confirmation that says it stays on Drive. This is a bulk, non-undoable step, so it keeps a confirmation under your rule on irreversible bulk actions.
4. **Account-level data stays whole in v1.** Reminders, vocabulary and settings sync as today; selection applies to workspaces and media only.

### Versions

- **List** with `GET /drive/v3/files/{id}/revisions` and `fields=revisions(id,modifiedTime,size,keepForever)`; by default the list returns only `id`, `mimeType`, `kind` and `modifiedTime`.
- **Download** one revision with `.../revisions/{revisionId}?alt=media`.
- **Pin** with `keepForever: true` so Drive does not purge a milestone. Drive purges unpinned revisions on its own schedule and the list can be incomplete for long histories, so the picker is labelled "versions Drive still has".
- **Preview** shows size from metadata first, then downloads and runs `summarizeSnapshot` for counts. Cache the last preview in memory.
- **Restore** offers two explicit choices per workspace: merge (the existing `mergeSnapshots`) or replace. Replace must clear that workspace's tombstones, otherwise the next merge deletes the restored rows again.
- **Safety.** Before any restore, offer the existing "Download JSON backup" so there is a way back.

### Steps

1. **5a, pull-only.** Version list, preview, restore chosen workspaces, pin. Push is unchanged, so no new way to lose data on Drive.
2. **5b, selection-aware push.** Read-modify-write push, workspace leave-out, and media keep-on-Drive-only flags.
3. **5c, split layout.** `panga/index.json` (manifest with workspace ids, hashes and revision ids), `panga/ws/<workspaceId>.json` per workspace and one account file. Migrate from `panga-backup.json`, keep reading it for several releases and never delete it automatically. Selection and per-file versions then work by construction and uploads shrink. Start only after 5b has run on both your devices without a lost item.

The review modal gets one extra action, "Choose what to sync…", which opens the picker as a lazy-loaded sheet; the three existing buttons stay.

### Acceptance tests

- Device 1 leaves out workspace B and pushes; the Drive file still contains B unchanged, and device 2 still pulls B.
- A remote change between download and upload aborts the push with nothing uploaded.
- Restoring one workspace from an older revision replaces only that workspace and survives the next merge.
- The revisions request asks for the fields above; pinning toggles `keepForever`.
- Keep-on-Drive-only removes the cached blob but keeps the route, and a later offline open fails with a clear message.

## UI and UX design

All three features are bottom sheets built on the existing `BottomPanel`, sized for a 360 px phone first, with one primary action per screen. The wireframes use illustrative values and `NN` for numbers that must be measured; paste them into AI Studio prompts as the layout target.

### Quick task sheet (Suggest and confirm mode)

```text
+-- Quick task ------------------ x --+
| ( Ask me )  [Suggest & confirm]     |
| +---------------------------------+ |
| | Call plumber #Home              | |
| | Draft sprint notes              | |
| |  - add agenda                   | |
| +---------------------------------+ |
| [ Add to tray ]                     |
|-------------------------------------|
| Call plumber                        |
|  -> Home > Repairs      sure        |
|  [Approve] [Review] [Discard]       |
| Draft sprint notes                  |
|  -> Work > Sprint 12    likely      |
|  [Approve] [Review] [Discard]       |
| Pay rent                            |
|  -> Main (unsure)       check me    |
|-------------------------------------|
| [Approve all confident (1)]  Close  |
+-------------------------------------+
```

In Ask me mode the destination row becomes two dropdowns (workspace, list) with an "Apply to all" control, and the footer button reads Confirm.

### Offline dictionaries panel

```text
+-- Offline dictionaries ---------- x --+
| Storage  [#####-------]  NN MB used   |
|          NN MB free on this device    |
| [All][Language][Digital][Math]        |
| [Medicine & biology][Kiswahili]       |
|---------------------------------------|
| English (Open English WordNet)        |
| CC BY 4.0 . v2024.1 . NN entries      |
| NN MB download . NN MB on device      |
| [Download]                            |
|---------------------------------------|
| Medicine (MeSH)           Installed   |
| NLM . 2026 edition  [Update] [Remove] |
| [About this pack]                     |
|---------------------------------------|
| [ ] Wi-Fi only   [ ] Use for spelling |
+---------------------------------------+
```

While a pack downloads, its card shows a determinate bar, bytes so far, Pause and Cancel. The download runs in a module-level store, not in the component, so leaving the panel does not stop it. Entry points: a "Get offline dictionaries" link under the dictionary search box, a Settings section, and an `appRoutes.ts` entry so Go to and link search find it.

### Choose what to sync

```text
+-- Choose what to sync ----------- x --+
| [Workspaces] [Media] [Versions]       |
| [x] Main (Global)          NN items   |
| [x] Work                   NN items   |
| [ ] Archive 2024           NN items   |
|     Stays on Drive, not on this device|
| [Apply]                    [Cancel]   |
+---------------------------------------+

+-- Versions Drive still has ----------+
| (o) Today 10:41   this device        |
| ( ) Dec 14 22:05  NN MB   pinned     |
| ( ) Dec 9 18:30   NN MB              |
| Preview: NN workspaces, NN tasks     |
| Restore: (o) merge  ( ) replace      |
| Workspaces: [x] Work  [ ] Main       |
| [Restore selected]  [Pin version]    |
+--------------------------------------+
```

### Rules for all three

- **Each fact once.** Sync status stays in the header Sync button; the picker opens from that button's sheet and from the review modal, with one link in Settings, not extra copies in Menu.
- **Plain wording for risky choices.** "Stays on Drive, not on this device" instead of "exclude"; "merge" and "replace" always shown with a one-line result.
- **Dismissal.** Top ×, bottom Close, Escape and backdrop tap all work, as in your 2026-11-27 rule.
- **Thumb reach.** Primary buttons in the bottom half; targets at least 44 px; Large controls mode respected.
- **No second Mic.** Dictation goes through the Orb only.
- **Check list for each phase.** 360 px, 768 px and desktop; light and dark; Large controls off and on; Orb visible and usable over every sheet.

## Bottlenecks and risks

Three things can hurt most: a partial push deleting data on Drive, dictionary packs swelling every backup, and AI Studio rewriting large files. The table is ordered by how much damage each can do, worst first.

| # | Bottleneck | Why it bites in Panga | Mitigation | Phase |
| --- | --- | --- | --- | --- |
| 1 | Partial push removes data from Drive | The backup is one file; a device that omits a workspace would upload a snapshot without it | Read-modify-write push, no tombstones for left-out workspaces, abort if the remote changed, ship pull-only first | 5b |
| 2 | Restore re-deletes restored rows | `mergeSnapshots` keeps the newest tombstone for each row, so rows from an older revision can vanish again on the next merge | Replace clears tombstones for that workspace; test restore then merge | 5a |
| 3 | Packs inflate backups | `dictionaryCache` is copied into every snapshot, and "sync before leave" has a 10 second default timeout (`DEFAULT_SYNC_BEFORE_LEAVE_TIMEOUT_MS`) | Separate `PangaDictDB`, never read by `exportSnapshot`; assert backup size is unchanged after install | 3 |
| 4 | Search does not scale | `searchDictionary` loads the whole cache table and filters with `includes` | Indexed exact and prefix queries; install work in a Web Worker; measure on the Galaxy A07 | 3 |
| 5 | AI Studio edits big files badly | `db.ts` is 2,224 lines, `TaskListsHome.tsx` 3,129 and `googleDriveSync.ts` 955; a model asked to "update" them tends to rewrite or truncate | New code in new files; at most about ten changed lines in an existing file per prompt; run `npm test` after every prompt | all |
| 6 | Packs cannot be built in AI Studio | Sources are tens to hundreds of MB, and your `NEXT.md` records that the sandbox has no `.git` and no `gh` | Build packs on your PC or in GitHub Actions; AI Studio writes the code and a real excerpt fixture only | 3 |
| 7 | Browser storage limits | Quota differs by device and browser, and sites can lose storage under pressure; the Galaxy A07 class of phone is the tight case | Show `navigator.storage.estimate()` before download, request `navigator.storage.persist()`, refuse a pack that will not fit, test on your phone | 4 |
| 8 | Hosting and CORS unknown | CORS and size limits on Hugging Face and GitHub assets are unverified; the two CSP strings already differ | One-file spike on the deployed origin before writing the downloader; update both CSP lists | 3 |
| 9 | Licence duties | CC BY-SA, GFDL, CC BY and MeSH each require attribution; MeSH also requires version clarity | Licence fields in each manifest, an "About this pack" view, a licences page, and a qualified read | 4 |
| 10 | Revisions are not a full history | Drive purges unpinned revisions and the list may be incomplete for long histories | Label the list "versions Drive still has", pin milestones, keep periodic JSON downloads | 5a |
| 11 | Expired Drive token mid-flow | The token is held in memory; `DriveAuthExpiredError` can interrupt the picker | Keep selection state, re-authorize, resume the step | 5a |
| 12 | Cross-workspace list creation | `createTaskList` writes to the active workspace only, and undo depends on `workspaceIdForHistory` being set on temporary connections | Add a workspace-aware create like `createTaskInWorkspace`; test batch Undo across two workspaces | 1 |
| 13 | AI limits for suggestions | Free-tier AI keys hit `429`; the gateway already queues and cools down | Engine works without AI; AI is optional, capped and validated | 2 |
| 14 | Bundle size and startup | `phase4BundleSize.test.tsx` expects heavy panels to mount lazily | Lazy-load every new sheet; run that test each phase | all |
| 15 | Spellchecker memory | `spellCorrector.ts` builds its word set at module load | Keep packs out of it in v1; an optional lazy filter later | later |
| 16 | Source quality varies | Wiktionary slices, terse MeSH scope notes and dated FOLDOC entries differ in depth | Show the source on every result; review a 200-term sample per pack before release | 4 |

## Working with Google AI Studio

Give AI Studio one phase per session, with your repo's own rules at the top, a fixed list of files it may touch, and passing tests as the finish line. Your repo already encodes most of this in `AGENTS.md` and `.agents/skills/`; the prompts below just point at it.

### Method

1. **Save this plan in the repo** as `docs/agent/PLAN_QUICKTASK_DICT_SYNC.md`, next to your other `PLAN_*.md` files, so the `follow-the-plan` skill can execute it step by step.
2. **One prompt, one phase, one zip.** `NEXT.md` records that the sandbox has no `.git` and no `gh`, so ask for a zip each time, as you did on 2026-12-12.
3. **Start every prompt with the session checklist** from `AGENTS.md` (read `USER_RULES.md`, `PROGRESS.md`, `NEXT.md`).
4. **Fix the scope.** Name the files to create, the existing files it may change by about ten lines, and the files it must not touch.
5. **Paste the wireframe and the acceptance tests** from this plan, plus the exact Drive endpoints for sync phases, so it does not invent an API.
6. **Require real evidence.** `npm test` and `npm run build` output in the report, no weakened or deleted tests, no mock data (fixtures carry their real source), and a specific question instead of an assumption when something is missing.
7. **Check by hand** on your phone and desktop using the check list in the UI section, then record it in `NEXT.md` the way earlier phases did.

### Prompt template

```text
Follow docs/agent/PLAN_QUICKTASK_DICT_SYNC.md, Phase <N> only.
First read AGENTS.md, docs/agent/USER_RULES.md, PROGRESS.md and NEXT.md.
Create: <new files>.
You may change at most about 10 lines in: <existing files>.
Do not touch: src/data/db.ts, src/sync/snapshot.ts, anything not listed.
Layout target: <wireframe from the plan>.
Done when: <acceptance tests> pass, npm test and npm run build pass,
and phase4BundleSize.test.tsx still passes (lazy-load new sheets).
Do not delete or weaken existing tests. No mock data.
If information is missing, ask a specific question; do not assume.
Finish with the completion report, update PROGRESS, NEXT, DECISIONS and
README, and give me a zip.
```

### Prompt sequence

| Prompt | Phase | Create | Change (about 10 lines each) | Done when |
| --- | --- | --- | --- | --- |
| 1 | 1 | `src/data/quickTasks.ts` and its test | none | Parse, drafts and commit work; batch Undo spans two workspaces; workspace-aware list create exists |
| 2 | 1 | `QuickTaskSheet.tsx`, destination chip, tests | `AppShell.tsx`, `orb/remoteItems.ts`, `shortcuts.ts`, `appRoutes.ts` | Ask me mode works at 360 px; bundle test passes |
| 3 | 2 | `quickTaskDestination.ts` and its test | `QuickTaskSheet.tsx`, `Settings.tsx` | Suggest mode, Approve all confident, AI fallback verified |
| 4 | 3 | `src/dict/PangaDictDB.ts`, `installer.worker.ts`, `packs.ts`, tests with a real excerpt | `pangaApps.ts`, `DictionarySearchTool.tsx` | Install, resume, checksum failure, prefix search; backup size unchanged |
| 5 | 3 and 4 | `tools/dict-build/*` (you run it) | none | Manifest and chunks for the English pack; spike results recorded |
| 6 | 4 | `DictionaryPanel.tsx`, `public/dictionary-licences.html` | `Settings.tsx`, `appRoutes.ts`, CSP in `vercel.json` and `server.ts` | Panel flows, storage estimate, About pack |
| 7 | 5a | `src/sync/driveRevisions.ts`, `SyncChooserSheet.tsx` (Versions tab) | `DriveSyncReviewModal.tsx` | List, preview, restore selected, pin; restore-then-merge test |
| 8 | 5b | `src/sync/selection.ts` | push path in `googleDriveSync.ts`, `googleDriveMedia.ts` | A left-out workspace survives on Drive across a push |
| 9 | 5c | layout migration | sync files | Only after the gate in the roadmap |

### Hosting spike (you run it, not AI Studio)

Open your deployed app, open the browser console and run the line below with the real file URL. A `200` and an `access-control-allow-origin` header mean the host works for downloads; record the result in `DECISIONS.md`.

```text
fetch("<pack-file-url>").then(r => console.log(r.status, [...r.headers]))
```

## Phased roadmap and gates

*Diagram: Tasks first, dictionary second, sync last, each behind a gate (roadmap · 9 phases, 9 gates)*

Tasks come first because they reuse code that already exists, the dictionary second because it is self-contained, and sync last because it can lose data. Each gate must pass before the next phase starts.

### Done means, for every phase

- The acceptance tests in that feature's section pass, and `npm test` and `npm run build` pass with the output shown in the report.
- `phase4BundleSize.test.tsx` still passes, so new sheets are lazy-loaded.
- You have checked it by hand at 360 px, 768 px and desktop, in light and dark, with Large controls off and on.
- `PROGRESS.md`, `NEXT.md`, `DECISIONS.md` and `README.md` are updated, and the completion report names the skills used, as `AGENTS.md` requires.

### Open questions (Confirmed 2026-12-15)

1. **Files & versions scope:** Confirmed — Google Drive files (`panga-backup.json` workspaces, `panga/media`, `panga/exports`) and Drive revisions.
2. **Dictionary pack host:** Confirmed — Hugging Face dataset repo.
3. **Dictionary domain priority & literature source:** Confirmed — English general, digital & programming, medicine & biology, mathematics, Kiswahili; Wiktionary subject slice (CC BY-SA / GFDL) for literary terms.
4. **Suggest & confirm new list proposals:** Confirmed — manual "New list…" only; never auto-propose creating new lists without user action.
5. **Unapproved quick-task drafts sync:** Confirmed — device-local only (`localStorage`, excluded from JSON/Drive backups).
6. **Execution order:** Confirmed — Phases 1 & 2 (Instant tasks) first, then gated handoff before Phases 3–4 (Offline dictionaries) and 5a–5c (Selective sync).

## Sources

Checked 2026-12-15. Code facts come from the uploaded `panga-app-main` project. Items marked (search) were read from search results, not an opened page.

- [Open English WordNet 2020, Oxford Text Archive](https://ota.ox.ac.uk/llds/xmlui/handle/20.500.14106/2571-2020): CC BY 4.0, 11.05 MB zip, 99.13 MB XML (opened).
- [Open English WordNet 2022 record](https://llds.ling-phil.ox.ac.uk/llds/xmlui/handle/20.500.14106/2571-2022?show=full): about 161,000 words (search; the page itself was blocked when opened).
- [NLM terms and conditions for MeSH](https://www.nlm.nih.gov/databases/download/terms_and_conditions_mesh.html): attribution, no implied endorsement, current version or stated version (opened).
- [MDN attribution and copyright licensing](https://developer.mozilla.org/en-US/docs/MDN/Writing_guidelines/Attrib_copyright_license): CC BY-SA 2.5 or later for text, CC0 for samples from 20 August 2010 (opened).
- [Wiktextract](https://www.github.com/tatuylonen/wiktextract) and [kaikki.org](https://kaikki.org/dictionary/): extracted Wiktionary data with `topics` and `categories` fields (search).
- [Wiktionary dictionaries built from kaikki data](https://github-redirect.dependabot.com/Vuizur/Wiktionary-Dictionaries): CC BY-SA and GFDL dual licence (search).
- [FOLDOC](https://foldoc.org/FOLDOC): GFDL, no invariant sections, citation wording (search).
- [Google Drive: manage file revisions](https://developers.google.com/drive/manage-revisions) and [revisions.list](https://developers.google.com/drive/api/v3/reference/revisions/list): listing, `keepForever`, possibly incomplete lists (search).

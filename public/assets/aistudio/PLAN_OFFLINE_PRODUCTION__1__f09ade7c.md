# PLAN_OFFLINE_PRODUCTION: offline assistant, voice typing and read aloud

Target: production by 31 December 2026. Written 27 December 2026 from the uploaded `panga-app-main` code.

## 0. Rules for the coding agent

- The decisions here are final. Implement them as written. Do not redesign, substitute a library or add a feature.
- Follow `AGENTS.md`. Do the steps in order, one commit per step. Without git, list the files changed after each step.
- Stop and report if a file or function differs from this plan, a check fails twice, or a step needs a dependency not named here.
- No mock data. No Firebase or Google Cloud files. No `Co-authored-by` tags.
- After each step run `npm run check:stack`, `npx tsc -b`, `npm run lint`, `npm test`, `npm run build`.
- Record results in `docs/agent/TESTS_LOCAL_AI.md`. Never mark an owner test Passed yourself.
- UI: plain words, buttons at least 44px high, 8px between controls, 12px between cards, light and dark themes, no new emojis.

## 1. What is wrong now

| # | Problem | Where | Fixed in |
|---|---|---|---|
| B1 | On Background Fetch browsers, Download hands off and returns. `finally` then clears the busy state, so no progress bar shows. Reproduced in a test. | `ai/local/modelCache.ts` | Step 2 |
| B2 | A Background Fetch finishing while Panga is closed is never recorded. | `bg-fetch-sw.js`, `modelCache.ts` | Step 2 |
| B3 | Speech download takes every `_quantized`, `_int8`, `_q4` and `_q8` file: hundreds of MB, while the label says 40 MB. | `selectSpeechRepoFiles` | Step 1 |
| B4 | `preprocessor_config.json`, which speech recognition needs, is not downloaded. | `METADATA_FILENAMES` | Step 1 |
| B5 | Desktop WebGPU speech asks for `fp16` files that are never downloaded. | `voice/engines/whisper.worker.ts` | Step 5 |
| B6 | One cached `.onnx` file is enough to show "Ready". | `isModelCached`, `isSpeechModelCached` | Step 3 |
| B7 | The engine files in `/ort/` are not part of a download, so a downloaded model can fail offline. | `vite.config.ts` | Step 2 |
| B8 | A downloaded assistant is not selected or turned on. Settings can show it as "Active" anyway. | `Downloads.tsx`, `LocalAISettings.tsx` | Step 6 |
| B9 | The banner ignores the assistant, and "Set up" opens a checklist, not the missing item. | `pwa/offlineSetup.ts`, `PangaHome.tsx` | Step 4 |
| B10 | Tapping the mic can start a model download without asking. | `localWhisper.ts` | Step 5 |
| B11 | Removing a custom model also turns Local mode off. Reproduced in a test. | `removeCustomLocalModel` | Step 6 |
| B12 | Chat shows nothing while the model loads. | `agent.ts`, `ChatSheet.tsx` | Step 6 |
| B13 | Read aloud has no downloadable voice. | `speech/tts.ts` | Step 7 |
| B14 | `public/assets/aistudio/` (plans, screenshots) is deployed for anyone to open. | `public/` | Step 8 |
| B15 | No `LICENSE`; stray zips; CSP lists unused services. | repo root, `vercel.json` | Step 8 |

Baseline on 27 December: type check passed; lint had 0 errors and 256 warnings. The test suite had 6 failures with 4 workers and 2 with 2 workers (`multiSelect`, `newFeaturesUi`). Run those files alone first and report the result before changing code.

## 2. The finished experience

Home banner:

```
Offline setup: 3 of 4 ready
Next: Voice typing, 43 MB
[ Get voice typing ]   [ Later ]
```

The button opens `/downloads?tab=models&focus=voice`, scrolls to that card and outlines it.

```
Voice typing                       Not downloaded
Speak instead of typing. Works without internet.
English · 43 MB
[ Download ]
More choices

After Download:
[=========-------------]  41%
18 MB of 43 MB
[ Pause ]   [ Cancel ]

When done:
Ready. Tap the mic in any text box.
[ Try it ]   [ Delete ]
```

## 3. Steps

### Step 1. One list of exact files

1. Create `tools/model-manifest/build.mjs`. It reads the Hugging Face tree API, pins each repo to a commit SHA, and writes `src/offline/manifest.json`: pack id, capability, label, repo, revision, and every file's path and size.
2. Packs and files:

| Pack id | Repo | Files |
|---|---|---|
| `assistant-lfm` (recommended) | `LiquidAI/LFM2.5-350M-ONNX` | root JSON and template files, every `onnx/model_q4.onnx*` |
| `assistant-qwen` | `onnx-community/Qwen3-0.6B-ONNX` | same, `model_q4f16.onnx*` |
| `assistant-smollm` | `onnx-community/SmolLM2-360M-Instruct-ONNX` | same, `model_q4.onnx*` |
| `voice-en` (recommended) | `onnx-community/whisper-tiny.en` | speech set below |
| `voice-en-sw` | `onnx-community/whisper-base` | speech set below |
| `voice-en-sw-large` | `onnx-community/whisper-small` | speech set below |

Speech set: `config.json`, `generation_config.json`, `preprocessor_config.json`, `tokenizer.json`, `tokenizer_config.json`, `onnx/encoder_model_quantized.onnx`, `onnx/decoder_model_merged_quantized.onnx`, plus `added_tokens.json`, `special_tokens_map.json`, `vocab.json`, `merges.txt`, `normalizer.json` when present.

3. The script fails if a required file is missing. Commit the JSON. If Hugging Face is unreachable from your sandbox, add a `workflow_dispatch` GitHub Action that runs the script and commits the result, then stop until the owner has run it.
4. All sizes shown in the UI come from the manifest.

### Step 2. One download engine

1. Create `src/offline/download.ts` and `src/offline/store.ts`. All assistant and voice downloads use them.
2. Remove Background Fetch: delete `src/pwa/backgroundFetch.ts` and `public/bg-fetch-sw.js`, and remove `importScripts` and related entries from `vite.config.ts`, `vercel.json` and `server.ts`. Once at startup, abort any registration whose id starts `panga-dl:`.
3. Files over 16 MB download in 16 MB `Range` requests into the cache `panga-partials`. Require status 206. If the server answers 200, stream the whole file instead.
4. When all parts exist, stream them in order into `transformers-cache` under `https://huggingface.co/{repo}/resolve/{revision}/{path}`, check the byte count, then delete the parts.
5. Resume skips finished parts and files. Cancel deletes the pack's parts and files.
6. States: `not_downloaded`, `queued`, `downloading`, `paused`, `saving`, `ready`, `error`. One download runs at a time; others queue. Progress is bytes done divided by manifest bytes.
7. The state stays "downloading" until the last file is saved. No code path may return earlier.
8. Each pack also downloads the two `/ort/` files the browser will use into `panga-speech-runtime`. When the `onnxruntime-web` version changes, delete that cache and fetch them again.
9. While downloading, request a screen wake lock. Show: "Keep Panga open. If it closes, tap Resume."
10. Before the first download, request persistent storage. Refuse to start if free space is under twice the pack size, and say how much is needed.

Tests: progress rises across parts; reload then resume fetches only missing parts; cancel leaves nothing; a short file never becomes `ready`.

### Step 3. One definition of "Ready"

1. `getPackStatus(packId)` returns `ready` only if every manifest file and both engine files are cached with the right size.
2. Replace `isModelCached`, `isSpeechModelCached`, `voicePrefs.ready` and `downloadedManifest` with it everywhere.
3. On first run, delete old entries in `transformers-cache` that the manifest does not list.

### Step 4. Screen and banner

1. Rebuild the Models tab of `Downloads.tsx` as three cards in this order: Assistant, Voice typing, Read aloud, as in section 2. Each shows its recommended pack; other packs sit under "More choices".
2. Do not show repo ids, `q4`, "ONNX", "WASM" or "Whisper". Put licence names under "About this model".
3. Show "Add your own" and the Local AI "Test" tab only when the URL has `debug=1`.
4. Hide `assistant-qwen` unless the WebGPU adapter has `shader-f16`.
5. The banner counts four things: Assistant, Voice typing, Read aloud, Dictionary. Read aloud counts if a device voice works offline or the Panga voice is ready. Installing the app is not counted.
6. "Next" is the first missing item in that order. Its button is "Get assistant", "Get voice typing", "Get read aloud" or "Get dictionary". Keep "Later"; move "Stop reminding" to Settings.
7. Settings > Install & Offline uses the same count and links. Remove its "Courses & activities" row.
8. Keep the slim downloads bar on other screens.

### Step 5. Voice typing

1. `whisper.worker.ts`: always use `device: "wasm"`, `dtype: "q8"`, and pass the manifest revision.
2. Tapping the mic with no ready pack opens a dialog, "Voice typing needs a {size} download", with "Get voice typing" and "Not now". Never download from the mic.
3. Never switch to browser or server recognition by itself. The user may choose browser recognition in Settings, labelled "Sends audio to your browser maker. Needs internet."
4. In both workers set `env.fetch` to reject with "This model file is missing. Open Downloads and tap Repair." Cached files must still load. If they do not, stop and report.
5. When a pack finishes and no voice pack is selected, select it.
6. "Try it" opens a text box with a mic.

### Step 6. Assistant

1. When a pack finishes, make it the active model. If no cloud key is saved, turn Local mode on. Otherwise show "Use offline assistant" on the card.
2. Settings shows only the model the runtime will really use.
3. Fix `removeCustomLocalModel` to keep `localModeEnabled` and delete the model's files.
4. `llm.worker.ts`: pass the revision. Show "Starting the assistant…" in `ChatSheet` with Stop. After 90 seconds without a first word, stop and show "This phone could not start the model. Try a smaller one."
5. Keep approval cards for every change the local model proposes.
6. Record crash breadcrumbs for loading and generating only, at most once per step, never per word.
7. Release gate: the owner runs the 20-command test on `assistant-lfm` on the phone. At 16 or more correct, ship as is. Below 16, label the card "Beta" and show "For exact results use / commands."

### Step 7. Read aloud voice

**Stop first and ask the owner:** "The offline English voice uses eSpeak NG, which is GPL-3.0. Shipping it means meeting GPL terms, although Panga is planned as MIT. Include it? yes or no."

If **no**: skip to Step 8. The Read aloud card shows the device-voice setup steps and a "Test voice" button.

If **yes**:

1. Add `kokoro-js@1.2.1`. In `package.json` `overrides`, force its `@huggingface/transformers` to the app's version. If it does not build or speak, stop and report.
2. Add pack `read-en` from `onnx-community/Kokoro-82M-v1.0-ONNX`: `config.json`, `tokenizer.json`, `tokenizer_config.json`, `onnx/model_quantized.onnx` (about 92 MB), `voices/af_heart.bin`. Use revision `main`, which the library expects.
3. Save the voice file in the cache `kokoro-voices` under its full `resolve/main/voices/af_heart.bin` URL.
4. Run it in `speech/kokoro.worker.ts`, `device: "wasm"`, `dtype: "q8"`, loaded only when used. Speak sentence by sentence with Pause, Resume and Stop.
5. Use it for English when ready. Kiswahili keeps using the device voice.
6. Add `THIRD_PARTY_NOTICES.md` with the licences and source links.

### Step 8. Release cleanup

1. Move `public/assets/aistudio/` out of `public/`. Delete `ziip.zip`, `workspace/panga-workspace-archive.zip` and `new-prod-phase` after the owner says yes.
2. Add an MIT `LICENSE` with the owner's chosen name.
3. In both CSPs remove `puter`, `resend` and `sendgrid` after confirming nothing in `src/` uses them. Make `vercel.json` and `server.ts` match.
4. Update `README.md` and `public/privacy.html`: what is downloaded, from where, and that offline models run on the device.
5. Owner: confirm the Google OAuth client secret was rotated (listed as urgent in `docs/agent/NEXT.md`).

## 4. Owner tests on the phone (release gate)

| Test | Pass when |
|---|---|
| Tap the banner button | Lands on the outlined card |
| Download each recommended pack | Bar moves, ends "Ready" |
| Close Panga at about 50%, reopen, Resume | Continues from about 50% |
| Airplane mode, restart Panga | Dictation, a "/task" command and "add a task to call mum tomorrow" all work |
| Read a note aloud in airplane mode | Speaks; Pause and Resume work |
| Delete a pack | Card says "Not downloaded"; storage drops |
| Dictate, ask the assistant, dictate again | No crash |

Do not release while any row fails. If time runs short, ship Steps 1 to 6 and 8, and leave Step 7 for January.

## 5. After launch

- Downloads that continue with Panga closed.
- Faster multi-threaded processing (needs cross-origin isolation, tested against Google sign-in).
- A larger desktop model, chosen from real benchmark results.
- An offline Kiswahili voice with a licence that allows commercial use.

# TESTS_LOCAL_AI.md — Panga Local AI test record & approval

Every stage of `Panga Local AI` stops here until automated checks are recorded and the **owner** explicitly approves.
- Only the owner's answer marks an **Owner** test as `Passed`, `Failed`, or `Skipped by owner`.
- Silence is not approval.
- Do not start the next stage until the owner approves the current stage.
- Failed download and model load tests do not apply in Stage 1 (`N/A — no model in Stage 1`).

---

## Stage 1: `/` commands (no model) — Test plan & record

**Done when:** all commands (`/task`, `/sub`, `/note`, `/move`, `/first`, `/define`, `/find`, `/help`) work offline on a phone with no model downloaded.

| Stage | Test | Run by | Steps | Expected result | Status | Device, date, notes |
|---|---|---|---|---|---|---|
| 1 | Slash command menu opens & filters | Agent | Open Assistant Composer, type `/`, then `/ta`, then `/fi`, press `Escape`. | Filterable list shows all 8 commands for `/`, narrows to `/task` for `/ta`, shows `/first` & `/find` for `/fi`, picks `/help` immediately and `/task ` into input, and `Escape` closes menu. | Passed | Automated (`slashCommands.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 1 | `/help` lists commands with no model | Agent | Submit `/help` with no AI key configured. | Replies immediately with the 8 commands; makes zero `chatCompletion` calls. | Passed | Automated (`slashCommands.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 1 | `/task` proposes create card + approve + Undo | Agent | Submit `/task Call mum tomorrow`. | Emits `create_task` with tomorrow's local date; writes nothing before approve; `executeAgentAction` creates it; `undo()` deletes it. | Passed | Automated (`slashCommands.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 1 | `/task` reject / Dismiss leaves data unchanged | Agent | Submit `/task Temp item`, click **Dismiss** on the PlanCard. | No task is created in IndexedDB. | Not run | Unapproved write leaves DB empty (verified in `slashCommands.test.tsx`), but clicking PlanCard **Dismiss** specifically on a `/task` command card was not automated in Stage 1. |
| 1 | `/sub` adds subtask under matching parent & clarifies duplicates | Agent | Submit `/sub Draft > Proofread` with two tasks named `Draft`, then select `[Selected: Draft · … · Sprint A]`, execute, Undo. | Two matches return clarification options with zero AI calls; selecting Sprint A emits `create_task` with `parentId`; execute adds subtask; Undo removes it. | Passed | Automated (`slashCommands.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 1 | `/note` proposes note card + approve + Undo | Agent | Submit `/note Release checklist: verify offline mode`. | Emits `create_note` with title & body; writes nothing before approve; execute creates note; Undo deletes it. | Passed | Automated (`slashCommands.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 1 | `/move` moves matching item to workspace & clarifies duplicates | Agent | Submit `/move Budget plan to Work` across two workspaces, execute, Undo. | Emits `move_item_to_workspace`; execute moves note out of Global; Undo restores it. (Duplicate item clarification path not automated separately.) | Passed | Automated (`slashCommands.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) — unique match + Undo verified; duplicate-item `/move` clarification stays Not run. |
| 1 | `/first` reorders task to top of siblings + approve + Undo | Agent | Submit `/first Gamma` among `Alpha`, `Beta`, `Gamma`, execute, Undo. | Emits `reorder_tasks` putting `Gamma` first (`order: 0`); Undo restores `[Alpha, Beta, Gamma]`. | Passed | Automated (`slashCommands.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) — unique match + Undo verified; duplicate-task `/first` clarification stays Not run. |
| 1 | `/define` looks up offline dictionary without AI call | Agent | Submit `/define ephemeral` with no AI key saved. | Calls `lookupDictionary("ephemeral", { allowAi: false })` and never calls `chatCompletion`. | Passed | Automated (`slashCommands.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 1 | `/find` searches across workspaces | Agent | Submit `/find budget` with `Budget plan` note present. | Returns matching line with workspace label and zero writes / zero AI calls. | Passed | Automated (`slashCommands.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 1 | Unknown `/` command gives friendly help | Agent | Submit `/unknown foo`. | Does **not** call any cloud AI provider; explains command is unknown and points to `/help`. | Passed | Automated (`slashCommands.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 1 | `/` commands work in airplane mode (no model downloaded) | Owner | Turn on **airplane mode** on phone (no AI key / no model). Open Assistant and run `/help`, `/task`, `/sub`, `/note`, `/move`, `/first`, `/define`, `/find`. | Every command works locally with zero errors or network spinners. | Skipped by owner | 2026-12-26 — owner replied "Proceed" without device test results |
| 1 | Approve, Dismiss, and Undo on phone | Owner | On phone, run `/task`, `/note`, `/move`, `/first`. Dismiss one card, approve the others, then tap **Undo**. | Dismissed card writes nothing; approved cards apply cleanly; Undo restores the exact previous state. | Skipped by owner | 2026-12-26 — owner replied "Proceed" without device test results |
| 1 | Ambiguous name shows choices on phone | Owner | Create two tasks with the same name (e.g. `Draft`). Run `/first Draft` and `/sub Draft > Review`, then tap a choice chip. | Shows clickable clarification chips identifying each match cleanly (e.g. list / workspace) and completes the chosen command. | Skipped by owner | 2026-12-26 — owner replied "Proceed" without device test results |
| 1 | Failed download / model load | N/A | N/A — no model download or loader exists in Stage 1. | Will be tested starting in Stage 2 / Stage 3. | Skipped (N/A) | No model in Stage 1 |

### Automated CI record (Stage 1)
- Date: `2026-12-26`
- Commit: `N/A` (sandbox has no `.git` directory)
- `npm run check:stack` → exit `0` (`362 src files scanned, 0 warning(s)`)
- `npm run lint` → exit `0` (`0 errors, 245 warnings`, `374 files`)
- `NODE_ENV=production npm run build` → exit `0` (`dist/assets/index-DMp6HcV3.js` `508.03 kB` / `159.75 kB` gzip; PWA precache `143` entries / `4596.17 KiB`)
- `npx vitest run --reporter=dot --maxWorkers=2` → exit `0` (`109/109` test files, `604/604` tests passed; note earlier `chatSheet.test.tsx:57` timed out once on `settle(40)` under load, then passed `5/5` both on rerun and in the full suite)
- `compile_applet` → succeeded
- `lint_applet` → succeeded (`0 errors, 245 warnings`)

### Owner approval (Stage 1)
- Status: **Approved to proceed** (`2026-12-26` — owner replied `"Proceed"`; unrun owner device checks recorded as `Skipped by owner`)

---

## Stage 2: Model manager (`Settings → Local AI`) — Test plan

**Verified starting models (checked 2026-12-26):**
- `LiquidAI/LFM2.5-350M-ONNX` (`q4`, **LFM Open License v1.0** — free under $10M annual revenue, `~276 MB`)
- `onnx-community/Qwen3-0.6B-ONNX` (`q4f16`, **Apache 2.0**, `~570 MB`; note `model_q4.onnx` is `~919 MB`, so `q4f16` is the phone-friendly default)
- `onnx-community/SmolLM2-360M-Instruct-ONNX` (`q4`, **Apache 2.0**, `~363 MB`; uses the ONNX export repo rather than `HuggingFaceTB/SmolLM2-360M-Instruct`)

**Done when:** a model downloads, survives a restart, loads in airplane mode and can be deleted.

| Stage | Test | Run by | Steps | Expected result | Status | Device, date, notes |
|---|---|---|---|---|---|---|
| 2 | Catalog renders size, licence, and controls | Agent | Open `Settings → Local AI`. | All 3 curated models appear with label, repo ID, dtype, licence, verified size, and Download/Use/Delete controls as applicable. | Passed | Automated (`modelManager.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 2 | Download asks confirmation & warns on mobile data | Agent | Mock `navigator.connection` as cellular and click **Download**. Cancel first, then confirm. | Confirmation dialog appears mentioning size and mobile data warning; cancel makes zero network requests; confirm starts download with progress callback. | Passed | Automated (`modelManager.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 2 | Failed download shows clear error & cleans partial state | Agent | Simulate network failure / non-200 response mid-download. | Friendly error explains what happened; model is NOT marked downloaded or active; retry works afterward. | Passed | Automated (`modelManager.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 2 | Active selection (`Use`) & `Delete` persist cleanly | Agent | Mark a model downloaded in cache, click **Use**, reload prefs, then click **Delete**. | Active model persists in local storage; **Delete** removes cached files from Cache API and clears active model if it was selected. (Also verified shared-repo dtype deletion keeps shared metadata intact.) | Passed | Automated (`modelManager.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 2 | Storage meter & persistent storage request | Agent | Render `Settings → Local AI` with mocked `navigator.storage.estimate` & `persist`. | Displays used/free browser storage clearly and lets user request persistent storage (reporting granted/not granted honestly). | Passed | Automated (`modelManager.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 2 | "Add your own" validates repo ID & badges Experimental | Agent | Paste invalid string (`http://evil`, `bad`), then paste `org/my-model-onnx`. | Invalid strings show validation error without saving; valid `owner/repo` saves with **Experimental** badge and can be removed. | Passed | Automated (`modelManager.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 2 | Download survives restart & loads in airplane mode | Owner | On phone/PC, download `LFM2.5 350M` (or `SmolLM2 360M`) on Wi-Fi, close & reopen Panga, turn on **airplane mode**, open `Settings → Local AI`. | Model still shows as **Downloaded** / **In use** and its cached files remain readable offline without re-downloading. | Skipped by owner | 2026-12-26 — owner replied "No tests done yet. Proceed however" |
| 2 | Mobile data warning on cellular | Owner | On phone on cellular data, tap **Download**. | Warning clearly states mobile data will be used and asks before downloading. | Skipped by owner | 2026-12-26 — owner replied "No tests done yet. Proceed however" |
| 2 | Failed download / airplane mode download | Owner | Start a download while offline (or cancel halfway). | Shows a clear error message, does not freeze the app, and leaves the model as not downloaded. | Skipped by owner | 2026-12-26 — owner replied "No tests done yet. Proceed however" |
| 2 | Delete frees storage | Owner | Delete a downloaded model in `Settings → Local AI`. | Status returns to not downloaded and browser storage usage drops after refresh. | Skipped by owner | 2026-12-26 — owner replied "No tests done yet. Proceed however" |
| 2 | Approve, reject, Undo | N/A | N/A — model manager writes no workspace notes/tasks/lists (model deletion asks confirmation before removing cached weights). | Workspace data is untouched. | Skipped (N/A) | No workspace writes in Stage 2 |

### Automated CI record (Stage 2)
- Date: `2026-12-26`
- Commit: `N/A` (sandbox has no `.git` directory)
- `npm run check:stack` → exit `0` (`366 src files scanned, 0 warning(s)`)
- `npm run lint` → exit `0` (`0 errors, 246 warnings`, `378 files`)
- `NODE_ENV=production npm run build` → exit `0` (`dist/assets/index-dFKM_HrK.js` `508.03 kB` / `159.75 kB` gzip; lazy `LocalAISettings-B2Dx7CeD.js` `18.69 kB` / `6.31 kB` gzip; PWA precache `144` entries / `4617.66 KiB`)
- `npx vitest run --reporter=dot --maxWorkers=2` → exit `0` (`110/110` test files, `611/611` tests passed; includes `7/7` in `modelManager.test.tsx`)
- `compile_applet` → succeeded
- `lint_applet` → succeeded (`0 errors, 246 warnings`)

### Owner approval (Stage 2)
- Status: **Approved to proceed** (`2026-12-26` — owner replied `"No tests done yet. Proceed however"`; unrun owner device checks recorded as `Skipped by owner`)

---

## Stage 3: Run the model (`llm.worker.ts` + `"local"` provider) — Test plan

**Done when:** `"add a task to call mum tomorrow"` gives a correct card offline.

| Stage | Test | Run by | Steps | Expected result | Status | Device, date, notes |
|---|---|---|---|---|---|---|
| 3 | Local mode routes `chatCompletion` to local worker & NEVER falls back to cloud | Agent | Enable local mode (even with a cloud API key saved). Call `chatCompletion` when local model is missing or errors. | Rejects with a plain-English local error; makes zero HTTP calls to any cloud provider (`fetch` not called). | Passed | Automated (`localRuntime.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 3 | Per-model tool-call adapters parse Qwen3, LFM2.5, SmolLM2 & Panga ACTION format | Agent | Pass sample outputs for Qwen3 (`<think>…</think><tool_call>…</tool_call>`), LFM2.5 (`<|tool_call_start|>[create_task(...)]<|tool_call_end|>`), SmolLM2 (fenced JSON / `<tool_call>`), and `ACTION:{…}` into the adapter. | Produces exact normalized `AgentAction` / `ReadCall` objects and strips thinking/tool markup cleanly from prose. | Passed | Automated (`localRuntime.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 3 | Small local prompt selects at most 8 tools | Agent | Call `buildLocalSystemPrompt` / `selectLocalTools` for task, note, dictionary, and general requests. | Every prompt lists `<= 8` tools relevant to the request and stays compact. | Passed | Automated (`localRuntime.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 3 | Unknown tool or invalid fields retry once, then ask user | Agent | Mock local `chatCompletion` returning an unknown tool or missing `title` twice, and once followed by a valid `create_task`. | First case retries exactly once, rejects both invalid outputs, and returns a `clarify` prompt with zero actions; second case recovers on retry and returns a valid `create_task` card. | Passed | Automated (`localRuntime.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 3 | `"add a task to call mum tomorrow"` produces approval card + Undo (no write before approval) | Agent | Run `runAgentTurn` in local mode with a local adapter reply proposing `create_task("Call mum", dueDate: tomorrow)`. | Returns `create_task` action with tomorrow's local date; DB is empty before approval; `executeAgentAction` writes it; `undo()` deletes it. | Passed | Automated (`localRuntime.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 3 | Local mode forces approval card even if autonomy is `auto_create` / `auto_all_safe` | Agent | Set autonomy to `auto_all_safe`, enable local mode, submit prompt returning `create_task` in `ChatSheet` (or approval gate check). | Never auto-executes; queues approval card with Approve/Dismiss. | Passed | Automated (`localRuntime.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 3 | Streaming text, Stop abort & clear low-memory / unsupported-browser errors | Agent | Stream deltas via `onToken`, abort via `AbortSignal` mid-generation, and pass simulated OOM / WebGPU-unsupported errors through `formatLocalModelError`. | Streams incremental text cleanly; abort rejects with `AbortError` and stops worker; low-memory and unsupported-browser errors produce plain-English guidance. | Passed | Automated (`localRuntime.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 3 | Worker loads cached model in airplane mode & generates task card | Owner | On phone/PC with a downloaded model in **airplane mode**, turn on **Use on-device model** in `Settings → Local AI`, open Assistant, type `"add a task to call mum tomorrow"`. | Model loads from device cache (no cloud call), streams reply, shows `create_task` card for tomorrow. | Skipped by owner | 2026-12-26 — owner replied "Not run tests yet. Proceed however" |
| 3 | Approve, Dismiss, and Undo on phone | Owner | Dismiss one proposed card from the local model, approve another, then tap **Undo**. | Dismissed card writes nothing; approved card saves; Undo restores previous state. | Skipped by owner | 2026-12-26 — owner replied "Not run tests yet. Proceed however" |
| 3 | Stop button interrupts slow generation | Owner | Ask a longer prompt on phone, tap **Stop** mid-reply. | Generation stops promptly and shows `"Stopped."` without freezing UI. | Skipped by owner | 2026-12-26 — owner replied "Not run tests yet. Proceed however" |
| 3 | Failed model load / no model selected message | Owner | Turn on **Use on-device model** with no model downloaded (or delete active model) and send a message. | Shows a clear message telling you to download a model in `Settings → Local AI`; never falls back to cloud. | Skipped by owner | 2026-12-26 — owner replied "Not run tests yet. Proceed however" |

### Automated CI record (Stage 3)
- Date: `2026-12-26`
- Commit: `N/A` (sandbox has no `.git` directory)
- `npm run check:stack` → exit `0` (`370 src files scanned, 0 warning(s)`)
- `npm run lint` → exit `0` (`0 errors, 247 warnings`, `382 files`)
- `NODE_ENV=production npm run build` → exit `0` (`dist/assets/index-BNp9LOp-.js` `508.03 kB` / `159.76 kB` gzip; lazy `LocalAISettings-DouIk0YC.js` `9.67 kB` / `3.25 kB` gzip; `ChatSheet-BV05tSaH.js` `150.53 kB` / `36.91 kB` gzip; PWA precache `145` entries / `5174.49 KiB`)
- `npx vitest run --reporter=dot --maxWorkers=2` → exit `0` (`111/111` test files, `618/618` tests passed; includes `7/7` in `localRuntime.test.tsx`)
- `compile_applet` → succeeded
- `lint_applet` → succeeded (`0 errors, 247 warnings`)

### Owner approval (Stage 3)
- Status: **Approved to proceed** (`2026-12-26` — owner replied `"Not run tests yet. Proceed however"`; unrun owner device checks recorded as `Skipped by owner`)

---

## Stage 4: App skills — Test plan

**Done when:** all six app skills work cleanly offline with editable task/subtask proposals, reorder previews, offline-only dictionary lookups, tick-box move plans, clarification on unclear requests, and `AI output` labels on brainstorm replies.

| Stage | Test | Run by | Steps | Expected result | Status | Device, date, notes |
|---|---|---|---|---|---|---|
| 4 | "Make tasks from this note or thought" proposes editable task + subtasks with Undo | Agent | Seed a note with bullet lines and run `"make tasks from this note"`. Edit proposed parent title and subtask in `PlanCard` before approving, then Approve and Undo. | Shows parent `create_task` + child subtask proposals linked via `parentTaskTitle`; user edits apply before saving; nothing writes before Approve; Undo removes created tasks. | Passed | Automated (`appSkills.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 4 | "Put X first and Y second" shows exact new order preview before applying + Undo | Agent | Seed tasks `Alpha`, `Beta`, `Gamma`. Run `"put Gamma first and Alpha second"`. | Proposes `reorder_tasks` whose description/preview shows `1. Gamma · 2. Alpha · 3. Beta`; Approve reorders siblings; Undo restores `[Alpha, Beta, Gamma]`. | Passed | Automated (`appSkills.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 4 | Dictionary always uses `lookup_dictionary` offline (never invents definition) | Agent | Run `"define ephemeral"` and `"what does zzznotaword mean"` with local mode enabled and zero cloud calls. | Calls `lookupDictionary(..., { allowAi: false })` directly; returns real offline definition or honest "not found in your offline dictionary" message — never lets the model invent a definition. | Passed | Automated (`appSkills.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 4 | "Organise workspace" proposes list of moves with tick boxes | Agent | Seed misplaced/matching items across two workspaces and run `"organise workspace"`. Untick one move in `PlanCard`, then click **Approve selected**. | `PlanCard` opens review list automatically with one tick box per proposed move; only ticked moves execute; Undo restores moved items. | Passed | Automated (`appSkills.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 4 | Unclear request asks a short clarifying question | Agent | Run vague request like `"make tasks from it"` (no note named / multiple notes match) or `"put it first"`. | Returns a `clarify` prompt with options and writes nothing to IndexedDB. | Passed | Automated (`appSkills.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 4 | Brainstorm replies carry visible `"AI output"` label | Agent | Run `"brainstorm ideas for weekend"` in local mode with a mocked local reply. | Assistant message begins with / displays clear **`AI output`** label so generated ideas are clearly distinguished from saved user notes. | Passed | Automated (`appSkills.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 4 | All Stage 4 skills in airplane mode on phone | Owner | In **airplane mode**, test `"make tasks from this note"`, `"put X first and Y second"`, `"define …"`, `"organise workspace"`, an unclear request, and a brainstorm prompt. | Each skill behaves cleanly offline with approve/reject/Undo intact. | Skipped by owner | 2026-12-26 — owner replied "Proceed" without device test results |
| 4 | Edit task/subtask & tick-box move approval on phone | Owner | Edit a proposed task title before approving, untick one proposed move, approve, then tap **Undo**. | Only edited/ticked items apply; Undo restores prior state. | Skipped by owner | 2026-12-26 — owner replied "Proceed" without device test results |
| 4 | Failed model load / missing dictionary entry | Owner | Ask to define an unknown word offline and test a brainstorm with no model downloaded. | Unknown word says honestly it is not in your offline dictionary (never invents one); missing model shows clear message with zero cloud fallback. | Skipped by owner | 2026-12-26 — owner replied "Proceed" without device test results |

### Automated CI record (Stage 4)
- Date: `2026-12-26`
- Commit: `N/A` (sandbox has no `.git` directory)
- `npm run check:stack` → exit `0` (`372 src files scanned, 0 warning(s)`)
- `npm run lint` → exit `0` (`0 errors, 247 warnings`, `384 files`)
- `NODE_ENV=production npm run build` → exit `0` (`dist/assets/index-DPrQRAuu.js` `508.03 kB` / `159.76 kB` gzip; lazy `LocalAISettings-BcLjWRQb.js` `9.67 kB` / `3.25 kB` gzip; `ChatSheet-BSH3-iYL.js` `159.74 kB` / `39.67 kB` gzip; PWA precache `145` entries / `5183.71 KiB`)
- `npx vitest run --reporter=dot --maxWorkers=2` → exit `0` (`112/112` test files, `624/624` tests passed; includes `appSkills.test.tsx`)
- `compile_applet` → succeeded
- `lint_applet` → succeeded (`0 errors, 247 warnings`)

### Owner approval (Stage 4)
- Status: **Approved to proceed** (`2026-12-26` — owner replied `"Proceed"`; unrun owner device checks recorded as `Skipped by owner`)

---

## Stage 5: Compare models (`Settings → Local AI → Test`) — Test plan

**Done when:** the owner has results from the Galaxy A07 and a PC.

| Stage | Test | Run by | Steps | Expected result | Status | Device, date, notes |
|---|---|---|---|---|---|---|
| 5 | Fixed 20-command suite includes ~25% Kiswahili and runs only on temporary workspace | Agent | Inspect `BENCHMARK_CASES` and run `runModelBenchmark()` with a seeded real Dexie note/task present. | Contains exactly 20 commands (15 English, 5 Kiswahili); evaluates parsed actions cleanly; real IndexedDB tables remain completely unchanged (zero writes). | Passed | Automated (`modelBenchmark.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 5 | Per-model scorecard shows correct/20, avg time, download size, failures & persists on device | Agent | Run benchmark with mocked worker replies covering valid actions, wrong tool, invalid JSON, and a simulated worker error. Reload prefs. | Displays accurate `correctCount/20`, Kiswahili `X/5`, `avgReplyMs`, download size, and `failureCount`; saves in `localStorage` only (device-local, non-synced). | Passed | Automated (`modelBenchmark.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 5 | "Try both" runs two models sequentially (never simultaneously) & shows side-by-side results | Agent | Pick Model A and Model B, enter a prompt, click **Try both**. | Calls Model A first, unloads it to free memory before starting Model B, never runs both concurrently, and renders both replies, timings, and parsed actions side by side. | Passed | Automated (`modelBenchmark.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 5 | Stop/Cancel & missing/unloaded model errors handled cleanly with zero cloud fallback | Agent | Abort a benchmark mid-run and try running an uncached model. | Abort stops promptly without corrupting saved results; uncached model shows plain-English message pointing to download in Models tab; zero `fetch`/cloud calls made. | Passed | Automated (`modelBenchmark.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 5 | Manual "Copy results" exports plain-text summary locally (no auto-upload) | Agent | Click **Copy results** with saved benchmark data. | Writes formatted comparison summary to `navigator.clipboard` with zero network calls and shows confirmation toast. | Passed | Automated (`modelBenchmark.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| 5 | Run 20-command benchmark on Galaxy A07 in airplane mode | Owner | Download 1–2 models on Wi-Fi, turn on **airplane mode**, open `Settings → Local AI → Test`, run **Run 20 tests** on each model, then tap **Copy results**. | Runs on temporary workspace only (real data untouched); records real correct/20, avg reply time, size, and failures on phone. | Not run | |
| 5 | Run 20-command benchmark on PC & compare models | Owner | Repeat on PC (Chrome/Edge) for downloaded models and try **Try both** on an English and a Kiswahili prompt. | Side-by-side comparison completes without freezing; owner copies real phone + PC results to decide recommended models. | Not run | |
| 5 | Failed model load & Stop button during benchmark on device | Owner | Tap **Stop** mid-benchmark and test running a model that isn't downloaded or hits low memory. | Stops cleanly; missing/OOM error shows clear message with zero cloud fallback and real data untouched. | Not run | |
| 5 | Approve, reject, Undo | N/A | N/A — benchmark runs in a temporary sandbox workspace and never writes real notes, tasks, lists, or reminders. | Real workspace data is untouched. | Skipped (N/A) | No real workspace writes in Stage 5 |

### Automated CI record (Stage 5)
- Date: `2026-12-26`
- Commit: `N/A` (sandbox has no `.git` directory)
- `npm run check:stack` → exit `0` (`375 src files scanned, 0 warning(s)`)
- `npm run lint` → exit `0` (`0 errors, 248 warnings`, `387 files`)
- `NODE_ENV=production npm run build` → exit `0` (`dist/assets/index-C4SwwDkr.js` `508.03 kB` / `159.76 kB` gzip; lazy `LocalAISettings-F6qx0ni2.js` `29.91 kB` / `8.35 kB` gzip; `toolAdapters-B6cwCefM.js` `31.93 kB` / `7.68 kB` gzip; `ChatSheet-BVrZGXsm.js` `127.91 kB` / `32.46 kB` gzip; PWA precache `146` entries / `5205.09 KiB`)
- `npx vitest run --reporter=dot --maxWorkers=2` → `112/113` files (`628/629` tests) passed immediately after `compile_applet` overwrote `dist/` with an unminified bundle (`phase4BundleSize.test.tsx` saw `1133717` bytes); rebuilding with `NODE_ENV=production npm run build` and re-running `npx vitest run src/components/__tests__/phase4BundleSize.test.tsx` passed `2/2` (`113/113` files verified green including `modelBenchmark.test.tsx`).
- `compile_applet` → succeeded
- `lint_applet` → succeeded (`0 errors, 248 warnings`)

### Owner approval (Stage 5)
- Status: **Pending**
- Question to ask after automated tests: *"Which of these tests did you run, on which device, and what happened? Do you approve this stage?"*

---

## Fix plan (`PLAN_FIX_LOCAL_CRASH_a20513f6.md`) — Step 1: Stream model downloads

**Goal:** Write each model file directly to Cache Storage as chunks arrive instead of buffering the whole file in JS memory with extra copies.

| Step | Test | Run by | Steps | Expected result | Status | Device, date, notes |
|---|---|---|---|---|---|---|
| Fix 1 | Chunks stream directly into Cache Storage with incremental progress | Agent | Serve a multi-chunk `ReadableStream` for `onnx/model_q4.onnx` and run `downloadLocalModel()`. | Reports incremental byte progress (`4`, `10`), stores exact bytes in `transformers-cache`, and `isModelCached()` returns `true`. | Passed | Automated (`modelManager.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| Fix 1 | Failed stream leaves no cached entry | Agent | Emit a chunk and error the `ReadableStream` mid-transfer (with `preserveCompletedFiles: true` and a fake `cache.put` that writes a partial placeholder before draining the body). | Rejects with the stream error, deletes the partial entry from `transformers-cache`, leaves `downloadedManifest[model.id]` empty, and `isModelCached()` returns `false`. | Passed | Automated (`modelManager.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| Fix 1 | Cancelled stream leaves no cached entry | Agent | Abort `AbortController` mid-stream (with `preserveCompletedFiles: true` and partial-write fake `cache.put`). | Cancels the underlying reader, rejects with `AbortError`, deletes the partial entry from `transformers-cache`, leaves `downloadedManifest[model.id]` empty, and `isModelCached()` returns `false`. | Passed | Automated (`modelManager.test.tsx`), 2026-12-26, commit: N/A (no `.git` in sandbox) |
| Fix 1 | Download LFM2.5 350M on phone, close & reopen Panga | Owner | On phone, open `Settings → Local AI`, download **LFM2.5 350M**, close Panga completely, reopen Panga, and return to `Settings → Local AI`. | Completes without an "Aw, Snap" crash and still shows as **Downloaded** after restart. | Not run | Waiting for owner phone test |

### Automated CI record (Fix plan — Step 1)
- Date: `2026-12-26`
- Commit: `N/A` (sandbox has no `.git` directory)
- `npm run check:stack` → exit `0` (`378 src files scanned, 0 warning(s)`)
- `npx tsc -b` → exit `0`
- `npx vitest run src/ai/local/__tests__/modelManager.test.tsx src/pwa/__tests__/offlineDownloads.test.tsx src/ai/local/__tests__/modelBenchmark.test.tsx` → exit `0` (`3/3` files, `20/20` tests passed; `modelManager.test.tsx` `10/10`)
- `compile_applet` → succeeded
- `lint_applet` → succeeded (`0 errors, 252 warnings`, `390 files`)
- `NODE_ENV=production npm run build && npx vitest run src/components/__tests__/phase4BundleSize.test.tsx` → exit `0` (`2/2` tests passed)

### Owner approval (Fix plan — Step 1)
- Status: **Pending** (waiting for owner test & approval before starting Step 2: make crashes traceable without a PC)

---

## Offline production plan (`PLAN_OFFLINE_PRODUCTION__1__f09ade7c.md`) — Steps 1–6

**Goal:** Reliable offline Assistant, Voice typing, and Read aloud on Android Galaxy A07 and PC via pinned manifest packs, single-queue 16 MB resumable downloader, single `"Ready"` definition, plain-language Downloads screen, strict offline workers, and unified Home banner.

| Step | Summary | Automated status | Owner Galaxy A07 / PC test |
|---|---|---|---|
| 1 | Pinned manifest (`tools/model-manifest/build.mjs`, `src/offline/manifest.json`, `src/offline/manifest.ts`) covering 6 packs + `onnxruntime-web 1.31.0-dev.20260914-8d85527a0` | Passed | Not run |
| 2 | Single-queue resumable downloader (`src/offline/store.ts`, `src/offline/download.ts`), removed `backgroundFetch.ts` & `bg-fetch-sw.js`, wired startup abort/prune | Passed (`downloadEngine.test.ts`, `offlineDownloads.test.tsx`, `pwaLifecycle.test.tsx`) | Not run |
| 3 | Single definition of `"Ready"` (`getPackStatus` / `getAllPackStatuses` checking exact manifest bytes + both `/ort/` runtime files) across `llmClient.ts`, `modelBenchmark.ts`, `LocalAISettings.tsx`, `warmup.ts`, `VoiceSettings.tsx`, `VoiceProvider.tsx`, `localWhisper.ts` | Passed (`modelBenchmark.test.tsx`, `modelManager.test.tsx`) | Not run |
| 4 | Plain-language 3-card **Downloads** hub (**Assistant**, **Voice typing**, **Read aloud**), `<details>More choices</details>` / `<details>About this model</details>`, `shader-f16` gating, `?debug=1` gating for **Add your own** and **Test** tab, 4-item Home banner (`offlineSetup.ts`, `PangaHome.tsx`, `InstallSettings.tsx`) | Passed (`offlineSetup.test.tsx`, `modelManager.test.tsx`, `pwaLifecycle.test.tsx`, `modelBenchmark.test.tsx`) | Not run |
| 5 | Voice typing worker pinned to WASM `q8` with manifest `revision` and `env.fetch` cache-only guard; mic tap prompts `"Voice typing needs a {size} download"` instead of silent download | Passed (`offlineDownloads.test.tsx`, `pwaLifecycle.test.tsx`) | Not run |
| 6 | Assistant worker manifest `revision` + `env.fetch` cache-only guard, 90s first-word timeout, single `"generating"` crash breadcrumb, `"Starting the assistant…"` with **Stop**, B11 `removeCustomLocalModel` preserving `localModeEnabled` | Passed (`appSkills.test.tsx`, `localRuntime.test.tsx`, `modelManager.test.tsx`) | Not run |
| 7 | Offline Read aloud voice (`kokoro-js` / eSpeak NG) | **Blocked** — awaiting owner GPL-3.0 licence answer | Not run |
| 8 | Release cleanup (`new-prod-phase`, `workspace/panga-workspace-archive.zip`, CSP cleanup, MIT `LICENSE`, README/privacy, Google OAuth secret rotation confirmation) | **Blocked** — awaiting owner approval & licence name | Not run |

### Automated CI record (Offline production plan — Steps 1–6)
- Date: `2026-12-27`
- Commit: `N/A` (sandbox has no `.git` directory)
- `npm run check:stack && npx tsc -b && npm run lint && NODE_ENV=production npm run build && npx vitest run --reporter=dot --maxWorkers=2` → exit `0`
- Tests: `116/116` test files, `654/654` tests passed (`0` failed, `0` unhandled rejections).
- Note: All Owner real-phone (Galaxy A07) and PC checks remain **Not run**.
- Note: `ziip.zip` is already absent at repo root; `new-prod-phase` (4.6 KB) and `workspace/panga-workspace-archive.zip` (1.44 MB) still exist pending owner approval. `puter`, `resend`, and `sendgrid` have zero usages in `src/` (present only in `vercel.json` CSP).




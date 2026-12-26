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
| 1 | `/` commands work in airplane mode (no model downloaded) | Owner | Turn on **airplane mode** on phone (no AI key / no model). Open Assistant and run `/help`, `/task`, `/sub`, `/note`, `/move`, `/first`, `/define`, `/find`. | Every command works locally with zero errors or network spinners. | Not run | |
| 1 | Approve, Dismiss, and Undo on phone | Owner | On phone, run `/task`, `/note`, `/move`, `/first`. Dismiss one card, approve the others, then tap **Undo**. | Dismissed card writes nothing; approved cards apply cleanly; Undo restores the exact previous state. | Not run | |
| 1 | Ambiguous name shows choices on phone | Owner | Create two tasks with the same name (e.g. `Draft`). Run `/first Draft` and `/sub Draft > Review`, then tap a choice chip. | Shows clickable clarification chips identifying each match cleanly (e.g. list / workspace) and completes the chosen command. | Not run | |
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
- Status: **Pending**
- Question to ask: *"Which of these tests did you run, on which device, and what happened? Do you approve this stage?"*

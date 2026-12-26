# Panga local AI: implementation plan

Goal: people download a small model, use it offline to run Panga, and compare models. No paid services, no API keys.

## Rules
- Follow AGENTS.md. Same stack, no new backend, no mock data, check:stack stays green.
- One stage per change. Run the full CI sequence, then stop for the owner's approval (see Test record and approval).
- The model only proposes. Nothing is written without approval, and every write keeps Undo.
- Local mode never falls back to a cloud provider. If it fails, say so.

## Test record and approval
Keep docs/agent/TESTS_LOCAL_AI.md in the repo.
- Before coding a stage, write its test plan there: the suggested tests, who runs each (agent or owner), steps and expected result.
- Include the stage's "Done when" check, airplane mode, approve, reject and Undo, and a failed download or model load where they apply.
- After coding, record each automated test: command, date, commit and result. "Not run" stays "Not run", with the reason.
- Then stop and ask the owner: "Which of these tests did you run, on which device, and what happened? Do you approve this stage?"
- Only the owner's answer can mark an owner test as passed or failed. Silence is not approval.
- Do not start the next stage until the owner approves. If the owner skips a test, record it as "Skipped by owner".

| Stage | Test | Run by | Status | Device, date, notes |
|---|---|---|---|---|
| 1 | "/" commands work in airplane mode | Owner | Not run | |

## Reuse
- src/ai/agent.ts: tools, parsing, clarify questions, local shortcuts
- src/components/assistant/PlanCard.tsx and home/CommandBox.tsx: approval and Undo
- src/voice/engines/whisper.worker.ts: Transformers.js setup, self-hosted runtime, progress
- src/ai/toolRegistry.ts: tool groups
- The CSP already allows Hugging Face downloads

## Cost
Models download from Hugging Face straight to the user's device, so they use none of Panga's hosting bandwidth.

## Stage 1: "/" commands (no model)
- /task, /sub, /note, /move, /first, /define, /find, /help
- Typing "/" opens a filterable list.
- Each command builds the same AgentAction the assistant builds now. Writes show a card.
- If a name matches two items, ask which one.
- Done when: all commands work offline on a phone with no model downloaded.

## Stage 2: model manager (Settings → Local AI)
- One list file, src/ai/local/models.ts: id, repo, dtype, label, licence, size.
- Starting models (check each repo's files, licence and size before adding):
  - LiquidAI/LFM2.5-350M-ONNX, q4, LFM Open License
  - onnx-community/Qwen3-0.6B-ONNX, Apache 2.0
  - HuggingFaceTB/SmolLM2-360M-Instruct, Apache 2.0
- Per model: size and licence shown, Download (asks first, warns on mobile data), progress, Use, Delete.
- Show free storage. Ask the browser for persistent storage.
- "Add your own": paste a public Hugging Face ONNX repo id, labelled experimental.
- Done when: a model downloads, survives a restart, loads in airplane mode and can be deleted.

## Stage 3: run the model
- src/ai/local/llm.worker.ts. WebGPU first, WASM fallback. One model in memory at a time.
- Stop button, streaming text, clear messages for low memory or unsupported browser.
- Add "local" as a provider behind chatCompletion, so callers do not change.
- Small prompt: at most 8 tools, chosen by the request. Short system text.
- Parse each model's own tool-call format with a small adapter per model.
- Reject unknown tools and invalid fields. Retry once, then ask the user.
- Done when: "add a task to call mum tomorrow" gives a correct card offline.

## Stage 4: app skills
- "Make tasks from this note or thought": propose a task and subtasks, editable before approval.
- "Put X first and Y second": show the new order before applying it.
- Dictionary: use lookup_dictionary. Never let the model invent a definition.
- Organise workspace: propose a list of moves, each with a tick box.
- Ask when the request is unclear.
- Label brainstorm replies "AI output".

## Stage 5: compare models (Settings → Local AI → Test)
- 20 fixed commands, about a quarter in Kiswahili, run on a temporary test workspace, never real data.
- Show per model: correct actions out of 20, average reply time, download size, failures.
- "Try both": one prompt, two models run one after the other, results side by side.
- Results stay on the device. Sharing them is a manual copy.
- Done when: the owner has results from the Galaxy A07 and a PC.

## Decide after Stage 5
- Which model is recommended on phones, and which on PCs.
- Remove models that are too slow or wrong too often.
- Only then consider fine-tuning on Panga's tools.

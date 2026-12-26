# Fix plan: "Aw, Snap" crash and speech model download

Follow AGENTS.md. One step per change. Record tests in docs/agent/TESTS_LOCAL_AI.md and wait for the owner's approval before the next step. The owner tests on a phone only.

## What is known
- Confirmed in code: src/ai/local/modelCache.ts held each whole model file in memory, with extra copies, before saving it.
- Likely, not proven: this caused the crash.
- Not known: why the speech model does not finish downloading.

## Step 1: stream model downloads
- Use the updated modelCache.ts, which writes each file to Cache Storage as it arrives.
- Add a test: a failed or cancelled stream leaves no cached entry.
- Owner test: download LFM2.5 350M, close and reopen Panga, check it shows as downloaded.

## Step 2: make crashes traceable without a PC
- Before each risky step, save a short note on the device: feature, model, step (downloading, saving, loading, generating), percent, time.
- Clear it when the step succeeds or fails normally.
- If a note is still there at next start, show "Panga closed during <step> of <model>" with a Copy button. Never upload it.
- Owner test: copy the message after any crash.

## Step 3: speech download
- Show separate states: Downloading, Loading into memory, Ready, Failed (with the real error).
- Fix in src/voice/engines/localWhisper.ts: starting a second model while one is loading replaces the first load's waiter, so the first can stay "downloading" for ever. Block it or cancel the first cleanly. Add a test.
- Add Cancel and Retry.
- Owner test: download Tiny, then dictate one sentence in airplane mode. Try Base only if Tiny works.

## Step 4: protect low-memory phones
- Keep only one model in memory: unload speech before loading the assistant model, and the other way round.
- Before downloading or loading a model over 400 MB on a phone, warn that it may close the app, and let the user cancel.
- Benchmark: on phones, run only the model the user picks, and unload it afterwards.
- Owner test: dictate, then send a local command, then dictate again. No crash.

## Step 5: finish Stage 5
- Owner runs "/" commands, then the 20-command test on LFM2.5 only.
- Record results, device and date. A crash is recorded as Failed, with the step from Step 2.

## Done when
Both a speech model and LFM2.5 download, survive a restart and work in airplane mode on the owner's phone, or the app says clearly why not.

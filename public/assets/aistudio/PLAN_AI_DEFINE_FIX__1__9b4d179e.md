# PLAN: Reliable "Define with AI" on free AI plans

Put this file in `docs/agent/`. Read AGENTS.md, USER_RULES.md, PROGRESS.md and NEXT.md first.

## Goal

A definition request either returns a readable definition or a plain message. A broken reply is never saved, and one failed word never blocks the others. No paid service, new dependency, Dexie version bump or snapshot change.

## The problem (found by reading the code; the fault was not reproduced)

Seen on 2026-12-16: `Unterminated string in JSON at position 315` when defining "adversary".

1. `src/ai/gateway.ts` limits `define` to 200 output tokens. The likely cause is a reply cut off at that limit, possibly after hidden reasoning used part of it.
2. The gateway caches any non-empty reply in `localStorage` (`panga.ai.define_cache.v1`) before `src/data/pangaApps.ts` parses it. The same word and context then keeps returning the broken text.
3. `syncPendingVocabMeanings` stops at the first error, so one bad word holds back every word after it.
4. The screen shows the raw parser message.

## Rules

- Offline dictionaries stay first. AI is used only when the packs have no match, or when the user taps **Define with AI**.
- Stay within free plans: no automatic retry loops.
- One issue, one branch, small commits, PR with `Closes #N`.
- No mock data in app code.

## Steps

**A. Never save a broken reply**
- [ ] A.1 Let `chatCompletion` accept an optional `validate(text)` check.
- [ ] A.2 Cache a reply only if it passes.
- [ ] A.3 A cached reply that fails is deleted and requested again. This clears words that are already stuck.

**B. Make replies fit**
- [ ] B.1 Raise the `define` limit from 200 to 600 tokens.
- [ ] B.2 Ask for one meaning, one example and up to four synonyms.
- [ ] B.3 If the reply is still unreadable, show: "The AI answer was incomplete. Try again, or add a custom meaning."

**C. Keep the queue moving**
- [ ] C.1 On an unreadable reply, leave that word pending and continue with the next.
- [ ] C.2 Still stop on offline, rate limit, missing key or missing model.
- [ ] C.3 Try each pending word at most once per run.

**D. Check the path without a saved key**
- [ ] D.1 `server.ts` (`/api/apps/vocab/define`) names the model `gemini-4-hydrogen`. Confirm the provider offers it. If not, ask which model to use.

**E. Tests**
- [ ] E.1 A cut-off reply is not cached.
- [ ] E.2 A bad cached entry is replaced by a good one.
- [ ] E.3 With three pending words and the first failing, the other two are defined.
- [ ] E.4 A rate limit still stops the run.
- [ ] E.5 A word found in an installed pack makes no AI request.

**F. Verify and document**
- [ ] F.1 Run `npx tsc -b`, `npx vitest run`, `npx oxlint`, `npm run build`.
- [ ] F.2 On your device: define "adversary" with AI, then turn off the network and confirm pack lookups still work.
- [ ] F.3 Update README, PROGRESS and NEXT.

## Decisions for you

| Question | Proposed |
|---|---|
| Is 600 tokens acceptable? | Yes |
| Retry a cut-off reply automatically once? | No, to save free quota |

## Not in this plan

The **Sync paused** label in the running app. It does not appear in the uploaded code, so first confirm which version is deployed.

# AGENTS.md

## Stack lock (non-negotiable)

- The stack is fixed: Vite, React 19, Dexie, Supabase for database, auth and storage, and Vercel for hosting. Never add Firebase, Firestore, Firebase Auth, Firebase Hosting, Cloud Run or any Google Cloud deployment config, and never replace the data layer.
- Deployment is GitHub to Vercel only. Never create `firebase.json`, `.firebaserc`, `firestore.rules`, `firebase-applet-config.json`, `app.yaml` or a `Dockerfile`, and never use AI Studio's Deploy button.
- Every database, auth and storage call goes through `src/cloud/client.ts` and Supabase. No other backend URL.
- Do not restructure the repo or rewrite files you were not asked to touch.
- Never put secrets in the repo. The only new client variables allowed are `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. (Existing repo `VITE_` allowlist is documented in `scripts/check-stack.mjs` and `docs/agent/PROGRESS.md`.) Never define an API key in `vite.config.ts`.
- Never use the `service_role` key in client code.
- SQL changes go in `supabase/sql/NN-name.sql` files that the owner pastes. Never assume they were run.
- Follow the stage order, stop and ask when blocked, and never use mock data.
- The `check:stack` CI job must pass. Never edit or disable it without the owner's approval.

Operating rules for every agent in this repo. Short and imperative. Skills live in `.agents/skills/`; agent docs in `docs/agent/`.

## Session start checklist

- [ ] Read AGENTS.md, `docs/agent/USER_RULES.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md` before doing anything.

## Session end checklist

- [ ] Run the full CI sequence (`npm run check:stack && npm run lint && npm test && npm run build`) before finishing — not just targeted tests.
- [ ] If `package.json` changed, verify `package-lock.json` is in sync with `ONNXRUNTIME_NODE_INSTALL=skip npm ci --dry-run --no-audit --no-fund`.
- [ ] If a new failure or recurring mistake was found, document its cause and prevention rule in `AGENTS.md` (and `PROGRESS.md` / `DECISIONS.md`) so future agents avoid it.
- [ ] Update `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`, `docs/agent/USER_RULES.md` (if new rules were given), `docs/agent/DECISIONS.md` (if decisions were made).
- [ ] Give the completion report.

## CI & Failure Prevention (mandatory workflow)

Whenever a CI job or build fails, fix the root cause **and** add the prevention check below so the same mistake never repeats:

- **Outdated `package-lock.json` (`npm ci` / `EUSAGE` failures)**: Never run `npm install --package-lock-only` in-place over Bun-managed `node_modules` (produces empty `resolved`/`integrity` entries). When `package.json` changes, regenerate `package-lock.json` in a clean temp directory containing only `package.json`, verify zero missing `resolved`/`integrity` entries and no root `engines` block, and confirm `ONNXRUNTIME_NODE_INSTALL=skip npm ci --dry-run --no-audit --no-fund` exits `0`.
- **Running only targeted tests hides CI `web` push failures**: Always run the full `npm test` suite matching `.github/workflows/ci.yml` (`check:stack`, `lint`, `test`, `build`) after touching shared components (`SkeletonCard`, `CardActionsBar`, `NoteRichEditor`, `userMessages.ts`, routes, tabs).
- **UI/message refactors break older test assertions & error meanings**: When moving card buttons (e.g., `Copy` / `Edit` / `Make ▾`) or changing error copy in `userMessages.ts`, grep and update every affected test immediately, and keep distinct user cases separate (e.g., `"No AI key is saved yet"` vs `"Your AI key wasn't accepted"`).
- **Unhandled IndexedDB rejections in jsdom / blocked-IDB browsers**: Always attach `.catch(() => {})` on fire-and-forget IndexedDB calls (e.g., `refreshInstalledPacksState()`).
- **In-memory TTL caches missing mutation events**: When caching cross-table reads like `loadReferenceIndex()` (`src/data/referenceRoutes.ts`), invalidate on **every** mutation event (including `panga-clips-updated` and `panga-local-mutated`, not just `panga-data-updated`) and guard writes with a version counter so in-flight requests started before an invalidation cannot overwrite fresh state.
- **Borderline 5000ms Vitest timeouts on multi-tab jsdom integration tests**: Give multi-tab end-to-end tests that already run near 4–5s solo (e.g., `globalGodWorkspace.test.tsx:206`) an explicit timeout (`15000`) so parallel CI workers don't flake.
- **New `HOME_TABS` entries**: Update `src/components/__tests__/screenDropdowns.test.tsx` and `src/__tests__/shortcuts.test.ts` whenever adding or reordering Home tabs.
- **`phase4BundleSize.test.tsx` failing after `compile_applet`**: `compile_applet` can overwrite `dist/assets/index-*.js` with an unminified bundle (`> 1 MB`). Always run `NODE_ENV=production npm run build` immediately before `phase4BundleSize.test.tsx` / full `npm test` when verifying bundle size.

## Skill index

| Skill | Use when… | Path |
|---|---|---|
| follow-the-plan | Executing my plan or a multi-step task: state the step before starting it, mark it done after, never reorder/skip/substitute | `.agents/skills/follow-the-plan/SKILL.md` |
| no-guessing-no-mocks | Information is missing or a gap would need filling with assumptions, placeholders, or mock data | `.agents/skills/no-guessing-no-mocks/SKILL.md` |
| blocked-commands | A command fails or cannot be run (permissions, auth, network, prompts) | `.agents/skills/blocked-commands/SKILL.md` |
| issue-branch-merge | Every unit of work: issue → branch → small commits → push → PR with `Closes #N` → merge when mergeable | `.agents/skills/issue-branch-merge/SKILL.md` |
| small-commits | Committing: one commit = one small, specific change; review the diff first | `.agents/skills/small-commits/SKILL.md` |
| documentation-handoff | After each unit: update PROGRESS/NEXT; new rules → USER_RULES; decisions → DECISIONS | `.agents/skills/documentation-handoff/SKILL.md` |
| approval-for-locks | Anything restricting or freezing future development (branch protection, pinned deps, read-only settings…) | `.agents/skills/approval-for-locks/SKILL.md` |
| ui-no-redundancy | Before finalizing any UI/frontend work | `.agents/skills/ui-no-redundancy/SKILL.md` |
| completion-report | Ending any task: produce the standard completion report | `.agents/skills/completion-report/SKILL.md` |
| contribution-review | External PR arrives | `.agents/skills/contribution-review/SKILL.md` |

MUST: open and follow the matching skill BEFORE starting any task that matches its trigger. In every final report, say which skills were used.

## Non-negotiable rules

- Run the session start checklist first (follow-the-plan).
- Execute the plan step by step; never reorder, skip, or substitute (follow-the-plan).
- Never fill gaps with assumptions or placeholder logic; ask a specific question instead (no-guessing-no-mocks).
- Mock data only when explicitly requested; label it `MOCK` in code and list it in the report (no-guessing-no-mocks).
- Never skip a failed command or change scope without a working alternative; if none exists, give the exact command and ask for the output; never claim success without output (blocked-commands).
- Issue → branch `type/<issue#>-short-name` from the up-to-date default branch → small commits → push → PR with `Closes #N`; never push to the default branch; merge only when mergeable and checks pass (issue-branch-merge).
- One commit = one small, specific change; format `type(scope): imperative summary`; review `git diff --staged` before each commit (small-commits).
- After each unit: update PROGRESS/NEXT; new user rules → USER_RULES (dated, in my words); decisions → DECISIONS (documentation-handoff).
- Whenever a new CI/build failure or recurring mistake is found, document the fix and add a prevention check to `AGENTS.md` as part of the standard workflow.
- Propose anything that restricts or freezes development; wait for my approval (approval-for-locks).
- UI/frontend: each fact shown on a screen appears once, in the best place (ui-no-redundancy).
- UI/frontend layout division: separate every major section, button row, card, and footer with visible spacing (`>= 8px` between buttons/controls, `12px` between sibling cards, `14px` between stacked sections) and subtle `1px` dividers between logical zones. Never leave flex-column panels/lists without `gap`, so components and cards never touch.
- End every task with the completion report; state skills used (completion-report).
- External PRs: check `Closes #N`, CONTRIBUTING.md, small focused commits, no unrequested scope; summarize findings; don't merge without my approval (contribution-review).

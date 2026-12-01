---
name: documentation-handoff
description: Use after every completed unit of work: record what was done and what comes next (PROGRESS.md, NEXT.md), update README.md if anything user-visible or developer-facing changed, record new user rules in USER_RULES.md and decisions in DECISIONS.md.
---

Documentation is part of the work. A unit of work is not complete until its docs are updated. Do this in the same branch and PR as the work, before merging, never "later".

## 1. Record completed work: `docs/agent/PROGRESS.md`

Add one dated entry per completed unit:

- Date and a one-line summary of what was done.
- Issue and PR links (`Closes #N`).
- Files touched (paths only, grouped by purpose if many).
- Checks run and their real results (`npx tsc -b`, `npx vitest run`, `npx oxlint`, `npm run build`). Paste actual outcomes; never write "passes" for a check you did not run.
- Anything partial, skipped, or deviating from the plan, stated plainly.

## 2. Record next work: `docs/agent/NEXT.md`

Update it every time, even when nothing changed:

- Tick off items that are now done and move them to PROGRESS.md. Remove stale items.
- List remaining work in priority order, each specific enough to start without asking.
- List open questions for me and any blockers (what is blocked, why, and what is needed to unblock).
- If there is no further work, write "No further work identified" with the date. Do not leave the file silent.
- Suggestions you have not been approved to do go under a separate "Suggestions (not approved)" heading. Never implement them without my approval.

## 3. Update the README: `README.md`

Update the README in the same PR whenever a change affects what a user or developer reads there:

- Features added, changed, or removed (including keyboard shortcuts, tabs, menus, settings).
- Setup, commands, environment variables, architecture, storage, or AI/provider behavior.
- Anything the README currently describes that is no longer true. Remove or correct it.

Rules:

- Edit only the affected sections. No rewrites, no restructuring, no marketing language.
- Describe what is true now, not what is planned. Planned work belongs in NEXT.md.
- Match the existing style and heading structure.
- The README is public. Never put API keys, personal data, local paths, or notes about local-only agent files in it.
- Re-read the changed README sections against the final code before committing.
- If the change needs no README update, write "README: no change needed, because <reason>" in the completion report.

## 4. Rules and decisions

- Any rule I state in chat goes into `docs/agent/USER_RULES.md` immediately, dated and in my words.
- Record non-obvious decisions in `docs/agent/DECISIONS.md`: what, why, and alternatives rejected.

## 5. Commits

- Docs go in their own small commits, e.g. `docs(readme): describe daily insights` and `docs(agent): update progress and next`.
- Never add a Co-authored-by tag.

## 6. Completion report

The completion-report must include a **Docs updated** line listing each file changed (PROGRESS.md, NEXT.md, README.md, USER_RULES.md, DECISIONS.md) or "none, because <reason>". The report's Completed and Open questions / next work must match PROGRESS.md and NEXT.md.

## 7. Quality bar

- Write so that an agent with zero context can pick up the work from these files alone.
- Be factual. Never claim a doc was updated without having edited and diffed it. Never claim completion for partial work.

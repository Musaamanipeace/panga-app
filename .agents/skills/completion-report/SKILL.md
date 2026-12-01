---
name: completion-report
description: Use at the end of every task: produce the standard completion report (Completed / Docs updated / Not done / Open questions / Suggestions / Skills used / Anything mocked or deviating).
---

End every task with a report in this format:

- **Completed** — with issue/PR links (matching `docs/agent/PROGRESS.md`).
- **Docs updated** — list each file changed (`PROGRESS.md`, `NEXT.md`, `README.md`, `USER_RULES.md`, `DECISIONS.md`) or `"none, because <reason>"`; include `"README: no change needed, because <reason>"` if `README.md` was unchanged.
- **Not done / blocked** — what, and why (matching `docs/agent/NEXT.md`).
- **Open questions** — matching `docs/agent/NEXT.md`.
- **Suggestions** — clearly separate from what was done; nothing is implemented without my approval.
- **Skills used**
- **Anything mocked, assumed, or deviating from the plan** — must be "none" if none.

Be factual; never claim completion for partial work or list checks you did not run.

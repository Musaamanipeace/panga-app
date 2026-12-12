# Panga changes summary

Panga is a local-first quick-capture organizer built around **task lists (nested checkable items), link folders, notes, reminders, clipboard history, train of thought, and proofreading**, with all data stored locally in IndexedDB and portable via unencrypted JSON snapshots.

## Current features (`/home` & `/settings`)
| Area | What it does | Files |
|---|---|---|
| Home tabs | Task lists (`Alt+T`, flat), Links (`Alt+L`), Notes (`Alt+N`, folder control + in-place editor), Reminders (`Alt+R`), Clipboard (`Alt+C`), Media (`Alt+M`), Daily insights (`Alt+I`), Track record (`Alt+K`). Thought train available globally from the header and Orb remote. | `pages/PangaHome.tsx`, `shortcuts.ts` |
| Header & Menu | Slim header with `Panga`, `Search`, `💭 Thoughts`, `📋 Paste`, `Tabs` popover, and `Menu` popover (`Settings`, `Shortcuts`, Theme Light/Dark, Upload JSON, Start afresh, Google Drive status/actions, Privacy Policy, `Sync:` button, Install app, `Exit` with pending count). | `components/AppShell.tsx`, `components/GlobalSearch.tsx` |
| Floating Orb & Remote | Movable edge-snapping Orb (sizes `M`/`L`/`XL`, left-hand mode, per-device position excluded from JSON backups, 3s idle tuck, keyboard-aware docking, status dots/badge, long-press push-to-talk, unified selection `Copy` & `Dictate` pills). Tap opens customizable 2-page Remote Ring (`Chat`, `Search`, `Quick links`, `Thought`, `Go to`, `This screen`, `Dictate`, `Paste`, `Settings`), plus **Large controls** (`52–64px` tokens) and **Remote-only mode** in Settings. | `components/orb/*`, `pages/Settings.tsx` |
| Assistant bottom sheet | Bottom sheet (`85dvh`, swipe-down handle, `visualViewport`-aware composer), `Failed · Retry · Edit`, reply actions (`Copy`, `Regenerate`, `Read aloud`, `Save as note`, `Save as task`), grouped `PlanCard` with Review & explicit deletion confirmation, `UndoSnackbar` + 24h `History → Activity`, autonomy settings, and app-control actions (theme, Orb size, tone, workspace switch, backup export, open note/list, move item). | `components/assistant/*`, `ai/agent.ts` |
| Thought editor & Move | Tappable-word Reading View + full-height `visualViewport`-aware Thought editor with Caret toolbar (`Word/Char` steps, `Start/End`, `Select word`, `Undo/Redo`, `Dictate`, `A-/A+`), draft recovery, and saved-thought **Move** picker across workspaces. | `components/ThoughtTrain.tsx`, `components/ThoughtReadingView.tsx`, `components/ThoughtEditorSheet.tsx` |
| Proofread | Standalone modal launcher from Notes, Tasks, Links, Clipboard, and Reminders (`Proofread` and `Formatting` modes, clarification prompts, locked result with `Copy`, `Edit`, `Apply`). | `components/Proofread.tsx`, `proofread/prompt.ts` |
| Read aloud | Sentence-level Pause/Resume & Stop, 4-state local/online voice detection, `/home` first-arrival offline voice notice, and Settings **Read aloud** setup card. | `speech/tts.ts`, `speech/ReadAloudSettings.tsx`, `components/ReadAloudButton.tsx` |
| Landing & Sync safety | Four choices (`Continue local`, `Google Drive`, `Start afresh`, `Upload JSON`), `syncBeforeLeave()` guards on Exit & Sign out, overwrite guards on Start afresh & Upload JSON, page-hide flush, and quiet start recovery. | `pages/Landing.tsx`, `components/AccountPanel.tsx`, `sync/googleDriveSync.ts`, `sync/snapshot.ts` |
| Module stability | Resolved circular import (`db.ts` ↔ `session.ts`) via `src/auth/sessionUserId.ts` and serialized IndexedDB workspace switching (`workspaceSwitchChain`). | `src/auth/sessionUserId.ts`, `src/data/db.ts` |

## Assistant, Orb, Sync & Polish (Dec 2026)
- Phases 1–5, 6.1 (research), 6.3–6.4 (app actions), and 7 (visual/a11y polish, 360/390/430px phone verification, and dead `.ai-fab`/`.ai-panel`/`.pg-copy-fab`/`.assistant-tabs`/`.approval-*` CSS cleanup) of `docs/agent/PLAN_ASSISTANT_ORB.md`.
- Dark and light themes; `prefers-reduced-motion` coverage across Orb, ring, sheets, and thought tokens; per-component diagonal light sweep and responsive bottom tab bar.
- Workspaces (`Main (Global)` + custom nested workspaces): one IndexedDB per workspace, BYOK keys and AI provider shared across workspaces, Manage workspaces Archive/Unarchive (single & bulk with 6s Undo, archive toggle icon above filter box), JSON snapshots & Drive sync preserving archived workspaces cleanly, and `Main (Global)` God-workspace categorized views across Task lists, Notes, Links, Clipboard, Media, and Reminders opened directly from clickable Daily insights metrics (`src/data/globalWorkspace.ts`, `src/components/WorkspaceSwitcher.tsx`).

## Pending / approval-gated
- **Web search UI (`6.2`)**: Pending approval of per-provider web search table from `6.1`.
- **Other approval-gated items**: Word-snap selection (`1B.11`), Notes/Tasks reuse of `ThoughtEditorSheet`, desktop `beforeunload` warning (`1C.10`), `navigator.storage.persist()` (`1C.11`), Restore points DB (`1C.12`), Conflict resolution redesign & deletion tombstones (`1C.15–16`), Notes `Move note` handler (`5.1`), and Routing Issue 2.

## Wheel Typer (2026-12-12)
- New Panga app for mouse-wheel typing (`src/wheel/`, `src/components/apps/WheelTyperPanel.tsx`), a standalone `/wheel` window, a Menu item and a default Quick link.

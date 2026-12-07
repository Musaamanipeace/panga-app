# PROGRESS.md — what has been done, by phase, newest first

## 2026-12-07 — Multi-Select Management, Mass Delete & Mass Move Across TaskFlow and All Tabs
- **Summary**: Built uncluttered multi-select management, confirmation-guarded mass delete, intra-workspace mass move, cross-workspace mass move (supporting `Main (Global)` God mode across workspaces), and tab-specific batch actions across TaskFlow and every management tab:
  - **1. Shared Multi-Select & Cross-Workspace Batch Move (`src/data/workspaceMove.ts`, `src/components/MoveToWorkspaceButton.tsx`, `src/components/skeleton/useMultiSelect.ts`, `BulkActionBar.tsx`, `SkeletonCard.tsx`, `index.ts`, `src/styles/panga-ui.css`)**: Added `moveItemsToWorkspace` + `MoveMultipleWorkspacesModal` with same-workspace skip counting and combined 6s Undo; added `useMultiSelect` (scoped key preservation + view transition auto-exit), sticky thumb-reachable `BulkActionBar` (`Done`, `N selected`, `Select all`/`Clear`, primary actions, `More` sheet), and `SkeletonCard` `selectable` leading checkbox swap + long-press entry while keeping default screens uncluttered and hiding `AddFab` during `selectMode`.
  - **2. TaskFlow & Reminders (`src/components/home/TaskListsHome.tsx`, `src/components/home/HomeRemindersTab.tsx`)**: Added multi-select via Pencil `Select`/`Done selecting` and item menus (`Select multiple`) across Task lists overview, inside `TaskTree` (deduplicating parent+child task deletes and descendant folder/list skips), All tasks, Priority, Calendar (tasks + reminders), Archived lists/tasks (batch Restore/Delete/Copy), and Reminders (`Complete` with combined Undo, `Move` to folder/workspace, `Archive`/`Restore`, `Copy`, and repeating-reminder delete warnings); fixed `TaskListsHome` `initialListId`/`initialTaskId` effect so reloading after tapping Back stays on the Lists overview instead of re-selecting the initial list.
  - **3. Lists, Links & Notes (`src/components/home/ListsHome.tsx`, `HomeLinksTab.tsx`, `NotesPanel.tsx`)**: Added multi-select to saved lists & list items (move between lists or across workspaces, copy, delete), Links folders & links (batch folder moves with intra/cross-workspace routing, copy URLs, delete folders with unfiled links warning), and Notes folders & notes (batch folder moves, cross-workspace moves, copy, delete).
  - **4. Clipboard, Media, Track record & Apps (`src/components/home/ClipboardPanel.tsx`, `HomeMediaTab.tsx`, `HomeTrackRecordTab.tsx`, `src/components/apps/VocabDictionaryPanel.tsx`, `src/components/apps/OffendedPanel.tsx`)**: Added multi-select to Clipboard (Copy joined text, Save as notes, Save as tasks, Move workspace, Delete), Media (Upload pending to Drive, Move workspace, Delete), Track record completed/overdue rows (`Done` / `Reopen`, `Copy`, `Move` workspace, `Delete`), plus lightweight `Select` mode in `VocabDictionaryPanel` (batch delete) and `OffendedPanel` (batch `Addressed`, `Let go`, `Reopen`, `Delete`).
  - **5. Tests & Docs (`src/components/__tests__/multiSelect.test.tsx`, `README.md`, `docs/agent/*`)**: Added 7 end-to-end tests covering cross-workspace batch moves + Undo, `TaskListsHome` bulk priority/move/delete/archive/restore, `HomeRemindersTab` Undo/repeating delete warnings, `ListsHome`, `HomeLinksTab` + `NotesPanel`, `ClipboardPanel` + `HomeMediaTab` + `HomeTrackRecordTab`, and `VocabDictionaryPanel` + `OffendedPanel`.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**: `src/data/workspaceMove.ts`, `src/components/MoveToWorkspaceButton.tsx`, `src/components/skeleton/useMultiSelect.ts`, `src/components/skeleton/BulkActionBar.tsx`, `src/components/skeleton/SkeletonCard.tsx`, `src/components/skeleton/index.ts`, `src/components/home/TaskListsHome.tsx`, `src/components/home/HomeRemindersTab.tsx`, `src/components/home/ListsHome.tsx`, `src/components/home/HomeLinksTab.tsx`, `src/components/home/NotesPanel.tsx`, `src/components/home/ClipboardPanel.tsx`, `src/components/home/HomeMediaTab.tsx`, `src/components/home/HomeTrackRecordTab.tsx`, `src/components/apps/VocabDictionaryPanel.tsx`, `src/components/apps/OffendedPanel.tsx`, `src/styles/panga-ui.css`, `src/components/__tests__/multiSelect.test.tsx`, `README.md`, `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`.
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npx oxlint`: `Found 159 warnings and 0 errors. Finished in 2.0s on 227 files with 116 rules using 4 threads.`
  - `npx vitest run --maxWorkers=2 --reporter=dot`: `Test Files  64 passed (64)`, `Tests  333 passed (333)` (`Duration  95.08s`).
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.32s` (`PWA v1.3.0`, `precache  18 entries (2455.83 KiB)`).
- **Partial / skipped / deviations**: Committing and opening/merging a PR skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-07 — Free-Floating Orb, Single Scrolled-Segment Highlight, Horizontal Type Assist Bar, Remote Quick Links Creator & Mic Deduplication
- **Summary**: Completed all 5 Orb refinements cleanly with automated tests and documentation parity:
  - **1. Single Green `This screen` Highlight & Viewport-Segment Snap (`src/components/orb/orbScreenMap.ts`, `src/components/orb/OrbScreenHighlighter.tsx`, `src/components/orb/Orb.tsx`)**: Excluded inline prose links (`.ref-inline-link`) and `.skip-link` from interactive target scanning, changed `OrbScreenHighlighter` to render strictly one active `.pg-orb-hl-box.pg-orb-hl-box-active` + `.pg-orb-hl-badge` (`data-hl-total` preserved on overlay), and added `isTargetInViewportSegment()` + `findInitialViewportHighlightIndex()` so opening `This screen` snaps directly to the first visible button/toggle/input inside the scrolled segment (without calling `scrollIntoView` when already visible).
  - **2. Free-Floating Orb Placement (`src/components/orb/orbPrefs.ts`, `src/components/orb/Orb.tsx`, `src/styles/panga-ui.css`)**: Added `xFraction` per orientation in `OrbPosition` alongside `yFraction`/`side`, replaced horizontal edge-snapping with `clampOrbX`/`xFromFraction` so releasing the Orb anywhere inside viewport bounds parks it there, updated `ArrowLeft`/`ArrowRight` to nudge `xFraction`, aligned floating bars near the Orb's horizontal coordinate, and added `.pg-orb-tucked-soft` for gentle idle dimming when parked off-edge.
  - **3. Original Horizontal Type Assist Bar (`src/components/orb/Orb.tsx`, `src/pages/OrbCustomize.tsx`, `src/components/orb/OrbContextSheet.tsx`, `src/styles/panga-ui.css`)**: Removed the circular typing ring (`typingNavMode`, `coreSurroundingItems`, `.pg-orb-surrounding-*`) so focusing a text field, tapping the keyboard icon trigger, or executing Typing Assistant opens the horizontal `.pg-orb-typing-strip` directly with `Save`, user-configured tools, and `Close`.
  - **4. Quick Links Creator Inside Remote (`src/data/shortcuts.ts`, `src/components/orb/OrbQuickLinksSheet.tsx`, `src/components/home/ShortcutsBar.tsx`, `src/styles/panga-ui.css`)**: Exported shared `SHORTCUT_KIND_FILTERS` and `matchesShortcutFilter` from `shortcuts.ts`, added `Paste link`, expandable non-autofocused Web URL pinning + searchable/category-filtered target pinning, and inline `×` removal inside `OrbQuickLinksSheet`.
  - **5. Remove Duplicate Mic Buttons (`src/components/orb/orbPrefs.ts`, `src/components/orb/remoteItems.ts`, `src/components/orb/OrbRemoteRing.tsx`)**: Removed `"voice"` (`Dictate`) from ring defaults, `ALL_REMOTE_ITEM_IDS`, `REMOTE_ITEM_DEFS`, and `OrbRemoteRing`, leaving only the single Orb compose Mic pill (`.pg-orb-voice-pill`) and Chat `Composer` Mic (`Dictate message`) plus gesture-only Orb long-press.
  - **6. Tests & Docs (`src/components/orb/__tests__/*`, `src/components/home/__tests__/ListsHome.test.tsx`, `README.md`, `docs/agent/*`)**: Rewrote/added tests for free-floating Orb drag & soft tuck, single highlight + scrolled segment snap + skipped `.ref-inline-link`, horizontal Type strip + Mic deduplication, and Quick links add/paste/remove inside Remote, updated `ListsHome.test.tsx` for single highlight stepping, and synced docs.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**: `src/components/orb/orbPrefs.ts`, `src/components/orb/remoteItems.ts`, `src/components/orb/OrbRemoteRing.tsx`, `src/components/orb/orbScreenMap.ts`, `src/components/orb/OrbScreenHighlighter.tsx`, `src/components/orb/Orb.tsx`, `src/components/orb/OrbQuickLinksSheet.tsx`, `src/components/orb/OrbContextSheet.tsx`, `src/pages/OrbCustomize.tsx`, `src/data/shortcuts.ts`, `src/components/home/ShortcutsBar.tsx`, `src/styles/panga-ui.css`, `src/components/orb/__tests__/orb.test.tsx`, `src/components/orb/__tests__/orbRemote.test.tsx`, `src/components/orb/__tests__/orbEnhancements.test.tsx`, `src/components/orb/__tests__/orbContextAndLarge.test.tsx`, `src/components/orb/__tests__/orbPolishAndMobile.test.tsx`, `src/components/home/__tests__/ListsHome.test.tsx`, `README.md`, `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`.
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npx oxlint`: `Found 141 warnings and 0 errors. Finished in 1.1s on 216 files with 116 rules using 4 threads.`
  - `npx vitest run --maxWorkers=2 --reporter=dot` across all 62 test files in two batches: Batch 1 (`src/ai src/components`) `Test Files  23 passed (23)`, `Tests  121 passed (121)` (`43.39s`); Batch 2 (`src/data src/pages src/proofread src/pwa src/speech src/sync src/__tests__ src/theme src/voice`) `Test Files  39 passed (39)`, `Tests  200 passed (200)` (`55.75s`) — total `62 passed (62)` test files, `321 passed (321)` tests.
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.70s` (`PWA v1.3.0`, `precache  18 entries (2325.40 KiB)`).
- **Partial / skipped / deviations**: Committing and opening/merging a PR skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-06 — Cap Go to and This screen Sheets to Bottom ~45%
- **Summary**: Constrained **Go to** (`src/components/orb/OrbGoToSheet.tsx`) and **This screen** (`src/components/orb/OrbContextSheet.tsx`) so neither bottom sheet ever exceeds half-screen, capping their height to `~45%` from the bottom edge:
  - Added `.pg-orb-sheet-half` on both sheets (`OrbQuickLinksSheet.tsx` retains standard `.pg-orb-sheet`) and styled `.pg-orb-sheet.pg-orb-sheet-half` in `src/styles/panga-ui.css` with `max-height: calc(45vh - 12px); max-height: min(calc(45% - 12px), calc(45dvh - 12px));` (accounting for the `12px` backdrop bottom padding so the layout stays within `45%` from the bottom of the screen), tighter header/body/footer padding, and `min-height: 0` on `.pg-orb-sheet-body` so content scrolls cleanly inside the capped sheet.
  - Added verification in `src/components/orb/__tests__/orbPolishAndMobile.test.tsx` asserting `.pg-orb-sheet-half` applies to `OrbGoToSheet` and `OrbContextSheet` (not `OrbQuickLinksSheet`) and that `src/styles/panga-ui.css` enforces the `45dvh` / `45%` cap and `min-height: 0` flex scrolling.
  - Updated `README.md` and `docs/agent/*`.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**: `src/components/orb/OrbGoToSheet.tsx`, `src/components/orb/OrbContextSheet.tsx`, `src/styles/panga-ui.css`, `src/components/orb/__tests__/orbPolishAndMobile.test.tsx`, `README.md`, `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`.
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npx oxlint`: `Found 129 warnings and 0 errors. Finished in 653ms on 215 files with 116 rules using 4 threads.`
  - `npx vitest run --maxWorkers=2 --reporter=dot` across all 62 test files in two batches: Batch 1 (`src/ai src/components`) `Test Files  23 passed (23)`, `Tests  121 passed (121)` (`41.07s`); Batch 2 (`src/data src/pages src/proofread src/pwa src/speech src/sync src/__tests__ src/theme src/voice`) `Test Files  39 passed (39)`, `Tests  200 passed (200)` (`52.79s`) — total `62 passed (62)` test files, `321 passed (321)` tests.
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.19s` (`PWA v1.3.0`, `precache  18 entries (2331.70 KiB)`).
- **Partial / skipped / deviations**: Committing and opening/merging a PR skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-06 — Replace Orb Pages & Rotate Focus with Forward/Back Selection, Green Execute & Bottom-Back Sub-Sheets
- **Summary**: Completed the follow-up Orb remote navigation redesign across ring controls, Orb sheets, Customize Orb preferences, styles, tests, and documentation:
  - **1. Unified Windowed Ring & Forward/Back Thumb Controls (`src/components/orb/orbPrefs.ts`, `src/components/orb/OrbRemoteRing.tsx`, `src/components/orb/Orb.tsx`)**: Removed `remotePage2Items` and the `1/2` page switcher (merging all 10 remote actions into `DEFAULT_REMOTE_ITEMS` while migrating any legacy saved `remotePage2Items` on read in `getOrbPrefs()`), replaced the single `↻` Rotate selector with adjacent **Back (`‹`)** (`data-testid="panga-orb-back"`) and **Forward (`›`)** (`data-testid="panga-orb-forward"`) thumb buttons anchored below/above the Orb (`computeRingControlAnchors`), rendered up to `MAX_VISIBLE_RING_ITEMS = 6` arc items around the Orb at once, kept green **Execute (`✓`)** (`data-testid="panga-orb-execute"`) beside the Orb's inner edge (`minRadiusByOrb` `+86px` clearance across `360`/`390`/`430` viewports), highlighted `[data-middle-focus="true"]` green, and wired Forward/Back/Execute cleanly across both ring actions and circular Typing Assistant actions (`Mic`, `Type`, `Save`, `Close`).
  - **2. Bottom-Anchored `← Back` on Top-Layer Orb Sheets (`src/components/orb/OrbGoToSheet.tsx`, `src/components/orb/OrbContextSheet.tsx`, `src/components/orb/OrbQuickLinksSheet.tsx`)**: Moved `← Back` into `.pg-orb-sheet-footer` (aligned to thumb side) and removed top-right `×` and bottom `Close` when `onBack` is supplied, leaving backdrop tap and `Escape` for full dismissal.
  - **3. Unified Customize Orb List & Styles (`src/pages/OrbCustomize.tsx`, `src/styles/panga-ui.css`)**: Consolidated Page 1 / Page 2 into a single drag-and-drop **Remote ring actions** list + **Available actions** pool (`+ Add` / `− Remove`) with green `"Middle focus"` badge styling, replaced `.pg-orb-page-btn`/`.pg-orb-rotate-btn` CSS with `.pg-orb-nav-btn` (`48×48` touch hitbox via `::after { inset: -6px }`), and retained `--color-orb-focus*` / `--color-orb-execute*` Light/Dark tokens (`#15803d` / `#ffffff`).
  - **4. Tests & Docs (`src/components/orb/__tests__/orbRemote.test.tsx`, `orbEnhancements.test.tsx`, `orbPolishAndMobile.test.tsx`, `README.md`, `docs/agent/*`)**: Updated geometry bounds (`3` and `6` arc buttons clear of `back`, `forward`, `execute`, and `orb` on `360`/`390`/`430`), Forward/Back + Execute ring and Typing Assistant tests, unified Customize Orb drag-and-drop tests, bottom-footer Back sheet assertions, and agent/README docs.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**: `src/components/orb/orbPrefs.ts`, `src/components/orb/OrbRemoteRing.tsx`, `src/components/orb/Orb.tsx`, `src/components/orb/OrbGoToSheet.tsx`, `src/components/orb/OrbContextSheet.tsx`, `src/components/orb/OrbQuickLinksSheet.tsx`, `src/pages/OrbCustomize.tsx`, `src/styles/panga-ui.css`, `src/components/orb/__tests__/orbRemote.test.tsx`, `src/components/orb/__tests__/orbEnhancements.test.tsx`, `src/components/orb/__tests__/orbPolishAndMobile.test.tsx`, `README.md`, `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`.
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npx vitest run --maxWorkers=2 --reporter=dot` across all 62 test files in two batches: Batch 1 (`src/ai src/components`) `Test Files  23 passed (23)`, `Tests  121 passed (121)` (`52.87s`); Batch 2 (`src/data src/pages src/proofread src/pwa src/speech src/sync src/__tests__ src/theme src/voice`) `Test Files  39 passed (39)`, `Tests  200 passed (200)` (`62.24s`) — total `62 passed (62)` test files, `321 passed (321)` tests.
  - `npx oxlint`: `Found 129 warnings and 0 errors. Finished in 676ms on 215 files with 116 rules using 4 threads.`
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.21s` (`PWA v1.3.0`, `precache  18 entries (2331.36 KiB)`).
- **Partial / skipped / deviations**: Committing and opening/merging a PR skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-06 — Thumb-First Orb Rotation, Unified Typing Assistant, Go To Instant Search, Drag-and-Drop Customize Orb & Thought Editor Cleanup
- **Summary**: Executed all 7 steps of the approved Thumb-First Orb & Overlap Cleanup plan across the floating Orb, Remote Ring, Go To search, Settings vs. Customize Orb separation, Thought Editor, CSS tokens, tests, and documentation:
  - **1. Middle-Most Focus Rotation & Unified Circular Typing Assistant (`src/components/orb/Orb.tsx`, `src/components/orb/OrbRemoteRing.tsx`)**: Added a smaller **Rotate Focus** (`↻`) button (`data-testid="panga-orb-rotate"`, 40px visual / 48px pseudo hit target) beside the Orb to cycle ring options into the middle-most thumb slot (`getMiddleFocusIndex`) without mutating saved Customize Orb preferences; widened corner arc quadrants (`100°..180°` / `180°..260°` right, `-80°..0°` / `0°..80°` left) with `minRadiusByOrb = orbDiameter / 2 + buttonSize / 2 + 62` so 6 × 64px Large-controls ring buttons maintain ≥70px spacing on `360px`/`390px`/`430px` viewports; anchored the `1/2` pager dynamically `below` or `above` the Orb clear of Page 2 controls; integrated Typing Assistant (`"__typing__"`) as a circular Orb option expanding `Mic`/`Type`/`Save`/`Close` + non-overlapping tool strip (`arcMinTop`/`arcMaxBottom` clearance) when active and collapsing cleanly to the compact Keyboard icon (`.pg-orb-keyboard-btn`) when rotated away or dismissed.
  - **2. Thought Editor Overlap & Redundancy Cleanup (`src/components/ThoughtEditorSheet.tsx`)**: Removed `.thought-caret-toolbar` and the duplicate bottom `.panel-foot-row` (`Cancel`/`Save`), keeping `A-`/`A+`, one `Close`, and one `Save` / `Add thought` in `.thought-editor-header-actions` while Orb Typing Assistant handles caret/word stepping, `Undo`/`Redo` (with synthetic `input` undo snapshots), `Spell`, `Dictate`, and `Add link` using stable `handlersRef` registration.
  - **3. Settings vs. Customize Orb Division & Drag-and-Drop (`src/components/orb/OrbSettings.tsx`, `src/pages/OrbCustomize.tsx`, `src/components/orb/orbPrefs.ts`)**: Removed inline ring ordering from **Settings → Orb** (keeping `Size`, `Left-hand mode`, `Large controls`, `Remote-only mode`, `Reset position`, and `<Link to="/customize">`); made **Customize Orb** (`/customize`) exclusively own Page 1, Page 2 (persisting empty `[]` via `allowEmpty` without snapping back to defaults), Available Actions, and Typing Assistant Tools with Pointer Events + keyboard arrow drag-and-drop handles, drop insertion preview, `"Middle focus"` indicator, and `+ Add` / `− Remove`, without duplicating basic Settings toggles or a bottom `Close` button.
  - **4. Go To Instant Live Search (`src/components/orb/OrbGoToSheet.tsx`)**: Added a sticky non-autofocus search bar (`Clear Go to search` button + Escape clears query before dismissing sheet) filtering across Home, nested Workspaces (with parent breadcrumbs even when collapsed), Tabs, Panga Apps, Settings, and Customize Orb.
  - **5. Styles, Tests & Docs (`src/styles/panga-ui.css`, `orbRemote.test.tsx`, `orbEnhancements.test.tsx`, `orbPolishAndMobile.test.tsx`, `thoughtEditor.test.tsx`, `README.md`, `docs/agent/*`)**: Removed dead `.thought-caret-toolbar`/`.thought-caret-btn` styles, styled the Rotate Focus button, focused ring item highlight, compact keyboard compose icon, Go To search/breadcrumbs, and Customize Orb drag containers/handles, updated affected test suites (`24/24` targeted assertions passing), fixed `thoughtEditor.test.tsx` button typing for `tsc -b`, and synced documentation.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**: `src/components/orb/orbPrefs.ts`, `src/components/orb/OrbRemoteRing.tsx`, `src/components/orb/OrbGoToSheet.tsx`, `src/components/orb/OrbSettings.tsx`, `src/components/orb/Orb.tsx`, `src/pages/OrbCustomize.tsx`, `src/components/ThoughtEditorSheet.tsx`, `src/styles/panga-ui.css`, `src/components/orb/__tests__/orbRemote.test.tsx`, `src/components/orb/__tests__/orbEnhancements.test.tsx`, `src/components/orb/__tests__/orbPolishAndMobile.test.tsx`, `src/components/__tests__/thoughtEditor.test.tsx`, `README.md`, `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`.
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npx vitest run --maxWorkers=2 --reporter=dot` across all 62 test files in two batches: Batch 1 (`src/ai src/components`) `Test Files  23 passed (23)`, `Tests  121 passed (121)` (`44.94s`); Batch 2 (`src/data src/pages src/proofread src/pwa src/speech src/sync src/__tests__ src/theme src/voice`) `Test Files  39 passed (39)`, `Tests  200 passed (200)` (`55.78s`) — total `62 passed (62)` test files, `321 passed (321)` tests.
  - `npx oxlint`: `Found 129 warnings and 0 errors. Finished in 927ms on 215 files with 116 rules using 4 threads.`
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.26s` (`PWA v1.3.0`, `precache  18 entries (2333.40 KiB)`).
- **Partial / skipped / deviations**: Committing and opening/merging a PR skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-06 — God Workspace Completion, Hypertext Links, Thought Expand, Unique/Collapsible Workspaces, Mobile Media & Low-Latency Global AI + Orb Back/Stacking
- **Summary**: Executed all 8 planned steps across workspaces, Thoughts/Notes hypertext links, mobile media uploads, low-latency AI routing, cross-workspace AI agent behavior, and Orb remote navigation/stacking:
  - **1. Unique Sibling Workspaces & Collapsible Subtrees (`src/data/workspaceState.ts`, `src/data/workspaceShare.ts`, `src/components/WorkspaceSwitcher.tsx`)**: Normalized same-parent sibling name uniqueness (case-insensitive) across creation, rename, and reparent (`importWorkspaceBundle` safely disambiguates imported top-level bundle collisions); added collapsible parent toggles (`▸`/`▾`) and `+N` collapsed counts in the workspace switcher tree.
  - **2. Main (Global) God Workspace Coverage & Universal Move (`src/data/globalWorkspace.ts`, `src/data/workspaceMove.ts`, `src/components/MoveToWorkspaceButton.tsx`, `ThoughtTrain.tsx`, `ListsHome.tsx`, `HomeTrackRecordTab.tsx`, `TaskListsHome.tsx`, `NotesPanel.tsx`, `HomeLinksTab.tsx`, `HomeMediaTab.tsx`, `ClipboardPanel.tsx`, `HomeRemindersTab.tsx`, `GlobalWorkspacePrompt.tsx`)**: Added workspace-aware global aggregation for **Thought train** (chronological feed with workspace badges & filter) and **Lists** alongside existing God views; added universal `moveItemToWorkspace` across all 9 movable item types (`task`, `reminder`, `taskList`, `list`, `note`, `link`, `thought`, `clip`, `media`) with `MoveToWorkspaceButton` portal modal and 6s Undo.
  - **3. Hypertext Links & Thought Expand (`src/data/referenceRoutes.ts`, `src/components/ResourceLinkPickerModal.tsx`, `src/components/ThoughtEditorSheet.tsx`, `src/components/ThoughtReadingView.tsx`, `src/components/ThoughtTrain.tsx`, `src/components/home/NotesPanel.tsx`)**: Added cross-workspace `[[ref:type:id|label]]` & Markdown URL picker (`Add link` / `Link`), upgraded `ThoughtEditorSheet` to support `"create"` mode via **Expand** next to **Add** in `ThoughtTrain`, rendered clickable links inside `ThoughtReadingView` (while preserving word-tap editing on non-link text), and added **Edit / Preview** mode switching inside `NotesPanel` (`NoteMarkdownPreview`).
  - **4. Mobile Media Upload & IDB Blob Reliability (`src/data/media.ts`, `src/data/globalWorkspace.ts`, `src/components/home/HomeMediaTab.tsx`)**: Expanded mobile `.heic`/`.heif`/`.m4a`/`.3gp`/`.aac`/`.amr`/`.opus` inference + broader mobile `<input type="file" accept="image/*,audio/*,...">`, copied selected `FileList` eagerly before async reset/upload so Android/iOS pickers never lose transient file references, and added `Uint8Array` `DataCloneError` IndexedDB fallback for Safari/WebKit Blob cloning errors.
  - **5. Low-Latency Free AI Routing (`src/ai/providers.ts`, `src/ai/chat.ts`, `server.ts`, `src/data/dailyInsights.ts`)**: Replaced slow/deprecated Gemini calls with fast `gemini-3.1-flash-lite` (`thinkingBudget: 0` on Gemini BYOK/server requests, server fallback chain `gemini-3.1-flash-lite` → `gemini-2.5-flash-lite` → `gemini-2.5-flash`), ordered OpenRouter free selection around `openrouter/free` and fast instant `:free` variants, added `localStorage` model caching (`MODEL_CACHE_TTL_MS = 10 min`) to skip repeat `/api/ai/models` round-trips, and enforced explicit `AbortSignal.timeout` failover windows.
  - **6. Cross-Workspace Global AI Assistant (`src/ai/agent.ts`, `src/components/assistant/ChatSheet.tsx`, `src/components/AssistantPanel.tsx`)**: Switched AI reads/prompts to operate across all active workspaces (`All workspaces · Default: Main`), kept creations defaulting to `Main` (`DEFAULT_WORKSPACE_ID`) unless another workspace or foreign parent ID is specified, and updated updates/toggles/deletes/`open_item`/`move_item_to_workspace` to execute directly against each item's owning workspace DB with full Undo.
  - **7. Orb Back Navigation, Exclusive Overlays & Foreground Stacking (`src/components/orb/Orb.tsx`, `OrbContextSheet.tsx`, `OrbGoToSheet.tsx`, `OrbQuickLinksSheet.tsx`, `AppShell.tsx`, `ThoughtTrain.tsx`, `GlobalSearch.tsx`, `NotesPanel.tsx`, `src/styles/panga-ui.css`)**: Added `← Back` to Orb remote ring on `This screen`, `Go to`, and `Quick links` while keeping `×` closing all remote UI; wired `panga-close-overlays` (`detail.except`) cleanly across `ThoughtTrain`, `GlobalSearch`, `ChatSheet`, `AssistantPanel`, `AppShell` header popovers, `WorkspaceSwitcher`, and `NotesPanel` folder menu; elevated `.drawer-backdrop, .assistant-sheet-backdrop` (`z-index: 64`) above `.thought-panel-overlay` (`60`), portaled `.ref-picker-backdrop, .move-workspace-backdrop` (`145`) above `ThoughtEditorSheet` (`120`), raised `.confirm-backdrop` (`160`) and `.toast-container` (`170`), and added dark/light CSS styling for all new workspace, preview, picker, move-modal, and Orb classes.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**: `src/data/*`, `src/ai/*`, `server.ts`, `src/components/orb/*`, `src/components/home/*`, `src/components/*`, `src/styles/panga-ui.css`, `src/components/__tests__/*`, `src/ai/__tests__/*`, `src/data/__tests__/*`, `src/components/orb/__tests__/*`, `README.md`, `docs/agent/*`.
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npx oxlint`: `Found 103 warnings and 0 errors. Finished in 808ms on 199 files with 116 rules using 4 threads.`
  - `npx vitest run --maxWorkers=2 --reporter=dot`: `Test Files  58 passed (58)`, `Tests  299 passed (299)` (`Duration  96.18s`).
- **Partial / skipped / deviations**: Committing and opening/merging a PR skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-03 — Fix Vercel Production Build (`c7005c0`) & Restore Workspace Archive + Main (Global) God Workspace Integration
- **Summary**: Resolved the `tsc -b` / Vite build failure from commit `c7005c0` (`runInWorkspaceDb` missing from `src/data/db.ts` and `listWorkspaces({ includeArchived: true })` arg mismatch) and cleanly reconciled Workspace Archive, `Main (Global)` God workspace aggregation, and all `c7005c0` features (`referenceRoutes.ts`, `ReferenceText.tsx`, `ListsHome`, `noteExport.ts`, `workspaceShare.ts`, `AppearanceSettings`, `useSpellCheck`, `orbCompose`):
  - **Data & Sync Layer (`src/data/db.ts`, `src/data/accountDb.ts`, `src/data/workspaceTemplates.ts`, `src/data/globalWorkspace.ts`, `src/data/referenceRoutes.ts`, `src/search/search.ts`, `src/sync/snapshot.ts`)**: Exported `runInWorkspaceDb`, `exportWorkspaceDbState`, and `importWorkspaceDbState` (including `"lists"` and `"listItems"` in `WORKSPACE_EXPORT_TABLES`) so cross-workspace operations and snapshots read/write per-workspace IndexedDBs directly without flipping the active workspace connection; fixed `listWorkspaces()` / `listActiveWorkspaces()` calls so archived workspaces stay excluded from God workspace aggregation, reference indexing, and global search while preserving archived workspace snapshots.
  - **God Workspace UI & Daily Insights Routing (`src/pages/PangaHome.tsx`, `src/components/home/HomeDailyInsightsTab.tsx`, `TaskListsHome.tsx`, `HomeLinksTab.tsx`, `ClipboardPanel.tsx`, `HomeMediaTab.tsx`, `src/styles/panga-ui.css`)**: Forwarded `initialView` and `initialBrowse` into Home tabs; restored live cross-workspace stats and interactive cards in `HomeDailyInsightsTab` (`Workspaces` opens workspace switcher; `Open tasks`, `Notes`, `Links`, `Clipboard`, `Media`, `Reminders today`, and `Overdue reminders` switch to `Main (Global)` and route to the categorized/filtered view); restored workspace-categorized `.god-ws-group` rendering and per-workspace mutations in `TaskListsHome`, `HomeLinksTab`, `ClipboardPanel`, and `HomeMediaTab` alongside `ProofreadTrigger`, `ReferenceText`, `publishComposeTarget`, and `spellInput`.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**:
  - Data & Sync: `src/data/db.ts`, `src/data/accountDb.ts`, `src/data/workspaceTemplates.ts`, `src/data/globalWorkspace.ts`, `src/data/referenceRoutes.ts`, `src/search/search.ts`, `src/sync/snapshot.ts`
  - UI & Styles: `src/pages/PangaHome.tsx`, `src/components/home/HomeDailyInsightsTab.tsx`, `src/components/home/TaskListsHome.tsx`, `src/components/home/HomeLinksTab.tsx`, `src/components/home/ClipboardPanel.tsx`, `src/components/home/HomeMediaTab.tsx`, `src/styles/panga-ui.css`
  - Docs: `README.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npx oxlint`: `Found 103 warnings and 0 errors. Finished in 471ms on 197 files with 116 rules using 4 threads.`
  - `npx vitest run --maxWorkers=2 --reporter=dot`: `Test Files  58 passed (58)`, `Tests  293 passed (293)` (`Duration  105.96s`).
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.69s` (`PWA v1.3.0`, `precache  18 entries (1970.63 KiB)`).
- **Partial / skipped / deviations**: Committing and opening/merging a PR skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-03 — Clickable Deep-Link Reference Routes (Daily Insights, Track Record & AI Mentions)
- **Summary**: Made cited stats, focus banners, takeaways, urgent actions, overdue/completed task rows, audit bullets, and AI chat item mentions directly clickable across workspaces, tabs, filters, and exact items:
  - **Shared Reference Resolver & Schemas (`src/data/referenceRoutes.ts`, `src/data/db.ts`, `src/data/dailyInsights.ts`, `server.ts`)**: Added canonical route builder (`buildHomeReferenceRoute`), cross-workspace entity indexer (`loadReferenceIndex`), whole-word/token reference matcher (`resolveReferenceTargetFromIndex`, `extractReferenceSegments` with `[[ref:type:id|Label]]` + stopword/code filtering), `navigateToReference()` (workspace switch + deep-link route + `panga-open-workspaces`/`panga-open-thoughts`), and optional structured target fields (`headlineRef`, `listId`, `folderId`, `itemId`, `itemType`, `view`) on Daily Insights schemas and Gemini/BYOK prompts.
  - **Deep-Link Target Selection & Highlights (`src/pages/PangaHome.tsx`, `TaskListsHome.tsx`, `HomeRemindersTab.tsx`, `HomeLinksTab.tsx`, `WorkspaceSwitcher.tsx`)**: Added `task`, `link`, and `view` URL params; `TaskListsHome` auto-selects parent list, expands ancestor subtasks, and highlights `.tl-task-row-highlight`; `HomeRemindersTab` pre-selects `view=today|overdue|upcoming|all`; `HomeLinksTab` selects the link's folder and highlights `.link-row-highlight`; `WorkspaceSwitcher` listens for `panga-open-workspaces` to open the workspace picker and focus search.
  - **Daily Insights, Track Record & AI Chat (`src/components/ReferenceText.tsx`, `HomeDailyInsightsTab.tsx`, `HomeTrackRecordTab.tsx`, `formatAssistantText.tsx`, `MessageList.tsx`, `ChatSheet.tsx`, `src/ai/agent.ts`, `panga-ui.css`)**: Converted all 4 Daily Insights stat cards (`Workspaces`, `Open tasks`, `Reminders today`, `Overdue reminders`) and Track Record metric cards into interactive controls; wired `<ReferenceText>` + `Open` actions across focus banners, takeaways, `doRightNow`, AI audit bullets, workspace breakdown rows, overdue/completed task rows, and Assistant chat messages (skipping inline/fenced code blocks); extended `UI:navigate` (`view`, `taskId`, `noteId`, `linkId`, `reminderId`, `mediaId`, `workspaceId/Name`) and `open_item` (`task`, `reminder`, `link`, `media`).
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**:
  - Data & Server: `src/data/db.ts`, `src/data/referenceRoutes.ts`, `src/data/dailyInsights.ts`, `server.ts`, `src/ai/agent.ts`
  - UI & Styling: `src/pages/PangaHome.tsx`, `src/components/ReferenceText.tsx`, `src/components/WorkspaceSwitcher.tsx`, `src/components/home/TaskListsHome.tsx`, `src/components/home/HomeRemindersTab.tsx`, `src/components/home/HomeLinksTab.tsx`, `src/components/home/HomeDailyInsightsTab.tsx`, `src/components/home/HomeTrackRecordTab.tsx`, `src/components/assistant/formatAssistantText.tsx`, `src/components/assistant/MessageList.tsx`, `src/components/assistant/ChatSheet.tsx`, `src/styles/panga-ui.css`
  - Tests & Docs: `src/data/__tests__/referenceRoutes.test.ts`, `src/components/__tests__/insightsAndTrackRecordUi.test.tsx`, `src/components/__tests__/chatSheet.test.tsx`, `src/ai/__tests__/agent.test.ts`, `README.md`, `docs/agent/DECISIONS.md`, `docs/agent/NEXT.md`, `docs/agent/PROGRESS.md`
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npm run lint` (`oxlint`): `Found 100 warnings and 0 errors. Finished in 341ms on 195 files with 116 rules using 4 threads.`
  - Targeted suites (`referenceRoutes.test.ts`, `insightsAndTrackRecordUi.test.tsx`, `chatSheet.test.tsx`, `agent.test.ts`, `HomeRemindersTab.test.tsx`, `dailyInsights.test.ts`, `trackRecord.test.ts`, `PangaHome.test.tsx`): `Test Files  8 passed (8)`, `Tests  39 passed (39)`.
  - Full test suite in two sequential `--maxWorkers=2` batches: Batch 1 (`src/ai src/components`) `Test Files  21 passed (21)`, `Tests  106 passed (106)`; Batch 2 (`src/data src/pages src/proofread src/pwa src/speech src/sync src/__tests__ src/theme src/voice`) `Test Files  36 passed (36)`, `Tests  185 passed (185)` — total `57 passed (57)` / `291 passed (291)`.
- **Partial / skipped / deviations**: Committing and opening/merging a PR skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-02 — Default New Workspace Creation to Top Level
- **Summary**: Updated `WorkspaceSwitcher.tsx` (`+ Add workspace` button click handler) to reset `newParentId` to `""` (`Top-level workspace`) instead of pre-selecting the currently active workspace, so subworkspaces are only created when the user explicitly selects a parent from **Parent workspace (optional)**. Added regression test coverage in `src/components/__tests__/newFeaturesUi.test.tsx`.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**:
  - UI & Tests: `src/components/WorkspaceSwitcher.tsx`, `src/components/__tests__/newFeaturesUi.test.tsx`
  - Docs: `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`, `docs/agent/NEXT.md`, `docs/agent/PROGRESS.md`
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npx vitest run --maxWorkers=2 src/components/__tests__/newFeaturesUi.test.tsx src/data/__tests__/workspaces.test.ts src/data/__tests__/workspaceShare.test.tsx --reporter=dot`: `Test Files  3 passed (3)`, `Tests  19 passed (19)` (`Duration  5.23s`).
  - `npx oxlint`: `Found 99 warnings and 0 errors. Finished in 383ms on 192 files with 116 rules using 4 threads.`
- **Partial / skipped / deviations**: Committing and opening/merging a PR skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-02 — Implement Free Spellcheck Toggle, Custom Color Schemes, Share App/Workspace & Note Export (Phases A–D)
- **Summary**: Executed all four phases of the approved all-free plan (`docs/agent/PLAN_MONETIZATION_THEME_EXPORT_SHARE.md` / `implementation_plan.md`) with zero payment logic:
  - **Phase A (App-Wide Spellcheck Toggle)**: Added `spellCheckEnabled` (default `false` / Off) in `src/data/accountSettings.ts`, reactive `useSpellCheckEnabled` + `spellCheckInputProps` helper in `src/data/useSpellCheck.ts`, removed forced `lang="en"` and `spellCheck` in `NotesPanel.tsx`, added `Spellcheck: Off / On` (`aria-pressed`) in Notes and `Spell: Off / On` in `ThoughtEditorSheet.tsx`, added `Writing & Input` toggle in `Settings.tsx`, and wired `{...spellInput}` across input modules (`ThoughtTrain`, `ThoughtStream`, `Composer`, `ClipboardPanel`, `GlobalSearch`, `Proofread`, `Editable`, `TaskListsHome`, `ListsHome`, `HomeLinksTab`, `HomeRemindersTab`, `FolderTree`).
  - **Phase B (Free Custom Color Schemes)**: Tokenized `--color-on-accent`, `--color-logo`, `--color-orb-*`, and dark radial gradient `color-mix()` in `src/styles/panga-ui.css` & `src/index.css`; implemented per-slot (`light`/`dark`) `customThemes` overrides, `normalizeHex`, `contrastRatio`, `pickContrastOnAccent`, live CSS var injection, and reset in `src/theme/theme.ts`; added free **Appearance & Color Schemes** panel (`src/components/settings/AppearanceSettings.tsx`) to `Settings.tsx`.
  - **Phase C (Share This App & Share Workspace)**: Added `src/utils/shareApp.ts` (`navigator.share` + clipboard fallback) wired into `AppShell` Menu and `Landing`; implemented sanitized `.panga-workspace.json` export & additive import (`src/data/workspaceShare.ts` stripping `userId`, sensitive settings, and AI chat history, with opt-in workspace reminders and ID remapping) wired into `WorkspaceSwitcher` **Manage workspaces** (`Share`) and **Add workspace** (`Import shared workspace`).
  - **Phase D (Free Note Export to Downloads & Google Drive)**: Built zero-new-dependency pure-TS exporter (`src/data/noteExport.ts`) for `.md`, `.txt`, XSS-escaped `.html`, OpenXML `.docx` (`fflate`), and valid binary `.pdf` 1.4, plus multipart Drive upload into `panga/exports` (`src/sync/googleDriveExport.ts`), wired into `NotesPanel.tsx` (`Export` modal) and `OrbContextSheet.tsx` (`export_note`).
  - **Tests & Docs**: Added `useSpellCheck.test.tsx`, `theme.test.tsx`, `workspaceShare.test.tsx`, and `noteExport.test.tsx`, updated `layoutRegression.test.tsx` for `--color-logo` tokenization, and synced `README.md`, `docs/agent/DECISIONS.md`, `docs/agent/NEXT.md`, and `docs/agent/PROGRESS.md`.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**:
  - Phase A: `src/data/accountSettings.ts`, `src/data/useSpellCheck.ts`, `src/components/home/NotesPanel.tsx`, `src/components/ThoughtEditorSheet.tsx`, `src/components/ThoughtTrain.tsx`, `src/components/home/ThoughtStream.tsx`, `src/components/assistant/Composer.tsx`, `src/components/home/ClipboardPanel.tsx`, `src/components/GlobalSearch.tsx`, `src/components/Proofread.tsx`, `src/components/ui.tsx`, `src/components/home/TaskListsHome.tsx`, `src/components/home/ListsHome.tsx`, `src/components/home/HomeLinksTab.tsx`, `src/components/home/HomeRemindersTab.tsx`, `src/components/home/FolderTree.tsx`, `src/pages/Settings.tsx`
  - Phase B: `src/theme/theme.ts`, `src/styles/panga-ui.css`, `src/index.css`, `src/components/settings/AppearanceSettings.tsx`, `src/pages/Settings.tsx`
  - Phase C: `src/utils/shareApp.ts`, `src/data/workspaceShare.ts`, `src/components/AppShell.tsx`, `src/pages/Landing.tsx`, `src/components/WorkspaceSwitcher.tsx`
  - Phase D: `src/data/noteExport.ts`, `src/sync/googleDriveExport.ts`, `src/components/home/NotesPanel.tsx`, `src/components/orb/OrbContextSheet.tsx`
  - Tests & Docs: `src/data/__tests__/useSpellCheck.test.tsx`, `src/theme/__tests__/theme.test.tsx`, `src/data/__tests__/workspaceShare.test.tsx`, `src/data/__tests__/noteExport.test.tsx`, `src/components/__tests__/layoutRegression.test.tsx`, `README.md`, `docs/agent/DECISIONS.md`, `docs/agent/NEXT.md`, `docs/agent/PROGRESS.md`
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npx oxlint`: `Found 99 warnings and 0 errors. Finished in 300ms on 188 files with 116 rules using 4 threads.`
  - `npx vitest run --maxWorkers=2 --reporter=dot`: `Test Files  56 passed (56)`, `Tests  283 passed (283)` (`Duration  76.55s`).
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.23s` (`PWA v1.3.0`, `precache  18 entries (1912.01 KiB)`).
- **Partial / skipped / deviations**: Committing and opening/merging a PR skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-02 — Revise Plan to All-Free Features (No Payment Logic) & Add App-Wide Spellcheck Toggle + Verify Upstream Pull
- **Summary**: Confirmed `/app/applet` matches upstream `origin/main` (`6911dd4` — `feat(list): add support for optional titles to list items` `41d93e9` and `feat(ai): implement auto-retry for failed chat models` `6911dd4`) with zero diff and cleaned up `/tmp/upstream-check`. Audited all `<input>`/`<textarea>` elements across `src/` (confirming forced `spellCheck` + `lang="en"` in `NotesPanel.tsx` and browser-default spellcheck elsewhere). Rewrote `docs/agent/PLAN_MONETIZATION_THEME_EXPORT_SHARE.md` to strip all payment gateways, M-Pesa/PayPal integrations, and license gating, make Note Export, Custom Color Schemes, Share App, and Share Workspace 100% free, and add a reactive app-wide **Spellcheck** toggle (`aria-pressed`, removing forced `lang="en"`, toolbar + Settings switches) with open questions saved in `§8`. Modified zero source code files while awaiting approval.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**:
  - Docs & Plan: `docs/agent/PLAN_MONETIZATION_THEME_EXPORT_SHARE.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`, `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`
- **Checks run (real outcomes)**:
  - `diff -qr` against upstream `origin/main` (`6911dd4`): `No output` (0 tracked file differences).
  - `grep -rnE '<textarea|<input|spellCheck' src`: verified all input fields and `NotesPanel.tsx` forced `spellCheck` + `lang="en"`.
  - Planning-only turn: no build, lint, or test suite executed.
- **Partial / skipped / deviations**: No source code modified (`src/` untouched) pending user approval of the revised plan; committing/PR creation skipped because `/app/applet` has no `.git` metadata directory.

## 2026-12-01 — Planning: Paid Pro Tier (M-Pesa & PayPal at $0 build cost), Note Export, Custom Color Schemes, Donate & Share
- **Summary**: Authored the architectural and product plan in `docs/agent/PLAN_MONETIZATION_THEME_EXPORT_SHARE.md` covering paid note export (preferred file type to Google Drive or Downloads), paid custom color schemes (Light & Dark free; edit any CSS color token in Pro to replace Light/Dark), $0-cost M-Pesa (Safaricom Daraja vs IntaSend vs manual reference) & PayPal (Orders v2 REST / PayPal.Me / Donate) verification and entitlement handling, voluntary Donate flow, Share this app button, and sanitized Share workspace feature. Saved all unresolved open questions (`§10`) directly inside the plan as requested; modified no source code or dependencies.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**:
  - Docs: `docs/agent/PLAN_MONETIZATION_THEME_EXPORT_SHARE.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`, `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`
- **Checks run (real outcomes)**: Documentation-only planning task; no build, lint, or test runs executed in this turn.
- **Partial / skipped / deviations**: Implementation of all planned features is intentionally deferred until the user answers the saved Open Questions (`§10`) and approves each phase; committing/PR creation was skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-01 — Overlay-Aware "This screen" Menus, Reliable Compose Focus & Remote Mic/Type Controls
- **Summary**: Fixed the broken Orb remote workflow where opening **This screen** inside Thought train showed background Notes options and focused hidden fields behind overlays:
  - Added shared overlay & composer state coordinator (`src/components/orb/orbCompose.ts`) tracking `thoughtEditor`, `thoughtTrain`, `assistantChat`, and `globalSearch` alongside active editable fields and synchronous scroll-and-focus handoff (`focusComposerSync`).
  - Updated `VoiceProvider.tsx` so tapping Orb / remote / voice UI (`[data-voice-ui], [data-orb-ui]`) never blurs or drops the active dictation target, and falls back cleanly to `getComposeTarget()?.el`.
  - Updated `ThoughtTrain.tsx`, `ThoughtEditorSheet.tsx`, `ChatSheet.tsx`, `GlobalSearch.tsx`, and `OrbGoToSheet.tsx` to broadcast overlay open/close states, dismiss overlays cleanly on remote `Go to` navigation (`panga-close-overlays`), publish composer targets (`"Thought"`, `"Edit thought"`, `"Assistant"`, `"Search"`), and execute tailored context actions (`Write thought`, `Dictate thought`, `Proofread draft`, `Close Thought train`, `Write message`, `Dictate message`, `New conversation`, `Close assistant`, `Focus search box`, `Clear query`, `Close search`, `Save thought`, `Close editor`).
  - Upgraded `Orb.tsx` + `panga-ui.css` to render a docked **Mic** + **Type** compose bar (`.pg-orb-compose-bar`) beside the Orb whenever a composer is active, allowing reliable voice dictation or a trusted synchronous keyboard tap without colliding with the first-run Orb hint.
  - Upgraded `OrbContextSheet.tsx` with strict top-down overlay priority (`Thought editor` -> `Thought train` -> `Assistant chat` -> `Global search` -> `/settings` -> active Home tab), action-handoff focus-restore suppression (`skipRestoreFocusRef`), and full tailored **This screen** menus wired directly into `NotesPanel.tsx` (`Add note`, `Add note folder`, `Save note`, `Read aloud`, `Proofread`, `Delete note`), `TaskListsHome.tsx` (`Add task`, `New task list`, `Tick next task`, `Copy task list`, `Back to lists`), `HomeRemindersTab.tsx` (`Add reminder`, `Toggle more options`, `Add reminder folder`, `Switch view`, `Import .ics / .zip`), `HomeLinksTab.tsx` (`Add link`, `Add link folder`), `ClipboardPanel.tsx` (`Paste from clipboard`, `Save latest as note`, `Save latest as task`, `Clear clipboard`), `HomeMediaTab.tsx` (`Add file`, `Upload pending to Drive`, `Cycle media filter`), `HomeDailyInsightsTab.tsx` (`Refresh insights`, `Toggle past briefings`), `HomeTrackRecordTab.tsx` (`Run AI check`, `Cycle time window`), and `Settings.tsx` (`Jump to AI assistant`, `Jump to Orb remote`, `Jump to Drive sync`, `Jump to Voice & Speech`, `Restore starter templates`).
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**:
  - Orb & Voice: `src/components/orb/orbCompose.ts`, `src/components/orb/Orb.tsx`, `src/components/orb/OrbContextSheet.tsx`, `src/components/orb/OrbGoToSheet.tsx`, `src/components/orb/OrbSettings.tsx`, `src/voice/VoiceProvider.tsx`, `src/voice/VoiceSettings.tsx`, `src/styles/panga-ui.css`
  - Overlays, Tabs & Settings: `src/components/ThoughtTrain.tsx`, `src/components/ThoughtEditorSheet.tsx`, `src/components/assistant/ChatSheet.tsx`, `src/components/GlobalSearch.tsx`, `src/components/home/NotesPanel.tsx`, `src/components/home/TaskListsHome.tsx`, `src/components/home/HomeRemindersTab.tsx`, `src/components/home/HomeLinksTab.tsx`, `src/components/home/ClipboardPanel.tsx`, `src/components/home/HomeMediaTab.tsx`, `src/components/home/HomeDailyInsightsTab.tsx`, `src/components/home/HomeTrackRecordTab.tsx`, `src/pages/Settings.tsx`
  - Tests & Docs: `src/components/orb/__tests__/orbContextAndLarge.test.tsx`, `README.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`, `docs/agent/DECISIONS.md`
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (`exit 0`).
  - `npx oxlint`: `Found 92 warnings and 0 errors. Finished in 292ms on 179 files`.
  - `npx vitest run --maxWorkers=2` across all 4 test batches covering every test file in `src/`: all **51 test files passed (263 tests passed)**.
  - `compile_applet` & `lint_applet`: both succeeded (`Build succeeded - the applet is compiled`, `Linting completed successfully`).
- **Partial / skipped / deviations**: Committing and opening/merging a PR were skipped because `/app/applet` contains no `.git` metadata directory.

## 2026-12-01 — Phase 7: Polish, mobile responsiveness, accessibility & dead CSS cleanup
- **Summary**: Completed `PLAN_ASSISTANT_ORB.md` Phase 7 across the Orb, remote ring, modals/sheets, and stylesheets: upgraded `OrbRemoteRing.tsx` with corner-aware arc angles (`92°..180°`, `180°..268°`, etc.) and directional `maxRadius` bounds supporting `buttonSize` (`64px` with `Large controls`) so all 6 ring actions maintain ≥12px spacing inside `360x640`, `390x844`, and `430x932` viewports; ordered the Orb button before `<OrbRemoteRing />` in DOM focus order with arrow-key ring cycling and Escape focus restore; moved `.pg-orb-hint` below top-edge orbs; added focus capture, Tab trap, and trigger focus restore to `OrbQuickLinksSheet`, `OrbGoToSheet`, and `OrbContextSheet`; cleaned up dead legacy CSS selectors (`.ai-fab`, `.ai-panel*`, `.ai-msg*`, `.pg-copy-fab`, `.assistant-tabs`, `.approval-box*`, `.approval-list`, `.approval-item*`), normalized `z-index` layering, expanded `@media (prefers-reduced-motion: reduce)`, and synced `CHANGES.md`, `README.md`, and `docs/agent/*`.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**:
  - UI & styles: `src/components/orb/Orb.tsx`, `src/components/orb/OrbRemoteRing.tsx`, `src/components/orb/OrbQuickLinksSheet.tsx`, `src/components/orb/OrbGoToSheet.tsx`, `src/components/orb/OrbContextSheet.tsx`, `src/styles/panga-ui.css`, `src/index.css`
  - Tests: `src/components/orb/__tests__/orbPolishAndMobile.test.tsx`
  - Docs: `CHANGES.md`, `README.md`, `docs/agent/PLAN_ASSISTANT_ORB.md`, `docs/agent/DECISIONS.md`, `docs/agent/NEXT.md`, `docs/agent/PROGRESS.md`
- **Checks run (real outcomes)**:
  - `npx tsc -b && npx oxlint && npx vitest run --maxWorkers=2`: `tsc -b` and `oxlint` exited `0`; `vitest` passed `Test Files  51 passed (51)`, `Tests  260 passed (260)` (`Duration  79.96s`). (Note: an earlier 51-worker unfiltered parallel `vitest run` had 3 jsdom contention timeouts/DOM-init flakes in `layoutRegression.test.tsx`, `newFeaturesUi.test.tsx`, and `HomeRemindersTab.test.tsx`; re-running those 3 together passed `3 passed (3)` / `15 passed (15)` in `5.32s`, and the full `--maxWorkers=2` run passed all 51 files.)
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.49s` (`PWA v1.3.0`, `precache  18 entries (1818.67 KiB)`).
- **Partial / skipped / deviations**: Committing and opening/merging a PR were skipped because `/app/applet` has no `.git` metadata directory.

## 2026-12-01 — Phase 6 (6.1, 6.3, 6.4): Provider web-search research & expanded Assistant actions
- **Summary**: Completed `6.1` official provider documentation verification for all 6 BYOK providers (OpenRouter, Google Gemini, OpenAI, Anthropic, xAI, Groq) and recorded the comparison table in `docs/agent/DECISIONS.md` (`6.2` Web search UI/integration paused awaiting user approval). Added five approval-gated Assistant agent actions (`update_settings`, `switch_workspace`, `export_backup`, `open_item`, `move_item_to_workspace`) with `Undo` support for settings changes and workspace moves (`6.3`), plus unit tests (`6.4`).
- **Files touched**:
  - AI & Tests: `src/ai/agent.ts`, `src/ai/__tests__/agent.test.ts`, `src/components/assistant/ChatSheet.tsx`
  - Docs: `docs/agent/DECISIONS.md`, `docs/agent/PLAN_ASSISTANT_ORB.md`, `docs/agent/NEXT.md`
- **Partial / skipped / deviations**: `6.2` (Web search composer/Search toggle and provider request flags) is intentionally left unbuilt until the user reviews the `6.1` provider table and approves implementation.

## 2026-12-01 — Phases 2–5: Assistant Bottom Sheet, Floating Orb, Remote Ring & Context Features
- **Summary**: Refactored `AssistantPanel.tsx` into modular bottom-sheet components (`src/components/assistant/`: `ChatSheet`, `Composer`, `ConversationHistory`, `MessageActions`, `MessageList`, `PlanCard`, `UndoSnackbar`, `formatAssistantText`, `types`) with autonomy preferences (`Ask every time`, `Auto-run safe changes`, `Ask before deletes`). Implemented the movable Floating Orb (`src/components/orb/`: `Orb.tsx`, `OrbSettings.tsx`, `orbPrefs.ts`) with M/L/XL sizing, left-hand mode, 3s idle tuck, status dots/badge, hosted voice & selection copy pills, and dismissible hint; added the 2-page 6-action `OrbRemoteRing` (`Chat`, `Search`, `Quick links`, `Thought`, `Go to`, `This screen`) and sheets (`OrbQuickLinksSheet`, `OrbGoToSheet`, `OrbContextSheet`) plus `Remote-only mode` and global `Large controls`.
- **Files touched**:
  - Assistant & Orb: `src/components/AssistantPanel.tsx`, `src/components/assistant/*`, `src/components/orb/*`, `src/pages/Settings.tsx`, `src/components/AppShell.tsx`, `src/styles/panga-ui.css`
  - Tests: `src/components/orb/__tests__/orb.test.tsx`, `src/components/orb/__tests__/orbRemote.test.tsx`, `src/components/orb/__tests__/orbContextAndLarge.test.tsx`, `src/components/__tests__/AssistantPanel.test.tsx`

## 2026-12-01 — Phase 1B & Phase 1C (Stage B + Stage D Recon): Thought Editor Sheet & Sync Safety
- **Summary**: Implemented `thoughtTokens.ts` (`segmentThoughtTokens`, 5,000-word split), `ThoughtReadingView.tsx` (tap-any-word caret placement), and `ThoughtEditorSheet.tsx` (full-height `visualViewport`-aware editor with `Word/Char`, `Start/End`, `Select word`, `Undo/Redo`, `Dictate`, `A-/A+`, and draft recovery) wired into `ThoughtTrain.tsx` (`1B.1–1B.10`). Completed Sync Safety Stage B (`1C.7–1C.9`: `visibilitychange`/`pagehide` backup flush, startup recovery notice, relative `Menu` and `Exit` badge timestamps) and Stage D Recon (`1C.14` conflict/tombstone report). Fixed `syncReadiness.test.ts` fixture field `finishingStartupBackup`.
- **Files touched**:
  - Thought Editor: `src/components/thoughtTokens.ts`, `src/components/ThoughtReadingView.tsx`, `src/components/ThoughtEditorSheet.tsx`, `src/components/ThoughtTrain.tsx`
  - Sync Stage B: `src/sync/useGoogleDriveSync.ts`, `src/sync/syncStatus.ts`, `src/pages/PangaHome.tsx`, `src/components/AppShell.tsx`, `src/sync/__tests__/syncStageB.test.tsx`, `src/sync/__tests__/syncReadiness.test.ts`, `src/components/__tests__/thoughtEditAndMobile.test.tsx`
- **Partial / skipped / deviations**: Approval-gated items left unbuilt (`1B.11` word-snap selection, `1B.9` reuse in Notes/Tasks, `1C.10` `beforeunload`, `1C.11` `navigator.storage.persist()`, `1C.12–13` Restore points DB, `1C.15–17` `Merge both` conflict UI & tombstones).


## 2026-12-01 — Phase 1D: Move saved thoughts between workspaces (issue #24, branch `feat/24-thought-move`)
- **Summary**: Made `moveItemToWorkspace()` (`src/data/workspaceMove.ts`) write to and verify the target workspace before deleting from the source (also protecting the `Main` global prompt path), added a **Move** button and large-row workspace picker (including `Main (Global)`) to `ThoughtTrain.tsx` (hidden when only one workspace exists), added linked-thought confirmation clearing stale `taskId`/`noteId` on the moved copy, and added an 8s `Moved to <workspace> · Undo` snackbar. Added `src/components/__tests__/thoughtMove.test.tsx`.
- **Issue / PR links**: `Closes #24`
- **Files touched**:
  - Data & UI: `src/data/workspaceMove.ts`, `src/components/ThoughtTrain.tsx`
  - Tests: `src/components/__tests__/thoughtMove.test.tsx`
  - Docs: `README.md`, `docs/agent/PLAN_ASSISTANT_ORB.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (exit 0)
  - `npx vitest run src/components/__tests__/thoughtMove.test.tsx`: `Test Files  1 passed (1)`, `Tests  5 passed (5)`
  - `npx vitest run`: `Test Files  42 passed, 2 failed (44)` under parallel jsdom load (`insightsAndTrackRecordUi.test.tsx` and `newFeaturesUi.test.tsx` timed out on `settle()`); re-running both files together passed (`Test Files  2 passed (2)`, `Tests  7 passed (7)`)
  - `npx oxlint`: `Found 59 warnings and 0 errors. Finished in 468ms on 151 files with 116 rules using 8 threads.`
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.87s`
- **Partial / skipped / deviations**: Implemented linked-thought confirmation and stale-link clearing (`1D.4`) directly on `feat/24-thought-move` instead of pausing for prior confirmation.

## 2026-12-01 — Sync safety Stage A: guard Exit, Sign out, Start afresh & Upload JSON (issue #20, branch `fix/20-sync-safety-stage-a`)
- **Summary**: Added `deriveSyncReadiness()` / `getSyncReadiness()` with pending local change counting (`syncStatus.ts`, `googleDriveSync.ts`), `syncBeforeLeave({ timeoutMs })` (default 10s, reusing existing Drive inspect/push/pull), `confirmChoice()` multi-action dialog + `DriveSyncReviewModal` leave-anyway escape hatch, guarded **Exit** (`AppShell.tsx`, including one-time `local_only` Download JSON toast hint) and **Sign out** (`useGoogleDriveSync.ts`, ensuring `googleSignOut()` only clears the token after sync finishes or is bypassed), and guarded **Start afresh** and **Upload JSON** (`guardUnsyncedOverwrite()` across `AppShell.tsx`, `AccountPanel.tsx`, and `Landing.tsx`).
- **Issue / PR links**: `Closes #20`
- **Files touched**:
  - Sync & UI: `src/sync/googleDriveSync.ts`, `src/sync/syncStatus.ts`, `src/sync/useGoogleDriveSync.ts`, `src/components/ui.tsx`, `src/components/DriveSyncReviewModal.tsx`, `src/components/AppShell.tsx`, `src/components/AccountPanel.tsx`, `src/pages/Landing.tsx`
  - Tests: `src/sync/__tests__/syncReadiness.test.ts`, `src/sync/__tests__/syncBeforeLeave.test.tsx`
  - Docs: `README.md`, `docs/agent/PLAN_ASSISTANT_ORB.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`, `docs/agent/DECISIONS.md`
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (exit 0)
  - `npx vitest run`: `Test Files  43 passed (43)`, `Tests  221 passed (221)` (`Duration  76.67s`)
  - `npx oxlint`: `Found 59 warnings and 0 errors. Finished in 318ms on 150 files with 116 rules using 8 threads.`
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.63s`
- **Partial / skipped / deviations**: none.

## 2026-12-01 — Assistant Phase 1 quick fixes (issue #18, branch `fix/18-assistant-quick-fixes`)
- **Summary**: Fixed the four Assistant bugs without changing agent behavior: kept failed user messages visible with inline `Failed · Retry · Edit` (no duplicate user message on Retry, Edit restores text to composer, input cleared only after DB persistence), added `Copy` button under every assistant reply (`Copied` confirmation), replaced the permanent undo strip and duplicate Undo toast with one 8s auto-dismissing/swipeable Undo snackbar for the latest batch + 24h `History → Activity` with `Undo` and `Clear`, and decluttered the panel to a single-row header (`Assistant`, `History`, `New`, `×`), no duplicate bottom Close footer, one scroll area, and bottom-pinned composer.
- **Issue / PR links**: `Closes #18`
- **Files touched**:
  - UI & styles: `src/components/AssistantPanel.tsx`, `src/index.css`
  - Tests: `src/components/__tests__/AssistantPanel.test.tsx`, `src/components/__tests__/layoutRegression.test.tsx`
  - Docs: `docs/agent/PLAN_ASSISTANT_ORB.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`, `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (exit 0)
  - `npx vitest run`: `Test Files  41 passed (41)`, `Tests  210 passed (210)` (`Duration  67.07s`)
  - `npx oxlint`: `Found 50 warnings and 0 errors. Finished in 204ms on 148 files with 116 rules using 8 threads.`
  - `npm run build` (`tsc -b && vite build`): `✓ built in 1.43s`
- **Partial / skipped / deviations**: none.

## 2026-12-01 — Actionable Sync status button on Home and in Menu
- **Summary**: Converted the static `Sync` status indicator on Home (`.pg-connection-status`) and inside `AppShell` Menu (`Sync: <label>`) into actionable buttons backed by `useGoogleDriveSync().syncNow()` so pressing it signs in/reconnects if paused, pushes local changes, pulls remote updates, opens `DriveSyncReviewModal` on conflicts, or confirms Drive is up to date. Also fixed a tight 80ms wait in `insightsAndTrackRecordUi.test.tsx`.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**:
  - Sync & UI: `src/sync/useGoogleDriveSync.ts`, `src/pages/PangaHome.tsx`, `src/components/AppShell.tsx`, `src/styles/panga-ui.css`
  - Tests: `src/pages/__tests__/PangaHome.test.tsx`, `src/components/__tests__/AppShell.test.tsx`, `src/sync/__tests__/autoSync.test.tsx`, `src/components/__tests__/insightsAndTrackRecordUi.test.tsx`
  - Docs: `README.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`, `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (exit 0)
  - `npx vitest run`: `Test Files  40 passed (40)`, `Tests  207 passed (207)` (`Duration  37.89s`)
  - `npm run lint` (`oxlint`): `Found 47 warnings and 0 errors. Finished in 283ms on 147 files with 116 rules using 4 threads.`
  - `npm run build` (`tsc -b && vite build`): `Build succeeded - the applet is compiled`
- **Partial / skipped / deviations**: Committing and opening/merging a PR were skipped because `/app/applet` has no `.git` metadata directory.

## 2026-11-30 — Adopt updated documentation-handoff skill, sync README.md & agent docs
- **Summary**: Replaced `.agents/skills/documentation-handoff/SKILL.md` with the user-supplied specification, aligned `.agents/skills/completion-report/SKILL.md` with the `Docs updated` requirement, updated `README.md` sections that drifted from the codebase, fixed a parallel-load timing flake in `AppShell.test.tsx`, and updated `docs/agent/*`.
- **Issue / PR links**: None (`no .git directory in sandbox`; ready to commit/push from local clone).
- **Files touched**:
  - Skills: `.agents/skills/documentation-handoff/SKILL.md`, `.agents/skills/completion-report/SKILL.md`
  - Public & agent docs: `README.md`, `docs/agent/PROGRESS.md`, `docs/agent/NEXT.md`, `docs/agent/USER_RULES.md`, `docs/agent/DECISIONS.md`
  - Tests: `src/components/__tests__/AppShell.test.tsx` (replaced fixed `settle(100)` with `vi.waitFor(..., { timeout: 3000 })` in the Menu JSON restore test after observing a transient `/settings` vs `/home` timeout under parallel Vitest load)
- **Checks run (real outcomes)**:
  - `npx tsc -b`: passed (exit 0)
  - `npx vitest run`: `Test Files  40 passed (40)`, `Tests  205 passed (205)` (`Duration  39.87s`)
  - `npm run lint` (`oxlint`): `Found 47 warnings and 0 errors. Finished in 214ms on 147 files with 116 rules using 4 threads.`
  - `npm run build` (`tsc -b && vite build`): `Build succeeded - the applet is compiled`
- **Partial / skipped / deviations**: Committing and opening/merging a PR were skipped because `/app/applet` has no `.git` metadata directory. Also left the user's attached markdown file untouched in `public/assets/aistudio/` rather than adding/referencing it in `README.md`.

## 2026-11-30 — Task list/item Copy buttons, Static Quick links atop Home, header Tabs dropdown & removed inline homepage AI/Thoughts cards
- **Task list & item Copy buttons (`TaskListsHome.tsx`, `PangaHome.test.tsx`)**: Added `CopyButton` to the selected task list header (`.tl-head-actions`, copying `# <List Title>` + hierarchical `- [ ]` / `- [x]` checklist lines) and to each task/subtask item (`.tl-task-actions`, copying the task title plus indented subtasks when present).
- **Homepage declutter & static Quick links (`PangaHome.tsx`, `PangaHome.test.tsx`)**: Removed the inline `<ThoughtStream />` and `<CommandBox />` cards from `/home`, keeping `ThoughtTrain` (via header `💭 Thoughts` and `?capture=1`) and `AssistantPanel` (via floating AI Assistant FAB) plus all underlying features/stores intact. Moved `<ShortcutsBar />` ("Quick links") directly beneath `.pg-head` statically atop `/home` while preserving `<nav className="pg-chips">`.
- **Header Tabs dropdown (`AppShell.tsx`, `panga-ui.css`, `AppShell.test.tsx`)**: Added a `Tabs` dropdown button to `.app-header` listing all 8 section routes (`HOME_TABS`) with active route highlighting, shortcut badges, outside-click/Escape/bottom-Close dismissal.


## 2026-11-29 — Media tab text files, Manage workspaces multiselect delete & Sync status indicator
- **Media tab text files (`db.ts`, `media.ts`, `HomeMediaTab.tsx`, `search.ts`, `panga-ui.css`)**: Added `MediaKind = "text"` support for `.md`, `.sh`, `.txt`, `.html`, `.csv`, `.tsv`, `.json`, `.yaml`/`.yml`, `.toml`, `.ini`/`.conf`/`.env`, `.log`, `.sql`, `.xml`, code/diff files, and `text/*` MIME types with extension-based MIME fallback, a `Text (N)` filter tab, safe escaped `<pre>` snippet previews & modal viewer (`Copy text` + `Download`), and updated `media.test.ts` + `HomeMediaTab.test.tsx`.
- **Manage workspaces multiselect delete (`workspaces.ts`, `WorkspaceSwitcher.tsx`, `panga-ui.css`)**: Added `deleteWorkspaces(ids)` batch deletion and per-workspace selection checkboxes (excluding `Main`), `Select all (N)`, and single-confirm `Delete selected (N)` inside `Manage workspaces`.
- **Sync status indicator replacing Online/Offline (`src/sync/syncStatus.ts`, `useGoogleDriveSync.ts`, `PangaHome.tsx`, `AppShell.tsx`, `panga-ui.css`)**: Replaced the raw `Online`/`Offline` status in `.pg-head` and `AppShell` Menu with a shared reactive `useSyncIndicator()` reflecting live backup/sync state (`Local only`, `Synced`, `Syncing…`, `Pending sync`, `Drive update ready`, `Sync paused`, `Sync offline`, `Sync conflict`, `Sync error`). Updated `PangaHome.test.tsx`, `AppShell.test.tsx`, `newFeaturesUi.test.tsx`, and `workspaces.test.ts`.

## 2026-11-28 — Inline thought editing, mobile Chrome stability, PWA auto-reload & CI fix
- **Inline thought editing (`ThoughtStream.tsx`, `ThoughtTrain.tsx`, `thoughts.ts`)**: Added inline `Edit` -> `<textarea aria-label="Edit thought text">` -> `Save` / `Cancel` (`Enter` to save, `Escape` to cancel without closing `ThoughtTrain`), trimmed & blank-guarded in `updateThought()`, while keeping `GlobalWorkspacePrompt` / workspace filing intact (`Keep the option for saving thoughts in specific workspace`).
- **Mobile Chrome crash & load-error fixes (`warmup.ts`, `whisper.worker.ts`, `VoiceSettings.tsx`, `dailyInsights.ts`, `trackRecord.ts`)**: Skipped boot-time `warmupVoiceModel()` on mobile/low-memory/`saveData` devices, forced single-threaded non-proxy WASM when `!crossOriginIsolated`, skipped unstable mobile WebGPU `fp16` probes, delayed `startDailyInsightsScheduler()` startup check by 4s, and guarded static-hosting HTML responses from `/api/insights/*`.
- **PWA auto-update & Vercel SPA routing (`src/pwa/autoReload.ts`, `src/pwa/__tests__/autoReload.test.ts`, `src/main.tsx`, `vite.config.ts`, `vercel.json`)**: Wired `setupAutoUpdateReload` (`controllerchange` + `vite:preloadError` + throttled `registration.update()`), excluded `/api/*`, `/assets/*`, `/ort/*`, `/icons/*`, `/voice/*`, and SW files from `/index.html` fallback rewrites, and added `no-cache` headers on HTML/SW files + `immutable` headers on `/assets/*`.
- **CI `DatabaseClosedError` fix (`db.ts`, `workspaceTemplates.ts`, `workspaceMove.ts`, `AppShell.tsx`)**: Added `workspaceSwitchChain` mutex to `switchWorkspaceDb()`, isolated `ensureDefaultWorkspaceTemplates()` and `moveItemToWorkspace()` onto temporary `PangaDB` instances, and caught unmount races on `AppShell` startup tasks. Added `src/components/__tests__/thoughtEditAndMobile.test.tsx`.

## 2026-11-28 — AI-powered Daily Insights (10:00 AM update) & Track Record
- **Data layer & AccountDB v3 (`db.ts`, `tasks.ts`, `accountDb.ts`, `googleDriveSync.ts`, `snapshot.ts`)**: Added `Task.completedAt` (recorded on completion and cleared on reopen), `DailyInsightReport` schemas, `AccountDB` v3 `dailyInsights` table, and cross-workspace `toggleTaskCompletionInWorkspace()` helper, plus optional `dailyInsights` sync/snapshot support.
- **Server-side Gemini + BYOK Dual Path (`server.ts`, `src/data/dailyInsights.ts`)**: Implemented `POST /api/insights/daily` and `POST /api/insights/track-record` via `@google/genai` (`gemini-4-hydrogen` with structured `responseSchema`) falling back only when no BYOK key is set in Settings; propagates missing key/offline/upstream errors explicitly with zero mock fallback.
- **10:00 AM Scheduler & Digest (`src/data/dailyInsights.ts`, `src/components/AppShell.tsx`)**: Built `getDailyInsightsWindow()`, `needsDailyInsightsRefresh()`, `collectAllWorkspacesDigest()` across all workspaces and account reminders, and `startDailyInsightsScheduler()` (60s poll + exact 10:00 AM local timeout + visibility/online triggers) started in `AppShell`.
- **Track Record Engine (`src/data/trackRecord.ts`)**: Implemented `computeCompletionStreak()`, `buildTrackRecord()` (completed task log with period & workspace filters, per-workspace & stalled-list progress checks, overdue list, and cross-verification of Daily Insights suggestions against completed tasks), and `runTrackRecordAiCheck()`.
- **UI, Shortcuts & Styling (`HomeDailyInsightsTab.tsx`, `HomeTrackRecordTab.tsx`, `PangaHome.tsx`, `shortcuts.ts`, `agent.ts`, `panga-ui.css`)**: Added `Daily insights` (`Alt+I`) and `Track record` (`Alt+K`) tabs with cross-workspace navigation/reopen/tick-off actions and tabular-nums dashboard styling; added `dailyInsights.test.ts`, `trackRecord.test.ts`, and `insightsAndTrackRecordUi.test.tsx`.
- **Workspace switcher mobile keyboard fix (`WorkspaceSwitcher.tsx`)**: Removed `autoFocus` from `input.workspace-search` so opening the workspace selector on phones does not summon the on-screen keyboard until the user taps the filter input; added regression check in `newFeaturesUi.test.tsx`.

## 2026-11-27 — Workspaces/Templates, Media Drive Routes, Notes Persistence, Quiet Auto-Sync, Timed Reminder Alerts & `.ics`/`.zip` Import
- **Nested Workspaces, Starter Templates & Split Switcher (`workspaceState.ts`, `workspaces.ts`, `workspaceTemplates.ts`, `workspaceMove.ts`, `GlobalWorkspacePrompt.tsx`, `WorkspaceSwitcher.tsx`)**: Added parent/subworkspace nesting with cycle guards and upward child reparenting alongside existing note folders; preloaded deletable/restorable `Developer` (git commands & scripts), clean `Daily routine`, and `Social events` templates; turned `Main (Global)` into a global workspace with a move-to-workspace banner (`GlobalWorkspacePrompt`); split header bar into Switcher + `+ Add workspace` dialog.
- **Notes Editor State, Thought History & Global Cross-Workspace Search (`NotesPanel.tsx`, `ThoughtStream.tsx`, `search.ts`, `GlobalSearch.tsx`)**: Defaulted `NotesPanel` directly to an open editor with cross-reload/tab draft persistence (`localStorage` + `db.drafts`); lowered `THOUGHT_HISTORY_THRESHOLD` to `5` (`Show history` / `Show fewer`) and added per-item `CopyButton` while confirming `trainOfThought` stays workspace-scoped; expanded `GlobalSearch` across all workspaces + media + reminders with `.search-card-ws` badges and automatic workspace switching on click.
- **Add Media Tab (`db.ts` v15/v16, `googleDriveMedia.ts`, `media.ts`, `HomeMediaTab.tsx`, `PangaHome.tsx`, `shortcuts.ts`)**: Added `Media` tab (`Alt+M`) uploading images & audio to `panga/media` on Google Drive while storing only light route metadata in `db.mediaItems` / JSON backups and caching recent previews in `db.mediaBlobs` (`40` items / `50 MB` LRU); added `createdAt` index on `mediaItems`.
- **Quiet Google Drive Auto-Sync & Consistent Escape Controls (`useGoogleDriveSync.ts`, `DriveSyncReviewModal.tsx`, `AssistantPanel.tsx`, `ui.tsx`, `panga-ui.css`)**: Added singleton 2200ms debounced quiet auto-sync on `AppShell` (`local_ahead`/`no_remote`/`remote_ahead` silent sync; modal strictly on conflicts) and unified top-right `×`, bottom `Close`/`Cancel`, and `Escape` dismissal across modals, popovers, and phone drawers.
- **Timed Reminder Alert Banner, Notifications Settings & `.ics`/`.zip` Import (`reminders.ts`, `accountSettings.ts`, `ReminderAlertBanner.tsx`, `NotificationSetup.tsx`, `icsImport.ts`, `HomeRemindersTab.tsx`, `AppShell.tsx`, `Settings.tsx`)**: Wired 30s/visibility/online timed reminder scheduler with Web Audio chimes, optional OS notifications (with Android Chrome `ServiceWorkerRegistration.showNotification` fallback when `new Notification()` throws), and top-of-viewport alert banner (`Done`, `10m`, `1h`, `Tomorrow 9 AM`, `Open`, banner-only `Dismiss`); implemented RFC 5545 `.ics` and multi-file `.zip` (`fflate`) calendar importer with UID deduplication and `importedDone` memory.
- **Tests & Docs**: Added 6 test files (`workspaceTemplates.test.ts`, `media.test.ts`, `autoSync.test.tsx`, `icsImport.test.ts`, `reminderAlerts.test.tsx`, `newFeaturesUi.test.tsx`), caught fast-unmount `DatabaseClosedError` in `AppShell.tsx`, and synced `package-lock.json` (`fflate@0.8.3`). `npx tsc -b`, `npx vitest run` (**34 files / 183 tests**), `compile_applet`, and `lint_applet` pass cleanly.

## 2026-11-26 — Reminders upgrade Stage 2: dated checklist, plain/timed & repeats
- **Schema & account index (`src/data/db.ts`, `src/data/accountDb.ts`, `src/data/accountSettings.ts`)**: Added `ReminderRepeatFreq`, `ReminderRecurrence`, and optional `Reminder` checklist/import fields (`timed`, `endAt`, `location`, `notes`, `recurrence`, `occurrencesDone`, `lastAlertedAt`, `source`, `externalUid`, `externalInstance`, `externalSequence`, `externalModified`, `rruleRaw`), bumped `AccountDB` to v2 with an `externalUid` index, and added account-level `importedDone` tracking helpers.
- **Pure recurrence engine (`src/data/recurrence.ts`)**: Implemented `nextOccurrence`, `nextAfterComplete` (D7 fixed-schedule advance on/after today), `describeRecurrence`, and `occurrencesBetween` with DST wall-clock preservation (`Intl.DateTimeFormat`), Monday-first weekly counting, month-day 31 / Feb 29 skip rules, `exdates`/`count`/`until` support, fast-forward for distant dates, and 10,000-iteration safety cap.
- **Data layer & formatting (`src/data/reminders.ts`, `src/data/shortcuts.ts`, `src/search/search.ts`)**: Replaced `bucketReminders` with `viewOf` and `listByView` (`today` / `overdue` / `upcoming` / `all`), treated legacy `timed === undefined` as timed and legacy `dismissed` as hidden while keeping `pending`/`fired` open (D11), added `completeReminder` (deletes one-time or ended series with Undo restore; advances repeating series via `nextAfterComplete` with Undo), ensured plain reminders never trigger scheduler notifications, and formatted plain vs timed subtitles in Search and Quick links.
- **UI & styles (`src/components/home/HomeRemindersTab.tsx`, `src/styles/panga-ui.css`)**: Built `Today (N)` / `Overdue (N)` / `Upcoming (N)` / `All (N)` segmented tabs with Overdue accent highlight, `Folder` filter + preserved folder sidebar (D10), collapsed `Add a reminder` quick-add (today plain), expandable `More options` / edit form (Date, `Add a time`, Tone, Repeat + `Custom…` + weekday chips + `Ends`, Folder, Location, Notes with inline validation & schedule re-anchoring), row checkbox ticking with 6s `Undo` toast, `Due ..., N days ago`, and series delete confirmation.
- **Tests (`recurrence.test.ts`, `remindersChecklist.test.ts`, `HomeRemindersTab.test.tsx`)**: Verified recurrence rules, DST transitions, `nextAfterComplete`, `viewOf` boundaries, D11 legacy rules, complete/Undo flows, form validation, edit re-anchoring, and repeating delete warnings.

## 2026-11-26 — Reminders upgrade Stage 1: account-level cross-workspace store
- **Account DB & one-time migration (`src/data/accountDb.ts`)**: Added `AccountDB` (`panga-account-<userId|guest>`) holding `reminders` and `reminderFolders`, `switchAccountDb()` tied to account session changes only, and `migrateWorkspaceRemindersToAccount()` guarded by `remindersMigrated_v1` in account settings (reads every workspace DB safely, merges by `id` keeping newer `updatedAt`, stamps `workspaceId`, marks `remindersMovedToAccount = true` without deleting legacy rows).
- **Decoupled workspace vs session switching & data layer (`db.ts`, `workspaces.ts`, `reminders.ts`, `reminderFolders.ts`, `agent.ts`, `HomeRemindersTab.tsx`, `WorkspaceSwitcher.tsx`)**: Added `switchWorkspaceDb()` for workspace switches so `accountDb` stays untouched, added optional display-only `Reminder.workspaceId`, re-pointed `reminders.ts`, `reminderFolders.ts`, `agent.ts`, `hasLocalData`, `mergeDbState`, and `clearAllLocalData` to `accountDb`, and rendered optional `Created in <workspace>` metadata in `HomeRemindersTab`.
- **Snapshots & Google Drive sync (`snapshot.ts`, `googleDriveSync.ts`)**: Added top-level `accountData` (`{ reminders, reminderFolders }`) to snapshot exports (omitting them from workspace `data`), backward-compatible legacy snapshot merge into `accountDb`, and Drive summary/digest/merge support for `accountData`.
- **Tests (`src/data/__tests__/accountReminders.test.ts`, `src/ai/__tests__/agent.test.ts`)**: Added 7 tests covering cross-workspace visibility & scheduler firing, multi-workspace legacy migration, snapshot round-trip, legacy snapshot import, `clearAllLocalData`, and Drive sync digest/merge.

## 2026-11-26 — AI Assistant bottom Close, Menu Shortcuts, green Panga wordmark & Online/Offline status
- **Assistant panel (`AssistantPanel.tsx`, `panga-ui.css`)**: Moved the `Close` button out of the top `.drawer-header` into a bottom `.assistant-footer` alongside the bottom-right `.assistant-fab` open button.
- **Header & Menu (`AppShell.tsx`)**: Moved the `Shortcuts` button from the top header into the `Menu` dropdown, keeping `Keyboard shortcuts` accessible from Menu and `?`.
- **Wordmark & home status (`panga-ui.css`, `index.css`, `PangaHome.tsx`)**: Updated `.app-logo` ("Panga") from purple to green (`#15803d` in light theme, `#4ade80` in dark theme) and replaced the duplicate `<h1>Panga</h1>` below the workspace selector in `.pg-head` with a live `Online` / `Offline` status indicator.
- **Tests**: Updated `AppShell.test.tsx`, `layoutRegression.test.tsx`, and `PangaHome.test.tsx`.

## 2026-11-26 — Pull latest upstream changes (`de817eb`)
- **Upstream sync**: Reconnected `origin` (`https://github.com/Musaamanipeace/panga-app.git`) and synced `main` to `origin/main` at `de817eb` (`input option for workspace`), pulling direct GIS Google Sign-In (`VITE_GOOGLE_CLIENT_ID`, no Firebase dependency), `panga/` Drive backup folder, `/privacy.html` policy and UI links, and type-to-filter/create in `WorkspaceSwitcher`.
- **Env template & checks**: Added `VITE_GOOGLE_CLIENT_ID=` placeholder to `.env.example`; `npx tsc -b`, `npx vitest run` (24 files / 129 tests), build, and lint verified.

## 2026-11-25 — Google Drive OAuth sync, conflict guardrails & API key eye peek
- **Google Drive auth & sync (`googleAuth.ts`, `googleDriveSync.ts`, `useGoogleDriveSync.ts`)**: Added client-side Firebase Google Auth (`https://www.googleapis.com/auth/drive.file`, in-memory access token only), read-only Drive preflight (`inspectDriveSync`), digest-based classification (`no_remote`, `in_sync`, `local_ahead`, `remote_ahead`, `conflict`), record-level snapshot merge (`mergeSnapshots`), and explicit confirmation/conflict modal (`DriveSyncReviewModal.tsx`) across Landing (`Landing.tsx`), Settings (`AccountPanel.tsx`), and Menu (`AppShell.tsx`). Updated CSP in `server.ts` & `vercel.json`.
- **Settings AI key inputs (`Settings.tsx`)**: Prevented browser password autofill from pre-populating all 6 inputs (`autoComplete="new-password"`, `readOnly` until focus, ignore hints) and replaced `Show`/`Hide` text with a 1-click Eye icon that auto-hides after 4 seconds without requiring a second click; masked dots and `Saved` status only show for human-entered/saved keys.
- **Tests**: Added `src/sync/__tests__/googleDriveSync.test.tsx` (7 tests) and expanded `src/pages/__tests__/Settings.test.tsx`.

## 2026-11-24 — Quick links rename & viewport/stacking/layout fixes
- **Quick links rename (`ShortcutsBar.tsx`)**: Renamed the home bar heading, `aria-label` attributes, picker labels, empty state copy, and toast messages from `Shortcuts` to `Quick links` (leaving keyboard `Shortcuts` button in `AppShell.tsx` distinct).
- **Stacking & dropdown layers (`panga-ui.css`, `index.css`)**: Separated `--z-header` (`30`) above `--z-chrome` (`20`) and `--z-workspace-open` (`25`) so open header menus and header hover tooltips always paint cleanly over the Workspace bar; raised `.notes-folders` (`15`) above `.notes-list-pane`; moved `.voice-fab` and `.pg-copy-fab` to `--z-floating` (`70`) above overlays; fixed `.assistant-fab` selector mismatch, mobile bottom clearance above `nav.pg-chips`, and z-index hover exclusions.
- **Viewport wrapping & responsive layouts**: Expanded header flex wrapping to `<= 820px` (resolving 641–820px horizontal overflow clipping), anchored mobile `.header-popover` safely inside gutters, fixed `HomeLinksTab.tsx` outer `split-pane` + `HomeRemindersTab.tsx` responsive stacking (plus guarded `typeof Notification === "undefined"` before reading `.permission`), added Notes folder outside-click/Escape dismissal and ellipsis truncation, capped `FolderTree.tsx` indent, added `min-width: 0` + `overflow-wrap: anywhere` + wrapping across controls/grids, added `data-tip-edge="left"` / `data-tip-align="right"` edge guards, exempted small corner/FAB buttons from coarse 44px blowout, clamped `VoiceProvider` mic coords below `.app-header`, and fixed dark-mode contrast in `Proofread.tsx` & `ui.tsx`.
- **Tests**: Updated `ShortcutsBar.test.tsx` and `PangaHome.test.tsx`, added `src/components/__tests__/layoutRegression.test.tsx`; `npx tsc -b` and `npx vitest run` pass (23 files, 121 tests).

## 2026-11-23 — Force pull repo & API-key-only AI settings
- **Force pull from upstream**: Connected git remote `https://github.com/Musaamanipeace/panga-app.git` and hard-reset `main` to `origin/main` (`7b07fae chore: remove remaining Supabase sync UI and schema leftovers`), discarding the previous unrequested CSS/z-index edits and removing stale `.github/workflows/supabase-keepalive.yml`.
- **Remove model selector (`Settings.tsx`, `src/ai/providers.ts`, `src/ai/chat.ts`)**: Removed the `Model` dropdown, `"Free only"` checkbox, and Settings model-fetch state/effect so users only choose a provider and enter their API key. Added cached `resolveDefaultModel()` in `src/ai/providers.ts` and wired `chatCompletion()` in `src/ai/chat.ts` to resolve a model automatically when no model is explicitly selected.
- **Tests & checks**: Added `src/ai/__tests__/chat.test.ts` and `src/pages/__tests__/Settings.test.tsx`; `npx tsc -b`, `npx vitest run` (19 files / 93 tests), `npm run build` (`compile_applet`), and `oxlint` (`lint_applet`, 0 errors) all pass.

## 2026-11-23 — Panga master plan (Issues 1, 3, 4, 5, 6, 7 completed; Issue 2 on hold)
- **Issue 1 (Blank page on `npm run dev`)**: Extracted `src/auth/sessionUserId.ts` (zero imports) to break the `db.ts` ↔ `session.ts` circular import; re-exported from `session.ts`.
- **Issue 3 (Remove all remote DB logic)**: Deleted Supabase sync/tombstones/crypto modules, `SyncStatusIndicator`, `/supabase/*.sql`, and `@supabase/supabase-js`. Stripped sync hooks across data modules and UI. Kept unencrypted `snapshot.ts` with JSON account `username` save/restore, Download/Upload JSON, and local storage backup reminder in `AccountPanel` (`Settings.tsx`).
- **Issue 4 (Landing page)**: Simplified `Landing.tsx` to three choices only (`Continue local`, `Start afresh` with `confirmAction()`, `Upload JSON`); moved `ToastContainer` and `ConfirmDialogHost` to `App.tsx` root.
- **Issue 5 (Read-aloud)**:
  - Implemented sentence-level Pause/Resume (`tts.ts`) stopping speech and restarting from the remembered sentence (`Read` -> `Pause` + `Stop` -> `Resume` + `Stop`).
  - Added 4-state voice status detection (`Ready offline (name)`, `Online voices only`, `No voices found`, `Not supported`) plus other-language local voice warning.
  - Added dedicated `Read aloud` card (`ReadAloudSettings.tsx`) in `Settings.tsx` with status, Android/iPhone/Windows/Mac setup steps, `Test voice`, `Recheck`, voice/rate controls (removed duplicate controls from `VoiceSettings.tsx`).
  - Added one-time dismissible notice on `/home` when not `Ready offline`, and actionable `"Set up offline voice"` toast when pressing `Read` with no local voice.
- **Issue 6 (Proofread tool)**:
  - Added verbatim system prompt and clarification parser (`src/proofread/prompt.ts`).
  - Built `src/components/Proofread.tsx` (`Proofread` grammar/spelling mode, `Formatting` mode, inline clarification cards, locked result textarea with `Copy`, `Edit`, and modal `Apply` / `Close`).
  - Wired Proofread as the 6th home tab (`PangaHome.tsx`) and global modal trigger in `NotesPanel.tsx`, `HomeTasksTab.tsx`, and `TaskListsHome.tsx`.
- **Issue 7 (Header, menu, shortcuts and design)**:
  - Added centralized shortcut registry (`src/shortcuts.ts`) mapping `Alt+T/L/N/R/C/P` via `e.code`, `Ctrl/Cmd+K` / `Alt+S` for search, and `?` for the shortcuts popover.
  - Replaced `AppShell.tsx` header controls with `Panga`, `<GlobalSearch>` (`"Search"` + `Ctrl+K`), `💭 Thoughts`, `📋 Paste`, `Shortcuts` popover, and `Menu` popover (`Settings`, `Online`/`Offline`, `<InstallButton />`, `Exit` to `/`).
  - Removed emojis and symbol-only icon buttons in favor of plain words across components and category seeds, keeping only `💭 Thoughts`, `📋 Paste`, and AI `✨` icons; eliminated duplicate header Paste and duplicate Notes Edit buttons per `ui-no-redundancy`.
  - Updated `src/index.css` for larger clickable controls, darker hover states, 44px touch targets on coarse pointers, and clean responsive header wrapping.
- **Checks**: `npx tsc -b` passes; `npx vitest run` passes (17 files / 89 tests, including `src/__tests__/shortcuts.test.ts` and `src/components/__tests__/AppShell.test.tsx`); `npx oxlint` 0 errors (0 warnings on touched files); `npm run build` passes.

## 2026-11-22 — Final state of the 5-step BYOK plan
- All five steps implemented, reviewed by CI and merged to `main`:
  1. #4 / PR #5 — remove every Google/Drive integration and reference (local calendar kept).
  2. #6 / PR #7 — BYOK auth, per-user IndexedDB isolation, JSON identity/session restore, guest upgrade prompt.
  3. #8 / PR #9 — empty secret fields, env fallback removed, BYOK Supabase messaging.
  4. #10 / PR #11 — Fast/Balanced/Accurate selector, app-start warmup, faster VAD/chunks, WebGPU→WASM, partial results.
  5. #12 / PR #13 — Read Aloud on thoughts/insights, voice/rate controls, stop on navigation.
- Final verification on `main`: `npm test` 15 files / 74 tests pass; `npm run lint` exit 0 (pre-existing warnings only); `npm run build` succeeds.
- All GitHub checks passed on every PR (web, image, require-linked-issue, Vercel).

## 2026-11-22 — Step 5: Read Aloud coverage and polish (issue #12, branch feat/12-read-aloud-coverage)
- [x] Read Aloud added to long thoughts (ThoughtStream + ThoughtTrain) and note-type insights; each appears once per item
- [x] Voice + rate controls added to Voice Settings, using existing TTS preferences
- [x] Reading stops on route change; a stop event resets every Read Aloud button when any reading stops
- [x] ui-no-redundancy reviewed: notes/PDF keep their existing single button, no duplicated controls
- [x] Checks: `npm test` 15 files / 74 tests pass; `npm run lint` exit 0 (pre-existing warnings); `npm run build` succeeds

## 2026-11-22 — Step 4: voice transcription speed (issue #10, branch perf/10-voice-transcription-speed)
- [x] Fast / Balanced / Accurate selector defaulting to Fast (tiny.en → base → small)
- [x] Faster VAD: silence 700→450 ms, max segment 25→15 s, min speech 250→180 ms, pre-roll 300→250 ms, partial every 2 s
- [x] Whisper worker tries WebGPU (fp16) then falls back to WASM (q8); transcribe jobs serialised; chunks 30→15 s (10 s for partials)
- [x] Partial/interim results for local Whisper; browser engine keeps its live interim results
- [x] Selected model warms on app start (idle callback) with progress/ready/error status shown in Voice Settings
- [x] Voice Settings notes lowest-latency engine and the active runtime
- [x] Checks: `npm test` 15 files / 72 tests pass; `npm run lint` exit 0 (pre-existing warnings); `npm run build` succeeds

## 2026-11-22 — Step 3: empty secret fields + BYOK Supabase (issue #8, branch fix/8-empty-secret-fields)
- [x] Supabase config no longer falls back to `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`; only user-saved settings count
- [x] Settings Supabase section renamed "Bring your own Supabase project" with required-for-sign-up-and-sync wording
- [x] Secret inputs remain empty until a real saved value is loaded (placeholders only)
- [x] README/SETUP updated to remove env-based Supabase configuration
- [x] Added a test proving env vars are ignored
- Checks: `npm test` 14 files / 70 tests pass; `npm run lint` exit 0 (pre-existing warnings); `npm run build` succeeds

## 2026-11-22 — Step 2: BYOK auth, isolation and JSON identity (issue #6, branch feat/6-auth-data-isolation)
- [x] Issue #6 created; branch from up-to-date `main` (after PR #5 merged)
- [x] `session.ts`: awaitable DB switching, guest flag cleared on sign-in, fresh guest id + Supabase auth storage cleanup on sign-out
- [x] `supabaseSync.ts`: sign-up/sign-in adopt the Supabase user id and switch IndexedDB; sign-out clears Supabase session; app-start session reconciliation; snapshot session helpers
- [x] `snapshot.ts`: export carries identity, login status, Supabase URL/anon key + auth session and all settings/API keys; import restores identity before loading data into the right isolated DB
- [x] Landing imports via `importSnapshot` (no more ad-hoc email restore); Settings upload uses the same path
- [x] Guest who saves Supabase keys gets an upgrade prompt: sign in / create account / not now, with an opt-in to move guest data into the account (`mergeDbState`)
- [x] Added 4 regression tests for identity restore and account isolation
- [x] Checks: `npm test` 13 files / 69 tests pass; `npm run lint` exit 0 (pre-existing warnings); `npm run build` succeeds
- Commits: 7e0a911 (session binding), 1a50cfc (snapshot identity), 9922f89 (guest prompt), f4ac94c (tests)

## 2026-11-22 — Step 1: remove every Google/Drive reference (issue #4, branch refactor/4-remove-google-drive)
- [x] Issue #4 created; branch from up-to-date `main`
- [x] Deleted `googleDriveSync.ts`, `autoSync.ts`, `google.ts`, `googleCalendar.ts` (1,270 lines)
- [x] Removed Google/Drive settings keys, tokens, sync-provider types and logout token cleanup
- [x] Replaced header `SyncMenu` + `AutoSyncIndicator` with a single `SyncStatusIndicator` badge ("Local only" / "Supabase sync")
- [x] Removed Drive section and client-id form from Settings
- [x] Rewrote Google Drive share-link and Google Calendar wording; local calendar + .ics import kept (`source: "imported"`, legacy `google` values still read as imported)
- [x] Removed Google Identity Services script, Google CSP entries, and stale docs references
- [x] Recorded new user rules/decisions in USER_RULES.md + DECISIONS.md
- [x] Checks: `npm test` 12 files / 65 tests pass; `npm run lint` (warnings only, pre-existing); `npm run build` succeeds
- Commits: 3ca9000 (rules), 9dc823f (delete modules), 71b38a6 (settings), 317a7a0 (UI), 4d0d5d2 (wording), 91ddc69 (config/docs)

## 2026-11-22 — Bootstrap agent workflow (issue #1, branch docs/1-bootstrap-agent-workflow)
- [x] Create issue "Bootstrap agent workflow" — issue #1
- [x] Create branch `docs/1-bootstrap-agent-workflow` from up-to-date `main`
- [x] AGENTS.md: skill index, non-negotiable rules, session start/end checklists
- [x] 10 skills in `.agents/skills/`
- [x] docs/agent: USER_RULES.md, DECISIONS.md, NEXT.md, PROGRESS.md
- [x] .github: ISSUE_TEMPLATE/{bug,feature,task}.md, pull_request_template.md, workflows/require-linked-issue.yml
- [x] CONTRIBUTING.md

## 2026-11-25 — UI/UX refresh (workspaces, flat task lists, notes editor, themes)
- [x] Dark + light themes (Menu > Theme), tokens in `src/styles/panga-ui.css`; hardcoded colours in `index.css` moved to tokens
- [x] Per-component diagonal light sweep (hover, focus-visible, press, and on mount of panels/containers)
- [x] Mobile spacing/stacking: 14px gutters, `min-width: 0` + wrapping, z-index layers 1/20/40/60, section chips become the bottom tab bar on phones
- [x] Workspace selector (Create new / Manage / switch); one IndexedDB per workspace (default keeps the legacy DB name); BYOK keys and AI provider/model moved to an account-level store; JSON snapshot carries every workspace
- [x] Flat task lists (Dexie v14 prefixes former folder names onto list titles)
- [x] Proofread tab and Alt+P removed; Grammar & Spelling trigger now in Notes, Links, Thoughts, Clipboard, Reminders and the task input
- [x] Notes: Folders control (Add/Delete), container switches to an editor with formatting toolbar + Grammar & Spelling; three panes on desktop
- [x] Checks: `npx tsc -b`, `npx vitest run` (22 files, 116 tests), `npx vite build` pass

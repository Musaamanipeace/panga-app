# PLAN_CARD_LAYOUT: full-width resource cards (Option A)

**Agent: start now. There are no open questions.** Follow `AGENTS.md` and its skills (follow-the-plan, issue-branch-merge, small-commits, ui-no-redundancy, documentation-handoff, completion-report). No Co-authored-by tags. No mock data.

Save this file as `docs/agent/PLAN_CARD_LAYOUT.md`.

## 1. Problem

`SkeletonCard` puts checkbox, text, subtask toggle and up to six icons in one row. On a phone the text is crushed ("Contribu / te to bit / devs"), the date wraps into three lines, and the `⋯` button can spill past the card edge.

## 2. Target layout (this section is the spec)

```
┌──────────────────────────────────────────┐
│ [ ]  Play sporty seven, written across   │  leading + text (all remaining width)
│      the full card like a paragraph      │
│      Note · 10 Dec, 08:02                │  meta on one line when it fits
│                                          │
│      [ media preview / player ]          │  media cards only
│ [0 of 1]            ⧉   ↳   ✎   ▣→   ⋯   │  action row, full card width
└──────────────────────────────────────────┘
```

- Text takes all width beside the checkbox or icon. No line clamp on titles.
- Action row sits below, right-aligned. The subtask toggle sits at its left.
- Every action that exists today stays, in the same order.
- The action row wraps rather than overflows.
- A card with no actions has no action row.
- Desktop uses the same structure.

## 3. Inventory

### 3A. Uses `SkeletonCard` (fixed by step 1; verify each)

| File in `src/` | Cards |
|---|---|
| `components/home/TaskListsHome.tsx` | tasks, subtasks, archived, priority view, reminders inside task views |
| `components/home/NotesPanel.tsx` | notes, folders, move pickers |
| `components/home/HomeLinksTab.tsx` | links, folders, move pickers |
| `components/home/ListsHome.tsx` | lists, list items, move pickers |
| `components/home/HomeRemindersTab.tsx` | reminders |
| `components/home/ClipboardPanel.tsx` | clips |
| `components/home/HomeMediaTab.tsx` | image, audio, text and other files (also step 2) |
| `components/home/HomeTrackRecordTab.tsx` | actions, workspaces, lists, tasks, activity |
| `components/home/HomeDailyInsightsTab.tsx` | headline, takeaways, actions, past reports |
| `pages/PangaHome.tsx`, `pages/Settings.tsx` | navigation cards (not resources; only check they look unchanged) |

### 3B. Own markup (not fixed by step 1)

| Component | Work |
|---|---|
| `components/ThoughtTrain.tsx` (`.thought-list-row`) | already paragraph + actions; add the card shell (step 3) |
| `components/GlobalSearch.tsx` (`.search-card-row`) | move "To clip" below the result (step 4) |
| `components/apps/VocabDictionaryPanel.tsx` | saved vocabulary entries: apply the layout (step 5) |

### 3C. Check only

`ResourceLinkPickerModal.tsx` rows, `orb/Orb*Sheet.tsx` rows, `assistant/ConversationHistory.tsx`, `assistant/PlanCard.tsx`, `ThoughtReadingView.tsx`, `alerts/ReminderAlertBanner.tsx`. These are pickers, menus or notices. Only fix text that is squeezed or overflows at 360px; do not redesign them.

## 4. Steps

One commit per step.

### Step 1: shared card CSS (`src/styles/panga-ui.css`)

Keep all class names; tests use `.sk-card`, `.sk-card-title` and `.sk-card-body`. Edit the existing rules in place rather than adding overrides at the end.

```css
.sk-card { flex-wrap: wrap; }              /* keeps display:flex and gap */
.sk-card-body { flex: 1 1 0%; min-width: 0; }
.sk-card-title {
  white-space: pre-wrap;                   /* keep line breaks in clips and items */
  overflow-wrap: anywhere;                 /* long URLs */
  word-break: normal;
}
.sk-card-meta > * { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.sk-card-trailing {
  flex: 1 0 100%;
  flex-wrap: wrap;
  justify-content: flex-end;
  margin: 0;
  min-width: 0;
}
.sk-card-trailing .sk-subtask-toggle { margin-right: auto; }
```

- There are two `.sk-card-trailing` blocks (the second sets `gap: 2px`). Merge them.
- Remove the `margin-top: -6px; margin-right: -6px` that pulled actions into the corner.
- Leave the large-controls rules as they are and check them.

### Step 2: media inside the card

1. In `components/skeleton/SkeletonCard.tsx`, add an optional `media?: ReactNode` prop. Render it after the body and before the action row:
   ```tsx
   {media && <div className="sk-card-media" onClick={(e) => e.stopPropagation()}>{media}</div>}
   ```
   ```css
   .sk-card-media { flex: 1 0 100%; min-width: 0; }
   .sk-card-media img { display: block; width: 100%; max-height: 220px; object-fit: contain; border-radius: 6px; }
   ```
2. In `HomeMediaTab.tsx`:
   - Image with a `url`: move the thumbnail from `leading` into `media`, full width. Pressing it opens the same lightbox as the card body. Without a `url`, keep the icon.
   - Audio with a `url`: move `<audio controls>` from below the card into `media`.
   - Text with a loaded `textPreviews[item.id]`: show the text in `media` with `white-space: pre-wrap` and a 6-line clamp.
   - Show `item.notes` in full instead of `.slice(0, 60)`.
   - Do not add any new fetching or Drive calls. Use only what is already loaded.

### Step 3: thoughts

Give `.thought-list-row` the same border, radius, surface and 14px padding as `.sk-card`. Keep its markup, buttons and `aria-label`s (`Edit thought`, `Move thought`), and keep tap-a-word editing. Do not wrap it in `SkeletonCard`: that would nest interactive text inside a button.

### Step 4: search results

In `.search-card-row`, stack vertically: result card full width, "To clip" below it, right-aligned. Make it read as one card (one border around both). Keep `extractAttr` on the row.

### Step 5: vocabulary entries

Apply the same structure to each saved entry: full-width text, then its existing actions in a row below. Reuse `SkeletonCard` if the entry has no nested interactive content; otherwise use the card CSS only. Change no behaviour.

### Step 6: sweep for missed cards

```bash
grep -rnE "className=[^>]*(card|-row|-item|tile)" src --include=*.tsx | grep -v __tests__
```

Any hit that displays a saved resource and is not in section 3 gets the same layout. List what you found in `PROGRESS.md`.

## 5. Tests and checks

Add to the existing component tests:

- `SkeletonCard` renders `media` between the body and the action row.
- A media audio card has its `<audio>` inside `.sk-card`.
- A task card still has copy, subtask, edit, move and more buttons.

Then run `npm run lint`, `npm test` and `npm run build`, and record the real results.

jsdom cannot check layout. In a browser at **360px** and at desktop width, in light and dark, with Large controls off and on, check:

- [ ] Task with a subtask toggle: nothing crosses the card edge
- [ ] Nested subtask two levels deep
- [ ] Select mode in Tasks, Notes and Media
- [ ] Long URL (Links), multi-line clip, long list item
- [ ] Image, audio and text media cards
- [ ] Thought, search result, vocabulary entry
- [ ] `⋯` menu still opens next to its button

If you cannot open a browser, say so and leave these unchecked for the owner.

## 6. Out of scope

Colours, fonts, header, Orb, data model, sync, and any new action or feature.

## 7. Done when

- No resource card squeezes its text beside action icons.
- Lint, tests and build pass.
- `PROGRESS.md` and `NEXT.md` are updated and the PR closes its issue.

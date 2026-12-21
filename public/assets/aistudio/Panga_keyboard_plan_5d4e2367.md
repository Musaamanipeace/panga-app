# Panga keyboard plan

Prepared with Claude, 21 December 2026.

This plan makes the phone keyboard easier to type on without changing its height. It covers the keyboard only and replaces Stage 5 of the earlier Panga plan.

## Before you start

- The code findings come from the panga-app-main.zip shared before the earlier plan was run. Read the current files first, and keep anything that already works.
- Follow `AGENTS.md`: one small commit per step, no unrequested changes, no mock data.
- Main files: `src/keyboard/PangaKeyboard.tsx`, `src/keyboard/swipe.ts`, `src/styles/panga-ui.css`, `src/components/orb/Orb.tsx`.

## Step 1: stop the keys overlapping

A touch-screen rule in `src/index.css` gives every button a 44px minimum width. In a test at 384px wide, the keys were 44px in slots of 38px.

- Set `min-width: 0` for buttons inside `.panga-kb`, with a selector strong enough to beat the global rule.
- Leave key height and keyboard height unchanged.

**Done when:** at 360px and 384px no key covers its neighbour, on all three layers.

## Step 2: add the comma

No layer has a comma today.

- Remove the `⌨` key and `handleSwitchToPhoneKeyboard` if nothing else uses it.
- Bottom row becomes `123  EN  ,  space  .  ↵  ⌄`.
- Keep **Settings → Keyboard → Phone keyboard** as the way to switch.
- Update the test that looks for `panga-kb-native`, and the `⌨` check in `docs/agent/NEXT.md`.

**Done when:** one tap types a comma from letters and from numbers.

## Step 3: two suggestions and a Tools button

- The suggestion row holds two words and a **Tools** button. The words get the wider space.
- After a swipe, the two words are the next best matches. Tapping one replaces the swiped word.
- With nothing to suggest, the slots stay empty so keys do not move.

## Step 4: the Tools row

- **Tools** replaces the suggestion row in place. The keyboard does not grow.
- The row shows the typing tools chosen in Customize Orb (cursor moves, select word, undo, redo, spelling, link), then **Mic**. It scrolls sideways.
- A **×** stays fixed at the right. It brings back the suggestions.
- Opening, using and closing Tools keeps the field focused and the cursor in place.
- Remove the separate typing bar above the keyboard and the floating mic, so each button appears once.

**Done when:** the Edit reminder form shows no button floating over it, and × returns to suggestions with text and cursor unchanged.

## Step 5: reliable swipe typing

Precise swipes added words in a simulated touch test. The code returns nothing when the first or last letter is slightly missed, which may be what happens on the phone.

- Accept the neighbouring keys for the first and last letter, ranking exact matches higher.
- Insert the best match with one space after it.
- If no word matches, show “No match” briefly in the suggestion row.
- If the word list has not loaded, show “Loading words” and retry.
- Test with slightly inaccurate paths, not only perfect ones.

**Done when:** 8 of 10 ordinary words swiped at normal speed on your phone come out right. If fewer do, record the words and what appeared.

## Final check on your phone

- Type a sentence with commas and full stops in a thought, a note and a reminder.
- Swipe ten words.
- Open and close Tools mid-sentence.
- Switch between English and Kiswahili and repeat the swipe check.

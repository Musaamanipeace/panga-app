# Panga production build plan, ahead of the pitch (24 Dec 2026)

Save as `docs/agent/PLAN_PANGA_BUILD.md`. Pitch and funding material stays in `PLAN_PANGA_ROADMAP.md`.

**Status** comes from reading the uploaded code. Nothing was run or tested on a phone.
`BUILT` exists, check it · `PARTLY` some exists · `NEW` not found · `ASK` needs your answer first.

**Rule for every step:** one step per branch. Run `check:stack`, tests and build. Then tick the boxes, note what is left, and update `NEXT.md`.

**Goal:** finish what will be shown in the pitch to production quality: working on a real phone, clear messages, no half-built screens.

## How the agent works with this plan
1. Take the first unfinished step in release order. One step per branch.
2. Read the code first and report what will change.
3. **Stop and ask the owner** when a decision, screenshot, key, account setting or real-device test is needed. Ask one clear question at a time and do not guess.
4. Never ask the owner to paste secrets into chat. Say where to set them.
5. A box is ticked only when checked. Anything the agent cannot test is marked "waiting for owner test".
6. After each step, update this file and `NEXT.md` with what was done and what remains.

## Release order (recommended)
| Release | Steps | Rule |
|---|---|---|
| **1. Pitch build** | 1, 2, 3, 4, 5, 6, then Production gate | Must be finished and stable |
| **2. Public feed** | 7 and 8 together | Show in the pitch as "next" unless both pass |
| **3. Later** | 9, 10, 11, 12, 13 | Roadmap only; no half-built tabs in the pitch build |

## Progress
| # | Step | Status |
|---|---|---|
| 1 | Samsung-style keyboard | PARTLY |
| 2 | Thoughts tab | BUILT |
| 3 | Production error and success messages | BUILT |
| 4 | Card actions: Copy, Edit, Make, keywords | PARTLY |
| 5 | Speed, install, offline setup | PARTLY |
| 6 | Tutorial | BUILT |
| 7 | Panga Feed | PARTLY |
| 8 | Admin page | NEW |
| 9 | Groups and private messages | NEW |
| 10 | Creators, courses, challenges, rewards, events | NEW |
| 11 | AI assistant, notes-to-text, projects | PARTLY |
| 12 | Research: web3, radio, hosting, payments | NEW |
| 13 | Panga Radio and maker earnings | NEW |

---

## Phase 1: fix what people touch first

### 1. Keyboard  `PARTLY`
**Exists:** `src/keyboard/`: QWERTY, two symbol layers, swipe typing, English and Kiswahili suggestions (3), toolbar (**Tools · Dev · Suggest · Settings** + Mic + Float + Hide), optional number row, Dev coding key row, **Save** button in Tools, haptics, floating/resizable mode.
**Owner reference (2026-12-23):** Samsung Galaxy A07 screenshot (`public/assets/aistudio/Screenshot_20261224_014533_Chrome_5c3cea1a.jpg`).
**Target layout, top to bottom:**
1. Toolbar: **Tools · Dev · Suggest · Settings** (plus Mic, Float, Hide `⌄`). No emoji, sticker or GIF buttons.
2. Three suggestions (or scrollable **Tools** row with Orb typing tools + **Save** button for Notes/editors without closing the keyboard).
3. Number row (on by default, optional toggle in Settings).
4. Normal mode: QWERTY matching Samsung spacing — equal key widths, second row inset half a key, wide Shift and Backspace.
5. `!#1` · `,` · wide Space (language label) · `.` · Enter.
6. **Dev mode** (toggle): coding tools/keys (`Tab`, `Esc`, `Ctrl`, arrows, `{ } [ ] ( ) < > : ; = / \ | _ & ' "`); toggle back to Normal to type words.

**Still needed**
- [x] Match Samsung keyboard layout, key height, gaps and row inset from Galaxy A07 screenshot (code; **waiting for owner test** on real phone).
- [x] Add toolbar, third suggestion, number row (period key already existed), Dev mode toggle, **Save** button and **Paste** tool in keyboard Tools.
- [x] Swipe gestures **on by default** (including Backspace swipe-to-delete-word, superseding the 2026-12-19 off default).
- [x] Dev mode coding key row (`Tab`, `Esc`, `Ctrl`, arrows, `{ } [ ] ( ) < > : ; ~ = / \ | _ & ' "`).
- [x] Settings: height, haptics, language, number row, gestures, and floating reset (both in Settings and quick Settings drawer in toolbar).
- [x] Floating mode: drag by handle anywhere on screen, snap back to the bottom (docked).
- [x] Resize by a corner handle, with a floor of about 32px key width and 44px key height so typing stays easy.
- [x] Never off screen; keep the field being typed in visible; remember position per device and orientation; one-tap reset.
- [x] Dragging and resizing must not trigger swipe typing, and typing must not move the keyboard.
- [x] Fast two-thumb multi-pointer typing drops no letters; survives rotation, tab switches and modals; phone keyboard remains a one-tap fallback (unit-tested; **waiting for owner test** on real Galaxy A07).

**Done when:** no overlap at 360px and 384px, docked and floating (**waiting for owner test**); 8 of 10 swiped words are right in both languages (**waiting for owner test**); typing feels natural after a day (**waiting for owner test**).
**Limit:** this keyboard works only inside Panga. A keyboard for the whole phone needs a separate native Android app.

### 2. Thoughts tab  `BUILT`
**Exists:** its own tab (`ThoughtTrain` / `HomeThoughtsTab`) reusing shared `NoteRichEditor` (formatting toolbar + Edit/Preview + Spellcheck + Link), with Edit, Copy, Quick task, `"Work on this when free"` toggle, and `"Free now?"` filter.
**Still needed**
- [x] Use the note editor layout and formatting, while thoughts stay a separate list and tab.
- [x] Reuse the Notes editor component (`src/components/home/NoteRichEditor.tsx`). Do not copy the file.
- [x] Add "Work on this when free" to mark a thought, and a "Free now?" list showing marked ones, as an alternative to doomscrolling (optional `workWhenFree?: boolean` on `ThoughtEntry`, no schema bump or SQL needed).
- [x] Keep one-tap capture and keep existing thoughts intact.
- [x] Tap a word to place the cursor after it: verified in unit tests (`thoughtEditor.test.tsx` + `thoughtsTab.test.tsx`); real-phone feel **waiting for owner test**.

**Done when:** capture takes one tap, old thoughts open unchanged, and the editor matches Notes on phone and PC (code & tests passed; **waiting for owner test** on Galaxy A07 and PC).

### 3. Messages  `BUILT`
**Exists:** `src/utils/userMessages.ts` (`describeUserError`, `formatUserError`, `reportUserError`, `logTechnicalError`, `redactTechnicalText`, `formatSuccessMessage`) + `showErrorToast` in `src/components/ui.tsx`.
**Still needed**
- [x] One helper that turns any error into: what happened, whether work is safe, what to do next.
- [x] Log the technical detail to the console, without keys or note text (scrubs API keys, Bearer/JWT tokens, emails, env var names, query params, and quoted user text).
- [x] Success messages name the result, for example `"Task added to Today"`, with Undo where possible (preserving quiet passive saves).
- [x] Cover offline, expired sign-in, full storage, Drive disconnected and bad AI key.

**Done when:** no user sees a stack trace, variable name or bare code (verified by grep sweep + `userMessages.test.ts` + `cloudClient.test.ts` + `HomeMediaTab.test.tsx`).

### 4. Card actions  `BUILT`
**Exists:** Copy, Edit and Make task in several places; shared card component.
**Target for notes, clipboard and thoughts:** visible **Copy**, **Edit**, **Make ▾**.
- Make → Task, List, Insights.
- [x] One shared action bar for all three (`CardActionsBar.tsx`).
- [x] Make List: one item per line, preview before saving (with Undo).
- [x] Make Insights: preview, needs the user's AI key (zero mock data), marked as AI output.
- [x] Highlight keywords; tap to open in Dictionary; Back returns to the same card (`keywordLinks.tsx`, `lookup` + `thought` query params).
- [x] Keep the original item after every Make.

**Done when:** all three card types behave the same and buttons are easy to tap at 360px (unit tests green; 360px real-phone tap check waiting for owner test).

#### Task design target: Google Tasks parity (added 2026-12-23)
- [x] Mimic the **Google Tasks** app in **layout and logic** — optional `dueTime`, `recurrence`, `starred` on `Task`, auto-spawn next occurrence on completing recurring tasks, visible star toggle on task cards, and single-screen Edit task panel with Title, Star, Details, Date, Time, Repeat, Priority, List assignment, and inline Subtasks.

### 5. Speed, install and offline  `PARTLY`
**Exists:** PWA, local storage, offline dictionary and voice pieces, Drive for media, `src/pwa/offlineSetup.ts`, upgraded `InstallSettings.tsx` (**Offline workspace** checklist + storage choice), and `/home` **Offline setup** reminder card.
**Still needed**
- [ ] Measure load and tab-switch time on the A07 and a PC, then fix the slowest three (**waiting for owner test** on real Galaxy A07 and PC).
- [ ] Test install on a PC without admin or sudo rights (**waiting for owner test** on PC; no-admin/sudo user-profile note added).
- [x] "Offline workspace" checklist: models, courses, activities, documents, with sizes and progress (`InstallSettings.tsx`; shows real storage meter, speech model download progress, dictionary pack bytes, Read aloud status, saved document counts, and honest note that course packs arrive later).
- [x] Remind until set up, with "Later" (24h snooze) and "Stop reminding" (plus **Turn reminders back on** inside Settings → Install & Offline).
- [x] Storage choice: this device, or your own Google Drive for media (linking to Account/Drive settings without duplicating OAuth buttons; hosted Panga storage noted as planned after Step 12).

---

## Phase 2: guide people

### 6. Tutorial  `BUILT`
**Exists:** per-tab guide popups plus full interactive guided tutorial (`src/tutorial/tutorialState.ts`, `TutorialOverlay.tsx`, `TutorialSettings.tsx`), Home quick-start banner, and Settings → Tutorial.
1. Capture a thought.
2. Make it a task.
3. Tick it off.
4. Copy something and save it to Clipboard.
5. Set up offline use and reminders (optional).
6. Visit Panga Feed (optional — currently opens the `People` tab; Step 7 renames it).

- [x] Highlight the real button; advance when the user does the action.
- [x] Skip, resume and replay from Settings (**Settings → Tutorial**).
- [x] A clearly labelled default "Start here" activity workspace that people may delete (created once, never recreated after deletion).

**Done when:** a new person finishes steps 1 to 3 without help (**waiting for owner test**).

---

## Production gate (after step 6, before the pitch)
- [ ] `check:stack`, lint, tests and build all pass on `main`.
- [ ] Real-phone check on the Galaxy A07, browser and installed app, including the open keyboard checks in `NEXT.md`.
- [ ] PC check: install without admin rights.
- [ ] Offline: open, capture, tick off and reopen with no data loss.
- [ ] Export a JSON backup, clear the app, restore it.
- [ ] Database access rules tested with two accounts.
- [ ] No secret keys in the repo or browser bundle. Server AI routes cannot be abused to spend your credits.
- [ ] `LICENSE` added (none found). Privacy page matches what the app really does.
- [ ] Unfinished tabs and buttons hidden.
- [ ] Deployed version matches `main`.

## Pitch demo (2 minutes)
1. Open Panga on the phone.
2. Capture a thought with the Panga keyboard.
3. Make it a task and tick it off.
4. Turn off data and show it still works.
5. Show the next release: Panga Feed, labelled as planned if not finished.

Say plainly how many real users you have. Run the demo three times without a fault before pitching.

---

## Phase 3: Panga Feed

### 7. Feed (rename People)  `PARTLY`
**Exists:** People tab, search, profiles, publishing a workspace with a caption, comments, reports, blocked flags, row level security.
**Flow:** publish a workspace → preview what becomes public → add caption and category → it appears in the feed → others comment, save a copy, or take up the idea.
**Still needed**
- [ ] Rename to **Panga Feed**, with a People search inside it.
- [ ] Post type: Panga exclusive or community. Label them.
- [ ] Filters: courses, challenges, campaigns, activities, ideas, events, showcases.
- [ ] Ideas feed: "Take this up" creates your own workspace and links back.
- [ ] Completing a task **offers** to share it. Nothing posts automatically.
- [ ] Cards first. Video and audio as links or embeds at the start; uploads once storage cost is known.
- [ ] Track record on profiles: finished tasks and challenges the user chose to show.
- [ ] Pagination, block user, report review.
- [ ] Check the publish bundle never includes API keys, tokens or private notes.

**Done when:** two real accounts can publish, filter, comment and report on two phones.

### 8. Admin page  `NEW`
- [ ] Admin role stored in the database and **enforced by row level security**. A hidden page alone is not protection.
- [ ] Create, edit, feature and schedule Panga posts.
- [ ] Review reports; hide posts and comments; block accounts.
- [ ] Set categories and challenge dates.
- [ ] Log every admin action.

**Done when:** a normal account is refused by the database, not just by the screen. Build this before inviting the public.

---

## Phase 4: connect people

### 9. Groups and private messages  `NEW`
- [ ] Tables for groups, members (owner, moderator, member), shared workspaces, conversations and messages, each with access rules.
- [ ] Share a workspace to a group as read or write. Keep each person's own copy and offer merge, with history.
- [ ] Messages: text first, message requests from strangers, block and report.
- [ ] Tell users plainly that the first version is **not end-to-end encrypted**.
- [ ] Set a minimum age before launch, and read ODPC data protection guidance.

**Done when:** an outsider cannot read a group or chat, proven by access tests like `03-rls-checks.sql`.

---

## Phase 5: grow

### 10. Activities and roles  `NEW`
Build one at a time, each as a feed category plus a workspace template.
- [ ] Roles: **Panga Creators** first; Project Managers and Mentors when real people volunteer.
- [ ] Courses, 5 minutes to 2 hours, built on free YouTube videos. Credit creators; do not resell their videos. Selling comes later.
- [ ] Corrective courses (`ASK`: for whom?).
- [ ] Challenges with a start and end date. Rewards only for a select opted-in group, badges first.
- [ ] Songs, skits, articles, public speeches. Share to WhatsApp, Instagram, LinkedIn and websites.
- [ ] Song prompt instructions (from you), for paid Suno users or local models. Check each licence.
- [ ] Events: sports and food tabs with schedule, announcements, order list; automation later.
- [ ] Activities people can do with their AI credits for services Africans need: translations, vendor stock sheets, study guides, voter information from official sources, farming and health checklists with expert review.

**Users to test with:** sportspeople, students, designers, project managers, developers, producers, vendors, voters.

### 11. Assistant and documents  `PARTLY`
**Exists:** AI chat with your own key, app actions, voice, PDF reading.
- [ ] Idea → detailed project document: goal, steps, research with links, done and not done.
- [ ] Photo of handwritten notes → editable text, with unclear words marked.
- [ ] Borrow Kilo and OpenCode patterns: plan, approve, act, undo. Do not host coding agents at first.
- [ ] Larger features become GitHub issues with exact instructions.
- [ ] Collaborators propose plan changes by pull request. You approve.

### 12. Research before building  `NEW`
| Question | Output |
|---|---|
| Web3 and P2P for messages or sharing? | Two-day prototype; compare cost, offline delivery, moderation, sign-up friction with Supabase |
| Panga radio (step 13) | Streaming and data cost, licence terms |
| Hosting for 2 million users | Cost per 1,000 active users, cheapest option |
| Payments (courses, storage) | M-Pesa options, fees, terms; move off Vercel's free plan |
| Free time in Kenya | KNBS Time Use Survey plus your own short survey |
| Rada | Same repo or separate, and what it shares with Panga |

---

### 13. Panga Radio and maker earnings  `NEW` (release 3)
**Radio**
- [ ] Owner writes contributor instructions for songs and prompts.
- [ ] Submit → rights declaration → owner approves → published on Panga Feed → added to the radio playlist.
- [ ] Player with play, pause, skip and report; shows the maker's name; data use visible.
- [ ] Record the tool, plan and date for every song. For Suno, accept only songs made and downloaded on a paid plan; free-plan songs are personal use only. Check suno.com/terms again before launch.
- [ ] No other people's songs, lyrics or voices. A paid plan does not guarantee copyright in an AI song.

**Makers (videos, songs, other content)**
Principle: makers earn from money their content actually brings in.
- [ ] `ASK`: maker's share, and what counts (direct sales, or a split of radio/ad income by plays).
- [ ] Written terms before the first submission: share, costs deducted, licence to Panga, removal, payout timing and minimum.
- [ ] A ledger each maker can see: plays, income, share, paid, owed.
- [ ] Anti-fake-play checks, M-Pesa payouts, tax and legal advice, adults only unless advice says otherwise.
- [ ] No earnings promises until there is income.

## Related apps
- **Rada:** a separate support app, possibly in its own repo (undecided). Nothing from it goes into the pitch build. Later, connect by links or a small agreed API.

## Where each note is covered
| From your pages | Step |
|---|---|
| Snappy phone and PC, no sudo, cloud or Drive storage | 5, 12 |
| Offline setup reminders | 5 |
| Thoughts tab, anti-doomscrolling | 2 |
| Brainstorm → steps and research, project documents | 11 |
| Handwriting to text | 11 |
| Default activity workspace, track record | 6, 7 |
| Feed with video, cards, audio, saved on Drive | 7, 5 |
| Creators, Project Managers, Mentors | 10 |
| Courses, speeches, songs, skits, marketing, events | 10 |
| Challenges, time limits, rewards | 10 |
| AI-credit activities for African needs, open source | 10, 11 |
| Kilo and OpenCode, server limits | 11, 12 |
| GitHub issues and instructions, collaborators, partners | 11, roadmap |
| Web3, P2P, communication by server | 9, 12 |
| Radio and maker earnings | 13 |
| Free-time survey, user groups, 2 million | 10, 12, roadmap |

## Questions to unblock
1. Radio: what share do makers get, and from which income?
2. ~~Is "dev mode" a coding key row?~~ **Answered (2026-12-23):** Yes — Dev mode toggle gives coding tools/keys; toggle back to Normal to type words.
3. Feed: can anyone post at once, or do you approve first?
4. Minimum age?
5. Who may message whom: anyone, or only after accepting a request?

## Prompt for AI Studio
> Read AGENTS.md, docs/agent/USER_RULES.md, NEXT.md and PLAN_PANGA_BUILD.md. Follow "How the agent works with this plan". Start with the first unfinished step in release order. Tell me which files you will change, anything that conflicts with earlier decisions, and what you need from me. Wait for approval. No Firebase, no mock data, no unrelated changes.

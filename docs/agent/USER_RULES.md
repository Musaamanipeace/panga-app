# USER_RULES.md

Every rule the user has given me, verbatim where possible, dated. Rules persist until the user removes them.

## 2026-11-22 — task prompt: bootstrap agent workflow

- "Inspect the repo first. If any file below already exists, merge into it. Never overwrite or delete existing content without asking me."
- "Do not assume my stack, test commands, or conventions. Detect them from the repo. If you can't detect something, list it under 'Open questions' in your final report and leave a clearly marked `TODO(user)` placeholder in the doc."
- "Make one small commit per file or logical unit, each on a branch, via the issue workflow defined below. Use that workflow for this task itself: create an issue ('Bootstrap agent workflow'), branch, commit in small pieces, open a PR containing `Closes #N`, merge if mergeable."
- "Do not invent rules I haven't given. Everything you write must trace to this prompt. Where you add something extra, mark it `(suggested, needs user approval)`."
- "New rules I state in chat go into `USER_RULES.md` immediately, with the date, in my words. Rules persist until I remove them."

## 2026-11-22 — revised implementation plan (BYOK Supabase, no Google)

- "Users bring their own Supabase project (URL + anon key). The app never ships with a default Supabase instance."
- "Only three ways to persist data: default offline (local IndexedDB), online sync via the user's own Supabase, download/upload a JSON snapshot."
- "Completely remove Google Drive sync and all references to it."
- Follow-up decision: "Every Google/Drive reference" — remove Google Calendar integration too and rewrite Google Drive link wording. Keep the local calendar.
- "Sign-up: User must first provide their own Supabase URL + anon key in Settings, then create an account. Sign-in: user already has credentials configured, enters username + password."
- Follow-up decision: "allow optional guest login, but even as a guest, you could go to settings, add the key, and once you do that, it should prompt you to sign in using user name and password, as your data will now be stored on supabase, not just locally." Then: "it should ask the user what the user wants" (sign in / create account / migrate data).
- "Data must not leak between users or after sign-out."
- "JSON export while signed in must restore the user as signed-in (not as guest) when imported later."
- Follow-up decision: snapshot must carry "all saved data. username, login status, supabase data"; "uploading a json file, should be the same as logging in."
- "my sign in is not a security measure. its just so that i can acces my data from the cloud." Therefore full parity is preferred over secrecy: include the Supabase session and API keys in the JSON snapshot.
- "API key fields in Settings must start empty (no pre-filled characters). Use placeholders only."
- Header Sync UI decision: "Keep a status indicator" — a simple storage-mode badge, no export/import actions.
- "Improve voice-to-speech transcription speed with concrete technical changes." (steps 4 and 5 of the plan)

## 2026-11-25 — Google Drive auth/sync & API key input behavior

- Google Drive sign-in and JSON backup sync is implemented client-side across the landing page, Settings, and Menu (showing signed-in / signed-out status in the Menu), with explicit confirmation & conflict guardrails between local and online work.
- AI provider API key inputs in Settings must never come preloaded with starred/autofilled values; masked stars and `Saved` status appear only when a human keyed in and saved a key, and an eye icon provides a 1-click peek that hides automatically without a second click.

## 2026-11-26 — Reminders dated checklist & no-server rules (owner vision)

- "drop the sever, we won need it. notifications inside the app are fine enough." No server, no Web Push, no background scheduling, no snooze, no advance-notice offsets, and no missed/catch-up alerts list.
- "a reminder is as such, you can add a timed notification, or you could leave it as a reminder. when you tick it off, it deletes. you dont need to be reminded any more."
- "youll go to your reminders and check. ooh, what i gotta do today, and you might not care about it. then you can see what did i not do yesterday, so you go to past events, and you tick some off, and leave some open."
- "you can set daily reminders. weekly, whatever. 2 day, 3 day. thas the vision." Ticking a repeating reminder completes the current occurrence and advances it to its next scheduled date rather than deleting the series.

## 2026-11-27 — Media Drive routes, workspace templates/nesting, Notes persistence, quiet auto-sync & escape UX

- **Add Media tab**: Quickly save image and sound files directly to Google Drive (`panga/media`); store only lightweight routes/metadata in JSON backups (never raw binary blobs in JSON) and cache recent previews locally for offline access.
- **Notes & Train of Thought**: Notes tab defaults to an open editor and saves/restores draft state; Train of Thought is workspace-scoped, collapses at 5 items for `Show history` / `Show fewer`, and includes a Copy button on each thought item.
- **Main workspace & starter templates**: `Main` acts as the global workspace and prompts to move newly created items into a specific workspace. Preload `Developer` (git commands + workspace scripts), `Daily routine` (can start empty), and `Social events` templates — deletable and restorable on demand.
- **Nested workspaces alongside folders & split workspace controls**: Support parent workspaces and subworkspaces alongside existing note folders; separate the workspace switcher from a dedicated `+ Add workspace` button; support global cross-workspace search across all workspaces.
- **Consistent mobile & desktop dismissal**: Include escape/dismiss buttons across components (bottom `Close`/`Cancel` for phone ergonomics alongside top-right `×` and `Escape` key).
- **Google Drive auto-sync & alerts**: Auto-sync quietly after edits and prompt only on conflicts; include remaining in-app reminder alert banners and `.ics`/`.zip` calendar import.

## 2026-11-28 — AI Daily Insights & Track Record

- "An ai powered daily insights that updates at 10 am. It's based of all your workspaces. It basically tells you key takeaways and suggestions on what to do right now."
- "And another called track record that checks against completed tasks."
- "On a phone, selecting workspaces automatically opens keyboard. I need that not happen, have it only open keyboard when I click the typing space , meaning I want to type"
- "All I asked for was to be able to edit text saved as thoughts. What you added was the option to save in different workspaces. The app we have built , chrome gives the error could not load the page on mobile phone. App keeps crashing after a minute or so. Cl tests failed even though vercel deployment succeeded. But changes are not present."
- "Keep the option for saving thoughts in specific workspace"

## 2026-11-29 — Workspace multiselect, sync status & Media tab text files

- "to this current state, add multiselect on the manage workspaces so i can delete multiple workspaces. replace the online status with a sync status."
- "and in the media tab, i want to be able to store text files as well. .md, .sh, .txt, what other text file would yourecomend? would you recomend spreadsheets and pdfs as well? html too? i would think so"

## 2026-11-30 — Static Quick links atop, remove redundant homepage AI/Thoughts cards, keep buttons & add header Tabs dropdown

- "Quick links would serve better as a static component atop, I should be able to hide the homepage ai assistant and thought tracker, leaving the thoughts button and the ai assistant button. Intact, instead of hiding them, let's remove them. This must be confused with deleting the features entirely, just restricting the access. They are redundant where they are presently. In the header add a tabs button that drops down to all tab routes."
- Confirmed keeping on-page `<nav className="pg-chips">`: "Keep them."
- "task list and task list items do not have a copy button. they need one."
- "implement whats in the document." (adopted updated `.agents/skills/documentation-handoff/SKILL.md`: record real check results in `PROGRESS.md`, always update `NEXT.md` with remaining work or `"No further work identified"` + `"Suggestions (not approved)"`, keep `README.md` updated in the same PR with no secrets/local paths/marketing/agent-doc notes and re-read against code, keep docs in small commits without `Co-authored-by`, and include **Docs updated** in every `completion-report`).

## 2026-12-01 — Actionable sync status
- "there is a synced status. it need be actionable. press it, and you can continue syncing."

## 2026-12-01 — Assistant Phase 1: uncluttered screen & 24h Undo Activity
- "proced with phase 1 with your recomendation, as slong as the screen is not declutered. id radher press a small button to access all my undoables" (24h Undo expiry in History → Activity, keeping the main assistant screen uncluttered).

## 2026-12-01 — Paid Pro Tier ($0 Build Cost), Note Export, Custom Color Schemes, Donate, Share App & Share Workspace Plan
- "Add feature to export a note as your preferred file type into drive or into downloads, but it's a paid feature. You'll have to upgrade."
- "Therefore plan for an Mpesa and paypal payment. I have to build completely for free."
- "To the plan, add changing color schemes as another paid feature. Free tier will offer light and dark. In paid, you would be ae.to literally edit any color. To replace the existing light or dark ."
- "Plan for a donate button aas well. And a share this app button. As well as share a workspace feature."
- "The plan will sit in the docs. Save open questions in the plan if any. I can't answer them now."

## 2026-12-02 — All-free features (no payment methods) & app-wide Spellcheck toggle
- "Remove the business logic plan, I don't need it. Instead, implement those features without any payment methods. It's all free. So radher edit the plan."
- "There one problem with the spelling check through out the apps input module. It is forced to spell check. Let that button act radher as a toggle, since people write in different languages. In my case especially stability. Show me the new plan and wait for my approval"

## 2026-12-02 — New workspace defaults to top level
- "Creating a new workspace must default to top level. So that on makes it a subworkspace only if they want"

## 2026-12-06 — Thumb-first Orb rotation, unified Typing Assistant, Thought Editor overlap cleanup & Customize Orb separation
- **Middle-most focus rotation**: Provide a smaller **Rotate Focus** (`↻`) button beside the Orb to smoothly cycle ring options into the middle-most thumb slot without mutating saved **Customize Orb** preferences.
- **Unified circular Typing Assistant**: Integrate Typing Assistant cleanly into the Orb (`Mic` when soft keyboard hidden, `Type`, `Save`, `Close` + configured tool strip) when active, collapsing back to a compact Keyboard icon when unfocused or rotated away.
- **Thought Editor overlap & redundancy cleanup**: Remove `.thought-caret-toolbar` and duplicate bottom `Close`/`Save` footer from `ThoughtEditorSheet`, keeping one `Close`, one `Save`/`Add thought`, and `A-`/`A+` in the single header row while Orb Typing Assistant provides cursor/undo/redo/spell/link tools.
- **Settings vs. Customize Orb separation (`ui-no-redundancy`)**: **Settings → Orb** owns only basic Orb toggles (`Size`, `Left-hand mode`, `Large controls`, `Remote-only mode`, `Reset position`) and a link to `/customize`; **Customize Orb** (`/customize`) exclusively owns Page 1, Page 2 (allowing `0` items without snapping back to defaults), Available Actions, and Typing Assistant Tools using drag-and-drop handles (Pointer Events + keyboard arrows) and `+ Add` / `− Remove`, without duplicating basic Settings toggles or a bottom `Close` button.
- **Go To Instant Search & Page 2 clearance**: Keep controls clear of the radial arc (`below` or `above` Orb based on vertical position) so bottom controls never collide with arc buttons, and provide non-autofocus instant live search in **Go to** (Escape clears query before closing, flat matches show nested workspace breadcrumbs).
- **Green Execute, Green Focus, Bottom-Back Sheets & Forward/Back Replacement (2026-12-06)**:
  - Place a single green **Execute (`✓`)** button right next to the Orb for thumb-close execution of whichever ring item or Typing Assistant action (`Mic`, `Type`, `Save`, `Close`) is highlighted green in the middle-most focus slot (`[data-middle-focus="true"]`).
  - Replace Orb pages (`1/2` page switcher and Page 1 / Page 2 split) and the single `↻` Rotate selector with adjacent **Back (`‹`)** and **Forward (`›`)** selection buttons beside the Orb that step backward and forward across the unified ring list and Typing Assistant actions.
  - Anchor **← Back** in the bottom footer of top-layer Orb sheets (`Go to`, `This screen`, `Quick links`) and remove both bottom `Close` and top-right `×` buttons when `← Back` is present (backdrop tap and `Escape` dismiss everything).
- **Go to & This screen bottom height limit (2026-12-06)**:
  - "For go to and this screen, make sure the layout that opens up never exeeds the half of the screen. It should max to about 45 percent from the bottom."

## 2026-12-07 — Free-floating Orb, single-target viewport-segment This screen, horizontal Type bar, Remote Quick links creator & Mic deduplication

- "`This screen` highlighted text. It should snap to an actionable button that is in the segment the screen is scrolled to, and there should just be one green highlight as opposed to every actionable button being pre highlighted." (Clarified: "Snap to buttons and inputs in current viewport segment", never inline prose links).
- "The orb snaps too far to the left." (Clarified: "Keep Orb free-floating wherever released inside viewport" rather than hard edge-snapping).
- "Type assist should be the original bar." (Clarified: "Always show horizontal Type bar instead of circular typing ring").
- "Add quick link using remote." (`OrbQuickLinksSheet` supports adding URLs, pasting links, searching/filtering Panga items, and removing custom shortcuts inline).
- "Remove duplicate mic buttons." (Clarified: "Keep single Orb Mic pill and Chat composer Mic only" — no duplicate `Dictate` ring item or circular Typing Mic button).

## 2026-12-07 — Multi-select for TaskFlow and all management tabs

- "i need multiselect for task flow. any other tab will need multiselect as well for management, mass deleting, mass moving ." (Supported across TaskFlow, Reminders, Lists, Links, Notes, Clipboard, Media, Track record, plus Vocab & Offended panels, keeping default screens uncluttered when not selecting).

## 2026-12-08 — Pop-up editors with Orb Type Assist, universal linking, Extract link to clipboard & Clipboard item titles

- "pop up edit tabs (eg reminder editer) will close when i press the orb. therefore i cannot use type assit while using them, and therefore cannot add a link. im also unsure weather i can add any route in the app. i tried adding some panga apps and i couldnt find them, they dont appear in the search. i should be able to link resources, tabs, settings, and therefore it seems i need to add extract link to clipboard to those options, where it would immediately save it to my clipboard. means id need the clipboard items to have a title option."
- "move the sync status action next to tab selecto at the top"
- "i tried pressing this screen while a drop down was expanded and it collapsed. map out all drop downs, edit pop ups, and collapsible top layer components, and make it such that when i press this screen, they dont collapse. and for a further safe guard, add an "x" button to collapse. them as well."

## 2026-12-09 — UI redesign fallout
- "the philosophy of this tool is to perform tasks with the least amount of effort, and it should be cross platform"
- "I need all three to show. you can use icons. copy icon box, pencil for edit, black folder with white arrow for move, any other option in drop down."
- "the add button should pop up to either add folder or item(note link etc) and i want the filters, to be above the content, not below."
- "id like deep links to open the exact item, unless it brings challenges"
- Thought titles: "autofilled from the first line and editable."
- Copy from Thoughts: "copy to system clipboard, to panga clipboard or to notes", choosing workspace and folder first when copying to notes; both a new note and appending to an existing one.

## 2026-12-09 — Phone layout (Samsung Galaxy A07), Panga apps tab switching & single Orb Mic

- "Phone layout is broken. Workspace selector is too far to the left. Yested on samsung galaxy AO7. I cant change tabs in panga apps, its stuck on greengo. When i browse tabs in panga apps, i should either browse different panga apps tabs or go home. In the edit thought tab, for some reason the mic icon sticks to the top left of the screen. It should be on the orb. This is the phone layout which i struggle with. This mic icon i speak of is a second mic and its stuck there. On top of the save button. The duplicate mic icon seems global. I just need the orb mic."
- "Move the sync button next to panga on the header."

## 2026-12-12 — Wheel Typer
- "implement the plan and provide a zip, keeping in mind this project is deployed on vercel."
- Controls, from the approved plan: scroll moves; left click or wheel press types; right click is space; hold left and scroll deletes; hold right and scroll changes layer; scroll up to a suggestion then left click; click in the text area turns typing on; click outside or Escape turns it off.

## 2026-12-12 — Orb Global Search button & Wheel Typer speed control
- "i think the orb by default has the mic and type button.add a global search tool button, when clicked, it just moves you to the global search tool. it doesnnt open the keyboard. i can open the keyboard with the type toll."
- "to panfa apps wheel typer, add a speed controll to the "wheel. " i need to be able to scroll as slow as possible to feel comfortable while typing."
- "add physical left right scroller icons for scrolling, incase i dont want to scroll using two finger movement."
- "i need to try something. the orb has the type assistant buton. once you press it, to those options, add the option to use wheel typer in that specific text box."
- "you see the search icon by default on the orb, very good feature. another static icon just like the search, is a tabs icon. itll be those two."
- "whats more important is to make wheel typer installable as an extension, straight from the app or the browser. plan and wait approval" (target browsers: "chrome and firefox")
- "add an icon to represent add a subtask on every task card"
- "the lists tab has a problem which might be present in other tabs as well. the add button does not work at all. inpect and make a correction plan for me to approve"
- "arrange resources by date and time. display it."
- "display the date in a light green color. very light green"

## 2026-12-13 — Landing page like the supplied image; npm test
- "i just need a landing page like this image. dont add any pricing details. and npm run test also fails. its already deployed on vercel."

## 2026-12-13 — Select up to three changeable Orb static bar tools in Settings
- "the orb has default static buttons. search and tabs. in the settings, place settings to select upto three tools . i can change the tools as well. if you understand, proceed."

## 2026-12-13 — SVG Panga logo, Landing green & orange-purple blend, sunset-orange light theme splash & Type Wheel cursor scrollers
- "use this svg as the panga logo, panga text on landing page should be light green, the text everything on the landing page should be a blend of orange and purple. and a hint of deep sunset orange to the purple background all though out. in the light theme, do so for the purple coloured buttons or components. its deep purple with a splash of sunset orange. add two more scrollers to type weel to scroll the cursor position .if understood proceed."

## 2026-12-13 — Top-left Tabs selector label (no underline) & PNG logo for installed app icon
- "the tab selector on the top leftish. please remove the underline and the lable should just be tabs, since every tab has a title as well."
- "use the png logo for the installed app icon as well."

## 2026-12-13 — Remove template workspaces & folders; replace Menu Wheel Typer button with Orb toggle
- "remove the template folders and workspaces. they are vague and under-developed. ill add new templates much later."
- "on the menu, theres a redundant button, wheeltype. instead add an option that hides the orb. an orb toggle"

## 2026-12-14 — User accounts and workspace template sharing (`PLAN_ACCOUNTS_SHARING.md`)
- Adds a small server (`cloud/` Cloudflare Worker + D1 + R2) for user accounts and workspace template sharing only. This changes the earlier "no server" rule (from 2026-11-26) for those two features while keeping the app local-first.

## 2026-12-14 — Hide Orb option in scrollable Orb menu
- "Then add a hide-orb option to the scrollable the orb menu"

## 2026-12-14 — Menu fix, quiet saves, unified Undo/Redo, instant deletes, local Profile (Phase A) & Landing update
- Fix Menu CSS by merging duplicate rules into one owner, using uniform wrapping rows with right-aligned values, grouping under Navigate / Data and sync / App / Account, scrolling on short screens, and reserving the top row for the profile header.
- Saving items shows no pop-up toast (suppress passive `"success"` toasts without an `action`; keep `"error"`, `"info"`, actionable toasts, and inline button labels).
- Provide unified Dexie Undo/Redo (50-step cap, `Ctrl/Cmd+Z` & `Ctrl/Cmd+Shift+Z` ignored in inputs, device-local **Menu → Quick actions → Show undo and redo** toggle placing Undo/Redo beside the workspace switcher, deletion tombstones in sync, cancellable deferred Drive media deletes, and workspace delete undo).
- Deletes happen immediately with no confirmation dialog and no delete toast (relying on Undo); keep confirmations for Start afresh, Upload JSON, unsynced Exit/Sign out, discard unsaved edits, linked-thought move warning, and AI approval cards.
- Build `/profile` as Phase A (local profile only — NO "Public" workspace toggle), extending `AccountPanel.tsx`, rejecting SVG uploads, enforcing a 5 MB cap, cropping/re-encoding avatars to `256×256` WebP/JPEG on `<canvas>` to strip EXIF, and storing plain-text bios capped at 200 graphemes in `accountSettings` so JSON backups and Google Drive sync carry it.
- Update Landing copy naturally for Undo/Redo, quiet saves, and local profile with no pricing or unverified claims.

## 2026-12-14 — Tabs icon placement & alignment; remove bold top line on active subtab
- "but the 'tabs text after the icon, not before the icon. level it as well.its height in the div container."
- "This bold line on a specific tab window is distracting. do away with it. the bold line atp the div, on the top border of a selected window/subtab."

## 2026-12-14 — PLAN_AI_AND_BACK: back button, and fewer, smaller, safer AI calls
- Implement `docs/agent/PLAN_AI_AND_BACK.md` strictly in order: `A → B1 → B2 + B4 → B3 → B5` (with B0 cleanup and B7 tests).
- No mock data in app code, no `Co-authored-by` tags, no new server or dependency, no open questions.

## 2026-12-15 — Instant Tasks, Offline Dictionaries & Selective Sync (`docs/agent/PLAN_QUICKTASK_DICT_SYNC.md`)
- Selective sync ("files" & "versions"): Google Drive workspaces, `panga/media`, `panga/exports`, and Drive revisions.
- Offline dictionary pack host: Hugging Face dataset repo.
- Offline dictionary domain order: English general, digital & programming, medicine & biology, mathematics, Kiswahili; Wiktionary subject slice (CC BY-SA / GFDL) is approved for literary terms.
- Quick tasks: Manual `"New list…"` only (never auto-propose creating new lists), and unapproved drafts stay device-local (`localStorage`, excluded from snapshots and Drive sync).
- Delivery order: Implement Phases 1 & 2 (Instant tasks) first, then proceed to Phases 3–4 (Offline dictionaries) and 5a–5c (Selective sync) in subsequent sessions.

## 2026-12-15 — Expanded Orb Ring: Replace Duplicate Search With Hide Orb
- "instead of having a search icon both on the unexpanded orb and the expanded orb, replace the expanded orb search with gide orb icon. righ there on the first appearing icons by default."

## 2026-12-15 — GitHub Turnkey Offline Dictionary Packs
- "yes use github. i dont understand what i have to do on hugging face, it seems i have to look for a dictionary, create a repo, paste the repo/ctalog link, sunds like alot. is there a way, using github, where all you click is download?" (Zero env keys, zero Hugging Face setup, automatic default GitHub `dict-packs` catalog built via GitHub Actions workflow.)

## 2026-12-15 — Erase Standalone Quick Task; Make Quick Task a Resource-Level Option
- "the quick task fucntion was grealy misunderstood. erase it. its an option available on each resource. but most specifically thoughts and notes, as thats what would mostly record an idea you would want to implement."

## 2026-12-15 — Thoughts Drawer Close Button Placement
- "Tge exit 'x' button on the thoughts tab sgould move right next to the label thoughts since the microphone icon overlaps in on lobile devices."

## 2026-12-15 — Instant Background Sync, Always Open on Home & Editable Orb Menu (`docs/agent/PLAN_INSTANT_SYNC.md`)
- **Never interrupt typing or navigation**: Sync never opens a modal, toast with action, route change, workspace switch, focus change, or scroll jump; remote data is never applied while busy, is applied per record in place, and never replaces device-local state (active workspace, session, undo history, theme, per-device sync selection, device settings). Sync state lives in the existing status indicator (`syncStatus.ts`), not in new banners.
- **No schema/dependency/snapshot changes without asking**: No new dependency, no Dexie version bump, and no snapshot-format change without asking first (Stages A–E, H, I need none; Stage F is blocked until approved).
- **Stage discipline & workflow**: Work step by step; stop and ask if stuck or a question is open; no assumptions, placeholders, or mock data; one issue per stage with branch `type/<issue#>-short-name`, small commits `type(scope): imperative summary`, PR with `Closes #N`, no `Co-authored-by`, and run `npx tsc -b`, `npx vitest run`, `npx oxlint`, `npm run build` before every PR.
- **Always open on Home & editable Orb menu**: Opening Panga or picking a workspace lands on the Home overview (`/home?tab=Home`), and **Settings → Orb** edits and arranges the Orb ring menu (`remoteItems`) directly with touch-friendly Up/Down/First/Last/Remove controls.

## 2026-12-15 — Remove Redundant Menu Link-to-Clipboard Option & Computer Keyboard Shortcuts
- "in the menu there is an add link to clipboard option. remove it. it is redundant and was for an older model."
- "im also sure peple will hardly use computer shortcuts. remove them from the project and from the menu frontend as well. the compter keyoeard shortcuts"

## 2026-12-15 — Reliable "Define with AI" (`docs/agent/PLAN_AI_DEFINE_FIX.md`)
- Implement `PLAN_AI_DEFINE_FIX`: cache only validated structured `define` JSON replies (`validate` hook in `gateway.ts`), raise `define` `maxOutputTokens` to `600`, tighten prompts, surface a clean `"The AI answer was incomplete. Try again, or add a custom meaning."` error (without retrying automatically), and advance pending vocabulary sync past single-word incomplete replies while stopping on fatal errors.

## 2026-12-15 — Keep Tab Titles Distinct From Filter Labels
- "instead of using the labe links as the title, all im seeing is a title called folders. make sure the titles dont get consfused with the filters. i f you understand please impliment" (Keep root `pageTitle` as the tab name across **Links**, **Notes**, **Reminders**, **Media**, and **Track record**, rather than replacing `pageTitle` with filter/view names).

## 2026-12-15 — Mount Session Changes Onto Incoming `<unpulled-ref>` Base
- "Treat `<unpulled-ref>` (e.g., `origin/main` or `HEAD~1`) as the new base. Keep my session changes from the current working tree/diff and mount them on top of `<unpulled-ref>` (rebase or patch-apply semantics)." Never discard local/session changes; inspect overlapping files side-by-side; preserve session edits unless incompatible; verify final state against `<unpulled-ref>`.

## 2026-12-16 — Centered Workspace Title, "Workspaces" Dropdown Label & Expanded Thought Grammar & Spelling
- "There's a tabs label. There's a pencil icon to the far right of it; I'd like the workspace name as a title in the middle of that space. And for the workspace selector dropdown, just call it 'Workspaces,' as the actual name of the workspace is to be displayed as that title which I'm referring to, and the expanded thought tab does not show the grammar and spelling button."

## 2026-12-16 — Move-to-Workspace Dialogs Scroll Internally Without Scrolling Layers Underneath
- "The move function that allows me to move items to workspaces does not scroll. Atleast in the thoughts tab it does not. It scrills the lyer underneath that screen. Fix everywhere even outside thoughts tb"

## 2026-12-16 — No Post-Move Pop-Up After Moving a File's Workspace
- "There is a pop up that occurs jjst after moving a files workspace. I dont need it"

## 2026-12-18 — Global Font Nunito, Single Menu Sync Button & Home Tab Saved Item Counts
- "Change the global font to nunito"
- "The menu sync section has three buttons that are just duplictes. Just hve one button that irther says sync,,, or if synced sys synced , quoting how long ago. Then a sign out button , add json, start afresh are ok."
- "I need the home page to show the number of saved items per tab"
- "Overwrite drive with local is a dangerous option. Iether merge both or choose which files / vesriins to keep and not to keep"

## 2026-12-19 — Panga Master Plan (Revision 2): Stack Lock, Navigation, Supabase, People & Keyboard (`docs/agent/PLAN_MASTER_2026-12.md`)
- Backend: one Supabase project owned by the user with row level security (RLS), replacing the Cloudflare Worker, D1, and R2 plan (`PLAN_ACCOUNTS_SHARING.md` Stages 3 and 4 superseded).
- Hosting & stack lock: GitHub to Vercel only; Supabase is the only database, auth, and storage. Never add Firebase, Firestore, Firebase Auth, Firebase Hosting, Cloud Run, or Google Cloud deployment configs; never use AI Studio's Deploy button; delete unused `firebase-applet-config.json`.
- Sync: autosync all non-media data through Supabase; media stays in the user's Google Drive (`drive.file` scope). AI keys stay device-local only and are never synced or published.
- Sign-in: Google and email/password through Supabase Auth; signing in requests no Drive permission and must never call `switchUserAccount()`.
- Quick fixes: rename `"Main (Global)"` → `"Global"` (label only, preserve custom names); add/edit popups close immediately after successful save and stay open with error on failure; Wheel Typer shows the `"built for computers"` notice + Back button on touch-only devices and hides extension install prompt on phones.
- Redesign: stacked tab selector (`‹ name ›`, `"Tab X of N"`, Home first stop) above workspace selector (`‹ name ›`, `"Workspace X of N"`, Global first, nested follow parent, archived skipped); plain boxless header icons (44px tap area, `:focus-visible` ring only); sync dot with no text; summary row with item count, `⋯` screen actions, and Add pill; cards show checkbox + title, then date + Subtask + Move + `⋯` (edit on tap, Copy in `⋯`, remove card Pencil); Undo and Redo move to a **Quick actions** group at top of Menu (`"Show undo and redo"` toggle still brings them back beside workspace switcher).
- Approved decisions: no passphrase-encrypted AI key sync for now; no unique `@handle` for now; daily Supabase keep-alive workflow enabled; Home is first tab stop; Space drag cursor always on, Backspace swipe-delete off by default; Panga keyboard built last (Stage H); delete `firebase-applet-config.json`.
- No `Co-authored-by` tags; one issue, branch, small commits, and PR per stage; `check:stack` CI check guards the stack lock.

## 2026-12-19 — Owner Directive: Delete Docker (Q9) & Complete Stage E
- "Ive deployed and set everythinv on vercel supabase and google cloud. I believe there is a stage E thats not complete. Delete the docker. All steps done exept gitub actions settings"

## 2026-12-20 — One Account (Supabase Google), Drive for Media Only & Orange Tab/Workspace Names (`docs/agent/PLAN_AUTH_LANDING.md`)
- The **account** is Supabase Auth with Google (what "sign in" and "sign up" mean in Panga); signing in must never call `switchUserAccount()` or change which local DB is open.
- **Google Drive is for media only** — not an account and not a sign-in.
- **Local use stays available** without any account (Download JSON, Upload JSON, Start afresh stay).
- Signing in gives **autosync** across devices; AI API keys never leave the device.
- Use the orange accent (`--color-accent-warm`) on the **tab names in the scroller** and on the **workspace names** only.

## 2026-12-21 — Bright Orange Loading Card Border Flash
- "The loasing animation where light flashes. Remove it . Instead, let a light flash throught the borders of all current cards available for any losding screen. A bright orange"

## 2026-12-21 — Thoughts in Tabs
- "Thoughts must be a part of tabs"

## 2026-12-21 — Selected Scroller Title Fully Visible by Default
- "Now shorter names like lists, when selected, the title on the scroller is still hidden. Ny default it must be fully visible"

## 2026-12-23 — Samsung-Style Keyboard, Swipe Default On, Notes Save Button & Google Tasks Parity
- "The keyboard is this samsung keyboard, but with all additions. The normal mode is basically thus, and theres a tools toggle, and dev mode. Toggle. Dev mode just gives you tools for dev. If you want to go back and type words go to norm."
- "Swipe on by default." (Supersedes 2026-12-19 decision `Backspace swipe-delete off by default`.)
- "Notes tab saving should be such that i dont havr to close keyboard to save, hence a save button on the keyboard tools."
- "Add to the plan that a task should aim to mimic googles tasks app. In layout and logic. As in what a task 'has'."

## 2026-12-23 — CI Failure Prevention & Documentation Workflow
- "Fix cl webpush fail. One common mistake is outdated json. Add such a measure to agents.md. if you find another problem add it to documentation to avoid it in future. Add a rule to be doing this as a part of workflow"

## 2026-12-23 — Clearly Divided Layout (No Touching Components or Cards)
- "The layout should be clearly devided. Document this. Componets, cards, shouldt be touching re each other"
- Every screen, drawer, and card must separate distinct sections (header, composer/controls, filter bar, card list, pagination, footer) with clear spacing (`>= 8px` between sibling buttons/controls, `12px` between cards, `14px` between major stacked sections) and subtle `1px` dividers where logical zones change. No sibling cards, button rows, or components may touch each other.

## 2026-12-26 — Background Download Progress Must Never Be Lost
- "Background download progress musnt be lost for offline ckntent like models. Speech, assistant, or files."
- Offline downloads (Local AI assistant models, Whisper speech models, and offline dictionary/file packs) must keep running across tab switches, route changes, and component unmounts, persist progress/interrupted status in device storage across reloads, reuse already-completed files on resume/retry, and surface live status app-wide via `OfflineDownloadsBar`.

## 2026-12-27 — Document, Classify & Cross-Reference All Faced Errors
- "The app crashes with a similar trouble loading this page error when i try to send a prompt. Try fix it and add to the docu.entation process that all reasons for error must be documented and refered to where a feature is being implemented and it covers similar processesnor files. So in the agent files i would expectbinstructiins to document all faced errors. And the fixes thereof. Classificatiin even."
- All faced errors/crashes/CI failures must be classified and documented in `docs/agent/ERROR_REGISTRY.md` (category `ERR-*`, honest confidence status, root cause, fix, prevention rule, verification) and referenced whenever implementing or editing features covering similar processes or files.

## 2026-12-28 — Assistant First Tab, Thoughts Train Redesign, Star, Stretch Scrolling, Playlist Priority & Grey-Blue Workspace Theme
- **Assistant first tab**: Make AI Assistant chat a tab and place it FIRST before `TaskFlow` (not awkward Orb-only access).
- **Thoughts train tab**: Header title **`Thoughts train`** with an **`Add`** button right next to it that immediately opens the thought editor box (no permanent always-on new-thought composer covering edits). Remove useless layout code without clashing with typing/keyboard rules. Remove `"Work on this when free"` and `"Free now?"` filter in exchange for a **Star** button.
- **Stretch scrolling**: Allow scrolling/pushing distracting components out of the way so the active text box owns the viewport (standard *scroll-past-end / overscroll runway* pattern).
- **Priority inside Tasks**: Remove the `Priority` sub-tab from TaskFlow (`Tasks | Calendar | Reminders` only). Put a **`Priority`** button inside `Tasks` that lists all tasks in one ordered playlist-style list (high priority first by default) with three-line drag handles (`≡`) to drag up/down and **dark red** shading fading from top to bottom.
- **Workspace theme**: Keep the Landing page purple theme; switch the workspace screen to a blend of **grey-blue + a dash of orange**, adjusting major action buttons alike.

## 2026-12-28 — Remove Pop-Up Window for Last Saved Thought
- "Remove the pop up window for the last saved thiught. I dont need it."
- Saving a thought in `Global` must not trigger the `GlobalWorkspacePrompt` pop-up banner (thoughts can still be moved manually via the card **Move** button).

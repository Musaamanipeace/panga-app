# Panga UI map and usability audit (28 Dec 2026)

Based on reading the code, not on using the running app.

## Map

| Area | What is there |
|---|---|
| Header | Logo, global search, main menu (account, sync, Drive, Undo/Redo, Orb show/hide, theme, Quick actions, undo/redo toggle, share, privacy, exit) |
| Home | Dashboard of destinations, "What each tab does" guide, offline setup reminder |
| Home tabs (12) | TaskFlow, Notes, Thoughts, Lists, Links, Clipboard, Media, Vocabulary, Wheel Typer, Daily insights, Track record, People |
| Assistant | Bottom sheet: history (Conversations, Activity), chat, plan approval cards, undo |
| Floating Orb | Go-to, quick links, tabs, context actions, typing tools |
| Keyboard | Built-in Panga keyboard, with a switch to the phone keyboard |
| Downloads | Assistant models, voice models, dictionaries, other files |
| Settings | AI assistant, Local AI, Orb, Appearance, Writing & Input, Keyboard, Offline dictionaries, Account/sync/backup, Notifications, Read aloud, Voice, Install & Offline, Tutorial |
| Other pages | Profile, Orb customise, Landing |

## Redundant or confusing

| # | Issue | Why it costs you | Suggested change |
|---|---|---|---|
| 1 | About 20 panels have a bottom Close/Done button as well as the × at the top (the assistant also has swipe-down and tap-outside) | The extra row takes space from content, most of all with the keyboard open | Keep ×; drop the footer button where it only closes |
| 2 | Settings > Offline dictionaries is one button to Downloads | An extra screen for one tap | Link straight to Downloads |
| 3 | Settings > Local AI is mostly a switch, a summary and a button to Downloads | Setup is split across two screens | Put the on/off switch in Downloads beside the models |
| 4 | Downloads, Install & Offline, and Local AI each report offline model status | Three places to check | Downloads owns status; the others link to it |
| 5 | Voice, Read aloud, Keyboard, Writing & Input are four settings groups about typing and speech | Hard to guess which holds a setting | Merge into "Typing & voice" |
| 6 | Undo/Redo is in the header menu and can also be shown as separate controls; the assistant has its own Activity undo | Unclear which undo covers what | Label the assistant list "Assistant changes" |
| 7 | Navigation through Home cards, the tab guide, Orb Go-to, Orb tabs and search | Many ways to the same place | Keep Home and Orb; fold the tab guide into Home card descriptions |
| 8 | Assistant: New, History and the new + button | New and + overlap | Drop "New" once you are used to + |
| 9 | Custom model support exists in code, but the local chat only runs the three listed models and Downloads has no way to add one | Unused path; a settings line promised it (wording now removed) | Remove the code, or build it properly |

Nothing in this table has been removed. Tell me which numbers to apply.

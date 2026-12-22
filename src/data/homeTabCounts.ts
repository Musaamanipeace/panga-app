// src/data/homeTabCounts.ts
// Computes the number of saved items for each saved-items Home tab,
// respecting active single-workspace scope vs. Main (Global) cross-workspace view.

import type { HomeTabId } from "../shortcuts";
import { accountDb, ensureAccountDbReady } from "./accountDb";
import {
  isTaskArchived,
  isTaskListArchived,
  migrateLegacyAccountVocabToMain,
  readWorkspaceTablesForSearch,
  type WorkspaceSearchTables,
} from "./db";
import { isGodWorkspaceMode } from "./globalWorkspace";
import { isReminderOpen } from "./reminders";
import { getActiveWorkspaceId, listActiveWorkspaces, listWorkspaces } from "./workspaceState";

export type HomeTabCounts = Partial<Record<HomeTabId, number>>;

export async function collectHomeTabCounts(): Promise<HomeTabCounts> {
  await ensureAccountDbReady();
  await migrateLegacyAccountVocabToMain();

  const godMode = isGodWorkspaceMode();
  const activeWsId = getActiveWorkspaceId();
  const activeWorkspaces = godMode ? listActiveWorkspaces() : [{ id: activeWsId }];
  const allWorkspaces = listWorkspaces();

  const workspaceIdsToRead = new Set<string>();
  for (const w of activeWorkspaces) workspaceIdsToRead.add(w.id);
  for (const w of allWorkspaces) workspaceIdsToRead.add(w.id);

  const [tablesEntries, openRemindersCount, insightsCount] = await Promise.all([
    Promise.all(
      [...workspaceIdsToRead].map(async (id) => [id, await readWorkspaceTablesForSearch(id)] as const)
    ),
    accountDb.reminders.toArray().then((rows) => rows.filter(isReminderOpen).length).catch(() => 0),
    accountDb.dailyInsights.count().catch(() => 0),
  ]);

  const tablesByWs = new Map<string, WorkspaceSearchTables>(tablesEntries);

  let taskFlow = 0;
  let notes = 0;
  let thoughts = 0;
  let lists = 0;
  let links = 0;
  let clipboard = 0;
  let media = 0;
  let vocabulary = 0;

  for (const w of activeWorkspaces) {
    const tables = tablesByWs.get(w.id);
    if (!tables) continue;
    const archivedListIds = new Set(tables.taskLists.filter(isTaskListArchived).map((l) => l.id));
    const activeTasks = tables.tasks.filter((t) => !isTaskArchived(t, archivedListIds));
    taskFlow += activeTasks.length;
    notes += tables.notes.length;
    thoughts += tables.thoughts.length;
    lists += tables.lists.length;
    links += tables.links.length;
    clipboard += tables.clips.length;
    media += tables.mediaItems.length;
    vocabulary += tables.vocabEntries.length;
  }

  let trackRecord = 0;
  for (const w of allWorkspaces) {
    const tables = tablesByWs.get(w.id);
    if (!tables) continue;
    trackRecord += tables.tasks.filter((t) => t.completed).length;
  }

  return {
    TaskFlow: taskFlow + openRemindersCount,
    Notes: notes,
    Thoughts: thoughts,
    Lists: lists,
    Links: links,
    Clipboard: clipboard,
    Media: media,
    Vocabulary: vocabulary,
    "Daily insights": insightsCount,
    "Track record": trackRecord,
  };
}

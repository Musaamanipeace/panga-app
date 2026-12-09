// src/search/search.ts
// Cross-workspace search across all workspaces & subworkspaces plus account-wide reminders.
// Clicking a result switches into the item's workspace (when needed) and navigates directly to it.

import { APP_TAB_ROUTES, PANGA_APP_ROUTES, SETTINGS_GROUPS } from "../data/appRoutes";
import { isTaskArchived, isTaskListArchived, readWorkspaceTablesForSearch } from "../data/db";
import { listGreengoProblems, listOffendedEntries, listSusCases, listVocabEntries } from "../data/pangaApps";
import { formatReminderSummaryWhen, listReminders } from "../data/reminders";
import {
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listActiveWorkspaces,
} from "../data/workspaceState";

export type SearchResultType = "folder" | "file" | "taskList" | "list" | "app" | "tab" | "settings";

export interface SearchResult {
  type: SearchResultType;
  key: string;
  title: string;
  subtitle: string;
  workspaceId: string;
  workspaceName: string;
  skipWorkspaceSwitch?: boolean;
  /** Optional explicit [[ref:...]] token for copying/extracting to Clipboard. */
  refToken?: string;
  /** Route to navigate to when the result is clicked. */
  route: string;
}

function matches(q: string, ...fields: (string | string[] | undefined | null)[]): boolean {
  return fields.some((f) =>
    Array.isArray(f)
      ? f.some((x) => x.toLowerCase().includes(q))
      : f?.toLowerCase().includes(q)
  );
}

function sanitizeSearchRefLabel(raw: string): string {
  return raw.replace(/[\]|]/g, " ").replace(/\s+/g, " ").trim();
}

export async function globalSearch(rawQuery: string): Promise<SearchResult[]> {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];

  const allWorkspaces = listActiveWorkspaces();
  const activeWsId = getActiveWorkspaceId();
  // Search active workspace first so its hits appear at the top.
  const orderedWorkspaces = [
    ...allWorkspaces.filter((w) => w.id === activeWsId),
    ...allWorkspaces.filter((w) => w.id !== activeWsId),
  ];

  const [workspaceDatasets, reminders, greengoProblems, susCases, vocabEntries, offendedEntries] = await Promise.all([
    Promise.all(
      orderedWorkspaces.map(async (w) => ({
        workspace: w,
        label: formatWorkspaceLabel(w, allWorkspaces),
        data: await readWorkspaceTablesForSearch(w.id),
      }))
    ),
    listReminders(),
    listGreengoProblems(),
    listSusCases(),
    listVocabEntries(),
    listOffendedEntries(),
  ]);

  const results: SearchResult[] = [];

  for (const { workspace, label, data } of workspaceDatasets) {
    const wsId = workspace.id;
    for (const f of data.noteFolders) {
      if (matches(q, f.title)) {
        results.push({
          type: "folder",
          key: `ws-${wsId}-folder-note-${f.id}`,
          title: f.title,
          subtitle: "Note folder",
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:folder:${f.id}|${sanitizeSearchRefLabel(f.title)}]]`,
          route: `/home?tab=Notes&folder=${f.id}`,
        });
      }
    }
    for (const f of data.linkFolders) {
      if (matches(q, f.title)) {
        results.push({
          type: "folder",
          key: `ws-${wsId}-folder-link-${f.id}`,
          title: f.title,
          subtitle: "Link folder",
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:folder:${f.id}|${sanitizeSearchRefLabel(f.title)}]]`,
          route: `/home?tab=Links&folder=${f.id}`,
        });
      }
    }
    for (const f of data.taskListFolders) {
      if (matches(q, f.title)) {
        results.push({
          type: "folder",
          key: `ws-${wsId}-folder-tasklist-${f.id}`,
          title: f.title,
          subtitle: "Task list folder",
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:folder:${f.id}|${sanitizeSearchRefLabel(f.title)}]]`,
          route: `/home?tab=TaskFlow&folder=${f.id}`,
        });
      }
    }

    const archivedListIds = new Set(data.taskLists.filter(isTaskListArchived).map((l) => l.id));

    for (const tl of data.taskLists) {
      if (matches(q, tl.title, tl.description)) {
        const archived = isTaskListArchived(tl);
        results.push({
          type: "taskList",
          key: `ws-${wsId}-taskList-${tl.id}`,
          title: tl.title,
          subtitle: archived ? "Archived task list" : "Task list",
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:task_list:${tl.id}|${sanitizeSearchRefLabel(tl.title)}]]`,
          route: archived
            ? `/home?tab=TaskFlow&list=${tl.id}&view=archived`
            : `/home?tab=TaskFlow&list=${tl.id}`,
        });
      }
    }

    const savedListsById = new Map<string, string>();
    for (const lst of data.lists ?? []) {
      savedListsById.set(lst.id, lst.title);
      if (matches(q, lst.title)) {
        results.push({
          type: "list",
          key: `ws-${wsId}-list-${lst.id}`,
          title: lst.title,
          subtitle: "Notes · List",
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:list:${lst.id}|${sanitizeSearchRefLabel(lst.title)}]]`,
          route: `/home?tab=Notes&view=lists&list=${encodeURIComponent(lst.id)}`,
        });
      }
    }

    for (const li of data.listItems ?? []) {
      if (matches(q, li.title, li.text)) {
        const listTitle = savedListsById.get(li.listId);
        const itemLabel = sanitizeSearchRefLabel(li.title || li.text || listTitle || "List");
        results.push({
          type: "file",
          key: `ws-${wsId}-listItem-${li.id}`,
          title: li.title || li.text,
          subtitle: listTitle ? `List · ${listTitle}` : "List item",
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:list:${li.listId}|${itemLabel}]]`,
          route: `/home?tab=Notes&view=lists&list=${encodeURIComponent(li.listId)}`,
        });
      }
    }

    for (const t of data.tasks) {
      if (matches(q, t.title, t.notes, t.tags)) {
        const archived = isTaskArchived(t, archivedListIds);
        results.push({
          type: "file",
          key: `ws-${wsId}-task-${t.id}`,
          title: t.title,
          subtitle: archived
            ? t.completed
              ? "Archived · Completed task"
              : "Archived task"
            : t.completed
            ? "Completed task"
            : "Task",
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:task:${t.id}|${sanitizeSearchRefLabel(t.title)}]]`,
          route: archived
            ? `/home?tab=TaskFlow&view=archived&task=${encodeURIComponent(t.id)}`
            : `/home?tab=TaskFlow&task=${encodeURIComponent(t.id)}`,
        });
      }
    }

    for (const n of data.notes) {
      if (matches(q, n.title, n.body, n.tags)) {
        const folderParam = n.folderId ? `&folder=${n.folderId}` : "";
        results.push({
          type: "file",
          key: `ws-${wsId}-note-${n.id}`,
          title: n.title,
          subtitle: "Note",
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:note:${n.id}|${sanitizeSearchRefLabel(n.title)}]]`,
          route: `/home?tab=Notes${folderParam}&note=${n.id}`,
        });
      }
    }

    for (const l of data.links) {
      if (matches(q, l.title, l.url, l.notes, l.tags)) {
        results.push({
          type: "file",
          key: `ws-${wsId}-link-${l.id}`,
          title: l.title,
          subtitle: l.url,
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:link:${l.id}|${sanitizeSearchRefLabel(l.title)}]]`,
          route: l.folderId ? `/home?tab=Links&folder=${l.folderId}&link=${encodeURIComponent(l.id)}` : `/home?tab=Links&link=${encodeURIComponent(l.id)}`,
        });
      }
    }

    for (const th of data.thoughts) {
      if (matches(q, th.text)) {
        const title = th.text.slice(0, 80);
        results.push({
          type: "file",
          key: `ws-${wsId}-thought-${th.id}`,
          title,
          subtitle: "Train of thought",
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:thought:${th.id}|${sanitizeSearchRefLabel(title)}]]`,
          route: "/home",
        });
      }
    }

    for (const c of data.clips) {
      if (matches(q, c.title, c.body)) {
        results.push({
          type: "file",
          key: `ws-${wsId}-clip-${c.id}`,
          title: c.title,
          subtitle: "Clipboard item",
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:clip:${c.id}|${c.title}]]`,
          route: `/home?tab=Clipboard&clip=${encodeURIComponent(c.id)}`,
        });
      }
    }

    for (const m of data.mediaItems) {
      if (matches(q, m.title, m.fileName, m.driveRoute, m.notes, m.tags)) {
        results.push({
          type: "file",
          key: `ws-${wsId}-media-${m.id}`,
          title: m.title || m.fileName,
          subtitle: `${m.kind === "audio" ? "Audio" : m.kind === "text" ? "Text" : "Image"} · ${m.driveRoute}`,
          workspaceId: wsId,
          workspaceName: label,
          refToken: `[[ref:media:${m.id}|${m.title || m.fileName}]]`,
          route: `/home?tab=Media&media=${m.id}`,
        });
      }
    }
  }

  for (const r of reminders) {
    if (matches(q, r.message, r.location, r.notes)) {
      results.push({
        type: "file",
        key: `reminder-${r.id}`,
        title: r.message,
        subtitle: `Reminder (${formatReminderSummaryWhen(r)})`,
        workspaceId: activeWsId,
        workspaceName: "Account · Reminders",
        skipWorkspaceSwitch: true,
        refToken: `[[ref:reminder:${r.id}|${r.message}]]`,
        route: r.folderId
          ? `/home?tab=TaskFlow&view=reminders&folder=${r.folderId}&reminder=${encodeURIComponent(r.id)}`
          : `/home?tab=TaskFlow&view=reminders&reminder=${encodeURIComponent(r.id)}`,
      });
    }
  }

  for (const g of greengoProblems) {
    if (
      matches(
        q,
        g.statement,
        g.context,
        g.verdictExplanation,
        g.options.map((o) => `${o.title} ${o.summary}`)
      )
    ) {
      results.push({
        type: "file",
        key: `greengo-${g.id}`,
        title: g.statement,
        subtitle: `Greengo · ${g.verdictColor === "green" ? "Green (Go)" : g.verdictColor === "red" ? "Red (Cut it)" : "Pending"}`,
        workspaceId: activeWsId,
        workspaceName: "Account · Panga apps",
        skipWorkspaceSwitch: true,
        refToken: `[[ref:greengo:${g.id}|${g.statement}]]`,
        route: `/apps?app=greengo&id=${encodeURIComponent(g.id)}`,
      });
    }
  }

  for (const s of susCases) {
    if (
      matches(
        q,
        s.subject,
        s.claim,
        s.reasoning,
        s.arguments.map((a) => a.text)
      )
    ) {
      results.push({
        type: "file",
        key: `sus-${s.id}`,
        title: s.subject,
        subtitle: `Sus-app · ${s.susScore !== null ? `Score ${s.susScore}/100` : "Unscored"}`,
        workspaceId: activeWsId,
        workspaceName: "Account · Panga apps",
        skipWorkspaceSwitch: true,
        refToken: `[[ref:sus:${s.id}|${s.subject}]]`,
        route: `/apps?app=sus&id=${encodeURIComponent(s.id)}`,
      });
    }
  }

  for (const v of vocabEntries) {
    if (matches(q, v.word, v.meaning, v.notes, v.synonyms)) {
      results.push({
        type: "file",
        key: `vocab-${v.id}`,
        title: v.word,
        subtitle: `Vocabulary · ${v.meaning.slice(0, 80)}`,
        workspaceId: activeWsId,
        workspaceName: "Account · Panga apps",
        skipWorkspaceSwitch: true,
        refToken: `[[ref:vocab:${v.id}|${v.word}]]`,
        route: `/apps?app=vocabulary&id=${encodeURIComponent(v.id)}`,
      });
    }
  }

  for (const o of offendedEntries) {
    if (matches(q, o.person, o.relationship, o.whatHappened, o.impact, o.resolutionNotes)) {
      results.push({
        type: "file",
        key: `offended-${o.id}`,
        title: o.person,
        subtitle: `Offended · ${o.whatHappened.slice(0, 80)}`,
        workspaceId: activeWsId,
        workspaceName: "Account · Panga apps",
        skipWorkspaceSwitch: true,
        refToken: `[[ref:offended:${o.id}|${o.person}]]`,
        route: `/apps?app=offended&id=${encodeURIComponent(o.id)}`,
      });
    }
  }

  const routeResults: SearchResult[] = [];
  if (matches(q, "Panga apps", "apps", "suite", "greengo sus vocabulary offended")) {
    routeResults.push({
      type: "app",
      key: "app-suite",
      title: "Panga apps",
      subtitle: "Greengo, Sus-app, Vocabulary & Offended suite",
      workspaceId: activeWsId,
      workspaceName: "Panga apps",
      skipWorkspaceSwitch: true,
      refToken: "[[ref:app:suite|Panga apps]]",
      route: "/apps",
    });
  }
  for (const app of PANGA_APP_ROUTES) {
    if (matches(q, app.label, app.sub, app.keywords)) {
      routeResults.push({
        type: "app",
        key: `app-${app.id}`,
        title: app.label,
        subtitle: app.sub,
        workspaceId: activeWsId,
        workspaceName: "Panga apps",
        skipWorkspaceSwitch: true,
        refToken: `[[ref:app:${app.id}|${app.label}]]`,
        route: app.route,
      });
    }
  }
  for (const tab of APP_TAB_ROUTES) {
    if (matches(q, tab.label, tab.description, tab.keywords)) {
      routeResults.push({
        type: "tab",
        key: `tab-${tab.id}`,
        title: tab.label,
        subtitle: tab.description,
        workspaceId: activeWsId,
        workspaceName: "Navigation · Tab",
        skipWorkspaceSwitch: true,
        refToken: `[[ref:tab:${tab.id}|${tab.label}]]`,
        route: tab.route,
      });
    }
  }
  if (matches(q, "Settings", "preferences configuration")) {
    routeResults.push({
      type: "settings",
      key: "settings-root",
      title: "Settings",
      subtitle: "All app settings and preferences",
      workspaceId: activeWsId,
      workspaceName: "Preferences",
      skipWorkspaceSwitch: true,
      refToken: "[[ref:settings:root|Settings]]",
      route: "/settings",
    });
  }
  for (const sec of SETTINGS_GROUPS) {
    if (matches(q, sec.label, sec.description, sec.keywords)) {
      routeResults.push({
        type: "settings",
        key: `settings-${sec.id}`,
        title: `${sec.label} · Settings`,
        subtitle: sec.description,
        workspaceId: activeWsId,
        workspaceName: "Preferences",
        skipWorkspaceSwitch: true,
        refToken: `[[ref:settings:${sec.id}|${sec.label}]]`,
        route: `/settings?section=${encodeURIComponent(sec.id)}`,
      });
    }
  }
  if (matches(q, "Customize Orb", "customize", "orb ring buttons remote layout")) {
    routeResults.push({
      type: "settings",
      key: "customize-orb",
      title: "Customize Orb",
      subtitle: "Reorder and toggle Orb remote options",
      workspaceId: activeWsId,
      workspaceName: "Preferences",
      skipWorkspaceSwitch: true,
      refToken: "[[ref:customize:orb|Customize Orb]]",
      route: "/customize",
    });
  }

  // Reserve room so matching Panga apps, tabs, and settings are never crowded out when 40+ items match.
  const combined: SearchResult[] = [
    ...results.slice(0, 30),
    ...routeResults,
    ...results.slice(30),
  ];
  return combined.slice(0, 40);
}

// Stage 1 offline "/" slash commands for Panga Local AI (no model required).
// Every write command emits a standard AgentAction so approval cards and Undo work identically.

import type { AgentAction, AgentTurnResult } from "../agent";
import { collectGlobalWorkspaceSnapshot } from "../../data/globalWorkspace";
import { isReminderOpen, listReminders } from "../../data/reminders";
import { isTaskArchived, isTaskListArchived } from "../../data/db";
import { lookupDictionary, searchDictionary } from "../../data/pangaApps";
import { formatWorkspaceLabel, getActiveWorkspaceId, listActiveWorkspaces } from "../../data/workspaces";
import type { MovableItemKind } from "../../data/workspaceMove";

export interface SlashCommandMeta {
  command: string;
  usage: string;
  description: string;
  needsArgs: boolean;
}

export const SLASH_COMMANDS: ReadonlyArray<SlashCommandMeta> = [
  {
    command: "/task",
    usage: "/task Call mum tomorrow",
    description: "Propose a new task (approval card + Undo)",
    needsArgs: true,
  },
  {
    command: "/sub",
    usage: "/sub Parent task > Subtask",
    description: "Propose a subtask under an existing task",
    needsArgs: true,
  },
  {
    command: "/note",
    usage: "/note Title: body text",
    description: "Propose a new note (approval card + Undo)",
    needsArgs: true,
  },
  {
    command: "/move",
    usage: "/move Item name to Workspace",
    description: "Propose moving an item to another workspace",
    needsArgs: true,
  },
  {
    command: "/first",
    usage: "/first Task name",
    description: "Propose moving a task to the top of its list",
    needsArgs: true,
  },
  {
    command: "/define",
    usage: "/define word",
    description: "Look up a word in the offline dictionary",
    needsArgs: true,
  },
  {
    command: "/find",
    usage: "/find query",
    description: "Search across all workspaces offline",
    needsArgs: true,
  },
  {
    command: "/help",
    usage: "/help",
    description: "Show available offline slash commands",
    needsArgs: false,
  },
];

// Stores pending disambiguation choices for the most recent ambiguous slash command
// so clicking a clarify chip resolves offline without calling any cloud AI provider.
const pendingClarifications = new Map<string, AgentTurnResult>();

export function clearPendingSlashClarifications(): void {
  pendingClarifications.clear();
}

export function filterSlashCommands(rawInput: string): SlashCommandMeta[] {
  const trimmedStart = rawInput.trimStart();
  if (!trimmedStart.startsWith("/")) return [];
  // Hide autocomplete once the user has typed arguments after a space.
  if (/\s/.test(trimmedStart)) return [];
  const needle = trimmedStart.toLowerCase();
  if (needle === "/") return [...SLASH_COMMANDS];
  return SLASH_COMMANDS.filter((c) => c.command.startsWith(needle));
}

function formatLocalDateKey(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function extractTrailingDueDate(raw: string): { title: string; dueDate: string | null; dueLabel: string } {
  const clean = raw.trim();
  const tomorrowMatch = clean.match(/^(.*?)\s+(?:by\s+|on\s+|for\s+)?tomorrow$/i);
  if (tomorrowMatch && tomorrowMatch[1].trim()) {
    return { title: tomorrowMatch[1].trim(), dueDate: formatLocalDateKey(1), dueLabel: "tomorrow" };
  }
  const todayMatch = clean.match(/^(.*?)\s+(?:by\s+|on\s+|for\s+)?today$/i);
  if (todayMatch && todayMatch[1].trim()) {
    return { title: todayMatch[1].trim(), dueDate: formatLocalDateKey(0), dueLabel: "today" };
  }
  return { title: clean, dueDate: null, dueLabel: "" };
}

function makeClarify(question: string, entries: Array<{ label: string; result: AgentTurnResult }>): AgentTurnResult {
  pendingClarifications.clear();
  const seen = new Map<string, number>();
  const options: string[] = [];
  for (const entry of entries) {
    const count = (seen.get(entry.label) ?? 0) + 1;
    seen.set(entry.label, count);
    const uniqueLabel = count === 1 ? entry.label : `${entry.label} (${count})`;
    options.push(uniqueLabel);
    pendingClarifications.set(uniqueLabel, entry.result);
  }
  return {
    cleanText: "",
    uiSummaries: [],
    actions: [],
    clarify: { question, options },
  };
}

function replyText(cleanText: string, readSummary?: string): AgentTurnResult {
  return {
    cleanText,
    uiSummaries: [],
    ...(readSummary ? { readSummaries: [readSummary] } : {}),
    actions: [],
    clarify: null,
  };
}

function replyAction(cleanText: string, action: AgentAction): AgentTurnResult {
  return {
    cleanText,
    uiSummaries: [],
    actions: [action],
    clarify: null,
  };
}

function buildHelpText(): string {
  const lines = SLASH_COMMANDS.map((c) => `- **${c.command}** — ${c.description} (\`${c.usage}\`)`);
  return `Offline slash commands (no model needed):\n${lines.join("\n")}`;
}

interface TaskMatch {
  id: string;
  title: string;
  listId: string | null;
  listTitle: string;
  parentId: string | null;
  order: number;
  createdAt: number;
  workspaceId: string;
  workspaceLabel: string;
  siblings: Array<{ id: string; title: string; order: number; createdAt: number }>;
}

async function findMatchingTasks(query: string): Promise<TaskMatch[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const snap = await collectGlobalWorkspaceSnapshot(Date.now(), { allWorkspaces: true });
  const exact: TaskMatch[] = [];
  const partial: TaskMatch[] = [];

  for (const group of snap.groups) {
    const archivedListIds = new Set(
      group.tables.taskLists.filter((l) => isTaskListArchived(l)).map((l) => l.id)
    );
    const listTitleById = new Map(group.tables.taskLists.map((l) => [l.id, l.title]));
    const activeTasks = group.tables.tasks.filter((t) => !isTaskArchived(t, archivedListIds));

    for (const t of activeTasks) {
      const lower = t.title.trim().toLowerCase();
      const isExact = lower === q;
      const isPartial = !isExact && lower.includes(q);
      if (!isExact && !isPartial) continue;

      const siblings = activeTasks
        .filter((s) => (s.listId ?? null) === (t.listId ?? null) && (s.parentId ?? null) === (t.parentId ?? null))
        .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
        .map((s) => ({ id: s.id, title: s.title, order: s.order, createdAt: s.createdAt }));

      const item: TaskMatch = {
        id: t.id,
        title: t.title,
        listId: t.listId ?? null,
        listTitle: t.listId ? listTitleById.get(t.listId) ?? "List" : "No list",
        parentId: t.parentId ?? null,
        order: t.order,
        createdAt: t.createdAt,
        workspaceId: group.workspace.id,
        workspaceLabel: group.label,
        siblings,
      };
      if (isExact) exact.push(item);
      else partial.push(item);
    }
  }

  return exact.length > 0 ? exact : partial;
}

interface MovableMatch {
  kind: MovableItemKind;
  kindLabel: string;
  id: string;
  title: string;
  workspaceId: string;
  workspaceLabel: string;
}

async function findMatchingMovableItems(query: string): Promise<MovableMatch[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const [snap, reminders] = await Promise.all([
    collectGlobalWorkspaceSnapshot(Date.now(), { allWorkspaces: true }),
    listReminders(),
  ]);
  const wsList = listActiveWorkspaces();
  const wsLabelById = new Map(wsList.map((w) => [w.id, formatWorkspaceLabel(w)]));

  const exact: MovableMatch[] = [];
  const partial: MovableMatch[] = [];
  const push = (m: MovableMatch) => {
    const lower = m.title.trim().toLowerCase();
    if (lower === q) exact.push(m);
    else if (lower.includes(q)) partial.push(m);
  };

  for (const g of snap.groups) {
    const ws = { workspaceId: g.workspace.id, workspaceLabel: g.label };
    const archivedListIds = new Set(
      g.tables.taskLists.filter((l) => isTaskListArchived(l)).map((l) => l.id)
    );
    for (const t of g.tables.tasks) {
      if (isTaskArchived(t, archivedListIds)) continue;
      push({ kind: "task", kindLabel: "Task", id: t.id, title: t.title, ...ws });
    }
    for (const l of g.tables.taskLists) {
      if (isTaskListArchived(l)) continue;
      push({ kind: "taskList", kindLabel: "Task list", id: l.id, title: l.title, ...ws });
    }
    for (const n of g.tables.notes) {
      push({ kind: "note", kindLabel: "Note", id: n.id, title: n.title, ...ws });
    }
    for (const l of g.tables.lists) {
      push({ kind: "list", kindLabel: "List", id: l.id, title: l.title, ...ws });
    }
    for (const l of g.tables.links) {
      push({ kind: "link", kindLabel: "Link", id: l.id, title: l.title, ...ws });
    }
    for (const th of g.tables.thoughts) {
      const label = th.text.trim().slice(0, 60);
      if (label) push({ kind: "thought", kindLabel: "Thought", id: th.id, title: label, ...ws });
    }
    for (const c of g.tables.clips) {
      const title = (c.title || c.body || "").trim().slice(0, 60);
      if (title) push({ kind: "clip", kindLabel: "Clip", id: c.id, title, ...ws });
    }
    for (const v of g.tables.vocabEntries ?? []) {
      push({ kind: "vocab", kindLabel: "Word", id: v.id, title: v.word, ...ws });
    }
  }

  for (const r of reminders) {
    if (!isReminderOpen(r)) continue;
    const wsId = r.workspaceId ?? "main";
    push({
      kind: "reminder",
      kindLabel: "Reminder",
      id: r.id,
      title: r.message,
      workspaceId: wsId,
      workspaceLabel: wsLabelById.get(wsId) ?? wsId,
    });
  }

  return exact.length > 0 ? exact : partial;
}

function buildSubtaskResult(parent: TaskMatch, childTitle: string): AgentTurnResult {
  const description = `Add subtask "${childTitle}" under "${parent.title}" (${parent.workspaceLabel})`;
  return replyAction(`Ready to add subtask "${childTitle}" under "${parent.title}".`, {
    type: "create_task",
    description,
    data: {
      title: childTitle,
      parentId: parent.id,
      listId: parent.listId,
      workspaceId: parent.workspaceId,
    },
  });
}

function buildMoveResult(
  item: MovableMatch,
  target: { id: string; label: string }
): AgentTurnResult {
  if (item.workspaceId === target.id) {
    return replyText(`${item.kindLabel} "${item.title}" is already in ${target.label}.`);
  }
  const description = `Move ${item.kindLabel.toLowerCase()} "${item.title}" from ${item.workspaceLabel} to ${target.label}`;
  return replyAction(`Ready to move ${item.kindLabel.toLowerCase()} "${item.title}" to ${target.label}.`, {
    type: "move_item_to_workspace",
    description,
    data: {
      kind: item.kind,
      id: item.id,
      sourceWorkspaceId: item.workspaceId,
      targetWorkspaceId: target.id,
      targetWorkspaceName: target.label,
    },
  });
}

function buildFirstResult(match: TaskMatch): AgentTurnResult {
  if (match.siblings.length <= 1 || match.siblings[0]?.id === match.id) {
    return replyText(`"${match.title}" is already first in ${match.listTitle} (${match.workspaceLabel}).`);
  }
  const reordered = [match.id, ...match.siblings.filter((s) => s.id !== match.id).map((s) => s.id)];
  const previewNames = [match.title, ...match.siblings.filter((s) => s.id !== match.id).map((s) => s.title)]
    .slice(0, 4)
    .join(" → ");
  const previousOrders = match.siblings.map((s) => ({ id: s.id, order: s.order }));
  const description = `Put "${match.title}" first in ${match.listTitle} (${match.workspaceLabel}): ${previewNames}`;
  return replyAction(`Ready to put "${match.title}" first in ${match.listTitle}.`, {
    type: "reorder_tasks",
    description,
    data: {
      taskId: match.id,
      taskTitle: match.title,
      workspaceId: match.workspaceId,
      listTitle: match.listTitle,
      orderedIds: reordered,
      previousOrders,
    },
  });
}

export async function runFindCommand(query: string): Promise<AgentTurnResult> {
  const q = query.trim().toLowerCase();
  if (!q) return replyText("Usage: `/find <text>` — example: `/find budget`");

  const [snap, reminders] = await Promise.all([
    collectGlobalWorkspaceSnapshot(Date.now(), { allWorkspaces: true }),
    listReminders(),
  ]);
  const wsList = listActiveWorkspaces();
  const wsLabelById = new Map(wsList.map((w) => [w.id, formatWorkspaceLabel(w)]));

  const lines: string[] = [];
  const push = (line: string) => {
    if (lines.length < 20) lines.push(line);
  };
  let total = 0;

  for (const g of snap.groups) {
    const wsLabel = g.label;
    const archivedListIds = new Set(
      g.tables.taskLists.filter((l) => isTaskListArchived(l)).map((l) => l.id)
    );
    for (const t of g.tables.tasks) {
      if (isTaskArchived(t, archivedListIds)) continue;
      if (t.title.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q)) {
        total++;
        push(`- Task: ${t.title} (${wsLabel})`);
      }
    }
    for (const n of g.tables.notes) {
      if (n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q)) {
        total++;
        push(`- Note: ${n.title} (${wsLabel})`);
      }
    }
    for (const l of g.tables.lists) {
      if (l.title.toLowerCase().includes(q)) {
        total++;
        push(`- List: ${l.title} (${wsLabel})`);
      }
    }
    for (const l of g.tables.links) {
      if (l.title.toLowerCase().includes(q) || l.url.toLowerCase().includes(q)) {
        total++;
        push(`- Link: ${l.title} (${wsLabel})`);
      }
    }
    for (const th of g.tables.thoughts) {
      if (th.text.toLowerCase().includes(q)) {
        total++;
        push(`- Thought: ${th.text.trim().slice(0, 60)} (${wsLabel})`);
      }
    }
    for (const c of g.tables.clips) {
      const text = `${c.title ?? ""} ${c.body ?? ""}`;
      if (text.toLowerCase().includes(q)) {
        total++;
        push(`- Clip: ${(c.title || c.body || "").trim().slice(0, 60)} (${wsLabel})`);
      }
    }
    for (const v of g.tables.vocabEntries ?? []) {
      if (v.word.toLowerCase().includes(q) || v.meaning.toLowerCase().includes(q)) {
        total++;
        push(`- Word: ${v.word} (${wsLabel})`);
      }
    }
  }

  for (const r of reminders) {
    if (!isReminderOpen(r)) continue;
    if (r.message.toLowerCase().includes(q)) {
      total++;
      push(`- Reminder: ${r.message} (${wsLabelById.get(r.workspaceId ?? "main") ?? r.workspaceId ?? "Global"})`);
    }
  }

  if (total === 0) {
    return replyText(`No matches found for "${query.trim()}".`, `Searched "${query.trim()}" offline`);
  }
  const extra = total > lines.length ? `\n…and ${total - lines.length} more.` : "";
  return replyText(
    `Found ${total} match${total === 1 ? "" : "es"} for "${query.trim()}":\n${lines.join("\n")}${extra}`,
    `Searched "${query.trim()}" offline`
  );
}

async function runDefineCommand(termRaw: string): Promise<AgentTurnResult> {
  const term = termRaw.trim().replace(/^["']|["']$/g, "");
  if (!term) return replyText("Usage: `/define <word>` — example: `/define ephemeral`");

  const exact = await lookupDictionary(term, { allowAi: false }).catch(() => null);
  if (exact) {
    const parts = [
      `**${exact.word}** (${exact.partOfSpeech}) — ${exact.meaning}`,
      exact.examples[0] ? `Example: "${exact.examples[0]}"` : "",
      exact.synonyms.length ? `Related: ${exact.synonyms.join(", ")}` : "",
    ].filter(Boolean);
    return replyText(parts.join("\n"), `Looked up "${exact.word}" offline`);
  }

  const related = await searchDictionary(term, 5).catch(() => []);
  if (related.length > 0) {
    const list = related.map((r) => `- **${r.word}** — ${r.meaning.slice(0, 100)}`).join("\n");
    return replyText(
      `No exact offline entry for "${term}". Related entries:\n${list}`,
      `Searched dictionary for "${term}" offline`
    );
  }

  return replyText(
    `No offline dictionary entry found for "${term}". You can download more dictionary packs in Settings → Offline dictionaries.`,
    `Checked offline dictionary for "${term}"`
  );
}

export async function trySlashCommand(userText: string): Promise<AgentTurnResult | null> {
  const clean = userText.trim();
  if (!clean) return null;

  // Handle selection of a pending local slash clarification chip without hitting any AI provider.
  const selectedMatch = clean.match(/^\[Selected:\s*(.+)\]$/);
  if (selectedMatch) {
    const choice = selectedMatch[1].trim();
    const resolved = pendingClarifications.get(choice);
    if (resolved) {
      pendingClarifications.clear();
      return resolved;
    }
    return null;
  }

  if (!clean.startsWith("/")) return null;
  pendingClarifications.clear();

  const match = clean.match(/^\/([a-zA-Z]+)(?:\s+([\s\S]*))?$/);
  if (!match) {
    return replyText("Unrecognized command format. Type `/help` to see offline slash commands.");
  }

  const cmd = match[1].toLowerCase();
  const args = (match[2] ?? "").trim();

  switch (cmd) {
    case "help":
      return replyText(buildHelpText());

    case "task": {
      if (!args) return replyText("Usage: `/task <title>` — example: `/task Call mum tomorrow`");
      const { title, dueDate, dueLabel } = extractTrailingDueDate(args);
      const workspaceId = getActiveWorkspaceId() || "main";
      const label = dueLabel ? `"${title}" (due ${dueLabel})` : `"${title}"`;
      return replyAction(`Ready to add task ${label}.`, {
        type: "create_task",
        description: `Add task ${label}`,
        data: {
          title,
          ...(dueDate ? { dueDate } : {}),
          workspaceId,
        },
      });
    }

    case "sub": {
      const splitArrow = args.match(/^(.+?)\s*>\s*(.+)$/);
      const splitUnder = !splitArrow ? args.match(/^(.+?)\s+under\s+(.+)$/i) : null;
      const parentQuery = splitArrow ? splitArrow[1].trim() : splitUnder ? splitUnder[2].trim() : "";
      const childTitle = splitArrow ? splitArrow[2].trim() : splitUnder ? splitUnder[1].trim() : "";
      if (!parentQuery || !childTitle) {
        return replyText("Usage: `/sub <parent task> > <subtask>` — example: `/sub Groceries > Buy milk`");
      }
      const matches = await findMatchingTasks(parentQuery);
      if (matches.length === 0) {
        return replyText(`No task matching "${parentQuery}" was found. Try \`/find ${parentQuery}\`.`);
      }
      if (matches.length > 1) {
        return makeClarify(
          `Multiple tasks match "${parentQuery}". Which parent task should get "${childTitle}"?`,
          matches.slice(0, 6).map((m) => ({
            label: `${m.title} · ${m.workspaceLabel} · ${m.listTitle}`,
            result: buildSubtaskResult(m, childTitle),
          }))
        );
      }
      return buildSubtaskResult(matches[0], childTitle);
    }

    case "note": {
      if (!args) return replyText("Usage: `/note <title>: <body>` or `/note <text>`");
      const colonIdx = args.indexOf(":");
      let title = "";
      let body = args;
      if (colonIdx > 0 && colonIdx <= 80) {
        const candidateTitle = args.slice(0, colonIdx).trim();
        const candidateBody = args.slice(colonIdx + 1).trim();
        if (candidateTitle && candidateBody) {
          title = candidateTitle;
          body = candidateBody;
        }
      }
      if (!title) {
        title = args.split(/\r?\n/)[0].trim().slice(0, 60) || "Untitled note";
      }
      const workspaceId = getActiveWorkspaceId() || "main";
      return replyAction(`Ready to create note "${title}".`, {
        type: "create_note",
        description: `Create note "${title}"`,
        data: { title, body, workspaceId },
      });
    }

    case "move": {
      const m = args.match(/^(.+?)\s+to\s+(.+)$/i);
      if (!m || !m[1].trim() || !m[2].trim()) {
        return replyText("Usage: `/move <item> to <workspace>` — example: `/move Budget to Work`");
      }
      const itemQuery = m[1].trim();
      const wsQuery = m[2].trim().toLowerCase();
      const workspaces = listActiveWorkspaces();
      const exactWs = workspaces.filter(
        (w) => formatWorkspaceLabel(w).toLowerCase() === wsQuery || w.name.toLowerCase() === wsQuery
      );
      const partialWs =
        exactWs.length > 0
          ? exactWs
          : workspaces.filter(
              (w) =>
                formatWorkspaceLabel(w).toLowerCase().includes(wsQuery) ||
                w.name.toLowerCase().includes(wsQuery)
            );
      if (partialWs.length === 0) {
        const available = workspaces.map((w) => formatWorkspaceLabel(w)).join(", ");
        return replyText(`No workspace matching "${m[2].trim()}". Available: ${available}.`);
      }

      const items = await findMatchingMovableItems(itemQuery);
      if (items.length === 0) {
        return replyText(`No item matching "${itemQuery}" was found. Try \`/find ${itemQuery}\`.`);
      }

      if (partialWs.length > 1) {
        if (items.length > 1) {
          return makeClarify(
            `Multiple items match "${itemQuery}". Which one do you want to move?`,
            items.slice(0, 6).map((item) => ({
              label: `${item.kindLabel}: ${item.title} (${item.workspaceLabel})`,
              result: replyText(
                `Multiple workspaces also match "${m[2].trim()}": ${partialWs.map((w) => formatWorkspaceLabel(w)).join(", ")}. Please re-run with the full workspace name.`
              ),
            }))
          );
        }
        return makeClarify(
          `Multiple workspaces match "${m[2].trim()}". Where should "${items[0].title}" move?`,
          partialWs.slice(0, 6).map((w) => {
            const label = formatWorkspaceLabel(w);
            return { label, result: buildMoveResult(items[0], { id: w.id, label }) };
          })
        );
      }

      const target = { id: partialWs[0].id, label: formatWorkspaceLabel(partialWs[0]) };
      if (items.length > 1) {
        return makeClarify(
          `Multiple items match "${itemQuery}". Which one should move to ${target.label}?`,
          items.slice(0, 6).map((item) => ({
            label: `${item.kindLabel}: ${item.title} (${item.workspaceLabel})`,
            result: buildMoveResult(item, target),
          }))
        );
      }
      return buildMoveResult(items[0], target);
    }

    case "first": {
      if (!args) return replyText("Usage: `/first <task name>` — example: `/first Call mum`");
      const matches = await findMatchingTasks(args);
      if (matches.length === 0) {
        return replyText(`No task matching "${args}" was found. Try \`/find ${args}\`.`);
      }
      if (matches.length > 1) {
        return makeClarify(
          `Multiple tasks match "${args}". Which one should go first?`,
          matches.slice(0, 6).map((m) => ({
            label: `${m.title} · ${m.workspaceLabel} · ${m.listTitle}`,
            result: buildFirstResult(m),
          }))
        );
      }
      return buildFirstResult(matches[0]);
    }

    case "define":
      return await runDefineCommand(args);

    case "find":
      return await runFindCommand(args);

    default:
      return replyText(`Unknown command \`/${cmd}\`. Type \`/help\` to see the 8 offline commands.`);
  }
}

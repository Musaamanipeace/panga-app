// src/ai/local/appSkills.ts
// Stage 4 offline app skills for Panga Local AI:
// 1. Make tasks from a note or thought (editable parent + subtask proposals)
// 2. Put X first and Y second (shows exact new order before applying)
// 3. Dictionary lookup (lookup_dictionary with allowAi: false — never invents definitions)
// 4. Organise workspace (real workspace-name match move proposals with tick boxes)
// 5. Ask a clarifying question when the request is unclear
// 6. Label brainstorm replies "AI output"

import { collectGlobalWorkspaceSnapshot } from "../../data/globalWorkspace";
import { lookupDictionary, searchDictionary } from "../../data/pangaApps";
import { formatWorkspaceLabel } from "../../data/workspaces";
import type { AgentAction, AgentTurnResult } from "../agent";

const BRAINSTORM_RE =
  /\b(brainstorm|give me ideas|suggest ideas|ideas for|help me think|pros and cons|what should i do about)\b/i;

export function isBrainstormPrompt(text: string): boolean {
  return BRAINSTORM_RE.test(text.trim());
}

export function ensureAiOutputLabel(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  if (/^AI output\b/i.test(trimmed)) return trimmed;
  return `AI output — ${trimmed}`;
}

export function extractTaskLinesFromText(title: string, body: string): {
  parentTitle: string;
  subtasks: string[];
} {
  const cleanTitle = title.trim().replace(/\s+/g, " ");
  const lines = body
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^[-*•]\s*(\[[ xX]\]\s*)?/, "")
        .replace(/^\d+[.)]\s*/, "")
        .trim()
    )
    .filter((line) => line.length >= 2);

  if (cleanTitle) {
    return {
      parentTitle: cleanTitle.slice(0, 120),
      subtasks: lines.slice(0, 8).map((l) => l.slice(0, 120)),
    };
  }

  if (lines.length === 0) {
    return { parentTitle: "Follow up", subtasks: [] };
  }
  return {
    parentTitle: lines[0].slice(0, 120),
    subtasks: lines.slice(1, 9).map((l) => l.slice(0, 120)),
  };
}

function getRouteParam(route: string, key: string): string | null {
  const qIdx = route.indexOf("?");
  if (qIdx === -1) return null;
  const params = new URLSearchParams(route.slice(qIdx + 1));
  const val = params.get(key)?.trim();
  return val || null;
}

function stripTrailingPunctuation(s: string): string {
  return s.trim().replace(/[.?!,;:]+$/, "").trim();
}

function parseDictionaryIntent(text: string): string | null {
  const trimmed = text.trim();
  const patterns = [
    /^(?:define|definition of|meaning of)\s+(.+)$/i,
    /^what(?:'s| is)\s+the\s+meaning\s+of\s+(.+)$/i,
    /^what\s+does\s+(.+?)\s+mean\??$/i,
  ];
  for (const re of patterns) {
    const m = re.exec(trimmed);
    if (m?.[1]) {
      return stripTrailingPunctuation(m[1]).replace(/^["']|["']$/g, "").trim();
    }
  }
  return null;
}

async function runDictionarySkill(term: string): Promise<AgentTurnResult> {
  const cleanTerm = term.trim();
  if (!cleanTerm) {
    return {
      cleanText: "",
      uiSummaries: [],
      actions: [],
      clarify: {
        question: "Which word would you like to look up in your offline dictionary?",
        options: [],
      },
    };
  }

  // Strictly offline: allowAi: false guarantees the model never invents a definition.
  const exact = await lookupDictionary(cleanTerm, { allowAi: false }).catch(() => null);
  if (exact && exact.meaning) {
    const pos = exact.partOfSpeech ? `(${exact.partOfSpeech}) ` : "";
    const example =
      Array.isArray(exact.examples) && exact.examples.length > 0
        ? `\nExample: ${exact.examples[0]}`
        : "";
    return {
      cleanText: `**${exact.word || cleanTerm}** ${pos}— ${exact.meaning}${example}`,
      uiSummaries: [],
      readSummaries: [`Looked up "${cleanTerm}" offline`],
      actions: [],
      clarify: null,
    };
  }

  const related = await searchDictionary(cleanTerm, 5).catch(() => []);
  if (related.length > 0) {
    const hits = related.map((r) => `- ${r.word}`).join("\n");
    return {
      cleanText: `I couldn't find an exact entry for "${cleanTerm}" in your offline dictionary. Related entries:\n${hits}`,
      uiSummaries: [],
      readSummaries: [`Searched "${cleanTerm}" offline`],
      actions: [],
      clarify: null,
    };
  }

  return {
    cleanText: `"${cleanTerm}" wasn't found in your offline dictionary. I won't guess a definition — you can download more offline word packs in Settings → Offline dictionaries.`,
    uiSummaries: [],
    readSummaries: [`Searched "${cleanTerm}" offline`],
    actions: [],
    clarify: null,
  };
}

const MAKE_TASKS_FROM_RE =
  /^(?:make|create|turn|extract)\s+(?:a\s+)?tasks?\s+(?:from|out of)\s+(?:this\s+|the\s+)?(note|thought)(?:\s+(?:called|named|titled)\s+|\s+)?(.*)$/i;

const TURN_INTO_TASKS_RE =
  /^turn\s+(?:this\s+|the\s+)?(note|thought)(?:\s+["“]?([^"”]+?)["”]?)?\s+into\s+tasks?\.?$/i;

const PRONOUN_VAGUE_RE =
  /^(?:make|create)\s+tasks?\s+from\s+(?:it|that|this)\.?$|^put\s+(?:it|that|this)\s+first\.?$|^move\s+(?:it|that|this)\.?$/i;

async function runTasksFromItemSkill(
  kind: "note" | "thought",
  rawHint: string,
  currentRoute: string
): Promise<AgentTurnResult> {
  const hint = stripTrailingPunctuation(rawHint).replace(/^["“]|["”]$/g, "").trim();
  const isVagueHint = !hint || /^(it|this|that|here)$/i.test(hint);
  const routeId = getRouteParam(currentRoute, kind === "note" ? "note" : "thought");

  const snap = await collectGlobalWorkspaceSnapshot(Date.now(), { allWorkspaces: true });

  type SourceItem = { id: string; title: string; body: string; workspaceId: string; workspaceLabel: string };
  const allItems: SourceItem[] = [];
  for (const g of snap.groups) {
    if (kind === "note") {
      for (const n of g.tables.notes) {
        allItems.push({
          id: n.id,
          title: n.title,
          body: n.body,
          workspaceId: g.workspace.id,
          workspaceLabel: g.label,
        });
      }
    } else {
      for (const th of g.tables.thoughts) {
        allItems.push({
          id: th.id,
          title: th.text.split(/\r?\n/)[0]?.slice(0, 60) ?? th.text.slice(0, 60),
          body: th.text,
          workspaceId: g.workspace.id,
          workspaceLabel: g.label,
        });
      }
    }
  }

  let matched: SourceItem[] = [];
  if (routeId && isVagueHint) {
    matched = allItems.filter((item) => item.id === routeId);
  } else if (!isVagueHint) {
    const needle = hint.toLowerCase();
    matched = allItems.filter(
      (item) => item.title.toLowerCase().includes(needle) || item.body.toLowerCase().includes(needle)
    );
  } else {
    matched = allItems;
  }

  if (matched.length === 0) {
    return {
      cleanText: "",
      uiSummaries: [],
      actions: [],
      clarify: {
        question: `Which ${kind} should I turn into tasks?`,
        options: allItems.slice(0, 4).map((i) => `${i.title} (${i.workspaceLabel})`),
      },
    };
  }

  if (matched.length > 1) {
    return {
      cleanText: "",
      uiSummaries: [],
      actions: [],
      clarify: {
        question: `I found ${matched.length} matching ${kind}s. Which one should I turn into tasks?`,
        options: matched.slice(0, 5).map((i) => `${i.title} (${i.workspaceLabel})`),
      },
    };
  }

  const chosen = matched[0];
  const extracted = extractTaskLinesFromText(chosen.title, chosen.body);
  const actions: AgentAction[] = [
    {
      type: "create_task",
      description: `Task: ${extracted.parentTitle}`,
      data: {
        title: extracted.parentTitle,
        notes: kind === "note" ? `From note "${chosen.title}"` : "From thought",
        workspaceId: chosen.workspaceId,
        editable: true,
      },
    },
    ...extracted.subtasks.map((sub) => ({
      type: "create_task" as const,
      description: `Subtask: ${sub}`,
      data: {
        title: sub,
        parentTaskTitle: extracted.parentTitle,
        workspaceId: chosen.workspaceId,
        editable: true,
      },
    })),
  ];

  return {
    cleanText: `Here is a proposed task plan from **${chosen.title}** (${extracted.subtasks.length} subtask${extracted.subtasks.length === 1 ? "" : "s"}). Edit any title below before approving.`,
    uiSummaries: [],
    readSummaries: [`Read ${kind} "${chosen.title}"`],
    actions,
    clarify: null,
  };
}

function parseOrderedListIntent(text: string): string[] | null {
  const trimmed = stripTrailingPunctuation(text);
  const m = /^put\s+(.+)$/i.exec(trimmed);
  if (!m?.[1]) return null;
  const body = m[1];
  if (!/\bfirst\b/i.test(body)) return null;

  const segments = body.split(/\s*(?:,\s*|\band\b)\s*/i).map((s) => s.trim()).filter(Boolean);
  const ordered: Array<{ rank: number; name: string }> = [];
  const rankMap: Record<string, number> = {
    first: 1,
    "1st": 1,
    second: 2,
    "2nd": 2,
    third: 3,
    "3rd": 3,
    fourth: 4,
    "4th": 4,
    fifth: 5,
    "5th": 5,
  };

  for (const seg of segments) {
    const sm = /^(.+?)\s+(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th)$/i.exec(seg);
    if (!sm) continue;
    const name = sm[1].trim().replace(/^["“]|["”]$/g, "");
    const rank = rankMap[sm[2].toLowerCase()];
    if (name && rank) ordered.push({ rank, name });
  }

  if (ordered.length === 0) return null;
  ordered.sort((a, b) => a.rank - b.rank);
  return ordered.map((o) => o.name);
}

async function runReorderSkill(names: string[]): Promise<AgentTurnResult> {
  if (names.length === 1 && /^(it|that|this)$/i.test(names[0])) {
    return {
      cleanText: "",
      uiSummaries: [],
      actions: [],
      clarify: {
        question: "Which task would you like to put first?",
        options: [],
      },
    };
  }

  const snap = await collectGlobalWorkspaceSnapshot(Date.now(), { allWorkspaces: true });
  const primaryNeedle = names[0].toLowerCase();

  const candidates = snap.groups.flatMap((g) =>
    g.tables.tasks
      .filter((t) => !t.completed && t.title.toLowerCase().includes(primaryNeedle))
      .map((t) => ({ task: t, group: g }))
  );

  if (candidates.length === 0) {
    return {
      cleanText: "",
      uiSummaries: [],
      actions: [],
      clarify: {
        question: `I couldn't find an open task matching "${names[0]}". Which task did you mean?`,
        options: [],
      },
    };
  }

  if (candidates.length > 1) {
    return {
      cleanText: "",
      uiSummaries: [],
      actions: [],
      clarify: {
        question: `More than one task matches "${names[0]}". Which one should go first?`,
        options: candidates.slice(0, 5).map((c) => `${c.task.title} (${c.group.label})`),
      },
    };
  }

  const { task: anchor, group } = candidates[0];
  const siblings = group.tables.tasks
    .filter((t) => t.listId === anchor.listId && t.parentId === anchor.parentId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const promotedIds: string[] = [];
  for (const name of names) {
    const needle = name.toLowerCase();
    const hit = siblings.find(
      (s) => !promotedIds.includes(s.id) && s.title.toLowerCase().includes(needle)
    );
    if (hit) promotedIds.push(hit.id);
  }

  const restIds = siblings.map((s) => s.id).filter((id) => !promotedIds.includes(id));
  const orderedIds = [...promotedIds, ...restIds];
  const byId = new Map(siblings.map((s) => [s.id, s.title]));
  const preview = orderedIds
    .slice(0, 5)
    .map((id, idx) => `${idx + 1}. ${byId.get(id) ?? id}`)
    .join(" · ");

  return {
    cleanText: `Proposed new order in **${group.label}**:\n${preview}${orderedIds.length > 5 ? " · …" : ""}`,
    uiSummaries: [],
    readSummaries: [`Checked ${siblings.length} sibling tasks`],
    actions: [
      {
        type: "reorder_tasks",
        description: `Reorder tasks: ${preview}`,
        data: {
          orderedIds,
          workspaceId: group.workspace.id,
          taskTitle: anchor.title,
        },
      },
    ],
    clarify: null,
  };
}

const ORGANISE_RE = /^(?:organis(?:e|ing)|organiz(?:e|ing))\s+(?:my\s+)?workspaces?\.?$/i;

async function runOrganiseWorkspaceSkill(): Promise<AgentTurnResult> {
  const snap = await collectGlobalWorkspaceSnapshot(Date.now(), { allWorkspaces: true });
  const workspaces = snap.groups.map((g) => ({
    id: g.workspace.id,
    label: formatWorkspaceLabel(g.workspace),
    key: g.workspace.name.trim().toLowerCase(),
  }));

  const otherTargets = workspaces.filter((w) => w.key && w.key !== "main" && w.key !== "global");
  if (otherTargets.length === 0) {
    return {
      cleanText:
        "You only have one workspace right now, so there are no cross-workspace moves to suggest.",
      uiSummaries: [],
      actions: [],
      clarify: null,
    };
  }

  const moves: AgentAction[] = [];
  for (const g of snap.groups) {
    const sourceLabel = g.label;
    const consider = (
      kind: "note" | "task" | "link",
      id: string,
      title: string
    ) => {
      const lower = title.toLowerCase();
      const target = otherTargets.find(
        (w) =>
          w.id !== g.workspace.id &&
          w.key.length >= 3 &&
          new RegExp(`\\b${w.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lower)
      );
      if (!target) return;
      moves.push({
        type: "move_item_to_workspace",
        description: `Move ${kind} "${title}" (${sourceLabel} → ${target.label})`,
        data: {
          kind,
          id,
          sourceWorkspaceId: g.workspace.id,
          targetWorkspaceId: target.id,
          targetWorkspaceName: target.label,
        },
      });
    };

    for (const n of g.tables.notes) consider("note", n.id, n.title);
    for (const t of g.tables.tasks) {
      if (!t.completed && !t.parentId) consider("task", t.id, t.title);
    }
    for (const l of g.tables.links) consider("link", l.id, l.title);
  }

  if (moves.length === 0) {
    return {
      cleanText:
        "Everything looks tidy — I didn't find any items whose title clearly matches another workspace.",
      uiSummaries: [],
      readSummaries: [`Scanned ${snap.groups.length} workspaces`],
      actions: [],
      clarify: null,
    };
  }

  const capped = moves.slice(0, 10);
  return {
    cleanText: `I found ${capped.length} suggested move${capped.length === 1 ? "" : "s"}. Untick any you want to skip before approving.`,
    uiSummaries: [],
    readSummaries: [`Scanned ${snap.groups.length} workspaces`],
    actions: capped,
    clarify: null,
  };
}

export async function tryLocalAppSkill(
  rawText: string,
  currentRoute = "/home"
): Promise<AgentTurnResult | null> {
  const text = rawText.trim();
  if (!text) return null;

  // 1. Unclear pronoun-only request -> ask instead of guessing.
  if (PRONOUN_VAGUE_RE.test(text)) {
    return {
      cleanText: "",
      uiSummaries: [],
      actions: [],
      clarify: {
        question: "Which item did you mean? Please name it or open it first.",
        options: ["/find", "/task", "/note", "/help"],
      },
    };
  }

  // 2. Dictionary lookup (strictly offline, never invent a definition).
  const dictTerm = parseDictionaryIntent(text);
  if (dictTerm) {
    return runDictionarySkill(dictTerm);
  }

  // 3. Make tasks from this note or thought (editable parent + subtasks).
  const m1 = MAKE_TASKS_FROM_RE.exec(text) ?? TURN_INTO_TASKS_RE.exec(text);
  if (m1) {
    const kind = m1[1].toLowerCase() === "thought" ? "thought" : "note";
    return runTasksFromItemSkill(kind, m1[2] ?? "", currentRoute);
  }

  // 4. Put X first and Y second (with exact order preview).
  const orderedNames = parseOrderedListIntent(text);
  if (orderedNames) {
    return runReorderSkill(orderedNames);
  }

  // 5. Organise workspace (tick-box list of real suggested moves).
  if (ORGANISE_RE.test(text)) {
    return runOrganiseWorkspaceSkill();
  }

  return null;
}

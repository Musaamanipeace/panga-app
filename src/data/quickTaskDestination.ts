// src/data/quickTaskDestination.ts
// Destination engine for Quick task Suggest & confirm mode.
// Priority order (first match wins):
//   1. Explicit `#Workspace` or `#Workspace/List` token
//   2. Title match against list titles and workspace names (lowercased token overlap)
//   3. Learned local history from past quick tasks
//   4. Optional AI ranking via unified AI gateway (titles + active workspace/list names only, validated IDs)
//   5. Fallback: Main (Global) with no list, marked "unsure"

import { chatCompletion } from "../ai/chat";
import { findConfiguredAIProvider } from "./settings";
import {
  decodeLearnedDestinationKey,
  getLearnedDestinations,
  tokenizeForDestination,
  type QuickTaskConfidence,
  type QuickTaskDraft,
  type WorkspaceDestinationInfo,
} from "./quickTasks";
import { DEFAULT_WORKSPACE_ID } from "./workspaceState";

export interface DestinationSuggestion {
  workspaceId: string;
  listId: string | null;
  confidence: QuickTaskConfidence;
  reason: string;
  source: "token" | "title" | "learned" | "ai" | "fallback";
}

function normLabel(s: string): string {
  return s
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchWorkspaceByToken(
  tokenPart: string,
  destinations: WorkspaceDestinationInfo[]
): WorkspaceDestinationInfo | null {
  const needle = normLabel(tokenPart);
  if (!needle) return null;

  // 1. Exact workspace name or full path label
  const exact = destinations.find(
    (d) => normLabel(d.workspace.name) === needle || normLabel(d.label) === needle
  );
  if (exact) return exact;

  // 2. Prefix match on workspace name
  const prefix = destinations.find((d) => normLabel(d.workspace.name).startsWith(needle));
  if (prefix) return prefix;

  // 3. Substring match
  return destinations.find((d) => normLabel(d.workspace.name).includes(needle)) ?? null;
}

function matchListByToken(
  tokenPart: string,
  lists: WorkspaceDestinationInfo["lists"]
): WorkspaceDestinationInfo["lists"][number] | null {
  const needle = normLabel(tokenPart);
  if (!needle) return null;

  const exact = lists.find((l) => normLabel(l.title) === needle);
  if (exact) return exact;

  const prefix = lists.find((l) => normLabel(l.title).startsWith(needle));
  if (prefix) return prefix;

  return lists.find((l) => normLabel(l.title).includes(needle)) ?? null;
}

/**
 * Deterministic destination suggestion (Steps 1, 2, 3, and 5 — zero AI calls).
 */
export function suggestDestinationLocal(
  draft: Pick<QuickTaskDraft, "title" | "destinationToken">,
  destinations: WorkspaceDestinationInfo[]
): DestinationSuggestion {
  // Step 1: Explicit #Workspace or #Workspace/List token
  if (draft.destinationToken) {
    const raw = draft.destinationToken.trim();
    const slashIdx = raw.indexOf("/");
    if (slashIdx > 0) {
      const wsPart = raw.slice(0, slashIdx).trim();
      const listPart = raw.slice(slashIdx + 1).trim();
      const wsMatch = matchWorkspaceByToken(wsPart, destinations);
      if (wsMatch) {
        const listMatch = listPart ? matchListByToken(listPart, wsMatch.lists) : null;
        if (listMatch) {
          return {
            workspaceId: wsMatch.workspace.id,
            listId: listMatch.id,
            confidence: "sure",
            reason: `matches #${wsMatch.workspace.name}/${listMatch.title}`,
            source: "token",
          };
        }
        return {
          workspaceId: wsMatch.workspace.id,
          listId: null,
          confidence: "sure",
          reason: `matches workspace ${wsMatch.workspace.name}`,
          source: "token",
        };
      }
    } else {
      const wsMatch = matchWorkspaceByToken(raw, destinations);
      if (wsMatch) {
        return {
          workspaceId: wsMatch.workspace.id,
          listId: null,
          confidence: "sure",
          reason: `matches workspace ${wsMatch.workspace.name}`,
          source: "token",
        };
      }
      // Also allow #ListName shorthand when unique/matching a list across workspaces
      for (const d of destinations) {
        const listMatch = matchListByToken(raw, d.lists);
        if (listMatch) {
          return {
            workspaceId: d.workspace.id,
            listId: listMatch.id,
            confidence: "sure",
            reason: `matches list ${listMatch.title}`,
            source: "token",
          };
        }
      }
    }
  }

  // Step 2: Title match against list titles and workspace names (lowercased token overlap)
  const titleNorm = normLabel(draft.title);
  const titleTokens = new Set(tokenizeForDestination(draft.title));
  const paddedTitle = ` ${titleNorm} `;
  const hasWholePhrase = (phrase: string) => phrase.length >= 3 && paddedTitle.includes(` ${phrase} `);

  let bestMatch: {
    score: number;
    confidence: QuickTaskConfidence;
    workspaceId: string;
    listId: string | null;
    reason: string;
  } | null = null;

  for (const dest of destinations) {
    // Check task lists first (more specific than workspace alone)
    for (const list of dest.lists) {
      const listNorm = normLabel(list.title);
      if (!listNorm) continue;
      const listTokens = tokenizeForDestination(list.title);
      if (listTokens.length === 0) continue;

      const exactPhrase = hasWholePhrase(listNorm);
      const overlap = listTokens.filter((t) => titleTokens.has(t)).length;
      if (!exactPhrase && overlap === 0) continue;

      const coverage = overlap / listTokens.length;
      const score = (exactPhrase ? 10 : 0) + overlap * 3 + coverage * 2 + 1; // +1 prefers list over bare workspace
      const confidence: QuickTaskConfidence =
        exactPhrase || overlap >= 2 || (listTokens.length === 1 && overlap === 1)
          ? "sure"
          : "likely";

      if (!bestMatch || score > bestMatch.score) {
        bestMatch = {
          score,
          confidence,
          workspaceId: dest.workspace.id,
          listId: list.id,
          reason: `matches list ${list.title}`,
        };
      }
    }

    // Check non-Main workspace names
    if (dest.workspace.id !== DEFAULT_WORKSPACE_ID) {
      const wsNorm = normLabel(dest.workspace.name);
      const wsTokens = tokenizeForDestination(dest.workspace.name);
      if (wsTokens.length === 0) continue;

      const exactPhrase = hasWholePhrase(wsNorm);
      const overlap = wsTokens.filter((t) => titleTokens.has(t)).length;
      if (!exactPhrase && overlap === 0) continue;

      const coverage = overlap / wsTokens.length;
      const score = (exactPhrase ? 9 : 0) + overlap * 2.5 + coverage * 1.5;
      const confidence: QuickTaskConfidence =
        exactPhrase || overlap >= 2 || (wsTokens.length === 1 && overlap === 1)
          ? "sure"
          : "likely";

      if (!bestMatch || score > bestMatch.score) {
        bestMatch = {
          score,
          confidence,
          workspaceId: dest.workspace.id,
          listId: null,
          reason: `matches workspace ${dest.workspace.name}`,
        };
      }
    }
  }

  if (bestMatch) {
    return {
      workspaceId: bestMatch.workspaceId,
      listId: bestMatch.listId,
      confidence: bestMatch.confidence,
      reason: bestMatch.reason,
      source: "title",
    };
  }

  // Step 3: Learned history from past quick tasks
  const learned = getLearnedDestinations();
  const validByWs = new Map<string, Set<string>>();
  for (const d of destinations) {
    validByWs.set(d.workspace.id, new Set(d.lists.map((l) => l.id)));
  }

  const destScores = new Map<string, number>();
  for (const token of titleTokens) {
    const bucket = learned[token];
    if (!bucket) continue;
    for (const [destKey, count] of Object.entries(bucket)) {
      if (typeof count !== "number" || count <= 0) continue;
      const decoded = decodeLearnedDestinationKey(destKey);
      if (!decoded) continue;
      const wsLists = validByWs.get(decoded.workspaceId);
      if (!wsLists) continue;
      if (decoded.listId && !wsLists.has(decoded.listId)) continue;
      destScores.set(destKey, (destScores.get(destKey) ?? 0) + count);
    }
  }

  if (destScores.size > 0) {
    const sorted = [...destScores.entries()].sort((a, b) => b[1] - a[1]);
    const [topKey, topScore] = sorted[0];
    const secondScore = sorted[1]?.[1] ?? 0;
    if (topScore >= 2 && topScore > secondScore) {
      const decoded = decodeLearnedDestinationKey(topKey);
      if (decoded) {
        return {
          workspaceId: decoded.workspaceId,
          listId: decoded.listId,
          confidence: "likely",
          reason: "matches past quick tasks",
          source: "learned",
        };
      }
    }
  }

  // Step 5: Fallback -> Main (Global), marked unsure
  return {
    workspaceId: DEFAULT_WORKSPACE_ID,
    listId: null,
    confidence: "unsure",
    reason: "unsure — defaults to Main",
    source: "fallback",
  };
}

interface AiRankItem {
  id?: unknown;
  workspaceId?: unknown;
  listId?: unknown;
  confidence?: unknown;
  reason?: unknown;
}

function parseAiJsonArray(text: string): AiRankItem[] {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : trimmed).trim();
  const start = candidate.indexOf("[");
  const end = candidate.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return Array.isArray(parsed) ? (parsed as AiRankItem[]) : [];
  } catch {
    return [];
  }
}

/**
 * Optional Step 4 AI ranking for still-unsure drafts.
 * Sends ONLY task titles and active workspace/list names (capped), never notes or snapshots.
 * Validates every returned workspaceId/listId against real destinations; unknown IDs fall back cleanly.
 */
export async function rankUnsureDraftsWithAI(
  unsureDrafts: Array<Pick<QuickTaskDraft, "id" | "title">>,
  destinations: WorkspaceDestinationInfo[],
  options?: { enabled?: boolean; signal?: AbortSignal }
): Promise<Map<string, DestinationSuggestion>> {
  const results = new Map<string, DestinationSuggestion>();
  if (options?.enabled === false) return results;
  if (unsureDrafts.length === 0) return results;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return results;
  if (!findConfiguredAIProvider()) return results;

  // Nothing meaningful to route between if only Main with no lists exists
  const hasAnyTarget = destinations.some(
    (d) => d.workspace.id !== DEFAULT_WORKSPACE_ID || d.lists.length > 0
  );
  if (!hasAnyTarget) return results;

  const validWsMap = new Map<string, Set<string>>();
  for (const d of destinations) {
    validWsMap.set(d.workspace.id, new Set(d.lists.map((l) => l.id)));
  }

  // Cap payload: max 20 tasks, max 25 workspaces, max 60 lists total
  const cappedDrafts = unsureDrafts.slice(0, 20).map((d) => ({
    id: d.id,
    title: d.title.slice(0, 120),
  }));
  let listBudget = 60;
  const cappedCatalog = destinations.slice(0, 25).map((d) => {
    const lists = d.lists.slice(0, Math.max(0, listBudget)).map((l) => ({
      id: l.id,
      title: l.title.slice(0, 80),
    }));
    listBudget -= lists.length;
    return {
      id: d.workspace.id,
      name: d.workspace.name.slice(0, 80),
      lists,
    };
  });

  const system = [
    "You route quick tasks to existing Panga workspaces and optional task lists.",
    "Rules:",
    "- Use ONLY workspaceId and listId values from the provided catalog. Never invent IDs or propose new lists.",
    "- If unsure, omit the task or set confidence to \"unsure\".",
    "- Reply with ONLY a JSON array: [{\"id\":\"...\",\"workspaceId\":\"...\",\"listId\":null|\"...\",\"confidence\":\"likely\"|\"sure\"|\"unsure\",\"reason\":\"short reason\"}].",
  ].join("\n");

  const userPayload = JSON.stringify({
    catalog: cappedCatalog,
    tasks: cappedDrafts,
  });

  try {
    const res = await chatCompletion(
      [{ role: "user", content: userPayload }],
      {
        system,
        task: "assistant",
        priority: "user",
        maxOutputTokens: 400,
        timeoutMs: 12_000,
        signal: options?.signal,
      }
    );

    const rows = parseAiJsonArray(res.text);
    const allowedDraftIds = new Set(cappedDrafts.map((d) => d.id));

    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      if (typeof row.id !== "string" || !allowedDraftIds.has(row.id)) continue;
      if (typeof row.workspaceId !== "string") continue;

      const wsLists = validWsMap.get(row.workspaceId);
      if (!wsLists) continue; // Unknown workspace ID -> discard (fallback cleanly)

      let listId: string | null = null;
      if (row.listId !== null && row.listId !== undefined && row.listId !== "") {
        if (typeof row.listId !== "string" || !wsLists.has(row.listId)) {
          continue; // Unknown list ID -> discard (fallback cleanly)
        }
        listId = row.listId;
      }

      const conf: QuickTaskConfidence =
        row.confidence === "sure"
          ? "sure"
          : row.confidence === "likely"
            ? "likely"
            : "unsure";
      if (conf === "unsure") continue;

      const reason =
        typeof row.reason === "string" && row.reason.trim()
          ? row.reason.trim().slice(0, 80)
          : "AI suggestion";

      results.set(row.id, {
        workspaceId: row.workspaceId,
        listId,
        confidence: conf,
        reason,
        source: "ai",
      });
    }
  } catch {
    // Offline, rate-limited, or invalid response -> return empty map so drafts fall back cleanly
  }

  return results;
}

/**
 * Apply local destination suggestions to drafts and optionally refine unsure rows via AI.
 */
export async function applyDestinationSuggestions(
  drafts: QuickTaskDraft[],
  destinations: WorkspaceDestinationInfo[],
  options?: { aiEnabled?: boolean; signal?: AbortSignal }
): Promise<QuickTaskDraft[]> {
  const localApplied = drafts.map((draft) => {
    const suggestion = suggestDestinationLocal(draft, destinations);
    return {
      ...draft,
      workspaceId: suggestion.workspaceId,
      listId: suggestion.listId,
      newListTitle: null,
      confidence: suggestion.confidence,
      reason: suggestion.reason,
    };
  });

  if (options?.aiEnabled === false) {
    return localApplied;
  }

  const unsure = localApplied.filter((d) => d.confidence === "unsure");
  if (unsure.length === 0) {
    return localApplied;
  }

  const aiMatches = await rankUnsureDraftsWithAI(unsure, destinations, {
    enabled: options?.aiEnabled,
    signal: options?.signal,
  });
  if (aiMatches.size === 0) {
    return localApplied;
  }

  return localApplied.map((draft) => {
    const ai = aiMatches.get(draft.id);
    if (!ai) return draft;
    return {
      ...draft,
      workspaceId: ai.workspaceId,
      listId: ai.listId,
      confidence: ai.confidence,
      reason: ai.reason,
    };
  });
}

// src/data/pangaApps.ts
// Account-level persistence, offline lexicon lookup, and AI analysis helpers for Panga Apps:
// 1. Greengo (problem statement + green/red option cards + supporting/denouncing cases + AI evaluation)
// 2. Sus-app (suspect person/product/situation + sus/not-sus arguments + 0..100 Red<->Blue sus-score)
// 3. Panga Vocabulary & Dictionary (daily vocabulary log + built-in offline lexicon + local AI cache)

import { chatCompletion } from "../ai/chat";
import { accountDb, ensureAccountDbReady } from "./accountDb";
import {
  db,
  migrateLegacyAccountVocabToMain,
  notifyLocalDataMutated,
  readWorkspaceTablesForSearch,
  runInWorkspaceDb,
  type DictionaryCacheEntry,
  type GreengoAiSuggestion,
  type GreengoCaseItem,
  type GreengoCaseSide,
  type GreengoColor,
  type GreengoMode,
  type GreengoOptionCard,
  type GreengoProblem,
  type OffendedEntry,
  type OffendedSeverity,
  type OffendedStatus,
  type SusAiSuggestion,
  type SusArgumentItem,
  type SusArgumentSide,
  type SusCase,
  type SusScoreBand,
  type SusSubjectType,
  type VocabEntry,
} from "./db";
import {
  lookupOfflineLexicon,
  normalizeDictWord,
  OFFLINE_LEXICON,
  searchOfflineLexicon,
} from "./pangaAppsLexicon";
import { findConfiguredAIProvider, getAIApiKey, getAIProvider } from "./settings";
import { PANGA_APPS_UPDATED_EVENT } from "./events";
import { newId, now } from "./utils";
import { emitGlobalItemPrompt } from "./workspaceMove";
import {
  formatWorkspaceLabel,
  getActiveWorkspaceId,
  listActiveWorkspaces,
} from "./workspaceState";

export { PANGA_APPS_UPDATED_EVENT };

function emitAppsUpdated(): void {
  notifyLocalDataMutated();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PANGA_APPS_UPDATED_EVENT));
  }
}

async function hasConfiguredByokKey(): Promise<boolean> {
  const active = await getAIProvider();
  if (await getAIApiKey(active)) return true;
  return (await findConfiguredAIProvider()) !== null;
}

function parseJsonPayload<T = Record<string, unknown>>(text: string): T {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("AI response was not a valid JSON object.");
  }
  return parsed as T;
}

export const INCOMPLETE_AI_DEFINITION_MESSAGE =
  "The AI answer was incomplete. Try again, or add a custom meaning.";

export class IncompleteAiDefinitionError extends Error {
  constructor(message = INCOMPLETE_AI_DEFINITION_MESSAGE) {
    super(message);
    this.name = "IncompleteAiDefinitionError";
  }
}

class AppsEndpointError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "AppsEndpointError";
    this.status = status;
    this.code = code;
  }
}

async function postAppsEndpoint<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const contentType = res.headers?.get?.("content-type") ?? "";
  if (contentType && !contentType.includes("application/json")) {
    throw new Error("Add an AI API key in Settings → AI assistant to use AI features.");
  }
  if (!res.ok) {
    let message = `AI request failed (${res.status})`;
    let code: string | undefined;
    try {
      const err = (await res.json()) as { error?: string; code?: string };
      if (err?.error) message = err.error;
      if (typeof err?.code === "string") code = err.code;
    } catch {
      const txt = await res.text().catch(() => "");
      if (txt && !txt.trimStart().startsWith("<")) message = txt;
    }
    throw new AppsEndpointError(res.status, message, code);
  }
  return (await res.json()) as T;
}

function todayDateKey(ts = now()): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// ---------------------------------------------------------------------------
// 1. Greengo
// ---------------------------------------------------------------------------

export async function listGreengoProblems(): Promise<GreengoProblem[]> {
  await ensureAccountDbReady();
  const rows = await accountDb.greengoProblems.toArray();
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getGreengoProblem(id: string): Promise<GreengoProblem | undefined> {
  await ensureAccountDbReady();
  return accountDb.greengoProblems.get(id);
}

export async function createGreengoProblem(input: {
  statement: string;
  context?: string;
  mode?: GreengoMode;
  options?: Array<{ title: string; summary?: string }>;
}): Promise<GreengoProblem> {
  await ensureAccountDbReady();
  const statement = input.statement.trim();
  if (!statement) throw new Error("Problem statement cannot be empty.");
  const mode: GreengoMode = input.mode ?? "solutions";
  const ts = now();

  const rawOptions =
    input.options && input.options.length > 0
      ? input.options
      : mode === "yes_no"
        ? [{ title: "Yes", summary: "Move forward with this" }, { title: "No", summary: "Do not proceed" }]
        : [];

  const options: GreengoOptionCard[] = rawOptions
    .filter((o) => o.title.trim())
    .map((o, idx) => ({
      id: newId(),
      title: o.title.trim(),
      summary: (o.summary ?? "").trim(),
      color: "neutral" as GreengoColor,
      cases: [],
      aiSummary: null,
      order: idx,
      createdAt: ts,
      updatedAt: ts,
    }));

  const problem: GreengoProblem = {
    id: newId(),
    statement,
    context: input.context?.trim() || "",
    mode,
    options,
    pendingSuggestions: [],
    verdictColor: "neutral",
    verdictOptionId: null,
    verdictExplanation: null,
    sharingStatus: "pending_accounts",
    createdAt: ts,
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(problem);
  emitAppsUpdated();
  return problem;
}

export async function updateGreengoProblem(
  id: string,
  patch: Partial<Pick<GreengoProblem, "statement" | "context" | "mode" | "verdictColor" | "verdictOptionId" | "verdictExplanation">>
): Promise<GreengoProblem | undefined> {
  await ensureAccountDbReady();
  const existing = await accountDb.greengoProblems.get(id);
  if (!existing) return undefined;
  const updated: GreengoProblem = {
    ...existing,
    ...patch,
    statement: patch.statement !== undefined ? patch.statement.trim() || existing.statement : existing.statement,
    context: patch.context !== undefined ? patch.context.trim() : existing.context,
    updatedAt: now(),
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(updated);
  emitAppsUpdated();
  return updated;
}

export async function deleteGreengoProblem(id: string): Promise<GreengoProblem | undefined> {
  await ensureAccountDbReady();
  const existing = await accountDb.greengoProblems.get(id);
  if (!existing) return undefined;
  await accountDb.greengoProblems.delete(id);
  emitAppsUpdated();
  return existing;
}

export async function restoreGreengoProblem(snapshot: GreengoProblem): Promise<GreengoProblem> {
  await ensureAccountDbReady();
  const restored: GreengoProblem = {
    ...snapshot,
    updatedAt: now(),
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(restored);
  emitAppsUpdated();
  return restored;
}

export async function addGreengoOption(
  problemId: string,
  input: { title: string; summary?: string; color?: GreengoColor }
): Promise<{ problem: GreengoProblem; option: GreengoOptionCard }> {
  await ensureAccountDbReady();
  const problem = await accountDb.greengoProblems.get(problemId);
  if (!problem) throw new Error("Greengo problem not found.");
  const title = input.title.trim();
  if (!title) throw new Error("Option title cannot be empty.");
  const ts = now();
  const option: GreengoOptionCard = {
    id: newId(),
    title,
    summary: (input.summary ?? "").trim(),
    color: input.color ?? "neutral",
    cases: [],
    aiSummary: null,
    order: problem.options.length,
    createdAt: ts,
    updatedAt: ts,
  };
  const updated: GreengoProblem = {
    ...problem,
    options: [...problem.options, option],
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(updated);
  emitAppsUpdated();
  return { problem: updated, option };
}

export async function updateGreengoOption(
  problemId: string,
  optionId: string,
  patch: Partial<Pick<GreengoOptionCard, "title" | "summary" | "color" | "aiSummary">>
): Promise<GreengoProblem | undefined> {
  await ensureAccountDbReady();
  const problem = await accountDb.greengoProblems.get(problemId);
  if (!problem) return undefined;
  const ts = now();
  const updated: GreengoProblem = {
    ...problem,
    options: problem.options.map((opt) =>
      opt.id === optionId
        ? {
            ...opt,
            ...patch,
            title: patch.title !== undefined ? patch.title.trim() || opt.title : opt.title,
            summary: patch.summary !== undefined ? patch.summary.trim() : opt.summary,
            updatedAt: ts,
          }
        : opt
    ),
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(updated);
  emitAppsUpdated();
  return updated;
}

export async function removeGreengoOption(problemId: string, optionId: string): Promise<GreengoProblem | undefined> {
  await ensureAccountDbReady();
  const problem = await accountDb.greengoProblems.get(problemId);
  if (!problem) return undefined;
  const ts = now();
  const updated: GreengoProblem = {
    ...problem,
    options: problem.options.filter((o) => o.id !== optionId),
    pendingSuggestions: problem.pendingSuggestions.filter((s) => s.optionId !== optionId),
    verdictOptionId: problem.verdictOptionId === optionId ? null : problem.verdictOptionId,
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(updated);
  emitAppsUpdated();
  return updated;
}

export async function addGreengoCase(
  problemId: string,
  optionId: string,
  input: { side: GreengoCaseSide; text: string; source?: "user" | "ai_approved" }
): Promise<{ problem: GreengoProblem; item: GreengoCaseItem }> {
  await ensureAccountDbReady();
  const problem = await accountDb.greengoProblems.get(problemId);
  if (!problem) throw new Error("Greengo problem not found.");
  const target = problem.options.find((o) => o.id === optionId);
  if (!target) throw new Error("Option card not found.");
  const text = input.text.trim();
  if (!text) throw new Error("Case text cannot be empty.");
  const ts = now();
  const item: GreengoCaseItem = {
    id: newId(),
    side: input.side,
    text,
    source: input.source ?? "user",
    createdAt: ts,
  };
  const updated: GreengoProblem = {
    ...problem,
    options: problem.options.map((opt) =>
      opt.id === optionId ? { ...opt, cases: [...opt.cases, item], updatedAt: ts } : opt
    ),
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(updated);
  emitAppsUpdated();
  return { problem: updated, item };
}

export async function removeGreengoCase(
  problemId: string,
  optionId: string,
  caseId: string
): Promise<GreengoProblem | undefined> {
  await ensureAccountDbReady();
  const problem = await accountDb.greengoProblems.get(problemId);
  if (!problem) return undefined;
  const ts = now();
  const updated: GreengoProblem = {
    ...problem,
    options: problem.options.map((opt) =>
      opt.id === optionId
        ? { ...opt, cases: opt.cases.filter((c) => c.id !== caseId), updatedAt: ts }
        : opt
    ),
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(updated);
  emitAppsUpdated();
  return updated;
}

export async function approveGreengoSuggestion(
  problemId: string,
  suggestionId: string
): Promise<GreengoProblem | undefined> {
  await ensureAccountDbReady();
  const problem = await accountDb.greengoProblems.get(problemId);
  if (!problem) return undefined;
  const suggestion = problem.pendingSuggestions.find((s) => s.id === suggestionId);
  if (!suggestion) return problem;
  const ts = now();
  const newCase: GreengoCaseItem = {
    id: newId(),
    side: suggestion.side,
    text: suggestion.text,
    source: "ai_approved",
    createdAt: ts,
  };
  const updated: GreengoProblem = {
    ...problem,
    options: problem.options.map((opt) =>
      opt.id === suggestion.optionId
        ? { ...opt, cases: [...opt.cases, newCase], updatedAt: ts }
        : opt
    ),
    pendingSuggestions: problem.pendingSuggestions.filter((s) => s.id !== suggestionId),
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(updated);
  emitAppsUpdated();
  return updated;
}

export async function dismissGreengoSuggestion(
  problemId: string,
  suggestionId: string
): Promise<GreengoProblem | undefined> {
  await ensureAccountDbReady();
  const problem = await accountDb.greengoProblems.get(problemId);
  if (!problem) return undefined;
  const updated: GreengoProblem = {
    ...problem,
    pendingSuggestions: problem.pendingSuggestions.filter((s) => s.id !== suggestionId),
    updatedAt: now(),
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(updated);
  emitAppsUpdated();
  return updated;
}

interface GreengoAnalysisPayload {
  overallVerdict?: string;
  winningOptionId?: string | null;
  explanation?: string;
  optionEvaluations?: Array<{
    optionId?: string;
    color?: string;
    summary?: string;
  }>;
  suggestedCases?: Array<{
    optionId?: string;
    side?: string;
    text?: string;
    rationale?: string;
  }>;
}

export async function analyzeGreengoProblem(
  problemId: string,
  focusOptionId?: string
): Promise<GreengoProblem> {
  await ensureAccountDbReady();
  const problem = await accountDb.greengoProblems.get(problemId);
  if (!problem) throw new Error("Greengo problem not found.");
  if (problem.options.length === 0) {
    throw new Error("Add at least one option card before asking AI to analyze.");
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new Error("You are offline. Connect to the internet to run Greengo AI analysis.");
  }

  const payload = {
    statement: problem.statement,
    context: problem.context ?? "",
    mode: problem.mode,
    focusOptionId: focusOptionId ?? null,
    options: problem.options.map((o) => ({
      id: o.id,
      title: o.title,
      summary: o.summary,
      cases: o.cases.map((c) => ({ side: c.side, text: c.text })),
    })),
  };

  let raw: GreengoAnalysisPayload;
  if (await hasConfiguredByokKey()) {
    const prompt = [
      "Evaluate this Greengo decision problem and its option cards.",
      "Green = Go (recommended/viable), Red = Cut it (reject/unfavorable).",
      "For pick_one mode, pick the strongest winningOptionId as green and mark others red.",
      "Suggest 2-4 crisp supporting or denouncing cases for user approval (using exact optionId values).",
      "Return strict JSON ONLY matching:",
      '{ "overallVerdict": "green"|"red", "winningOptionId": string|null, "explanation": string, "optionEvaluations": [{"optionId": string, "color": "green"|"red", "summary": string}], "suggestedCases": [{"optionId": string, "side": "support"|"denounce", "text": string, "rationale": string}] }',
      "",
      JSON.stringify(payload),
    ].join("\n");
    const res = await chatCompletion([{ role: "user", content: prompt }], {
      system:
        "You are Greengo, a crisp decision analyst. Return strictly valid JSON with no markdown or extra text.",
      task: "greengo",
      cacheKey: JSON.stringify(payload),
    });
    raw = parseJsonPayload<GreengoAnalysisPayload>(res.text);
  } else {
    const res = await postAppsEndpoint<{ analysis: GreengoAnalysisPayload }>(
      "/api/apps/greengo/analyze",
      payload
    );
    raw = res.analysis ?? {};
  }

  const ts = now();
  const optionIds = new Set(problem.options.map((o) => o.id));
  const evalMap = new Map<string, { color: GreengoColor; summary: string }>();
  for (const ev of Array.isArray(raw.optionEvaluations) ? raw.optionEvaluations : []) {
    if (!ev || typeof ev.optionId !== "string" || !optionIds.has(ev.optionId)) continue;
    const color: GreengoColor = ev.color === "green" ? "green" : ev.color === "red" ? "red" : "neutral";
    evalMap.set(ev.optionId, {
      color,
      summary: typeof ev.summary === "string" ? ev.summary.trim() : "",
    });
  }

  const winningOptionId =
    typeof raw.winningOptionId === "string" && optionIds.has(raw.winningOptionId)
      ? raw.winningOptionId
      : null;

  const updatedOptions = problem.options.map((opt) => {
    const ev = evalMap.get(opt.id);
    if (!ev) return opt;
    return {
      ...opt,
      color: ev.color,
      aiSummary: ev.summary || opt.aiSummary || null,
      updatedAt: ts,
    };
  });

  const existingSuggestionKeys = new Set(
    problem.pendingSuggestions.map((s) => `${s.optionId}:${s.side}:${s.text.toLowerCase()}`)
  );
  const existingCaseKeys = new Set(
    problem.options.flatMap((o) => o.cases.map((c) => `${o.id}:${c.side}:${c.text.toLowerCase()}`))
  );

  const newSuggestions: GreengoAiSuggestion[] = [];
  for (const item of Array.isArray(raw.suggestedCases) ? raw.suggestedCases : []) {
    if (!item || typeof item.text !== "string") continue;
    const text = item.text.trim();
    if (!text) continue;
    const optId =
      typeof item.optionId === "string" && optionIds.has(item.optionId)
        ? item.optionId
        : focusOptionId && optionIds.has(focusOptionId)
          ? focusOptionId
          : problem.options[0].id;
    const side: GreengoCaseSide = item.side === "denounce" ? "denounce" : "support";
    const key = `${optId}:${side}:${text.toLowerCase()}`;
    if (existingSuggestionKeys.has(key) || existingCaseKeys.has(key)) continue;
    existingSuggestionKeys.add(key);
    newSuggestions.push({
      id: newId(),
      optionId: optId,
      side,
      text,
      rationale: typeof item.rationale === "string" ? item.rationale.trim() : undefined,
      createdAt: ts,
    });
  }

  const verdictColor: GreengoColor =
    raw.overallVerdict === "green"
      ? "green"
      : raw.overallVerdict === "red"
        ? "red"
        : updatedOptions.some((o) => o.color === "green")
          ? "green"
          : "red";

  const updated: GreengoProblem = {
    ...problem,
    options: updatedOptions,
    pendingSuggestions: [...problem.pendingSuggestions, ...newSuggestions],
    verdictColor,
    verdictOptionId: winningOptionId ?? updatedOptions.find((o) => o.color === "green")?.id ?? null,
    verdictExplanation: typeof raw.explanation === "string" ? raw.explanation.trim() : problem.verdictExplanation,
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.greengoProblems.put(updated);
  emitAppsUpdated();
  return updated;
}

// ---------------------------------------------------------------------------
// 2. Sus-app
// ---------------------------------------------------------------------------

export function susScoreBandFromScore(score: number): SusScoreBand {
  if (score >= 70) return "red_flag";
  if (score >= 45) return "caution";
  if (score >= 25) return "neutral";
  return "clear";
}

export function susScoreBandLabel(band: SusScoreBand | null, score: number | null): string {
  if (score === null || band === null) return "Unscored";
  if (band === "red_flag") return "Definite red flag";
  if (band === "caution") return "Notable concern";
  if (band === "neutral") return "Mixed / borderline";
  return "Not so sus (blue)";
}

export async function listSusCases(): Promise<SusCase[]> {
  await ensureAccountDbReady();
  const rows = await accountDb.susCases.toArray();
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getSusCase(id: string): Promise<SusCase | undefined> {
  await ensureAccountDbReady();
  return accountDb.susCases.get(id);
}

export async function createSusCase(input: {
  subject: string;
  subjectType?: SusSubjectType;
  claim: string;
}): Promise<SusCase> {
  await ensureAccountDbReady();
  const subject = input.subject.trim();
  const claim = input.claim.trim();
  if (!subject) throw new Error("Subject cannot be empty.");
  if (!claim) throw new Error("Case claim cannot be empty.");
  const ts = now();
  const susCase: SusCase = {
    id: newId(),
    subject,
    subjectType: input.subjectType ?? "situation",
    claim,
    arguments: [],
    pendingSuggestions: [],
    susScore: null,
    scoreBand: null,
    reasoning: null,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.susCases.put(susCase);
  emitAppsUpdated();
  return susCase;
}

export async function updateSusCase(
  id: string,
  patch: Partial<Pick<SusCase, "subject" | "subjectType" | "claim">>
): Promise<SusCase | undefined> {
  await ensureAccountDbReady();
  const existing = await accountDb.susCases.get(id);
  if (!existing) return undefined;
  const updated: SusCase = {
    ...existing,
    ...patch,
    subject: patch.subject !== undefined ? patch.subject.trim() || existing.subject : existing.subject,
    claim: patch.claim !== undefined ? patch.claim.trim() || existing.claim : existing.claim,
    updatedAt: now(),
    syncStatus: "pending",
  };
  await accountDb.susCases.put(updated);
  emitAppsUpdated();
  return updated;
}

export async function deleteSusCase(id: string): Promise<SusCase | undefined> {
  await ensureAccountDbReady();
  const existing = await accountDb.susCases.get(id);
  if (!existing) return undefined;
  await accountDb.susCases.delete(id);
  emitAppsUpdated();
  return existing;
}

export async function restoreSusCase(snapshot: SusCase): Promise<SusCase> {
  await ensureAccountDbReady();
  const restored: SusCase = {
    ...snapshot,
    updatedAt: now(),
    syncStatus: "pending",
  };
  await accountDb.susCases.put(restored);
  emitAppsUpdated();
  return restored;
}

export async function addSusArgument(
  caseId: string,
  input: { side: SusArgumentSide; text: string; source?: "user" | "ai_approved" }
): Promise<{ susCase: SusCase; item: SusArgumentItem }> {
  await ensureAccountDbReady();
  const susCase = await accountDb.susCases.get(caseId);
  if (!susCase) throw new Error("Sus-app case not found.");
  const text = input.text.trim();
  if (!text) throw new Error("Argument text cannot be empty.");
  const ts = now();
  const item: SusArgumentItem = {
    id: newId(),
    side: input.side,
    text,
    source: input.source ?? "user",
    createdAt: ts,
  };
  const updated: SusCase = {
    ...susCase,
    arguments: [...susCase.arguments, item],
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.susCases.put(updated);
  emitAppsUpdated();
  return { susCase: updated, item };
}

export async function removeSusArgument(caseId: string, argId: string): Promise<SusCase | undefined> {
  await ensureAccountDbReady();
  const susCase = await accountDb.susCases.get(caseId);
  if (!susCase) return undefined;
  const updated: SusCase = {
    ...susCase,
    arguments: susCase.arguments.filter((a) => a.id !== argId),
    updatedAt: now(),
    syncStatus: "pending",
  };
  await accountDb.susCases.put(updated);
  emitAppsUpdated();
  return updated;
}

export async function approveSusSuggestion(caseId: string, suggestionId: string): Promise<SusCase | undefined> {
  await ensureAccountDbReady();
  const susCase = await accountDb.susCases.get(caseId);
  if (!susCase) return undefined;
  const suggestion = susCase.pendingSuggestions.find((s) => s.id === suggestionId);
  if (!suggestion) return susCase;
  const ts = now();
  const item: SusArgumentItem = {
    id: newId(),
    side: suggestion.side,
    text: suggestion.text,
    source: "ai_approved",
    createdAt: ts,
  };
  const updated: SusCase = {
    ...susCase,
    arguments: [...susCase.arguments, item],
    pendingSuggestions: susCase.pendingSuggestions.filter((s) => s.id !== suggestionId),
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.susCases.put(updated);
  emitAppsUpdated();
  return updated;
}

export async function dismissSusSuggestion(caseId: string, suggestionId: string): Promise<SusCase | undefined> {
  await ensureAccountDbReady();
  const susCase = await accountDb.susCases.get(caseId);
  if (!susCase) return undefined;
  const updated: SusCase = {
    ...susCase,
    pendingSuggestions: susCase.pendingSuggestions.filter((s) => s.id !== suggestionId),
    updatedAt: now(),
    syncStatus: "pending",
  };
  await accountDb.susCases.put(updated);
  emitAppsUpdated();
  return updated;
}

interface SusAnalysisPayload {
  susScore?: number;
  reasoning?: string;
  suggestedArguments?: Array<{
    side?: string;
    text?: string;
    rationale?: string;
  }>;
}

export async function analyzeSusCase(caseId: string): Promise<SusCase> {
  await ensureAccountDbReady();
  const susCase = await accountDb.susCases.get(caseId);
  if (!susCase) throw new Error("Sus-app case not found.");
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new Error("You are offline. Connect to the internet to run Sus-app AI analysis.");
  }

  const payload = {
    subject: susCase.subject,
    subjectType: susCase.subjectType,
    claim: susCase.claim,
    supportingArguments: susCase.arguments.filter((a) => a.side === "support").map((a) => a.text),
    nonSupportingArguments: susCase.arguments.filter((a) => a.side === "non_support").map((a) => a.text),
  };

  let raw: SusAnalysisPayload;
  if (await hasConfiguredByokKey()) {
    const prompt = [
      "Evaluate how suspicious ('sus') this person, product, or situation is based on the claim and arguments.",
      "Return susScore from 0 to 100 where 100 = definite red flag (deep red) and 0 = not sus / clear (cool blue).",
      "Also suggest 2-4 additional supporting ('support') or mitigating ('non_support') arguments for user approval.",
      "Return strict JSON ONLY matching:",
      '{ "susScore": number, "reasoning": string, "suggestedArguments": [{"side": "support"|"non_support", "text": string, "rationale": string}] }',
      "",
      JSON.stringify(payload),
    ].join("\n");
    const res = await chatCompletion([{ role: "user", content: prompt }], {
      system:
        "You are Sus-app, a level-headed skepticism analyst. Weigh red flags fairly against mitigating evidence. Output strictly valid JSON with no markdown.",
      task: "sus",
      cacheKey: JSON.stringify(payload),
    });
    raw = parseJsonPayload<SusAnalysisPayload>(res.text);
  } else {
    const res = await postAppsEndpoint<{ analysis: SusAnalysisPayload }>("/api/apps/sus/analyze", payload);
    raw = res.analysis ?? {};
  }

  const ts = now();
  const rawScore = Number(raw.susScore);
  const clampedScore = Number.isFinite(rawScore)
    ? Math.max(0, Math.min(100, Math.round(rawScore)))
    : susCase.susScore ?? 50;

  const existingKeys = new Set([
    ...susCase.arguments.map((a) => `${a.side}:${a.text.toLowerCase()}`),
    ...susCase.pendingSuggestions.map((s) => `${s.side}:${s.text.toLowerCase()}`),
  ]);

  const addedSuggestions: SusAiSuggestion[] = [];
  for (const item of Array.isArray(raw.suggestedArguments) ? raw.suggestedArguments : []) {
    if (!item || typeof item.text !== "string") continue;
    const text = item.text.trim();
    if (!text) continue;
    const side: SusArgumentSide = item.side === "non_support" ? "non_support" : "support";
    const key = `${side}:${text.toLowerCase()}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    addedSuggestions.push({
      id: newId(),
      side,
      text,
      rationale: typeof item.rationale === "string" ? item.rationale.trim() : undefined,
      createdAt: ts,
    });
  }

  const updated: SusCase = {
    ...susCase,
    susScore: clampedScore,
    scoreBand: susScoreBandFromScore(clampedScore),
    reasoning: typeof raw.reasoning === "string" ? raw.reasoning.trim() : susCase.reasoning,
    pendingSuggestions: [...susCase.pendingSuggestions, ...addedSuggestions],
    updatedAt: ts,
    syncStatus: "pending",
  };
  await accountDb.susCases.put(updated);
  emitAppsUpdated();
  return updated;
}

// ---------------------------------------------------------------------------
// 3. Panga Vocabulary & Dictionary
// ---------------------------------------------------------------------------

interface DefinedWordResult {
  word: string;
  partOfSpeech: string;
  meaning: string;
  examples: string[];
  synonyms: string[];
  source: "offline_lexicon" | "local_cache" | "ai" | "user" | "pack";
  packId?: string;
  packTitle?: string;
  packDomain?: string;
  packVersion?: string;
}

const DICT_INSTALLED_IDS_STORAGE_KEY = "panga_dict_installed_packs_v1";

function hasInstalledDictPacksFast(): boolean {
  try {
    if (typeof window === "undefined" || !window.localStorage) return false;
    const raw = window.localStorage.getItem(DICT_INSTALLED_IDS_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

function parseAiDefinitionText(text: string): {
  word?: string;
  partOfSpeech?: string;
  meaning: string;
  examples: string[];
  synonyms: string[];
} | null {
  try {
    const parsed = parseJsonPayload<{
      word?: unknown;
      partOfSpeech?: unknown;
      meaning?: unknown;
      examples?: unknown[];
      synonyms?: unknown[];
    }>(text);
    const meaning = typeof parsed.meaning === "string" ? parsed.meaning.trim() : "";
    if (!meaning) return null;
    return {
      word: typeof parsed.word === "string" ? parsed.word.trim() : undefined,
      partOfSpeech:
        typeof parsed.partOfSpeech === "string" ? parsed.partOfSpeech.trim() : undefined,
      meaning,
      examples: Array.isArray(parsed.examples)
        ? parsed.examples.map((e) => String(e).trim()).filter(Boolean).slice(0, 1)
        : [],
      synonyms: Array.isArray(parsed.synonyms)
        ? parsed.synonyms.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
        : [],
    };
  } catch {
    return null;
  }
}

async function fetchAiDefinition(word: string, notes?: string): Promise<DefinedWordResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new Error("Offline");
  }
  const payload = { word, context: notes ?? "" };

  if (await hasConfiguredByokKey()) {
    const prompt = [
      `Define "${word}" concisely for a personal vocabulary log.`,
      notes ? `Context / sense note from user: ${notes}` : "",
      "Give one clear meaning, one natural example sentence, and up to four synonyms or related terms (include acronym expansion or modern sense if relevant).",
      "Return strict JSON ONLY matching:",
      '{ "word": string, "partOfSpeech": string, "meaning": string, "examples": [string], "synonyms": [string] }',
    ]
      .filter(Boolean)
      .join("\n");
    const res = await chatCompletion([{ role: "user", content: prompt }], {
      system:
        "You are Panga Dictionary, a crisp lexicographer. Return one meaning, one example, and up to four synonyms as strictly valid JSON with no markdown.",
      task: "define",
      cacheKey: `${word.trim().toLowerCase()}::${(notes ?? "").trim().toLowerCase()}`,
      validate: (text) => parseAiDefinitionText(text) !== null,
    });
    const parsed = parseAiDefinitionText(res.text);
    if (!parsed) {
      throw new IncompleteAiDefinitionError();
    }
    return {
      word: parsed.word || word,
      partOfSpeech: parsed.partOfSpeech || "noun",
      meaning: parsed.meaning,
      examples: parsed.examples,
      synonyms: parsed.synonyms,
      source: "ai",
    };
  }

  let res: {
    definition?: {
      word?: string;
      partOfSpeech?: string;
      meaning?: string;
      examples?: string[];
      synonyms?: string[];
    };
  };
  try {
    res = await postAppsEndpoint<{
      definition?: {
        word?: string;
        partOfSpeech?: string;
        meaning?: string;
        examples?: string[];
        synonyms?: string[];
      };
    }>("/api/apps/vocab/define", payload);
  } catch (err) {
    if (
      (err instanceof AppsEndpointError && err.code === "incomplete_definition") ||
      err instanceof SyntaxError ||
      (err instanceof Error &&
        /unterminated string in json|unexpected end of json|unexpected token.*json|not valid json|incomplete/i.test(
          err.message
        ))
    ) {
      throw new IncompleteAiDefinitionError();
    }
    throw err;
  }

  const raw = res.definition ?? {};
  const meaning = typeof raw.meaning === "string" ? raw.meaning.trim() : "";
  if (!meaning) {
    throw new IncompleteAiDefinitionError();
  }

  return {
    word: (typeof raw.word === "string" && raw.word.trim()) || word,
    partOfSpeech: (typeof raw.partOfSpeech === "string" && raw.partOfSpeech.trim()) || "noun",
    meaning,
    examples: Array.isArray(raw.examples)
      ? raw.examples.map((e) => String(e).trim()).filter(Boolean).slice(0, 1)
      : [],
    synonyms: Array.isArray(raw.synonyms)
      ? raw.synonyms.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
      : [],
    source: "ai",
  };
}

async function cacheDictionaryDefinition(
  wordKey: string,
  def: Omit<DefinedWordResult, "source"> & { source: "offline_lexicon" | "ai" | "user" }
): Promise<void> {
  if (!wordKey) return;
  const entry: DictionaryCacheEntry = {
    wordKey,
    word: def.word,
    partOfSpeech: def.partOfSpeech,
    meaning: def.meaning,
    examples: def.examples,
    synonyms: def.synonyms,
    source: def.source,
    updatedAt: now(),
  };
  await accountDb.dictionaryCache.put(entry);
}

async function readVocabFromWorkspace(workspaceId: string): Promise<VocabEntry[]> {
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    return db.vocabEntries.toArray();
  }
  return (await runInWorkspaceDb(workspaceId, (conn) => conn.vocabEntries.toArray())) ?? [];
}

async function getVocabFromWorkspace(workspaceId: string, id: string): Promise<VocabEntry | undefined> {
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    return db.vocabEntries.get(id);
  }
  return (await runInWorkspaceDb(workspaceId, (conn) => conn.vocabEntries.get(id))) ?? undefined;
}

async function putVocabInWorkspace(workspaceId: string, entry: VocabEntry): Promise<void> {
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    await db.vocabEntries.put(entry);
    return;
  }
  await runInWorkspaceDb(
    workspaceId,
    async (conn) => {
      await conn.vocabEntries.put(entry);
    },
    { mutate: true, ensureExists: true }
  );
}

async function deleteVocabFromWorkspace(workspaceId: string, id: string): Promise<VocabEntry | undefined> {
  if (workspaceId === getActiveWorkspaceId()) {
    if (!db.isOpen()) await db.open();
    const existing = await db.vocabEntries.get(id);
    if (!existing) return undefined;
    await db.vocabEntries.delete(id);
    return existing;
  }
  return (
    (await runInWorkspaceDb(
      workspaceId,
      async (conn) => {
        const existing = await conn.vocabEntries.get(id);
        if (!existing) return undefined;
        await conn.vocabEntries.delete(id);
        return existing;
      },
      { mutate: true }
    )) ?? undefined
  );
}

async function resolveDefinitionLocally(
  word: string,
  workspaceId = getActiveWorkspaceId(),
  options?: { domain?: string }
): Promise<DefinedWordResult | null> {
  const key = normalizeDictWord(word);
  if (!key) return null;

  const domainFilter =
    options?.domain && options.domain !== "all" ? options.domain : undefined;

  if (domainFilter && hasInstalledDictPacksFast()) {
    const { lookupExactInPacks } = await import("../dict/PangaDictDB");
    const packHit = await lookupExactInPacks(word, {
      domain: domainFilter as import("../dict/packTypes").DictDomain,
    });
    if (packHit) {
      return {
        word: packHit.word,
        partOfSpeech: packHit.partOfSpeech,
        meaning: packHit.meaning,
        examples: packHit.examples,
        synonyms: packHit.synonyms,
        source: "pack",
        packId: packHit.packId,
        packTitle: packHit.packTitle,
        packDomain: packHit.packDomain,
        packVersion: packHit.packVersion,
      };
    }
    return null;
  }

  const cached = await accountDb.dictionaryCache.get(key);
  if (cached && cached.meaning) {
    return {
      word: cached.word || word,
      partOfSpeech: cached.partOfSpeech,
      meaning: cached.meaning,
      examples: cached.examples ?? [],
      synonyms: cached.synonyms ?? [],
      source: cached.source === "user" ? "user" : "local_cache",
    };
  }

  const savedMatches =
    workspaceId === getActiveWorkspaceId()
      ? await (async () => {
          if (!db.isOpen()) await db.open();
          return db.vocabEntries.where("normalizedWord").equals(key).toArray();
        })()
      : (await runInWorkspaceDb(workspaceId, (conn) =>
          conn.vocabEntries.where("normalizedWord").equals(key).toArray()
        )) ?? [];
  const readySaved = savedMatches
    .filter((v) => v.definitionStatus === "ready" && v.meaning.trim())
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (readySaved) {
    return {
      word: readySaved.word || word,
      partOfSpeech: readySaved.partOfSpeech,
      meaning: readySaved.meaning,
      examples: readySaved.examples ?? [],
      synonyms: readySaved.synonyms ?? [],
      source: readySaved.source === "user" ? "user" : "local_cache",
    };
  }

  const offline = lookupOfflineLexicon(key);
  if (offline) {
    await cacheDictionaryDefinition(key, {
      word: offline.word,
      partOfSpeech: offline.partOfSpeech,
      meaning: offline.meaning,
      examples: offline.examples,
      synonyms: offline.synonyms,
      source: "offline_lexicon",
    });
    return {
      word: offline.word,
      partOfSpeech: offline.partOfSpeech,
      meaning: offline.meaning,
      examples: offline.examples,
      synonyms: offline.synonyms,
      source: "offline_lexicon",
    };
  }

  if (hasInstalledDictPacksFast()) {
    const { lookupExactInPacks } = await import("../dict/PangaDictDB");
    const packHit = await lookupExactInPacks(word);
    if (packHit) {
      return {
        word: packHit.word,
        partOfSpeech: packHit.partOfSpeech,
        meaning: packHit.meaning,
        examples: packHit.examples,
        synonyms: packHit.synonyms,
        source: "pack",
        packId: packHit.packId,
        packTitle: packHit.packTitle,
        packDomain: packHit.packDomain,
        packVersion: packHit.packVersion,
      };
    }
  }
  return null;
}

export async function listVocabEntries(workspaceId?: string): Promise<VocabEntry[]> {
  await migrateLegacyAccountVocabToMain();
  const targetWsId = workspaceId?.trim() || getActiveWorkspaceId();
  const rows = await readVocabFromWorkspace(targetWsId);
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getVocabEntry(
  id: string,
  workspaceId?: string
): Promise<VocabEntry | undefined> {
  await migrateLegacyAccountVocabToMain();
  const targetWsId = workspaceId?.trim() || getActiveWorkspaceId();
  return getVocabFromWorkspace(targetWsId, id);
}

export async function saveVocabWord(input: {
  word: string;
  notes?: string;
  learnedDate?: string;
  meaning?: string;
  partOfSpeech?: string;
  examples?: string[];
  synonyms?: string[];
  forceAi?: boolean;
  workspaceId?: string;
}): Promise<VocabEntry> {
  await migrateLegacyAccountVocabToMain();
  const targetWsId = input.workspaceId?.trim() || getActiveWorkspaceId();
  const cleanWord = input.word.trim();
  if (!cleanWord) throw new Error("Word cannot be empty.");
  const normalizedWord = normalizeDictWord(cleanWord) || cleanWord.toLowerCase();
  const ts = now();
  const learnedDate = input.learnedDate?.trim() || todayDateKey(ts);

  const customMeaning = input.meaning?.trim();
  if (customMeaning) {
    const cleanPos = input.partOfSpeech?.trim() || "term";
    const examples = Array.isArray(input.examples)
      ? input.examples.map((e) => e.trim()).filter(Boolean).slice(0, 3)
      : [];
    const synonyms = Array.isArray(input.synonyms)
      ? input.synonyms.map((s) => s.trim()).filter(Boolean).slice(0, 8)
      : [];

    const customEntry: VocabEntry = {
      id: newId(),
      word: cleanWord,
      normalizedWord,
      partOfSpeech: cleanPos,
      meaning: customMeaning,
      examples,
      synonyms,
      notes: input.notes?.trim() || "",
      source: "user",
      definitionStatus: "ready",
      learnedDate,
      createdAt: ts,
      updatedAt: ts,
      syncStatus: "pending",
    };
    await putVocabInWorkspace(targetWsId, customEntry);
    await cacheDictionaryDefinition(normalizedWord, {
      word: cleanWord,
      partOfSpeech: cleanPos,
      meaning: customMeaning,
      examples,
      synonyms,
      source: "user",
    });
    if (targetWsId === getActiveWorkspaceId()) {
      emitGlobalItemPrompt({ kind: "vocab", id: customEntry.id, title: customEntry.word });
    }
    emitAppsUpdated();
    return customEntry;
  }

  if (!input.forceAi) {
    const localDef = await resolveDefinitionLocally(cleanWord, targetWsId);
    if (localDef) {
      const entry: VocabEntry = {
        id: newId(),
        word: cleanWord,
        normalizedWord,
        partOfSpeech: localDef.partOfSpeech,
        meaning: localDef.meaning,
        examples: localDef.examples,
        synonyms: localDef.synonyms,
        notes: input.notes?.trim() || "",
        source: localDef.source === "pack" ? "offline_lexicon" : localDef.source,
        definitionStatus: "ready",
        learnedDate,
        createdAt: ts,
        updatedAt: ts,
        syncStatus: "pending",
      };
      await putVocabInWorkspace(targetWsId, entry);
      if (targetWsId === getActiveWorkspaceId()) {
        emitGlobalItemPrompt({ kind: "vocab", id: entry.id, title: entry.word });
      }
      emitAppsUpdated();
      return entry;
    }
  }

  // Create immediately as pending, then try AI definition and cache locally.
  const pendingEntry: VocabEntry = {
    id: newId(),
    word: cleanWord,
    normalizedWord,
    partOfSpeech: input.partOfSpeech?.trim() || "",
    meaning: "Pending definition — will auto-fill when online with AI, or click Edit to write your own.",
    examples: [],
    synonyms: [],
    notes: input.notes?.trim() || "",
    source: "pending",
    definitionStatus: "pending",
    learnedDate,
    createdAt: ts,
    updatedAt: ts,
    syncStatus: "pending",
  };
  await putVocabInWorkspace(targetWsId, pendingEntry);
  if (targetWsId === getActiveWorkspaceId()) {
    emitGlobalItemPrompt({ kind: "vocab", id: pendingEntry.id, title: pendingEntry.word });
  }
  emitAppsUpdated();

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return pendingEntry;
  }

  try {
    const aiDef = await fetchAiDefinition(cleanWord, input.notes);
    await cacheDictionaryDefinition(normalizedWord, {
      word: cleanWord,
      partOfSpeech: aiDef.partOfSpeech,
      meaning: aiDef.meaning,
      examples: aiDef.examples,
      synonyms: aiDef.synonyms,
      source: "ai",
    });
    const completed: VocabEntry = {
      ...pendingEntry,
      partOfSpeech: aiDef.partOfSpeech,
      meaning: aiDef.meaning,
      examples: aiDef.examples,
      synonyms: aiDef.synonyms,
      source: "ai",
      definitionStatus: "ready",
      updatedAt: now(),
      syncStatus: "pending",
    };
    await putVocabInWorkspace(targetWsId, completed);
    emitAppsUpdated();
    return completed;
  } catch {
    // Keep pendingEntry so offline / missing key still saves the word cleanly
    return pendingEntry;
  }
}

export async function retryVocabDefinition(
  id: string,
  options?: { forceAi?: boolean; context?: string; workspaceId?: string }
): Promise<VocabEntry> {
  await migrateLegacyAccountVocabToMain();
  const targetWsId = options?.workspaceId?.trim() || getActiveWorkspaceId();
  const entry = await getVocabFromWorkspace(targetWsId, id);
  if (!entry) throw new Error("Vocabulary entry not found.");

  if (!options?.forceAi) {
    const localDef = await resolveDefinitionLocally(entry.word, targetWsId);
    if (localDef) {
      const updated: VocabEntry = {
        ...entry,
        partOfSpeech: localDef.partOfSpeech,
        meaning: localDef.meaning,
        examples: localDef.examples,
        synonyms: localDef.synonyms,
        source: localDef.source === "pack" ? "offline_lexicon" : localDef.source,
        definitionStatus: "ready",
        updatedAt: now(),
        syncStatus: "pending",
      };
      await putVocabInWorkspace(targetWsId, updated);
      emitAppsUpdated();
      return updated;
    }
  }

  const aiDef = await fetchAiDefinition(entry.word, options?.context ?? entry.notes);
  await cacheDictionaryDefinition(entry.normalizedWord, {
    word: entry.word,
    partOfSpeech: aiDef.partOfSpeech,
    meaning: aiDef.meaning,
    examples: aiDef.examples,
    synonyms: aiDef.synonyms,
    source: "ai",
  });
  const updated: VocabEntry = {
    ...entry,
    partOfSpeech: aiDef.partOfSpeech,
    meaning: aiDef.meaning,
    examples: aiDef.examples,
    synonyms: aiDef.synonyms,
    notes: options?.context !== undefined ? options.context.trim() : entry.notes,
    source: "ai",
    definitionStatus: "ready",
    updatedAt: now(),
    syncStatus: "pending",
  };
  await putVocabInWorkspace(targetWsId, updated);
  emitAppsUpdated();
  return updated;
}

export async function syncPendingVocabMeaningsWithState(
  workspaceId?: string,
  failedWordKeys: Set<string> = new Set()
): Promise<{ updatedCount: number; stoppedOnFatal: boolean }> {
  await migrateLegacyAccountVocabToMain();
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { updatedCount: 0, stoppedOnFatal: true };
  }
  const targetWsId = workspaceId?.trim() || getActiveWorkspaceId();
  const allRows = await readVocabFromWorkspace(targetWsId);
  const rows = allRows.filter((v) => v.definitionStatus === "pending");
  const attemptedIds = new Set<string>();
  let updatedCount = 0;
  let stoppedOnFatal = false;

  for (const row of rows) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      stoppedOnFatal = true;
      break;
    }
    if (attemptedIds.has(row.id)) continue;
    attemptedIds.add(row.id);

    const wordKey = `${row.word.trim().toLowerCase()}::${(row.notes ?? "").trim().toLowerCase()}`;
    if (failedWordKeys.has(wordKey)) continue;

    try {
      const updated = await retryVocabDefinition(row.id, { workspaceId: targetWsId });
      if (updated.definitionStatus === "ready") updatedCount++;
    } catch (err) {
      if (err instanceof IncompleteAiDefinitionError) {
        failedWordKeys.add(wordKey);
        continue;
      }
      // Stop on offline, rate limit, missing key, missing model, or network/server errors
      stoppedOnFatal = true;
      break;
    }
  }
  return { updatedCount, stoppedOnFatal };
}

export async function syncPendingVocabMeanings(workspaceId?: string): Promise<number> {
  const { updatedCount } = await syncPendingVocabMeaningsWithState(workspaceId);
  return updatedCount;
}

export async function updateVocabEntry(
  id: string,
  patch: Partial<
    Pick<
      VocabEntry,
      "word" | "notes" | "meaning" | "partOfSpeech" | "examples" | "synonyms" | "learnedDate"
    >
  >,
  workspaceId?: string
): Promise<VocabEntry | undefined> {
  await migrateLegacyAccountVocabToMain();
  const targetWsId = workspaceId?.trim() || getActiveWorkspaceId();
  const existing = await getVocabFromWorkspace(targetWsId, id);
  if (!existing) return undefined;

  const nextWord = patch.word !== undefined ? patch.word.trim() || existing.word : existing.word;
  const nextNormalized = normalizeDictWord(nextWord) || nextWord.toLowerCase();
  const nextMeaning = patch.meaning !== undefined ? patch.meaning.trim() : existing.meaning;
  const nextPos = patch.partOfSpeech !== undefined ? patch.partOfSpeech.trim() : existing.partOfSpeech;
  const nextExamples =
    patch.examples !== undefined
      ? patch.examples.map((e) => e.trim()).filter(Boolean).slice(0, 5)
      : existing.examples;
  const nextSynonyms =
    patch.synonyms !== undefined
      ? patch.synonyms.map((s) => s.trim()).filter(Boolean).slice(0, 10)
      : existing.synonyms;
  const nextNotes = patch.notes !== undefined ? patch.notes.trim() : existing.notes;
  const nextDate = patch.learnedDate !== undefined ? patch.learnedDate.trim() || existing.learnedDate : existing.learnedDate;

  const meaningChanged = patch.meaning !== undefined && nextMeaning !== existing.meaning;
  const editedReady = Boolean(nextMeaning && (meaningChanged || patch.partOfSpeech !== undefined || patch.examples !== undefined || patch.synonyms !== undefined));
  const nextStatus = nextMeaning ? "ready" : existing.definitionStatus;
  const nextSource: VocabEntry["source"] =
    meaningChanged || (existing.definitionStatus === "pending" && Boolean(nextMeaning))
      ? "user"
      : existing.source;

  const updated: VocabEntry = {
    ...existing,
    word: nextWord,
    normalizedWord: nextNormalized,
    partOfSpeech: nextPos,
    meaning: nextMeaning || existing.meaning,
    examples: nextExamples,
    synonyms: nextSynonyms,
    notes: nextNotes,
    learnedDate: nextDate,
    definitionStatus: nextStatus,
    source: nextSource,
    updatedAt: now(),
    syncStatus: "pending",
  };
  await putVocabInWorkspace(targetWsId, updated);

  if (updated.definitionStatus === "ready" && updated.meaning.trim() && (editedReady || patch.word !== undefined)) {
    const cacheSource: DictionaryCacheEntry["source"] =
      updated.source === "offline_lexicon"
        ? "offline_lexicon"
        : updated.source === "ai"
          ? "ai"
          : "user";
    await cacheDictionaryDefinition(updated.normalizedWord, {
      word: updated.word,
      partOfSpeech: updated.partOfSpeech || "term",
      meaning: updated.meaning,
      examples: updated.examples,
      synonyms: updated.synonyms,
      source: cacheSource,
    });
  }

  emitAppsUpdated();
  return updated;
}

export async function deleteVocabEntry(
  id: string,
  workspaceId?: string
): Promise<VocabEntry | undefined> {
  await migrateLegacyAccountVocabToMain();
  const targetWsId = workspaceId?.trim() || getActiveWorkspaceId();
  const deleted = await deleteVocabFromWorkspace(targetWsId, id);
  if (!deleted) return undefined;
  emitAppsUpdated();
  return deleted;
}

export async function restoreVocabEntry(
  snapshot: VocabEntry,
  workspaceId?: string
): Promise<VocabEntry> {
  await migrateLegacyAccountVocabToMain();
  const targetWsId = workspaceId?.trim() || getActiveWorkspaceId();
  const restored: VocabEntry = {
    ...snapshot,
    updatedAt: now(),
    syncStatus: "pending",
  };
  await putVocabInWorkspace(targetWsId, restored);
  emitAppsUpdated();
  return restored;
}

export interface DictionaryLookupResult {
  word: string;
  wordKey: string;
  partOfSpeech: string;
  meaning: string;
  examples: string[];
  synonyms: string[];
  source: "offline_lexicon" | "local_cache" | "ai" | "user" | "pack";
  packId?: string;
  packTitle?: string;
  packDomain?: string;
  packVersion?: string;
}

export async function lookupDictionary(
  rawWord: string,
  options?: { allowAi?: boolean; forceAi?: boolean; context?: string; domain?: string }
): Promise<DictionaryLookupResult | null> {
  await ensureAccountDbReady();
  const cleanWord = rawWord.trim();
  const key = normalizeDictWord(cleanWord);
  if (!key) return null;

  if (!options?.forceAi) {
    const localDef = await resolveDefinitionLocally(cleanWord, getActiveWorkspaceId(), {
      domain: options?.domain,
    });
    if (localDef) {
      return {
        word: localDef.word,
        wordKey: key,
        partOfSpeech: localDef.partOfSpeech,
        meaning: localDef.meaning,
        examples: localDef.examples,
        synonyms: localDef.synonyms,
        source: localDef.source,
        ...(localDef.packId ? { packId: localDef.packId } : {}),
        ...(localDef.packTitle ? { packTitle: localDef.packTitle } : {}),
        ...(localDef.packDomain ? { packDomain: localDef.packDomain } : {}),
        ...(localDef.packVersion ? { packVersion: localDef.packVersion } : {}),
      };
    }
  }

  if (options?.allowAi === false) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    if (options?.forceAi) {
      const localFallback = await resolveDefinitionLocally(cleanWord, getActiveWorkspaceId(), {
        domain: options?.domain,
      });
      if (localFallback) {
        return {
          word: localFallback.word,
          wordKey: key,
          partOfSpeech: localFallback.partOfSpeech,
          meaning: localFallback.meaning,
          examples: localFallback.examples,
          synonyms: localFallback.synonyms,
          source: localFallback.source,
          ...(localFallback.packId ? { packId: localFallback.packId } : {}),
          ...(localFallback.packTitle ? { packTitle: localFallback.packTitle } : {}),
          ...(localFallback.packDomain ? { packDomain: localFallback.packDomain } : {}),
          ...(localFallback.packVersion ? { packVersion: localFallback.packVersion } : {}),
        };
      }
    }
    return null;
  }

  const aiDef = await fetchAiDefinition(cleanWord, options?.context);
  await cacheDictionaryDefinition(key, {
    word: aiDef.word,
    partOfSpeech: aiDef.partOfSpeech,
    meaning: aiDef.meaning,
    examples: aiDef.examples,
    synonyms: aiDef.synonyms,
    source: "ai",
  });
  emitAppsUpdated();
  return {
    word: aiDef.word,
    wordKey: key,
    partOfSpeech: aiDef.partOfSpeech,
    meaning: aiDef.meaning,
    examples: aiDef.examples,
    synonyms: aiDef.synonyms,
    source: "ai",
  };
}

export async function searchDictionary(
  query: string,
  limit = 24,
  options?: { domain?: string }
): Promise<DictionaryLookupResult[]> {
  await migrateLegacyAccountVocabToMain();
  const q = normalizeDictWord(query);
  const domainFilter =
    options?.domain && options.domain !== "all" ? options.domain : undefined;

  if (domainFilter) {
    if (!hasInstalledDictPacksFast()) return [];
    const { searchPrefixInPacks } = await import("../dict/PangaDictDB");
    const packHits = await searchPrefixInPacks(query, limit, {
      domain: domainFilter as import("../dict/packTypes").DictDomain,
    });
    return packHits.map((h) => ({
      word: h.word,
      wordKey: h.wordKey,
      partOfSpeech: h.partOfSpeech,
      meaning: h.meaning,
      examples: h.examples,
      synonyms: h.synonyms,
      source: "pack",
      packId: h.packId,
      packTitle: h.packTitle,
      packDomain: h.packDomain,
      packVersion: h.packVersion,
    }));
  }

  const activeWorkspaces = listActiveWorkspaces();
  const [workspaceTables, cachedRows] = await Promise.all([
    Promise.all(activeWorkspaces.map((w) => readWorkspaceTablesForSearch(w.id))),
    accountDb.dictionaryCache.toArray(),
  ]);
  const vocabRows = workspaceTables.flatMap((t) => t.vocabEntries);
  const byKey = new Map<string, DictionaryLookupResult>();

  const matchesQuery = (word: string, meaning: string, synonyms: string[], notes = "") =>
    !q ||
    word.toLowerCase().includes(q) ||
    normalizeDictWord(word).includes(q) ||
    meaning.toLowerCase().includes(q) ||
    notes.toLowerCase().includes(q) ||
    synonyms.some((s) => s.toLowerCase().includes(q));

  for (const v of vocabRows.sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (v.definitionStatus !== "ready" || !v.meaning.trim()) continue;
    if (!matchesQuery(v.word, v.meaning, v.synonyms ?? [], v.notes ?? "")) continue;
    const key = v.normalizedWord || normalizeDictWord(v.word);
    const dedupeKey = `${key}::${v.meaning.trim().toLowerCase()}`;
    if (!byKey.has(dedupeKey)) {
      byKey.set(dedupeKey, {
        word: v.word,
        wordKey: key,
        partOfSpeech: v.partOfSpeech || "term",
        meaning: v.meaning,
        examples: v.examples ?? [],
        synonyms: v.synonyms ?? [],
        source: v.source === "pending" ? "user" : v.source,
      });
    }
  }

  const existingWordKeys = new Set([...byKey.values()].map((item) => item.wordKey));

  for (const c of cachedRows) {
    if (!matchesQuery(c.word, c.meaning, c.synonyms ?? [])) continue;
    if (existingWordKeys.has(c.wordKey)) continue;
    existingWordKeys.add(c.wordKey);
    byKey.set(c.wordKey, {
      word: c.word,
      wordKey: c.wordKey,
      partOfSpeech: c.partOfSpeech,
      meaning: c.meaning,
      examples: c.examples ?? [],
      synonyms: c.synonyms ?? [],
      source: c.source === "user" ? "user" : c.source === "ai" ? "local_cache" : "offline_lexicon",
    });
  }

  for (const lex of searchOfflineLexicon(query, limit)) {
    const key = lex.word.toLowerCase();
    if (existingWordKeys.has(key)) continue;
    existingWordKeys.add(key);
    byKey.set(key, {
      word: lex.word,
      wordKey: key,
      partOfSpeech: lex.partOfSpeech,
      meaning: lex.meaning,
      examples: lex.examples,
      synonyms: lex.synonyms,
      source: "offline_lexicon",
    });
  }

  if (hasInstalledDictPacksFast()) {
    const { searchPrefixInPacks } = await import("../dict/PangaDictDB");
    const packHits = await searchPrefixInPacks(query, limit);
    for (const hit of packHits) {
      if (existingWordKeys.has(hit.wordKey)) continue;
      existingWordKeys.add(hit.wordKey);
      byKey.set(`pack:${hit.packId}:${hit.wordKey}`, {
        word: hit.word,
        wordKey: hit.wordKey,
        partOfSpeech: hit.partOfSpeech,
        meaning: hit.meaning,
        examples: hit.examples,
        synonyms: hit.synonyms,
        source: "pack",
        packId: hit.packId,
        packTitle: hit.packTitle,
        packDomain: hit.packDomain,
        packVersion: hit.packVersion,
      });
    }
  }

  return [...byKey.values()]
    .sort((a, b) => {
      if (!q) return a.word.localeCompare(b.word);
      const aNorm = normalizeDictWord(a.word);
      const bNorm = normalizeDictWord(b.word);
      const aExact = aNorm === q ? 0 : aNorm.startsWith(q) ? 1 : 2;
      const bExact = bNorm === q ? 0 : bNorm.startsWith(q) ? 1 : 2;
      return aExact - bExact || a.word.localeCompare(b.word);
    })
    .slice(0, limit);
}

export function getOfflineLexiconSize(): number {
  return OFFLINE_LEXICON.length;
}

// ---------------------------------------------------------------------------
// 4. Offended
// ---------------------------------------------------------------------------

export async function listOffendedEntries(): Promise<OffendedEntry[]> {
  await ensureAccountDbReady();
  const rows = await accountDb.offendedEntries.toArray();
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getOffendedEntry(id: string): Promise<OffendedEntry | undefined> {
  await ensureAccountDbReady();
  return accountDb.offendedEntries.get(id);
}

export async function createOffendedEntry(input: {
  person: string;
  relationship?: string;
  whatHappened: string;
  impact?: string;
  severity?: OffendedSeverity;
  status?: OffendedStatus;
  resolutionNotes?: string;
  occurredOn?: string;
}): Promise<OffendedEntry> {
  await ensureAccountDbReady();
  const person = input.person.trim();
  if (!person) throw new Error("Name of the person is required.");
  const whatHappened = input.whatHappened.trim();
  if (!whatHappened) throw new Error("Describe what or how they offended you.");
  const t = now();
  const entry: OffendedEntry = {
    id: newId(),
    person,
    ...(input.relationship?.trim() ? { relationship: input.relationship.trim() } : {}),
    whatHappened,
    ...(input.impact?.trim() ? { impact: input.impact.trim() } : {}),
    severity: input.severity ?? "medium",
    status: input.status ?? "unresolved",
    ...(input.resolutionNotes?.trim() ? { resolutionNotes: input.resolutionNotes.trim() } : {}),
    occurredOn: input.occurredOn?.trim() || todayDateKey(t),
    createdAt: t,
    updatedAt: t,
    syncStatus: "pending",
  };
  await accountDb.offendedEntries.add(entry);
  emitAppsUpdated();
  return entry;
}

export async function updateOffendedEntry(
  id: string,
  patch: Partial<{
    person: string;
    relationship: string;
    whatHappened: string;
    impact: string;
    severity: OffendedSeverity;
    status: OffendedStatus;
    resolutionNotes: string;
    occurredOn: string;
  }>
): Promise<OffendedEntry | undefined> {
  await ensureAccountDbReady();
  const existing = await accountDb.offendedEntries.get(id);
  if (!existing) return undefined;

  const person = patch.person !== undefined ? patch.person.trim() : existing.person;
  if (!person) throw new Error("Name of the person is required.");
  const whatHappened = patch.whatHappened !== undefined ? patch.whatHappened.trim() : existing.whatHappened;
  if (!whatHappened) throw new Error("Describe what or how they offended you.");

  const nextRel =
    patch.relationship !== undefined ? patch.relationship.trim() || undefined : existing.relationship;
  const nextImpact = patch.impact !== undefined ? patch.impact.trim() || undefined : existing.impact;
  const nextResolution =
    patch.resolutionNotes !== undefined
      ? patch.resolutionNotes.trim() || undefined
      : existing.resolutionNotes;

  const updated: OffendedEntry = {
    ...existing,
    person,
    whatHappened,
    ...(nextRel ? { relationship: nextRel } : {}),
    ...(nextImpact ? { impact: nextImpact } : {}),
    ...(nextResolution ? { resolutionNotes: nextResolution } : {}),
    severity: patch.severity ?? existing.severity,
    status: patch.status ?? existing.status,
    occurredOn: patch.occurredOn !== undefined ? patch.occurredOn.trim() || existing.occurredOn : existing.occurredOn,
    updatedAt: now(),
    syncStatus: "pending",
  };
  if (!nextRel) delete updated.relationship;
  if (!nextImpact) delete updated.impact;
  if (!nextResolution) delete updated.resolutionNotes;

  await accountDb.offendedEntries.put(updated);
  emitAppsUpdated();
  return updated;
}

export async function deleteOffendedEntry(id: string): Promise<OffendedEntry | undefined> {
  await ensureAccountDbReady();
  const existing = await accountDb.offendedEntries.get(id);
  if (!existing) return undefined;
  await accountDb.offendedEntries.delete(id);
  emitAppsUpdated();
  return existing;
}

export async function restoreOffendedEntry(snapshot: OffendedEntry): Promise<OffendedEntry> {
  await ensureAccountDbReady();
  const restored: OffendedEntry = {
    ...snapshot,
    updatedAt: now(),
    syncStatus: "pending",
  };
  await accountDb.offendedEntries.put(restored);
  emitAppsUpdated();
  return restored;
}

export async function getPangaAppsDigest() {
  await migrateLegacyAccountVocabToMain();
  const workspaces = listActiveWorkspaces();
  const [greengo, sus, wsVocabGroups, cacheCount, offended] = await Promise.all([
    listGreengoProblems(),
    listSusCases(),
    Promise.all(
      workspaces.map(async (w) => {
        const tables = await readWorkspaceTablesForSearch(w.id);
        const wsName = formatWorkspaceLabel(w, workspaces);
        return tables.vocabEntries.map((v) => ({
          ...v,
          workspaceId: w.id,
          workspaceName: wsName,
        }));
      })
    ),
    accountDb.dictionaryCache.count().catch(() => 0),
    listOffendedEntries(),
  ]);
  const vocab = wsVocabGroups.flat().sort((a, b) => b.createdAt - a.createdAt);
  return {
    greengo: greengo.slice(0, 10).map((g) => ({
      id: g.id,
      statement: g.statement,
      mode: g.mode,
      verdictColor: g.verdictColor,
      optionCount: g.options.length,
    })),
    sus: sus.slice(0, 10).map((s) => ({
      id: s.id,
      subject: s.subject,
      subjectType: s.subjectType,
      susScore: s.susScore,
      scoreBand: s.scoreBand,
    })),
    vocab: vocab.slice(0, 15).map((v) => ({
      id: v.id,
      workspaceId: v.workspaceId,
      workspaceName: v.workspaceName,
      word: v.word,
      meaning: v.meaning,
      learnedDate: v.learnedDate,
      definitionStatus: v.definitionStatus,
    })),
    offended: offended.slice(0, 10).map((o) => ({
      id: o.id,
      person: o.person,
      whatHappened: o.whatHappened,
      severity: o.severity,
      status: o.status,
      occurredOn: o.occurredOn,
    })),
    totals: {
      greengo: greengo.length,
      sus: sus.length,
      vocab: vocab.length,
      offended: offended.length,
      cachedDictionaryWords: cacheCount,
      offlineLexiconWords: OFFLINE_LEXICON.length,
    },
  };
}

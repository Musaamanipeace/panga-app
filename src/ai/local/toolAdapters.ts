// src/ai/local/toolAdapters.ts
// Compact tool selection (<= 8 tools), short system prompt, per-model tool-call
// adapters (Qwen3, LFM2.5, SmolLM2, generic), and strict tool/field validation.

import { TOOL_REGISTRY, type ToolSpec } from "../toolRegistry";
import type { AgentAction, AgentActionType, ReadCall, UiCall } from "../agent";
import type { LocalModelSpec } from "./models";

export const MAX_LOCAL_TOOLS = 8;

export type LocalAdapterKind = "qwen3" | "lfm2" | "smollm2" | "generic";

export interface LocalParsedReply {
  cleanText: string;
  actions: AgentAction[];
  reads: ReadCall[];
  uiCalls: UiCall[];
  invalidIssues: string[];
  hadToolMarkup: boolean;
}

const TOOL_SPEC_BY_NAME = new Map<string, ToolSpec>(TOOL_REGISTRY.map((t) => [t.name, t]));

export function detectModelAdapterKind(model?: Pick<LocalModelSpec, "id" | "repo"> | null): LocalAdapterKind {
  const key = `${model?.id ?? ""} ${model?.repo ?? ""}`.toLowerCase();
  if (key.includes("qwen")) return "qwen3";
  if (key.includes("lfm")) return "lfm2";
  if (key.includes("smollm")) return "smollm2";
  return "generic";
}

function localDateIso(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const TOOL_INTENT_RULES: Array<{ match: RegExp; tools: string[] }> = [
  {
    match: /\b(define|definition|meaning|dictionary|word|vocab|vocabulary|slang|acronym)\b/i,
    tools: ["lookup_dictionary", "save_vocab_word", "search", "navigate"],
  },
  {
    match: /\b(remind|reminder|reminders|alarm|alert|notify)\b/i,
    tools: ["create_reminder", "list_reminders", "update_reminder", "dismiss_reminder", "delete_reminder"],
  },
  {
    match: /\b(note|notes|memo|journal|draft|write down|summary|summarize)\b/i,
    tools: ["create_note", "update_note", "list_notes", "get_note", "delete_note"],
  },
  {
    match: /\b(list|lists|checklist|groceries|grocery|shopping|packing)\b/i,
    tools: ["create_list", "add_list_item", "list_lists", "update_list_item", "delete_list_item"],
  },
  {
    match: /\b(link|links|url|bookmark|website|site|http)\b/i,
    tools: ["create_link", "list_links", "update_link", "delete_link"],
  },
  {
    match: /\b(clip|clips|clipboard|copy|paste)\b/i,
    tools: ["save_clip", "list_clips", "copy_text", "paste_clip_to_item"],
  },
  {
    match: /\b(thought|thoughts|idea|ideas|brainstorm|promote)\b/i,
    tools: ["create_thought", "list_thoughts", "promote_thought_to_task", "update_thought"],
  },
  {
    match: /\b(move|transfer|switch workspace|workspace)\b/i,
    tools: ["move_item_to_workspace", "switch_workspace", "search"],
  },
  {
    match: /\b(first|second|order|reorder|top|priority|move up)\b/i,
    tools: ["reorder_tasks", "update_task", "list_tasks"],
  },
  {
    match: /\b(task|tasks|todo|to-do|subtask|tick|check off|complete|done|due|tomorrow|today|add)\b/i,
    tools: ["create_task", "update_task", "toggle_task", "list_tasks", "reorder_tasks", "delete_task"],
  },
  {
    match: /\b(find|search|where|look for|show)\b/i,
    tools: ["search", "navigate", "open_search"],
  },
  {
    match: /\b(open|go to|navigate|tab|settings|dark|light|theme)\b/i,
    tools: ["navigate", "update_settings", "open_thoughts"],
  },
];

export function selectLocalTools(currentRoute = "/home", userText = ""): ToolSpec[] {
  const chosen: ToolSpec[] = [];
  const seen = new Set<string>();

  const push = (name: string) => {
    if (chosen.length >= MAX_LOCAL_TOOLS || seen.has(name)) return;
    const spec = TOOL_SPEC_BY_NAME.get(name);
    if (!spec) return;
    seen.add(name);
    chosen.push(spec);
  };

  for (const rule of TOOL_INTENT_RULES) {
    if (rule.match.test(userText)) {
      for (const name of rule.tools) push(name);
    }
  }

  // Light route hint if prompt is ambiguous or short.
  const route = currentRoute.toLowerCase();
  if (route.includes("tab=notes")) {
    push("create_note");
    push("list_notes");
  } else if (route.includes("tab=lists")) {
    push("add_list_item");
    push("list_lists");
  } else if (route.includes("tab=reminders")) {
    push("create_reminder");
    push("list_reminders");
  } else if (route.includes("tab=vocabulary")) {
    push("lookup_dictionary");
    push("save_vocab_word");
  }

  // Compact sensible defaults capped strictly at MAX_LOCAL_TOOLS (8).
  for (const fallback of [
    "create_task",
    "create_note",
    "create_reminder",
    "list_tasks",
    "search",
    "navigate",
    "lookup_dictionary",
    "move_item_to_workspace",
  ]) {
    push(fallback);
  }

  return chosen.slice(0, MAX_LOCAL_TOOLS);
}

function compactSchemaLine(spec: ToolSpec): string {
  if (spec.kind === "ACTION") {
    const match = /"data":(\{.*\})/.exec(spec.schema);
    const dataShape = match ? match[1] : "{}";
    return `- ${spec.name} (ACTION): ${spec.description} args=${dataShape}`;
  }
  return `- ${spec.name} (${spec.kind}): ${spec.description}`;
}

export function buildLocalSystemPrompt(opts: {
  model?: Pick<LocalModelSpec, "id" | "repo"> | null;
  activeWorkspaceLabel: string;
  tools: ReadonlyArray<ToolSpec>;
  nowDate?: Date;
}): string {
  const adapter = detectModelAdapterKind(opts.model);
  const today = localDateIso(opts.nowDate);
  const toolLines = opts.tools.slice(0, MAX_LOCAL_TOOLS).map(compactSchemaLine).join("\n");

  const formatHint =
    adapter === "qwen3"
      ? 'Output a call as:\n<tool_call>{"name":"create_task","arguments":{"title":"Call mum","dueDate":"YYYY-MM-DD"}}</tool_call>'
      : adapter === "lfm2"
        ? 'Output a call as:\n<|tool_call_start|>[create_task(title="Call mum", dueDate="YYYY-MM-DD")]<|tool_call_end|>'
        : adapter === "smollm2"
          ? 'Output a call as:\n<tool_call>{"name":"create_task","arguments":{"title":"Call mum","dueDate":"YYYY-MM-DD"}}</tool_call>'
          : 'Output a call as:\nACTION:{"type":"create_task","description":"Add task","data":{"title":"Call mum","dueDate":"YYYY-MM-DD"}}';

  return [
    `You are Panga's offline assistant. Today is ${today}. Default workspace: ${opts.activeWorkspaceLabel}.`,
    `Only propose actions using the listed tools. Never invent definitions; use lookup_dictionary for words.`,
    `Keep replies brief. If unclear, ask one short question.`,
    `Tools (max ${MAX_LOCAL_TOOLS}):`,
    toolLines,
    formatHint,
  ].join("\n");
}

function stripThinkingBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

function extractBalancedJson(text: string, startIndex: number): { json: string; endIndex: number } | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return { json: text.slice(startIndex, i + 1), endIndex: i + 1 };
      }
    }
  }
  return null;
}

interface RawToolCandidate {
  name: string;
  args: Record<string, unknown>;
  description?: string;
  hintKind?: "ACTION" | "READ" | "UI";
}

function parseScalarValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\(['"\\])/g, "$1");
  }
  if (trimmed === "true" || trimmed === "True") return true;
  if (trimmed === "false" || trimmed === "False") return false;
  if (trimmed === "null" || trimmed === "None") return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function splitTopLevelArgs(argText: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let inQuote: string | null = null;
  let escaped = false;

  for (let i = 0; i < argText.length; i += 1) {
    const ch = argText[i];
    if (inQuote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "," && depth === 0) {
      const piece = argText.slice(start, i).trim();
      if (piece) parts.push(piece);
      start = i + 1;
    }
  }
  const tail = argText.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function parsePythonicToolCalls(block: string): RawToolCandidate[] {
  const out: RawToolCandidate[] = [];
  const callRe = /([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^()]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = callRe.exec(block)) !== null) {
    const name = match[1];
    const argsRaw = match[2].trim();
    const args: Record<string, unknown> = {};
    if (argsRaw) {
      for (const pair of splitTopLevelArgs(argsRaw)) {
        const eqIdx = pair.indexOf("=");
        if (eqIdx <= 0) continue;
        const key = pair.slice(0, eqIdx).trim();
        const valRaw = pair.slice(eqIdx + 1).trim();
        if (key) args[key] = parseScalarValue(valRaw);
      }
    }
    out.push({ name, args });
  }
  return out;
}

function candidateFromObject(obj: unknown, hintKind?: "ACTION" | "READ" | "UI"): RawToolCandidate | null {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;

  if (typeof rec.name === "string" && rec.name.trim()) {
    const rawArgs = rec.arguments ?? rec.args ?? rec.parameters ?? rec.data;
    let args: Record<string, unknown> = {};
    if (typeof rawArgs === "string") {
      try {
        const parsed = JSON.parse(rawArgs);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    } else if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
      args = rawArgs as Record<string, unknown>;
    }
    return { name: rec.name.trim(), args, hintKind };
  }

  if (typeof rec.type === "string" && rec.type.trim()) {
    const data =
      rec.data && typeof rec.data === "object" && !Array.isArray(rec.data)
        ? (rec.data as Record<string, unknown>)
        : {};
    return {
      name: rec.type.trim(),
      args: data,
      description: typeof rec.description === "string" ? rec.description : undefined,
      hintKind: hintKind ?? "ACTION",
    };
  }

  if (typeof rec.tool === "string" && rec.tool.trim()) {
    const rest: Record<string, unknown> =
      rec.arguments && typeof rec.arguments === "object" && !Array.isArray(rec.arguments)
        ? (rec.arguments as Record<string, unknown>)
        : { ...rec };
    delete rest.tool;
    delete rest.arguments;
    return { name: rec.tool.trim(), args: rest, hintKind };
  }

  return null;
}

function validateAndConvert(
  candidate: RawToolCandidate,
  allowedToolNames?: ReadonlySet<string>
): { action?: AgentAction; read?: ReadCall; ui?: UiCall; issue?: string } {
  const spec = TOOL_SPEC_BY_NAME.get(candidate.name);
  if (!spec) {
    return { issue: `Unknown tool "${candidate.name}".` };
  }
  if (allowedToolNames && allowedToolNames.size > 0 && !allowedToolNames.has(candidate.name)) {
    return { issue: `Tool "${candidate.name}" is not allowed for this request.` };
  }

  const d = candidate.args ?? {};
  const str = (k: string) => (typeof d[k] === "string" ? (d[k] as string).trim() : "");

  if (spec.kind === "READ") {
    if (spec.name === "search" && !str("query")) {
      return { issue: 'Tool "search" requires a non-empty "query".' };
    }
    if (spec.name === "lookup_dictionary" && !str("word")) {
      return { issue: 'Tool "lookup_dictionary" requires a non-empty "word".' };
    }
    if (spec.name === "get_note" && !str("id")) {
      return { issue: 'Tool "get_note" requires "id".' };
    }
    return { read: { tool: spec.name as ReadCall["tool"], ...d } };
  }

  if (spec.kind === "UI") {
    if (spec.name === "navigate" && !str("tab")) {
      return { issue: 'Tool "navigate" requires "tab".' };
    }
    if (spec.name === "read_aloud" && !str("text")) {
      return { issue: 'Tool "read_aloud" requires "text".' };
    }
    return { ui: { tool: spec.name as UiCall["tool"], ...d } };
  }

  // ACTION validation for key fields so small models never emit broken approval cards.
  switch (spec.name) {
    case "create_task":
      if (!str("title")) return { issue: 'Tool "create_task" requires a non-empty "title".' };
      break;
    case "update_task":
    case "toggle_task":
    case "delete_task":
    case "delete_note":
    case "delete_list":
    case "delete_link":
    case "delete_reminder":
    case "dismiss_reminder":
    case "delete_thought":
      if (!str("id")) return { issue: `Tool "${spec.name}" requires "id".` };
      break;
    case "reorder_tasks":
      if (
        !(Array.isArray(d.orderedIds) && d.orderedIds.length > 0) &&
        !str("taskTitle")
      ) {
        return { issue: 'Tool "reorder_tasks" requires "orderedIds" or "taskTitle".' };
      }
      break;
    case "create_note":
      if (!str("title") && !str("body")) {
        return { issue: 'Tool "create_note" requires "title" or "body".' };
      }
      break;
    case "create_reminder":
      if (!str("message")) {
        return { issue: 'Tool "create_reminder" requires a non-empty "message".' };
      }
      break;
    case "create_link":
      if (!str("url")) return { issue: 'Tool "create_link" requires "url".' };
      break;
    case "create_thought":
      if (!str("text")) return { issue: 'Tool "create_thought" requires "text".' };
      break;
    case "save_clip":
      if (!str("text")) return { issue: 'Tool "save_clip" requires "text".' };
      break;
    case "create_list":
    case "create_task_list":
    case "create_note_folder":
    case "create_link_folder":
    case "create_task_list_folder":
    case "create_reminder_folder":
      if (!str("title")) return { issue: `Tool "${spec.name}" requires "title".` };
      break;
    case "add_list_item":
      if (!str("text") && !str("title")) {
        return { issue: 'Tool "add_list_item" requires "text" or "title".' };
      }
      break;
    case "save_vocab_word":
      if (!str("word")) return { issue: 'Tool "save_vocab_word" requires "word".' };
      break;
    case "move_item_to_workspace":
      if (!str("kind") || !str("id") || (!str("targetWorkspaceId") && !str("targetWorkspaceName"))) {
        return { issue: 'Tool "move_item_to_workspace" requires "kind", "id", and a target workspace.' };
      }
      break;
    default:
      break;
  }

  const description =
    candidate.description?.trim() ||
    defaultActionDescription(spec.name, d);

  return {
    action: {
      type: spec.name as AgentActionType,
      description,
      data: d,
    },
  };
}

function defaultActionDescription(name: string, data: Record<string, unknown>): string {
  const title = typeof data.title === "string" && data.title.trim() ? data.title.trim() : "";
  const message = typeof data.message === "string" && data.message.trim() ? data.message.trim() : "";
  const due = typeof data.dueDate === "string" && data.dueDate.trim() ? ` (due ${data.dueDate.trim()})` : "";
  if (name === "create_task" && title) return `Add task: ${title}${due}`;
  if (name === "create_note" && title) return `Create note: ${title}`;
  if (name === "create_reminder" && message) return `Set reminder: ${message}`;
  return name.replace(/_/g, " ");
}

export function parseLocalModelReply(
  rawText: string,
  model?: Pick<LocalModelSpec, "id" | "repo"> | null,
  allowedToolNames?: ReadonlySet<string>
): LocalParsedReply {
  const adapter = detectModelAdapterKind(model);
  let text = stripThinkingBlocks(rawText ?? "");
  const candidates: RawToolCandidate[] = [];
  const invalidIssues: string[] = [];
  let hadToolMarkup = false;

  // 1. LFM2.5 <|tool_call_start|> ... <|tool_call_end|>
  text = text.replace(/<\|tool_call_start\|>([\s\S]*?)<\|tool_call_end\|>/gi, (_full, inner: string) => {
    hadToolMarkup = true;
    const trimmed = inner.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[{")) {
      try {
        const parsed = JSON.parse(trimmed);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of list) {
          const cand = candidateFromObject(item);
          if (cand) candidates.push(cand);
          else invalidIssues.push("Could not read tool call JSON.");
        }
        return "";
      } catch {
        // Fall through to Pythonic call parsing.
      }
    }
    const calls = parsePythonicToolCalls(trimmed);
    if (calls.length === 0) {
      invalidIssues.push("Could not parse LFM2 tool call format.");
    } else {
      candidates.push(...calls);
    }
    return "";
  });

  // 2. Qwen3 / SmolLM2 <tool_call>...</tool_call>
  text = text.replace(/<tool_call>([\s\S]*?)<\/tool_call>/gi, (_full, inner: string) => {
    hadToolMarkup = true;
    const trimmed = inner.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "").trim();
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of list) {
        const cand = candidateFromObject(item);
        if (cand) candidates.push(cand);
        else invalidIssues.push("Tool call JSON must include a tool name.");
      }
    } catch {
      const calls = parsePythonicToolCalls(trimmed);
      if (calls.length > 0) {
        candidates.push(...calls);
      } else {
        invalidIssues.push("Could not parse JSON inside <tool_call>.");
      }
    }
    return "";
  });

  // 3. Fenced JSON tool calls (common with SmolLM2 / generic models)
  if (adapter === "smollm2" || adapter === "generic" || candidates.length === 0) {
    text = text.replace(/```(?:json)?\s*([\s\S]*?)\s*```/gi, (full, body: string) => {
      const trimmed = body.trim();
      if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return full;
      try {
        const parsed = JSON.parse(trimmed);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        const extracted: RawToolCandidate[] = [];
        for (const item of list) {
          const cand = candidateFromObject(item);
          if (cand) extracted.push(cand);
        }
        if (extracted.length > 0) {
          hadToolMarkup = true;
          candidates.push(...extracted);
          return "";
        }
      } catch {
        return full;
      }
      return full;
    });
  }

  // 4. Panga native ACTION:{...} / READ:{...} / UI:{...}
  const prefixRe = /\b(ACTION|READ|UI)\s*:\s*/g;
  let cleaned = "";
  let cursor = 0;
  let m: RegExpExecArray | null;
  while ((m = prefixRe.exec(text)) !== null) {
    const kind = m[1] as "ACTION" | "READ" | "UI";
    const braceStart = text.indexOf("{", m.index + m[0].length);
    if (braceStart === -1 || text.slice(m.index + m[0].length, braceStart).trim().length > 0) {
      continue;
    }
    const balanced = extractBalancedJson(text, braceStart);
    if (!balanced) continue;
    hadToolMarkup = true;
    cleaned += text.slice(cursor, m.index);
    cursor = balanced.endIndex;
    prefixRe.lastIndex = balanced.endIndex;
    try {
      const parsed = JSON.parse(balanced.json);
      const cand = candidateFromObject(parsed, kind);
      if (cand) candidates.push(cand);
      else invalidIssues.push(`Invalid ${kind} JSON structure.`);
    } catch {
      invalidIssues.push(`Could not parse ${kind} JSON.`);
    }
  }
  cleaned += text.slice(cursor);

  const actions: AgentAction[] = [];
  const reads: ReadCall[] = [];
  const uiCalls: UiCall[] = [];

  for (const cand of candidates) {
    const checked = validateAndConvert(cand, allowedToolNames);
    if (checked.issue) {
      invalidIssues.push(checked.issue);
      continue;
    }
    if (checked.action) actions.push(checked.action);
    else if (checked.read) reads.push(checked.read);
    else if (checked.ui) uiCalls.push(checked.ui);
  }

  return {
    cleanText: cleaned.replace(/\n{3,}/g, "\n\n").trim(),
    actions,
    reads,
    uiCalls,
    invalidIssues,
    hadToolMarkup,
  };
}

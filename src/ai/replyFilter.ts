// src/ai/replyFilter.ts
// Single final filter for BOTH local and online assistant replies (Stage 1).
//
// Guarantees users never see raw tool markup, bare tool JSON, bare Pythonic calls,
// cut-off tool tags, or stray special tokens — while executing every valid tool call
// it recognises, unwrapping {"response": "..."} envelopes, and keeping JSON the user
// explicitly asked for.

import { TOOL_REGISTRY, type ToolSpec } from "./toolRegistry";
import type { AgentAction, AgentActionType, ReadCall, UiCall } from "./agent";

export const UNUSABLE_REPLY_MESSAGE =
  "Sorry, I couldn't turn that into a clear reply. Please try again or phrase it a bit differently.";

export interface ClarifyPrompt {
  question: string;
  options: string[];
}

export interface FilteredAssistantReply {
  cleanText: string;
  actions: AgentAction[];
  reads: ReadCall[];
  uiCalls: UiCall[];
  clarify: ClarifyPrompt | null;
  invalidIssues: string[];
  hadToolMarkup: boolean;
}

export interface FilterReplyOptions {
  allowedToolNames?: ReadonlySet<string>;
  /** True when the user explicitly asked for JSON output/examples. */
  allowJson?: boolean;
  /** Model hint for legacy adapter behavior (kept for signature compatibility). */
  adapterKind?: "qwen3" | "lfm2" | "smollm2" | "generic";
}

const TOOL_SPEC_BY_NAME = new Map<string, ToolSpec>(TOOL_REGISTRY.map((t) => [t.name, t]));

const TEXT_ENVELOPE_KEYS = new Set(["response", "reply", "answer", "message", "text", "output"]);

const TOOL_OBJECT_KEYS = new Set([
  "name",
  "tool",
  "type",
  "function",
  "tool_call",
  "tool_calls",
  "arguments",
  "args",
  "parameters",
  "params",
  "data",
  "action",
]);

// Non-tool special tokens that may appear when decoding with skip_special_tokens=false.
const SPECIAL_TOKEN_RE =
  /<\|(?:im_start|im_end|endoftext|end|eot_id|eom_id|start_header_id|end_header_id|begin_of_text|end_of_text|python_tag|finetune_right_pad_id|pad|bos|eos)\|>(?:assistant\s*\n?|user\s*\n?|system\s*\n?)?|<\/?(?:s|bos|eos|pad)>|<\/?(?:tool_call|think)>|<\|(?:tool_call_start|tool_call_end)\|>/gi;

const STRAY_IM_START_ROLE_RE = /<\|im_start\|>\s*(?:assistant|user|system)\s*/gi;

const ASKED_FOR_JSON_RE =
  /(?:\b(?:in|as|into|to|return|output|give(?:\s+me)?|show(?:\s+me)?|write|format|provide|generate|produce|convert(?:\s+to)?|export(?:\s+as)?|example(?:\s+of)?|print|reply\s+with)\b[\s\w-]{0,24}\bjson\b|\bjson\s+(?:format|output|example|object|array|schema|snippet|structure|payload|body|string|version|representation)\b|^\s*json\b)/i;

const NEGATED_JSON_RE =
  /\b(?:no|not|without|don'?t|do\s+not|stop|avoid|never)\b[\s\w-]{0,24}\bjson\b/i;

/** Returns true only when the user actually asked for JSON in their prompt. */
export function userAskedForJson(userText: string | undefined | null): boolean {
  if (!userText) return false;
  const trimmed = userText.trim();
  if (!trimmed) return false;
  if (NEGATED_JSON_RE.test(trimmed)) return false;
  return ASKED_FOR_JSON_RE.test(trimmed);
}

interface RawToolCandidate {
  name: string;
  args: Record<string, unknown>;
  description?: string;
  hintKind?: "ACTION" | "READ" | "UI";
}

function stripSpecialTokens(text: string): string {
  return text
    .replace(STRAY_IM_START_ROLE_RE, "")
    .replace(SPECIAL_TOKEN_RE, "");
}

function stripThinkingBlocks(text: string): string {
  // Remove complete <think>...</think> blocks first.
  let out = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  // Remove any unclosed/cut-off <think>... tail so internal reasoning never leaks.
  const openIdx = out.search(/<think>/i);
  if (openIdx !== -1) {
    out = out.slice(0, openIdx);
  }
  return out;
}

function extractBalancedJson(
  text: string,
  startIndex: number
): { json: string; endIndex: number } | null {
  const openCh = text[startIndex];
  const closeCh = openCh === "[" ? "]" : "}";
  if (openCh !== "{" && openCh !== "[") return null;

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
    } else if (ch === openCh) {
      depth += 1;
    } else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) {
        return { json: text.slice(startIndex, i + 1), endIndex: i + 1 };
      }
    }
  }
  return null;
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

function findMatchingParen(text: string, openParenIdx: number): number {
  let depth = 0;
  let inQuote: string | null = null;
  let escaped = false;
  for (let i = openParenIdx; i < text.length; i += 1) {
    const ch = text[i];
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
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseSinglePythonicCall(name: string, argsRaw: string): RawToolCandidate {
  const args: Record<string, unknown> = {};
  const trimmed = argsRaw.trim();
  if (trimmed) {
    for (const pair of splitTopLevelArgs(trimmed)) {
      const eqIdx = pair.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = pair.slice(0, eqIdx).trim();
      const valRaw = pair.slice(eqIdx + 1).trim();
      if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) {
        args[key] = parseScalarValue(valRaw);
      }
    }
  }
  return { name, args };
}

function parsePythonicToolCalls(block: string): RawToolCandidate[] {
  const out: RawToolCandidate[] = [];
  const nameRe = /([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = nameRe.exec(block)) !== null) {
    const openIdx = block.indexOf("(", match.index + match[1].length);
    if (openIdx === -1) break;
    const closeIdx = findMatchingParen(block, openIdx);
    if (closeIdx === -1) break;
    out.push(parseSinglePythonicCall(match[1], block.slice(openIdx + 1, closeIdx)));
    nameRe.lastIndex = closeIdx + 1;
  }
  return out;
}

function looksLikeTextEnvelope(obj: unknown): string | null {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length !== 1) return null;
  const key = keys[0].toLowerCase();
  if (!TEXT_ENVELOPE_KEYS.has(key)) return null;
  const val = rec[keys[0]];
  if (typeof val === "string") return val;
  return null;
}

function extractCandidatesFromObject(
  obj: unknown,
  hintKind?: "ACTION" | "READ" | "UI"
): RawToolCandidate[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  const rec = obj as Record<string, unknown>;

  // Wrapper shapes: {"tool_calls": [...]} / {"tool_call": {...}}
  if (Array.isArray(rec.tool_calls)) {
    const nested: RawToolCandidate[] = [];
    for (const item of rec.tool_calls) {
      nested.push(...extractCandidatesFromObject(item, hintKind));
    }
    return nested;
  }
  if (rec.tool_call && typeof rec.tool_call === "object" && !Array.isArray(rec.tool_call)) {
    return extractCandidatesFromObject(rec.tool_call, hintKind);
  }

  // OpenAI shape: {"function": {"name": "...", "arguments": "..." | {...}}}
  if (rec.function && typeof rec.function === "object" && !Array.isArray(rec.function)) {
    return extractCandidatesFromObject(rec.function, hintKind);
  }

  // {"name": "...", "arguments"|"args"|"parameters"|"params"|"data": ...}
  if (typeof rec.name === "string" && rec.name.trim()) {
    const rawArgs = rec.arguments ?? rec.args ?? rec.parameters ?? rec.params ?? rec.data;
    let args: Record<string, unknown> = {};
    if (typeof rawArgs === "string") {
      try {
        const parsed = JSON.parse(rawArgs);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        return [];
      }
    } else if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
      args = rawArgs as Record<string, unknown>;
    }
    return [{ name: rec.name.trim(), args, hintKind }];
  }

  // {"function": "create_task", "parameters"|"arguments"|"args": {...}}
  if (typeof rec.function === "string" && rec.function.trim()) {
    const rawArgs = rec.arguments ?? rec.args ?? rec.parameters ?? rec.params ?? rec.data;
    const args =
      rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
        ? (rawArgs as Record<string, unknown>)
        : {};
    return [{ name: rec.function.trim(), args, hintKind }];
  }

  // Panga ACTION shape: {"type": "...", "description"?: "...", "data": {...}}
  if (typeof rec.type === "string" && rec.type.trim()) {
    const data =
      rec.data && typeof rec.data === "object" && !Array.isArray(rec.data)
        ? (rec.data as Record<string, unknown>)
        : {};
    return [
      {
        name: rec.type.trim(),
        args: data,
        description: typeof rec.description === "string" ? rec.description : undefined,
        hintKind: hintKind ?? "ACTION",
      },
    ];
  }

  // Panga READ/UI shape: {"tool": "...", ...}
  if (typeof rec.tool === "string" && rec.tool.trim()) {
    const rest: Record<string, unknown> =
      rec.arguments && typeof rec.arguments === "object" && !Array.isArray(rec.arguments)
        ? (rec.arguments as Record<string, unknown>)
        : { ...rec };
    delete rest.tool;
    delete rest.arguments;
    return [{ name: rec.tool.trim(), args: rest, hintKind }];
  }

  // Generic action shape: {"action": "...", "data"|"params"|"arguments"|"args": {...}}
  if (typeof rec.action === "string" && rec.action.trim()) {
    const rawArgs = rec.data ?? rec.params ?? rec.arguments ?? rec.args;
    const args =
      rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
        ? (rawArgs as Record<string, unknown>)
        : {};
    return [{ name: rec.action.trim(), args, hintKind }];
  }

  return [];
}

function looksLikeToolObject(obj: unknown, strict = false): boolean {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  const rec = obj as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length === 0) return false;

  if (Array.isArray(rec.tool_calls) || (rec.tool_call && typeof rec.tool_call === "object")) {
    return true;
  }
  if (rec.function && (typeof rec.function === "string" || typeof rec.function === "object")) {
    return true;
  }
  if (typeof rec.tool === "string" && rec.tool.trim()) return true;

  if (typeof rec.name === "string" && rec.name.trim()) {
    if (TOOL_SPEC_BY_NAME.has(rec.name.trim())) return true;
    if ("arguments" in rec || "args" in rec || "parameters" in rec || "params" in rec) {
      return true;
    }
    if (!strict && "data" in rec && rec.data && typeof rec.data === "object") {
      return true;
    }
  }

  if (typeof rec.type === "string" && rec.type.trim()) {
    if (TOOL_SPEC_BY_NAME.has(rec.type.trim())) return true;
    if ("data" in rec && rec.data && typeof rec.data === "object") return true;
  }

  if (typeof rec.action === "string" && rec.action.trim()) {
    if (TOOL_SPEC_BY_NAME.has(rec.action.trim())) return true;
    if ("data" in rec || "params" in rec || "arguments" in rec || "args" in rec) return true;
  }

  if (!strict) {
    const hasOnlyToolKeys = keys.every((k) => TOOL_OBJECT_KEYS.has(k));
    if (hasOnlyToolKeys && keys.length >= 2) return true;
  }

  return false;
}

function isKnownToolPayload(obj: unknown): boolean {
  const list = Array.isArray(obj) ? obj : [obj];
  if (list.length === 0) return false;
  return list.every((item) => {
    const cands = extractCandidatesFromObject(item);
    return cands.length > 0 && cands.every((c) => TOOL_SPEC_BY_NAME.has(c.name));
  });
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
      if (!(Array.isArray(d.orderedIds) && d.orderedIds.length > 0) && !str("taskTitle")) {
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
    case "save_clip":
      if (!str("text")) return { issue: `Tool "${spec.name}" requires "text".` };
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
        return {
          issue: 'Tool "move_item_to_workspace" requires "kind", "id", and a target workspace.',
        };
      }
      break;
    default:
      break;
  }

  const description = candidate.description?.trim() || defaultActionDescription(spec.name, d);
  return {
    action: {
      type: spec.name as AgentActionType,
      description,
      data: d,
    },
  };
}

function stripCutOffDirectiveTail(
  text: string,
  allowJson: boolean,
  recordIssue: (msg: string) => void
): { text: string; stripped: boolean } {
  let out = text;
  let stripped = false;

  // Unclosed <tool_call> or <|tool_call_start|> or <|python_tag|>
  const unclosedTagRe = /<tool_call\b|<\|tool_call_start\|>|<\|python_tag\|>/i;
  const tagIdx = out.search(unclosedTagRe);
  if (tagIdx !== -1) {
    out = out.slice(0, tagIdx);
    stripped = true;
    recordIssue("Incomplete tool call tag was removed.");
  }

  // Unclosed fenced JSON / code block (odd number of ``` delimiters)
  const fenceMatches = [...out.matchAll(/```/g)];
  if (fenceMatches.length % 2 === 1) {
    const openFenceIdx = fenceMatches[fenceMatches.length - 1].index ?? -1;
    if (openFenceIdx !== -1) {
      const rest = out.slice(openFenceIdx);
      const inner = rest.replace(/^```(?:json|python|js|ts|tool_call)?\s*/i, "").trim();
      const looksCode =
        !allowJson ||
        /^\s*(?:[\[{]\s*)?(?:"(?:name|tool|type|function|tool_calls?|action|response)"|\[?\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\()/i.test(
          inner
        );
      if (looksCode) {
        out = out.slice(0, openFenceIdx);
        stripped = true;
        recordIssue("Incomplete code block was removed.");
      }
    }
  }

  // Cut-off ACTION:{... / READ:{... / UI:{...
  const cutOffPrefixRe = /(?:^|\s)(?:ACTION|READ|UI)\s*:\s*[\[{][\s\S]*$/;
  const prefixMatch = cutOffPrefixRe.exec(out);
  if (prefixMatch) {
    out = out.slice(0, prefixMatch.index);
    stripped = true;
    recordIssue("Incomplete directive was removed.");
  }

  // Cut-off bare tool JSON / response envelope (only when JSON wasn't requested).
  if (!allowJson) {
    const cutOffJsonRe =
      /(?:^|[\s\n])[\[{]\s*(?:\{\s*)?"(?:name|tool|type|function|tool_calls?|arguments|args|parameters|params|data|action|response|reply|answer|message|text|output)"\s*:/;
    const jsonMatch = cutOffJsonRe.exec(out);
    if (jsonMatch) {
      const braceOffset = jsonMatch[0].search(/[\[{]/);
      const start = jsonMatch.index + Math.max(0, braceOffset);
      // Only strip if the JSON is actually unbalanced / cut off.
      if (!extractBalancedJson(out, start)) {
        out = out.slice(0, start);
        stripped = true;
        recordIssue("Incomplete JSON tool call was removed.");
      }
    }
  }

  // Cut-off bare Pythonic call: [create_task(title="... or create_task(title="...
  const cutOffBracketCallRe = /\[\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\([^[\]]*$/;
  const brMatch = cutOffBracketCallRe.exec(out);
  if (brMatch) {
    out = out.slice(0, brMatch.index);
    stripped = true;
    recordIssue("Incomplete tool call was removed.");
  }

  const cutOffBareCallRe = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\([^)]*$/;
  const bareMatch = cutOffBareCallRe.exec(out);
  if (bareMatch) {
    const fn = bareMatch[1];
    if (TOOL_SPEC_BY_NAME.has(fn) || (fn.includes("_") && /[a-zA-Z_]\w*\s*=/.test(bareMatch[0]))) {
      out = out.slice(0, bareMatch.index);
      stripped = true;
      recordIssue("Incomplete tool call was removed.");
    }
  }

  return { text: out, stripped };
}

function parseJsonToolBlock(
  raw: string,
  candidates: RawToolCandidate[],
  invalidIssues: string[],
  hintKind?: "ACTION" | "READ" | "UI"
): boolean {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "").trim();
  try {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    let foundAny = false;
    for (const item of list) {
      const extracted = extractCandidatesFromObject(item, hintKind);
      if (extracted.length > 0) {
        candidates.push(...extracted);
        foundAny = true;
      } else {
        invalidIssues.push("Could not read tool call JSON.");
      }
    }
    return foundAny;
  } catch {
    return false;
  }
}

/**
 * Single final filter for BOTH local and online assistant replies.
 * Extracts valid tool calls, unwraps {"response": "..."} envelopes,
 * hides malformed/unknown/cut-off tool markup and bare calls, and keeps
 * JSON intact when the user explicitly asked for it.
 */
export function filterAssistantReply(
  rawText: string,
  opts: FilterReplyOptions = {}
): FilteredAssistantReply {
  const allowJson = Boolean(opts.allowJson);
  const allowedToolNames = opts.allowedToolNames;

  let text = stripThinkingBlocks(rawText ?? "");
  // Keep CLARIFY: intact for the interactive chips UI.
  const trimmedForClarify = stripSpecialTokens(text).trim();
  if (trimmedForClarify.startsWith("CLARIFY:")) {
    const parts = trimmedForClarify.slice("CLARIFY:".length).split("||");
    return {
      cleanText: "",
      actions: [],
      reads: [],
      uiCalls: [],
      clarify: {
        question: (parts[0] ?? "").trim(),
        options: parts.slice(1).map((p) => p.trim()).filter(Boolean),
      },
      invalidIssues: [],
      hadToolMarkup: false,
    };
  }

  const candidates: RawToolCandidate[] = [];
  const invalidIssues: string[] = [];
  let hadToolMarkup = false;
  const recordIssue = (msg: string) => invalidIssues.push(msg);

  // 1. LFM2.5 <|tool_call_start|> ... <|tool_call_end|>
  text = text.replace(
    /<\|tool_call_start\|>([\s\S]*?)<\|tool_call_end\|>/gi,
    (_full, inner: string) => {
      hadToolMarkup = true;
      const trimmed = inner.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[{")) {
        if (parseJsonToolBlock(trimmed, candidates, invalidIssues)) {
          return "";
        }
      }
      const calls = parsePythonicToolCalls(trimmed);
      if (calls.length === 0) {
        recordIssue("Could not parse tool call.");
      } else {
        candidates.push(...calls);
      }
      return "";
    }
  );

  // 2. Qwen3 / SmolLM2 <tool_call>...</tool_call>
  text = text.replace(/<tool_call>([\s\S]*?)<\/tool_call>/gi, (_full, inner: string) => {
    hadToolMarkup = true;
    const trimmed = inner.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "").trim();
    if (!parseJsonToolBlock(trimmed, candidates, invalidIssues)) {
      const calls = parsePythonicToolCalls(trimmed);
      if (calls.length > 0) {
        candidates.push(...calls);
      } else if (!invalidIssues.length) {
        recordIssue("Could not parse JSON inside <tool_call>.");
      }
    }
    return "";
  });

  // 3. Fenced JSON blocks (tool calls, or {"response": "..."} envelopes when JSON wasn't asked for).
  text = text.replace(/```(?:json)?\s*([\s\S]*?)\s*```/gi, (full, body: string) => {
    const trimmed = body.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return full;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return full;
    }

    if (!allowJson) {
      const unwrapped = looksLikeTextEnvelope(parsed);
      if (unwrapped !== null) {
        return unwrapped;
      }
    }

    const list = Array.isArray(parsed) ? parsed : [parsed];
    const shouldTreatAsTool = allowJson
      ? isKnownToolPayload(parsed)
      : list.length > 0 && list.every((item) => looksLikeToolObject(item, false));

    if (!shouldTreatAsTool) return full;

    hadToolMarkup = true;
    let foundAny = false;
    for (const item of list) {
      const extracted = extractCandidatesFromObject(item);
      if (extracted.length > 0) {
        candidates.push(...extracted);
        foundAny = true;
      }
    }
    if (!foundAny) recordIssue("Could not read fenced tool call.");
    return "";
  });

  // 4. Panga native ACTION:{...} / READ:{...} / UI:{...} (including bullet/numbered lines).
  // Use a capturing group instead of lookbehind so older mobile WebViews/Safari parse safely.
  const prefixRe = /(^|[\s\n*+>-])(ACTION|READ|UI)\s*:\s*/g;
  let afterDirectives = "";
  let cursor = 0;
  let pm: RegExpExecArray | null;
  while ((pm = prefixRe.exec(text)) !== null) {
    const lead = pm[1];
    const kind = pm[2] as "ACTION" | "READ" | "UI";
    const keywordStart = pm.index + lead.length;
    const afterPrefix = pm.index + pm[0].length;
    const braceStart = text.indexOf("{", afterPrefix);
    if (braceStart === -1 || text.slice(afterPrefix, braceStart).trim().length > 0) {
      continue;
    }
    const balanced = extractBalancedJson(text, braceStart);
    if (!balanced) {
      // Cut-off directive -> strip from prefix to end.
      hadToolMarkup = true;
      afterDirectives += text.slice(cursor, keywordStart);
      cursor = text.length;
      recordIssue(`Incomplete ${kind} directive was removed.`);
      break;
    }
    hadToolMarkup = true;
    // Also remove any list bullet prefix on the same line right before ACTION:/READ:/UI:.
    const prefixBefore = text.slice(cursor, keywordStart);
    const bulletTrimmed = prefixBefore.replace(/(?:^|\n)[ \t]*(?:[-*>+]|\d+[.)])[ \t]*$/, (m) =>
      m.startsWith("\n") ? "\n" : ""
    );
    afterDirectives += bulletTrimmed;
    cursor = balanced.endIndex;
    prefixRe.lastIndex = balanced.endIndex;
    try {
      const parsed = JSON.parse(balanced.json);
      const extracted = extractCandidatesFromObject(parsed, kind);
      if (extracted.length > 0) {
        candidates.push(...extracted);
      } else {
        recordIssue(`Invalid ${kind} JSON structure.`);
      }
    } catch {
      recordIssue(`Could not parse ${kind} JSON.`);
    }
  }
  afterDirectives += text.slice(cursor);
  text = afterDirectives;

  // 5. Cut-off tags, fences, prefixes, bare JSON tool calls, and cut-off Pythonic calls.
  const cutOffRes = stripCutOffDirectiveTail(text, allowJson, recordIssue);
  text = cutOffRes.text;
  if (cutOffRes.stripped) hadToolMarkup = true;

  // 6. Bare JSON objects/arrays in plain text (tool calls & {"response": "..."} envelopes).
  let afterBareJson = "";
  let jIdx = 0;
  while (jIdx < text.length) {
    const ch = text[jIdx];
    if (ch !== "{" && ch !== "[") {
      afterBareJson += ch;
      jIdx += 1;
      continue;
    }
    const balanced = extractBalancedJson(text, jIdx);
    if (!balanced) {
      afterBareJson += ch;
      jIdx += 1;
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(balanced.json);
    } catch {
      afterBareJson += ch;
      jIdx += 1;
      continue;
    }

    if (!allowJson) {
      const unwrapped = looksLikeTextEnvelope(parsed);
      if (unwrapped !== null) {
        afterBareJson += unwrapped;
        jIdx = balanced.endIndex;
        continue;
      }
    }

    const list = Array.isArray(parsed) ? parsed : [parsed];
    const shouldTreatAsTool = allowJson
      ? isKnownToolPayload(parsed)
      : list.length > 0 && list.every((item) => looksLikeToolObject(item, false));

    if (!shouldTreatAsTool) {
      afterBareJson += balanced.json;
      jIdx = balanced.endIndex;
      continue;
    }

    hadToolMarkup = true;
    let foundAny = false;
    for (const item of list) {
      const extracted = extractCandidatesFromObject(item);
      if (extracted.length > 0) {
        candidates.push(...extracted);
        foundAny = true;
      }
    }
    if (!foundAny) recordIssue("Could not read tool call JSON.");
    jIdx = balanced.endIndex;
  }
  text = afterBareJson;

  // 7. Bare bracketed Pythonic calls: [create_task(title="Call mum"), ...] or [fake_tool(a="b")]
  const bracketCallRe = /\[\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g;
  let afterBrackets = "";
  let bCursor = 0;
  let bm: RegExpExecArray | null;
  while ((bm = bracketCallRe.exec(text)) !== null) {
    const startBracket = bm.index;
    const closeBracket = text.indexOf("]", startBracket);
    if (closeBracket === -1) continue;
    const inner = text.slice(startBracket + 1, closeBracket).trim();
    // Ensure closing bracket actually closes a call list (ends with ")" ).
    if (!inner.endsWith(")")) continue;
    const calls = parsePythonicToolCalls(inner);
    if (calls.length === 0) continue;
    const looksLikeToolCallList = calls.some(
      (c) =>
        TOOL_SPEC_BY_NAME.has(c.name) ||
        c.name.includes("_") ||
        Object.keys(c.args).length > 0
    );
    if (!looksLikeToolCallList) continue;
    hadToolMarkup = true;
    candidates.push(...calls);
    afterBrackets += text.slice(bCursor, startBracket);
    bCursor = closeBracket + 1;
    bracketCallRe.lastIndex = closeBracket + 1;
  }
  afterBrackets += text.slice(bCursor);
  text = afterBrackets;

  // 8. Standalone unbracketed Pythonic calls: create_task(title="Call mum") or foo_bar(x=1)
  const bareCallRe = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g;
  let afterBareCalls = "";
  let cCursor = 0;
  let cm: RegExpExecArray | null;
  while ((cm = bareCallRe.exec(text)) !== null) {
    const fnName = cm[1];
    const openIdx = text.indexOf("(", cm.index + fnName.length);
    if (openIdx === -1) break;
    const closeIdx = findMatchingParen(text, openIdx);
    if (closeIdx === -1) continue;
    const argsRaw = text.slice(openIdx + 1, closeIdx);
    const isKnown = TOOL_SPEC_BY_NAME.has(fnName);
    const isSnakeWithKwargs = fnName.includes("_") && /[a-zA-Z_][a-zA-Z0-9_]*\s*=/.test(argsRaw);
    if (!isKnown && !isSnakeWithKwargs) continue;

    hadToolMarkup = true;
    candidates.push(parseSinglePythonicCall(fnName, argsRaw));
    afterBareCalls += text.slice(cCursor, cm.index);
    cCursor = closeIdx + 1;
    bareCallRe.lastIndex = closeIdx + 1;
  }
  afterBareCalls += text.slice(cCursor);
  text = afterBareCalls;

  // 9. Strip any remaining special tokens & clean empty fences/whitespace.
  text = stripSpecialTokens(text)
    .replace(/```(?:json)?\s*```/gi, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // If the entire reply was a bare empty JSON object like {} and JSON wasn't asked for, hide it?
  // Leave ordinary data JSON untouched unless it matched a tool shape above.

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
    cleanText: text,
    actions,
    reads,
    uiCalls,
    clarify: null,
    invalidIssues,
    hadToolMarkup,
  };
}

/**
 * Streaming preview filter: holds back anything that looks like code, tool markup,
 * JSON, <think> blocks, or directives while the reply is still being written.
 * Only plain human-readable prose before the first code-like marker is emitted.
 */
export function filterStreamingPreview(
  fullText: string,
  opts: { allowJson?: boolean } = {}
): string {
  if (!fullText) return "";
  const allowJson = Boolean(opts.allowJson);

  // Drop complete <think> blocks and hold back from any unclosed <think>.
  let text = stripThinkingBlocks(fullText);
  // Remove complete tagged tool blocks so prose after them stays clean.
  text = text
    .replace(/<\|tool_call_start\|>[\s\S]*?<\|tool_call_end\|>/gi, "")
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "");

  // Remove complete special tokens like <|im_end|> or <|im_start|>assistant.
  text = text
    .replace(STRAY_IM_START_ROLE_RE, "")
    .replace(
      /<\|(?:im_end|endoftext|end|eot_id|eom_id|start_header_id|end_header_id|begin_of_text|end_of_text|finetune_right_pad_id|pad|bos|eos)\|>/gi,
      ""
    );

  // Hold back from the earliest sign of code, tool markup, directive, or JSON.
  let cutoff = text.length;
  const mark = (idx: number) => {
    if (idx !== -1 && idx < cutoff) cutoff = idx;
  };

  mark(text.search(/<tool_call\b|<\|tool_call|<\|python_tag|<\|im_|<think\b/i));
  mark(text.search(/(?:^|[\s\n*+>-])(?:ACTION|READ|UI|CLARIFY)\s*:/));
  mark(text.search(/```/));

  if (!allowJson) {
    // Hold back bare JSON objects/arrays while streaming so raw JSON never flashes.
    mark(text.search(/[\[{]\s*"/));
    mark(text.search(/^\s*[\[{]/));
    // Hold back bare bracketed or snake_case tool calls while streaming.
    mark(text.search(/\[\s*[a-zA-Z_][a-zA-Z0-9_]*\s*\(/));
    const bareFnRe = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g;
    let bareFnMatch: RegExpExecArray | null;
    while ((bareFnMatch = bareFnRe.exec(text)) !== null) {
      const fn = bareFnMatch[1];
      if (TOOL_SPEC_BY_NAME.has(fn) || fn.includes("_")) {
        mark(bareFnMatch.index);
        break;
      }
    }
  }

  // Also hold back trailing partial tag/directive fragments like "<to", "<|", "ACTI".
  let preview = text.slice(0, cutoff);
  preview = preview
    .replace(/<(?:\/?(?:tool_call|think)?|\|[a-z_]*)?$/i, "")
    .replace(/(?:^|[\s\n])(?:ACT|ACTI|ACTIO|ACTION|RE|REA|READ|CL|CLA|CLAR|CLARI|CLARIF|CLARIFY)$/, "");

  // If JSON was not requested and the text already looks like a stray brace opening, hide it.
  if (!allowJson && /^\s*[\[{]\s*$/.test(preview)) {
    return "";
  }

  return preview.replace(/\n{3,}/g, "\n\n").trim();
}

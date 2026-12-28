// src/ai/local/toolAdapters.ts
// Compact tool selection (<= 8 tools), short system prompt, per-model tool-call
// adapters (Qwen3, LFM2.5, SmolLM2, generic), and strict tool/field validation.

import { TOOL_REGISTRY, type ToolSpec } from "../toolRegistry";
import type { AgentAction, ReadCall, UiCall } from "../agent";
import { filterAssistantReply } from "../replyFilter";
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

export function parseLocalModelReply(
  rawText: string,
  model?: Pick<LocalModelSpec, "id" | "repo"> | null,
  allowedToolNames?: ReadonlySet<string>,
  opts?: { allowJson?: boolean }
): LocalParsedReply {
  const adapter = detectModelAdapterKind(model);
  const filtered = filterAssistantReply(rawText, {
    allowedToolNames,
    adapterKind: adapter,
    allowJson: opts?.allowJson,
  });

  return {
    cleanText: filtered.cleanText,
    actions: filtered.actions,
    reads: filtered.reads,
    uiCalls: filtered.uiCalls,
    invalidIssues: filtered.invalidIssues,
    hadToolMarkup: filtered.hadToolMarkup,
  };
}

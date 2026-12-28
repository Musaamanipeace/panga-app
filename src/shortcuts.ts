// Centralized Home tab registry and route helpers (computer keyboard shortcuts removed).

export interface HomeTabDef {
  id: string;
  description: string;
}

export const HOME_TABS: readonly HomeTabDef[] = [
  { id: "Assistant", description: "Assistant" },
  { id: "TaskFlow", description: "TaskFlow" },
  { id: "Notes", description: "Notes" },
  { id: "Thoughts", description: "Thoughts" },
  { id: "Lists", description: "Lists" },
  { id: "Links", description: "Links" },
  { id: "Clipboard", description: "Clipboard" },
  { id: "Media", description: "Media" },
  { id: "Vocabulary", description: "Vocabulary" },
  { id: "Wheel Typer", description: "Wheel Typer" },
  { id: "Daily insights", description: "Daily insights" },
  { id: "Track record", description: "Track record" },
  { id: "People", description: "People" },
];

export type HomeTabId = (typeof HOME_TABS)[number]["id"];

export function normalizeHomeTabId(raw?: string | null): HomeTabId | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const exact = HOME_TABS.find((t) => t.id === trimmed);
  if (exact) return exact.id;
  const lower = trimmed.toLowerCase();
  if (lower === "assistant" || lower === "ai" || lower === "chat" || lower === "ai assistant") {
    return "Assistant";
  }
  if (lower === "task lists" || lower === "taskflow" || lower === "reminders") {
    return "TaskFlow";
  }
  if (lower === "vocab" || lower === "vocabulary" || lower === "vocabulary & dictionary" || lower === "dictionary") {
    return "Vocabulary";
  }
  if (lower === "thought" || lower === "thoughts" || lower === "thought train" || lower === "train of thought") {
    return "Thoughts";
  }
  if (lower === "wheel" || lower === "wheel typer" || lower === "wheeltyper") {
    return "Wheel Typer";
  }
  const byCase = HOME_TABS.find((t) => t.id.toLowerCase() === lower);
  return byCase ? byCase.id : null;
}

const HOME_DEEP_LINK_PARAMS = [
  "task",
  "note",
  "link",
  "reminder",
  "list",
  "folder",
  "media",
  "clip",
  "vocab",
  "id",
  "view",
] as const;

export function resolveHomeTab(params: URLSearchParams): "Home" | HomeTabId {
  const raw = params.get("tab")?.trim();
  if (raw) {
    if (raw.toLowerCase() === "home") return "Home";
    const normalized = normalizeHomeTabId(raw);
    if (normalized) return normalized;
  }
  if (params.get("thought")) {
    return "Thoughts";
  }
  if (HOME_DEEP_LINK_PARAMS.some((key) => Boolean(params.get(key)))) {
    return "TaskFlow";
  }
  return "Home";
}

export function homeTabRoute(tabId: string): string {
  const lower = tabId.trim().toLowerCase();
  if (lower === "home") {
    return "/home?tab=Home";
  }
  if (lower === "reminders") {
    return "/home?tab=TaskFlow&view=reminders";
  }
  const normalized = normalizeHomeTabId(tabId);
  if (normalized === "TaskFlow") return "/home?tab=TaskFlow";
  return `/home?tab=${encodeURIComponent(normalized ?? tabId)}`;
}

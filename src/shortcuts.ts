// Centralized shortcut registry driving both keyboard handling and the Shortcuts menu.
// Matches physical key positions via KeyboardEvent.code so Alt shortcuts work on Mac too.

export interface HomeTabDef {
  id: string;
  code: string;
  shortcut: string;
  description: string;
}

export const HOME_TABS: readonly HomeTabDef[] = [
  { id: "TaskFlow", code: "KeyT", shortcut: "Alt+T", description: "TaskFlow" },
  { id: "Notes", code: "KeyN", shortcut: "Alt+N", description: "Notes" },
  { id: "Lists", code: "KeyU", shortcut: "Alt+U", description: "Lists" },
  { id: "Links", code: "KeyL", shortcut: "Alt+L", description: "Links" },
  { id: "Clipboard", code: "KeyC", shortcut: "Alt+C", description: "Clipboard" },
  { id: "Media", code: "KeyM", shortcut: "Alt+M", description: "Media" },
  { id: "Vocabulary", code: "KeyV", shortcut: "Alt+V", description: "Vocabulary" },
  { id: "Wheel Typer", code: "KeyW", shortcut: "Alt+W", description: "Wheel Typer" },
  { id: "Daily insights", code: "KeyI", shortcut: "Alt+I", description: "Daily insights" },
  { id: "Track record", code: "KeyK", shortcut: "Alt+K", description: "Track record" },
];

export type HomeTabId = (typeof HOME_TABS)[number]["id"];

export function normalizeHomeTabId(raw?: string | null): HomeTabId | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const exact = HOME_TABS.find((t) => t.id === trimmed);
  if (exact) return exact.id;
  const lower = trimmed.toLowerCase();
  if (lower === "task lists" || lower === "taskflow" || lower === "reminders") {
    return "TaskFlow";
  }
  if (lower === "vocab" || lower === "vocabulary" || lower === "vocabulary & dictionary" || lower === "dictionary") {
    return "Vocabulary";
  }
  if (lower === "wheel" || lower === "wheel typer" || lower === "wheeltyper") {
    return "Wheel Typer";
  }
  const byCase = HOME_TABS.find((t) => t.id.toLowerCase() === lower);
  return byCase ? byCase.id : null;
}

export interface ShortcutEntry {
  keys: string;
  action: string;
}

export const SHORTCUT_ENTRIES: readonly ShortcutEntry[] = [
  ...HOME_TABS.map((t) => ({ keys: t.shortcut, action: `${t.description} tab` })),
  { keys: "Alt+R", action: "TaskFlow Reminders" },
  { keys: "Ctrl/Cmd+K", action: "Search" },
  { keys: "Alt+S", action: "Search" },
  { keys: "Ctrl/Cmd+Z", action: "Undo" },
  { keys: "Ctrl/Cmd+Shift+Z", action: "Redo" },
  { keys: "Alt+Shift+M", action: "Voice dictation" },
  { keys: "?", action: "Show shortcuts" },
];

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = el.tagName?.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(el.isContentEditable);
}

export type ShortcutMatch =
  | { type: "tab"; tabId: string; route?: string }
  | { type: "search" }
  | { type: "shortcuts" };

export function matchShortcut(e: {
  code: string;
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  target: EventTarget | null;
}): ShortcutMatch | null {
  // Ctrl/Cmd+K -> Search
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === "KeyK") {
    return { type: "search" };
  }

  // Alt+<letter> (without Ctrl/Meta/Shift)
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    if (e.code === "KeyS") {
      return { type: "search" };
    }
    if (e.code === "KeyR") {
      return { type: "tab", tabId: "TaskFlow", route: "/home?tab=TaskFlow&view=reminders" };
    }
    const tab = HOME_TABS.find((t) => t.code === e.code);
    if (tab) {
      return { type: "tab", tabId: tab.id };
    }
  }

  // ? -> Shortcuts popover (when not typing in a text field)
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    (e.key === "?" || (e.shiftKey && e.code === "Slash")) &&
    !isEditableTarget(e.target)
  ) {
    return { type: "shortcuts" };
  }

  return null;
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

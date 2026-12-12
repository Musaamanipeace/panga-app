// src/data/shortcuts.ts
// Quick-access home shortcuts pinned below the AI command box.
// Persisted in IndexedDB settings (`quickShortcuts`) so they follow JSON backup/restore
// and isolate cleanly per local workspace account.

import { getSetting, setSetting } from "./settings";
import { newId, now } from "./utils";
import { listSavedLists } from "./lists";
import { listNoteFolders } from "./noteFolders";
import { listAllNotes } from "./notes";
import { listLinkFolders } from "./linkFolders";
import { listAllLinks } from "./links";
import { listReminderFolders } from "./reminderFolders";
import { formatReminderSummaryWhen, listReminders } from "./reminders";
import { DEFAULT_WORKSPACE_ID } from "./workspaceState";
import { PANGA_APP_ROUTES } from "./appRoutes";
import { isTouchOnly } from "../wheel/device";

export const QUICK_SHORTCUTS_KEY = "quickShortcuts";

export type ShortcutTargetKind =
  | "app"
  | "workspace"
  | "url"
  | "link"
  | "taskList"
  | "taskListFolder"
  | "list"
  | "noteFolder"
  | "note"
  | "linkFolder"
  | "reminderFolder"
  | "reminder"
  | "tab";

export interface QuickShortcut {
  id: string;
  kind: ShortcutTargetKind;
  name: string;
  targetId?: string;
  route?: string;
  url?: string;
  readonly?: boolean;
  createdAt: number;
}

export const DEFAULT_PANGA_APPS_SHORTCUT: QuickShortcut = {
  id: "default:panga-apps",
  kind: "app",
  name: "Panga apps",
  route: "/apps",
  readonly: true,
  createdAt: 0,
};

export const DEFAULT_GLOBAL_WORKSPACE_SHORTCUT: QuickShortcut = {
  id: "default:global-workspace",
  kind: "workspace",
  name: "Global workspace",
  targetId: DEFAULT_WORKSPACE_ID,
  route: "/home",
  readonly: true,
  createdAt: 0,
};

export const DEFAULT_CLIPBOARD_SHORTCUT: QuickShortcut = {
  id: "default:clipboard",
  kind: "tab",
  name: "Clipboard",
  targetId: "tab:Clipboard",
  route: "/home?tab=Clipboard",
  readonly: true,
  createdAt: 0,
};

/** Opens the separate window; `route` is the in-app tab, used by links to it. */
export const DEFAULT_WHEEL_SHORTCUT: QuickShortcut = {
  id: "default:wheel-window",
  kind: "app",
  name: "Wheel Typer window",
  targetId: "wheel",
  route: "/apps?app=wheel",
  readonly: true,
  createdAt: 0,
};

export const DEFAULT_QUICK_SHORTCUTS: readonly QuickShortcut[] = [
  DEFAULT_PANGA_APPS_SHORTCUT,
  DEFAULT_GLOBAL_WORKSPACE_SHORTCUT,
  DEFAULT_CLIPBOARD_SHORTCUT,
  DEFAULT_WHEEL_SHORTCUT,
];

const DEFAULT_SHORTCUT_IDS = new Set(DEFAULT_QUICK_SHORTCUTS.map((s) => s.id));

export interface ShortcutTargetOption {
  kind: ShortcutTargetKind;
  targetId: string;
  name: string;
  categoryLabel: string;
  subtitle: string;
  route?: string;
  url?: string;
}

/**
 * Normalize a pasted/typed string into an http(s) URL if valid, else return null.
 * Handles pasted text containing whitespace around a URL, or bare domains like
 * `github.com/org/repo` and `localhost:3000`.
 */
export function normalizeLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    // Try extracting the first http(s) URL if user pasted a snippet containing text + URL
    const match = trimmed.match(/https?:\/\/[^\s]+/i);
    if (!match) return null;
    return normalizeLinkUrl(match[0]);
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(candidate)) {
    // Reject obvious non-URLs (no dot and not localhost)
    if (!/^(localhost(:\d+)?(\/|$)|[^/]+\.[a-zA-Z]{2,}(:\d+)?(\/|\?|#|$))/.test(candidate)) {
      return null;
    }
    const isLocal = /^localhost(:\d+)?(\/|$)/i.test(candidate);
    candidate = `${isLocal ? "http" : "https"}://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Auto-generate a concise, readable shortcut name from a normalized URL. */
export function autoNameFromUrl(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.replace(/^www\./i, "") + (u.port ? `:${u.port}` : "");
    const segments = u.pathname.split("/").filter(Boolean);
    const generic = new Set(["watch", "index", "index.html", "search", "view", "edit", "home"]);
    if (segments.length === 1 && !u.search) {
      const seg = decodeURIComponent(segments[0]);
      const isOpaque = /^[0-9a-f_-]{12,}$/i.test(seg) || /^\d+$/.test(seg) || generic.has(seg.toLowerCase());
      if (!isOpaque && seg.length <= 16 && `${host}/${seg}`.length <= 26) {
        return `${host}/${seg}`;
      }
    }
    return host;
  } catch {
    return urlStr.slice(0, 24);
  }
}

function autoShortcutName(input: { kind: ShortcutTargetKind; name?: string; url?: string }): string {
  const clean = input.name?.trim();
  if (clean) return clean;
  if (input.url) return autoNameFromUrl(input.url);
  switch (input.kind) {
    case "taskList":
      return "Task list";
    case "list":
      return "List";
    case "taskListFolder":
    case "noteFolder":
    case "linkFolder":
    case "reminderFolder":
      return "Folder";
    case "note":
      return "Untitled note";
    case "reminder":
      return "Reminder";
    case "link":
    case "url":
      return "Link";
    case "app":
      return "Panga apps";
    case "workspace":
      return "Global workspace";
    case "tab":
      return "Section";
  }
}

export async function listShortcuts(): Promise<QuickShortcut[]> {
  const raw = await getSetting<QuickShortcut[]>(QUICK_SHORTCUTS_KEY);
  const custom = Array.isArray(raw)
    ? raw.filter(
        (item) =>
          item &&
          typeof item.id === "string" &&
          typeof item.name === "string" &&
          !DEFAULT_SHORTCUT_IDS.has(item.id) &&
          !item.readonly
      )
    : [];
  // A phone opens the window as an ordinary tab, so the link is left out there.
  const defaults = isTouchOnly()
    ? DEFAULT_QUICK_SHORTCUTS.filter((s) => s !== DEFAULT_WHEEL_SHORTCUT)
    : DEFAULT_QUICK_SHORTCUTS;
  return [...defaults, ...custom];
}

async function saveShortcuts(items: QuickShortcut[]): Promise<void> {
  const persistable = items.filter((s) => !s.readonly && !DEFAULT_SHORTCUT_IDS.has(s.id));
  await setSetting(QUICK_SHORTCUTS_KEY, persistable);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-shortcuts-updated"));
  }
}

export async function addShortcut(input: {
  kind: ShortcutTargetKind;
  name?: string;
  targetId?: string;
  route?: string;
  url?: string;
}): Promise<{ shortcut: QuickShortcut; duplicate: boolean }> {
  const existing = await listShortcuts();
  const normalizedUrl = input.url ? normalizeLinkUrl(input.url) ?? input.url.trim() : undefined;

  const found = existing.find((s) => {
    if (input.kind === "url" && normalizedUrl) {
      return s.kind === "url" && s.url === normalizedUrl;
    }
    if (input.targetId) {
      return s.kind === input.kind && s.targetId === input.targetId;
    }
    if (input.route) {
      return s.kind === input.kind && s.route === input.route;
    }
    return false;
  });

  if (found) {
    return { shortcut: found, duplicate: true };
  }

  const shortcut: QuickShortcut = {
    id: newId(),
    kind: input.kind,
    name: autoShortcutName({ kind: input.kind, name: input.name, url: normalizedUrl }),
    ...(input.targetId ? { targetId: input.targetId } : {}),
    ...(input.route ? { route: input.route } : {}),
    ...(normalizedUrl ? { url: normalizedUrl } : {}),
    createdAt: now(),
  };

  await saveShortcuts([...existing, shortcut]);
  return { shortcut, duplicate: false };
}

export async function addUrlShortcut(rawText: string): Promise<{ shortcut: QuickShortcut; duplicate: boolean } | null> {
  const url = normalizeLinkUrl(rawText);
  if (!url) return null;
  return addShortcut({
    kind: "url",
    url,
    name: autoNameFromUrl(url),
  });
}

export async function removeShortcut(id: string): Promise<void> {
  if (DEFAULT_SHORTCUT_IDS.has(id)) return;
  const existing = await listShortcuts();
  const target = existing.find((s) => s.id === id);
  if (!target || target.readonly) return;
  const next = existing.filter((s) => s.id !== id && !s.readonly);
  await saveShortcuts(next);
}

export async function listAvailableShortcutTargets(): Promise<ShortcutTargetOption[]> {
  const [
    savedLists,
    noteFolders,
    notes,
    linkFolders,
    links,
    reminderFolders,
    reminders,
  ] = await Promise.all([
    listSavedLists(),
    listNoteFolders(),
    listAllNotes(),
    listLinkFolders(),
    listAllLinks(),
    listReminderFolders(),
    listReminders(),
  ]);

  const options: ShortcutTargetOption[] = [];

  for (const l of savedLists) {
    options.push({
      kind: "list",
      targetId: l.id,
      name: l.title.trim() || "Untitled list",
      categoryLabel: "List",
      subtitle: "Lists",
      route: `/home?tab=Lists&list=${encodeURIComponent(l.id)}`,
    });
  }

  for (const f of noteFolders) {
    options.push({
      kind: "noteFolder",
      targetId: f.id,
      name: f.title.trim() || "Note folder",
      categoryLabel: "Note folder",
      subtitle: "Notes folder",
      route: `/home?tab=Notes&folder=${encodeURIComponent(f.id)}`,
    });
  }

  for (const n of notes) {
    const firstLine = n.body.trim().split(/\r?\n/)[0] ?? "";
    const autoName = n.title.trim() || firstLine.slice(0, 32) || "Untitled note";
    options.push({
      kind: "note",
      targetId: n.id,
      name: autoName,
      categoryLabel: "Note",
      subtitle: "Note",
      route: `/home?tab=Notes&note=${encodeURIComponent(n.id)}`,
    });
  }

  for (const l of links) {
    const autoName = l.title.trim() || autoNameFromUrl(l.url);
    options.push({
      kind: "link",
      targetId: l.id,
      name: autoName,
      categoryLabel: "Link",
      subtitle: l.url,
      url: l.url,
      route: l.folderId ? `/home?tab=Links&folder=${encodeURIComponent(l.folderId)}` : "/home?tab=Links",
    });
  }

  for (const f of linkFolders) {
    options.push({
      kind: "linkFolder",
      targetId: f.id,
      name: f.title.trim() || "Link folder",
      categoryLabel: "Link folder",
      subtitle: "Links folder",
      route: `/home?tab=Links&folder=${encodeURIComponent(f.id)}`,
    });
  }

  for (const f of reminderFolders) {
    options.push({
      kind: "reminderFolder",
      targetId: f.id,
      name: f.title.trim() || "Reminder folder",
      categoryLabel: "Reminder folder",
      subtitle: "Reminders folder",
      route: `/home?tab=TaskFlow&view=reminders&folder=${encodeURIComponent(f.id)}`,
    });
  }

  for (const r of reminders) {
    options.push({
      kind: "reminder",
      targetId: r.id,
      name: r.message.trim() || "Reminder",
      categoryLabel: "Reminder",
      subtitle: formatReminderSummaryWhen(r),
      route: `/home?tab=TaskFlow&view=reminders&reminder=${encodeURIComponent(r.id)}`,
    });
  }

  const tabs: Array<{ id: string; label: string; route: string; sub?: string }> = [
    { id: "tab:Home", label: "Home", route: "/home?tab=Home", sub: "Workspace home & sections" },
    { id: "tab:TaskFlow", label: "TaskFlow", route: "/home" },
    { id: "tab:Calendar", label: "Calendar", route: "/home?tab=TaskFlow&view=calendar", sub: "TaskFlow view" },
    { id: "tab:Reminders", label: "Reminders", route: "/home?tab=TaskFlow&view=reminders" },
    { id: "tab:Priority", label: "Priority", route: "/home?tab=TaskFlow&view=priority", sub: "TaskFlow view" },
    { id: "tab:Notes", label: "Notes", route: "/home?tab=Notes" },
    { id: "tab:Lists", label: "Lists", route: "/home?tab=Lists" },
    { id: "tab:Links", label: "Links", route: "/home?tab=Links" },
    { id: "tab:Clipboard", label: "Clipboard", route: "/home?tab=Clipboard" },
    { id: "tab:Media", label: "Media", route: "/home?tab=Media" },
    { id: "tab:DailyInsights", label: "Daily insights", route: "/home?tab=Daily%20insights" },
    { id: "tab:TrackRecord", label: "Track record", route: "/home?tab=Track%20record" },
    { id: "tab:Settings", label: "Settings", route: "/settings", sub: "App preferences" },
    { id: "tab:CustomizeOrb", label: "Customize Orb", route: "/customize", sub: "Orb remote layout" },
  ];

  options.push({
    kind: "app",
    targetId: DEFAULT_PANGA_APPS_SHORTCUT.id,
    name: "Panga apps",
    categoryLabel: "App suite",
    subtitle: "Greengo, Sus-app, Vocabulary, Offended & Wheel Typer",
    route: "/apps",
  });

  for (const app of PANGA_APP_ROUTES) {
    options.push({
      kind: "app",
      targetId: `app:${app.id}`,
      name: app.label,
      categoryLabel: "Panga app",
      subtitle: app.sub,
      route: app.route,
    });
  }

  for (const t of tabs) {
    options.push({
      kind: "tab",
      targetId: t.id,
      name: t.label,
      categoryLabel: "Section",
      subtitle: t.sub ?? "Workspace section",
      route: t.route,
    });
  }

  return options;
}

export const SHORTCUT_KIND_FILTERS: Array<{ id: string; label: string }> = [
  { id: "all", label: "All" },
  { id: "apps", label: "Apps" },
  { id: "lists", label: "Lists" },
  { id: "notes", label: "Notes" },
  { id: "links", label: "Links" },
  { id: "folders", label: "Folders" },
  { id: "reminders", label: "Reminders" },
  { id: "tabs", label: "Sections" },
];

export function matchesShortcutFilter(kind: ShortcutTargetKind, filter: string): boolean {
  switch (filter) {
    case "apps":
      return kind === "app";
    case "lists":
      return kind === "list";
    case "notes":
      return kind === "note" || kind === "noteFolder";
    case "links":
      return kind === "link" || kind === "linkFolder";
    case "folders":
      return (
        kind === "noteFolder" ||
        kind === "linkFolder" ||
        kind === "reminderFolder"
      );
    case "reminders":
      return kind === "reminder" || kind === "reminderFolder";
    case "tabs":
      return kind === "tab";
    default:
      return true;
  }
}

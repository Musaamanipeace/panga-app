export type ReferenceEntityType =
  | "task_list"
  | "list"
  | "task"
  | "note"
  | "link"
  | "reminder"
  | "media"
  | "thought"
  | "workspace"
  | "folder"
  | "clip"
  | "app"
  | "greengo"
  | "sus"
  | "vocab"
  | "offended"
  | "tab"
  | "settings"
  | "customize";

export function sanitizeExternalHttpUrl(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export type SettingsGroupId =
  | "ai"
  | "orb"
  | "appearance"
  | "writing"
  | "account"
  | "notifications"
  | "read-aloud"
  | "voice"
  | "install";

export interface SettingsSectionMeta {
  id: SettingsGroupId;
  label: string;
  description: string;
  keywords: string;
}

export const SETTINGS_GROUPS: ReadonlyArray<SettingsSectionMeta> = [
  {
    id: "ai",
    label: "AI assistant",
    description: "Provider API keys and assistant autonomy",
    keywords: "openrouter gemini openai claude anthropic xai grok groq api key autonomy",
  },
  {
    id: "orb",
    label: "Orb",
    description: "Size, handedness, large controls, remote-only mode, customize",
    keywords: "floating orb size left hand remote only bottom bar customize ring",
  },
  {
    id: "appearance",
    label: "Appearance",
    description: "Light, dark, and custom palette colors",
    keywords: "theme light dark color palette background accent contrast",
  },
  {
    id: "writing",
    label: "Writing & Input",
    description: "Inline browser spellcheck preferences",
    keywords: "spellcheck autocorrect typing input swahili language",
  },
  {
    id: "account",
    label: "JSON account & backup",
    description: "Username, Download/Upload JSON backup, and Google Drive sync",
    keywords: "username export import upload download json backup google drive sync",
  },
  {
    id: "notifications",
    label: "Reminder alerts",
    description: "Browser notifications and alert tones",
    keywords: "alerts sound chime tone notification permission",
  },
  {
    id: "read-aloud",
    label: "Read aloud",
    description: "Offline voices, speech rate, pitch, and device setup",
    keywords: "tts text to speech read aloud voices android iphone windows mac",
  },
  {
    id: "voice",
    label: "Voice & Speech",
    description: "Voice input and recognition preferences",
    keywords: "microphone voice input speech dictation",
  },
  {
    id: "install",
    label: "Install app",
    description: "Install Panga for offline use",
    keywords: "pwa install offline homescreen",
  },
];

export interface PangaAppRouteMeta {
  id: "greengo" | "sus" | "vocabulary" | "offended" | "wheel";
  label: string;
  sub: string;
  route: string;
  keywords: string;
}

export const PANGA_APP_ROUTES: ReadonlyArray<PangaAppRouteMeta> = [
  {
    id: "greengo",
    label: "Greengo",
    sub: "Green (Go) or Red (Cut it) decision studio",
    route: "/apps?app=greengo",
    keywords: "panga apps decision dilemma pros cons verdict",
  },
  {
    id: "sus",
    label: "Sus-app",
    sub: "Red-flag score & skepticism arguments",
    route: "/apps?app=sus",
    keywords: "panga apps suspicion red flag trust verdict score",
  },
  {
    id: "vocabulary",
    label: "Vocabulary & Dictionary",
    sub: "Daily terms & offline dictionary",
    route: "/apps?app=vocabulary",
    keywords: "panga apps dictionary words vocab definition lexicon",
  },
  {
    id: "offended",
    label: "Offended",
    sub: "Log who offended you & what happened",
    route: "/apps?app=offended",
    keywords: "panga apps grievance boundary resolution log",
  },
  {
    id: "wheel",
    label: "Wheel Typer",
    sub: "Type with the mouse wheel",
    route: "/apps?app=wheel",
    keywords: "panga apps wheel typer scroll mouse keyboard swahili",
  },
];

export interface AppTabRouteMeta {
  id: string;
  label: string;
  description: string;
  route: string;
  targetTab: string;
  keywords: string;
}

export const APP_TAB_ROUTES: ReadonlyArray<AppTabRouteMeta> = [
  {
    id: "Home",
    label: "Home",
    description: "Workspace overview & quick destinations",
    route: "/home?tab=Home",
    targetTab: "Home",
    keywords: "home overview shortcuts dashboard",
  },
  {
    id: "TaskFlow",
    label: "TaskFlow",
    description: "Tasks, lists, calendar, reminders & priority",
    route: "/home",
    targetTab: "TaskFlow",
    keywords: "tasks todos taskflow task lists",
  },
  {
    id: "Calendar",
    label: "Calendar",
    description: "TaskFlow calendar schedule",
    route: "/home?tab=TaskFlow&view=calendar",
    targetTab: "TaskFlow",
    keywords: "calendar schedule due dates month week",
  },
  {
    id: "Reminders",
    label: "Reminders",
    description: "Upcoming, today, and overdue reminders",
    route: "/home?tab=TaskFlow&view=reminders",
    targetTab: "TaskFlow",
    keywords: "reminders alarms alerts due",
  },
  {
    id: "RemindersToday",
    label: "Reminders · Today",
    description: "Reminders scheduled for today",
    route: "/home?tab=TaskFlow&view=today",
    targetTab: "TaskFlow",
    keywords: "reminders today",
  },
  {
    id: "RemindersOverdue",
    label: "Reminders · Overdue",
    description: "Overdue reminders needing attention",
    route: "/home?tab=TaskFlow&view=overdue",
    targetTab: "TaskFlow",
    keywords: "reminders overdue late",
  },
  {
    id: "RemindersUpcoming",
    label: "Reminders · Upcoming",
    description: "Upcoming reminders scheduled ahead",
    route: "/home?tab=TaskFlow&view=upcoming",
    targetTab: "TaskFlow",
    keywords: "reminders upcoming future scheduled",
  },
  {
    id: "Priority",
    label: "Priority",
    description: "Prioritized tasks view",
    route: "/home?tab=TaskFlow&view=priority",
    targetTab: "TaskFlow",
    keywords: "priority high urgent focus",
  },
  {
    id: "Archived",
    label: "Archived tasks",
    description: "Archived task lists and tasks",
    route: "/home?tab=TaskFlow&view=archived",
    targetTab: "TaskFlow",
    keywords: "archived completed history",
  },
  {
    id: "Notes",
    label: "Notes",
    description: "Notes, markdown preview, proofreading, and folders",
    route: "/home?tab=Notes",
    targetTab: "Notes",
    keywords: "notes writing markdown folders",
  },
  {
    id: "NotesFolders",
    label: "Notes · Folders",
    description: "Organize notes inside folders",
    route: "/home?tab=Notes&view=folders",
    targetTab: "Notes",
    keywords: "notes folders categories",
  },
  {
    id: "Lists",
    label: "Lists",
    description: "Reusable checklists and quick-copy lists",
    route: "/home?tab=Lists",
    targetTab: "Lists",
    keywords: "lists checklist shopping packing",
  },
  {
    id: "Links",
    label: "Links",
    description: "Saved bookmarks and web references",
    route: "/home?tab=Links",
    targetTab: "Links",
    keywords: "links bookmarks urls web folders",
  },
  {
    id: "LinksAll",
    label: "Links · All links",
    description: "All saved bookmarks across folders",
    route: "/home?tab=Links&view=all",
    targetTab: "Links",
    keywords: "links bookmarks all urls web",
  },
  {
    id: "Clipboard",
    label: "Clipboard",
    description: "Saved clipboard snippets & extracted links",
    route: "/home?tab=Clipboard",
    targetTab: "Clipboard",
    keywords: "clipboard paste clips snippets",
  },
  {
    id: "Media",
    label: "Media",
    description: "Images, audio, and text files",
    route: "/home?tab=Media",
    targetTab: "Media",
    keywords: "media images audio files drive",
  },
  {
    id: "Daily insights",
    label: "Daily insights",
    description: "Daily briefings across workspaces",
    route: "/home?tab=Daily%20insights",
    targetTab: "Daily insights",
    keywords: "daily insights briefing summary",
  },
  {
    id: "Track record",
    label: "Track record",
    description: "Completion trends and finished tasks",
    route: "/home?tab=Track%20record",
    targetTab: "Track record",
    keywords: "track record stats streak completed",
  },
  {
    id: "TrackRecordCompleted",
    label: "Track record · Completed",
    description: "Completed tasks history in Track record",
    route: "/home?tab=Track%20record&view=completed",
    targetTab: "Track record",
    keywords: "track record completed finished done tasks",
  },
];

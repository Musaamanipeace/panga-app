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
  | "local-ai"
  | "orb"
  | "appearance"
  | "writing"
  | "keyboard"
  | "dictionaries"
  | "account"
  | "notifications"
  | "read-aloud"
  | "voice"
  | "install"
  | "tutorial";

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
    id: "local-ai",
    label: "Local AI",
    description: "Download and manage offline AI models on this device",
    keywords: "local offline ai model download hugging face onnx lfm qwen smollm storage cache",
  },
  {
    id: "orb",
    label: "Orb",
    description: "Size, handedness, large controls, remote-only mode, static bar tools",
    keywords: "floating orb size left hand remote only bottom bar static buttons tools customize ring",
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
    id: "keyboard",
    label: "Keyboard",
    description: "Toggle Panga's built-in mobile keyboard, swipe typing, and language",
    keywords: "keyboard panga mobile phone native inputmode swipe typing kiswahili english backspace vibration",
  },
  {
    id: "dictionaries",
    label: "Offline dictionaries",
    description: "Download and manage offline word & subject packs on this device",
    keywords: "dictionary offline packs wordnet mesh mdn foldoc wiktionary kiswahili math medicine literature",
  },
  {
    id: "account",
    label: "Account, sync & backup",
    description: "Panga account autosync, username, Download/Upload JSON backup, and Google Drive media",
    keywords: "account sign in google supabase username export import upload download json backup drive media sync",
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
    label: "Install & Offline",
    description: "App install, offline workspace checklist, and storage choice",
    keywords: "pwa install offline workspace checklist storage drive reminder homescreen",
  },
  {
    id: "tutorial",
    label: "Tutorial",
    description: "Step-by-step walkthrough, resume, replay, and Start here workspace",
    keywords: "tutorial guide walkthrough onboarding start here replay resume help",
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
    route: "/home?tab=TaskFlow",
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
    id: "Thoughts",
    label: "Thoughts",
    description: "Quick thoughts and thought train",
    route: "/home?tab=Thoughts",
    targetTab: "Thoughts",
    keywords: "thoughts thought train ideas capture stream",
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
    id: "Vocabulary",
    label: "Vocabulary",
    description: "Daily vocabulary & offline dictionary",
    route: "/home?tab=Vocabulary",
    targetTab: "Vocabulary",
    keywords: "vocabulary dictionary words vocab definition lexicon slang acronym",
  },
  {
    id: "Wheel Typer",
    label: "Wheel Typer",
    description: "Type with the mouse wheel",
    route: "/home?tab=Wheel%20Typer",
    targetTab: "Wheel Typer",
    keywords: "wheel typer scroll mouse keyboard swahili",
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

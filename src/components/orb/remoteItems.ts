import type { OrbRemoteItemId, OrbStaticToolId, TypingAssistantItemId } from "./orbPrefs";

export interface OrbRemoteItemDef {
  id: OrbRemoteItemId;
  label: string;
  ariaLabel: string;
}

export const REMOTE_ITEM_DEFS: Record<OrbRemoteItemId, OrbRemoteItemDef> = {
  chat: { id: "chat", label: "Chat", ariaLabel: "Open Assistant chat" },
  search: { id: "search", label: "Search", ariaLabel: "Open Search" },
  quick_links: { id: "quick_links", label: "Quick links", ariaLabel: "Open Quick links" },
  thought: { id: "thought", label: "Thought", ariaLabel: "Capture a thought" },
  go_to: { id: "go_to", label: "Go to", ariaLabel: "Go to section or workspace" },
  this_screen: { id: "this_screen", label: "This screen", ariaLabel: "Actions for this screen" },
  paste: { id: "paste", label: "Paste", ariaLabel: "Paste from clipboard" },
  quick_task: { id: "quick_task", label: "Quick task", ariaLabel: "Open Quick task" },
  hide_orb: { id: "hide_orb", label: "Hide Orb", ariaLabel: "Hide floating Orb" },
  customize: { id: "customize", label: "Customize", ariaLabel: "Customize Orb screen" },
  settings: { id: "settings", label: "Settings", ariaLabel: "Open Settings" },
};

export interface OrbStaticToolDef {
  id: OrbStaticToolId;
  label: string;
  ariaLabel: string;
}

export const STATIC_TOOL_DEFS: Record<OrbStaticToolId, OrbStaticToolDef> = {
  ...REMOTE_ITEM_DEFS,
  search: { id: "search", label: "Search", ariaLabel: "Open global search" },
  tabs: { id: "tabs", label: "Tabs", ariaLabel: "Open tabs" },
};

export interface TypingAssistantItemDef {
  id: TypingAssistantItemId;
  label: string;
  shortLabel: string;
  ariaLabel: string;
}

export const TYPING_ITEM_DEFS: Record<TypingAssistantItemId, TypingAssistantItemDef> = {
  word_back: {
    id: "word_back",
    label: "Word back",
    shortLabel: "← Word",
    ariaLabel: "Move cursor one word back",
  },
  word_forward: {
    id: "word_forward",
    label: "Word forward",
    shortLabel: "Word →",
    ariaLabel: "Move cursor one word forward",
  },
  char_back: {
    id: "char_back",
    label: "Character back",
    shortLabel: "‹",
    ariaLabel: "Move cursor one character back",
  },
  char_forward: {
    id: "char_forward",
    label: "Character forward",
    shortLabel: "›",
    ariaLabel: "Move cursor one character forward",
  },
  to_start: {
    id: "to_start",
    label: "Start of text",
    shortLabel: "Start",
    ariaLabel: "Jump cursor to start",
  },
  to_end: {
    id: "to_end",
    label: "End of text",
    shortLabel: "End",
    ariaLabel: "Jump cursor to end",
  },
  select_word: {
    id: "select_word",
    label: "Select word",
    shortLabel: "Select",
    ariaLabel: "Select word at cursor",
  },
  undo: {
    id: "undo",
    label: "Undo",
    shortLabel: "Undo",
    ariaLabel: "Undo text change",
  },
  redo: {
    id: "redo",
    label: "Redo",
    shortLabel: "Redo",
    ariaLabel: "Redo text change",
  },
  spell_fix: {
    id: "spell_fix",
    label: "Spell fix (Offline)",
    shortLabel: "Spell",
    ariaLabel: "Fix spelling offline at cursor",
  },
  add_link: {
    id: "add_link",
    label: "Add link",
    shortLabel: "Link",
    ariaLabel: "Insert resource or web link",
  },
};

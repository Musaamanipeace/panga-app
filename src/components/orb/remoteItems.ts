import type { OrbRemoteItemId } from "./orbPrefs";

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
  voice: { id: "voice", label: "Dictate", ariaLabel: "Toggle voice dictation" },
  paste: { id: "paste", label: "Paste", ariaLabel: "Paste from clipboard" },
  settings: { id: "settings", label: "Settings", ariaLabel: "Open Settings" },
};

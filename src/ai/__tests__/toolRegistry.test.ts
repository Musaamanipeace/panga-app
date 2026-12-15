import { describe, expect, it } from "vitest";
import {
  ALL_TOOL_GROUPS,
  TOOL_REGISTRY,
  formatToolSchemasForGroups,
  selectToolGroups,
} from "../toolRegistry";
import type { AgentActionType, ReadCall, UiCall } from "../agent";

const ALL_ACTION_TYPES: AgentActionType[] = [
  "create_task_list",
  "update_task_list",
  "delete_task_list",
  "create_task_list_folder",
  "update_task_list_folder",
  "delete_task_list_folder",
  "create_task",
  "update_task",
  "toggle_task",
  "delete_task",
  "create_list",
  "update_list",
  "delete_list",
  "add_list_item",
  "update_list_item",
  "delete_list_item",
  "create_note",
  "update_note",
  "delete_note",
  "create_note_folder",
  "update_note_folder",
  "delete_note_folder",
  "create_link",
  "update_link",
  "delete_link",
  "create_link_folder",
  "update_link_folder",
  "delete_link_folder",
  "create_reminder",
  "update_reminder",
  "dismiss_reminder",
  "delete_reminder",
  "create_reminder_folder",
  "update_reminder_folder",
  "delete_reminder_folder",
  "copy_text",
  "paste_from_system_clipboard",
  "save_clip",
  "delete_clip",
  "clear_clips",
  "paste_clip_to_item",
  "create_thought",
  "update_thought",
  "delete_thought",
  "promote_thought_to_task",
  "update_settings",
  "switch_workspace",
  "export_backup",
  "open_item",
  "move_item_to_workspace",
  "create_greengo_problem",
  "add_greengo_option",
  "add_greengo_case",
  "approve_greengo_suggestion",
  "dismiss_greengo_suggestion",
  "analyze_greengo_problem",
  "delete_greengo_problem",
  "create_sus_case",
  "add_sus_argument",
  "approve_sus_suggestion",
  "dismiss_sus_suggestion",
  "analyze_sus_case",
  "delete_sus_case",
  "save_vocab_word",
  "delete_vocab_word",
];

const ALL_READ_TOOLS: Array<ReadCall["tool"]> = [
  "search",
  "load_tools",
  "get_note",
  "list_notes",
  "list_links",
  "list_tasks",
  "list_lists",
  "list_reminders",
  "list_clips",
  "list_thoughts",
  "list_greengo_problems",
  "list_sus_cases",
  "list_vocabulary",
  "lookup_dictionary",
];

const ALL_UI_TOOLS: Array<UiCall["tool"]> = [
  "navigate",
  "open_thoughts",
  "open_search",
  "read_aloud",
  "stop_read_aloud",
];

describe("AI toolRegistry", () => {
  it("registers every READ, UI, and ACTION tool under a valid group", () => {
    const groupSet = new Set(ALL_TOOL_GROUPS);
    for (const spec of TOOL_REGISTRY) {
      expect(groupSet.has(spec.group)).toBe(true);
      expect(spec.schema.length).toBeGreaterThan(0);
    }

    const readNames = new Set(TOOL_REGISTRY.filter((t) => t.kind === "READ").map((t) => t.name));
    for (const name of ALL_READ_TOOLS) {
      expect(readNames.has(name)).toBe(true);
    }

    const uiNames = new Set(TOOL_REGISTRY.filter((t) => t.kind === "UI").map((t) => t.name));
    for (const name of ALL_UI_TOOLS) {
      expect(uiNames.has(name)).toBe(true);
    }

    const actionNames = new Set(TOOL_REGISTRY.filter((t) => t.kind === "ACTION").map((t) => t.name));
    for (const name of ALL_ACTION_TYPES) {
      expect(actionNames.has(name)).toBe(true);
    }
  });

  it("selects groups from current route and user keywords", () => {
    expect(selectToolGroups("/home?tab=Notes", "")).toEqual(new Set(["core", "notes", "lists"]));
    expect(selectToolGroups("/settings", "")).toEqual(new Set(["core", "settings"]));
    expect(selectToolGroups("/home?tab=Vocabulary", "")).toEqual(new Set(["core", "apps"]));

    const groups = selectToolGroups("/home", "remind me tomorrow and bookmark this link");
    expect(groups.has("core")).toBe(true);
    expect(groups.has("tasks")).toBe(true);
    expect(groups.has("reminders")).toBe(true);
    expect(groups.has("links")).toBe(true);
    expect(groups.has("clipboard")).toBe(false);
  });

  it("formats only schemas for active groups and hints load_tools for missing groups", () => {
    const text = formatToolSchemasForGroups(["core", "tasks"]);
    expect(text).toContain('"type":"create_task"');
    expect(text).toContain('"tool":"load_tools"');
    expect(text).not.toContain('"type":"create_note"');
    expect(text).not.toContain('"type":"update_settings"');
    expect(text).toContain("notes");
    expect(text).toContain("settings");
  });
});

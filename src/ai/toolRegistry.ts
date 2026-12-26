export type ToolGroup =
  | "core"
  | "tasks"
  | "notes"
  | "lists"
  | "links"
  | "reminders"
  | "clipboard"
  | "thoughts"
  | "apps"
  | "settings";

export const ALL_TOOL_GROUPS: ToolGroup[] = [
  "core",
  "tasks",
  "notes",
  "lists",
  "links",
  "reminders",
  "clipboard",
  "thoughts",
  "apps",
  "settings",
];

export type ToolKind = "READ" | "UI" | "ACTION";

export interface ToolSpec {
  name: string;
  kind: ToolKind;
  group: ToolGroup;
  description: string;
  schema: string;
  destructive?: boolean;
}

export const TOOL_REGISTRY: ToolSpec[] = [
  // ---- core ----
  {
    name: "search",
    kind: "READ",
    group: "core",
    description: "Search across all workspaces for notes, tasks, lists, links, reminders, clips, thoughts, and apps.",
    schema: 'READ:{"tool":"search","query":"tax"}',
  },
  {
    name: "load_tools",
    kind: "READ",
    group: "core",
    description: "Load additional tool groups mid-turn (tasks, notes, lists, links, reminders, clipboard, thoughts, apps, settings).",
    schema: 'READ:{"tool":"load_tools","groups":["tasks","notes"]}',
  },
  {
    name: "navigate",
    kind: "UI",
    group: "core",
    description: "Navigate to any tab or item.",
    schema:
      'UI:{"tool":"navigate","tab":"TaskFlow"|"Notes"|"Lists"|"Links"|"Clipboard"|"Media"|"Vocabulary"|"Wheel Typer"|"Daily insights"|"Track record"|"Settings","id":null,"view":"today"|"overdue"|"upcoming"|"all"|null,"workspaceId":null,"folderId":null,"listId":null,"taskId":null,"noteId":null,"linkId":null,"reminderId":null,"mediaId":null}',
  },
  {
    name: "open_thoughts",
    kind: "UI",
    group: "core",
    description: "Open Thoughts drawer.",
    schema: 'UI:{"tool":"open_thoughts"}',
  },
  {
    name: "open_search",
    kind: "UI",
    group: "core",
    description: "Open global Search overlay.",
    schema: 'UI:{"tool":"open_search","query":"..."}',
  },
  {
    name: "read_aloud",
    kind: "UI",
    group: "core",
    description: "Read text aloud with speech synthesis.",
    schema: 'UI:{"tool":"read_aloud","text":"..."}',
  },
  {
    name: "stop_read_aloud",
    kind: "UI",
    group: "core",
    description: "Stop speech playback.",
    schema: 'UI:{"tool":"stop_read_aloud"}',
  },
  {
    name: "open_item",
    kind: "ACTION",
    group: "core",
    description: "Open a specific item across workspaces.",
    schema:
      'ACTION:{"type":"open_item","description":"Open item","data":{"kind":"note"|"task_list"|"task"|"list"|"reminder"|"link"|"media"|"greengo"|"sus"|"vocab","id":"..."}}',
  },
  {
    name: "switch_workspace",
    kind: "ACTION",
    group: "core",
    description: "Switch active workspace.",
    schema:
      'ACTION:{"type":"switch_workspace","description":"Switch workspace","data":{"workspaceId":"...","workspaceName":"..."}}',
  },
  {
    name: "move_item_to_workspace",
    kind: "ACTION",
    group: "core",
    description: "Move an item to another workspace.",
    schema:
      'ACTION:{"type":"move_item_to_workspace","description":"Move item","data":{"kind":"task"|"reminder"|"taskList"|"list"|"note"|"link"|"thought"|"clip"|"media"|"vocab","id":"...","targetWorkspaceId":"...","targetWorkspaceName":"..."}}',
  },
  {
    name: "export_backup",
    kind: "ACTION",
    group: "core",
    description: "Export full JSON backup.",
    schema: 'ACTION:{"type":"export_backup","description":"Export JSON backup","data":{}}',
  },

  // ---- tasks ----
  {
    name: "list_tasks",
    kind: "READ",
    group: "tasks",
    description: "List tasks and task lists across workspaces.",
    schema: 'READ:{"tool":"list_tasks","listId":null}',
  },
  {
    name: "create_task_list_folder",
    kind: "ACTION",
    group: "tasks",
    description: "Create task list folder.",
    schema:
      'ACTION:{"type":"create_task_list_folder","description":"Create folder","data":{"title":"...","parentFolderId":null,"parentFolderName":null,"workspaceId":"main"}}',
  },
  {
    name: "update_task_list_folder",
    kind: "ACTION",
    group: "tasks",
    description: "Rename or move task list folder.",
    schema:
      'ACTION:{"type":"update_task_list_folder","description":"Update folder","data":{"id":"...","title":"..."}}',
  },
  {
    name: "delete_task_list_folder",
    kind: "ACTION",
    group: "tasks",
    description: "Delete task list folder.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_task_list_folder","description":"Delete folder","data":{"id":"..."}}',
  },
  {
    name: "create_task_list",
    kind: "ACTION",
    group: "tasks",
    description: "Create a task list.",
    schema:
      'ACTION:{"type":"create_task_list","description":"Create task list","data":{"title":"...","folderId":null,"folderName":null,"workspaceId":"main"}}',
  },
  {
    name: "update_task_list",
    kind: "ACTION",
    group: "tasks",
    description: "Update or archive a task list.",
    schema:
      'ACTION:{"type":"update_task_list","description":"Update task list","data":{"id":"...","title":"...","folderId":null,"folderName":null,"archived":false}}',
  },
  {
    name: "delete_task_list",
    kind: "ACTION",
    group: "tasks",
    description: "Delete a task list.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_task_list","description":"Delete task list","data":{"id":"..."}}',
  },
  {
    name: "create_task",
    kind: "ACTION",
    group: "tasks",
    description: "Add a task or subtask.",
    schema:
      'ACTION:{"type":"create_task","description":"Add task","data":{"listId":null,"listName":null,"parentId":null,"parentTaskTitle":null,"title":"...","notes":"","dueDate":null,"priority":null,"tags":[],"workspaceId":"main"}}',
  },
  {
    name: "update_task",
    kind: "ACTION",
    group: "tasks",
    description: "Update, complete, or archive a task.",
    schema:
      'ACTION:{"type":"update_task","description":"Update task","data":{"id":"...","title":"...","notes":"...","completed":false,"dueDate":null,"priority":"high"|"medium"|"low"|null,"archived":false,"listId":"...","listName":null}}',
  },
  {
    name: "toggle_task",
    kind: "ACTION",
    group: "tasks",
    description: "Toggle task completion.",
    schema: 'ACTION:{"type":"toggle_task","description":"Toggle task","data":{"id":"..."}}',
  },
  {
    name: "reorder_tasks",
    kind: "ACTION",
    group: "tasks",
    description: "Reorder sibling tasks within a list.",
    schema:
      'ACTION:{"type":"reorder_tasks","description":"Reorder tasks","data":{"orderedIds":["..."],"workspaceId":"main","taskTitle":"..."}}',
  },
  {
    name: "delete_task",
    kind: "ACTION",
    group: "tasks",
    description: "Delete a task.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_task","description":"Delete task","data":{"id":"..."}}',
  },

  // ---- lists ----
  {
    name: "list_lists",
    kind: "READ",
    group: "lists",
    description: "List reusable copyable lists and their items.",
    schema: 'READ:{"tool":"list_lists","listId":null}',
  },
  {
    name: "create_list",
    kind: "ACTION",
    group: "lists",
    description: "Create a plain reusable list.",
    schema: 'ACTION:{"type":"create_list","description":"Create list","data":{"title":"...","workspaceId":"main"}}',
  },
  {
    name: "update_list",
    kind: "ACTION",
    group: "lists",
    description: "Rename a list.",
    schema: 'ACTION:{"type":"update_list","description":"Rename list","data":{"id":"...","title":"..."}}',
  },
  {
    name: "delete_list",
    kind: "ACTION",
    group: "lists",
    description: "Delete a list.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_list","description":"Delete list","data":{"id":"..."}}',
  },
  {
    name: "add_list_item",
    kind: "ACTION",
    group: "lists",
    description: "Add an item to a list.",
    schema:
      'ACTION:{"type":"add_list_item","description":"Add item","data":{"listId":null,"listName":null,"title":"","text":"..."}}',
  },
  {
    name: "update_list_item",
    kind: "ACTION",
    group: "lists",
    description: "Update a list item.",
    schema:
      'ACTION:{"type":"update_list_item","description":"Update item","data":{"id":"...","title":"...","text":"..."}}',
  },
  {
    name: "delete_list_item",
    kind: "ACTION",
    group: "lists",
    description: "Delete a list item.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_list_item","description":"Delete item","data":{"id":"..."}}',
  },

  // ---- notes ----
  {
    name: "get_note",
    kind: "READ",
    group: "notes",
    description: "Read full text of a note by id.",
    schema: 'READ:{"tool":"get_note","id":"<note id>"}',
  },
  {
    name: "list_notes",
    kind: "READ",
    group: "notes",
    description: "List notes and note folders.",
    schema: 'READ:{"tool":"list_notes","folderId":null}',
  },
  {
    name: "create_note_folder",
    kind: "ACTION",
    group: "notes",
    description: "Create note folder.",
    schema:
      'ACTION:{"type":"create_note_folder","description":"Create note folder","data":{"title":"...","parentFolderId":null,"parentFolderName":null,"workspaceId":"main"}}',
  },
  {
    name: "update_note_folder",
    kind: "ACTION",
    group: "notes",
    description: "Rename or move note folder.",
    schema:
      'ACTION:{"type":"update_note_folder","description":"Update note folder","data":{"id":"...","title":"..."}}',
  },
  {
    name: "delete_note_folder",
    kind: "ACTION",
    group: "notes",
    description: "Delete note folder.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_note_folder","description":"Delete note folder","data":{"id":"..."}}',
  },
  {
    name: "create_note",
    kind: "ACTION",
    group: "notes",
    description: "Create a note.",
    schema:
      'ACTION:{"type":"create_note","description":"Create note","data":{"title":"...","body":"...","folderId":null,"folderName":null,"tags":[],"workspaceId":"main"}}',
  },
  {
    name: "update_note",
    kind: "ACTION",
    group: "notes",
    description: "Edit or append to a note.",
    schema:
      'ACTION:{"type":"update_note","description":"Update note","data":{"id":"...","title":"...","body":"...","appendBody":"...","folderId":null,"folderName":null,"tags":[]}}',
  },
  {
    name: "delete_note",
    kind: "ACTION",
    group: "notes",
    description: "Delete a note.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_note","description":"Delete note","data":{"id":"..."}}',
  },

  // ---- links ----
  {
    name: "list_links",
    kind: "READ",
    group: "links",
    description: "List saved links and link folders.",
    schema: 'READ:{"tool":"list_links","folderId":null}',
  },
  {
    name: "create_link_folder",
    kind: "ACTION",
    group: "links",
    description: "Create link folder.",
    schema:
      'ACTION:{"type":"create_link_folder","description":"Create link folder","data":{"title":"...","parentFolderId":null,"parentFolderName":null,"workspaceId":"main"}}',
  },
  {
    name: "update_link_folder",
    kind: "ACTION",
    group: "links",
    description: "Rename or move link folder.",
    schema:
      'ACTION:{"type":"update_link_folder","description":"Update link folder","data":{"id":"...","title":"..."}}',
  },
  {
    name: "delete_link_folder",
    kind: "ACTION",
    group: "links",
    description: "Delete link folder.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_link_folder","description":"Delete link folder","data":{"id":"..."}}',
  },
  {
    name: "create_link",
    kind: "ACTION",
    group: "links",
    description: "Save a link.",
    schema:
      'ACTION:{"type":"create_link","description":"Save link","data":{"title":"...","url":"https://...","notes":"","folderId":null,"folderName":null,"tags":[],"workspaceId":"main"}}',
  },
  {
    name: "update_link",
    kind: "ACTION",
    group: "links",
    description: "Update a saved link.",
    schema:
      'ACTION:{"type":"update_link","description":"Update link","data":{"id":"...","title":"...","url":"...","notes":"...","folderId":null,"folderName":null}}',
  },
  {
    name: "delete_link",
    kind: "ACTION",
    group: "links",
    description: "Delete a link.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_link","description":"Delete link","data":{"id":"..."}}',
  },

  // ---- reminders ----
  {
    name: "list_reminders",
    kind: "READ",
    group: "reminders",
    description: "List reminders and reminder folders.",
    schema: 'READ:{"tool":"list_reminders","folderId":null}',
  },
  {
    name: "create_reminder_folder",
    kind: "ACTION",
    group: "reminders",
    description: "Create reminder folder.",
    schema:
      'ACTION:{"type":"create_reminder_folder","description":"Create reminder folder","data":{"title":"...","parentFolderId":null,"parentFolderName":null}}',
  },
  {
    name: "update_reminder_folder",
    kind: "ACTION",
    group: "reminders",
    description: "Rename or move reminder folder.",
    schema:
      'ACTION:{"type":"update_reminder_folder","description":"Update reminder folder","data":{"id":"...","title":"..."}}',
  },
  {
    name: "delete_reminder_folder",
    kind: "ACTION",
    group: "reminders",
    description: "Delete reminder folder.",
    destructive: true,
    schema:
      'ACTION:{"type":"delete_reminder_folder","description":"Delete reminder folder","data":{"id":"..."}}',
  },
  {
    name: "create_reminder",
    kind: "ACTION",
    group: "reminders",
    description: "Schedule a reminder.",
    schema:
      'ACTION:{"type":"create_reminder","description":"Set reminder","data":{"message":"...","triggerAt":"2026-11-24T09:00:00","toneId":"default"|"chime"|"soft"|"urgent","folderId":null,"folderName":null,"workspaceId":"main"}}',
  },
  {
    name: "update_reminder",
    kind: "ACTION",
    group: "reminders",
    description: "Update a reminder.",
    schema:
      'ACTION:{"type":"update_reminder","description":"Update reminder","data":{"id":"...","message":"...","triggerAt":"...","toneId":"default"|"chime"|"soft"|"urgent","folderId":null,"folderName":null}}',
  },
  {
    name: "dismiss_reminder",
    kind: "ACTION",
    group: "reminders",
    description: "Dismiss a reminder.",
    schema: 'ACTION:{"type":"dismiss_reminder","description":"Dismiss reminder","data":{"id":"..."}}',
  },
  {
    name: "delete_reminder",
    kind: "ACTION",
    group: "reminders",
    description: "Delete a reminder.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_reminder","description":"Delete reminder","data":{"id":"..."}}',
  },

  // ---- clipboard ----
  {
    name: "list_clips",
    kind: "READ",
    group: "clipboard",
    description: "List saved clipboard clips.",
    schema: 'READ:{"tool":"list_clips"}',
  },
  {
    name: "copy_text",
    kind: "ACTION",
    group: "clipboard",
    description: "Copy text to system clipboard (and optionally Clipboard tab).",
    schema:
      'ACTION:{"type":"copy_text","description":"Copy text","data":{"text":"...","saveToClipboardTab":true,"workspaceId":"main"}}',
  },
  {
    name: "paste_from_system_clipboard",
    kind: "ACTION",
    group: "clipboard",
    description: "Paste system clipboard into a clip, note, task, or link.",
    schema:
      'ACTION:{"type":"paste_from_system_clipboard","description":"Paste clipboard","data":{"target":"clipboard"|"note"|"task"|"link","folderId":null,"folderName":null,"listId":null,"listName":null,"title":"","workspaceId":"main"}}',
  },
  {
    name: "save_clip",
    kind: "ACTION",
    group: "clipboard",
    description: "Save text to Clipboard tab.",
    schema: 'ACTION:{"type":"save_clip","description":"Save clip","data":{"text":"...","workspaceId":"main"}}',
  },
  {
    name: "delete_clip",
    kind: "ACTION",
    group: "clipboard",
    description: "Delete a clipboard clip.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_clip","description":"Delete clip","data":{"id":"..."}}',
  },
  {
    name: "clear_clips",
    kind: "ACTION",
    group: "clipboard",
    description: "Clear all saved clipboard clips.",
    destructive: true,
    schema: 'ACTION:{"type":"clear_clips","description":"Clear all clips","data":{}}',
  },
  {
    name: "paste_clip_to_item",
    kind: "ACTION",
    group: "clipboard",
    description: "Convert a saved clip into a note, task, or link.",
    schema:
      'ACTION:{"type":"paste_clip_to_item","description":"Paste clip","data":{"clipId":"...","target":"note"|"task"|"link","folderId":null,"folderName":null,"listId":null,"listName":null,"title":""}}',
  },

  // ---- thoughts ----
  {
    name: "list_thoughts",
    kind: "READ",
    group: "thoughts",
    description: "List saved quick thoughts.",
    schema: 'READ:{"tool":"list_thoughts"}',
  },
  {
    name: "create_thought",
    kind: "ACTION",
    group: "thoughts",
    description: "Save a quick thought.",
    schema: 'ACTION:{"type":"create_thought","description":"Save thought","data":{"text":"...","workspaceId":"main"}}',
  },
  {
    name: "update_thought",
    kind: "ACTION",
    group: "thoughts",
    description: "Edit a quick thought.",
    schema: 'ACTION:{"type":"update_thought","description":"Edit thought","data":{"id":"...","text":"..."}}',
  },
  {
    name: "delete_thought",
    kind: "ACTION",
    group: "thoughts",
    description: "Delete a thought.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_thought","description":"Delete thought","data":{"id":"..."}}',
  },
  {
    name: "promote_thought_to_task",
    kind: "ACTION",
    group: "thoughts",
    description: "Turn a thought into a task.",
    schema:
      'ACTION:{"type":"promote_thought_to_task","description":"Turn thought into task","data":{"thoughtId":"...","listId":null,"listName":null}}',
  },

  // ---- apps (Greengo, Sus-app, Vocabulary & Dictionary) ----
  {
    name: "list_greengo_problems",
    kind: "READ",
    group: "apps",
    description: "List or inspect Greengo decision problems.",
    schema: 'READ:{"tool":"list_greengo_problems","id":null}',
  },
  {
    name: "list_sus_cases",
    kind: "READ",
    group: "apps",
    description: "List or inspect Sus-app cases.",
    schema: 'READ:{"tool":"list_sus_cases","id":null}',
  },
  {
    name: "list_vocabulary",
    kind: "READ",
    group: "apps",
    description: "List saved vocabulary words.",
    schema: 'READ:{"tool":"list_vocabulary","query":""}',
  },
  {
    name: "lookup_dictionary",
    kind: "READ",
    group: "apps",
    description: "Look up a word/acronym in Panga Dictionary.",
    schema: 'READ:{"tool":"lookup_dictionary","word":"ephemeral"}',
  },
  {
    name: "create_greengo_problem",
    kind: "ACTION",
    group: "apps",
    description: "Create a Greengo problem.",
    schema:
      'ACTION:{"type":"create_greengo_problem","description":"Create Greengo problem","data":{"statement":"...","context":"","mode":"yes_no"|"solutions"|"pick_one","options":[{"title":"...","summary":""}]}}',
  },
  {
    name: "add_greengo_option",
    kind: "ACTION",
    group: "apps",
    description: "Add an option to a Greengo problem.",
    schema:
      'ACTION:{"type":"add_greengo_option","description":"Add option","data":{"problemId":"...","title":"...","summary":""}}',
  },
  {
    name: "add_greengo_case",
    kind: "ACTION",
    group: "apps",
    description: "Add a supporting/denouncing case to a Greengo option.",
    schema:
      'ACTION:{"type":"add_greengo_case","description":"Add case","data":{"problemId":"...","optionId":"...","side":"support"|"denounce","text":"..."}}',
  },
  {
    name: "approve_greengo_suggestion",
    kind: "ACTION",
    group: "apps",
    description: "Approve Greengo AI suggestion.",
    schema:
      'ACTION:{"type":"approve_greengo_suggestion","description":"Approve suggestion","data":{"problemId":"...","suggestionId":"..."}}',
  },
  {
    name: "dismiss_greengo_suggestion",
    kind: "ACTION",
    group: "apps",
    description: "Dismiss Greengo AI suggestion.",
    schema:
      'ACTION:{"type":"dismiss_greengo_suggestion","description":"Dismiss suggestion","data":{"problemId":"...","suggestionId":"..."}}',
  },
  {
    name: "analyze_greengo_problem",
    kind: "ACTION",
    group: "apps",
    description: "Run Greengo AI analysis.",
    schema:
      'ACTION:{"type":"analyze_greengo_problem","description":"Analyze Greengo problem","data":{"problemId":"...","focusOptionId":null}}',
  },
  {
    name: "delete_greengo_problem",
    kind: "ACTION",
    group: "apps",
    description: "Delete a Greengo problem.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_greengo_problem","description":"Delete Greengo problem","data":{"id":"..."}}',
  },
  {
    name: "create_sus_case",
    kind: "ACTION",
    group: "apps",
    description: "Create a Sus-app case.",
    schema:
      'ACTION:{"type":"create_sus_case","description":"Create Sus-app case","data":{"subject":"...","subjectType":"person"|"product"|"situation","claim":"..."}}',
  },
  {
    name: "add_sus_argument",
    kind: "ACTION",
    group: "apps",
    description: "Add argument to a Sus-app case.",
    schema:
      'ACTION:{"type":"add_sus_argument","description":"Add argument","data":{"caseId":"...","side":"support"|"non_support","text":"..."}}',
  },
  {
    name: "approve_sus_suggestion",
    kind: "ACTION",
    group: "apps",
    description: "Approve Sus-app AI suggestion.",
    schema:
      'ACTION:{"type":"approve_sus_suggestion","description":"Approve suggestion","data":{"caseId":"...","suggestionId":"..."}}',
  },
  {
    name: "dismiss_sus_suggestion",
    kind: "ACTION",
    group: "apps",
    description: "Dismiss Sus-app AI suggestion.",
    schema:
      'ACTION:{"type":"dismiss_sus_suggestion","description":"Dismiss suggestion","data":{"caseId":"...","suggestionId":"..."}}',
  },
  {
    name: "analyze_sus_case",
    kind: "ACTION",
    group: "apps",
    description: "Run Sus-app AI scoring.",
    schema: 'ACTION:{"type":"analyze_sus_case","description":"Analyze Sus-app case","data":{"caseId":"..."}}',
  },
  {
    name: "delete_sus_case",
    kind: "ACTION",
    group: "apps",
    description: "Delete a Sus-app case.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_sus_case","description":"Delete Sus-app case","data":{"id":"..."}}',
  },
  {
    name: "save_vocab_word",
    kind: "ACTION",
    group: "apps",
    description: "Save a vocabulary word.",
    schema:
      'ACTION:{"type":"save_vocab_word","description":"Save vocabulary word","data":{"word":"...","notes":"","learnedDate":null,"workspaceId":"main"}}',
  },
  {
    name: "delete_vocab_word",
    kind: "ACTION",
    group: "apps",
    description: "Delete a vocabulary word.",
    destructive: true,
    schema: 'ACTION:{"type":"delete_vocab_word","description":"Delete vocabulary word","data":{"id":"..."}}',
  },

  // ---- settings ----
  {
    name: "update_settings",
    kind: "ACTION",
    group: "settings",
    description: "Update theme, notification preferences, or Orb size.",
    schema:
      'ACTION:{"type":"update_settings","description":"Update settings","data":{"theme":"light"|"dark","reminderSoundEnabled":true,"osNotificationsEnabled":true,"notificationTone":"default"|"chime"|"soft"|"urgent","orbSize":"M"|"L"|"XL"}}',
  },
];

const GROUP_KEYWORDS: Array<[Exclude<ToolGroup, "core">, RegExp]> = [
  [
    "tasks",
    /\b(task|tasks|todo|to-do|subtask|tick|check off|complete|completed|due|overdue|sprint|tasklist|task list|chore|chores|errand|sweep|mop|clean)\b/i,
  ],
  [
    "notes",
    /\b(note|notes|journal|memo|write down|draft|summary|summarize|append|doc|docs|document|roadmap)\b/i,
  ],
  [
    "lists",
    /\b(list|lists|checklist|groceries|grocery|shopping|packing|item|items)\b/i,
  ],
  [
    "links",
    /\b(link|links|url|urls|bookmark|bookmarks|website|site|http|https)\b/i,
  ],
  [
    "reminders",
    /\b(remind|reminder|reminders|alarm|alert|notify|notification|tomorrow|tonight|morning|evening|schedule)\b/i,
  ],
  [
    "clipboard",
    /\b(clip|clips|clipboard|copy|copied|paste|pasted)\b/i,
  ],
  [
    "thoughts",
    /\b(thought|thoughts|brainstorm|idea|ideas|promote)\b/i,
  ],
  [
    "apps",
    /\b(vocab|vocabulary|word|words|define|definition|dictionary|slang|acronym|greengo|sus|suspicious|red flag|decision)\b/i,
  ],
  [
    "settings",
    /\b(setting|settings|theme|dark|light|orb|sound|tone|volume|notification tone)\b/i,
  ],
];

export function selectToolGroups(
  currentRoute = "/home",
  userText = ""
): Set<ToolGroup> {
  const groups = new Set<ToolGroup>(["core"]);
  const route = currentRoute.toLowerCase();

  if (route.includes("tab=notes")) {
    groups.add("notes");
    groups.add("lists");
  } else if (route.includes("tab=lists")) {
    groups.add("lists");
    groups.add("notes");
  } else if (route.includes("tab=links")) {
    groups.add("links");
  } else if (
    route.includes("tab=reminders") ||
    route.includes("view=today") ||
    route.includes("view=overdue") ||
    route.includes("view=upcoming")
  ) {
    groups.add("reminders");
    groups.add("tasks");
  } else if (route.includes("tab=clipboard")) {
    groups.add("clipboard");
  } else if (
    route.includes("tab=vocabulary") ||
    route.includes("tab=apps") ||
    route.includes("tab=greengo") ||
    route.includes("tab=sus")
  ) {
    groups.add("apps");
  } else if (route.startsWith("/settings") || route.startsWith("/customize")) {
    groups.add("settings");
  } else if (route.startsWith("/home")) {
    groups.add("tasks");
  }

  const text = userText.trim();
  if (text) {
    for (const [group, re] of GROUP_KEYWORDS) {
      if (re.test(text)) {
        groups.add(group);
      }
    }
  }

  return groups;
}

export function formatToolSchemasForGroups(activeGroups: Iterable<ToolGroup>): string {
  const groupSet = new Set<ToolGroup>(activeGroups);
  groupSet.add("core");

  const selected = TOOL_REGISTRY.filter((t) => groupSet.has(t.group));
  const reads = selected.filter((t) => t.kind === "READ").map((t) => t.schema);
  const uis = selected.filter((t) => t.kind === "UI").map((t) => t.schema);
  const actions = selected.filter((t) => t.kind === "ACTION").map((t) => t.schema);

  const missingGroups = ALL_TOOL_GROUPS.filter((g) => !groupSet.has(g));
  const missingHint =
    missingGroups.length > 0
      ? `\nNeed tools from another section (${missingGroups.join(", ")})? Call READ:{"tool":"load_tools","groups":[...]} first.`
      : "";

  return [
    `1. READ tools (auto-run before answering):`,
    ...reads,
    `If you emit READ: lines, wait for results before emitting ACTION: lines that depend on unknown IDs.${missingHint}`,
    ``,
    `2. UI tools (auto-run immediately):`,
    ...uis,
    ``,
    `3. ACTION proposals (explain briefly in prose, then append ACTION: lines parent-first):`,
    ...actions,
  ].join("\n");
}

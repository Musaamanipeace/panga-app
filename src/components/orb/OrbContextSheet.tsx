import { useEffect, useRef, useState } from "react";
import { useInRouterContext, useLocation } from "react-router-dom";
import { HOME_TABS } from "../../shortcuts";
import type { OrbSide } from "./orbPrefs";
import {
  getEffectiveOverlayState,
  OVERLAY_STATE_EVENT,
  type OverlayState,
} from "./orbCompose";

interface Props {
  open: boolean;
  side: OrbSide;
  onClose: () => void;
  onBack?: () => void;
  onOpenChat: () => void;
  onOpenGoTo: () => void;
}

interface ContextActionItem {
  id: string;
  label: string;
  sublabel?: string;
  danger?: boolean;
  run: () => void;
}

function resolveHomeTab(pathname: string, search: string): string | null {
  if (pathname !== "/home") return null;
  const tabParam = new URLSearchParams(search).get("tab");
  return HOME_TABS.some((t) => t.id === tabParam) ? tabParam : "Task lists";
}

function RouterLocationReader({
  onChange,
}: {
  onChange: (loc: { pathname: string; search: string }) => void;
}) {
  const loc = useLocation();
  useEffect(() => {
    onChange({ pathname: loc.pathname, search: loc.search });
  }, [loc.pathname, loc.search, onChange]);
  return null;
}

function dispatchDomainAction(domain: string, action: string) {
  window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain, action } }));
}

function dispatchEditorAction(action: string) {
  window.dispatchEvent(new CustomEvent("panga-thought-editor-command", { detail: { action } }));
}

export default function OrbContextSheet({
  open,
  side,
  onClose,
  onBack,
  onOpenChat,
  onOpenGoTo,
}: Props) {
  const inRouter = useInRouterContext();
  const [routeLoc, setRouteLoc] = useState(() => ({
    pathname: typeof window !== "undefined" ? window.location.pathname : "/home",
    search: typeof window !== "undefined" ? window.location.search : "",
  }));
  const [overlays, setOverlays] = useState<OverlayState>(() => getEffectiveOverlayState());
  const sheetRef = useRef<HTMLDivElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const skipRestoreFocusRef = useRef(false);

  useEffect(() => {
    const sync = () => setOverlays(getEffectiveOverlayState());
    window.addEventListener(OVERLAY_STATE_EVENT, sync);
    window.addEventListener("panga-thought-editor-state", sync);
    return () => {
      window.removeEventListener(OVERLAY_STATE_EVENT, sync);
      window.removeEventListener("panga-thought-editor-state", sync);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      if (!skipRestoreFocusRef.current) {
        const prev = lastFocusedRef.current;
        if (prev && prev.isConnected) prev.focus();
      }
      skipRestoreFocusRef.current = false;
      lastFocusedRef.current = null;
      return;
    }
    skipRestoreFocusRef.current = false;
    lastFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!inRouter && typeof window !== "undefined") {
      setRouteLoc({ pathname: window.location.pathname, search: window.location.search });
    }
    setOverlays(getEffectiveOverlayState());
    const focusTimer = window.setTimeout(() => {
      sheetRef.current?.focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab" && sheetRef.current) {
        const focusables = [...sheetRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )].filter((el) => el.offsetParent !== null || document.activeElement === el);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === sheetRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, inRouter, onClose]);

  if (!open) return null;

  const activeOverlays = getEffectiveOverlayState();
  const isThoughtEditor = activeOverlays.thoughtEditor || overlays.thoughtEditor;
  const isThoughtTrain = activeOverlays.thoughtTrain || overlays.thoughtTrain;
  const isAssistantChat = activeOverlays.assistantChat || overlays.assistantChat;
  const isGlobalSearch = activeOverlays.globalSearch || overlays.globalSearch;
  const currentTab = resolveHomeTab(routeLoc.pathname, routeLoc.search);

  let screenLabel = "This screen";
  let actions: ContextActionItem[] = [];

  if (isThoughtEditor) {
    screenLabel = "Thought editor";
    actions = [
      {
        id: "dictate",
        label: "Dictate",
        sublabel: "Insert speech at the caret",
        run: () => dispatchEditorAction("dictate"),
      },
      {
        id: "word_back",
        label: "Word back",
        sublabel: "Move caret one word left",
        run: () => dispatchEditorAction("word_back"),
      },
      {
        id: "word_forward",
        label: "Word forward",
        sublabel: "Move caret one word right",
        run: () => dispatchEditorAction("word_forward"),
      },
      {
        id: "save",
        label: "Save thought",
        sublabel: "Save changes to this thought",
        run: () => dispatchEditorAction("save"),
      },
      {
        id: "close",
        label: "Close editor",
        sublabel: "Close the Thought editor",
        run: () => dispatchEditorAction("close"),
      },
    ];
  } else if (isThoughtTrain) {
    screenLabel = "Thought train";
    actions = [
      {
        id: "write_thought",
        label: "Write thought",
        sublabel: "Scroll to the thought box to type or dictate",
        run: () => dispatchDomainAction("thought_train", "write_thought"),
      },
      {
        id: "dictate_thought",
        label: "Dictate thought",
        sublabel: "Speak directly into the thought box",
        run: () => dispatchDomainAction("thought_train", "dictate_thought"),
      },
      {
        id: "proofread",
        label: "Proofread draft",
        sublabel: "Check grammar & spelling on the current draft",
        run: () => dispatchDomainAction("thought_train", "proofread"),
      },
      {
        id: "close",
        label: "Close Thought train",
        sublabel: "Return to the screen behind Thought train",
        run: () => dispatchDomainAction("thought_train", "close"),
      },
    ];
  } else if (isAssistantChat) {
    screenLabel = "Assistant chat";
    actions = [
      {
        id: "write_message",
        label: "Write message",
        sublabel: "Scroll to the message box to type or dictate",
        run: () => dispatchDomainAction("assistant", "write_message"),
      },
      {
        id: "dictate_message",
        label: "Dictate message",
        sublabel: "Speak into the assistant message box",
        run: () => dispatchDomainAction("assistant", "dictate_message"),
      },
      {
        id: "new_conversation",
        label: "New conversation",
        sublabel: "Start a fresh assistant thread",
        run: () => dispatchDomainAction("assistant", "new_conversation"),
      },
      {
        id: "close",
        label: "Close assistant",
        sublabel: "Hide the Assistant sheet",
        run: () => dispatchDomainAction("assistant", "close"),
      },
    ];
  } else if (isGlobalSearch) {
    screenLabel = "Search";
    actions = [
      {
        id: "focus_search",
        label: "Focus search box",
        sublabel: "Jump to the search query field",
        run: () => dispatchDomainAction("search", "focus_search"),
      },
      {
        id: "clear_query",
        label: "Clear query",
        sublabel: "Reset the current search text",
        run: () => dispatchDomainAction("search", "clear_query"),
      },
      {
        id: "close",
        label: "Close search",
        sublabel: "Dismiss Global search",
        run: () => dispatchDomainAction("search", "close"),
      },
    ];
  } else if (routeLoc.pathname === "/apps") {
    const rawApp = new URLSearchParams(routeLoc.search).get("app");
    const appTab = rawApp === "sus" || rawApp === "vocabulary" ? rawApp : "greengo";
    if (appTab === "sus") {
      screenLabel = "Sus-app actions";
      actions = [
        {
          id: "new_sus",
          label: "New Sus-app case",
          sublabel: "Open a new suspiciousness check",
          run: () => dispatchDomainAction("panga_apps", "new_sus"),
        },
        {
          id: "switch_greengo",
          label: "Open Greengo",
          sublabel: "Switch to Greengo decisions",
          run: () => dispatchDomainAction("panga_apps", "switch_greengo"),
        },
        {
          id: "switch_vocabulary",
          label: "Open Vocabulary & Dictionary",
          sublabel: "Switch to daily vocabulary & offline dictionary",
          run: () => dispatchDomainAction("panga_apps", "switch_vocabulary"),
        },
      ];
    } else if (appTab === "vocabulary") {
      screenLabel = "Vocabulary & Dictionary actions";
      actions = [
        {
          id: "switch_greengo",
          label: "Open Greengo",
          sublabel: "Switch to Greengo decisions",
          run: () => dispatchDomainAction("panga_apps", "switch_greengo"),
        },
        {
          id: "switch_sus",
          label: "Open Sus-app",
          sublabel: "Switch to Sus-app red-flag checks",
          run: () => dispatchDomainAction("panga_apps", "switch_sus"),
        },
      ];
    } else {
      screenLabel = "Greengo actions";
      actions = [
        {
          id: "new_greengo",
          label: "New Greengo problem",
          sublabel: "Start a fresh problem statement & option cards",
          run: () => dispatchDomainAction("panga_apps", "new_greengo"),
        },
        {
          id: "switch_sus",
          label: "Open Sus-app",
          sublabel: "Switch to Sus-app red-flag checks",
          run: () => dispatchDomainAction("panga_apps", "switch_sus"),
        },
        {
          id: "switch_vocabulary",
          label: "Open Vocabulary & Dictionary",
          sublabel: "Switch to daily vocabulary & offline dictionary",
          run: () => dispatchDomainAction("panga_apps", "switch_vocabulary"),
        },
      ];
    }
  } else if (routeLoc.pathname === "/settings") {
    screenLabel = "Settings";
    actions = [
      {
        id: "jump_ai",
        label: "Jump to AI assistant",
        sublabel: "Configure AI keys and autonomy",
        run: () => dispatchDomainAction("settings", "jump_ai"),
      },
      {
        id: "jump_orb",
        label: "Jump to Orb remote",
        sublabel: "Customize Orb size, handedness & ring",
        run: () => dispatchDomainAction("settings", "jump_orb"),
      },
      {
        id: "jump_drive",
        label: "Jump to Drive sync",
        sublabel: "JSON backup & Google Drive sync",
        run: () => dispatchDomainAction("settings", "jump_drive"),
      },
      {
        id: "jump_voice",
        label: "Jump to Voice & Speech",
        sublabel: "Offline Whisper & voice recognition",
        run: () => dispatchDomainAction("settings", "jump_voice"),
      },
      {
        id: "restore_templates",
        label: "Restore starter templates",
        sublabel: "Restore deleted default workspaces",
        run: () => dispatchDomainAction("settings", "restore_templates"),
      },
    ];
  } else if (currentTab === "Notes") {
    screenLabel = "Notes actions";
    actions = [
      {
        id: "add_note",
        label: "Add note",
        sublabel: "Start a fresh blank note",
        run: () => dispatchDomainAction("notes", "add_note"),
      },
      {
        id: "add_folder",
        label: "Add note folder",
        sublabel: "Open folders and create a new folder",
        run: () => dispatchDomainAction("notes", "add_folder"),
      },
      {
        id: "save_note",
        label: "Save note",
        sublabel: "Save changes to the open note",
        run: () => dispatchDomainAction("notes", "save_note"),
      },
      {
        id: "read_aloud",
        label: "Read aloud",
        sublabel: "Listen to the open note",
        run: () => dispatchDomainAction("notes", "read_aloud"),
      },
      {
        id: "proofread",
        label: "Proofread",
        sublabel: "Check grammar & spelling",
        run: () => dispatchDomainAction("notes", "proofread"),
      },
      {
        id: "export_note",
        label: "Export note",
        sublabel: "Download or save note to Google Drive",
        run: () => dispatchDomainAction("notes", "export_note"),
      },
      {
        id: "delete_note",
        label: "Delete note",
        sublabel: "Remove or clear the open note",
        danger: true,
        run: () => dispatchDomainAction("notes", "delete_note"),
      },
    ];
  } else if (currentTab === "Task lists") {
    screenLabel = "Tasks actions";
    actions = [
      {
        id: "add_task",
        label: "Add task",
        sublabel: "Focus the new task input",
        run: () => dispatchDomainAction("tasks", "add_task"),
      },
      {
        id: "new_list",
        label: "New task list",
        sublabel: "Create a new task list",
        run: () => dispatchDomainAction("tasks", "new_list"),
      },
      {
        id: "tick_next",
        label: "Tick next task",
        sublabel: "Complete the next active task",
        run: () => dispatchDomainAction("tasks", "tick_next"),
      },
      {
        id: "copy_list",
        label: "Copy task list",
        sublabel: "Copy the open list as Markdown",
        run: () => dispatchDomainAction("tasks", "copy_list"),
      },
      {
        id: "back_to_lists",
        label: "Back to lists",
        sublabel: "Return to all task lists",
        run: () => dispatchDomainAction("tasks", "back_to_lists"),
      },
    ];
  } else if (currentTab === "Lists") {
    screenLabel = "Lists actions";
    actions = [
      {
        id: "add_item",
        label: "Add item",
        sublabel: "Focus the new item input",
        run: () => dispatchDomainAction("lists", "add_item"),
      },
      {
        id: "new_list",
        label: "New list",
        sublabel: "Create a new reusable list",
        run: () => dispatchDomainAction("lists", "new_list"),
      },
      {
        id: "copy_list",
        label: "Copy list",
        sublabel: "Copy the open list and its items",
        run: () => dispatchDomainAction("lists", "copy_list"),
      },
      {
        id: "back_to_lists",
        label: "Back to lists",
        sublabel: "Return to all saved lists",
        run: () => dispatchDomainAction("lists", "back_to_lists"),
      },
    ];
  } else if (currentTab === "Reminders") {
    screenLabel = "Reminders actions";
    actions = [
      {
        id: "add_reminder",
        label: "Add reminder",
        sublabel: "Focus the new reminder field",
        run: () => dispatchDomainAction("reminders", "add_reminder"),
      },
      {
        id: "toggle_more",
        label: "Toggle more options",
        sublabel: "Show or hide date, time & repeat options",
        run: () => dispatchDomainAction("reminders", "toggle_more"),
      },
      {
        id: "add_folder",
        label: "Add reminder folder",
        sublabel: "Create a new reminder folder",
        run: () => dispatchDomainAction("reminders", "add_folder"),
      },
      {
        id: "cycle_view",
        label: "Switch view",
        sublabel: "Cycle Today, Overdue, Upcoming & All",
        run: () => dispatchDomainAction("reminders", "cycle_view"),
      },
      {
        id: "import_ics",
        label: "Import .ics / .zip",
        sublabel: "Import calendar events from a file",
        run: () => dispatchDomainAction("reminders", "import_ics"),
      },
    ];
  } else if (currentTab === "Links") {
    screenLabel = "Links actions";
    actions = [
      {
        id: "add_link",
        label: "Add link",
        sublabel: "Open the Add link form",
        run: () => dispatchDomainAction("links", "add_link"),
      },
      {
        id: "add_folder",
        label: "Add link folder",
        sublabel: "Create a new link folder",
        run: () => dispatchDomainAction("links", "add_folder"),
      },
    ];
  } else if (currentTab === "Clipboard") {
    screenLabel = "Clipboard actions";
    actions = [
      {
        id: "paste_clipboard",
        label: "Paste from clipboard",
        sublabel: "Save clipboard text right now",
        run: () => dispatchDomainAction("clipboard", "paste_clipboard"),
      },
      {
        id: "save_latest_note",
        label: "Save latest as note",
        sublabel: "Turn the newest clip into a note",
        run: () => dispatchDomainAction("clipboard", "save_latest_note"),
      },
      {
        id: "save_latest_task",
        label: "Save latest as task",
        sublabel: "Turn the newest clip into a task",
        run: () => dispatchDomainAction("clipboard", "save_latest_task"),
      },
      {
        id: "clear",
        label: "Clear clipboard",
        sublabel: "Remove all saved clips",
        danger: true,
        run: () => dispatchDomainAction("clipboard", "clear"),
      },
    ];
  } else if (currentTab === "Media") {
    screenLabel = "Media actions";
    actions = [
      {
        id: "add_file",
        label: "Add file",
        sublabel: "Upload an image, audio, or text file",
        run: () => dispatchDomainAction("media", "add_file"),
      },
      {
        id: "upload_pending",
        label: "Upload pending to Drive",
        sublabel: "Push locally cached files to Google Drive",
        run: () => dispatchDomainAction("media", "upload_pending"),
      },
      {
        id: "cycle_filter",
        label: "Cycle media filter",
        sublabel: "Switch between All, Images, Audio & Text",
        run: () => dispatchDomainAction("media", "cycle_filter"),
      },
    ];
  } else if (currentTab === "Daily insights") {
    screenLabel = "Daily insights actions";
    actions = [
      {
        id: "refresh",
        label: "Refresh insights",
        sublabel: "Generate or update today's briefing",
        run: () => dispatchDomainAction("insights", "refresh"),
      },
      {
        id: "toggle_history",
        label: "Toggle past briefings",
        sublabel: "Show or hide previous daily briefings",
        run: () => dispatchDomainAction("insights", "toggle_history"),
      },
    ];
  } else if (currentTab === "Track record") {
    screenLabel = "Track record actions";
    actions = [
      {
        id: "ai_check",
        label: "Run AI check",
        sublabel: "Audit completed tasks & open gaps",
        run: () => dispatchDomainAction("track_record", "ai_check"),
      },
      {
        id: "cycle_period",
        label: "Cycle time window",
        sublabel: "Switch Today, 7 days, 30 days & All time",
        run: () => dispatchDomainAction("track_record", "cycle_period"),
      },
    ];
  }

  function runSheetAction(fn: () => void) {
    skipRestoreFocusRef.current = true;
    onClose();
    fn();
  }

  function handleBack() {
    skipRestoreFocusRef.current = true;
    onBack?.();
  }

  return (
    <div
      className={`pg-orb-sheet-backdrop pg-orb-sheet-side-${side}`}
      role="dialog"
      aria-modal="true"
      aria-label="This screen actions"
      onClick={onClose}
    >
      {inRouter && <RouterLocationReader onChange={setRouteLoc} />}
      <div ref={sheetRef} tabIndex={-1} className="pg-orb-sheet sweep-on-mount" onClick={(e) => e.stopPropagation()}>
        <header className="pg-orb-sheet-header">
          {onBack && (
            <button
              type="button"
              className="orb-sheet-back btn-secondary btn-small clickable"
              aria-label="Back to Orb remote"
              onClick={handleBack}
            >
              ← Back
            </button>
          )}
          <h2>{screenLabel}</h2>
          <button
            type="button"
            className="modal-close-x clickable"
            aria-label="Close This screen"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="pg-orb-sheet-body">
          {actions.length > 0 ? (
            <ul className="pg-orb-sheet-list">
              {actions.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`pg-orb-sheet-row clickable${item.danger ? " pg-orb-sheet-row-danger" : ""}`}
                    onClick={() => runSheetAction(item.run)}
                  >
                    <span className="pg-orb-sheet-row-title">{item.label}</span>
                    {item.sublabel && <span className="pg-orb-sheet-row-sub">{item.sublabel}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <p className="pg-muted" style={{ margin: 0 }}>
                No screen-specific actions on {currentTab ?? "this screen"}. Use Go to to switch sections or Chat to ask Panga.
              </p>
              <button
                type="button"
                className="pg-orb-sheet-row clickable"
                onClick={() => runSheetAction(onOpenGoTo)}
              >
                <span className="pg-orb-sheet-row-title">Go to section or workspace</span>
              </button>
              <button
                type="button"
                className="pg-orb-sheet-row clickable"
                onClick={() => runSheetAction(onOpenChat)}
              >
                <span className="pg-orb-sheet-row-title">Open Assistant chat</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import {
  getHistoryState,
  redo,
  subscribeHistory,
  undo,
  type HistoryState,
} from "../data/history";
import { useQuickActionsPrefs } from "../data/quickActionsPrefs";
import { isEditableTarget } from "../shortcuts";

let globalShortcutRefCount = 0;
let globalAnnouncement = "";
const announcementListeners = new Set<() => void>();

function setGlobalAnnouncement(msg: string) {
  globalAnnouncement = msg;
  for (const l of announcementListeners) l();
}

async function performUndo() {
  const res = await undo();
  if (res.ok && res.label) {
    setGlobalAnnouncement(`Undid: ${res.label}`);
  }
}

async function performRedo() {
  const res = await redo();
  if (res.ok && res.label) {
    setGlobalAnnouncement(`Redid: ${res.label}`);
  }
}

function handleGlobalHistoryKeydown(e: KeyboardEvent) {
  if (e.defaultPrevented) return;
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  if (isEditableTarget(e.target)) return;

  const key = e.key.toLowerCase();
  if (key === "z" && !e.shiftKey) {
    const state = getHistoryState();
    if (!state.canUndo) return;
    e.preventDefault();
    void performUndo();
  } else if ((key === "z" && e.shiftKey) || (key === "y" && !e.shiftKey && e.ctrlKey && !e.metaKey)) {
    const state = getHistoryState();
    if (!state.canRedo) return;
    e.preventDefault();
    void performRedo();
  }
}

/**
 * Registers global Ctrl/Cmd+Z (undo) and Ctrl/Cmd+Shift+Z (redo) keyboard shortcuts
 * (ignored inside editable inputs, textareas, selects, and contenteditable regions).
 * Safe to call from multiple components via reference counting.
 */
export function useGlobalHistoryShortcuts(): void {
  useEffect(() => {
    if (globalShortcutRefCount === 0) {
      window.addEventListener("keydown", handleGlobalHistoryKeydown);
    }
    globalShortcutRefCount++;
    return () => {
      globalShortcutRefCount = Math.max(0, globalShortcutRefCount - 1);
      if (globalShortcutRefCount === 0) {
        window.removeEventListener("keydown", handleGlobalHistoryKeydown);
      }
    };
  }, []);
}

export function UndoRedoButtons() {
  const prefs = useQuickActionsPrefs();
  const [history, setHistory] = useState<HistoryState>(() => getHistoryState());
  const [announcement, setAnnouncement] = useState<string>(() => globalAnnouncement);

  useGlobalHistoryShortcuts();

  useEffect(() => {
    setHistory(getHistoryState());
    return subscribeHistory(() => setHistory(getHistoryState()));
  }, []);

  useEffect(() => {
    const syncAnnouncement = () => setAnnouncement(globalAnnouncement);
    announcementListeners.add(syncAnnouncement);
    return () => {
      announcementListeners.delete(syncAnnouncement);
    };
  }, []);

  if (!prefs.undoRedo) {
    return (
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    );
  }

  const undoTitle = history.undoLabel ? `Undo: ${history.undoLabel}` : "Nothing to undo";
  const redoTitle = history.redoLabel ? `Redo: ${history.redoLabel}` : "Nothing to redo";

  return (
    <div className="sk-history-actions" role="group" aria-label="Undo and redo">
      <button
        type="button"
        className="sk-history-btn clickable"
        disabled={!history.canUndo}
        aria-label={undoTitle}
        title={undoTitle}
        onClick={() => void performUndo()}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
        </svg>
      </button>
      <button
        type="button"
        className="sk-history-btn clickable"
        disabled={!history.canRedo}
        aria-label={redoTitle}
        title={redoTitle}
        onClick={() => void performRedo()}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
        </svg>
      </button>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </div>
  );
}

import { useEffect, useState } from "react";
import {
  getHistoryState,
  redo,
  subscribeHistory,
  undo,
  type HistoryState,
} from "../data/history";
import { useQuickActionsPrefs } from "../data/quickActionsPrefs";

let globalAnnouncement = "";
const announcementListeners = new Set<() => void>();

function setGlobalAnnouncement(msg: string) {
  globalAnnouncement = msg;
  for (const l of announcementListeners) l();
}

export async function performUndo() {
  const res = await undo();
  if (res.ok && res.label) {
    setGlobalAnnouncement(`Undid: ${res.label}`);
  }
}

export async function performRedo() {
  const res = await redo();
  if (res.ok && res.label) {
    setGlobalAnnouncement(`Redid: ${res.label}`);
  }
}

export function UndoRedoButtons() {
  const prefs = useQuickActionsPrefs();
  const [history, setHistory] = useState<HistoryState>(() => getHistoryState());
  const [announcement, setAnnouncement] = useState<string>(() => globalAnnouncement);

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

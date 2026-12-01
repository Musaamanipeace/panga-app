import { useRef } from "react";
import type { UndoEntry } from "./types";

interface Props {
  entry: UndoEntry | null;
  onUndo: (entry: UndoEntry) => void;
  onDismiss: () => void;
}

export default function UndoSnackbar({ entry, onUndo, onDismiss }: Props) {
  const swipeStartX = useRef<number | null>(null);
  if (!entry) return null;

  return (
    <div
      className="assistant-undo-snackbar"
      role="status"
      aria-live="polite"
      onPointerDown={(e) => {
        swipeStartX.current = e.clientX;
      }}
      onPointerUp={(e) => {
        if (swipeStartX.current !== null && Math.abs(e.clientX - swipeStartX.current) >= 40) {
          onDismiss();
        }
        swipeStartX.current = null;
      }}
    >
      <span className="assistant-undo-snackbar-text">{entry.summary}</span>
      <button
        type="button"
        className="btn-secondary btn-small clickable"
        onClick={() => onUndo(entry)}
      >
        Undo
      </button>
      <button
        type="button"
        className="modal-close-x clickable"
        aria-label="Dismiss undo"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}

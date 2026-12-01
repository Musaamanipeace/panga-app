import { useEffect, useRef, useState } from "react";
import ChatSheet from "./assistant/ChatSheet";
import { UNDO_EXPIRY_MS, UNDO_SNACKBAR_MS } from "./assistant/types";

export { UNDO_EXPIRY_MS, UNDO_SNACKBAR_MS };

interface Props {
  suppressFab?: boolean;
}

export default function AssistantPanel({ suppressFab = false }: Props) {
  const [open, setOpen] = useState(false);
  const fabRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onOpenAssistant = () => setOpen(true);
    const onToggleAssistant = () => setOpen((v) => !v);
    window.addEventListener("panga-open-assistant", onOpenAssistant);
    window.addEventListener("panga-toggle-assistant", onToggleAssistant);
    return () => {
      window.removeEventListener("panga-open-assistant", onOpenAssistant);
      window.removeEventListener("panga-toggle-assistant", onToggleAssistant);
    };
  }, []);

  return (
    <>
      {!suppressFab && (
        <button
          ref={fabRef}
          type="button"
          className="assistant-fab clickable"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="assistant-panel"
          data-tip="Open the AI Assistant agent"
          data-tip-align="right"
        >
          ✨ AI
        </button>
      )}

      <ChatSheet open={open} onOpenChange={setOpen} restoreFocusTo={fabRef.current} />
    </>
  );
}

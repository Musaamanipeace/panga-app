import { useState } from "react";
import { notifyWorkspaceUpdated } from "../../data/events";
import { createNote } from "../../data/notes";
import { createTask } from "../../data/tasks";
import ReadAloudButton from "../ReadAloudButton";
import { CopyButton, showErrorToast, showToast } from "../ui";

interface Props {
  text: string;
  canRegenerate?: boolean;
  onRegenerate?: () => void;
}

export default function MessageActions({ text, canRegenerate = false, onRegenerate }: Props) {
  const [saving, setSaving] = useState<"note" | "task" | null>(null);

  async function handleSaveAsNote() {
    if (saving || !text.trim()) return;
    setSaving("note");
    try {
      const firstLine = text.trim().split(/\r?\n/)[0]?.replace(/^#+\s*/, "").slice(0, 60) || "Assistant note";
      await createNote({ folderId: null, title: firstLine, body: text });
      notifyWorkspaceUpdated();
      showToast(`Saved note "${firstLine}".`, "success");
    } catch (err) {
      showErrorToast(err, { action: "save that note", area: "storage", scope: "MessageActions.saveNote" });
    } finally {
      setSaving(null);
    }
  }

  async function handleSaveAsTask() {
    if (saving || !text.trim()) return;
    setSaving("task");
    try {
      const lines = text.trim().split(/\r?\n/);
      const title = lines[0]?.replace(/^[-*#\d.)\s]+/, "").slice(0, 120) || "Assistant task";
      const notes = lines.length > 1 ? lines.slice(1).join("\n").trim() : "";
      await createTask({ title, notes });
      notifyWorkspaceUpdated();
      showToast(`Saved task "${title}".`, "success");
    } catch (err) {
      showErrorToast(err, { action: "save that task", area: "storage", scope: "MessageActions.saveTask" });
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="assistant-message-actions">
      <CopyButton
        text={text}
        className="assistant-inline-action clickable"
        tooltip="Copy reply"
        title="Copy reply"
      />
      {canRegenerate && onRegenerate && (
        <button
          type="button"
          className="assistant-inline-action clickable"
          onClick={onRegenerate}
          title="Regenerate reply"
        >
          Regenerate
        </button>
      )}
      <ReadAloudButton text={text} label="Read aloud" className="assistant-inline-action" />
      <button
        type="button"
        className="assistant-inline-action clickable"
        disabled={saving !== null}
        onClick={() => void handleSaveAsNote()}
        title="Save reply as a note"
      >
        {saving === "note" ? "Saving…" : "Save as note"}
      </button>
      <button
        type="button"
        className="assistant-inline-action clickable"
        disabled={saving !== null}
        onClick={() => void handleSaveAsTask()}
        title="Save reply as a task"
      >
        {saving === "task" ? "Saving…" : "Save as task"}
      </button>
    </div>
  );
}

import { useState, useEffect, useCallback } from "react";
import { CopyButton, confirmDelete, showToast } from "./ui";
import ReadAloudButton from "./ReadAloudButton";
import { ProofreadTrigger } from "./Proofread";
import { listThoughts, addThought, deleteThought, updateThought, type ThoughtEntry } from "../data/thoughts";

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function ThoughtTrain({ open, onClose }: Props) {
  const [thoughts, setThoughts] = useState<ThoughtEntry[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");

  const reload = useCallback(async () => {
    setThoughts(await listThoughts());
  }, []);

  useEffect(() => {
    if (open) void reload();
  }, [open, reload]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (editingId) {
          setEditingId(null);
          setEditDraft("");
          return;
        }
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, editingId]);

  useEffect(() => {
    const h = () => void reload();
    window.addEventListener("panga-data-updated", h);
    return () => window.removeEventListener("panga-data-updated", h);
  }, [reload]);

  async function submit() {
    const t = draft.trim();
    if (!t) return;
    setLoading(true);
    try {
      await addThought(t);
      setDraft("");
      await reload();
    } finally {
      setLoading(false);
    }
  }

  function startEdit(th: ThoughtEntry) {
    setEditingId(th.id);
    setEditDraft(th.text);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditDraft("");
  }

  async function saveEdit(th: ThoughtEntry) {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    if (trimmed !== th.text) {
      await updateThought(th.id, { text: trimmed });
      showToast("Thought updated", "success");
      await reload();
    }
    setEditingId(null);
    setEditDraft("");
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  }

  if (!open) return null;

  return (
    <div className="thought-panel-overlay" onClick={onClose} role="presentation">
      <aside
        className="thought-panel slide-enter"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Thought train"
      >
        <header className="thought-panel-header">
          <div>
            <h2>Thought train</h2>
            <p className="thought-panel-sub">
              Saved per workspace. Capture fleeting notes fast with typing or voice.
            </p>
          </div>
          <button type="button" className="modal-close-x clickable" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <div className="thought-input-row">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="What just crossed your mind?"
            rows={3}
            autoFocus
          />
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <button
              type="button"
              className="btn-primary btn-small"
              onClick={() => void submit()}
              disabled={!draft.trim() || loading}
            >
              Add
            </button>
            {draft.trim() && <ProofreadTrigger value={draft} onApply={setDraft} />}
          </div>
        </div>

        <ul className="thought-list">
          {thoughts.length === 0 && (
            <li style={{ color: "var(--color-text-muted)", border: "none" }}>
              No thoughts yet — add one above.
            </li>
          )}
          {thoughts.map((th) => {
            const editingThis = editingId === th.id;
            return (
              <li key={th.id}>
                {editingThis ? (
                  <div className="pg-capture-row" style={{ width: "100%", marginBottom: 0 }}>
                    <textarea
                      aria-label="Edit thought text"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void saveEdit(th);
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          cancelEdit();
                        }
                      }}
                      rows={2}
                    />
                    <button
                      type="button"
                      className="btn-primary btn-small clickable"
                      disabled={!editDraft.trim()}
                      onClick={() => void saveEdit(th)}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={cancelEdit}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    <span style={{ flex: "1 1 180px", minWidth: 0, overflowWrap: "anywhere" }}>{th.text}</span>
                    <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <time dateTime={new Date(th.createdAt).toISOString()}>
                        {new Date(th.createdAt).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        aria-label="Edit thought"
                        onClick={() => startEdit(th)}
                      >
                        Edit
                      </button>
                      <CopyButton text={th.text} />
                      <ReadAloudButton text={th.text} />
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        title="Delete"
                        onClick={async () => {
                          if (!(await confirmDelete({ kind: "thought" }))) return;
                          await deleteThought(th.id);
                          reload();
                        }}
                      >
                        Delete
                      </button>
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>

        <div className="panel-foot-row">
          <button type="button" className="btn-secondary btn-small clickable" onClick={onClose}>
            Close
          </button>
        </div>
      </aside>
    </div>
  );
}

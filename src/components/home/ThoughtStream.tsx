import { useCallback, useEffect, useState } from "react";
import { addThought, countThoughts, deleteThought, listThoughts, updateThought, type ThoughtEntry } from "../../data/thoughts";
import { createNote } from "../../data/notes";
import { listNoteFolders, type NoteFolder } from "../../data/noteFolders";
import { CopyButton } from "../ui";
import { withHistory } from "../../data/history";
import ReadAloudButton from "../ReadAloudButton";
import { ProofreadTrigger } from "../ProofreadTrigger";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { getActiveWorkspaceId } from "../../data/workspaceState";
import { openResourceQuickTask, suggestTaskTitleFromText } from "../../data/resourceQuickTask";
import { registerOpenEditor } from "../../sync/openEditorHold";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";

export const CAPTURE_INPUT_ID = "panga-capture-input";

export const THOUGHT_HISTORY_THRESHOLD = 5;

export default function ThoughtStream() {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [thoughts, setThoughts] = useState<ThoughtEntry[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [draft, setDraft] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [folders, setFolders] = useState<NoteFolder[]>([]);
  const [promoting, setPromoting] = useState<{ id: string; text: string } | null>(null);
  const [promoteFolderId, setPromoteFolderId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");

  const reload = useCallback(async () => {
    const [thoughtsList, total, allFolders] = await Promise.all([
      listThoughts(showAll ? 200 : THOUGHT_HISTORY_THRESHOLD),
      countThoughts(),
      listNoteFolders(),
    ]);
    setThoughts(thoughtsList);
    setTotalCount(total);
    setFolders(allFolders);
  }, [showAll]);

  useEffect(() => {
    if (!editingId) return;
    return registerOpenEditor({
      scope: "workspace",
      workspaceId: getActiveWorkspaceId(),
      store: "trainOfThought",
      id: editingId,
    });
  }, [editingId]);

  useEffect(() => {
    void reload();
    const h = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["trainOfThought", "noteFolders"] })) {
        void reload();
      }
    };
    window.addEventListener("panga-data-updated", h);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    return () => {
      window.removeEventListener("panga-data-updated", h);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    };
  }, [reload]);

  async function submit() {
    const t = draft.trim();
    if (!t) return;
    setDraft("");
    await addThought(t);
  }

  function startEdit(th: ThoughtEntry) {
    setPromoting(null);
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
    }
    setEditingId(null);
    setEditDraft("");
  }

  function openQuickTaskForThought(th: ThoughtEntry) {
    const sourceWsId = getActiveWorkspaceId();
    const suggestedTitle = suggestTaskTitleFromText(th.text);
    openResourceQuickTask({
      title: suggestedTitle,
      notes: th.text.trim().length > suggestedTitle.length ? th.text.trim() : "",
      workspaceId: sourceWsId,
      sourceKind: "thought",
      onCreated: async ({ id, workspaceId: targetWsId }) => {
        if (targetWsId === sourceWsId) {
          await updateThought(th.id, { taskId: id });
        }
      },
    });
  }

  async function toNote(th: ThoughtEntry) {
    const firstLine = th.text.split(/\r?\n/)[0].slice(0, 160);
    const folderId = promoteFolderId ?? (folders.length ? folders[0].id : null);
    const note = await createNote({ folderId, title: firstLine, body: th.text.length > firstLine.length ? th.text : "" });
    await updateThought(th.id, { noteId: note.id });
    setPromoting(null);
    setPromoteFolderId(null);
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
  }

  return (
    <section className="pg-card">
      <div className="pg-capture-row">
        <textarea
          id={CAPTURE_INPUT_ID}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
          rows={2}
          placeholder="What just crossed your mind? (Enter to save, mic to speak)"
          {...spellInput}
        />
        <button type="button" className="btn-primary" disabled={!draft.trim()} onClick={() => void submit()}>
          Add
        </button>
        {draft.trim() && <ProofreadTrigger value={draft} onApply={setDraft} />}
      </div>
      {thoughts.length > 0 && (
        <ul className="pg-list">
          {thoughts.map((th) => {
            const promotingThis = promoting?.id === th.id;
            const editingThis = editingId === th.id;
            return (
              <li key={th.id} className="sk-card pg-row">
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
                          cancelEdit();
                        }
                      }}
                      rows={2}
                      {...spellInput}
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
                    <div className="sk-card-body">
                      <span className="sk-card-title pg-grow">
                        {th.text}
                        <time className="pg-muted"> · {new Date(th.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
                      </span>
                    </div>
                    <div className="sk-card-trailing">
                      {th.taskId && <span className="chip-small">In tasks</span>}
                      {th.noteId && <span className="chip-small">In notes</span>}
                      {promotingThis ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", maxWidth: "100%", minWidth: 0 }}>
                          <select
                            aria-label="Note folder"
                            value={promoteFolderId ?? ""}
                            onChange={(e) => setPromoteFolderId(e.target.value || null)}
                            style={{ fontSize: "12px", padding: "2px 6px", borderRadius: "var(--radius-sm)", maxWidth: "100%", minWidth: 0 }}
                          >
                            <option value="">Inbox</option>
                            {folders.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.title}
                              </option>
                            ))}
                          </select>
                          <button type="button" className="btn-secondary btn-small clickable" onClick={() => void toNote(th)}>Create</button>
                          <button type="button" className="btn-secondary btn-small clickable" onClick={() => { setPromoting(null); setPromoteFolderId(null); }}>Cancel</button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable"
                            onClick={() => openQuickTaskForThought(th)}
                            title="Create a task from this thought"
                          >
                            Quick task
                          </button>
                          {!th.noteId && (
                            <button
                              type="button"
                              className="btn-secondary btn-small clickable"
                              onClick={() => setPromoting({ id: th.id, text: th.text })}
                              title="Turn this into a note"
                            >
                              To note
                            </button>
                          )}
                        </>
                      )}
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
                        aria-label="Delete thought"
                        onClick={async () => {
                          await withHistory("delete thought", async () => {
                            await deleteThought(th.id);
                          });
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="pg-actions">
        {(totalCount > THOUGHT_HISTORY_THRESHOLD || showAll) && (
          <button type="button" className="btn-secondary btn-small" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Show fewer" : `Show history (${totalCount})`}
          </button>
        )}
        <button
          type="button"
          className="btn-secondary btn-small"
          onClick={() => window.dispatchEvent(new CustomEvent("panga-ai-command", { detail: "Turn my recent thoughts that are not yet tasks into tasks." }))}
          title="Uses your own AI key"
        >
          Make tasks from thoughts
        </button>
      </div>
    </section>
  );
}

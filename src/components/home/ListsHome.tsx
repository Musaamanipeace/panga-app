import { useEffect, useMemo, useRef, useState } from "react";
import {
  addSavedListItem,
  createSavedList,
  deleteSavedList,
  deleteSavedListItem,
  formatSavedListForCopy,
  listAllSavedListItems,
  listSavedLists,
  renameSavedList,
  updateSavedListItem,
  type SavedList,
  type SavedListItem,
} from "../../data/lists";
import { ProofreadTrigger } from "../Proofread";
import { CopyButton, confirmDelete, copyToClipboard, showToast, useAsync } from "../ui";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";

/** Plain, reusable lists with per-item copy controls (no checkboxes or due dates). */
export default function ListsHome({ initialListId }: { initialListId?: string | null }) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const { data, error, loading, reload } = useAsync(async () => {
    const [lists, items] = await Promise.all([listSavedLists(), listAllSavedListItems()]);
    return { lists, items };
  }, []);

  useEffect(() => {
    const onUpdate = () => void reload();
    window.addEventListener("panga-data-updated", onUpdate);
    return () => window.removeEventListener("panga-data-updated", onUpdate);
  }, [reload]);

  const [selId, setSelId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newListTitle, setNewListTitle] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [newItemText, setNewItemText] = useState("");

  useEffect(() => {
    if (!data || !initialListId) return;
    if (data.lists.some((l) => l.id === initialListId)) {
      setSelId(initialListId);
    }
  }, [data, initialListId]);

  const lists: SavedList[] = data?.lists ?? [];
  const allItems: SavedListItem[] = data?.items ?? [];

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of allItems) {
      map[item.listId] = (map[item.listId] ?? 0) + 1;
    }
    return map;
  }, [allItems]);

  const list = lists.find((l) => l.id === selId) ?? null;

  const activeItems = useMemo(() => {
    if (!list) return [];
    return allItems
      .filter((item) => item.listId === list.id)
      .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  }, [allItems, list]);

  async function handleAddList(e: React.FormEvent) {
    e.preventDefault();
    const title = newListTitle.trim();
    if (!title) return;
    const created = await createSavedList({ title });
    setNewListTitle("");
    setAdding(false);
    await reload();
    if (created?.id) setSelId(created.id);
  }

  async function commitRename(id: string) {
    const next = renameDraft.trim();
    setRenaming(null);
    if (!next) return;
    await renameSavedList(id, next);
    await reload();
  }

  async function handleDeleteList(id: string) {
    const lst = lists.find((l) => l.id === id);
    if (!(await confirmDelete({ kind: "list", name: lst?.title }))) return;
    await deleteSavedList(id);
    if (selId === id) setSelId(null);
    await reload();
  }

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    if (!list) return;
    const text = newItemText.trim();
    if (!text) return;
    await addSavedListItem({ listId: list.id, text });
    setNewItemText("");
    await reload();
  }

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_item") {
      if (list) {
        const input = document.querySelector<HTMLInputElement>('input[aria-label="Add a list item"]');
        if (input) {
          focusComposerSync(input, { caretToEnd: true, label: "List item" });
          return;
        }
      }
      setAdding(true);
      window.setTimeout(() => {
        const input = document.querySelector<HTMLInputElement>('input[aria-label="New list name"]');
        focusComposerSync(input, { label: "List" });
      }, 20);
      return;
    }
    if (action === "new_list") {
      setAdding(true);
      window.setTimeout(() => {
        const input = document.querySelector<HTMLInputElement>('input[aria-label="New list name"]');
        focusComposerSync(input, { label: "List" });
      }, 20);
      return;
    }
    if (action === "copy_list") {
      if (!list) {
        showToast("Select a list first to copy it.", "info");
        return;
      }
      void copyToClipboard(formatSavedListForCopy(list.title, activeItems));
      return;
    }
    if (action === "back_to_lists") {
      if (list) {
        setSelId(null);
      } else {
        showToast("Already viewing all lists.", "info");
      }
    }
  };

  useEffect(() => {
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "lists" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-context-action", onContextAction);
    return () => window.removeEventListener("panga-context-action", onContextAction);
  }, []);

  if (error) return <div className="error-banner" role="alert">{String(error)}</div>;
  if (loading && !data) return <div className="empty-state">Loading lists…</div>;

  return (
    <div className="tl-home" data-view={list ? "items" : "lists"}>
      <section className="tl-lists-pane" aria-label="Lists">
        <header className="tl-pane-head">
          <h2>Lists</h2>
          <button
            type="button"
            className="btn-secondary btn-small clickable"
            onClick={() => setAdding((a) => !a)}
            aria-expanded={adding}
          >
            {adding ? "Cancel" : "New"}
          </button>
        </header>

        {adding && (
          <form className="tl-add-form" onSubmit={handleAddList}>
            <input
              autoFocus
              value={newListTitle}
              onFocus={(e) => publishComposeTarget(e.currentTarget, "List")}
              onChange={(e) => setNewListTitle(e.target.value)}
              placeholder="New list name"
              aria-label="New list name"
              {...spellInput}
            />
            <button type="submit" className="btn-primary btn-small clickable" disabled={!newListTitle.trim()}>
              Add
            </button>
          </form>
        )}

        {lists.length === 0 ? (
          <p className="tl-empty">No lists yet. Use New to create one.</p>
        ) : (
          <ul className="tl-list">
            {lists.map((l) => {
              const count = counts[l.id] ?? 0;
              return (
                <li key={l.id}>
                  <button
                    type="button"
                    className={`tl-row clickable${l.id === selId ? " tl-row-active" : ""}`}
                    aria-current={l.id === selId ? "true" : undefined}
                    onClick={() => setSelId(l.id)}
                  >
                    <span className="tl-row-title">{l.title}</span>
                    <span className="tl-row-meta">
                      {count} {count === 1 ? "item" : "items"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="tl-tasks-pane sweep-on-mount" key={list?.id ?? "none"} aria-label="List items">
        {!list ? (
          <p className="tl-empty tl-empty-pane">Select a list to see its items.</p>
        ) : (
          <>
            <header className="tl-pane-head">
              <button type="button" className="btn-secondary btn-small clickable tl-back" onClick={() => setSelId(null)}>
                Back
              </button>
              {renaming === list.id ? (
                <input
                  autoFocus
                  className="tl-rename"
                  value={renameDraft}
                  aria-label="List name"
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={() => void commitRename(list.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void commitRename(list.id);
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  {...spellInput}
                />
              ) : (
                <h2 className="tl-title">{list.title}</h2>
              )}
              <div className="tl-head-actions">
                <CopyButton
                  text={() => formatSavedListForCopy(list.title, activeItems)}
                  tooltip="Copy list"
                  title={`Copy ${list.title}`}
                />
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => {
                    setRenameDraft(list.title);
                    setRenaming(list.id);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable tl-danger"
                  onClick={() => void handleDeleteList(list.id)}
                >
                  Delete
                </button>
              </div>
            </header>

            <form className="tl-add-form" onSubmit={handleAddItem}>
              <input
                value={newItemText}
                onFocus={(e) => publishComposeTarget(e.currentTarget, "List item")}
                onChange={(e) => setNewItemText(e.target.value)}
                placeholder="Add an item"
                aria-label="Add a list item"
                {...spellInput}
              />
              {newItemText.trim() && <ProofreadTrigger value={newItemText} onApply={setNewItemText} />}
              <button type="submit" className="btn-primary btn-small clickable" disabled={!newItemText.trim()}>
                Add
              </button>
            </form>

            {activeItems.length === 0 ? (
              <p className="tl-empty">No items yet. Add one above.</p>
            ) : (
              <ul className="pl-items">
                {activeItems.map((item) => (
                  <PlainListItemRow
                    key={item.id}
                    item={item}
                    onEdit={async (changes) => {
                      await updateSavedListItem(item.id, changes);
                      await reload();
                    }}
                    onDelete={async () => {
                      if (!(await confirmDelete({ kind: "list item", name: item.title ?? item.text }))) return;
                      await deleteSavedListItem(item.id);
                      await reload();
                    }}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function PlainListItemRow({
  item,
  onEdit,
  onDelete,
}: {
  item: SavedListItem;
  onEdit: (changes: { text: string; title?: string }) => void | Promise<void>;
  onDelete: () => void | Promise<void>;
}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [editing, setEditing] = useState(false);
  const [focusField, setFocusField] = useState<"title" | "text">("text");
  const [titleDraft, setTitleDraft] = useState(item.title ?? "");
  const [draft, setDraft] = useState(item.text);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) {
      setTitleDraft(item.title ?? "");
      setDraft(item.text);
    }
  }, [item.title, item.text, editing]);

  useEffect(() => {
    if (!editing) return;
    const target = focusField === "title" ? titleInputRef.current : textInputRef.current;
    target?.focus();
  }, [editing, focusField]);

  function startEdit(target: "title" | "text") {
    setTitleDraft(item.title ?? "");
    setDraft(item.text);
    setFocusField(target);
    setEditing(true);
  }

  function cancelEdit() {
    setTitleDraft(item.title ?? "");
    setDraft(item.text);
    setEditing(false);
  }

  function commitEdit() {
    setEditing(false);
    const nextText = draft.trim();
    const nextTitle = titleDraft.trim();
    const prevTitle = (item.title ?? "").trim();
    if (!nextText) {
      setTitleDraft(item.title ?? "");
      setDraft(item.text);
      return;
    }
    if (nextText !== item.text || nextTitle !== prevTitle) {
      void onEdit({ text: nextText, title: nextTitle });
    } else {
      setTitleDraft(item.title ?? "");
      setDraft(item.text);
    }
  }

  return (
    <li className="pl-item-row">
      {editing ? (
        <div
          className="pl-item-edit-group"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              commitEdit();
            }
          }}
        >
          <input
            ref={titleInputRef}
            autoFocus={focusField === "title"}
            className="pl-item-title-edit"
            value={titleDraft}
            placeholder="Title (optional)"
            aria-label="List item title"
            onFocus={(e) => publishComposeTarget(e.currentTarget, "List item title")}
            onChange={(e) => setTitleDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitEdit();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                cancelEdit();
              }
            }}
            {...spellInput}
          />
          <input
            ref={textInputRef}
            autoFocus={focusField === "text"}
            className="pl-item-edit"
            value={draft}
            placeholder="Item content"
            aria-label="List item text"
            onFocus={(e) => publishComposeTarget(e.currentTarget, "List item")}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitEdit();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                cancelEdit();
              }
            }}
            {...spellInput}
          />
          <div className="pl-item-edit-actions">
            <button
              type="button"
              className="btn-primary btn-small clickable"
              onMouseDown={(e) => e.preventDefault()}
              onClick={commitEdit}
            >
              Save
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onMouseDown={(e) => e.preventDefault()}
              onClick={cancelEdit}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <div
            className="pl-item-content"
            onDoubleClick={() => startEdit("text")}
            title="Double-click to edit"
          >
            {item.title && <span className="pl-item-title">{item.title}</span>}
            <span className="pl-item-text">{item.text}</span>
          </div>
          <span className="pl-item-actions">
            <CopyButton
              text={() => item.text}
              tooltip="Copy item"
              title={`Copy ${item.text}`}
            />
            {!item.title && (
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => startEdit("title")}
              >
                Add title
              </button>
            )}
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => startEdit("text")}
            >
              Edit
            </button>
            <button
              type="button"
              className="btn-secondary btn-small clickable tl-danger"
              onClick={() => void onDelete()}
            >
              Delete
            </button>
          </span>
        </>
      )}
    </li>
  );
}

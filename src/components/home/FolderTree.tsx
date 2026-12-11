// src/components/home/FolderTree.tsx
// Reusable recursive folder tree shared by the task list, link, note and
// reminder home views. Renders nestable folders plus the items that belong to
// each folder (unfiled items appear at root). The parent supplies data,
// accessors, callbacks and domain-specific title/action rendering.
// With `foldersAsGrid`, folders display as a scrollable grid of cards instead
// of a list; items still render as list rows.
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";

export interface FolderTreeProps<F, I> {
  folders: F[];
  items: I[];
  folderId: (f: F) => string;
  folderParentId: (f: F) => string | null;
  folderTitle: (f: F) => string;
  itemId: (i: I) => string;
  itemFolderId: (i: I) => string | null;
  itemTitle: (i: I) => string;
  selectedId: string | null;
  onSelectFolder: (id: string) => void;
  onSelectItem: (id: string) => void;
  onCreateFolder: (parentId: string | null, title: string) => void;
  onRenameFolder: (id: string, title: string) => void;
  onDeleteFolder: (id: string) => void;
  onMoveFolder?: (id: string) => void;
  onItemAction?: (item: I) => void;
  renderFolderTitle?: (f: F, selected: boolean) => ReactNode;
  renderFolderMeta?: (f: F, selected: boolean) => ReactNode;
  renderFolderActions?: (f: F, selected: boolean) => ReactNode;
  renderItemTitle?: (i: I, selected: boolean) => ReactNode;
  renderItemActions?: (i: I, selected: boolean) => ReactNode;
  newFolderPlaceholder?: string;
  rootInputId?: string;
  foldersAsGrid?: boolean;
  showItemsInGrid?: boolean;
}

export default function FolderTree<F, I>(props: FolderTreeProps<F, I>) {
  const {
    folders,
    items,
    folderId,
    folderParentId,
    folderTitle,
    itemId,
    itemFolderId,
    itemTitle,
    selectedId,
    onSelectFolder,
    onSelectItem,
    onCreateFolder,
    onRenameFolder,
    onDeleteFolder,
    onMoveFolder,
    onItemAction,
    renderFolderTitle,
    renderFolderMeta,
    renderFolderActions,
    renderItemTitle,
    renderItemActions,
    newFolderPlaceholder = "New folder…",
    rootInputId,
    foldersAsGrid = false,
    showItemsInGrid = false,
  } = props;

  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [newTitle, setNewTitle] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [creatingUnder, setCreatingUnder] = useState<string | null>(null);
  const [subTitle, setSubTitle] = useState("");
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, F[]>();
    for (const f of folders) {
      const pid = folderParentId(f);
      const arr = map.get(pid) ?? [];
      arr.push(f);
      map.set(pid, arr);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => (a as any).order - (b as any).order || folderTitle(a).localeCompare(folderTitle(b)));
    }
    return map;
  }, [folders, folderParentId, folderTitle]);

  const itemsByFolder = useMemo(() => {
    const map = new Map<string | null, I[]>();
    for (const it of items) {
      const fid = itemFolderId(it);
      const arr = map.get(fid) ?? [];
      arr.push(it);
      map.set(fid, arr);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => itemTitle(a).localeCompare(itemTitle(b)));
    }
    return map;
  }, [items, itemFolderId, itemTitle]);

  const rootFolders = useMemo(() => childrenByParent.get(null) ?? [], [childrenByParent]);

  const toggleFolder = useCallback((id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleCreateRootFolder = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const title = newTitle.trim();
      if (!title) return;
      onCreateFolder(null, title);
      setNewTitle("");
    },
    [newTitle, onCreateFolder]
  );

  const handleCreateSubFolder = useCallback(
    (e: React.FormEvent, parentId: string) => {
      e.preventDefault();
      const title = subTitle.trim();
      if (!title) return;
      onCreateFolder(parentId, title);
      setSubTitle("");
      setCreatingUnder(null);
    },
    [subTitle, onCreateFolder]
  );

  const commitRename = useCallback(
    (id: string) => {
      if (editingId !== id) return;
      const next = draft.trim();
      setEditingId(null);
      const f = folders.find((x) => folderId(x) === id);
      if (f && next && next !== folderTitle(f)) void onRenameFolder(id, next);
    },
    [editingId, draft, folders, folderId, folderTitle, onRenameFolder]
  );

  const renderItemRow = (it: I): ReactNode => {
    const itId = itemId(it);
    const itSelected = selectedId === itId;
    return (
      <li key={itId} style={{ paddingLeft: 14, marginBottom: 4 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onSelectItem(itId); }}
            style={{
              background: "none",
              border: "none",
              padding: 0,
              textAlign: "left",
              fontSize: "13px",
              color: itSelected ? "var(--color-accent-primary)" : "inherit",
              cursor: "pointer",
              flex: "1 1 140px",
              minWidth: 0,
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {renderItemTitle ? renderItemTitle(it, itSelected) : <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{itemTitle(it)}</span>}
          </button>
          {renderItemActions ? renderItemActions(it, itSelected) : null}
          {onItemAction && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={(e) => { e.stopPropagation(); onItemAction(it); }}
              style={{ marginLeft: "auto" }}
              data-tip="Open item"
            >
              Open
            </button>
          )}
        </div>
      </li>
    );
  };

  const renderUnfiledItems = (): ReactNode => {
    const unfiled = itemsByFolder.get(null) ?? [];
    if (unfiled.length === 0) return null;
    return (
      <>
        <p style={{ padding: "0 12px", fontSize: "12px", color: "var(--color-text-muted)" }}>Unfiled</p>
        <ul style={{ marginTop: 4, listStyle: "none", padding: 0, paddingLeft: 14 }}>
          {unfiled.map((it) => renderItemRow(it))}
        </ul>
      </>
    );
  };

  const renderFolder = (f: F, depth: number): ReactNode => {
    const id = folderId(f);
    const isOpen = openIds.has(id);
    const kids = childrenByParent.get(id) ?? [];
    const folderItems = itemsByFolder.get(id) ?? [];
    const selected = selectedId === id;
    const editing = editingId === id;
    const cappedIndent = Math.min(depth, 4) * 14;

    const hasKids = kids.length > 0;
    return (
      <li key={id} style={{ paddingLeft: cappedIndent, marginBottom: 2 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
          {hasKids && (
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => toggleFolder(id)}
              data-tip={isOpen ? "Hide subfolders" : "Show subfolders"}
            >
              {isOpen ? "Hide" : "Show"}
            </button>
          )}
          {editing ? (
            <div
              style={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <input
                autoFocus
                aria-label="Rename folder"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onBlur={() => commitRename(id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    commitRename(id);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setDraft(folderTitle(f));
                    setEditingId(null);
                  }
                }}
                style={{
                  fontSize: "13px",
                  flex: 1,
                  minWidth: 0,
                  padding: "3px 6px",
                  borderRadius: "var(--radius-sm, 4px)",
                  border: "1px solid var(--color-border)",
                }}
                {...spellInput}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onSelectFolder(id)}
              style={{
                background: "none",
                border: "none",
                padding: 0,
                textAlign: "left",
                fontSize: "13px",
                color: "inherit",
                cursor: "pointer",
                flex: 1,
                minWidth: 0,
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              {renderFolderTitle ? renderFolderTitle(f, selected) : (
                <>
                  <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{folderTitle(f)}</span>
                  {renderFolderMeta && renderFolderMeta(f, selected)}
                </>
              )}
            </button>
          )}
          <span style={{ marginLeft: "auto", display: "flex", gap: 4, flexWrap: "wrap" }}>
            {editing ? (
              <>
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  disabled={!draft.trim()}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    commitRename(id);
                  }}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDraft(folderTitle(f));
                    setEditingId(null);
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                {renderFolderActions ? renderFolderActions(f, selected) : null}
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={(e) => { e.stopPropagation(); setEditingId(id); setDraft(folderTitle(f)); }}
                  data-tip="Rename folder"
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={(e) => { e.stopPropagation(); void onDeleteFolder(id); }}
                  style={{ color: "var(--color-accent-issue, #ef4444)" }}
                  data-tip="Delete folder"
                >
                  Delete
                </button>
                {onMoveFolder && (
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={(e) => { e.stopPropagation(); onMoveFolder(id); }}
                    data-tip="Move folder"
                  >
                    Move
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={(e) => { e.stopPropagation(); setCreatingUnder(id); setSubTitle(""); }}
                  data-tip="Add subfolder"
                >
                  Subfolder
                </button>
              </>
            )}
          </span>
        </div>
        {creatingUnder === id && (
          <form onSubmit={(e) => handleCreateSubFolder(e, id)} style={{ marginLeft: Math.min(depth, 4) * 14 + 12, marginTop: 4, display: "flex", gap: 4, flexWrap: "wrap" }}>
            <input
              autoFocus
              value={subTitle}
              onChange={(e) => setSubTitle(e.target.value)}
              placeholder={newFolderPlaceholder}
              style={{ padding: "2px 6px", fontSize: "12px", borderRadius: "var(--radius-sm, 4px)", border: "1px solid var(--color-border)", flex: 1, minWidth: 0 }}
              {...spellInput}
            />
            <button type="submit" className="btn-secondary btn-small clickable" disabled={!subTitle.trim()}>
              Add
            </button>
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setCreatingUnder(null)}>Cancel</button>
          </form>
        )}
        {isOpen && hasKids && (
          <ul style={{ marginTop: 4, listStyle: "none", padding: 0, paddingLeft: 14 }}>
            {kids.map((child) => renderFolder(child, depth + 1))}
          </ul>
        )}
        {isOpen && folderItems.length > 0 && (
          <ul style={{ marginTop: 6, listStyle: "none", padding: 0, paddingLeft: 14 }}>
            {folderItems.map((it) => renderItemRow(it))}
          </ul>
        )}
      </li>
    );
  };

  const renderFolderGrid = (f: F, depth: number): ReactNode => {
    const id = folderId(f);
    const isOpen = openIds.has(id);
    const kids = childrenByParent.get(id) ?? [];
    const folderItems = itemsByFolder.get(id) ?? [];
    const hasExpandable = kids.length > 0 || (showItemsInGrid && folderItems.length > 0);
    const selected = selectedId === id;
    const editing = editingId === id;
    const gridIndent = Math.min(depth, 4) * 12;

    return (
      <div key={id} className="folder-grid-item" style={{ marginBottom: 8 }}>
        <div
          className={`folder-card${selected ? " folder-card-selected" : ""}`}
          style={gridIndent > 0 ? { paddingLeft: 12 + gridIndent } : undefined}
          onClick={() => {
            if (!editing) onSelectFolder(id);
          }}
        >
          {editing ? (
            <input
              autoFocus
              aria-label="Rename folder"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onBlur={() => commitRename(id)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  commitRename(id);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setDraft(folderTitle(f));
                  setEditingId(null);
                }
              }}
              style={{
                fontSize: "inherit",
                width: "100%",
                minWidth: 0,
                padding: "4px 6px",
                borderRadius: "var(--radius-sm, 4px)",
                border: "1px solid var(--color-border)",
              }}
              {...spellInput}
            />
          ) : (
            <>
              <span className="folder-card-title">{folderTitle(f)}</span>
              {renderFolderMeta && renderFolderMeta(f, selected)}
            </>
          )}
          <span className="folder-card-actions" onClick={(e) => e.stopPropagation()}>
            {editing ? (
              <>
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  disabled={!draft.trim()}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    commitRename(id);
                  }}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDraft(folderTitle(f));
                    setEditingId(null);
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                {hasExpandable && (
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={(e) => { e.stopPropagation(); toggleFolder(id); }}
                    data-tip={isOpen ? "Hide contents" : "Show contents"}
                  >
                    {isOpen ? "Hide" : "Show"}
                  </button>
                )}
                {renderFolderActions ? renderFolderActions(f, selected) : null}
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={(e) => { e.stopPropagation(); setEditingId(id); setDraft(folderTitle(f)); }}
                  data-tip="Rename folder"
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={(e) => { e.stopPropagation(); void onDeleteFolder(id); }}
                  style={{ color: "var(--color-accent-issue, #ef4444)" }}
                  data-tip="Delete folder"
                >
                  Delete
                </button>
                {onMoveFolder && (
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    onClick={(e) => { e.stopPropagation(); onMoveFolder(id); }}
                    data-tip="Move folder"
                  >
                    Move
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={(e) => { e.stopPropagation(); setCreatingUnder(id); setSubTitle(""); }}
                  data-tip="Add subfolder"
                >
                  Subfolder
                </button>
              </>
            )}
          </span>
        </div>
        {creatingUnder === id && (
          <form onSubmit={(e) => handleCreateSubFolder(e, id)} style={{ marginLeft: gridIndent + 12, marginTop: 4, display: "flex", gap: 4, flexWrap: "wrap" }}>
            <input
              autoFocus
              value={subTitle}
              onChange={(e) => setSubTitle(e.target.value)}
              placeholder={newFolderPlaceholder}
              style={{ padding: "2px 6px", fontSize: "12px", borderRadius: "var(--radius-sm, 4px)", border: "1px solid var(--color-border)", flex: 1, minWidth: 0 }}
              {...spellInput}
            />
            <button type="submit" className="btn-secondary btn-small clickable" disabled={!subTitle.trim()}>
              Add
            </button>
            <button type="button" className="btn-secondary btn-small clickable" onClick={() => setCreatingUnder(null)}>Cancel</button>
          </form>
        )}
        {isOpen && showItemsInGrid && folderItems.length > 0 && (
          <ul style={{ padding: 0, paddingLeft: 12, marginTop: 6, marginBottom: 4, listStyle: "none" }}>
            {folderItems.map((it) => renderItemRow(it))}
          </ul>
        )}
        {isOpen && kids.length > 0 && (
          <div className="folder-grid" style={{ marginTop: 6 }}>
            {kids.map((k) => renderFolderGrid(k, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  if (foldersAsGrid) {
    return (
      <>
        <form onSubmit={handleCreateRootFolder} style={{ display: "flex", gap: 6, padding: "0 0 8px", flexWrap: "wrap" }}>
          <input
            id={rootInputId}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder={newFolderPlaceholder}
            style={{ flex: "1 1 140px", minWidth: 0, padding: "6px 8px", fontSize: "13px", borderRadius: "var(--radius-sm, 4px)", border: "1px solid var(--color-border)" }}
            {...spellInput}
          />
          <button type="submit" className="btn-secondary btn-small clickable" disabled={!newTitle.trim()}>
            Add
          </button>
        </form>
        {rootFolders.length === 0 && (
          <p style={{ padding: "0 4px", fontSize: "13px", color: "var(--color-text-muted)" }}>
            No folders yet. Add one above.
          </p>
        )}
        <div className="folder-grid">{rootFolders.map((f) => renderFolderGrid(f, 0))}</div>
        {renderUnfiledItems()}
      </>
    );
  }

  return (
    <ul className="item-list" style={{ padding: 0, margin: 0, listStyle: "none" }}>
      <form onSubmit={handleCreateRootFolder} style={{ display: "flex", gap: 6, padding: "0 0 8px", flexWrap: "wrap" }}>
        <input
          id={rootInputId}
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder={newFolderPlaceholder}
          style={{ flex: "1 1 140px", minWidth: 0, padding: "6px 8px", fontSize: "13px", borderRadius: "var(--radius-sm, 4px)", border: "1px solid var(--color-border)" }}
          {...spellInput}
        />
        <button type="submit" className="btn-secondary btn-small clickable" disabled={!newTitle.trim()}>
          Add
        </button>
      </form>
      {rootFolders.length === 0 && (
        <p style={{ padding: "0 4px", fontSize: "13px", color: "var(--color-text-muted)" }}>
          No folders yet. Add one above.
        </p>
      )}
      {rootFolders.map((f) => renderFolder(f, 0))}
      {/* Unfiled items at root */}
      {renderUnfiledItems()}
    </ul>
  );
}

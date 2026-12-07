import { useEffect, useRef, useState } from "react";
import {
  archiveWorkspace,
  archiveWorkspaces,
  createWorkspace,
  deleteWorkspace,
  deleteWorkspaces,
  formatWorkspaceLabel,
  getActiveWorkspace,
  isWorkspaceArchived,
  listWorkspaces,
  renameWorkspace,
  setWorkspaceParent,
  switchWorkspace,
  unarchiveWorkspace,
  unarchiveWorkspaces,
  type WorkspaceInfo,
} from "../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../data/workspaceState";
import { importWorkspaceBundle, shareOrDownloadWorkspaceBundle } from "../data/workspaceShare";
import { confirmAction, confirmDelete, showToast } from "./ui";

interface TreeRow {
  workspace: WorkspaceInfo;
  depth: number;
  hasChildren: boolean;
  childCount: number;
}

function buildWorkspaceTreeRows(
  items: WorkspaceInfo[],
  collapsedIds?: Set<string>
): TreeRow[] {
  const byId = new Map(items.map((w) => [w.id, w]));
  const childrenMap = new Map<string, WorkspaceInfo[]>();
  const roots: WorkspaceInfo[] = [];

  for (const w of items) {
    const pid =
      w.parentWorkspaceId && byId.has(w.parentWorkspaceId) && w.parentWorkspaceId !== w.id
        ? w.parentWorkspaceId
        : null;
    if (!pid) {
      roots.push(w);
    } else {
      const list = childrenMap.get(pid) ?? [];
      list.push(w);
      childrenMap.set(pid, list);
    }
  }

  const countDescendants = (id: string, stack = new Set<string>()): number => {
    if (stack.has(id)) return 0;
    const nextStack = new Set(stack);
    nextStack.add(id);
    const children = childrenMap.get(id) ?? [];
    let total = 0;
    for (const child of children) {
      total += 1 + countDescendants(child.id, nextStack);
    }
    return total;
  };

  const rows: TreeRow[] = [];
  const visited = new Set<string>();
  const visit = (ws: WorkspaceInfo, depth: number) => {
    if (visited.has(ws.id)) return;
    visited.add(ws.id);
    const children = childrenMap.get(ws.id) ?? [];
    rows.push({
      workspace: ws,
      depth,
      hasChildren: children.length > 0,
      childCount: countDescendants(ws.id),
    });
    if (collapsedIds?.has(ws.id)) return;
    for (const child of children) {
      visit(child, depth + 1);
    }
  };
  for (const r of roots) visit(r, 0);
  for (const w of items) {
    if (!visited.has(w.id)) visit(w, 0);
  }
  return rows;
}

function isDescendantOf(candidateParentId: string, nodeId: string, items: WorkspaceInfo[]): boolean {
  let cursor: string | null | undefined = candidateParentId;
  let guard = 0;
  while (cursor && guard++ < 25) {
    if (cursor === nodeId) return true;
    cursor = items.find((w) => w.id === cursor)?.parentWorkspaceId ?? null;
  }
  return false;
}

/** Top-level workspace bar: switcher tree button ("workspace dive") + dedicated Add workspace button. */
export default function WorkspaceSwitcher({
  onChanged,
  compact = false,
}: {
  onChanged: () => void;
  compact?: boolean;
}) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [managing, setManaging] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [newName, setNewName] = useState("");
  const [newParentId, setNewParentId] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [bulkBusy, setBulkBusy] = useState<"delete" | "archive" | "unarchive" | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(() => new Set());
  const [shareTarget, setShareTarget] = useState<{ id: string; name: string } | null>(null);
  const [shareIncludeReminders, setShareIncludeReminders] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [importingWorkspace, setImportingWorkspace] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [, bump] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const importWsInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const allWorkspaces = listWorkspaces();
  const activeWorkspaces = allWorkspaces.filter((w) => !isWorkspaceArchived(w));
  const archivedWorkspaces = allWorkspaces.filter((w) => isWorkspaceArchived(w));
  const visibleWorkspaces = showArchived ? archivedWorkspaces : activeWorkspaces;
  const active = getActiveWorkspace();

  const q = query.trim().toLowerCase();
  const treeRows = buildWorkspaceTreeRows(
    visibleWorkspaces,
    q ? undefined : collapsedParentIds
  );

  const filtered: TreeRow[] = q
    ? treeRows
        .filter(({ workspace }) =>
          workspace.name.toLowerCase().includes(q) ||
          formatWorkspaceLabel(workspace, allWorkspaces).toLowerCase().includes(q)
        )
        .sort(
          (a, b) =>
            Number(b.workspace.name.toLowerCase().startsWith(q)) -
            Number(a.workspace.name.toLowerCase().startsWith(q))
        )
    : treeRows;
  const activeHighlight = Math.min(highlight, Math.max(filtered.length - 1, 0));

  function toggleParentCollapse(id: string) {
    setCollapsedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function closeAll() {
    setSwitcherOpen(false);
    setAddOpen(false);
    setManaging(false);
    setShowArchived(false);
    setSelectedIds(new Set());
    setNewName("");
    setNewParentId("");
    setCreateError(null);
    setQuery("");
    setHighlight(0);
  }

  useEffect(() => {
    const refresh = () => bump((n) => n + 1);
    const onOpenWorkspaces = (e: Event) => {
      const manage = Boolean((e as CustomEvent<{ manage?: boolean }>).detail?.manage);
      window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "workspace" } }));
      setAddOpen(false);
      setShowArchived(false);
      setManaging(manage);
      setSwitcherOpen(true);
      window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 20);
    };
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except === "workspace") return;
      closeAll();
    };
    window.addEventListener("panga-data-updated", refresh);
    window.addEventListener("panga-workspace-switched", refresh);
    window.addEventListener("panga-open-workspaces", onOpenWorkspaces);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    return () => {
      window.removeEventListener("panga-data-updated", refresh);
      window.removeEventListener("panga-workspace-switched", refresh);
      window.removeEventListener("panga-open-workspaces", onOpenWorkspaces);
      window.removeEventListener("panga-close-overlays", onCloseOverlays);
    };
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-ui-layout"));
    }
    if (!switcherOpen && !addOpen) return;
    function onPointerDown(e: MouseEvent | TouchEvent) {
      const target = e.target as Node | null;
      if (wrapRef.current && target && !wrapRef.current.contains(target)) closeAll();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") closeAll();
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [switcherOpen, addOpen]);

  async function handleSwitch(id: string) {
    if (id !== active.id) {
      try {
        await switchWorkspace(id);
        onChanged();
      } catch (e) {
        showToast(e instanceof Error ? e.message : "Could not switch workspace.", "error");
      }
    }
    closeAll();
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean || creating) return;
    setCreateError(null);
    setCreating(true);
    try {
      await createWorkspace(clean, {
        parentWorkspaceId: newParentId || null,
      });
      onChanged();
      closeAll();
      showToast(`Created workspace "${clean}".`, "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not create workspace.";
      setCreateError(msg);
      showToast(msg, "error");
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(id: string, name: string) {
    if (
      !(await confirmDelete({
        kind: "workspace",
        name,
        detail: "All of its tasks, notes, links, media links, and clips are removed. Your reminders and AI keys are not affected.",
      }))
    ) {
      return;
    }
    const wasActive = id === active.id;
    await deleteWorkspace(id);
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (wasActive) onChanged();
    bump((n) => n + 1);
  }

  async function handleArchiveSingle(id: string, name: string, archive: boolean) {
    if (archive) {
      const wasActive = id === active.id;
      const ok = await archiveWorkspace(id);
      if (!ok) return;
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (wasActive) onChanged();
      bump((n) => n + 1);
      showToast(`Archived workspace "${name}".`, "info");
    } else {
      const ok = unarchiveWorkspace(id);
      if (!ok) return;
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      bump((n) => n + 1);
      showToast(`Restored workspace "${name}".`, "success");
    }
  }

  function toggleSelected(id: string) {
    if (id === DEFAULT_WORKSPACE_ID) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleBulkDelete() {
    const targets = visibleWorkspaces.filter((w) => w.id !== DEFAULT_WORKSPACE_ID && selectedIds.has(w.id));
    if (targets.length === 0 || bulkBusy) return;
    const confirmed =
      targets.length === 1
        ? await confirmDelete({
            kind: "workspace",
            name: targets[0].name,
            detail: "All of its tasks, notes, links, media links, and clips are removed. Your reminders and AI keys are not affected.",
          })
        : await confirmAction({
            title: `Delete ${targets.length} workspaces?`,
            message: `Delete ${targets.map((w) => w.name).join(", ")}? All of their tasks, notes, links, media links, and clips are removed. Your reminders and AI keys are not affected.`,
            confirmLabel: `Delete ${targets.length}`,
            cancelLabel: "Cancel",
            danger: true,
          });
    if (!confirmed) return;
    setBulkBusy("delete");
    try {
      const activeDeleted = targets.some((w) => w.id === active.id);
      const count = await deleteWorkspaces(targets.map((w) => w.id));
      setSelectedIds(new Set());
      if (activeDeleted) onChanged();
      bump((n) => n + 1);
      showToast(
        count === 1 ? `Deleted workspace "${targets[0].name}".` : `Deleted ${count} workspaces.`,
        "info"
      );
    } finally {
      setBulkBusy(null);
    }
  }

  async function handleBulkArchiveToggle(archive: boolean) {
    const targets = visibleWorkspaces.filter((w) => w.id !== DEFAULT_WORKSPACE_ID && selectedIds.has(w.id));
    if (targets.length === 0 || bulkBusy) return;
    setBulkBusy(archive ? "archive" : "unarchive");
    try {
      if (archive) {
        const activeArchived = targets.some((w) => w.id === active.id);
        const count = await archiveWorkspaces(targets.map((w) => w.id));
        setSelectedIds(new Set());
        if (activeArchived) onChanged();
        bump((n) => n + 1);
        showToast(
          count === 1 ? `Archived workspace "${targets[0].name}".` : `Archived ${count} workspaces.`,
          "info"
        );
      } else {
        const count = unarchiveWorkspaces(targets.map((w) => w.id));
        setSelectedIds(new Set());
        bump((n) => n + 1);
        showToast(
          count === 1 ? `Restored workspace "${targets[0].name}".` : `Restored ${count} workspaces.`,
          "success"
        );
      }
    } finally {
      setBulkBusy(null);
    }
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length) setHighlight((activeHighlight + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length) setHighlight((activeHighlight - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (managing || showArchived) return;
      const target = filtered[activeHighlight];
      if (target) void handleSwitch(target.workspace.id);
    }
  }

  function handleRename(id: string, name: string): boolean {
    try {
      renameWorkspace(id, name);
      bump((n) => n + 1);
      if (id === active.id) onChanged();
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not rename workspace.", "error");
      return false;
    }
  }

  function handleParentChange(id: string, parentId: string) {
    try {
      setWorkspaceParent(id, parentId || null);
      bump((n) => n + 1);
      onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not move workspace under that parent.", "error");
      bump((n) => n + 1);
    }
  }

  async function handleShareWorkspace() {
    if (!shareTarget || shareBusy) return;
    setShareBusy(true);
    try {
      const res = await shareOrDownloadWorkspaceBundle(shareTarget.id, {
        includeReminders: shareIncludeReminders,
      });
      if (res.method === "shared") {
        showToast(`Shared workspace "${shareTarget.name}".`, "success");
        setShareTarget(null);
      } else if (res.method === "downloaded") {
        showToast(`Downloaded ${res.fileName}`, "success");
        setShareTarget(null);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not export workspace.", "error");
    } finally {
      setShareBusy(false);
    }
  }

  async function handleImportWorkspaceFile(file: File) {
    if (importingWorkspace) return;
    setImportingWorkspace(true);
    try {
      const text = await file.text();
      const created = await importWorkspaceBundle(text);
      bump((n) => n + 1);
      onChanged();
      setAddOpen(false);
      setSwitcherOpen(false);
      showToast(`Imported workspace "${created.name}".`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not import workspace file.", "error");
    } finally {
      setImportingWorkspace(false);
    }
  }

  const nonMainActiveWorkspaces = activeWorkspaces.filter((w) => w.id !== DEFAULT_WORKSPACE_ID);
  const deletableFiltered = filtered.filter(({ workspace }) => workspace.id !== DEFAULT_WORKSPACE_ID);
  const selectedDeletableIds = visibleWorkspaces
    .filter((w) => w.id !== DEFAULT_WORKSPACE_ID && selectedIds.has(w.id))
    .map((w) => w.id);
  const allFilteredSelected =
    deletableFiltered.length > 0 && deletableFiltered.every(({ workspace }) => selectedIds.has(workspace.id));

  function toggleSelectAllFiltered() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const { workspace } of deletableFiltered) next.delete(workspace.id);
      } else {
        for (const { workspace } of deletableFiltered) next.add(workspace.id);
      }
      return next;
    });
  }

  return (
    <div className={compact ? "workspace-bar-compact" : "workspace-bar"} ref={wrapRef}>
      {compact ? (
        <button
          type="button"
          className="workspace-trigger workspace-trigger-compact clickable"
          aria-label={`Workspace: ${formatWorkspaceLabel(active, allWorkspaces)}`}
          aria-haspopup="menu"
          aria-expanded={switcherOpen}
          onClick={() => {
            if (!switcherOpen) {
              window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "workspace" } }));
            }
            setAddOpen(false);
            setSwitcherOpen((o) => !o);
          }}
        >
          <span className="workspace-trigger-label">
            <strong>{formatWorkspaceLabel(active, allWorkspaces)}</strong>
          </span>
          <span className={`workspace-caret${switcherOpen ? " workspace-caret-open" : ""}`} aria-hidden="true" />
        </button>
      ) : (
        <div className="workspace-bar-controls">
          <button
            type="button"
            className="workspace-trigger clickable"
            aria-haspopup="menu"
            aria-expanded={switcherOpen}
            onClick={() => {
              if (!switcherOpen) {
                window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "workspace" } }));
              }
              setAddOpen(false);
              setSwitcherOpen((o) => !o);
            }}
          >
            <span className="workspace-trigger-label">
              Workspace: <strong>{formatWorkspaceLabel(active, allWorkspaces)}</strong>
            </span>
            <span className={`workspace-caret${switcherOpen ? " workspace-caret-open" : ""}`} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="btn-secondary workspace-add-btn clickable"
            aria-haspopup="dialog"
            aria-expanded={addOpen}
            onClick={() => {
              if (!addOpen) {
                window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "workspace" } }));
              }
              setSwitcherOpen(false);
              setManaging(false);
              setShowArchived(false);
              setNewParentId("");
              setCreateError(null);
              setAddOpen((o) => !o);
            }}
          >
            + Add workspace
          </button>
        </div>
      )}

      {switcherOpen && (
        <div className="workspace-menu dropdown-anim sweep-on-mount" role="menu" aria-label="Workspaces">
          <div className="panel-head-row">
            <strong className="panel-head-title">
              {showArchived ? "Archived workspaces" : "Workspaces"}
            </strong>
            <div className="workspace-head-actions">
              <button
                type="button"
                className={`workspace-archive-toggle clickable${showArchived ? " workspace-archive-toggle-on" : ""}`}
                aria-label={showArchived ? "Show active workspaces" : "Show archived workspaces"}
                aria-pressed={showArchived}
                title={
                  showArchived
                    ? "Back to active workspaces"
                    : archivedWorkspaces.length > 0
                    ? `Archived workspaces (${archivedWorkspaces.length})`
                    : "Archived workspaces"
                }
                onClick={() => {
                  setShowArchived((prev) => !prev);
                  setSelectedIds(new Set());
                  setHighlight(0);
                }}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="21 8 21 21 3 21 3 8" />
                  <rect x="1" y="3" width="22" height="5" />
                  <line x1="10" y1="12" x2="14" y2="12" />
                </svg>
                {archivedWorkspaces.length > 0 && (
                  <span className="workspace-archive-count">{archivedWorkspaces.length}</span>
                )}
              </button>
              <button
                type="button"
                className="modal-close-x clickable"
                aria-label="Close workspace switcher"
                onClick={closeAll}
              >
                ×
              </button>
            </div>
          </div>
          <input
            ref={searchInputRef}
            type="text"
            className="workspace-search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setHighlight(0);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder={showArchived ? "Filter archived workspaces…" : "Filter workspaces…"}
            aria-label={showArchived ? "Filter archived workspaces by name" : "Filter workspaces by name"}
            autoComplete="off"
            spellCheck={false}
          />
          {(!showArchived || archivedWorkspaces.length > 0 || managing) && (
            <div className="workspace-actions">
              {compact && !showArchived && (
                <button
                  type="button"
                  className="workspace-item clickable"
                  role="menuitem"
                  onClick={() => {
                    setSwitcherOpen(false);
                    setManaging(false);
                    setShowArchived(false);
                    setNewParentId("");
                    setCreateError(null);
                    setAddOpen(true);
                  }}
                >
                  + Add workspace
                </button>
              )}
              <button
                type="button"
                className={`workspace-item clickable${managing ? " workspace-item-on" : ""}`}
                role="menuitem"
                aria-pressed={managing}
                onClick={() => {
                  setManaging((m) => {
                    if (m) setSelectedIds(new Set());
                    return !m;
                  });
                }}
              >
                {managing ? "Done managing" : "Manage workspaces"}
              </button>
              {managing && deletableFiltered.length > 0 && (
                <div className="workspace-bulk-bar">
                  <label className="workspace-select-all">
                    <input
                      type="checkbox"
                      aria-label="Select all workspaces"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                    />
                    <span>Select all ({deletableFiltered.length})</span>
                  </label>
                  <div className="workspace-bulk-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={selectedDeletableIds.length === 0 || bulkBusy !== null}
                      onClick={() => void handleBulkArchiveToggle(!showArchived)}
                    >
                      {showArchived
                        ? bulkBusy === "unarchive"
                          ? "Restoring…"
                          : `Unarchive selected (${selectedDeletableIds.length})`
                        : bulkBusy === "archive"
                        ? "Archiving…"
                        : `Archive selected (${selectedDeletableIds.length})`}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable workspace-delete"
                      disabled={selectedDeletableIds.length === 0 || bulkBusy !== null}
                      onClick={() => void handleBulkDelete()}
                    >
                      {bulkBusy === "delete" ? "Deleting…" : `Delete selected (${selectedDeletableIds.length})`}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          <ul className="workspace-list">
            {filtered.length === 0 && (
              <li className="workspace-empty">
                <p className="tl-empty">
                  {q
                    ? showArchived
                      ? `No archived workspace named “${query.trim()}”.`
                      : `No workspace named “${query.trim()}”. Use + Add workspace to create one.`
                    : "No archived workspaces yet. Use Manage workspaces to archive workspaces."}
                </p>
              </li>
            )}
            {filtered.map(({ workspace: w, depth, hasChildren, childCount }, i) => {
              const isCollapsed = !q && collapsedParentIds.has(w.id);
              return (
              <li key={`${showArchived ? "arch" : "act"}-${w.id}`} className="workspace-row" data-depth={depth}>
                {managing ? (
                  <div className="workspace-manage-item">
                    <div className="workspace-manage-top">
                      {hasChildren && !q && (
                        <button
                          type="button"
                          className="workspace-collapse-btn clickable"
                          aria-expanded={!isCollapsed}
                          aria-label={
                            isCollapsed
                              ? `Expand subworkspaces of ${w.name}`
                              : `Collapse subworkspaces of ${w.name}`
                          }
                          onClick={() => toggleParentCollapse(w.id)}
                        >
                          <span aria-hidden="true">{isCollapsed ? "▸" : "▾"}</span>
                        </button>
                      )}
                      {w.id !== DEFAULT_WORKSPACE_ID && (
                        <input
                          type="checkbox"
                          className="workspace-select-check"
                          aria-label={`Select ${w.name}`}
                          checked={selectedIds.has(w.id)}
                          onChange={() => toggleSelected(w.id)}
                        />
                      )}
                      <input
                        key={`rename-${w.id}-${w.name}`}
                        className="workspace-rename"
                        defaultValue={w.name}
                        aria-label={`Rename ${w.name}`}
                        maxLength={60}
                        onBlur={(e) => {
                          const next = e.target.value.trim();
                          if (next && next !== w.name) {
                            if (!handleRename(w.id, next)) {
                              e.target.value = w.name;
                            }
                          } else {
                            e.target.value = w.name;
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                        }}
                      />
                      {hasChildren && isCollapsed && (
                        <span className="workspace-collapsed-count">+{childCount}</span>
                      )}
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        aria-label={`Share ${w.name}`}
                        onClick={() => {
                          setShareIncludeReminders(false);
                          setShareTarget({ id: w.id, name: w.name });
                        }}
                      >
                        Share
                      </button>
                      {w.id !== DEFAULT_WORKSPACE_ID && (
                        <>
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable"
                            aria-label={showArchived ? `Unarchive ${w.name}` : `Archive ${w.name}`}
                            onClick={() => void handleArchiveSingle(w.id, w.name, !showArchived)}
                          >
                            {showArchived ? "Unarchive" : "Archive"}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable workspace-delete"
                            onClick={() => void handleDelete(w.id, w.name)}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                    {w.id !== DEFAULT_WORKSPACE_ID && !showArchived && (
                      <label className="workspace-parent-label">
                        <span>Parent</span>
                        <select
                          aria-label={`Parent workspace for ${w.name}`}
                          value={w.parentWorkspaceId ?? ""}
                          onChange={(e) => handleParentChange(w.id, e.target.value)}
                        >
                          <option value="">None (top level)</option>
                          {nonMainActiveWorkspaces
                            .filter((cand) => cand.id !== w.id && !isDescendantOf(cand.id, w.id, activeWorkspaces))
                            .map((cand) => (
                              <option key={cand.id} value={cand.id}>
                                {formatWorkspaceLabel(cand, allWorkspaces)}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                  </div>
                ) : showArchived ? (
                  <div className="workspace-archived-row">
                    {hasChildren && !q && (
                      <button
                        type="button"
                        className="workspace-collapse-btn clickable"
                        aria-expanded={!isCollapsed}
                        aria-label={
                          isCollapsed
                            ? `Expand subworkspaces of ${w.name}`
                            : `Collapse subworkspaces of ${w.name}`
                        }
                        onClick={() => toggleParentCollapse(w.id)}
                      >
                        <span aria-hidden="true">{isCollapsed ? "▸" : "▾"}</span>
                      </button>
                    )}
                    <span className={`workspace-archived-name workspace-depth-${Math.min(depth, 4)}`}>
                      {depth > 0 ? `↳ ${w.name}` : formatWorkspaceLabel(w, allWorkspaces)}
                      {hasChildren && isCollapsed && (
                        <>
                          {" "}
                          <span className="workspace-collapsed-count">+{childCount}</span>
                        </>
                      )}
                    </span>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      aria-label={`Unarchive ${w.name}`}
                      onClick={() => void handleArchiveSingle(w.id, w.name, false)}
                    >
                      Unarchive
                    </button>
                  </div>
                ) : (
                  <div className="workspace-tree-item">
                    {hasChildren && !q && (
                      <button
                        type="button"
                        className="workspace-collapse-btn clickable"
                        aria-expanded={!isCollapsed}
                        aria-label={
                          isCollapsed
                            ? `Expand subworkspaces of ${w.name}`
                            : `Collapse subworkspaces of ${w.name}`
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleParentCollapse(w.id);
                        }}
                      >
                        <span aria-hidden="true">{isCollapsed ? "▸" : "▾"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={`workspace-item workspace-depth-${Math.min(depth, 4)} clickable${w.id === active.id ? " workspace-item-active" : ""}${q && i === activeHighlight ? " workspace-item-hl" : ""}`}
                      role="menuitemradio"
                      aria-checked={w.id === active.id}
                      onClick={() => void handleSwitch(w.id)}
                    >
                      <span>
                        {w.id === DEFAULT_WORKSPACE_ID ? `${w.name} (Global)` : depth > 0 ? `↳ ${w.name}` : w.name}
                      </span>
                      {hasChildren && isCollapsed && (
                        <span className="workspace-collapsed-count">+{childCount}</span>
                      )}
                    </button>
                  </div>
                )}
              </li>
              );
            })}
          </ul>
          <div className="panel-foot-row">
            <button type="button" className="btn-secondary btn-small clickable" onClick={closeAll}>
              Close
            </button>
          </div>
        </div>
      )}

      {addOpen && (
        <div className="workspace-menu workspace-add-dialog dropdown-anim sweep-on-mount" role="dialog" aria-label="Add workspace">
          <div className="panel-head-row">
            <strong className="panel-head-title">Add workspace</strong>
            <button
              type="button"
              className="modal-close-x clickable"
              aria-label="Close add workspace"
              onClick={closeAll}
            >
              ×
            </button>
          </div>
          <form className="workspace-add-form" onSubmit={(e) => void handleCreateSubmit(e)}>
            <label className="workspace-field">
              <span>Name</span>
              <input
                autoFocus
                type="text"
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  if (createError) setCreateError(null);
                }}
                placeholder="e.g. Client app, Fitness, Study"
                aria-label="New workspace name"
                maxLength={60}
              />
            </label>
            <label className="workspace-field">
              <span>Parent workspace (optional)</span>
              <select
                aria-label="Parent workspace"
                value={newParentId}
                onChange={(e) => {
                  setNewParentId(e.target.value);
                  if (createError) setCreateError(null);
                }}
              >
                <option value="">Top-level workspace</option>
                {nonMainActiveWorkspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {formatWorkspaceLabel(w, allWorkspaces)}
                  </option>
                ))}
              </select>
            </label>
            {createError && (
              <p className="form-error" role="alert" style={{ margin: 0 }}>
                {createError}
              </p>
            )}
            <div className="panel-foot-row" style={{ flexWrap: "wrap", gap: 8 }}>
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                disabled={importingWorkspace || creating}
                onClick={() => importWsInputRef.current?.click()}
              >
                {importingWorkspace ? "Importing…" : "Import shared workspace"}
              </button>
              <input
                ref={importWsInputRef}
                type="file"
                accept=".json,.panga-workspace.json,application/json"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportWorkspaceFile(f);
                  e.target.value = "";
                }}
              />
              <button type="button" className="btn-secondary btn-small clickable" onClick={closeAll}>
                Close
              </button>
              <button
                type="submit"
                className="btn-primary btn-small clickable"
                disabled={!newName.trim() || creating}
              >
                {creating ? "Creating…" : "Create workspace"}
              </button>
            </div>
          </form>
        </div>
      )}

      {shareTarget && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Share workspace ${shareTarget.name}`}
          onClick={() => !shareBusy && setShareTarget(null)}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header className="modal-header">
              <span>Share workspace &ldquo;{shareTarget.name}&rdquo;</span>
              <button
                type="button"
                className="modal-close-x clickable"
                aria-label="Close share workspace"
                disabled={shareBusy}
                onClick={() => setShareTarget(null)}
              >
                ×
              </button>
            </header>
            <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
                Exports a sanitized <code>.panga-workspace.json</code> bundle of this workspace. AI API keys, Google Drive tokens, chat history, and other workspaces are never included.
              </p>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={shareIncludeReminders}
                  onChange={(e) => setShareIncludeReminders(e.target.checked)}
                />
                <span>Include reminders created in this workspace</span>
              </label>
              <div className="panel-foot-row">
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={shareBusy}
                  onClick={() => setShareTarget(null)}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  disabled={shareBusy}
                  onClick={() => void handleShareWorkspace()}
                >
                  {shareBusy ? "Preparing…" : "Share / Download bundle"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

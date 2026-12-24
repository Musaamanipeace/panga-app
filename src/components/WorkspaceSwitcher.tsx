import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  DEFAULT_WORKSPACE_ID,
  DELETED_WORKSPACE_RETENTION_DAYS,
  MAX_WORKSPACE_NAME_LENGTH,
  archiveWorkspace,
  createWorkspace,
  deleteWorkspace,
  deleteWorkspaceForever,
  formatWorkspaceItemCounts,
  formatWorkspaceLabel,
  getActiveWorkspace,
  getDeletedWorkspaceDaysLeft,
  getWorkspaceItemCounts,
  isWorkspaceArchived,
  listDeletedWorkspaces,
  listWorkspaces,
  renameWorkspace,
  restoreDeletedWorkspace,
  switchWorkspace,
  unarchiveWorkspace,
  type WorkspaceInfo,
} from "../data/workspaces";
import { showErrorToast } from "./ui";
import { PANGA_REMOTE_APPLIED_EVENT } from "../sync/remoteEvents";
import ScrollSelector, { type ScrollSelectorItem } from "./skeleton/ScrollSelector";
import ManageDialog from "./skeleton/ManageDialog";

const PublishWorkspaceModal = lazy(() => import("../cloud/PublishWorkspaceModal"));

function IconPublishSmall() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  );
}

function IconPencilSmall() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function IconArchiveSmall() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="20" height="5" x="2" y="3" rx="1" />
      <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" />
      <path d="M10 12h4" />
    </svg>
  );
}

function IconTrashSmall() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}

function IconRestoreSmall() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function IconCheckSmall() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function IconCloseSmall() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function orderActiveWorkspaces(items: WorkspaceInfo[]): WorkspaceInfo[] {
  const active = items.filter((w) => !isWorkspaceArchived(w));
  const byId = new Map(active.map((w) => [w.id, w]));
  const childrenByParent = new Map<string, WorkspaceInfo[]>();
  const roots: WorkspaceInfo[] = [];

  for (const w of active) {
    if (w.id !== DEFAULT_WORKSPACE_ID && w.parentWorkspaceId && byId.has(w.parentWorkspaceId)) {
      const list = childrenByParent.get(w.parentWorkspaceId) ?? [];
      list.push(w);
      childrenByParent.set(w.parentWorkspaceId, list);
    } else {
      roots.push(w);
    }
  }

  roots.sort((a, b) => {
    if (a.id === DEFAULT_WORKSPACE_ID) return -1;
    if (b.id === DEFAULT_WORKSPACE_ID) return 1;
    return 0;
  });

  const ordered: WorkspaceInfo[] = [];
  const visited = new Set<string>();
  const visit = (ws: WorkspaceInfo) => {
    if (visited.has(ws.id)) return;
    visited.add(ws.id);
    ordered.push(ws);
    for (const child of childrenByParent.get(ws.id) ?? []) {
      visit(child);
    }
  };
  for (const root of roots) visit(root);
  for (const w of active) visit(w);
  return ordered;
}

function WorkspaceSwitcherRouterBridge({
  navRef,
}: {
  navRef: React.MutableRefObject<((route: string) => void) | null>;
}) {
  const navigate = useNavigate();
  useEffect(() => {
    navRef.current = (route: string) => navigate(route);
    return () => {
      navRef.current = null;
    };
  }, [navigate, navRef]);
  return null;
}

/**
 * Horizontally scrollable workspace chip row with trailing + chip.
 * Active workspace chip opens a centered management dialog with Rename, Archive,
 * Delete (30-day Recently deleted), Archived (n), Recently deleted (n), and New workspace.
 */
export default function WorkspaceSwitcher({
  onChanged,
  compact = false,
}: {
  onChanged: () => void;
  compact?: boolean;
}) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSubOpen, setNewSubOpen] = useState(false);
  const [newParentId, setNewParentId] = useState<string>("");
  const [newError, setNewError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [archivedExpanded, setArchivedExpanded] = useState(true);
  const [deletedExpanded, setDeletedExpanded] = useState(true);

  const [countsById, setCountsById] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceInfo | null>(null);
  const [deleteTargetCounts, setDeleteTargetCounts] = useState<string>("Loading items…");
  const [deleteForeverTarget, setDeleteForeverTarget] = useState<WorkspaceInfo | null>(null);
  const [deleteForeverCounts, setDeleteForeverCounts] = useState<string>("Loading items…");
  const [publishTarget, setPublishTarget] = useState<WorkspaceInfo | null>(null);
  const [busy, setBusy] = useState(false);

  const [, bump] = useState(0);
  const inRouter = useInRouterContext();
  const routerNavRef = useRef<((route: string) => void) | null>(null);
  const triggerElRef = useRef<HTMLButtonElement | null>(null);
  const newInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const allWorkspaces = listWorkspaces();
  const activeWorkspaces = useMemo(
    () => orderActiveWorkspaces(allWorkspaces),
    [allWorkspaces]
  );
  const archivedWorkspaces = useMemo(
    () => allWorkspaces.filter((w) => isWorkspaceArchived(w)),
    [allWorkspaces]
  );
  const deletedWorkspaces = listDeletedWorkspaces();
  const active = getActiveWorkspace();

  const parentCandidates = useMemo(
    () => activeWorkspaces.filter((w) => w.id !== DEFAULT_WORKSPACE_ID),
    [activeWorkspaces]
  );

  const clearInlineState = useCallback(() => {
    setNewOpen(false);
    setNewName("");
    setNewSubOpen(false);
    setNewParentId("");
    setNewError(null);
    setRenamingId(null);
    setRenameDraft("");
    setRenameError(null);
    setNotice(null);
  }, []);

  const closeDialog = useCallback(() => {
    setDialogOpen(false);
    setDeleteTarget(null);
    setDeleteForeverTarget(null);
    clearInlineState();
  }, [clearInlineState]);

  const openManageDialog = useCallback(
    (triggerEl: HTMLButtonElement | null, startWithNew = false) => {
      if (triggerEl) triggerElRef.current = triggerEl;
      window.dispatchEvent(
        new CustomEvent("panga-close-overlays", { detail: { except: "workspace" } })
      );
      clearInlineState();
      setDialogOpen(true);
      if (startWithNew) {
        setNewOpen(true);
      }
    },
    [clearInlineState]
  );

  // Refresh when workspace list or data updates externally.
  useEffect(() => {
    const refresh = () => bump((n) => n + 1);
    const onOpenWorkspaces = () => {
      openManageDialog(null, false);
    };
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except === "workspace" || except === "this_screen") return;
      closeDialog();
    };
    window.addEventListener("panga-data-updated", refresh);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, refresh);
    window.addEventListener("panga-workspaces-updated", refresh);
    window.addEventListener("panga-workspace-switched", refresh);
    window.addEventListener("panga-open-workspaces", onOpenWorkspaces);
    window.addEventListener("panga-close-overlays", onCloseOverlays);
    return () => {
      window.removeEventListener("panga-data-updated", refresh);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, refresh);
      window.removeEventListener("panga-workspaces-updated", refresh);
      window.removeEventListener("panga-workspace-switched", refresh);
      window.removeEventListener("panga-open-workspaces", onOpenWorkspaces);
      window.removeEventListener("panga-close-overlays", onCloseOverlays);
    };
  }, [openManageDialog, closeDialog]);

  // Load item counts for Recently deleted entries while dialog is open.
  const deletedIdsKey = deletedWorkspaces.map((w) => w.id).join(",");
  useEffect(() => {
    if (!dialogOpen || deletedWorkspaces.length === 0) return;
    let cancelled = false;
    void Promise.all(
      deletedWorkspaces.map(async (w) => {
        const c = await getWorkspaceItemCounts(w.id);
        return [w.id, formatWorkspaceItemCounts(c)] as const;
      })
    ).then((entries) => {
      if (cancelled) return;
      setCountsById((prev) => {
        const next = { ...prev };
        for (const [id, text] of entries) next[id] = text;
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, deletedIdsKey]);

  // Focus inline rename input when opened.
  useEffect(() => {
    if (!renamingId) return;
    const t = window.setTimeout(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(t);
  }, [renamingId]);

  // Focus New workspace input when toggled open inside an already-open dialog.
  useEffect(() => {
    if (!dialogOpen || !newOpen) return;
    const t = window.setTimeout(() => {
      newInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(t);
  }, [dialogOpen, newOpen]);

  async function handleSwitch(id: string, navigateToHome = false) {
    if (id !== active.id) {
      try {
        await switchWorkspace(id);
        onChanged();
      } catch (e) {
        showErrorToast(e, { action: "switch workspaces", area: "storage", scope: "WorkspaceSwitcher.switch" });
        return;
      }
    }
    closeDialog();
    if (navigateToHome) {
      routerNavRef.current?.("/home?tab=Home");
    }
  }

  function startRename(ws: WorkspaceInfo) {
    setNotice(null);
    setNewOpen(false);
    setRenameError(null);
    setRenamingId(ws.id);
    setRenameDraft(ws.name);
  }

  function cancelRename() {
    setRenamingId(null);
    setRenameDraft("");
    setRenameError(null);
  }

  function saveRename(ws: WorkspaceInfo) {
    const clean = renameDraft.trim();
    if (!clean) {
      setRenameError("Workspace name cannot be empty.");
      return;
    }
    if (clean.length > MAX_WORKSPACE_NAME_LENGTH) {
      setRenameError(`Workspace name must be ${MAX_WORKSPACE_NAME_LENGTH} characters or fewer.`);
      return;
    }
    if (clean === ws.name) {
      cancelRename();
      return;
    }
    try {
      renameWorkspace(ws.id, clean);
      cancelRename();
      bump((n) => n + 1);
      if (ws.id === active.id) onChanged();
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : "Could not rename workspace.");
    }
  }

  function getProtectionMessage(ws: WorkspaceInfo, action: "archive" | "delete"): string | null {
    if (activeWorkspaces.length <= 1) {
      return `Cannot ${action} the last remaining active workspace.`;
    }
    if (ws.id === DEFAULT_WORKSPACE_ID) {
      return `Cannot ${action} the main Global workspace.`;
    }
    return null;
  }

  async function handleArchive(ws: WorkspaceInfo) {
    const reason = getProtectionMessage(ws, "archive");
    if (reason) {
      setNotice(reason);
      return;
    }
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const wasActive = ws.id === active.id;
      await archiveWorkspace(ws.id);
      if (wasActive) onChanged();
      bump((n) => n + 1);
      setNotice(`Archived "${ws.name}". Restore it below anytime.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not archive workspace.");
    } finally {
      setBusy(false);
    }
  }

  async function openDeleteConfirm(ws: WorkspaceInfo, fromArchived = false) {
    if (!fromArchived) {
      const reason = getProtectionMessage(ws, "delete");
      if (reason) {
        setNotice(reason);
        return;
      }
    }
    setNotice(null);
    setDeleteTarget(ws);
    setDeleteTargetCounts("Counting items…");
    const counts = await getWorkspaceItemCounts(ws.id);
    setDeleteTargetCounts(formatWorkspaceItemCounts(counts));
  }

  async function confirmSoftDelete() {
    if (!deleteTarget || busy) return;
    const target = deleteTarget;
    setBusy(true);
    try {
      const wasActive = target.id === active.id;
      await deleteWorkspace(target.id);
      setDeleteTarget(null);
      if (wasActive) onChanged();
      bump((n) => n + 1);
      setNotice(
        `Moved "${target.name}" to Recently deleted for ${DELETED_WORKSPACE_RETENTION_DAYS} days.`
      );
    } catch (err) {
      setDeleteTarget(null);
      setNotice(err instanceof Error ? err.message : "Could not delete workspace.");
    } finally {
      setBusy(false);
    }
  }

  async function openDeleteForeverConfirm(ws: WorkspaceInfo) {
    setNotice(null);
    setDeleteForeverTarget(ws);
    if (countsById[ws.id]) {
      setDeleteForeverCounts(countsById[ws.id]);
      return;
    }
    setDeleteForeverCounts("Counting items…");
    const counts = await getWorkspaceItemCounts(ws.id);
    const formatted = formatWorkspaceItemCounts(counts);
    setCountsById((prev) => ({ ...prev, [ws.id]: formatted }));
    setDeleteForeverCounts(formatted);
  }

  async function confirmDeleteForever() {
    if (!deleteForeverTarget || busy) return;
    const target = deleteForeverTarget;
    setBusy(true);
    try {
      await deleteWorkspaceForever(target.id);
      setDeleteForeverTarget(null);
      bump((n) => n + 1);
      setNotice(`Permanently deleted "${target.name}".`);
    } catch (err) {
      setDeleteForeverTarget(null);
      setNotice(err instanceof Error ? err.message : "Could not permanently delete workspace.");
    } finally {
      setBusy(false);
    }
  }

  function handleRestoreArchived(ws: WorkspaceInfo) {
    unarchiveWorkspace(ws.id);
    setNotice(`Restored "${ws.name}".`);
    bump((n) => n + 1);
  }

  function handleRestoreDeleted(ws: WorkspaceInfo) {
    restoreDeletedWorkspace(ws.id);
    setNotice(`Restored "${ws.name}".`);
    bump((n) => n + 1);
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (creating) return;
    const clean = newName.trim();
    if (!clean) {
      setNewError("Workspace name cannot be empty.");
      return;
    }
    if (clean.length > MAX_WORKSPACE_NAME_LENGTH) {
      setNewError(`Workspace name must be ${MAX_WORKSPACE_NAME_LENGTH} characters or fewer.`);
      return;
    }
    setNewError(null);
    setCreating(true);
    try {
      const parentWorkspaceId = newSubOpen && newParentId ? newParentId : null;
      await createWorkspace(clean, { parentWorkspaceId });
      onChanged();
      closeDialog();
      routerNavRef.current?.("/home?tab=Home");
    } catch (err) {
      setNewError(err instanceof Error ? err.message : "Could not create workspace.");
    } finally {
      setCreating(false);
    }
  }

  const scrollItems: ScrollSelectorItem[] = activeWorkspaces.map((w) => {
    const label = formatWorkspaceLabel(w, allWorkspaces);
    return {
      id: w.id,
      label,
      ariaLabel: w.id === active.id ? `${label} — manage workspaces` : `Switch to ${label}`,
    };
  });

  const handleDialogEscape = () => {
    if (renamingId) {
      cancelRename();
      return true;
    }
    if (newOpen) {
      setNewOpen(false);
      setNewName("");
      setNewSubOpen(false);
      setNewParentId("");
      setNewError(null);
      return true;
    }
    return false;
  };

  return (
    <div className={compact ? "workspace-bar-compact" : "workspace-bar"}>
      {inRouter && <WorkspaceSwitcherRouterBridge navRef={routerNavRef} />}

      <ScrollSelector
        testId="workspace-selector"
        ariaLabel="Workspaces"
        items={scrollItems}
        activeId={active.id}
        listExpanded={dialogOpen}
        onSelect={(id) => void handleSwitch(id)}
        onActiveClick={(el) => openManageDialog(el, false)}
        labelAction={{
          label: "Spaces",
          ariaLabel: "Spaces — manage workspaces",
          title: "Manage workspaces",
          testId: "workspace-label-chip",
          onClick: (el) => openManageDialog(el, false),
        }}
        addAction={{
          ariaLabel: "New workspace",
          title: "New workspace",
          testId: "workspace-add-chip",
          onClick: (el) => openManageDialog(el, true),
        }}
      />

      <ManageDialog
        open={dialogOpen}
        title="Workspaces"
        testId="workspace-manage-dialog"
        closeAriaLabel="Close workspaces dialog"
        returnFocusTo={triggerElRef.current}
        initialFocusRef={newOpen ? newInputRef : undefined}
        onEscape={handleDialogEscape}
        onClose={closeDialog}
      >
        <div className="sk-ws-manage-content">
          {notice && (
            <p className="sk-ws-notice" role="status" data-testid="workspace-manage-notice">
              {notice}
            </p>
          )}

          <div className="sk-ws-new-wrap">
            {!newOpen ? (
              <button
                type="button"
                className="btn-secondary sk-ws-new-trigger clickable"
                data-testid="workspace-new-btn"
                onClick={() => {
                  cancelRename();
                  setNotice(null);
                  setNewError(null);
                  setNewSubOpen(false);
                  setNewParentId("");
                  setNewOpen(true);
                }}
              >
                New workspace
              </button>
            ) : (
              <form className="sk-ws-new-form" onSubmit={(e) => void handleCreateSubmit(e)}>
                <label className="sk-ws-new-label" htmlFor="sk-ws-new-input">
                  {newSubOpen && newParentId ? "New sub-workspace" : "New workspace"}
                </label>
                <div className="sk-ws-new-row">
                  <input
                    id="sk-ws-new-input"
                    ref={newInputRef}
                    type="text"
                    className="sk-ws-new-input"
                    placeholder={newSubOpen && newParentId ? "Sub-workspace name" : "Workspace name"}
                    value={newName}
                    maxLength={MAX_WORKSPACE_NAME_LENGTH + 5}
                    onChange={(e) => {
                      setNewName(e.target.value);
                      if (newError) setNewError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        setNewOpen(false);
                        setNewName("");
                        setNewSubOpen(false);
                        setNewParentId("");
                        setNewError(null);
                      }
                    }}
                  />
                  <button
                    type="submit"
                    className="btn-primary btn-small clickable"
                    disabled={creating}
                  >
                    {creating ? "Creating…" : "Create"}
                  </button>
                </div>
                <div className="sk-ws-new-actions">
                  <button
                    type="button"
                    className={`btn-secondary btn-small sk-ws-sub-toggle clickable${newSubOpen ? " sk-ws-sub-toggle-active" : ""}`}
                    data-testid="workspace-sub-toggle"
                    aria-expanded={newSubOpen}
                    disabled={parentCandidates.length === 0}
                    title={
                      parentCandidates.length === 0
                        ? "Create a workspace first to add a sub-workspace"
                        : "Create inside a parent workspace"
                    }
                    onClick={() => {
                      setNewError(null);
                      setNewSubOpen((prev) => {
                        const next = !prev;
                        if (next && !newParentId) {
                          const defaultParent =
                            active.id !== DEFAULT_WORKSPACE_ID
                              ? active.id
                              : parentCandidates[0]?.id ?? "";
                          setNewParentId(defaultParent);
                        } else if (!next) {
                          setNewParentId("");
                        }
                        return next;
                      });
                    }}
                  >
                    {newSubOpen ? "Remove sub-workspace" : "Add sub-workspace"}
                  </button>
                  {newSubOpen && parentCandidates.length > 0 && (
                    <select
                      className="sk-ws-parent-select"
                      data-testid="workspace-parent-select"
                      aria-label="Parent workspace"
                      value={newParentId}
                      onChange={(e) => {
                        setNewParentId(e.target.value);
                        if (!e.target.value) setNewSubOpen(false);
                        if (newError) setNewError(null);
                      }}
                    >
                      {parentCandidates.map((p) => (
                        <option key={p.id} value={p.id}>
                          {formatWorkspaceLabel(p, allWorkspaces)}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {newSubOpen && newParentId && (
                  <p className="sk-ws-sub-hint">
                    The parent workspace shows items from all its sub-workspaces.
                  </p>
                )}
                {newError && (
                  <p className="sk-ws-field-error" role="alert">
                    {newError}
                  </p>
                )}
              </form>
            )}
          </div>

          <div className="sk-ws-list" role="list" aria-label="Active workspaces">
            {activeWorkspaces.map((ws) => {
              const displayLabel = formatWorkspaceLabel(ws, allWorkspaces);
              const isCurrent = ws.id === active.id;
              const isRenaming = renamingId === ws.id;
              const isChild =
                ws.id !== DEFAULT_WORKSPACE_ID &&
                Boolean(ws.parentWorkspaceId) &&
                activeWorkspaces.some((p) => p.id === ws.parentWorkspaceId);
              const archiveReason = getProtectionMessage(ws, "archive");
              const deleteReason = getProtectionMessage(ws, "delete");

              if (isRenaming) {
                return (
                  <div key={ws.id} className="sk-ws-row sk-ws-row-editing" role="listitem">
                    <form
                      className="sk-ws-rename-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        saveRename(ws);
                      }}
                    >
                      <input
                        ref={renameInputRef}
                        type="text"
                        className="sk-ws-rename-input"
                        aria-label={`Rename ${displayLabel}`}
                        value={renameDraft}
                        maxLength={MAX_WORKSPACE_NAME_LENGTH + 5}
                        onChange={(e) => {
                          setRenameDraft(e.target.value);
                          if (renameError) setRenameError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            cancelRename();
                          }
                        }}
                      />
                      <button
                        type="submit"
                        className="sk-plain-icon-btn sk-ws-icon-btn clickable"
                        aria-label={`Save name for ${displayLabel}`}
                        title="Save"
                      >
                        <IconCheckSmall />
                      </button>
                      <button
                        type="button"
                        className="sk-plain-icon-btn sk-ws-icon-btn clickable"
                        aria-label="Cancel rename"
                        title="Cancel"
                        onClick={cancelRename}
                      >
                        <IconCloseSmall />
                      </button>
                    </form>
                    {renameError && (
                      <p className="sk-ws-field-error" role="alert">
                        {renameError}
                      </p>
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={ws.id}
                  className={`sk-ws-row${isCurrent ? " sk-ws-row-active" : ""}${isChild ? " sk-ws-row-child" : ""}`}
                  role="listitem"
                  data-workspace-id={ws.id}
                >
                  <button
                    type="button"
                    className="sk-ws-name-btn clickable"
                    aria-current={isCurrent ? "true" : undefined}
                    onClick={() => void handleSwitch(ws.id, true)}
                  >
                    <span className="sk-ws-name-text">{displayLabel}</span>
                  </button>
                  <div className="sk-ws-row-actions">
                    <button
                      type="button"
                      className="sk-plain-icon-btn sk-ws-icon-btn clickable"
                      aria-label={`Publish ${displayLabel} to People`}
                      title={`Publish ${displayLabel} to People`}
                      onClick={() => {
                        setDialogOpen(false);
                        setPublishTarget(ws);
                      }}
                    >
                      <IconPublishSmall />
                    </button>
                    <button
                      type="button"
                      className="sk-plain-icon-btn sk-ws-icon-btn clickable"
                      aria-label={`Rename ${displayLabel}`}
                      title={`Rename ${displayLabel}`}
                      onClick={() => startRename(ws)}
                    >
                      <IconPencilSmall />
                    </button>
                    <button
                      type="button"
                      className={`sk-plain-icon-btn sk-ws-icon-btn clickable${archiveReason ? " sk-ws-icon-btn-muted" : ""}`}
                      aria-label={`Archive ${displayLabel}`}
                      aria-disabled={archiveReason ? "true" : undefined}
                      title={archiveReason ?? `Archive ${displayLabel}`}
                      onClick={() => void handleArchive(ws)}
                    >
                      <IconArchiveSmall />
                    </button>
                    <button
                      type="button"
                      className={`sk-plain-icon-btn sk-ws-icon-btn sk-ws-icon-btn-danger clickable${deleteReason ? " sk-ws-icon-btn-muted" : ""}`}
                      aria-label={`Delete ${displayLabel}`}
                      aria-disabled={deleteReason ? "true" : undefined}
                      title={deleteReason ?? `Delete ${displayLabel}`}
                      onClick={() => void openDeleteConfirm(ws, false)}
                    >
                      <IconTrashSmall />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {archivedWorkspaces.length > 0 && (
            <section className="sk-ws-section" aria-label="Archived workspaces">
              <button
                type="button"
                className="sk-ws-section-toggle clickable"
                aria-expanded={archivedExpanded}
                onClick={() => setArchivedExpanded((v) => !v)}
              >
                <span>Archived ({archivedWorkspaces.length})</span>
                <span aria-hidden="true">{archivedExpanded ? "▾" : "▸"}</span>
              </button>
              {archivedExpanded && (
                <div className="sk-ws-section-list" role="list">
                  {archivedWorkspaces.map((ws) => {
                    const displayLabel = formatWorkspaceLabel(ws, allWorkspaces);
                    return (
                      <div key={ws.id} className="sk-ws-row sk-ws-row-sub" role="listitem">
                        <span className="sk-ws-name-text">{displayLabel}</span>
                        <div className="sk-ws-row-actions">
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable"
                            aria-label={`Restore ${displayLabel}`}
                            onClick={() => handleRestoreArchived(ws)}
                          >
                            Restore
                          </button>
                          <button
                            type="button"
                            className="sk-plain-icon-btn sk-ws-icon-btn sk-ws-icon-btn-danger clickable"
                            aria-label={`Delete ${displayLabel}`}
                            title={`Delete ${displayLabel}`}
                            onClick={() => void openDeleteConfirm(ws, true)}
                          >
                            <IconTrashSmall />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {deletedWorkspaces.length > 0 && (
            <section className="sk-ws-section" aria-label="Recently deleted workspaces">
              <button
                type="button"
                className="sk-ws-section-toggle clickable"
                aria-expanded={deletedExpanded}
                onClick={() => setDeletedExpanded((v) => !v)}
              >
                <span>Recently deleted ({deletedWorkspaces.length})</span>
                <span aria-hidden="true">{deletedExpanded ? "▾" : "▸"}</span>
              </button>
              {deletedExpanded && (
                <div className="sk-ws-section-list" role="list">
                  {deletedWorkspaces.map((ws) => {
                    const daysLeft = getDeletedWorkspaceDaysLeft(ws.deletedAt ?? Date.now());
                    const countsLabel = countsById[ws.id] ?? "Counting items…";
                    return (
                      <div
                        key={ws.id}
                        className="sk-ws-row sk-ws-row-deleted"
                        role="listitem"
                        data-deleted-workspace-id={ws.id}
                      >
                        <div className="sk-ws-deleted-meta">
                          <span className="sk-ws-name-text">{ws.name}</span>
                          <span className="sk-ws-deleted-sub">
                            {countsLabel} · {daysLeft} {daysLeft === 1 ? "day" : "days"} left
                          </span>
                        </div>
                        <div className="sk-ws-row-actions">
                          <button
                            type="button"
                            className="btn-secondary btn-small clickable"
                            aria-label={`Restore ${ws.name}`}
                            onClick={() => handleRestoreDeleted(ws)}
                          >
                            <IconRestoreSmall />
                            <span>Restore</span>
                          </button>
                          <button
                            type="button"
                            className="btn-danger btn-small clickable"
                            aria-label={`Delete forever ${ws.name}`}
                            onClick={() => void openDeleteForeverConfirm(ws)}
                          >
                            Delete forever
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </ManageDialog>

      <ManageDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `Delete "${deleteTarget.name}"?` : "Delete workspace?"}
        testId="workspace-delete-confirm"
        closeAriaLabel="Cancel delete workspace"
        onClose={() => setDeleteTarget(null)}
      >
        <div className="sk-ws-confirm-body">
          <p className="sk-ws-confirm-counts" data-testid="workspace-delete-counts">
            {deleteTargetCounts}
          </p>
          <p className="sk-ws-confirm-text">
            This workspace will be kept in Recently deleted for{" "}
            {DELETED_WORKSPACE_RETENTION_DAYS} days before it is removed permanently.
          </p>
          <div className="sk-ws-confirm-actions">
            <button
              type="button"
              className="btn-secondary clickable"
              disabled={busy}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn-danger clickable"
              data-testid="workspace-confirm-delete-btn"
              disabled={busy}
              onClick={() => void confirmSoftDelete()}
            >
              Delete
            </button>
          </div>
        </div>
      </ManageDialog>

      <ManageDialog
        open={Boolean(deleteForeverTarget)}
        title={
          deleteForeverTarget
            ? `Delete "${deleteForeverTarget.name}" forever?`
            : "Delete workspace forever?"
        }
        testId="workspace-delete-forever-confirm"
        closeAriaLabel="Cancel permanent delete"
        onClose={() => setDeleteForeverTarget(null)}
      >
        <div className="sk-ws-confirm-body">
          <p className="sk-ws-confirm-counts">{deleteForeverCounts}</p>
          <p className="sk-ws-confirm-text">
            This permanently deletes the workspace and all of its local data. This cannot be undone.
          </p>
          <div className="sk-ws-confirm-actions">
            <button
              type="button"
              className="btn-secondary clickable"
              disabled={busy}
              onClick={() => setDeleteForeverTarget(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn-danger clickable"
              data-testid="workspace-confirm-delete-forever-btn"
              disabled={busy}
              onClick={() => void confirmDeleteForever()}
            >
              Delete forever
            </button>
          </div>
        </div>
      </ManageDialog>

      {publishTarget && (
        <Suspense fallback={null}>
          <PublishWorkspaceModal
            open={Boolean(publishTarget)}
            workspaceId={publishTarget.id}
            workspaceName={formatWorkspaceLabel(publishTarget, allWorkspaces)}
            onClose={() => setPublishTarget(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

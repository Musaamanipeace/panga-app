import { useEffect, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { isOrbUiTarget } from "./orb/orbUi";
import {
  archiveWorkspaces,
  createWorkspace,
  deleteWorkspaces,
  formatWorkspaceLabel,
  getActiveWorkspace,
  isWorkspaceArchived,
  listWorkspaces,
  renameWorkspace,
  setWorkspacesParent,
  switchWorkspace,
  unarchiveWorkspaces,
  type WorkspaceInfo,
} from "../data/workspaces";
import { DEFAULT_WORKSPACE_ID } from "../data/workspaceState";
import { importWorkspaceBundle, shareOrDownloadWorkspaceBundle } from "../data/workspaceShare";
import { formatBytes } from "../data/media";
import {
  MAX_TEMPLATE_TOTAL_BYTES,
  buildTemplateZipFromPreview,
  importTemplateZip,
  inspectTemplateZip,
  inspectWorkspaceForTemplate,
  shareOrDownloadTemplateZip,
  type InspectedTemplateZip,
  type TemplateWorkspacePreview,
} from "../data/templateBundle";
import { showToast } from "./ui";
import { PANGA_REMOTE_APPLIED_EVENT } from "../sync/remoteEvents";
import StepperNav, { wrapStepperIndex } from "./skeleton/StepperNav";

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

/** Top-level workspace bar: switcher tree with direct selection, bulk actions atop, and Add workspace. */
export default function WorkspaceSwitcher({
  onChanged,
  compact = false,
}: {
  onChanged: () => void;
  compact?: boolean;
}) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [newName, setNewName] = useState("");
  const [newParentId, setNewParentId] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [bulkBusy, setBulkBusy] = useState<"delete" | "archive" | "unarchive" | "move" | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [moveParentOpen, setMoveParentOpen] = useState(false);
  const [moveParentId, setMoveParentId] = useState("");
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(() => new Set());
  const [shareTarget, setShareTarget] = useState<{ id: string; name: string } | null>(null);
  const [shareIncludeReminders, setShareIncludeReminders] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [templateTarget, setTemplateTarget] = useState<{ id: string; name: string } | null>(null);
  const [templatePreview, setTemplatePreview] = useState<TemplateWorkspacePreview | null>(null);
  const [templateLoading, setTemplateLoading] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [templateIncludeTasks, setTemplateIncludeTasks] = useState(true);
  const [templateIncludeLists, setTemplateIncludeLists] = useState(true);
  const [templateIncludeLinks, setTemplateIncludeLinks] = useState(true);
  const [templateIncludeNotes, setTemplateIncludeNotes] = useState(true);
  const [templateIncludeReminders, setTemplateIncludeReminders] = useState(true);
  const [templateSelectedMedia, setTemplateSelectedMedia] = useState<Set<string>>(() => new Set());
  const [templateBusy, setTemplateBusy] = useState(false);
  const [pendingTemplateImport, setPendingTemplateImport] = useState<{
    file: File;
    inspected: InspectedTemplateZip;
  } | null>(null);
  const [templateImportStartDate, setTemplateImportStartDate] = useState("");
  const [templateImportBusy, setTemplateImportBusy] = useState(false);
  const [importingWorkspace, setImportingWorkspace] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [, bump] = useState(0);
  const inRouter = useInRouterContext();
  const wrapRef = useRef<HTMLDivElement>(null);
  const importWsInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const routerNavRef = useRef<((route: string) => void) | null>(null);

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

  function clearSelectionAndEditors() {
    setSelectedIds(new Set());
    setMoveParentOpen(false);
    setMoveParentId("");
    setRowMenuId(null);
    setRenamingId(null);
    setRenameDraft("");
  }

  function closeAll() {
    setSwitcherOpen(false);
    setAddOpen(false);
    setShowArchived(false);
    clearSelectionAndEditors();
    setNewName("");
    setNewParentId("");
    setCreateError(null);
    setQuery("");
    setHighlight(0);
  }

  useEffect(() => {
    const refresh = () => bump((n) => n + 1);
    const onOpenWorkspaces = () => {
      window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "workspace" } }));
      setAddOpen(false);
      setShowArchived(false);
      clearSelectionAndEditors();
      setSwitcherOpen(true);
      window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 20);
    };
    const onCloseOverlays = (e: Event) => {
      const except = (e as CustomEvent<{ except?: string }>).detail?.except;
      if (except === "workspace" || except === "this_screen") return;
      closeAll();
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panga-ui-layout"));
    }
    if (!switcherOpen && !addOpen) return;
    function onPointerDown(e: MouseEvent | TouchEvent) {
      const target = e.target as Node | null;
      if (isOrbUiTarget(target)) return;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switcherOpen, addOpen]);

  async function handleSwitch(id: string, navigateToHome = true) {
    let ok = true;
    if (id !== active.id) {
      try {
        await switchWorkspace(id);
        onChanged();
      } catch (e) {
        ok = false;
        showToast(e instanceof Error ? e.message : "Could not switch workspace.", "error");
      }
    }
    closeAll();
    if (ok && navigateToHome) {
      routerNavRef.current?.("/home?tab=Home");
    }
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

  function toggleSelected(id: string) {
    if (id === DEFAULT_WORKSPACE_ID) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      if (next.size === 0) setMoveParentOpen(false);
      return next;
    });
  }

  async function handleBulkDelete() {
    const targets = visibleWorkspaces.filter((w) => w.id !== DEFAULT_WORKSPACE_ID && selectedIds.has(w.id));
    if (targets.length === 0 || bulkBusy) return;
    setBulkBusy("delete");
    try {
      const activeDeleted = targets.some((w) => w.id === active.id);
      await deleteWorkspaces(targets.map((w) => w.id));
      clearSelectionAndEditors();
      if (activeDeleted) onChanged();
      bump((n) => n + 1);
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
        clearSelectionAndEditors();
        if (activeArchived) onChanged();
        bump((n) => n + 1);
        showToast(
          count === 1 ? `Archived workspace "${targets[0].name}".` : `Archived ${count} workspaces.`,
          "info"
        );
      } else {
        const count = unarchiveWorkspaces(targets.map((w) => w.id));
        clearSelectionAndEditors();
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

  function handleBulkMoveToParent(e: React.FormEvent) {
    e.preventDefault();
    const targets = activeWorkspaces.filter((w) => w.id !== DEFAULT_WORKSPACE_ID && selectedIds.has(w.id));
    if (targets.length === 0 || bulkBusy) return;
    setBulkBusy("move");
    try {
      const targetParentId = moveParentId || null;
      const moved = setWorkspacesParent(
        targets.map((w) => w.id),
        targetParentId
      );
      if (targetParentId) {
        setCollapsedParentIds((prev) => {
          if (!prev.has(targetParentId)) return prev;
          const next = new Set(prev);
          next.delete(targetParentId);
          return next;
        });
      }
      clearSelectionAndEditors();
      onChanged();
      bump((n) => n + 1);
      if (moved === 0) {
        showToast("Already under that parent.", "info");
      } else {
        const parentName = targetParentId
          ? allWorkspaces.find((w) => w.id === targetParentId)?.name ?? "selected parent"
          : null;
        showToast(
          targets.length === 1
            ? parentName
              ? `Moved "${targets[0].name}" under "${parentName}".`
              : `Moved "${targets[0].name}" to top level.`
            : parentName
              ? `Moved ${targets.length} workspaces under "${parentName}".`
              : `Moved ${targets.length} workspaces to top level.`,
          "success"
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not move workspaces under that parent.", "error");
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
      if (showArchived) return;
      const target = filtered[activeHighlight];
      if (target) void handleSwitch(target.workspace.id);
    }
  }

  function handleRenameSubmit(id: string, currentName: string): boolean {
    const clean = renameDraft.trim();
    if (!clean || clean === currentName) {
      setRenamingId(null);
      setRenameDraft("");
      return false;
    }
    try {
      renameWorkspace(id, clean);
      setRenamingId(null);
      setRenameDraft("");
      setRowMenuId(null);
      bump((n) => n + 1);
      if (id === active.id) onChanged();
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not rename workspace.", "error");
      return false;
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

  function todayDateInputValue(): string {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  async function openShareAsTemplate(ws: { id: string; name: string }) {
    setRowMenuId(null);
    setTemplateTarget(ws);
    setTemplatePreview(null);
    setTemplateError(null);
    setTemplateIncludeTasks(true);
    setTemplateIncludeLists(true);
    setTemplateIncludeLinks(true);
    setTemplateIncludeNotes(true);
    setTemplateIncludeReminders(true);
    setTemplateSelectedMedia(new Set());
    setTemplateLoading(true);
    try {
      const preview = await inspectWorkspaceForTemplate(ws.id);
      setTemplatePreview(preview);
    } catch (err) {
      setTemplateError(err instanceof Error ? err.message : "Could not inspect workspace for template.");
    } finally {
      setTemplateLoading(false);
    }
  }

  async function handleExportTemplate() {
    if (!templateTarget || !templatePreview || templateBusy) return;
    setTemplateBusy(true);
    setTemplateError(null);
    try {
      const built = buildTemplateZipFromPreview(templatePreview, {
        includeTasks: templateIncludeTasks,
        includeLists: templateIncludeLists,
        includeLinks: templateIncludeLinks,
        includeNotes: templateIncludeNotes,
        includeReminders: templateIncludeReminders,
        selectedMediaIds: Array.from(templateSelectedMedia),
      });
      const res = await shareOrDownloadTemplateZip(built);
      if (res.method === "shared") {
        showToast(`Shared template "${templateTarget.name}".`, "success");
        setTemplateTarget(null);
      } else if (res.method === "downloaded") {
        showToast(`Downloaded ${res.fileName}`, "success");
        setTemplateTarget(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not export template.";
      setTemplateError(msg);
      showToast(msg, "error");
    } finally {
      setTemplateBusy(false);
    }
  }

  async function handleConfirmTemplateImport() {
    if (!pendingTemplateImport || templateImportBusy) return;
    setTemplateImportBusy(true);
    try {
      const created = await importTemplateZip(pendingTemplateImport.file, {
        startDate: templateImportStartDate || undefined,
      });
      setPendingTemplateImport(null);
      bump((n) => n + 1);
      onChanged();
      setAddOpen(false);
      setSwitcherOpen(false);
      showToast(`Imported template "${created.name}".`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not import template.", "error");
    } finally {
      setTemplateImportBusy(false);
    }
  }

  async function handleImportWorkspaceFile(file: File) {
    if (importingWorkspace) return;
    setImportingWorkspace(true);
    try {
      const isZipName = file.name.toLowerCase().endsWith(".zip");
      let isZipMagic = false;
      if (!isZipName && typeof file.slice === "function") {
        const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
        isZipMagic = head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b;
      }
      if (isZipName || isZipMagic) {
        const inspected = await inspectTemplateZip(file);
        setTemplateImportStartDate(todayDateInputValue());
        setPendingTemplateImport({ file, inspected });
        return;
      }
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
  const selectableFiltered = filtered.filter(({ workspace }) => workspace.id !== DEFAULT_WORKSPACE_ID);
  const selectedTargets = visibleWorkspaces.filter(
    (w) => w.id !== DEFAULT_WORKSPACE_ID && selectedIds.has(w.id)
  );
  const selectedCount = selectedTargets.length;
  const allFilteredSelected =
    selectableFiltered.length > 0 &&
    selectableFiltered.every(({ workspace }) => selectedIds.has(workspace.id));

  const validMoveParentOptions = nonMainActiveWorkspaces.filter(
    (cand) =>
      !selectedIds.has(cand.id) &&
      !selectedTargets.some((sel) => isDescendantOf(cand.id, sel.id, activeWorkspaces))
  );

  function toggleSelectAllFiltered() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const { workspace } of selectableFiltered) next.delete(workspace.id);
      } else {
        for (const { workspace } of selectableFiltered) next.add(workspace.id);
      }
      if (next.size === 0) setMoveParentOpen(false);
      return next;
    });
  }

  return (
    <div className={compact ? "workspace-bar-compact" : "workspace-bar"} ref={wrapRef}>
      {inRouter && <WorkspaceSwitcherRouterBridge navRef={routerNavRef} />}
      {compact ? (() => {
        const orderedActive = buildWorkspaceTreeRows(
          [...activeWorkspaces].sort((a, b) => {
            if (a.id === DEFAULT_WORKSPACE_ID) return -1;
            if (b.id === DEFAULT_WORKSPACE_ID) return 1;
            return 0;
          }),
        ).map((row) => row.workspace);
        const foundIdx = orderedActive.findIndex((w) => w.id === active.id);
        const currentIdx = foundIdx >= 0 ? foundIdx : 0;
        const activeLabel = formatWorkspaceLabel(active, allWorkspaces);
        const wsCaption = `Workspace ${currentIdx + 1} of ${Math.max(1, orderedActive.length)}`;
        const stepWorkspace = (delta: number) => {
          if (orderedActive.length <= 1) return;
          const next = orderedActive[wrapStepperIndex(currentIdx + delta, orderedActive.length)];
          if (next) void handleSwitch(next.id, false);
        };
        return (
          <StepperNav
            testId="workspace-stepper"
            label={activeLabel}
            caption={wsCaption}
            prevAriaLabel="Previous workspace"
            nextAriaLabel="Next workspace"
            listAriaLabel={`${activeLabel} — open workspaces list (${wsCaption})`}
            listExpanded={switcherOpen}
            canStep={orderedActive.length > 1}
            onPrev={() => stepWorkspace(-1)}
            onNext={() => stepWorkspace(1)}
            onOpenList={() => {
              if (!switcherOpen) {
                window.dispatchEvent(new CustomEvent("panga-close-overlays", { detail: { except: "workspace" } }));
              }
              setAddOpen(false);
              setSwitcherOpen((o) => !o);
            }}
          />
        );
      })() : (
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
              setShowArchived(false);
              clearSelectionAndEditors();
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
                  clearSelectionAndEditors();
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

          {((compact && !showArchived) || selectableFiltered.length > 0) && (
            <div className="workspace-actions">
              {compact && !showArchived && (
                <button
                  type="button"
                  className="workspace-item clickable"
                  role="menuitem"
                  onClick={() => {
                    setSwitcherOpen(false);
                    setShowArchived(false);
                    clearSelectionAndEditors();
                    setNewParentId("");
                    setCreateError(null);
                    setAddOpen(true);
                  }}
                >
                  + Add workspace
                </button>
              )}

              {selectableFiltered.length > 0 && (
                <div className="workspace-bulk-bar" role="region" aria-label="Workspace actions">
                  <label className="workspace-select-all">
                    <input
                      type="checkbox"
                      aria-label="Select all workspaces"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                    />
                    <span>
                      {selectedCount > 0
                        ? `${selectedCount} selected`
                        : `Select all (${selectableFiltered.length})`}
                    </span>
                  </label>
                  <div className="workspace-bulk-actions">
                    {!showArchived && (
                      <button
                        type="button"
                        className={`btn-secondary btn-small clickable${moveParentOpen ? " workspace-item-on" : ""}`}
                        disabled={selectedCount === 0 || bulkBusy !== null}
                        aria-expanded={moveParentOpen}
                        onClick={() => {
                          setMoveParentId("");
                          setMoveParentOpen((o) => !o);
                        }}
                      >
                        {bulkBusy === "move" ? "Moving…" : "Move to parent"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      disabled={selectedCount === 0 || bulkBusy !== null}
                      onClick={() => void handleBulkArchiveToggle(!showArchived)}
                    >
                      {showArchived
                        ? bulkBusy === "unarchive"
                          ? "Restoring…"
                          : "Unarchive"
                        : bulkBusy === "archive"
                        ? "Archiving…"
                        : "Archive"}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable workspace-delete"
                      disabled={selectedCount === 0 || bulkBusy !== null}
                      onClick={() => void handleBulkDelete()}
                    >
                      {bulkBusy === "delete" ? "Deleting…" : "Delete"}
                    </button>
                  </div>
                </div>
              )}

              {moveParentOpen && selectedCount > 0 && !showArchived && (
                <form className="workspace-move-parent-bar" onSubmit={handleBulkMoveToParent}>
                  <select
                    aria-label="Select parent workspace"
                    value={moveParentId}
                    onChange={(e) => setMoveParentId(e.target.value)}
                  >
                    <option value="">None (top level)</option>
                    {validMoveParentOptions.map((cand) => (
                      <option key={cand.id} value={cand.id}>
                        {formatWorkspaceLabel(cand, allWorkspaces)}
                      </option>
                    ))}
                  </select>
                  <div className="workspace-move-parent-btns">
                    <button
                      type="submit"
                      className="btn-primary btn-small clickable"
                      disabled={bulkBusy !== null}
                    >
                      Move
                    </button>
                    <button
                      type="button"
                      className="modal-close-x clickable"
                      aria-label="Close move to parent"
                      onClick={() => setMoveParentOpen(false)}
                    >
                      ×
                    </button>
                  </div>
                </form>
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
                    : "No archived workspaces yet. Select workspaces and tap Archive to move them here."}
                </p>
              </li>
            )}
            {filtered.map(({ workspace: w, depth, hasChildren, childCount }, i) => {
              const isCollapsed = !q && collapsedParentIds.has(w.id);
              const isSelected = selectedIds.has(w.id);
              const isRowMenuOpen = rowMenuId === w.id;
              const isRenaming = renamingId === w.id;

              return (
                <li
                  key={`${showArchived ? "arch" : "act"}-${w.id}`}
                  className={`workspace-row${isSelected ? " workspace-row-selected" : ""}`}
                  data-depth={depth}
                >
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

                    {w.id !== DEFAULT_WORKSPACE_ID && (
                      <input
                        type="checkbox"
                        className="workspace-select-check"
                        aria-label={`Select ${w.name}`}
                        checked={isSelected}
                        onChange={() => toggleSelected(w.id)}
                      />
                    )}

                    {isRenaming ? (
                      <form
                        className="workspace-rename-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleRenameSubmit(w.id, w.name);
                        }}
                      >
                        <input
                          autoFocus
                          type="text"
                          className="workspace-rename"
                          aria-label={`Rename ${w.name}`}
                          maxLength={60}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setRenamingId(null);
                              setRenameDraft("");
                            }
                          }}
                        />
                        <button type="submit" className="btn-primary btn-small clickable">
                          Save
                        </button>
                        <button
                          type="button"
                          className="modal-close-x clickable"
                          aria-label={`Cancel renaming ${w.name}`}
                          onClick={() => {
                            setRenamingId(null);
                            setRenameDraft("");
                          }}
                        >
                          ×
                        </button>
                      </form>
                    ) : showArchived ? (
                      <span className={`workspace-archived-name workspace-depth-${Math.min(depth, 4)}`}>
                        {depth > 0 ? `↳ ${w.name}` : formatWorkspaceLabel(w, allWorkspaces)}
                        {hasChildren && isCollapsed && (
                          <>
                            {" "}
                            <span className="workspace-collapsed-count">+{childCount}</span>
                          </>
                        )}
                      </span>
                    ) : (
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
                    )}

                    {!isRenaming && (
                      <button
                        type="button"
                        className={`workspace-row-more clickable${isRowMenuOpen ? " workspace-row-more-on" : ""}`}
                        aria-label={`Actions for ${w.name}`}
                        aria-expanded={isRowMenuOpen}
                        onClick={(e) => {
                          e.stopPropagation();
                          setRowMenuId((prev) => (prev === w.id ? null : w.id));
                        }}
                      >
                        ⋯
                      </button>
                    )}
                  </div>

                  {isRowMenuOpen && !isRenaming && (
                    <div className="workspace-row-actions-bar" role="group" aria-label={`${w.name} options`}>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => {
                          setRowMenuId(null);
                          setRenamingId(w.id);
                          setRenameDraft(w.name);
                        }}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        aria-label={`Share ${w.name}`}
                        onClick={() => {
                          setRowMenuId(null);
                          setShareIncludeReminders(false);
                          setShareTarget({ id: w.id, name: w.name });
                        }}
                      >
                        Share
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        aria-label={`Share ${w.name} as template`}
                        onClick={() => void openShareAsTemplate({ id: w.id, name: w.name })}
                      >
                        Share as template
                      </button>
                      <button
                        type="button"
                        className="modal-close-x clickable"
                        aria-label={`Close options for ${w.name}`}
                        onClick={() => setRowMenuId(null)}
                      >
                        ×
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
                accept=".json,.panga-workspace.json,.zip,.panga-template.zip,application/json,application/zip"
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
          onClick={(e) => {
            if (isOrbUiTarget(e.target)) return;
            if (!shareBusy) setShareTarget(null);
          }}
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
      {templateTarget && (() => {
        const selectedMediaBytes = templatePreview
          ? templatePreview.eligibleMedia
              .filter((m) => templateSelectedMedia.has(m.id))
              .reduce((sum, m) => sum + m.size, 0)
          : 0;
        const overMediaLimit = selectedMediaBytes > MAX_TEMPLATE_TOTAL_BYTES;
        return (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`Share ${templateTarget.name} as template`}
            onClick={(e) => {
              if (isOrbUiTarget(e.target)) return;
              if (!templateBusy) setTemplateTarget(null);
            }}
          >
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <header className="modal-header">
                <span>Share &ldquo;{templateTarget.name}&rdquo; as template</span>
                <button
                  type="button"
                  className="modal-close-x clickable"
                  aria-label="Close share as template"
                  disabled={templateBusy}
                  onClick={() => setTemplateTarget(null)}
                >
                  ×
                </button>
              </header>
              <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <p
                  role="note"
                  style={{
                    margin: 0,
                    fontSize: 13,
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "var(--color-surface-elevated)",
                    border: "1px solid var(--color-border)",
                  }}
                >
                  Check for personal details before sharing. Thoughts, drafts, contacts, settings, calendar events, and Google Drive links are never included.
                </p>

                {templateLoading && (
                  <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
                    Scanning workspace items…
                  </p>
                )}

                {templateError && (
                  <p className="form-error" role="alert" style={{ margin: 0 }}>
                    {templateError}
                  </p>
                )}

                {templatePreview && (
                  <>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={templateIncludeTasks}
                          onChange={(e) => setTemplateIncludeTasks(e.target.checked)}
                        />
                        <span>
                          Task lists &amp; tasks ({templatePreview.counts.taskLists} lists, {templatePreview.counts.tasks} tasks)
                        </span>
                      </label>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={templateIncludeLists}
                          onChange={(e) => setTemplateIncludeLists(e.target.checked)}
                        />
                        <span>
                          Lists ({templatePreview.counts.lists} lists, {templatePreview.counts.listItems} items)
                        </span>
                      </label>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={templateIncludeLinks}
                          onChange={(e) => setTemplateIncludeLinks(e.target.checked)}
                        />
                        <span>Links ({templatePreview.counts.links})</span>
                      </label>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={templateIncludeNotes}
                          onChange={(e) => setTemplateIncludeNotes(e.target.checked)}
                        />
                        <span>Notes ({templatePreview.counts.notes})</span>
                      </label>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={templateIncludeReminders}
                          onChange={(e) => setTemplateIncludeReminders(e.target.checked)}
                        />
                        <span>
                          Reminders ({templatePreview.counts.reminders} — dates shift relative to start date)
                        </span>
                      </label>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
                        <strong>Media (tick files to include)</strong>
                        <span style={{ color: overMediaLimit ? "var(--color-danger, #dc2626)" : "var(--color-text-muted)" }}>
                          Media size total: {formatBytes(selectedMediaBytes)} / 10 MB
                        </span>
                      </div>

                      {templatePreview.eligibleMedia.length === 0 ? (
                        <p style={{ margin: 0, fontSize: 12, color: "var(--color-text-muted)" }}>
                          No eligible image, audio, or plain text media found in this workspace.
                        </p>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 160, overflowY: "auto" }}>
                          {templatePreview.eligibleMedia.map((m) => {
                            const checked = templateSelectedMedia.has(m.id);
                            return (
                              <label
                                key={m.id}
                                style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`Include media ${m.fileName}`}
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = new Set(templateSelectedMedia);
                                    if (e.target.checked) next.add(m.id);
                                    else next.delete(m.id);
                                    setTemplateSelectedMedia(next);
                                  }}
                                />
                                <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {m.fileName} ({m.kind})
                                </span>
                                <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                                  {formatBytes(m.size)}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}

                      {templatePreview.skippedMedia.length > 0 && (
                        <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                          Skipped ({templatePreview.skippedMedia.length}):{" "}
                          {templatePreview.skippedMedia.map((s) => `${s.fileName} (${s.reason})`).join(", ")}
                        </div>
                      )}
                    </div>
                  </>
                )}

                <div className="panel-foot-row">
                  <button
                    type="button"
                    className="btn-secondary btn-small clickable"
                    disabled={templateBusy}
                    onClick={() => setTemplateTarget(null)}
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    className="btn-primary btn-small clickable"
                    disabled={templateLoading || !templatePreview || templateBusy || overMediaLimit}
                    onClick={() => void handleExportTemplate()}
                  >
                    {templateBusy ? "Packaging…" : "Share / Download template"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {pendingTemplateImport && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Import template ${pendingTemplateImport.inspected.manifest.workspace.name}`}
          onClick={(e) => {
            if (isOrbUiTarget(e.target)) return;
            if (!templateImportBusy) setPendingTemplateImport(null);
          }}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <header className="modal-header">
              <span>Import template &ldquo;{pendingTemplateImport.inspected.manifest.workspace.name}&rdquo;</span>
              <button
                type="button"
                className="modal-close-x clickable"
                aria-label="Close import template"
                disabled={templateImportBusy}
                onClick={() => setPendingTemplateImport(null)}
              >
                ×
              </button>
            </header>
            <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-muted)" }}>
                Creates a new workspace with{" "}
                {pendingTemplateImport.inspected.counts.taskLists} task lists,{" "}
                {pendingTemplateImport.inspected.counts.tasks} tasks,{" "}
                {pendingTemplateImport.inspected.counts.lists} lists,{" "}
                {pendingTemplateImport.inspected.counts.links} links,{" "}
                {pendingTemplateImport.inspected.counts.notes} notes,{" "}
                {pendingTemplateImport.inspected.counts.reminders} reminders, and{" "}
                {pendingTemplateImport.inspected.counts.media} media files.
              </p>

              {pendingTemplateImport.inspected.linkDomains.length > 0 && (
                <p style={{ margin: 0, fontSize: 12, color: "var(--color-text-muted)" }}>
                  Link domains: {pendingTemplateImport.inspected.linkDomains.join(", ")}
                </p>
              )}

              {pendingTemplateImport.inspected.counts.reminders > 0 && (
                <label className="workspace-field">
                  <span>Reminder start date</span>
                  <input
                    type="date"
                    aria-label="Reminder start date"
                    value={templateImportStartDate}
                    onChange={(e) => setTemplateImportStartDate(e.target.value)}
                  />
                </label>
              )}

              <div className="panel-foot-row">
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  disabled={templateImportBusy}
                  onClick={() => setPendingTemplateImport(null)}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="btn-primary btn-small clickable"
                  disabled={templateImportBusy}
                  onClick={() => void handleConfirmTemplateImport()}
                >
                  {templateImportBusy ? "Importing…" : "Import template"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

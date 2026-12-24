import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  collectGlobalWorkspaceSnapshot,
  createLinkFolderInWorkspace,
  createLinkInWorkspace,
  deleteLinkInWorkspace,
  isGodWorkspaceMode,
  updateLinkFolderInWorkspace,
  updateLinkInWorkspace,
} from "../../data/globalWorkspace";
import { listAllLinks, type Link } from "../../data/links";
import {
  createLinkFolder,
  deleteLinkFolder,
  listLinkFolders,
  updateLinkFolder,
  type LinkFolder,
} from "../../data/linkFolders";
import { MoveNewFolderForm, collectDescendantFolderIds } from "./MoveNewFolderForm";
import { switchWorkspace } from "../../data/workspaces";
import { getActiveWorkspaceId } from "../../data/workspaceState";
import { copyToClipboard, showToast } from "../ui";
import { reportUserError } from "../../utils/userMessages";
import { withHistory } from "../../data/history";
import {
  MoveMultipleWorkspacesModal,
  MoveWorkspaceModal,
  canMoveAcrossWorkspaces,
} from "../MoveToWorkspaceButton";
import { ProofreadTrigger } from "../ProofreadTrigger";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { registerOpenEditor } from "../../sync/openEditorHold";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";
import {
  BottomNavBar,
  AddChoicePanel,
  BottomPanel,
  BulkActionBar,
  IconFolder,
  IconLinks,
  SectionShell,
  SkeletonCard,
  useMultiSelect,
  type BulkActionItem,
  type SkeletonMenuItem,
} from "../skeleton";
import {
  buildRefToken,
  descriptorForHomeTabRoute,
  extractTargetToClipboard,
  useRouteReference,
} from "../../data/routeLinkExtractor";
import { compareByDateTimeDesc, formatDateTime, getResourceTimestamp } from "../../utils/formatDateTime";
import { openResourceQuickTask } from "../../data/resourceQuickTask";

interface WorkspaceLinkGroup {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  folders: LinkFolder[];
  links: Link[];
}

function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  if (!/^https?:\/\//i.test(trimmed)) return "https://" + trimmed;
  return trimmed;
}

function safeOpenExternal(rawUrl: string) {
  const href = normalizeUrl(rawUrl);
  if (!href) return;
  const a = document.createElement("a");
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function formatLinkSubtitle(link: Link, folderName?: string | null): ReactNode {
  const parts: Array<{ key: string; node: ReactNode }> = [];
  if (folderName) parts.push({ key: "folder", node: <span>{folderName}</span> });
  if (link.url) {
    try {
      const host = new URL(normalizeUrl(link.url)).hostname.replace(/^www\./, "");
      if (host && host !== link.title) parts.push({ key: "host", node: <span>{host}</span> });
    } catch {
      if (link.url !== link.title) parts.push({ key: "url", node: <span>{link.url}</span> });
    }
  }
  if (link.notes?.trim()) {
    parts.push({ key: "notes", node: <span>{link.notes.trim().split("\n")[0].slice(0, 72)}</span> });
  }
  if (link.tags.length > 0) {
    parts.push({ key: "tags", node: <span>{link.tags.map((t) => `#${t}`).join(" ")}</span> });
  }
  const stamp = formatDateTime(getResourceTimestamp(link));
  if (stamp) parts.push({ key: "stamp", node: <span className="sk-meta-date">{stamp}</span> });
  if (parts.length === 0) return undefined;
  return parts.map((item, idx) => (
    <Fragment key={item.key}>
      {idx > 0 && <span aria-hidden="true">·</span>}
      {item.node}
    </Fragment>
  ));
}

export default function HomeLinksTab({
  initialFolderId,
  initialLinkId,
  initialView,
}: {
  initialFolderId?: string | null;
  initialLinkId?: string | null;
  initialView?: string | null;
}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [godMode, setGodMode] = useState(false);
  const [groups, setGroups] = useState<WorkspaceLinkGroup[]>([]);
  const [folders, setFolders] = useState<LinkFolder[]>([]);
  const [links, setLinks] = useState<Link[]>([]);
  const [tab, setTab] = useState<"folders" | "all">(() =>
    initialView === "all" ? "all" : "folders"
  );
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [highlightedLinkId, setHighlightedLinkId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const [addChoiceOpen, setAddChoiceOpen] = useState(false);
  const [panelMode, setPanelMode] = useState<"closed" | "link" | "folder">("closed");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string>(getActiveWorkspaceId());
  const [targetFolderId, setTargetFolderId] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");
  const [folderDraft, setFolderDraft] = useState("");
  const [renameFolderTarget, setRenameFolderTarget] = useState<LinkFolder | null>(null);

  const [moveTarget, setMoveTarget] = useState<{ link: Link; workspaceId: string } | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<{
    folder: LinkFolder;
    workspaceId: string;
  } | null>(null);
  const [moveWsOpen, setMoveWsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const {
    selectMode,
    selectedKeys,
    enterSelectMode,
    exitSelectMode,
    toggleKey,
    selectAllKeys,
    clearSelection,
    isSelected,
  } = useMultiSelect();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkMoveWsOpen, setBulkMoveWsOpen] = useState(false);

  useEffect(() => {
    exitSelectMode();
  }, [tab, selectedFolderId, exitSelectMode]);

  const reload = useCallback(async () => {
    if (isGodWorkspaceMode()) {
      const snap = await collectGlobalWorkspaceSnapshot();
      const wsGroups: WorkspaceLinkGroup[] = snap.groups.map((g) => ({
        workspaceId: g.workspace.id,
        workspaceName: g.label,
        isMain: g.isMain,
        folders: g.tables.linkFolders,
        links: g.tables.links,
      }));
      const mainGroup = wsGroups.find((g) => g.isMain) ?? wsGroups[0];
      setGodMode(true);
      setGroups(wsGroups);
      setFolders(mainGroup?.folders ?? []);
      setLinks(mainGroup?.links ?? []);
      return;
    }

    const [allFolders, allLinks] = await Promise.all([listLinkFolders(), listAllLinks()]);
    setGodMode(false);
    setFolders(allFolders);
    setLinks(allLinks);
    setGroups([
      {
        workspaceId: getActiveWorkspaceId(),
        workspaceName: "Main",
        isMain: true,
        folders: allFolders,
        links: allLinks,
      },
    ]);
  }, []);

  function openAddLinkForm(presetFolderId: string | null = selectedFolderId) {
    setPanelMode("link");
    setEditingId(null);
    setEditingWorkspaceId(getActiveWorkspaceId());
    setTargetFolderId(presetFolderId);
    setTitle("");
    setUrl("");
    setNotes("");
    setTags("");
    setError(null);
    window.setTimeout(() => {
      const input = document.getElementById("link-url") as HTMLInputElement | null;
      focusComposerSync(input, { label: "Link URL" });
    }, 10);
  }

  function openNewFolderForm() {
    setRenameFolderTarget(null);
    setFolderDraft("");
    setPanelMode("folder");
    window.setTimeout(() => {
      const input = document.getElementById("new-folder-input") as HTMLInputElement | null;
      focusComposerSync(input, { label: "Link folder" });
    }, 10);
  }

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_link") {
      openAddLinkForm(tab === "folders" ? selectedFolderId : null);
      return;
    }
    if (action === "add_folder") {
      setTab("folders");
      openNewFolderForm();
    }
  };

  useEffect(() => {
    if (panelMode !== "link" || !editingId) return;
    return registerOpenEditor({
      scope: "workspace",
      workspaceId: editingWorkspaceId,
      store: "links",
      id: editingId,
    });
  }, [panelMode, editingId, editingWorkspaceId]);

  useEffect(() => {
    void reload();
    const onUpdate = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["links", "linkFolders"] })) {
        void reload();
      }
    };
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "links" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-workspaces-updated", onUpdate);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("panga-workspaces-updated", onUpdate);
      window.removeEventListener("panga-context-action", onContextAction);
    };
  }, [reload]);

  useEffect(() => {
    if (initialView === "all" && !initialFolderId && !initialLinkId) {
      setTab("all");
      setSelectedFolderId(null);
      setHighlightedLinkId(null);
    }
  }, [initialView, initialFolderId, initialLinkId]);

  useEffect(() => {
    if (initialLinkId) {
      const targetLink = links.find((l) => l.id === initialLinkId);
      if (targetLink) {
        if (targetLink.folderId) {
          setTab("folders");
          setSelectedFolderId(targetLink.folderId);
        } else {
          setTab("all");
          setSelectedFolderId(null);
        }
        setHighlightedLinkId(targetLink.id);
        return;
      }
    }
    if (!initialFolderId) return;
    const target = folders.find((f) => f.id === initialFolderId);
    if (target) {
      setTab("folders");
      setSelectedFolderId(target.id);
      setHighlightedLinkId(null);
    }
  }, [initialFolderId, initialLinkId, folders, links]);

  const currentFolder = useMemo(
    () => (selectedFolderId ? folders.find((f) => f.id === selectedFolderId) ?? null : null),
    [folders, selectedFolderId]
  );

  const editingLink = panelMode === "link" && editingId ? links.find((l) => l.id === editingId) ?? null : null;

  useRouteReference(
    "home:links",
    editingLink
      ? {
          token: buildRefToken("link", editingLink.id, editingLink.title || editingLink.url),
          label: editingLink.title || editingLink.url,
          route: `/home?tab=Links&link=${encodeURIComponent(editingLink.id)}`,
        }
      : tab === "folders" && currentFolder
      ? {
          token: buildRefToken("folder", currentFolder.id, currentFolder.title),
          label: currentFolder.title,
          route: `/home?tab=Links&folder=${encodeURIComponent(currentFolder.id)}`,
        }
      : tab === "all"
        ? descriptorForHomeTabRoute("LinksAll")
        : descriptorForHomeTabRoute("Links"),
    2
  );

  const q = searchQuery.trim().toLowerCase();

  function matchesLinkQuery(link: Link, folderName?: string | null): boolean {
    if (!q) return true;
    return (
      link.title.toLowerCase().includes(q) ||
      link.url.toLowerCase().includes(q) ||
      (link.notes ?? "").toLowerCase().includes(q) ||
      (folderName ?? "").toLowerCase().includes(q) ||
      link.tags.some((t) => t.toLowerCase().includes(q))
    );
  }

  const visibleFoldersInBranch = useMemo(() => {
    const parentId = currentFolder?.id ?? null;
    const branch = folders
      .filter((f) => (f.parentFolderId ?? null) === parentId)
      .slice()
      .sort((a, b) => compareByDateTimeDesc(a, b) || a.title.localeCompare(b.title));
    if (!q) return branch;
    return branch.filter((f) => f.title.toLowerCase().includes(q));
  }, [folders, currentFolder, q]);

  const visibleLinksInBranch = useMemo(() => {
    const folderId = currentFolder?.id ?? null;
    const folderMap = new Map(folders.map((f) => [f.id, f.title]));
    return links
      .filter((l) => (l.folderId ?? null) === folderId)
      .filter((l) => matchesLinkQuery(l, l.folderId ? folderMap.get(l.folderId) : null))
      .sort(compareByDateTimeDesc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [links, folders, currentFolder, q]);

  const allViewGroups = useMemo(() => {
    return groups
      .map((g) => {
        const folderNames = new Map(g.folders.map((f) => [f.id, f.title]));
        const items = g.links
          .filter((l) => matchesLinkQuery(l, l.folderId ? folderNames.get(l.folderId) : null))
          .sort(compareByDateTimeDesc);
        return { group: g, folderNames, items };
      })
      .filter((x) => x.items.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, q]);

  const activeWsId = getActiveWorkspaceId();

  const { visibleSelectKeys, visibleLinkMap, visibleFolderMap } = useMemo(() => {
    const keys: string[] = [];
    const linkMap = new Map<string, { workspaceId: string; link: Link }>();
    const folderMap = new Map<string, { workspaceId: string; folder: LinkFolder }>();

    if (tab === "all") {
      for (const { group, items } of allViewGroups) {
        for (const link of items) {
          const key = `link::${group.workspaceId}::${link.id}`;
          keys.push(key);
          linkMap.set(key, { workspaceId: group.workspaceId, link });
        }
      }
    } else {
      for (const folder of visibleFoldersInBranch) {
        const key = `folder::${activeWsId}::${folder.id}`;
        keys.push(key);
        folderMap.set(key, { workspaceId: activeWsId, folder });
      }
      for (const link of visibleLinksInBranch) {
        const key = `link::${activeWsId}::${link.id}`;
        keys.push(key);
        linkMap.set(key, { workspaceId: activeWsId, link });
      }
    }

    return {
      visibleSelectKeys: keys,
      visibleLinkMap: linkMap,
      visibleFolderMap: folderMap,
    };
  }, [activeWsId, allViewGroups, tab, visibleFoldersInBranch, visibleLinksInBranch]);

  const selectedLinkRows = useMemo(() => {
    const out: Array<{ workspaceId: string; link: Link }> = [];
    for (const key of selectedKeys) {
      const hit = visibleLinkMap.get(key);
      if (hit) out.push(hit);
    }
    return out;
  }, [selectedKeys, visibleLinkMap]);

  const selectedFolderRows = useMemo(() => {
    const out: Array<{ workspaceId: string; folder: LinkFolder }> = [];
    for (const key of selectedKeys) {
      const hit = visibleFolderMap.get(key);
      if (hit) out.push(hit);
    }
    return out;
  }, [selectedKeys, visibleFolderMap]);

  const activeSelectedCount = selectedLinkRows.length + selectedFolderRows.length;
  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  function startEdit(link: Link, workspaceId = getActiveWorkspaceId()) {
    setEditingId(link.id);
    setEditingWorkspaceId(workspaceId);
    setTargetFolderId(link.folderId ?? null);
    setTitle(link.title);
    setUrl(link.url);
    setNotes(link.notes ?? "");
    setTags((link.tags ?? []).join(", "));
    setError(null);
    setPanelMode("link");
  }

  async function handleSaveLink(e: React.FormEvent) {
    e.preventDefault();
    const finalUrl = normalizeUrl(url);
    if (!finalUrl) {
      setError("Please enter a valid link URL.");
      return;
    }
    const finalTitle = title.trim() || new URL(finalUrl).hostname.replace(/^www\./, "");
    const tagList = tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await updateLinkInWorkspace(editingWorkspaceId, editingId, {
          title: finalTitle,
          url: finalUrl,
          notes: notes.trim() || undefined,
          tags: tagList,
          folderId: targetFolderId ?? null,
        });
      } else {
        await createLinkInWorkspace(getActiveWorkspaceId(), {
          folderId: targetFolderId ?? null,
          title: finalTitle,
          url: finalUrl,
          notes: notes.trim() || undefined,
          tags: tagList,
        });
      }
      setPanelMode("closed");
      setEditingId(null);
      setTitle("");
      setUrl("");
      setNotes("");
      setTags("");
      await reload();
    } catch (err: unknown) {
      setError(reportUserError(err, { action: "save that link", area: "storage", scope: "HomeLinksTab.saveLink" }));
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveFolder(e: React.FormEvent) {
    e.preventDefault();
    const clean = folderDraft.trim();
    if (!clean) return;
    setError(null);
    try {
      if (renameFolderTarget) {
        await updateLinkFolder(renameFolderTarget.id, { title: clean });
      } else {
        const created = await createLinkFolder({
          title: clean,
          parentFolderId: currentFolder?.id ?? null,
        });
        if (created?.id) setSelectedFolderId(created.id);
      }
      setPanelMode("closed");
      setRenameFolderTarget(null);
      setFolderDraft("");
      await reload();
    } catch (err) {
      setError(reportUserError(err, { action: "save that folder", area: "storage", scope: "HomeLinksTab.saveFolder" }));
    }
  }

  async function handleDeleteFolder(folder: LinkFolder) {
    await withHistory(`delete link folder "${folder.title}"`, async () => {
      await deleteLinkFolder(folder.id);
    });
    if (selectedFolderId === folder.id) {
      setSelectedFolderId(folder.parentFolderId ?? null);
    }
    await reload();
  }

  async function handleDeleteLink(link: Link, workspaceId: string) {
    const label = (link.title || link.url).trim();
    await withHistory(label ? `delete link "${label}"` : "delete link", async () => {
      await deleteLinkInWorkspace(workspaceId, link.id);
    });
    await reload();
  }

  async function handleBulkDelete() {
    if (activeSelectedCount === 0 || bulkBusy) return;
    const count = activeSelectedCount;

    setBulkBusy(true);
    try {
      await withHistory(`delete ${count} item${count === 1 ? "" : "s"}`, async () => {
        for (const row of selectedLinkRows) {
          await deleteLinkInWorkspace(row.workspaceId, row.link.id);
        }
        for (const row of selectedFolderRows) {
          await deleteLinkFolder(row.folder.id);
          if (selectedFolderId === row.folder.id) {
            setSelectedFolderId(row.folder.parentFolderId ?? null);
          }
        }
      });
      exitSelectMode();
      await reload();
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkMoveLinksToFolder(
    workspaceId: string,
    folderId: string | null,
    targetTitle?: string
  ) {
    const movableLinks = selectedLinkRows.filter(
      (r) => r.workspaceId === workspaceId && (r.link.folderId ?? null) !== folderId
    );
    const movableFolders = selectedFolderRows.filter(
      (r) =>
        r.workspaceId === workspaceId &&
        r.folder.id !== folderId &&
        (r.folder.parentFolderId ?? null) !== folderId
    );
    const totalMovable = movableLinks.length + movableFolders.length;
    if (totalMovable === 0 || bulkBusy) {
      setBulkMoveOpen(false);
      return;
    }
    setBulkBusy(true);
    try {
      for (const row of movableLinks) {
        await updateLinkInWorkspace(row.workspaceId, row.link.id, { folderId });
      }
      for (const row of movableFolders) {
        await updateLinkFolderInWorkspace(row.workspaceId, row.folder.id, {
          parentFolderId: folderId,
        });
      }
      setBulkMoveOpen(false);
      exitSelectMode();
      await reload();
      showToast(
        targetTitle
          ? `Moved ${totalMovable} item${totalMovable === 1 ? "" : "s"} to ${targetTitle}.`
          : `Moved ${totalMovable} item${totalMovable === 1 ? "" : "s"}.`,
        "success"
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkCopy() {
    if (activeSelectedCount === 0) return;
    const lines = [
      ...selectedFolderRows.map((r) => r.folder.title),
      ...selectedLinkRows.map((r) => r.link.url || r.link.title),
    ];
    await copyToClipboard(lines.join("\n"));
  }

  function linkMenuItems(link: Link, workspaceId: string): SkeletonMenuItem[] {
    const linkKey = `link::${workspaceId}::${link.id}`;
    return [
      {
        id: "open",
        label: "Open",
        onSelect: () => safeOpenExternal(link.url),
      },
      {
        id: "quick-task",
        label: "Quick task",
        onSelect: () => {
          const label = link.title.trim() || link.url;
          const refToken = buildRefToken("link", link.id, label);
          openResourceQuickTask({
            title: label,
            notes: [link.url, refToken].filter(Boolean).join("\n\n"),
            workspaceId,
            sourceKind: "link",
          });
        },
      },
      {
        id: "copy",
        label: "Copy",
        onSelect: () => void copyToClipboard(link.url),
      },
      {
        id: "extract-link",
        label: "Extract link to clipboard",
        onSelect: () =>
          void extractTargetToClipboard(buildRefToken("link", link.id, link.title), link.title),
      },
      {
        id: "edit",
        label: "Edit",
        onSelect: () => startEdit(link, workspaceId),
      },
      {
        id: "move",
        label: "Move",
        onSelect: () => setMoveTarget({ link, workspaceId }),
      },
      {
        id: "select",
        label: "Select multiple",
        onSelect: () => enterSelectMode(linkKey),
      },
      {
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleDeleteLink(link, workspaceId),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  }

  function folderMenuItems(folder: LinkFolder): SkeletonMenuItem[] {
    const folderKey = `folder::${activeWsId}::${folder.id}`;
    return [
      {
        id: "open",
        label: "Open",
        onSelect: () => setSelectedFolderId(folder.id),
      },
      {
        id: "extract-link",
        label: "Extract link to clipboard",
        onSelect: () =>
          void extractTargetToClipboard(
            buildRefToken("folder", folder.id, folder.title),
            folder.title
          ),
      },
      {
        id: "rename",
        label: "Rename",
        onSelect: () => {
          setRenameFolderTarget(folder);
          setFolderDraft(folder.title);
          setPanelMode("folder");
        },
      },
      {
        id: "move",
        label: "Move",
        onSelect: () => setMoveFolderTarget({ folder, workspaceId: activeWsId }),
      },
      {
        id: "select",
        label: "Select multiple",
        onSelect: () => enterSelectMode(folderKey),
      },
      {
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleDeleteFolder(folder),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  }

  const pageTitle = tab === "folders" && currentFolder ? currentFolder.title : "Links";
  const pageSubtitle = tab === "folders" && currentFolder ? "Links" : undefined;

  const selectMenuItem: SkeletonMenuItem | null =
    visibleSelectKeys.length > 0 || selectMode
      ? {
          id: "select",
          label: selectMode ? "Done selecting" : "Select",
          onSelect: () => {
            if (selectMode) exitSelectMode();
            else enterSelectMode();
          },
        }
      : null;

  const pageActions: SkeletonMenuItem[] =
    tab === "folders" && currentFolder
      ? [
          ...(selectMenuItem ? [selectMenuItem] : []),
          {
            id: "new-subfolder",
            label: "New folder",
            onSelect: openNewFolderForm,
          },
          {
            id: "rename-folder",
            label: "Rename",
            onSelect: () => {
              setRenameFolderTarget(currentFolder);
              setFolderDraft(currentFolder.title);
              setPanelMode("folder");
            },
          },
          {
            id: "move-folder",
            label: "Move folder",
            onSelect: () => setMoveFolderTarget({ folder: currentFolder, workspaceId: activeWsId }),
          },
          {
            id: "delete-folder",
            label: "Delete",
            danger: true,
            onSelect: () => void handleDeleteFolder(currentFolder),
          },
          { id: "cancel", label: "Cancel", onSelect: () => {} },
        ]
      : [
          ...(selectMenuItem ? [selectMenuItem] : []),
          {
            id: "new-folder",
            label: "New folder",
            onSelect: () => {
              setTab("folders");
              openNewFolderForm();
            },
          },
          {
            id: "add-link",
            label: "Add link",
            onSelect: () => openAddLinkForm(tab === "folders" ? selectedFolderId : null),
          },
          { id: "cancel", label: "Cancel", onSelect: () => {} },
        ];

  const moveFoldersForSource = moveTarget
    ? groups.find((g) => g.workspaceId === moveTarget.workspaceId)?.folders ?? []
    : [];

  const distinctMoveWs = Array.from(
    new Set([
      ...selectedLinkRows.map((r) => r.workspaceId),
      ...selectedFolderRows.map((r) => r.workspaceId),
    ])
  );
  const singleMoveWsId = distinctMoveWs.length === 1 ? distinctMoveWs[0] : null;
  const singleMoveWsFolders = singleMoveWsId
    ? groups.find((g) => g.workspaceId === singleMoveWsId)?.folders ?? []
    : [];
  const bulkMoveBlockedIds = collectDescendantFolderIds(
    singleMoveWsFolders,
    selectedFolderRows.map((r) => r.folder.id)
  );
  const singleLinkWsValidFolders = singleMoveWsFolders.filter((f) => !bulkMoveBlockedIds.has(f.id));
  const canMoveSelectedLinks =
    activeSelectedCount > 0 &&
    (Boolean(singleMoveWsId) ||
      (selectedFolderRows.length === 0 && canMoveAcrossWorkspaces()));

  const bulkPrimaryActions: BulkActionItem[] = [
    ...(canMoveSelectedLinks
      ? [
          {
            id: "bulk-move",
            label: "Move",
            onSelect: () => {
              if (singleMoveWsId) {
                setBulkMoveOpen(true);
              } else {
                setBulkMoveWsOpen(true);
              }
            },
          },
        ]
      : [
          {
            id: "bulk-copy",
            label: "Copy",
            onSelect: () => void handleBulkCopy(),
          },
        ]),
    {
      id: "bulk-delete",
      label: "Delete",
      danger: true,
      onSelect: () => void handleBulkDelete(),
    },
  ];
  const bulkMoreActions: BulkActionItem[] = canMoveSelectedLinks
    ? [{ id: "bulk-copy", label: "Copy URLs", onSelect: () => void handleBulkCopy() }]
    : [];

  return (
    <>
      <SectionShell
        sectionName="Links"
        onWorkspaceChanged={() => {
          exitSelectMode();
          setSelectedFolderId(null);
          void reload();
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Filter links…"
        pageTitle={pageTitle}
        pageSubtitle={pageSubtitle}
        onPageBack={
          tab === "folders" && currentFolder
            ? () => setSelectedFolderId(currentFolder.parentFolderId ?? null)
            : undefined
        }
        pageBackLabel="Back"
        pageActions={pageActions}
        pencilAriaLabel="Links actions"
        addAction={
          !selectMode
            ? {
                ariaLabel: "Add a link",
                onClick: () => setAddChoiceOpen(true),
              }
            : null
        }
        hasBottomBar
        viewBar={
          <BottomNavBar
            ariaLabel="Links views"
            items={[
              (() => {
                const d = descriptorForHomeTabRoute("Links");
                return {
                  id: "folders",
                  label: "Folders",
                  icon: <IconFolder />,
                  active: tab === "folders",
                  onClick: () => {
                    // Always return to the Links home (root folder list), even from inside a folder.
                    setSelectedFolderId(null);
                    setTab("folders");
                  },
                  extractToken: d.token,
                  extractLabel: d.label,
                  extractRoute: d.route,
                };
              })(),
              (() => {
                const d = descriptorForHomeTabRoute("LinksAll");
                return {
                  id: "all",
                  label: "All links",
                  icon: <IconLinks />,
                  active: tab === "all",
                  onClick: () => setTab("all"),
                  extractToken: d.token,
                  extractLabel: d.label,
                  extractRoute: d.route,
                };
              })(),
            ]}
          />
        }
      >
        {tab === "all" ? (
          allViewGroups.length === 0 ? (
            <p className="empty-state">
              {q ? "No matching links." : "No links saved yet. Tap + to add one."}
            </p>
          ) : godMode ? (
            <div className="sk-cards-stack">
              {allViewGroups.map(({ group, folderNames, items }) => (
                <div key={group.workspaceId} className="sk-cards-stack">
                  <div className="sk-group-header">
                    <span>{group.workspaceName}</span>
                    {!group.isMain && (
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => void switchWorkspace(group.workspaceId)}
                      >
                        Open workspace
                      </button>
                    )}
                  </div>
                  {items.map((link) => {
                    const linkKey = `link::${group.workspaceId}::${link.id}`;
                    const linkLabel = link.title || link.url;
                    return (
                      <SkeletonCard
                        key={`${group.workspaceId}:${link.id}`}
                        highlighted={highlightedLinkId === link.id}
                        selectable={selectMode}
                        selected={isSelected(linkKey)}
                        selectAriaLabel={`Select ${linkLabel}`}
                        onToggleSelect={() => toggleKey(linkKey)}
                        title={linkLabel}
                        subtitle={formatLinkSubtitle(
                          link,
                          link.folderId ? folderNames.get(link.folderId) ?? null : null
                        )}
                        onCopy={() => void copyToClipboard(link.url)}
                        copyAriaLabel={`Copy ${linkLabel}`}
                        extractToken={buildRefToken("link", link.id, linkLabel)}
                        extractLabel={linkLabel}
                        extractRoute={`/home?tab=Links&link=${encodeURIComponent(link.id)}`}
                        menuTriggerMode="card"
                        menuAriaLabel={`Actions for ${linkLabel}`}
                        menuItems={linkMenuItems(link, group.workspaceId)}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          ) : (
            <div className="sk-cards-stack">
              {allViewGroups[0]?.items.map((link) => {
                const wsId = allViewGroups[0].group.workspaceId;
                const linkKey = `link::${wsId}::${link.id}`;
                const linkLabel = link.title || link.url;
                return (
                  <SkeletonCard
                    key={link.id}
                    highlighted={highlightedLinkId === link.id}
                    selectable={selectMode}
                    selected={isSelected(linkKey)}
                    selectAriaLabel={`Select ${linkLabel}`}
                    onToggleSelect={() => toggleKey(linkKey)}
                    title={linkLabel}
                    subtitle={formatLinkSubtitle(
                      link,
                      link.folderId ? allViewGroups[0].folderNames.get(link.folderId) ?? null : null
                    )}
                    onCopy={() => void copyToClipboard(link.url)}
                    copyAriaLabel={`Copy ${linkLabel}`}
                    extractToken={buildRefToken("link", link.id, linkLabel)}
                    extractLabel={linkLabel}
                    extractRoute={`/home?tab=Links&link=${encodeURIComponent(link.id)}`}
                    menuTriggerMode="card"
                    menuAriaLabel={`Actions for ${linkLabel}`}
                    menuItems={linkMenuItems(link, wsId)}
                  />
                );
              })}
            </div>
          )
        ) : visibleFoldersInBranch.length === 0 && visibleLinksInBranch.length === 0 ? (
          <p className="empty-state">
            {q
              ? "No matching folders or links."
              : currentFolder
                ? `No links in “${currentFolder.title}”. Tap + to add one.`
                : "No folders or links yet. Tap + to add one."}
          </p>
        ) : (
          <div className="sk-cards-stack">
            {visibleFoldersInBranch.map((folder) => {
              const count = links.filter((l) => l.folderId === folder.id).length;
              const folderKey = `folder::${activeWsId}::${folder.id}`;
              const folderStamp = formatDateTime(getResourceTimestamp(folder));
              const folderSubtitle =
                count > 0 || folderStamp ? (
                  <>
                    {count > 0 && <span>{`${count} ${count === 1 ? "link" : "links"}`}</span>}
                    {count > 0 && folderStamp && <span aria-hidden="true">·</span>}
                    {folderStamp && <span className="sk-meta-date">{folderStamp}</span>}
                  </>
                ) : undefined;
              return (
                <SkeletonCard
                  key={folder.id}
                  selectable={selectMode}
                  selected={isSelected(folderKey)}
                  selectAriaLabel={`Select folder ${folder.title}`}
                  onToggleSelect={() => toggleKey(folderKey)}
                  leading={<IconFolder />}
                  title={folder.title}
                  subtitle={folderSubtitle}
                  onPress={() => setSelectedFolderId(folder.id)}
                  extractToken={buildRefToken("folder", folder.id, folder.title)}
                  extractLabel={folder.title}
                  extractRoute={`/home?tab=Links&folder=${encodeURIComponent(folder.id)}`}
                  menuTriggerMode="dots"
                  menuAriaLabel={`Folder ${folder.title} actions`}
                  menuItems={folderMenuItems(folder)}
                />
              );
            })}
            {visibleLinksInBranch.map((link) => {
              const linkKey = `link::${activeWsId}::${link.id}`;
              const linkLabel = link.title || link.url;
              return (
                <SkeletonCard
                  key={link.id}
                  highlighted={highlightedLinkId === link.id}
                  selectable={selectMode}
                  selected={isSelected(linkKey)}
                  selectAriaLabel={`Select ${linkLabel}`}
                  onToggleSelect={() => toggleKey(linkKey)}
                  title={linkLabel}
                  subtitle={formatLinkSubtitle(link)}
                  onCopy={() => void copyToClipboard(link.url)}
                  copyAriaLabel={`Copy ${linkLabel}`}
                  extractToken={buildRefToken("link", link.id, linkLabel)}
                  extractLabel={linkLabel}
                  extractRoute={`/home?tab=Links&link=${encodeURIComponent(link.id)}`}
                  menuTriggerMode="card"
                  menuAriaLabel={`Actions for ${linkLabel}`}
                  menuItems={linkMenuItems(link, activeWsId)}
                />
              );
            })}
          </div>
        )}
      </SectionShell>

      <AddChoicePanel
        open={addChoiceOpen}
        title="Add to Links"
        onClose={() => setAddChoiceOpen(false)}
        choices={[
          { id: "link", label: "New link", icon: <IconLinks />, onChoose: () => openAddLinkForm(tab === "folders" ? selectedFolderId : null) },
          { id: "folder", label: "New folder", icon: <IconFolder />, onChoose: openNewFolderForm },
        ]}
      />

      <BulkActionBar
        open={selectMode}
        selectedCount={activeSelectedCount}
        totalVisibleCount={visibleSelectKeys.length}
        allSelected={allVisibleSelected}
        hasBottomBar
        busy={bulkBusy}
        onToggleSelectAll={() => {
          if (allVisibleSelected) clearSelection();
          else selectAllKeys(visibleSelectKeys);
        }}
        onDone={exitSelectMode}
        primaryActions={bulkPrimaryActions}
        moreActions={bulkMoreActions}
      />

      <BottomPanel
        open={panelMode === "link"}
        title={editingId ? "Edit link" : "Add a link"}
        onClose={() => {
          setPanelMode("closed");
          setEditingId(null);
          setError(null);
        }}
      >
        <form onSubmit={(e) => void handleSaveLink(e)} className="sk-cards-stack">
          {!editingId && (
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="chip chip-active clickable"
                onClick={() => {}}
              >
                Link
              </button>
              <button
                type="button"
                className="chip clickable"
                onClick={openNewFolderForm}
              >
                New folder
              </button>
            </div>
          )}

          <div>
            <label htmlFor="link-url" className="sk-field-label">URL</label>
            <input
              id="link-url"
              autoFocus
              placeholder="https://example.com"
              value={url}
              onFocus={(e) => publishComposeTarget(e.currentTarget, "Link URL")}
              onChange={(e) => setUrl(e.target.value)}
              required
            />
          </div>

          <div>
            <label htmlFor="link-title" className="sk-field-label">Title</label>
            <input
              id="link-title"
              placeholder="Link title (defaults to domain)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              {...spellInput}
            />
          </div>

          {folders.length > 0 && (
            <div>
              <label htmlFor="link-folder" className="sk-field-label">Folder</label>
              <select
                id="link-folder"
                value={targetFolderId ?? ""}
                onChange={(e) => setTargetFolderId(e.target.value || null)}
              >
                <option value="">None (unfiled)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="link-notes" className="sk-field-label">Notes</label>
            <textarea
              id="link-notes"
              rows={2}
              placeholder="Notes about this link"
              value={notes}
              onFocus={(e) => publishComposeTarget(e.currentTarget, "Link notes")}
              onChange={(e) => setNotes(e.target.value)}
              {...spellInput}
            />
          </div>

          <div>
            <label htmlFor="link-tags" className="sk-field-label">Tags (comma-separated)</label>
            <input
              id="link-tags"
              placeholder="research, docs, tools"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              {...spellInput}
            />
          </div>

          {error && <p className="form-error">{error}</p>}

          <div className="panel-foot-row">
            <ProofreadTrigger value={notes} onApply={setNotes} />
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              disabled={saving}
              onClick={() => {
                setPanelMode("closed");
                setEditingId(null);
                setError(null);
              }}
            >
              Cancel
            </button>
            <button type="submit" className="btn-primary btn-small clickable" disabled={saving}>
              {saving ? "Saving…" : editingId ? "Save changes" : "Save link"}
            </button>
          </div>
        </form>
      </BottomPanel>

      <BottomPanel
        open={panelMode === "folder"}
        title={renameFolderTarget ? "Rename folder" : "New folder"}
        onClose={() => {
          setPanelMode("closed");
          setRenameFolderTarget(null);
        }}
      >
        <form onSubmit={(e) => void handleSaveFolder(e)} className="sk-cards-stack">
          <input
            id="new-folder-input"
            autoFocus
            value={folderDraft}
            placeholder={
              currentFolder && !renameFolderTarget
                ? `New folder under “${currentFolder.title}”…`
                : "Folder name"
            }
            aria-label={renameFolderTarget ? "Rename folder" : "New link folder name"}
            onChange={(e) => setFolderDraft(e.target.value)}
            {...spellInput}
          />
          <div className="panel-foot-row">
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => {
                setPanelMode("closed");
                setRenameFolderTarget(null);
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary btn-small clickable"
              disabled={!folderDraft.trim()}
            >
              {renameFolderTarget ? "Save" : "Create folder"}
            </button>
          </div>
        </form>
      </BottomPanel>

      <BottomPanel
        open={Boolean(moveTarget)}
        title="Move link"
        onClose={() => setMoveTarget(null)}
      >
        {moveTarget && (
          <div className="sk-cards-stack">
            <SkeletonCard
              title="Unfiled (root)"
              highlighted={(moveTarget.link.folderId ?? null) === null}
              onPress={async () => {
                await updateLinkInWorkspace(moveTarget.workspaceId, moveTarget.link.id, {
                  folderId: null,
                });
                setMoveTarget(null);
                await reload();
                showToast("Moved to Unfiled.", "success");
              }}
            />
            {moveFoldersForSource.map((f) => (
              <SkeletonCard
                key={f.id}
                leading={<IconFolder />}
                title={f.title}
                highlighted={moveTarget.link.folderId === f.id}
                onPress={async () => {
                  await updateLinkInWorkspace(moveTarget.workspaceId, moveTarget.link.id, {
                    folderId: f.id,
                  });
                  setMoveTarget(null);
                  await reload();
                  showToast(`Moved to ${f.title}.`, "success");
                }}
              />
            ))}
            <MoveNewFolderForm
              placeholder="New folder name…"
              onCreateAndMove={async (title) => {
                const parentId =
                  moveTarget.workspaceId === activeWsId ? (currentFolder?.id ?? null) : null;
                const created = await createLinkFolderInWorkspace(moveTarget.workspaceId, {
                  title,
                  parentFolderId: parentId,
                });
                if (!created) return;
                await updateLinkInWorkspace(moveTarget.workspaceId, moveTarget.link.id, {
                  folderId: created.id,
                });
                setMoveTarget(null);
                await reload();
                showToast(`Moved to ${created.title}.`, "success");
              }}
            />
            {canMoveAcrossWorkspaces() && (
              <button
                type="button"
                className="btn-secondary clickable"
                onClick={() => setMoveWsOpen(true)}
              >
                Move to another workspace…
              </button>
            )}
          </div>
        )}
      </BottomPanel>

      <BottomPanel
        open={Boolean(moveFolderTarget)}
        title={moveFolderTarget ? `Move folder "${moveFolderTarget.folder.title}"` : "Move folder"}
        onClose={() => setMoveFolderTarget(null)}
      >
        {moveFolderTarget && (() => {
          const wsFolders =
            groups.find((g) => g.workspaceId === moveFolderTarget.workspaceId)?.folders ?? folders;
          const blocked = collectDescendantFolderIds(wsFolders, [moveFolderTarget.folder.id]);
          const validTargets = wsFolders.filter((f) => !blocked.has(f.id));
          return (
            <div className="sk-cards-stack">
              <SkeletonCard
                title="Root (no parent)"
                highlighted={(moveFolderTarget.folder.parentFolderId ?? null) === null}
                onPress={async () => {
                  await updateLinkFolderInWorkspace(
                    moveFolderTarget.workspaceId,
                    moveFolderTarget.folder.id,
                    { parentFolderId: null }
                  );
                  setMoveFolderTarget(null);
                  await reload();
                  showToast("Moved to Root.", "success");
                }}
              />
              {validTargets.map((f) => (
                <SkeletonCard
                  key={f.id}
                  leading={<IconFolder />}
                  title={f.title}
                  highlighted={moveFolderTarget.folder.parentFolderId === f.id}
                  onPress={async () => {
                    await updateLinkFolderInWorkspace(
                      moveFolderTarget.workspaceId,
                      moveFolderTarget.folder.id,
                      { parentFolderId: f.id }
                    );
                    setMoveFolderTarget(null);
                    await reload();
                    showToast(`Moved to ${f.title}.`, "success");
                  }}
                />
              ))}
              <MoveNewFolderForm
                placeholder="New folder name…"
                onCreateAndMove={async (title) => {
                  const fallbackParent =
                    moveFolderTarget.workspaceId === activeWsId &&
                    currentFolder &&
                    !blocked.has(currentFolder.id)
                      ? currentFolder.id
                      : (moveFolderTarget.folder.parentFolderId ?? null);
                  const created = await createLinkFolderInWorkspace(
                    moveFolderTarget.workspaceId,
                    { title, parentFolderId: fallbackParent }
                  );
                  if (!created) return;
                  await updateLinkFolderInWorkspace(
                    moveFolderTarget.workspaceId,
                    moveFolderTarget.folder.id,
                    { parentFolderId: created.id }
                  );
                  setMoveFolderTarget(null);
                  await reload();
                  showToast(`Moved to ${created.title}.`, "success");
                }}
              />
            </div>
          );
        })()}
      </BottomPanel>

      {moveTarget && moveWsOpen && (
        <MoveWorkspaceModal
          open
          kind="link"
          id={moveTarget.link.id}
          itemLabel={moveTarget.link.title || moveTarget.link.url}
          sourceWorkspaceId={moveTarget.workspaceId}
          onMoved={async () => {
            setMoveWsOpen(false);
            setMoveTarget(null);
            await reload();
          }}
          onClose={() => setMoveWsOpen(false)}
        />
      )}

      <BottomPanel
        open={bulkMoveOpen}
        title={
          selectedFolderRows.length === 0
            ? `Move ${selectedLinkRows.length} link${selectedLinkRows.length === 1 ? "" : "s"}`
            : selectedLinkRows.length === 0
              ? `Move ${selectedFolderRows.length} folder${selectedFolderRows.length === 1 ? "" : "s"}`
              : `Move ${activeSelectedCount} item${activeSelectedCount === 1 ? "" : "s"}`
        }
        onClose={() => setBulkMoveOpen(false)}
      >
        <div className="sk-cards-stack">
          {singleMoveWsId && (
            <>
              <SkeletonCard
                title={selectedFolderRows.length > 0 ? "Root / Unfiled" : "Unfiled (root)"}
                onPress={() => void handleBulkMoveLinksToFolder(singleMoveWsId, null)}
              />
              {singleLinkWsValidFolders.map((f) => (
                <SkeletonCard
                  key={f.id}
                  leading={<IconFolder />}
                  title={f.title}
                  onPress={() => void handleBulkMoveLinksToFolder(singleMoveWsId, f.id, f.title)}
                />
              ))}
              <MoveNewFolderForm
                placeholder="New folder name…"
                disabled={bulkBusy}
                onCreateAndMove={async (title) => {
                  const parentId =
                    singleMoveWsId === activeWsId &&
                    currentFolder &&
                    !bulkMoveBlockedIds.has(currentFolder.id)
                      ? currentFolder.id
                      : null;
                  const created = await createLinkFolderInWorkspace(singleMoveWsId, {
                    title,
                    parentFolderId: parentId,
                  });
                  if (!created) return;
                  await handleBulkMoveLinksToFolder(singleMoveWsId, created.id, created.title);
                }}
              />
            </>
          )}
          {selectedLinkRows.length > 0 &&
            selectedFolderRows.length === 0 &&
            canMoveAcrossWorkspaces() && (
              <button
                type="button"
                className="btn-secondary clickable"
                onClick={() => {
                  setBulkMoveOpen(false);
                  setBulkMoveWsOpen(true);
                }}
              >
                Move to another workspace…
              </button>
            )}
        </div>
      </BottomPanel>

      {bulkMoveWsOpen && (
        <MoveMultipleWorkspacesModal
          open
          kind="link"
          items={selectedLinkRows.map((r) => ({ id: r.link.id, sourceWorkspaceId: r.workspaceId }))}
          itemTypeLabel="links"
          onMoved={async () => {
            setBulkMoveWsOpen(false);
            exitSelectMode();
            await reload();
          }}
          onClose={() => setBulkMoveWsOpen(false)}
        />
      )}
    </>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  collectGlobalWorkspaceSnapshot,
  createLinkInWorkspace,
  deleteLinkInWorkspace,
  isGodWorkspaceMode,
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
import { switchWorkspace } from "../../data/workspaces";
import { getActiveWorkspaceId } from "../../data/workspaceState";
import { copyToClipboard, confirmDelete, showToast } from "../ui";
import { MoveWorkspaceModal, canMoveAcrossWorkspaces } from "../MoveToWorkspaceButton";
import { ProofreadTrigger } from "../Proofread";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import {
  AddFab,
  BottomNavBar,
  BottomPanel,
  IconFolder,
  IconLinks,
  SectionShell,
  SkeletonCard,
  type SkeletonMenuItem,
} from "../skeleton";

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

function formatLinkSubtitle(link: Link, folderName?: string | null): string | undefined {
  const parts: string[] = [];
  if (folderName) parts.push(folderName);
  if (link.url) {
    try {
      const host = new URL(normalizeUrl(link.url)).hostname.replace(/^www\./, "");
      if (host && host !== link.title) parts.push(host);
    } catch {
      if (link.url !== link.title) parts.push(link.url);
    }
  }
  if (link.notes?.trim()) {
    parts.push(link.notes.trim().split("\n")[0].slice(0, 72));
  }
  if (link.tags.length > 0) {
    parts.push(link.tags.map((t) => `#${t}`).join(" "));
  }
  return parts.length > 0 ? parts.join(" · ") : undefined;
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
  const [moveWsOpen, setMoveWsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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
    void reload();
    const onUpdate = () => void reload();
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "links" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-workspaces-updated", onUpdate);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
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
      .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
    if (!q) return branch;
    return branch.filter((f) => f.title.toLowerCase().includes(q));
  }, [folders, currentFolder, q]);

  const visibleLinksInBranch = useMemo(() => {
    const folderId = currentFolder?.id ?? null;
    const folderMap = new Map(folders.map((f) => [f.id, f.title]));
    return links
      .filter((l) => (l.folderId ?? null) === folderId)
      .filter((l) => matchesLinkQuery(l, l.folderId ? folderMap.get(l.folderId) : null))
      .sort((a, b) => a.order - b.order || b.updatedAt - a.updatedAt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [links, folders, currentFolder, q]);

  const allViewGroups = useMemo(() => {
    return groups
      .map((g) => {
        const folderNames = new Map(g.folders.map((f) => [f.id, f.title]));
        const items = g.links
          .filter((l) => matchesLinkQuery(l, l.folderId ? folderNames.get(l.folderId) : null))
          .sort((a, b) => a.order - b.order || b.updatedAt - a.updatedAt);
        return { group: g, folderNames, items };
      })
      .filter((x) => x.items.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, q]);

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
      setError(err instanceof Error ? err.message : "Could not save the link.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveFolder(e: React.FormEvent) {
    e.preventDefault();
    const clean = folderDraft.trim();
    if (!clean) return;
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
  }

  async function handleDeleteFolder(folder: LinkFolder) {
    if (!(await confirmDelete({ kind: "link folder", name: folder.title }))) return;
    await deleteLinkFolder(folder.id);
    if (selectedFolderId === folder.id) {
      setSelectedFolderId(folder.parentFolderId ?? null);
    }
    await reload();
  }

  async function handleDeleteLink(link: Link, workspaceId: string) {
    if (!(await confirmDelete({ kind: "link", name: link.title || link.url }))) return;
    await deleteLinkInWorkspace(workspaceId, link.id);
    await reload();
  }

  function linkMenuItems(link: Link, workspaceId: string): SkeletonMenuItem[] {
    return [
      {
        id: "open",
        label: "Open",
        onSelect: () => safeOpenExternal(link.url),
      },
      {
        id: "copy",
        label: "Copy",
        onSelect: () => void copyToClipboard(link.url),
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
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleDeleteLink(link, workspaceId),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  }

  function folderMenuItems(folder: LinkFolder): SkeletonMenuItem[] {
    return [
      {
        id: "open",
        label: "Open",
        onSelect: () => setSelectedFolderId(folder.id),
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
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleDeleteFolder(folder),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} },
    ];
  }

  const pageTitle =
    tab === "all"
      ? godMode
        ? "All links"
        : "Links"
      : currentFolder
        ? currentFolder.title
        : "Folders";

  const pageActions: SkeletonMenuItem[] =
    tab === "folders" && currentFolder
      ? [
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
            id: "delete-folder",
            label: "Delete",
            danger: true,
            onSelect: () => void handleDeleteFolder(currentFolder),
          },
          { id: "cancel", label: "Cancel", onSelect: () => {} },
        ]
      : [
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

  return (
    <>
      <SectionShell
        sectionName="Links"
        onWorkspaceChanged={() => {
          setSelectedFolderId(null);
          void reload();
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Filter links…"
        pageTitle={pageTitle}
        onPageBack={
          tab === "folders" && currentFolder
            ? () => setSelectedFolderId(currentFolder.parentFolderId ?? null)
            : undefined
        }
        pageBackLabel="Back"
        pageActions={pageActions}
        pencilAriaLabel="Links actions"
        hasAddFab
        hasBottomBar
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
                  {items.map((link) => (
                    <SkeletonCard
                      key={`${group.workspaceId}:${link.id}`}
                      highlighted={highlightedLinkId === link.id}
                      title={link.title || link.url}
                      subtitle={formatLinkSubtitle(
                        link,
                        link.folderId ? folderNames.get(link.folderId) ?? null : null
                      )}
                      menuTriggerMode="card"
                      menuAriaLabel={`Actions for ${link.title || link.url}`}
                      menuItems={linkMenuItems(link, group.workspaceId)}
                    />
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div className="sk-cards-stack">
              {allViewGroups[0]?.items.map((link) => (
                <SkeletonCard
                  key={link.id}
                  highlighted={highlightedLinkId === link.id}
                  title={link.title || link.url}
                  subtitle={formatLinkSubtitle(
                    link,
                    link.folderId ? allViewGroups[0].folderNames.get(link.folderId) ?? null : null
                  )}
                  menuTriggerMode="card"
                  menuAriaLabel={`Actions for ${link.title || link.url}`}
                  menuItems={linkMenuItems(link, allViewGroups[0].group.workspaceId)}
                />
              ))}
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
              return (
                <SkeletonCard
                  key={folder.id}
                  leading={<IconFolder />}
                  title={folder.title}
                  subtitle={count > 0 ? `${count} ${count === 1 ? "link" : "links"}` : undefined}
                  onPress={() => setSelectedFolderId(folder.id)}
                  menuTriggerMode="dots"
                  menuAriaLabel={`Folder ${folder.title} actions`}
                  menuItems={folderMenuItems(folder)}
                />
              );
            })}
            {visibleLinksInBranch.map((link) => (
              <SkeletonCard
                key={link.id}
                highlighted={highlightedLinkId === link.id}
                title={link.title || link.url}
                subtitle={formatLinkSubtitle(link)}
                menuTriggerMode="card"
                menuAriaLabel={`Actions for ${link.title || link.url}`}
                menuItems={linkMenuItems(link, getActiveWorkspaceId())}
              />
            ))}
          </div>
        )}
      </SectionShell>

      <AddFab
        ariaLabel="Add a link"
        hasBottomBar
        onClick={() => openAddLinkForm(tab === "folders" ? selectedFolderId : null)}
      />

      <BottomNavBar
        ariaLabel="Links views"
        items={[
          {
            id: "folders",
            label: "Folders",
            icon: <IconFolder />,
            active: tab === "folders",
            onClick: () => setTab("folders"),
          },
          {
            id: "all",
            label: "All links",
            icon: <IconLinks />,
            active: tab === "all",
            onClick: () => setTab("all"),
          },
        ]}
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
            aria-label="New link folder name"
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
    </>
  );
}

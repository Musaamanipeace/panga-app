import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  collectGlobalWorkspaceSnapshot,
  createLinkInWorkspace,
  deleteLinkInWorkspace,
  isGodWorkspaceMode,
  updateLinkInWorkspace,
} from "../../data/globalWorkspace";
import {
  listAllLinks,
  type Link,
} from "../../data/links";
import {
  createLinkFolder,
  deleteLinkFolder,
  listLinkFolders,
  updateLinkFolder,
  type LinkFolder,
} from "../../data/linkFolders";
import { switchWorkspace } from "../../data/workspaces";
import { getActiveWorkspaceId } from "../../data/workspaceState";
import { copyToClipboard, confirmDelete } from "../../components/ui";
import MoveToWorkspaceButton from "../MoveToWorkspaceButton";
import { ProofreadTrigger } from "../../components/Proofread";
import FolderTree from "./FolderTree";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";

interface WorkspaceLinkGroup {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  folders: LinkFolder[];
  links: Link[];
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
  const [selType, setSelType] = useState<"all" | "workspace" | "folder" | "link" | null>(() =>
    initialView === "all" ? "all" : null
  );
  const [selId, setSelId] = useState<string | null>(null);
  const [highlightedLinkId, setHighlightedLinkId] = useState<string | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string>(getActiveWorkspaceId());
  const [targetFolderId, setTargetFolderId] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");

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
      const mainFolders = mainGroup?.folders ?? [];
      const mainLinks = mainGroup?.links ?? [];
      setGodMode(true);
      setGroups(wsGroups);
      setFolders(mainFolders);
      setLinks(mainLinks);
      if (initialView === "all" && !initialFolderId && !initialLinkId) {
        setSelType("all");
        setSelId(null);
      } else {
        setSelType((prev) => prev ?? "all");
      }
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
    setSelId((prev) => {
      if (prev && (allFolders.some((f) => f.id === prev) || allLinks.some((l) => l.id === prev))) {
        return prev;
      }
      return allFolders[0]?.id ?? null;
    });
  }, [initialFolderId, initialLinkId, initialView]);

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_link") {
      setShowAddForm(true);
      setEditingId(null);
      setEditingWorkspaceId(getActiveWorkspaceId());
      setTargetFolderId(selType === "folder" ? selId : null);
      setTitle("");
      setUrl("");
      setNotes("");
      setTags("");
      setError(null);
      window.setTimeout(() => {
        const input = document.getElementById("link-url") as HTMLInputElement | null;
        focusComposerSync(input, { label: "Link URL" });
      }, 0);
      return;
    }
    if (action === "add_folder") {
      const input = document.getElementById("new-folder-input") as HTMLInputElement | null;
      focusComposerSync(input, { label: "Link folder" });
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
    if (!showAddForm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowAddForm(false);
        setEditingId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showAddForm]);

  useEffect(() => {
    if (initialView === "all" && godMode && !initialFolderId && !initialLinkId) {
      setSelType("all");
      setSelId(null);
      setHighlightedLinkId(null);
    }
  }, [initialView, godMode, initialFolderId, initialLinkId]);

  // A search result or reference link for a folder/link selects it directly.
  useEffect(() => {
    if (initialLinkId) {
      const targetLink = links.find((l) => l.id === initialLinkId);
      if (targetLink) {
        if (targetLink.folderId) {
          setSelType("folder");
          setSelId(targetLink.folderId);
        } else {
          setSelType(null);
          setSelId(null);
        }
        setHighlightedLinkId(targetLink.id);
        return;
      }
    }
    if (!initialFolderId) return;
    const target = folders.find((f) => f.id === initialFolderId);
    if (target) {
      setSelType("folder");
      setSelId(target.id);
      setHighlightedLinkId(null);
    }
  }, [initialFolderId, initialLinkId, folders, links]);

  const currentFolder = useMemo(
    () => (selType === "folder" ? folders.find((f) => f.id === selId) ?? null : null),
    [folders, selId, selType]
  );
  const currentLink = useMemo(
    () => (selType === "link" ? links.find((l) => l.id === selId) ?? null : null),
    [links, selId, selType]
  );
  const selectedWorkspaceGroup = useMemo(
    () => (selType === "workspace" ? groups.find((g) => g.workspaceId === selId) ?? null : null),
    [groups, selId, selType]
  );
  const currentLinks = useMemo(
    () => links.filter((l) => l.folderId === (currentFolder?.id ?? null)),
    [links, currentFolder]
  );

  const filtered = useMemo(
    () => currentLinks.slice().sort((a, b) => a.order - b.order || b.updatedAt - a.updatedAt),
    [currentLinks]
  );

  const showGodCategorized = godMode && (selType === "all" || selType === "workspace");
  const visibleGodGroups = useMemo(() => {
    if (!showGodCategorized) return [];
    const target = selType === "workspace" && selectedWorkspaceGroup ? [selectedWorkspaceGroup] : groups;
    return target
      .map((g) => ({
        group: g,
        folderNames: new Map(g.folders.map((f) => [f.id, f.title])),
        items: g.links.slice().sort((a, b) => a.order - b.order || b.updatedAt - a.updatedAt),
      }))
      .filter((x) => x.items.length > 0 || selType === "workspace");
  }, [showGodCategorized, selType, selectedWorkspaceGroup, groups]);

  function normalizeUrl(input: string): string {
    const trimmed = input.trim();
    if (!trimmed) return "";
    if (!/^https?:\/\//i.test(trimmed)) return "https://" + trimmed;
    return trimmed;
  }

  async function handleCreateFolder(parentId: string | null, folderTitle: string) {
    await createLinkFolder({ title: folderTitle.trim(), parentFolderId: parentId });
    await reload();
  }

  async function handleRenameFolder(id: string, folderTitle: string) {
    await updateLinkFolder(id, { title: folderTitle.trim() });
    await reload();
  }

  async function handleDeleteFolder(id: string) {
    const folder = folders.find((f) => f.id === id);
    if (!(await confirmDelete({ kind: "link folder", name: folder?.title }))) return;
    await deleteLinkFolder(id);
    if (selId === id) setSelId(null);
    await reload();
  }

  async function handleSaveLink(e: React.FormEvent) {
    e.preventDefault();
    const finalUrl = normalizeUrl(url);
    if (!finalUrl) {
      setError("Please enter a valid link URL.");
      return;
    }
    const finalTitle = title.trim() || new URL(finalUrl).hostname.replace(/^www\./, "");
    const tagList = tags.split(",").map((t) => t.trim()).filter(Boolean);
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
        const wsId =
          selType === "workspace" && selectedWorkspaceGroup
            ? selectedWorkspaceGroup.workspaceId
            : getActiveWorkspaceId();
        await createLinkInWorkspace(wsId, {
          folderId: targetFolderId ?? (selType === "folder" ? selId : null),
          title: finalTitle,
          url: finalUrl,
          notes: notes.trim() || undefined,
          tags: tagList,
        });
      }
      setShowAddForm(false);
      setEditingId(null);
      setTitle("");
      setUrl("");
      setNotes("");
      setTags("");
      setTargetFolderId(currentFolder?.id ?? null);
      await reload();
    } catch (err: any) {
      setError(err?.message || "Could not save the link.");
    } finally {
      setSaving(false);
    }
  }

  function startEdit(link: Link, workspaceId = getActiveWorkspaceId()) {
    setEditingId(link.id);
    setEditingWorkspaceId(workspaceId);
    setTargetFolderId(link.folderId ?? null);
    setTitle(link.title);
    setUrl(link.url);
    setNotes(link.notes ?? "");
    setTags((link.tags ?? []).join(", "));
    setShowAddForm(true);
  }

  async function handleDeleteLink(id: string, linkTitle: string, workspaceId = getActiveWorkspaceId()) {
    if (!(await confirmDelete({ kind: "link", name: linkTitle }))) return;
    await deleteLinkInWorkspace(workspaceId, id);
    await reload();
  }

  const sx: Record<string, React.CSSProperties> = {
    sidebarHeader: { padding: "0 0 12px", display: "flex" as const, justifyContent: "space-between" as const, alignItems: "center" as const, gap: 8, flexWrap: "wrap" as const },
    sidebarTitle: { margin: 0, fontSize: 16, minWidth: 0, overflowWrap: "anywhere" as const },
    emptyState: { padding: 32, textAlign: "center", flex: 1 },
    header: { padding: "12px 16px", borderBottom: "1px solid var(--color-border)", display: "flex" as const, justifyContent: "space-between" as const, alignItems: "center" as const, flexWrap: "wrap" as const, gap: 8, flexShrink: 0, minWidth: 0 },
    headerTitle: { margin: 0, fontSize: 18, minWidth: 0, overflowWrap: "anywhere" as const },
    addForm: { background: "var(--color-surface)", color: "var(--color-text)", border: "1px solid var(--color-border)", borderRadius: "var(--radius)", padding: "16px", margin: "12px 0", boxShadow: "0 4px 12px rgba(0,0,0,0.06)" },
    addFormHeader: { display: "flex" as const, justifyContent: "space-between" as const, alignItems: "center" as const },
    addFormH3: { margin: 0, fontSize: "16px", fontWeight: 600 },
    addFormField: { marginTop: "10px" },
    addFormLabel: { fontSize: "13px", fontWeight: 600, display: "block" as const, marginBottom: "6px" },
    addFormInput: { width: "100%", padding: "8px 10px", fontSize: "13px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)" },
    addFormActions: { display: "flex" as const, gap: "8px", justifyContent: "flex-end" as const, flexWrap: "wrap" as const, marginTop: "8px" },
    emptyLinks: { textAlign: "center", padding: "32px 16px", flex: 1 },
    linkList: { flex: 1, overflowY: "auto", padding: 0, margin: 0, listStyle: "none" },
    linkItem: { display: "flex" as const, flexDirection: "column" as const, background: "var(--color-surface)", color: "var(--color-text)", border: "1px solid var(--color-border)", borderRadius: "var(--radius)", padding: "14px", margin: "12px 0", boxShadow: "0 1px 3px rgba(0,0,0,0.04)", minWidth: 0 },
    linkHeader: { display: "flex" as const, justifyContent: "space-between" as const, alignItems: "flex-start" as const, flexWrap: "wrap" as const, gap: 8, minWidth: 0 },
    linkTitleWrap: { display: "flex" as const, alignItems: "baseline" as const, gap: 8, flex: "1 1 180px", minWidth: 0 },
    linkActions: { display: "flex" as const, gap: "6px", alignItems: "center", flexWrap: "wrap" as const },
    linkUrl: { marginTop: "2px", marginBottom: "6px", minWidth: 0 },
    linkNotes: { background: "var(--color-bg-subtle)", borderLeft: "3px solid var(--color-accent-primary)", padding: "8px 12px", borderRadius: "0 var(--radius-sm) var(--radius-sm) 0", fontSize: "13px", lineHeight: "1.5", color: "var(--color-text)", margin: "6px 0 8px 0", whiteSpace: "pre-wrap", overflowWrap: "anywhere" as const },
    linkTags: { display: "flex" as const, gap: "6px", flexWrap: "wrap", alignItems: "center", marginTop: "4px" },
    tagChip: { margin: 0, background: "var(--color-bg-subtle)" },
    tagDate: { marginLeft: "auto", fontSize: "11px", color: "var(--color-text-muted)" },
    linkAnchor: { fontWeight: 600, fontSize: "15px", color: "var(--color-accent-primary)", textDecoration: "none", overflowWrap: "anywhere" as const },
    linkUrlAnchor: { fontSize: "12px", color: "var(--color-text-muted)", textDecoration: "none", wordBreak: "break-all" },
  };

  const renderLinkItem = (link: Link, workspaceId: string, folderName?: string | null) => (
    <li
      key={`${workspaceId}:${link.id}`}
      className={`item${highlightedLinkId === link.id ? " link-row-highlight" : ""}`}
      style={sx.linkItem}
    >
      <div style={sx.linkHeader}>
        <div style={sx.linkTitleWrap}>
          <a
            href={link.url}
            target="_blank"
            rel="noreferrer noopener"
            style={sx.linkAnchor}
            className="clickable"
            data-tip="Open link"
          >
            {link.title || link.url}
          </a>
          {folderName && <span className="god-ws-badge">{folderName}</span>}
        </div>
        <div style={sx.linkActions}>
          <button type="button" className="btn-secondary btn-small clickable" onClick={() => copyToClipboard(link.url)} data-tip="Copy link URL">Copy</button>
          <MoveToWorkspaceButton
            kind="link"
            id={link.id}
            itemLabel={link.title || link.url}
            sourceWorkspaceId={workspaceId}
            onMoved={() => reload()}
          />
          <button type="button" className="btn-secondary btn-small clickable" onClick={() => startEdit(link, workspaceId)} data-tip="Edit link">Edit</button>
          <button type="button" className="btn-secondary btn-small clickable" onClick={() => void handleDeleteLink(link.id, link.title, workspaceId)} data-tip="Delete link" data-tip-align="right" style={{ color: "var(--color-accent-issue)" }}>Delete</button>
        </div>
      </div>
      {link.url && (
        <div style={sx.linkUrl}>
          <a href={link.url} target="_blank" rel="noreferrer noopener" style={sx.linkUrlAnchor}>{link.url}</a>
        </div>
      )}
      {link.notes && (
        <div style={sx.linkNotes}>{link.notes}</div>
      )}
      <div style={sx.linkTags}>
        {link.tags.map((tag) => (
          <span key={tag} className="chip-small" style={sx.tagChip}>#{tag}</span>
        ))}
        <span style={sx.tagDate}>{new Date(link.updatedAt).toLocaleDateString()}</span>
      </div>
    </li>
  );

  const headerTitle =
    selType === "all" && godMode
      ? "All links across workspaces"
      : selType === "workspace" && selectedWorkspaceGroup
        ? selectedWorkspaceGroup.workspaceName
        : currentFolder?.title ?? currentLink?.title ?? "Links";

  return (
    <div className="home-links-tab split-pane">
      <aside className="link-folders-sidebar split-sidebar">
        <div style={sx.sidebarHeader}>
          <h2 style={sx.sidebarTitle}>Link folders</h2>
          <button type="button" className="btn-secondary btn-small clickable" onClick={() => document.getElementById("new-folder-input")?.focus()} data-tip="New link folder" data-tip-align="right">New</button>
        </div>

        {godMode && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
            <button
              type="button"
              className={`tl-row clickable${selType === "all" ? " tl-row-active" : ""}`}
              onClick={() => {
                setSelType("all");
                setSelId(null);
              }}
            >
              <span className="tl-row-title">All workspaces</span>
              <span className="tl-row-meta">{groups.reduce((s, g) => s + g.links.length, 0)}</span>
            </button>
            {groups.map((g) => (
              <button
                key={g.workspaceId}
                type="button"
                className={`tl-row clickable${selType === "workspace" && selId === g.workspaceId ? " tl-row-active" : ""}`}
                onClick={() => {
                  setSelType("workspace");
                  setSelId(g.workspaceId);
                }}
              >
                <span className="tl-row-title">{g.workspaceName}</span>
                <span className="tl-row-meta">{g.links.length}</span>
              </button>
            ))}
          </div>
        )}

        <FolderTree
          foldersAsGrid
          rootInputId="new-folder-input"
          folders={folders}
          items={links}
          folderId={(f) => f.id}
          folderParentId={(f) => f.parentFolderId}
          folderTitle={(f) => f.title}
          itemId={(l) => l.id}
          itemFolderId={(l) => l.folderId}
          itemTitle={(l) => l.title}
          selectedId={selType === "folder" || selType === "link" ? selId : null}
          onSelectFolder={(id) => { setSelType("folder"); setSelId(id); }}
          onSelectItem={(id) => { const l = links.find((x) => x.id === id); if (l) startEdit(l, getActiveWorkspaceId()); setSelType("link"); setSelId(id); }}
          onCreateFolder={handleCreateFolder}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={handleDeleteFolder}
          newFolderPlaceholder={selType === "folder" ? `New folder under "${currentFolder?.title}"…` : "New folder…"}
          renderFolderMeta={(f) => {
            const n = links.filter((l) => l.folderId === f.id).length;
            return n > 0 ? <span className="item-meta">{n}</span> : null;
          }}
        />
      </aside>

      <main className="link-list-main split-main">
        <header className="page-header" style={sx.header}>
          <div style={{ minWidth: 0, flex: "1 1 auto" }}>
            <h1 style={sx.headerTitle}>{headerTitle}</h1>
          </div>
          <button
            type="button"
            className="btn-primary clickable"
            onClick={() => {
              setShowAddForm(true);
              setEditingId(null);
              setEditingWorkspaceId(getActiveWorkspaceId());
              setTargetFolderId(selType === "folder" ? selId : null);
              setTitle("");
              setUrl("");
              setNotes("");
              setTags("");
              setError(null);
            }}
            data-tip="Add a link"
            data-tip-align="right"
          >
            Add link
          </button>
        </header>

        {showAddForm && (
          <form onSubmit={handleSaveLink} className="stack" style={sx.addForm}>
            <div style={sx.addFormHeader}>
              <h3 style={sx.addFormH3}>{editingId ? "Edit link" : "Add a link"}</h3>
              <button
                type="button"
                className="modal-close-x clickable"
                aria-label="Close link form"
                onClick={() => {
                  setShowAddForm(false);
                  setEditingId(null);
                  setError(null);
                }}
              >
                ×
              </button>
            </div>
            <div style={sx.addFormField}>
              <label htmlFor="link-url" style={sx.addFormLabel}>URL <span style={{ color: "var(--color-accent-issue)" }}>*</span></label>
              <input
                id="link-url"
                autoFocus
                placeholder="https://example.com"
                value={url}
                onFocus={(e) => publishComposeTarget(e.currentTarget, "Link URL")}
                onChange={(e) => setUrl(e.target.value)}
                required
                style={sx.addFormInput}
              />
            </div>
            <div style={sx.addFormField}>
              <label htmlFor="link-title" style={sx.addFormLabel}>Title</label>
              <input
                id="link-title"
                placeholder="Link title (defaults to domain)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                style={sx.addFormInput}
                {...spellInput}
              />
            </div>
            <div style={sx.addFormField}>
              <label htmlFor="link-notes" style={sx.addFormLabel}>Notes</label>
              <textarea
                id="link-notes"
                rows={3}
                placeholder="Notes about this link"
                value={notes}
                onFocus={(e) => publishComposeTarget(e.currentTarget, "Link notes")}
                onChange={(e) => setNotes(e.target.value)}
                style={sx.addFormInput}
                {...spellInput}
              />
            </div>
            <div style={sx.addFormField}>
              <label htmlFor="link-tags" style={sx.addFormLabel}>Tags (comma-separated)</label>
              <input
                id="link-tags"
                placeholder="research, docs, tools"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                style={sx.addFormInput}
                {...spellInput}
              />
            </div>
            {error && <p className="form-error">{error}</p>}
            <div style={sx.addFormActions}>
              <ProofreadTrigger value={notes} onApply={setNotes} />
              <button type="button" className="btn-secondary clickable" onClick={() => { setShowAddForm(false); setEditingId(null); setTitle(""); setUrl(""); setNotes(""); setTags(""); setError(null); }} disabled={saving}>
                Cancel
              </button>
              <button type="submit" className="btn-primary clickable" disabled={saving}>
                {saving ? "Saving…" : editingId ? "Save changes" : "Save link"}
              </button>
            </div>
          </form>
        )}

        {showGodCategorized ? (
          visibleGodGroups.length === 0 && !showAddForm ? (
            <div className="empty-state" style={sx.emptyLinks}>
              <p>No links saved across workspaces yet.</p>
              <button
                type="button"
                className="btn-primary btn-small clickable"
                onClick={() => {
                  setShowAddForm(true);
                  setEditingId(null);
                  setTitle("");
                  setUrl("");
                  setNotes("");
                  setTags("");
                  setError(null);
                }}
              >
                Add your first link
              </button>
            </div>
          ) : (
            <div className="god-ws-sections" style={{ marginTop: 12 }}>
              {visibleGodGroups.map(({ group, folderNames, items }) => (
                <section key={group.workspaceId} className="god-ws-group" aria-label={`Links in ${group.workspaceName}`}>
                  <header className="god-ws-head">
                    <strong className="god-ws-title">{group.workspaceName}</strong>
                    <span className="god-ws-count">{items.length}</span>
                    {!group.isMain && (
                      <button
                        type="button"
                        className="btn-secondary btn-small clickable"
                        onClick={() => void switchWorkspace(group.workspaceId)}
                      >
                        Open workspace
                      </button>
                    )}
                  </header>
                  {items.length === 0 ? (
                    <p className="tl-empty">No links in this workspace.</p>
                  ) : (
                    <ul className="item-list" style={sx.linkList}>
                      {items.map((link) =>
                        renderLinkItem(
                          link,
                          group.workspaceId,
                          link.folderId ? folderNames.get(link.folderId) ?? null : null
                        )
                      )}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          )
        ) : filtered.length === 0 && !showAddForm ? (
          <div className="empty-state" style={sx.emptyLinks}>
            <p>No links in {currentFolder?.title ? `“${currentFolder.title}”` : "this folder"}.</p>
            <button type="button" className="btn-primary btn-small clickable" onClick={() => { setShowAddForm(true); setEditingId(null); setTargetFolderId(selType === "folder" ? selId : null); setTitle(""); setUrl(""); setNotes(""); setTags(""); setError(null); }}>
              Add your first link
            </button>
          </div>
        ) : (
          <ul className="item-list" style={sx.linkList}>
            {filtered.map((link) => renderLinkItem(link, getActiveWorkspaceId()))}
          </ul>
        )}
      </main>
    </div>
  );
}

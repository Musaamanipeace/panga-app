import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { addClip, clearClips, hasCustomClipTitle, listClips, removeClip } from "../../data/clips";
import {
  collectGlobalWorkspaceSnapshot,
  isGodWorkspaceMode,
  removeClipInWorkspace,
  saveClipAsNoteInWorkspace,
  saveClipAsTaskInWorkspace,
  updateClipInWorkspace,
} from "../../data/globalWorkspace";
import type { Resource } from "../../data/resources";
import {
  extractExplicitHypertextSegments,
  navigateToReference,
  resolveExplicitTargetOnDemand,
} from "../../data/referenceRoutes";
import { switchWorkspace } from "../../data/workspaces";
import { getActiveWorkspaceId } from "../../data/workspaceState";
import { copyToClipboard, showToast } from "../ui";
import { withHistory } from "../../data/history";
import {
  MoveMultipleWorkspacesModal,
  MoveWorkspaceModal,
  canMoveAcrossWorkspaces,
} from "../MoveToWorkspaceButton";
import { ProofreadTrigger } from "../ProofreadTrigger";
import { pasteWithFeedback } from "../quickPaste";
import { publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import {
  BottomPanel,
  BulkActionBar,
  SectionShell,
  SkeletonCard,
  useMultiSelect,
  type BulkActionItem,
  type SkeletonMenuItem,
} from "../skeleton";
import { buildRefToken, descriptorForHomeTabRoute, useRouteReference } from "../../data/routeLinkExtractor";
import { compareByDateTimeDesc, formatDateTime, getResourceTimestamp } from "../../utils/formatDateTime";
import { openResourceQuickTask, suggestTaskTitleFromText } from "../../data/resourceQuickTask";
import { registerOpenEditor } from "../../sync/openEditorHold";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";

interface WorkspaceClipGroup {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  clips: Resource[];
}

function useSafeNavigate(): (to: string) => void {
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return () => {};
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useNavigate();
}

export default function ClipboardPanel({
  initialView: _initialView,
  initialClipId = null,
}: {
  initialView?: string | null;
  initialClipId?: string | null;
} = {}) {
  const navigate = useSafeNavigate();
  useRouteReference("home:clipboard", descriptorForHomeTabRoute("Clipboard"), 2);
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [godMode, setGodMode] = useState(false);
  const [groups, setGroups] = useState<WorkspaceClipGroup[]>([]);
  const [clips, setClips] = useState<Resource[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [pastePanelOpen, setPastePanelOpen] = useState(false);
  const [boxTitle, setBoxTitle] = useState("");
  const [box, setBox] = useState("");
  const [editTarget, setEditTarget] = useState<{ workspaceId: string; clip: Resource } | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [moveTarget, setMoveTarget] = useState<{ workspaceId: string; clip: Resource } | null>(null);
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
  const [bulkMoveWsOpen, setBulkMoveWsOpen] = useState(false);

  const reload = useCallback(async () => {
    if (isGodWorkspaceMode()) {
      const snap = await collectGlobalWorkspaceSnapshot();
      const wsGroups: WorkspaceClipGroup[] = snap.groups.map((g) => ({
        workspaceId: g.workspace.id,
        workspaceName: g.label,
        isMain: g.isMain,
        clips: g.tables.clips.slice().sort(compareByDateTimeDesc),
      }));
      setGodMode(true);
      setGroups(wsGroups);
      setClips(wsGroups.find((g) => g.isMain)?.clips ?? []);
      return;
    }

    const rows = (await listClips()).slice().sort(compareByDateTimeDesc);
    setGodMode(false);
    setClips(rows);
    setGroups([
      {
        workspaceId: getActiveWorkspaceId(),
        workspaceName: "Main",
        isMain: true,
        clips: rows,
      },
    ]);
  }, []);

  const allScopedClips = useMemo(
    () =>
      groups.flatMap((g) =>
        g.clips.map((clip) => ({ workspaceId: g.workspaceId, clip }))
      ),
    [groups]
  );

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "paste_clipboard") {
      void pasteWithFeedback();
      return;
    }
    if (action === "clear") {
      if (clips.length === 0) {
        showToast("Clipboard is already empty.", "info");
        return;
      }
      void withHistory("clear clipboard", async () => {
        await clearClips();
      });
      return;
    }
    const latestEntry = allScopedClips[0];
    if (!latestEntry) {
      showToast("No clips saved yet.", "info");
      return;
    }
    const { workspaceId, clip: latest } = latestEntry;
    if (action === "save_latest_note") {
      void saveClipAsNoteInWorkspace(workspaceId, latest).then(() =>
        showToast("Saved as a note", "success")
      );
      return;
    }
    if (action === "save_latest_task") {
      void saveClipAsTaskInWorkspace(workspaceId, latest).then(() =>
        showToast("Saved as a task", "success")
      );
    }
  };

  useEffect(() => {
    if (!editTarget) return;
    return registerOpenEditor({
      scope: "workspace",
      workspaceId: editTarget.workspaceId,
      store: "resources",
      id: editTarget.clip.id,
    });
  }, [editTarget]);

  useEffect(() => {
    void reload();
    const h = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["resources"] })) {
        void reload();
      }
    };
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "clipboard" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-clips-updated", h);
    window.addEventListener("panga-data-updated", h);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-workspace-switched", h);
    window.addEventListener("panga-workspaces-updated", h);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-clips-updated", h);
      window.removeEventListener("panga-data-updated", h);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
      window.removeEventListener("panga-workspace-switched", h);
      window.removeEventListener("panga-workspaces-updated", h);
      window.removeEventListener("panga-context-action", onContextAction);
    };
  }, [reload]);

  // Ctrl/Cmd+V anywhere on this screen (outside text boxes) saves the clipboard.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target;
      if (
        t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        (t instanceof HTMLElement && t.isContentEditable)
      ) {
        return;
      }
      const text = e.clipboardData?.getData("text") ?? "";
      if (text.trim()) {
        e.preventDefault();
        void addClip(text).then((r) => r === "saved" && showToast("Saved to Clipboard", "success"));
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  const q = searchQuery.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    return groups
      .map((g) => ({
        ...g,
        clips: q
          ? g.clips.filter(
              (c) =>
                (c.title ?? "").toLowerCase().includes(q) ||
                (c.body ?? "").toLowerCase().includes(q)
            )
          : g.clips,
      }))
      .filter((g) => g.clips.length > 0);
  }, [groups, q]);

  const totalClips = filteredGroups.reduce((s, g) => s + g.clips.length, 0);
  const canMoveWs = canMoveAcrossWorkspaces();

  const { visibleSelectKeys, visibleClipMap } = useMemo(() => {
    const keys: string[] = [];
    const map = new Map<string, { workspaceId: string; clip: Resource }>();
    for (const g of filteredGroups) {
      for (const c of g.clips) {
        const key = `clip::${g.workspaceId}::${c.id}`;
        keys.push(key);
        map.set(key, { workspaceId: g.workspaceId, clip: c });
      }
    }
    return { visibleSelectKeys: keys, visibleClipMap: map };
  }, [filteredGroups]);

  const selectedEntries = useMemo(
    () =>
      Array.from(selectedKeys)
        .map((k) => visibleClipMap.get(k))
        .filter((entry): entry is { workspaceId: string; clip: Resource } => Boolean(entry)),
    [selectedKeys, visibleClipMap]
  );

  const selectedVisibleCount = selectedEntries.length;
  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  async function handleBulkDelete() {
    if (selectedEntries.length === 0 || bulkBusy) return;
    const count = selectedEntries.length;
    setBulkBusy(true);
    try {
      await withHistory(`delete ${count} ${count === 1 ? "clip" : "clips"}`, async () => {
        for (const entry of selectedEntries) {
          if (godMode) {
            await removeClipInWorkspace(entry.workspaceId, entry.clip.id);
          } else {
            await removeClip(entry.clip.id);
          }
        }
      });
      exitSelectMode();
      await reload();
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkSaveAsNotes() {
    if (selectedEntries.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      for (const entry of selectedEntries) {
        await saveClipAsNoteInWorkspace(entry.workspaceId, entry.clip);
      }
      const count = selectedEntries.length;
      exitSelectMode();
      showToast(`Saved ${count} ${count === 1 ? "clip" : "clips"} as notes`, "success");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkSaveAsTasks() {
    if (selectedEntries.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      for (const entry of selectedEntries) {
        await saveClipAsTaskInWorkspace(entry.workspaceId, entry.clip);
      }
      const count = selectedEntries.length;
      exitSelectMode();
      showToast(`Saved ${count} ${count === 1 ? "clip" : "clips"} as tasks`, "success");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkCopy() {
    if (selectedEntries.length === 0) return;
    const joined = selectedEntries
      .map((entry) => entry.clip.body ?? "")
      .filter(Boolean)
      .join("\n\n");
    if (joined) await copyToClipboard(joined);
  }

  function openEditClip(c: Resource, workspaceId: string) {
    setEditTarget({ workspaceId, clip: c });
    setEditTitle(hasCustomClipTitle(c) ? c.title : "");
    setEditBody(c.body ?? "");
  }

  async function handleSaveEditClip() {
    if (!editTarget || !editBody.trim()) return;
    try {
      await updateClipInWorkspace(editTarget.workspaceId, editTarget.clip.id, {
        title: editTitle,
        body: editBody,
      });
      setEditTarget(null);
      await reload();
      showToast("Clip updated", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update clip.", "error");
    }
  }

  function clipMenuItems(c: Resource, workspaceId: string): SkeletonMenuItem[] {
    const selectKey = `clip::${workspaceId}::${c.id}`;
    const refSeg = extractExplicitHypertextSegments(c.body ?? "", null).find(
      (s): s is Extract<typeof s, { kind: "ref" }> => s.kind === "ref"
    );
    const items: SkeletonMenuItem[] = [
      ...(refSeg
        ? [
            {
              id: "open-link",
              label: "Open link",
              onSelect: async () => {
                const resolved = await resolveExplicitTargetOnDemand(refSeg.target);
                await navigateToReference(resolved, navigate);
              },
            },
          ]
        : []),
      {
        id: "edit",
        label: "Edit",
        onSelect: () => openEditClip(c, workspaceId),
      },
      {
        id: "select-multiple",
        label: "Select multiple",
        onSelect: () => enterSelectMode(selectKey),
      },
      {
        id: "copy",
        label: "Copy",
        onSelect: () => void copyToClipboard(c.body ?? ""),
      },
      {
        id: "save-note",
        label: "Save as note",
        onSelect: async () => {
          await saveClipAsNoteInWorkspace(workspaceId, c);
          showToast("Saved as a note", "success");
        },
      },
      {
        id: "quick-task",
        label: "Quick task",
        onSelect: () => {
          const customTitled = hasCustomClipTitle(c);
          const body = (c.body ?? "").trim();
          const suggestedTitle = customTitled
            ? c.title.trim()
            : suggestTaskTitleFromText(body, c.title || "Clip");
          const label = customTitled ? c.title : suggestedTitle;
          const refToken = buildRefToken("clip", c.id, label);
          const detail = body.length > suggestedTitle.length || customTitled ? body.slice(0, 400) : "";
          openResourceQuickTask({
            title: suggestedTitle,
            notes: [detail, refToken].filter(Boolean).join("\n\n"),
            workspaceId,
            sourceKind: "clip",
          });
        },
      },
    ];
    if (canMoveWs) {
      items.push({
        id: "move",
        label: "Move",
        onSelect: () => setMoveTarget({ workspaceId, clip: c }),
      });
    }
    items.push(
      {
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: async () => {
          if (godMode) {
            await removeClipInWorkspace(workspaceId, c.id);
          } else {
            await removeClip(c.id);
          }
          await reload();
        },
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} }
    );
    return items;
  }

  function formatClipPreview(body: string, customTitle?: string): string {
    const segs = extractExplicitHypertextSegments(body, null);
    if (segs.length === 1 && segs[0].kind === "ref") {
      const label = segs[0].label.trim();
      if (customTitle && label.toLowerCase() === customTitle.trim().toLowerCase()) {
        return "Panga link";
      }
      return `Panga link: ${label}`;
    }
    if (segs.length === 1 && segs[0].kind === "url") {
      return segs[0].url;
    }
    return segs.map((s) => (s.kind === "text" ? s.text : s.label)).join("");
  }

  function renderClipCard(c: Resource, workspaceId: string) {
    const selectKey = `clip::${workspaceId}::${c.id}`;
    const stamp = formatDateTime(getResourceTimestamp(c));
    const customTitled = hasCustomClipTitle(c);
    const preview = formatClipPreview(c.body ?? "", customTitled ? c.title : undefined);
    const displayTitle = customTitled ? c.title : preview;
    const displaySubtitle = customTitled ? (
      preview || stamp ? (
        <>
          {preview && <span>{preview}</span>}
          {preview && stamp && <span aria-hidden="true">·</span>}
          {stamp && <span className="sk-meta-date">{stamp}</span>}
        </>
      ) : undefined
    ) : stamp ? (
      <span className="sk-meta-date">{stamp}</span>
    ) : undefined;
    return (
      <SkeletonCard
        key={`${workspaceId}:${c.id}`}
        selectable={selectMode}
        selected={isSelected(selectKey)}
        highlighted={Boolean(initialClipId && initialClipId === c.id)}
        selectAriaLabel={`Select clip ${(c.title || c.body || "").slice(0, 40)}`}
        onToggleSelect={() => toggleKey(selectKey)}
        title={displayTitle}
        subtitle={displaySubtitle}
        onCopy={() => void copyToClipboard(c.body ?? "")}
        copyAriaLabel={`Copy ${displayTitle}`}
        extractToken={buildRefToken("clip", c.id, displayTitle)}
        extractLabel={displayTitle}
        extractRoute={`/home?tab=Clipboard&clip=${encodeURIComponent(c.id)}`}
        menuTriggerMode="card"
        menuAriaLabel="Clipboard item actions"
        menuItems={clipMenuItems(c, workspaceId)}
      />
    );
  }

  const pageActions: SkeletonMenuItem[] = [
    {
      id: "select-mode",
      label: selectMode ? "Done selecting" : "Select",
      disabled: totalClips === 0 && !selectMode,
      onSelect: () => (selectMode ? exitSelectMode() : enterSelectMode()),
    },
    {
      id: "paste",
      label: "Paste from clipboard",
      onSelect: () => {
        void pasteWithFeedback();
      },
    },
    {
      id: "clear",
      label: "Clear all",
      danger: true,
      disabled: allScopedClips.length === 0,
      onSelect: async () => {
        await withHistory("clear clipboard", async () => {
          await clearClips();
        });
        exitSelectMode();
        await reload();
      },
    },
    { id: "cancel", label: "Cancel", onSelect: () => {} },
  ];

  const bulkPrimaryActions: BulkActionItem[] = canMoveWs
    ? [
        {
          id: "move-ws",
          label: "Move",
          onSelect: () => setBulkMoveWsOpen(true),
        },
        {
          id: "delete",
          label: "Delete",
          danger: true,
          onSelect: handleBulkDelete,
        },
      ]
    : [
        {
          id: "save-tasks",
          label: "Save as tasks",
          onSelect: handleBulkSaveAsTasks,
        },
        {
          id: "delete",
          label: "Delete",
          danger: true,
          onSelect: handleBulkDelete,
        },
      ];

  const bulkMoreActions: BulkActionItem[] = [
    {
      id: "copy",
      label: "Copy",
      onSelect: handleBulkCopy,
    },
    {
      id: "save-notes",
      label: "Save as notes",
      onSelect: handleBulkSaveAsNotes,
    },
    ...(canMoveWs
      ? [
          {
            id: "save-tasks",
            label: "Save as tasks",
            onSelect: handleBulkSaveAsTasks,
          },
        ]
      : []),
  ];

  return (
    <>
      <SectionShell
        sectionName="Clipboard"
        onWorkspaceChanged={async () => {
          exitSelectMode();
          await reload();
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Filter clipboard…"
        pageTitle="Clipboard"
        pageActions={pageActions}
        pencilAriaLabel="Clipboard actions"
        addAction={
          !selectMode
            ? {
                ariaLabel: "Paste from clipboard",
                onClick: () => setPastePanelOpen(true),
              }
            : null
        }
        hasBottomBar={false}
      >
        {totalClips === 0 ? (
          <p className="empty-state">
            {q
              ? "No matching clips."
              : "Nothing saved yet. Tap + to save clipboard text."}
          </p>
        ) : godMode ? (
          <div className="sk-cards-stack">
            {filteredGroups.map((g) => (
              <div key={g.workspaceId} className="sk-cards-stack">
                <div className="sk-group-header">
                  <span>{g.workspaceName}</span>
                  {!g.isMain && (
                    <button
                      type="button"
                      className="btn-secondary btn-small clickable"
                      onClick={() => void switchWorkspace(g.workspaceId)}
                    >
                      Open workspace
                    </button>
                  )}
                </div>
                {g.clips.map((c) => renderClipCard(c, g.workspaceId))}
              </div>
            ))}
          </div>
        ) : (
          <div className="sk-cards-stack">
            {filteredGroups[0]?.clips.map((c) => renderClipCard(c, filteredGroups[0].workspaceId))}
          </div>
        )}
      </SectionShell>

      <BulkActionBar
        open={selectMode}
        selectedCount={selectedVisibleCount}
        totalVisibleCount={visibleSelectKeys.length}
        allSelected={allVisibleSelected}
        hasBottomBar={false}
        busy={bulkBusy}
        onToggleSelectAll={() =>
          allVisibleSelected ? clearSelection() : selectAllKeys(visibleSelectKeys)
        }
        onDone={exitSelectMode}
        primaryActions={bulkPrimaryActions}
        moreActions={bulkMoreActions}
      />

      <BottomPanel
        open={pastePanelOpen}
        title="Paste or add clip"
        onClose={() => {
          setPastePanelOpen(false);
          setBoxTitle("");
        }}
      >
        <div className="sk-cards-stack">
          <button
            type="button"
            className="btn-primary clickable"
            onClick={async () => {
              const saved = await pasteWithFeedback();
              if (saved) setPastePanelOpen(false);
            }}
          >
            Paste from clipboard
          </button>

          <input
            type="text"
            value={boxTitle}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Clip title")}
            onChange={(e) => setBoxTitle(e.target.value)}
            placeholder="Title (optional)"
            aria-label="Clipboard title (optional)"
            {...spellInput}
          />

          <textarea
            autoFocus
            value={box}
            rows={3}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Clipboard")}
            onChange={(e) => setBox(e.target.value)}
            onPaste={async (e) => {
              const text = e.clipboardData.getData("text");
              if (text.trim()) {
                e.preventDefault();
                try {
                  await addClip(text, { title: boxTitle });
                  setBox("");
                  setBoxTitle("");
                  setPastePanelOpen(false);
                } catch (err) {
                  showToast(err instanceof Error ? err.message : "Could not save clip.", "error");
                }
              }
            }}
            placeholder="Or paste / type text to keep"
            aria-label="Clipboard text"
            {...spellInput}
          />

          <div className="panel-foot-row">
            {box.trim() && <ProofreadTrigger value={box} onApply={setBox} />}
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => {
                setPastePanelOpen(false);
                setBoxTitle("");
              }}
            >
              Close
            </button>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              disabled={!box.trim()}
              onClick={async () => {
                try {
                  await addClip(box, { title: boxTitle });
                  setBox("");
                  setBoxTitle("");
                  setPastePanelOpen(false);
                } catch (err) {
                  showToast(err instanceof Error ? err.message : "Could not save clip.", "error");
                }
              }}
            >
              Save as clip
            </button>
          </div>
        </div>
      </BottomPanel>

      <BottomPanel
        open={Boolean(editTarget)}
        title="Edit clip"
        onClose={() => setEditTarget(null)}
      >
        <form
          className="sk-cards-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSaveEditClip();
          }}
        >
          <input
            type="text"
            value={editTitle}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Clip title")}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder="Title (optional)"
            aria-label="Edit clipboard title"
            {...spellInput}
          />
          <textarea
            autoFocus
            rows={4}
            value={editBody}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Edit clip text")}
            onChange={(e) => setEditBody(e.target.value)}
            placeholder="Clipboard text"
            aria-label="Edit clipboard text"
            required
            {...spellInput}
          />
          <div className="panel-foot-row">
            {editBody.trim() && <ProofreadTrigger value={editBody} onApply={setEditBody} />}
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => setEditTarget(null)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary btn-small clickable"
              disabled={!editBody.trim()}
            >
              Save changes
            </button>
          </div>
        </form>
      </BottomPanel>

      {moveTarget && (
        <MoveWorkspaceModal
          open
          kind="clip"
          id={moveTarget.clip.id}
          itemLabel={(moveTarget.clip.title || moveTarget.clip.body || "Clip").slice(0, 40)}
          sourceWorkspaceId={moveTarget.workspaceId}
          onMoved={async () => {
            setMoveTarget(null);
            await reload();
          }}
          onClose={() => setMoveTarget(null)}
        />
      )}

      <MoveMultipleWorkspacesModal
        open={bulkMoveWsOpen}
        kind="clip"
        items={selectedEntries.map((e) => ({ id: e.clip.id, sourceWorkspaceId: e.workspaceId }))}
        itemTypeLabel="clips"
        onMoved={async () => {
          setBulkMoveWsOpen(false);
          exitSelectMode();
          await reload();
        }}
        onClose={() => setBulkMoveWsOpen(false)}
      />
    </>
  );
}

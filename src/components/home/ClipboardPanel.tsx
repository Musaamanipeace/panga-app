import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addClip, clearClips, listClips, removeClip } from "../../data/clips";
import {
  collectGlobalWorkspaceSnapshot,
  isGodWorkspaceMode,
  removeClipInWorkspace,
  saveClipAsNoteInWorkspace,
  saveClipAsTaskInWorkspace,
} from "../../data/globalWorkspace";
import type { Resource } from "../../data/resources";
import { switchWorkspace } from "../../data/workspaces";
import { getActiveWorkspaceId } from "../../data/workspaceState";
import { confirmAction, copyToClipboard, showToast } from "../ui";
import {
  MoveMultipleWorkspacesModal,
  MoveWorkspaceModal,
  canMoveAcrossWorkspaces,
} from "../MoveToWorkspaceButton";
import { ProofreadTrigger } from "../Proofread";
import { pasteWithFeedback } from "../quickPaste";
import { publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import {
  AddFab,
  BottomPanel,
  BulkActionBar,
  SectionShell,
  SkeletonCard,
  useMultiSelect,
  type BulkActionItem,
  type SkeletonMenuItem,
} from "../skeleton";

interface WorkspaceClipGroup {
  workspaceId: string;
  workspaceName: string;
  isMain: boolean;
  clips: Resource[];
}

export default function ClipboardPanel({ initialView: _initialView }: { initialView?: string | null } = {}) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const [godMode, setGodMode] = useState(false);
  const [groups, setGroups] = useState<WorkspaceClipGroup[]>([]);
  const [clips, setClips] = useState<Resource[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [pastePanelOpen, setPastePanelOpen] = useState(false);
  const [box, setBox] = useState("");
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
        clips: g.tables.clips.slice().sort((a, b) => b.createdAt - a.createdAt),
      }));
      setGodMode(true);
      setGroups(wsGroups);
      setClips(wsGroups.find((g) => g.isMain)?.clips ?? []);
      return;
    }

    const rows = await listClips();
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
      void confirmAction({
        title: "Clear clipboard history?",
        message: "All saved clips will be removed.",
        confirmLabel: "Clear all",
        danger: true,
      }).then((ok) => {
        if (ok) void clearClips();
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
    void reload();
    const h = () => void reload();
    const onContextAction = (e: Event) => {
      const detail = (e as CustomEvent<{ domain?: string; action?: string }>).detail;
      if (detail?.domain !== "clipboard" || !detail.action) return;
      contextActionRef.current(detail.action);
    };
    window.addEventListener("panga-clips-updated", h);
    window.addEventListener("panga-data-updated", h);
    window.addEventListener("panga-workspace-switched", h);
    window.addEventListener("panga-workspaces-updated", h);
    window.addEventListener("panga-context-action", onContextAction);
    return () => {
      window.removeEventListener("panga-clips-updated", h);
      window.removeEventListener("panga-data-updated", h);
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
          ? g.clips.filter((c) => (c.body ?? "").toLowerCase().includes(q))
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
    if (
      !(await confirmAction({
        title: `Delete ${count} selected ${count === 1 ? "clip" : "clips"}?`,
        message: "Selected clips will be permanently removed.",
        confirmLabel: "Delete all",
        danger: true,
      }))
    ) {
      return;
    }
    setBulkBusy(true);
    try {
      for (const entry of selectedEntries) {
        if (godMode) {
          await removeClipInWorkspace(entry.workspaceId, entry.clip.id);
        } else {
          await removeClip(entry.clip.id);
        }
      }
      exitSelectMode();
      await reload();
      showToast(`Deleted ${count} ${count === 1 ? "clip" : "clips"}`, "info");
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

  function clipMenuItems(c: Resource, workspaceId: string): SkeletonMenuItem[] {
    const selectKey = `clip::${workspaceId}::${c.id}`;
    const items: SkeletonMenuItem[] = [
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
        id: "save-task",
        label: "Save as task",
        onSelect: async () => {
          await saveClipAsTaskInWorkspace(workspaceId, c);
          showToast("Saved as a task", "success");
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

  function renderClipCard(c: Resource, workspaceId: string) {
    const selectKey = `clip::${workspaceId}::${c.id}`;
    const stamp = new Date(c.createdAt).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    return (
      <SkeletonCard
        key={`${workspaceId}:${c.id}`}
        selectable={selectMode}
        selected={isSelected(selectKey)}
        selectAriaLabel={`Select clip ${(c.body ?? "").slice(0, 40)}`}
        onToggleSelect={() => toggleKey(selectKey)}
        title={c.body ?? ""}
        subtitle={stamp}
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
        if (
          await confirmAction({
            title: "Clear clipboard history?",
            message: "All saved clips will be removed.",
            confirmLabel: "Clear all",
            danger: true,
          })
        ) {
          await clearClips();
          exitSelectMode();
          await reload();
        }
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
        hasAddFab={!selectMode}
        hasBottomBar={false}
      >
        {totalClips === 0 ? (
          <p className="empty-state">
            {q
              ? "No matching clips."
              : "Nothing saved yet. Tap + or press Ctrl/Cmd+V to save clipboard text."}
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

      {!selectMode && (
        <AddFab
          ariaLabel="Paste from clipboard"
          hasBottomBar={false}
          onClick={() => setPastePanelOpen(true)}
        />
      )}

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
        onClose={() => setPastePanelOpen(false)}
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

          <textarea
            autoFocus
            value={box}
            rows={3}
            onFocus={(e) => publishComposeTarget(e.currentTarget, "Clipboard")}
            onChange={(e) => setBox(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              if (text.trim()) {
                e.preventDefault();
                void addClip(text);
                setBox("");
                setPastePanelOpen(false);
              }
            }}
            placeholder="Or paste / type text to keep (Ctrl/Cmd+V also works anywhere on Clipboard)"
            aria-label="Clipboard text"
            {...spellInput}
          />

          <div className="panel-foot-row">
            {box.trim() && <ProofreadTrigger value={box} onApply={setBox} />}
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => setPastePanelOpen(false)}
            >
              Close
            </button>
            <button
              type="button"
              className="btn-primary btn-small clickable"
              disabled={!box.trim()}
              onClick={() => {
                void addClip(box);
                setBox("");
                setPastePanelOpen(false);
              }}
            >
              Save as clip
            </button>
          </div>
        </div>
      </BottomPanel>

      {moveTarget && (
        <MoveWorkspaceModal
          open
          kind="clip"
          id={moveTarget.clip.id}
          itemLabel={(moveTarget.clip.body ?? "").slice(0, 40) || "Clip"}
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

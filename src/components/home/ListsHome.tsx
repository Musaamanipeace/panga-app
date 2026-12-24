import { useEffect, useMemo, useRef, useState } from "react";
import {
  addSavedListItemInWorkspace,
  collectGlobalSavedLists,
  createSavedListInWorkspace,
  deleteSavedListInWorkspace,
  deleteSavedListItemInWorkspace,
  isGodWorkspaceMode,
  renameSavedListInWorkspace,
  updateSavedListItemInWorkspace,
  type GlobalSavedListGroup,
} from "../../data/globalWorkspace";
import {
  createSavedList,
  formatSavedListForCopy,
  listAllSavedListItems,
  listSavedLists,
  type SavedList,
  type SavedListItem,
} from "../../data/lists";
import { switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, getActiveWorkspaceId } from "../../data/workspaceState";
import {
  MoveMultipleWorkspacesModal,
  MoveWorkspaceModal,
  canMoveAcrossWorkspaces,
} from "../MoveToWorkspaceButton";
import { ProofreadTrigger } from "../ProofreadTrigger";
import { copyToClipboard, showErrorToast, showToast, useAsync } from "../ui";
import { withHistory } from "../../data/history";
import { focusComposerSync, publishComposeTarget } from "../orb/orbCompose";
import { spellCheckInputProps, useSpellCheckEnabled } from "../../data/useSpellCheck";
import { matchesRemoteApplied, PANGA_REMOTE_APPLIED_EVENT } from "../../sync/remoteEvents";
import {
  BottomPanel,
  BulkActionBar,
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
import { openResourceQuickTask, suggestTaskTitleFromText } from "../../data/resourceQuickTask";

interface SelectedPlainListRef {
  workspaceId: string;
  listId: string;
}

export interface EmbeddedListsMeta {
  pageTitle: string;
  pageSubtitle?: string;
  selectedListId: string | null;
  canMove: boolean;
  selectMode: boolean;
  visibleCount: number;
}

export interface ListsHomeProps {
  initialListId?: string | null;
  embedded?: boolean;
  externalSearchQuery?: string;
  clearSelectedListNonce?: number;
  openAddNonce?: number;
  toggleSelectNonce?: number;
  copySelectedNonce?: number;
  renameSelectedNonce?: number;
  moveSelectedNonce?: number;
  deleteSelectedNonce?: number;
  onEmbeddedMetaChange?: (meta: EmbeddedListsMeta) => void;
}

/** Plain, reusable lists with card menus (no checkboxes or due dates). */
export default function ListsHome({
  initialListId,
  embedded = false,
  externalSearchQuery = "",
  clearSelectedListNonce = 0,
  openAddNonce = 0,
  toggleSelectNonce = 0,
  copySelectedNonce = 0,
  renameSelectedNonce = 0,
  moveSelectedNonce = 0,
  deleteSelectedNonce = 0,
  onEmbeddedMetaChange,
}: ListsHomeProps) {
  const { enabled: spellCheckEnabled } = useSpellCheckEnabled();
  const spellInput = spellCheckInputProps(spellCheckEnabled);
  const { data, error, loading, reload } = useAsync(async () => {
    if (isGodWorkspaceMode()) {
      const groups = await collectGlobalSavedLists();
      return { godMode: true, groups };
    }
    const [lists, items] = await Promise.all([listSavedLists(), listAllSavedListItems()]);
    const wsId = getActiveWorkspaceId();
    const groups: GlobalSavedListGroup[] = [
      {
        workspace: { id: wsId, name: "Main" },
        label: "Main",
        isMain: true,
        lists,
        items,
      },
    ];
    return { godMode: false, groups };
  }, []);

  useEffect(() => {
    const onUpdate = () => void reload();
    const onRemoteApplied = (ev: Event) => {
      if (matchesRemoteApplied(ev, { stores: ["lists", "listItems"] })) {
        void reload();
      }
    };
    window.addEventListener("panga-data-updated", onUpdate);
    window.addEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
    window.addEventListener("panga-workspace-switched", onUpdate);
    window.addEventListener("panga-workspaces-updated", onUpdate);
    return () => {
      window.removeEventListener("panga-data-updated", onUpdate);
      window.removeEventListener(PANGA_REMOTE_APPLIED_EVENT, onRemoteApplied);
      window.removeEventListener("panga-workspace-switched", onUpdate);
      window.removeEventListener("panga-workspaces-updated", onUpdate);
    };
  }, [reload]);

  const [sel, setSel] = useState<SelectedPlainListRef | null>(null);
  const [internalSearchQuery, setInternalSearchQuery] = useState("");
  const searchQuery = embedded ? externalSearchQuery : internalSearchQuery;
  const setSearchQuery = setInternalSearchQuery;
  const [addPanelOpen, setAddPanelOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newListTitle, setNewListTitle] = useState("");
  const [newItemTitle, setNewItemTitle] = useState("");
  const [newItemText, setNewItemText] = useState("");

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ workspaceId: string; list: SavedList } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const [moveListTarget, setMoveListTarget] = useState<{ workspaceId: string; list: SavedList } | null>(null);

  const [editItemTarget, setEditItemTarget] = useState<{ workspaceId: string; item: SavedListItem } | null>(null);
  const [editItemTitle, setEditItemTitle] = useState("");
  const [editItemText, setEditItemText] = useState("");

  const [moveItemTarget, setMoveItemTarget] = useState<{ workspaceId: string; item: SavedListItem } | null>(null);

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
  const [bulkMoveItemsOpen, setBulkMoveItemsOpen] = useState(false);
  const [bulkMoveWsOpen, setBulkMoveWsOpen] = useState(false);

  const newListInputRef = useRef<HTMLInputElement>(null);
  const newItemInputRef = useRef<HTMLInputElement>(null);

  const godMode = data?.godMode ?? false;
  const groups: GlobalSavedListGroup[] = useMemo(() => data?.groups ?? [], [data]);
  const mainGroup = groups.find((g) => g.isMain) ?? groups[0] ?? null;

  useEffect(() => {
    exitSelectMode();
  }, [sel?.workspaceId, sel?.listId, exitSelectMode]);

  useEffect(() => {
    if (!data || !initialListId) return;
    for (const g of data.groups) {
      if (g.lists.some((l) => l.id === initialListId)) {
        setSel({ workspaceId: g.workspace.id, listId: initialListId });
        return;
      }
    }
  }, [data, initialListId]);

  const countsByKey = useMemo(() => {
    const map: Record<string, number> = {};
    for (const g of groups) {
      for (const item of g.items) {
        const key = `${g.workspace.id}:${item.listId}`;
        map[key] = (map[key] ?? 0) + 1;
      }
    }
    return map;
  }, [groups]);

  const selectedGroup = sel ? groups.find((g) => g.workspace.id === sel.workspaceId) ?? null : null;
  const list: SavedList | null =
    sel && selectedGroup ? selectedGroup.lists.find((l) => l.id === sel.listId) ?? null : null;

  const activeItems = useMemo(() => {
    if (!list || !selectedGroup) return [];
    return selectedGroup.items
      .filter((item) => item.listId === list.id)
      .slice()
      .sort(compareByDateTimeDesc);
  }, [selectedGroup, list]);

  const q = searchQuery.trim().toLowerCase();

  const filteredItems = useMemo(() => {
    if (!q) return activeItems;
    return activeItems.filter(
      (item) =>
        item.text.toLowerCase().includes(q) || (item.title ?? "").toLowerCase().includes(q)
    );
  }, [activeItems, q]);

  const filteredGroups = useMemo(() => {
    const sortedGroups = groups.map((g) => ({
      ...g,
      lists: g.lists.slice().sort(compareByDateTimeDesc),
    }));
    if (!q) return sortedGroups;
    return sortedGroups
      .map((g) => ({
        ...g,
        lists: g.lists.filter((l) => {
          if (l.title.toLowerCase().includes(q)) return true;
          return g.items.some(
            (i) =>
              i.listId === l.id &&
              (i.text.toLowerCase().includes(q) || (i.title ?? "").toLowerCase().includes(q))
          );
        }),
      }))
      .filter((g) => g.lists.length > 0);
  }, [groups, q]);

  const { visibleSelectKeys, visibleListMap, visibleItemMap } = useMemo(() => {
    const keys: string[] = [];
    const listMap = new Map<string, { workspaceId: string; list: SavedList; items: SavedListItem[] }>();
    const itemMap = new Map<string, { workspaceId: string; item: SavedListItem }>();
    if (list && selectedGroup) {
      for (const item of filteredItems) {
        const key = `item::${selectedGroup.workspace.id}::${item.id}`;
        keys.push(key);
        itemMap.set(key, { workspaceId: selectedGroup.workspace.id, item });
      }
    } else if (godMode) {
      for (const g of filteredGroups) {
        for (const l of g.lists) {
          const key = `list::${g.workspace.id}::${l.id}`;
          keys.push(key);
          listMap.set(key, {
            workspaceId: g.workspace.id,
            list: l,
            items: g.items.filter((i) => i.listId === l.id),
          });
        }
      }
    } else {
      const wsId = filteredGroups[0]?.workspace.id ?? mainGroup?.workspace.id ?? getActiveWorkspaceId();
      const rawLists = filteredGroups[0]?.lists ?? mainGroup?.lists ?? [];
      const rawItems = filteredGroups[0]?.items ?? mainGroup?.items ?? [];
      for (const l of rawLists) {
        const key = `list::${wsId}::${l.id}`;
        keys.push(key);
        listMap.set(key, {
          workspaceId: wsId,
          list: l,
          items: rawItems.filter((i) => i.listId === l.id),
        });
      }
    }
    return {
      visibleSelectKeys: keys,
      visibleListMap: listMap,
      visibleItemMap: itemMap,
    };
  }, [filteredGroups, filteredItems, godMode, list, mainGroup, selectedGroup]);

  const selectedListRows = useMemo(() => {
    const out: Array<{ workspaceId: string; list: SavedList; items: SavedListItem[] }> = [];
    for (const k of selectedKeys) {
      const hit = visibleListMap.get(k);
      if (hit) out.push(hit);
    }
    return out;
  }, [selectedKeys, visibleListMap]);

  const selectedItemRows = useMemo(() => {
    const out: Array<{ workspaceId: string; item: SavedListItem }> = [];
    for (const k of selectedKeys) {
      const hit = visibleItemMap.get(k);
      if (hit) out.push(hit);
    }
    return out;
  }, [selectedKeys, visibleItemMap]);

  const activeSelectedCount = list ? selectedItemRows.length : selectedListRows.length;
  const allVisibleSelected =
    visibleSelectKeys.length > 0 && visibleSelectKeys.every((k) => selectedKeys.has(k));

  async function handleAddList(e: React.FormEvent) {
    e.preventDefault();
    if (adding) return;
    const title = newListTitle.trim();
    if (!title) return;
    setAdding(true);
    try {
      const targetWsId = godMode ? DEFAULT_WORKSPACE_ID : getActiveWorkspaceId();
      const created = godMode
        ? await createSavedListInWorkspace(DEFAULT_WORKSPACE_ID, { title })
        : await createSavedList({ title });
      setNewListTitle("");
      setAddPanelOpen(false);
      await reload();
      if (created?.id) setSel({ workspaceId: targetWsId, listId: created.id });
    } catch (err) {
      showErrorToast(err, { action: "create that list", area: "storage", scope: "ListsHome.createList" });
    } finally {
      setAdding(false);
    }
  }

  async function commitRename(e: React.FormEvent) {
    e.preventDefault();
    if (!renameTarget) return;
    const next = renameDraft.trim();
    if (!next) return;
    await renameSavedListInWorkspace(renameTarget.workspaceId, renameTarget.list.id, next);
    setRenameOpen(false);
    setRenameTarget(null);
    await reload();
  }

  async function handleDeleteList(workspaceId: string, targetList: SavedList) {
    await withHistory(`delete list "${targetList.title}"`, async () => {
      await deleteSavedListInWorkspace(workspaceId, targetList.id);
    });
    if (sel?.workspaceId === workspaceId && sel.listId === targetList.id) setSel(null);
    await reload();
  }

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    if (adding || !list || !selectedGroup) return;
    const text = newItemText.trim();
    if (!text) return;
    const title = newItemTitle.trim();
    setAdding(true);
    try {
      await addSavedListItemInWorkspace(selectedGroup.workspace.id, {
        listId: list.id,
        text,
        ...(title ? { title } : {}),
      });
      setNewItemTitle("");
      setNewItemText("");
      setAddPanelOpen(false);
      await reload();
      showToast("Item added.", "success");
    } catch (err) {
      showErrorToast(err, { action: "add that item", area: "storage", scope: "ListsHome.addItem" });
    } finally {
      setAdding(false);
    }
  }

  async function handleSaveItemEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editItemTarget) return;
    const nextText = editItemText.trim();
    if (!nextText) return;
    await updateSavedListItemInWorkspace(editItemTarget.workspaceId, editItemTarget.item.id, {
      text: nextText,
      title: editItemTitle.trim(),
    });
    setEditItemTarget(null);
    await reload();
  }

  async function handleMoveItemToList(targetListId: string) {
    if (!moveItemTarget) return;
    const { workspaceId, item } = moveItemTarget;
    if (targetListId === item.listId) {
      setMoveItemTarget(null);
      return;
    }
    await addSavedListItemInWorkspace(workspaceId, {
      listId: targetListId,
      text: item.text,
      ...(item.title ? { title: item.title } : {}),
    });
    await deleteSavedListItemInWorkspace(workspaceId, item.id);
    setMoveItemTarget(null);
    await reload();
    showToast("Item moved.", "success");
  }

  async function handleBulkDelete() {
    if (activeSelectedCount === 0 || bulkBusy) return;
    const count = activeSelectedCount;
    const label = list
      ? `delete ${count} list item${count === 1 ? "" : "s"}`
      : `delete ${count} list${count === 1 ? "" : "s"}`;

    setBulkBusy(true);
    try {
      await withHistory(label, async () => {
        if (list) {
          for (const row of selectedItemRows) {
            await deleteSavedListItemInWorkspace(row.workspaceId, row.item.id);
          }
        } else {
          for (const row of selectedListRows) {
            await deleteSavedListInWorkspace(row.workspaceId, row.list.id);
          }
        }
      });
      exitSelectMode();
      await reload();
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkMoveItemsToList(targetListId: string) {
    if (!selectedGroup || selectedItemRows.length === 0 || bulkBusy) return;
    const movable = selectedItemRows.filter((r) => r.item.listId !== targetListId);
    if (movable.length === 0) {
      setBulkMoveItemsOpen(false);
      return;
    }
    setBulkBusy(true);
    try {
      for (const row of movable) {
        await addSavedListItemInWorkspace(row.workspaceId, {
          listId: targetListId,
          text: row.item.text,
          ...(row.item.title ? { title: row.item.title } : {}),
        });
        await deleteSavedListItemInWorkspace(row.workspaceId, row.item.id);
      }
      setBulkMoveItemsOpen(false);
      exitSelectMode();
      await reload();
      showToast(`Moved ${movable.length} item${movable.length === 1 ? "" : "s"}.`, "success");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkCopy() {
    if (activeSelectedCount === 0) return;
    if (list) {
      await copyToClipboard(
        selectedItemRows.map((r) => (r.item.title ? `${r.item.title}: ${r.item.text}` : r.item.text)).join("\n")
      );
    } else {
      await copyToClipboard(
        selectedListRows.map((r) => formatSavedListForCopy(r.list.title, r.items)).join("\n\n")
      );
    }
  }

  const contextActionRef = useRef<(action: string) => void>(() => {});
  contextActionRef.current = (action: string) => {
    if (action === "add_item") {
      setAddPanelOpen(true);
      window.setTimeout(() => {
        if (list) {
          focusComposerSync(
            document.querySelector<HTMLInputElement>('input[aria-label="Add a list item"]'),
            { caretToEnd: true, label: "List item" }
          );
        } else {
          focusComposerSync(
            document.querySelector<HTMLInputElement>('input[aria-label="New list name"]'),
            { label: "List" }
          );
        }
      }, 20);
      return;
    }
    if (action === "new_list") {
      setSel(null);
      setAddPanelOpen(true);
      window.setTimeout(() => {
        focusComposerSync(
          document.querySelector<HTMLInputElement>('input[aria-label="New list name"]'),
          { label: "List" }
        );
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
        setSel(null);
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

  const canMoveWs = canMoveAcrossWorkspaces();

  const lastClearRef = useRef(clearSelectedListNonce);
  useEffect(() => {
    if (clearSelectedListNonce !== lastClearRef.current) {
      lastClearRef.current = clearSelectedListNonce;
      setSel(null);
      exitSelectMode();
    }
  }, [clearSelectedListNonce, exitSelectMode]);

  const lastAddNonceRef = useRef(openAddNonce);
  useEffect(() => {
    if (openAddNonce !== lastAddNonceRef.current) {
      lastAddNonceRef.current = openAddNonce;
      setAddPanelOpen(true);
      window.setTimeout(() => {
        if (list) newItemInputRef.current?.focus();
        else newListInputRef.current?.focus();
      }, 20);
    }
  }, [openAddNonce, list]);

  const lastToggleSelectRef = useRef(toggleSelectNonce);
  useEffect(() => {
    if (toggleSelectNonce !== lastToggleSelectRef.current) {
      lastToggleSelectRef.current = toggleSelectNonce;
      if (selectMode) exitSelectMode();
      else enterSelectMode();
    }
  }, [toggleSelectNonce, selectMode, exitSelectMode, enterSelectMode]);

  const lastCopyNonceRef = useRef(copySelectedNonce);
  useEffect(() => {
    if (copySelectedNonce !== lastCopyNonceRef.current) {
      lastCopyNonceRef.current = copySelectedNonce;
      if (list) void copyToClipboard(formatSavedListForCopy(list.title, activeItems));
    }
  }, [copySelectedNonce, list, activeItems]);

  const lastRenameNonceRef = useRef(renameSelectedNonce);
  useEffect(() => {
    if (renameSelectedNonce !== lastRenameNonceRef.current) {
      lastRenameNonceRef.current = renameSelectedNonce;
      if (list && selectedGroup) {
        setRenameTarget({ workspaceId: selectedGroup.workspace.id, list });
        setRenameDraft(list.title);
        setRenameOpen(true);
      }
    }
  }, [renameSelectedNonce, list, selectedGroup]);

  const lastMoveNonceRef = useRef(moveSelectedNonce);
  useEffect(() => {
    if (moveSelectedNonce !== lastMoveNonceRef.current) {
      lastMoveNonceRef.current = moveSelectedNonce;
      if (list && selectedGroup) {
        setMoveListTarget({ workspaceId: selectedGroup.workspace.id, list });
      }
    }
  }, [moveSelectedNonce, list, selectedGroup]);

  const lastDeleteNonceRef = useRef(deleteSelectedNonce);
  useEffect(() => {
    if (deleteSelectedNonce !== lastDeleteNonceRef.current) {
      lastDeleteNonceRef.current = deleteSelectedNonce;
      if (list && selectedGroup) {
        void handleDeleteList(selectedGroup.workspace.id, list);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleteSelectedNonce]);

  useEffect(() => {
    if (!embedded || !onEmbeddedMetaChange) return;
    onEmbeddedMetaChange({
      pageTitle: list ? list.title : "Lists",
      pageSubtitle: list && godMode && selectedGroup ? selectedGroup.label : undefined,
      selectedListId: list?.id ?? null,
      canMove: canMoveWs,
      selectMode,
      visibleCount: visibleSelectKeys.length,
    });
  }, [
    embedded,
    onEmbeddedMetaChange,
    list,
    godMode,
    selectedGroup,
    canMoveWs,
    selectMode,
    visibleSelectKeys.length,
  ]);

  useRouteReference(
    "home:lists",
    list
      ? {
          token: buildRefToken("list", list.id, list.title),
          label: list.title,
          route: `/home?tab=Lists&list=${encodeURIComponent(list.id)}`,
        }
      : descriptorForHomeTabRoute("Lists"),
    2
  );

  if (error) return <div className="error-banner" role="alert">{String(error)}</div>;
  if (loading && !data) return <div className="empty-state">Loading lists…</div>;

  function listMenuItems(workspaceId: string, targetList: SavedList): SkeletonMenuItem[] {
    const itemsInList =
      groups
        .find((g) => g.workspace.id === workspaceId)
        ?.items.filter((i) => i.listId === targetList.id) ?? [];
    const menu: SkeletonMenuItem[] = [
      {
        id: "open",
        label: "Open",
        onSelect: () => setSel({ workspaceId, listId: targetList.id }),
      },
      {
        id: "copy",
        label: "Copy",
        onSelect: () => void copyToClipboard(formatSavedListForCopy(targetList.title, itemsInList)),
      },
      {
        id: "extract-link",
        label: "Extract link to clipboard",
        onSelect: () =>
          void extractTargetToClipboard(
            buildRefToken("list", targetList.id, targetList.title),
            targetList.title
          ),
      },
      {
        id: "rename",
        label: "Rename",
        onSelect: () => {
          setRenameTarget({ workspaceId, list: targetList });
          setRenameDraft(targetList.title);
          setRenameOpen(true);
        },
      },
    ];
    if (canMoveWs) {
      menu.push({
        id: "move",
        label: "Move",
        onSelect: () => setMoveListTarget({ workspaceId, list: targetList }),
      });
    }
    const listKey = `list::${workspaceId}::${targetList.id}`;
    menu.push(
      {
        id: "select",
        label: "Select multiple",
        onSelect: () => enterSelectMode(listKey),
      },
      {
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: () => void handleDeleteList(workspaceId, targetList),
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} }
    );
    return menu;
  }

  function itemMenuItems(workspaceId: string, item: SavedListItem): SkeletonMenuItem[] {
    const sameWsLists = groups.find((g) => g.workspace.id === workspaceId)?.lists ?? [];
    const parentList = sameWsLists.find((l) => l.id === item.listId);
    const otherLists = sameWsLists.filter((l) => l.id !== item.listId);
    const menu: SkeletonMenuItem[] = [
      {
        id: "quick-task",
        label: "Quick task",
        onSelect: () => {
          const suggestedTitle =
            (item.title ?? "").trim() || suggestTaskTitleFromText(item.text, "List item");
          const detail =
            item.text.trim() && item.text.trim() !== suggestedTitle ? item.text.trim() : "";
          const refToken = parentList
            ? buildRefToken("list", parentList.id, parentList.title)
            : "";
          openResourceQuickTask({
            title: suggestedTitle,
            notes: [detail, refToken].filter(Boolean).join("\n\n"),
            workspaceId,
            sourceKind: "list",
          });
        },
      },
      {
        id: "copy",
        label: "Copy",
        onSelect: () => void copyToClipboard(item.text),
      },
      {
        id: "edit",
        label: "Edit",
        onSelect: () => {
          setEditItemTarget({ workspaceId, item });
          setEditItemTitle(item.title ?? "");
          setEditItemText(item.text);
        },
      },
    ];
    if (otherLists.length > 0) {
      menu.push({
        id: "move",
        label: "Move",
        onSelect: () => setMoveItemTarget({ workspaceId, item }),
      });
    }
    const itemKey = `item::${workspaceId}::${item.id}`;
    menu.push(
      {
        id: "select",
        label: "Select multiple",
        onSelect: () => enterSelectMode(itemKey),
      },
      {
        id: "delete",
        label: "Delete",
        danger: true,
        onSelect: async () => {
          const itemLabel = (item.title ?? item.text).trim();
          await withHistory(itemLabel ? `delete "${itemLabel}"` : "delete list item", async () => {
            await deleteSavedListItemInWorkspace(workspaceId, item.id);
          });
          await reload();
        },
      },
      { id: "cancel", label: "Cancel", onSelect: () => {} }
    );
    return menu;
  }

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

  const pageActions: SkeletonMenuItem[] | undefined =
    list && selectedGroup
      ? [
          ...(selectMenuItem ? [selectMenuItem] : []),
          {
            id: "copy",
            label: "Copy",
            onSelect: () => void copyToClipboard(formatSavedListForCopy(list.title, activeItems)),
          },
          {
            id: "rename",
            label: "Rename",
            onSelect: () => {
              setRenameTarget({ workspaceId: selectedGroup.workspace.id, list });
              setRenameDraft(list.title);
              setRenameOpen(true);
            },
          },
          ...(canMoveWs
            ? [
                {
                  id: "move",
                  label: "Move",
                  onSelect: () =>
                    setMoveListTarget({ workspaceId: selectedGroup.workspace.id, list }),
                },
              ]
            : []),
          {
            id: "delete",
            label: "Delete",
            danger: true,
            onSelect: () => void handleDeleteList(selectedGroup.workspace.id, list),
          },
          { id: "cancel", label: "Cancel", onSelect: () => {} },
        ]
      : [
          ...(selectMenuItem ? [selectMenuItem] : []),
          {
            id: "new-list",
            label: "New list",
            onSelect: () => {
              setAddPanelOpen(true);
              window.setTimeout(() => newListInputRef.current?.focus(), 20);
            },
          },
          { id: "cancel", label: "Cancel", onSelect: () => {} },
        ];

  const moveItemChoices = moveItemTarget
    ? (groups.find((g) => g.workspace.id === moveItemTarget.workspaceId)?.lists ?? []).filter(
        (l) => l.id !== moveItemTarget.item.listId
      )
    : [];

  const contentBody =
    list && selectedGroup ? (
      filteredItems.length === 0 ? (
        <p className="empty-state">
          {q ? "No matching items." : "No items yet. Tap + to add one."}
        </p>
      ) : (
        <div className="sk-cards-stack">
          {filteredItems.map((item) => {
            const itemKey = `item::${selectedGroup.workspace.id}::${item.id}`;
            const itemLabel = item.title || item.text;
            const itemStamp = formatDateTime(getResourceTimestamp(item));
            const itemSubtitle =
              item.title || itemStamp ? (
                <>
                  {item.title && <span>{item.text}</span>}
                  {item.title && itemStamp && <span aria-hidden="true">·</span>}
                  {itemStamp && <span className="sk-meta-date">{itemStamp}</span>}
                </>
              ) : undefined;
            return (
              <SkeletonCard
                key={item.id}
                selectable={selectMode}
                selected={isSelected(itemKey)}
                selectAriaLabel={`Select ${item.title ?? item.text}`}
                onToggleSelect={() => toggleKey(itemKey)}
                title={itemLabel}
                subtitle={itemSubtitle}
                onCopy={() => void copyToClipboard(item.text)}
                copyAriaLabel={`Copy ${itemLabel}`}
                extractToken={buildRefToken("list", list.id, list.title)}
                extractLabel={itemLabel}
                extractRoute={`/home?tab=Lists&list=${encodeURIComponent(list.id)}`}
                menuTriggerMode="card"
                menuAriaLabel={`Actions for ${item.title ?? item.text}`}
                menuItems={itemMenuItems(selectedGroup.workspace.id, item)}
              />
            );
          })}
        </div>
      )
    ) : filteredGroups.every((g) => g.lists.length === 0) ? (
      <p className="empty-state">
        {q ? "No matching lists." : "No lists yet. Tap + to create one."}
      </p>
    ) : godMode ? (
      <div className="sk-cards-stack">
        {filteredGroups.map((g) => (
          <div key={g.workspace.id} className="sk-cards-stack">
            <div className="sk-group-header">
              <span>{g.label}</span>
              {!g.isMain && (
                <button
                  type="button"
                  className="btn-secondary btn-small clickable"
                  onClick={() => void switchWorkspace(g.workspace.id)}
                >
                  Open workspace
                </button>
              )}
            </div>
            {g.lists.map((l) => {
              const count = countsByKey[`${g.workspace.id}:${l.id}`] ?? 0;
              const listKey = `list::${g.workspace.id}::${l.id}`;
              const itemsInList = visibleListMap.get(listKey)?.items ?? g.items.filter((i) => i.listId === l.id);
              const countLabel = count > 0 ? `${count} ${count === 1 ? "item" : "items"}` : null;
              const listStamp = formatDateTime(getResourceTimestamp(l));
              const listSubtitle =
                countLabel || listStamp ? (
                  <>
                    {countLabel && <span>{countLabel}</span>}
                    {countLabel && listStamp && <span aria-hidden="true">·</span>}
                    {listStamp && <span className="sk-meta-date">{listStamp}</span>}
                  </>
                ) : undefined;
              return (
                <SkeletonCard
                  key={`${g.workspace.id}:${l.id}`}
                  selectable={selectMode}
                  selected={isSelected(listKey)}
                  selectAriaLabel={`Select list ${l.title}`}
                  onToggleSelect={() => toggleKey(listKey)}
                  title={l.title}
                  subtitle={listSubtitle}
                  onPress={() => setSel({ workspaceId: g.workspace.id, listId: l.id })}
                  onCopy={() => void copyToClipboard(formatSavedListForCopy(l.title, itemsInList))}
                  copyAriaLabel={`Copy ${l.title}`}
                  extractToken={buildRefToken("list", l.id, l.title)}
                  extractLabel={l.title}
                  extractRoute={`/home?tab=Lists&list=${encodeURIComponent(l.id)}`}
                  menuTriggerMode="dots"
                  menuAriaLabel={`Actions for ${l.title}`}
                  menuItems={listMenuItems(g.workspace.id, l)}
                />
              );
            })}
          </div>
        ))}
      </div>
    ) : (
      <div className="sk-cards-stack">
        {(filteredGroups[0]?.lists ?? mainGroup?.lists ?? []).map((l) => {
          const wsId = filteredGroups[0]?.workspace.id ?? mainGroup?.workspace.id ?? getActiveWorkspaceId();
          const count = countsByKey[`${wsId}:${l.id}`] ?? 0;
          const listKey = `list::${wsId}::${l.id}`;
          const itemsInList = visibleListMap.get(listKey)?.items ?? [];
          const countLabel = count > 0 ? `${count} ${count === 1 ? "item" : "items"}` : null;
          const listStamp = formatDateTime(getResourceTimestamp(l));
          const listSubtitle =
            countLabel || listStamp ? (
              <>
                {countLabel && <span>{countLabel}</span>}
                {countLabel && listStamp && <span aria-hidden="true">·</span>}
                {listStamp && <span className="sk-meta-date">{listStamp}</span>}
              </>
            ) : undefined;
          return (
            <SkeletonCard
              key={l.id}
              selectable={selectMode}
              selected={isSelected(listKey)}
              selectAriaLabel={`Select list ${l.title}`}
              onToggleSelect={() => toggleKey(listKey)}
              title={l.title}
              subtitle={listSubtitle}
              onPress={() => setSel({ workspaceId: wsId, listId: l.id })}
              onCopy={() => void copyToClipboard(formatSavedListForCopy(l.title, itemsInList))}
              copyAriaLabel={`Copy ${l.title}`}
              extractToken={buildRefToken("list", l.id, l.title)}
              extractLabel={l.title}
              extractRoute={`/home?tab=Lists&list=${encodeURIComponent(l.id)}`}
              menuTriggerMode="dots"
              menuAriaLabel={`Actions for ${l.title}`}
              menuItems={listMenuItems(wsId, l)}
            />
          );
        })}
      </div>
    );

  return (
    <>
      {embedded ? (
        contentBody
      ) : (
        <SectionShell
          sectionName="Lists"
          onWorkspaceChanged={() => {
            exitSelectMode();
            setSel(null);
            void reload();
          }}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder={list ? `Filter “${list.title}”…` : "Filter lists…"}
          pageTitle={list ? list.title : "Lists"}
          pageSubtitle={list && godMode && selectedGroup ? selectedGroup.label : undefined}
          onPageBack={list ? () => setSel(null) : undefined}
          pageBackLabel="Back to lists"
          pageActions={pageActions}
          pencilAriaLabel={list ? `${list.title} actions` : "Lists actions"}
          addAction={
            !selectMode
              ? {
                  ariaLabel: list ? "Add a list item" : "New list",
                  onClick: () => setAddPanelOpen(true),
                }
              : null
          }
          hasBottomBar={selectMode}
        >
          {contentBody}
        </SectionShell>
      )}

      {(() => {
        const otherLists =
          list && selectedGroup
            ? selectedGroup.lists.filter((l) => l.id !== list.id)
            : [];
        const primaryActions: BulkActionItem[] = list
          ? [
              ...(otherLists.length > 0
                ? [
                    {
                      id: "bulk-move-items",
                      label: "Move",
                      onSelect: () => setBulkMoveItemsOpen(true),
                    },
                  ]
                : [
                    {
                      id: "bulk-copy-items",
                      label: "Copy",
                      onSelect: () => void handleBulkCopy(),
                    },
                  ]),
              {
                id: "bulk-delete-items",
                label: "Delete",
                danger: true,
                onSelect: () => void handleBulkDelete(),
              },
            ]
          : [
              ...(canMoveWs
                ? [
                    {
                      id: "bulk-move-lists",
                      label: "Move",
                      onSelect: () => setBulkMoveWsOpen(true),
                    },
                  ]
                : [
                    {
                      id: "bulk-copy-lists",
                      label: "Copy",
                      onSelect: () => void handleBulkCopy(),
                    },
                  ]),
              {
                id: "bulk-delete-lists",
                label: "Delete",
                danger: true,
                onSelect: () => void handleBulkDelete(),
              },
            ];
        const moreActions: BulkActionItem[] =
          (list && otherLists.length > 0) || (!list && canMoveWs)
            ? [{ id: "bulk-copy", label: "Copy", onSelect: () => void handleBulkCopy() }]
            : [];

        return (
          <BulkActionBar
            open={selectMode}
            selectedCount={activeSelectedCount}
            totalVisibleCount={visibleSelectKeys.length}
            allSelected={allVisibleSelected}
            hasBottomBar={embedded}
            busy={bulkBusy}
            onToggleSelectAll={() => {
              if (allVisibleSelected) clearSelection();
              else selectAllKeys(visibleSelectKeys);
            }}
            onDone={exitSelectMode}
            primaryActions={primaryActions}
            moreActions={moreActions}
          />
        );
      })()}

      <BottomPanel
        open={addPanelOpen}
        title={list ? `Add to ${list.title}` : "New list"}
        onClose={() => setAddPanelOpen(false)}
      >
        {list ? (
          <form className="sk-cards-stack" onSubmit={(e) => void handleAddItem(e)}>
            <input
              ref={newItemInputRef}
              autoFocus
              value={newItemText}
              onFocus={(e) => publishComposeTarget(e.currentTarget, "List item")}
              onChange={(e) => setNewItemText(e.target.value)}
              placeholder="Add an item"
              aria-label="Add a list item"
              {...spellInput}
            />
            <input
              value={newItemTitle}
              onChange={(e) => setNewItemTitle(e.target.value)}
              placeholder="Title (optional)"
              aria-label="List item title"
              {...spellInput}
            />
            <div className="panel-foot-row">
              {newItemText.trim() && (
                <ProofreadTrigger value={newItemText} onApply={setNewItemText} />
              )}
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => setAddPanelOpen(false)}
              >
                Close
              </button>
              <button
                type="submit"
                className="btn-primary btn-small clickable"
                disabled={adding || !newItemText.trim()}
              >
                Add
              </button>
            </div>
          </form>
        ) : (
          <form className="sk-cards-stack" onSubmit={(e) => void handleAddList(e)}>
            <input
              ref={newListInputRef}
              autoFocus
              value={newListTitle}
              onFocus={(e) => publishComposeTarget(e.currentTarget, "List")}
              onChange={(e) => setNewListTitle(e.target.value)}
              placeholder="New list name"
              aria-label="New list name"
              {...spellInput}
            />
            <div className="panel-foot-row">
              <button
                type="button"
                className="btn-secondary btn-small clickable"
                onClick={() => setAddPanelOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary btn-small clickable"
                disabled={adding || !newListTitle.trim()}
              >
                Create list
              </button>
            </div>
          </form>
        )}
      </BottomPanel>

      <BottomPanel
        open={renameOpen && Boolean(renameTarget)}
        title="Rename list"
        onClose={() => {
          setRenameOpen(false);
          setRenameTarget(null);
        }}
      >
        <form className="sk-cards-stack" onSubmit={(e) => void commitRename(e)}>
          <input
            autoFocus
            value={renameDraft}
            aria-label="List name"
            onChange={(e) => setRenameDraft(e.target.value)}
            {...spellInput}
          />
          <div className="panel-foot-row">
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => {
                setRenameOpen(false);
                setRenameTarget(null);
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary btn-small clickable"
              disabled={!renameDraft.trim()}
            >
              Save
            </button>
          </div>
        </form>
      </BottomPanel>

      <BottomPanel
        open={Boolean(editItemTarget)}
        title="Edit list item"
        onClose={() => setEditItemTarget(null)}
      >
        <form className="sk-cards-stack" onSubmit={(e) => void handleSaveItemEdit(e)}>
          <input
            autoFocus
            value={editItemText}
            placeholder="Item content"
            aria-label="List item text"
            onFocus={(e) => publishComposeTarget(e.currentTarget, "List item")}
            onChange={(e) => setEditItemText(e.target.value)}
            {...spellInput}
          />
          <input
            value={editItemTitle}
            placeholder="Title (optional)"
            aria-label="List item title"
            onFocus={(e) => publishComposeTarget(e.currentTarget, "List item title")}
            onChange={(e) => setEditItemTitle(e.target.value)}
            {...spellInput}
          />
          <div className="panel-foot-row">
            {editItemText.trim() && (
              <ProofreadTrigger value={editItemText} onApply={setEditItemText} />
            )}
            <button
              type="button"
              className="btn-secondary btn-small clickable"
              onClick={() => setEditItemTarget(null)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary btn-small clickable"
              disabled={!editItemText.trim()}
            >
              Save
            </button>
          </div>
        </form>
      </BottomPanel>

      <BottomPanel
        open={Boolean(moveItemTarget)}
        title="Move item to list"
        onClose={() => setMoveItemTarget(null)}
      >
        <div className="sk-cards-stack">
          {moveItemChoices.map((target) => (
            <SkeletonCard
              key={target.id}
              title={target.title}
              onPress={() => void handleMoveItemToList(target.id)}
            />
          ))}
        </div>
      </BottomPanel>

      {moveListTarget && (
        <MoveWorkspaceModal
          open
          kind="list"
          id={moveListTarget.list.id}
          itemLabel={moveListTarget.list.title}
          sourceWorkspaceId={moveListTarget.workspaceId}
          onMoved={async (targetWsId) => {
            const movedListId = moveListTarget.list.id;
            setMoveListTarget(null);
            await reload();
            if (godMode && sel?.listId === movedListId) {
              setSel({ workspaceId: targetWsId, listId: movedListId });
            } else if (sel?.listId === movedListId) {
              setSel(null);
            }
          }}
          onClose={() => setMoveListTarget(null)}
        />
      )}

      <BottomPanel
        open={bulkMoveItemsOpen && Boolean(list && selectedGroup)}
        title={`Move ${selectedItemRows.length} item${selectedItemRows.length === 1 ? "" : "s"} to list`}
        onClose={() => setBulkMoveItemsOpen(false)}
      >
        <div className="sk-cards-stack">
          {(selectedGroup?.lists ?? [])
            .filter((l) => l.id !== list?.id)
            .map((target) => (
              <SkeletonCard
                key={target.id}
                title={target.title}
                onPress={() => void handleBulkMoveItemsToList(target.id)}
              />
            ))}
        </div>
      </BottomPanel>

      {bulkMoveWsOpen && (
        <MoveMultipleWorkspacesModal
          open
          kind="list"
          items={selectedListRows.map((r) => ({ id: r.list.id, sourceWorkspaceId: r.workspaceId }))}
          itemTypeLabel="lists"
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

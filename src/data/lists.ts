// src/data/lists.ts
// Plain copyable lists and items stored per-workspace in IndexedDB.
import { db, notifyLocalDataMutated, type SavedList, type SavedListItem } from "./db";
import { emitGlobalItemPrompt } from "./workspaceMove";
import { newId, now } from "./utils";
import { logActivity } from "./activity";

export type { SavedList, SavedListItem };

export async function listSavedLists(): Promise<SavedList[]> {
  if (!db.isOpen()) await db.open();
  const rows = await db.lists.orderBy("order").toArray();
  return rows.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

export async function getSavedList(id: string): Promise<SavedList | undefined> {
  if (!db.isOpen()) await db.open();
  return db.lists.get(id);
}

export async function createSavedList(input: {
  title: string;
  order?: number;
}): Promise<SavedList> {
  if (!db.isOpen()) await db.open();
  const clean = input.title.trim();
  if (!clean) throw new Error("List title cannot be empty.");
  const t = now();
  const existing = await db.lists.toArray();
  const order = input.order ?? (existing.length ? Math.max(...existing.map((l) => l.order)) + 1 : 0);
  const list: SavedList = {
    id: newId(),
    title: clean,
    order,
    createdAt: t,
    updatedAt: t,
    syncStatus: "pending",
  };
  await db.lists.add(list);
  notifyLocalDataMutated();
  emitGlobalItemPrompt({ kind: "list", id: list.id, title: list.title });
  void logActivity({ entityType: "list", entityId: list.id, action: "created", description: `Created list "${list.title}"` });
  return list;
}

export async function renameSavedList(id: string, title: string): Promise<void> {
  if (!db.isOpen()) await db.open();
  const clean = title.trim();
  if (!clean) return;
  await db.lists.update(id, { title: clean, updatedAt: now(), syncStatus: "pending" });
  notifyLocalDataMutated();
}

export async function deleteSavedList(id: string): Promise<void> {
  if (!db.isOpen()) await db.open();
  const items = await db.listItems.where("listId").equals(id).toArray();
  await db.transaction("rw", [db.lists, db.listItems], async () => {
    for (const item of items) {
      await db.listItems.delete(item.id);
    }
    await db.lists.delete(id);
  });
  notifyLocalDataMutated();
  void logActivity({ entityType: "list", entityId: id, action: "deleted", description: "List deleted" });
}

export async function listItemsForList(listId: string): Promise<SavedListItem[]> {
  if (!db.isOpen()) await db.open();
  const rows = await db.listItems.where("listId").equals(listId).toArray();
  return rows.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

export async function listAllSavedListItems(): Promise<SavedListItem[]> {
  if (!db.isOpen()) await db.open();
  const rows = await db.listItems.toArray();
  return rows.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

export async function addSavedListItem(input: {
  listId: string;
  text: string;
  title?: string;
  order?: number;
}): Promise<SavedListItem> {
  if (!db.isOpen()) await db.open();
  const clean = input.text.trim();
  if (!clean) throw new Error("List item cannot be empty.");
  const cleanTitle = input.title?.trim();
  const t = now();
  const siblings = await db.listItems.where("listId").equals(input.listId).toArray();
  const order = input.order ?? (siblings.length ? Math.max(...siblings.map((i) => i.order)) + 1 : 0);
  const item: SavedListItem = {
    id: newId(),
    listId: input.listId,
    ...(cleanTitle ? { title: cleanTitle } : {}),
    text: clean,
    order,
    createdAt: t,
    updatedAt: t,
    syncStatus: "pending",
  };
  await db.listItems.add(item);
  notifyLocalDataMutated();
  void logActivity({ entityType: "listItem", entityId: item.id, action: "created", description: `Added item "${item.title ?? item.text}"` });
  return item;
}

export async function updateSavedListItem(
  id: string,
  changes: Partial<Pick<SavedListItem, "text" | "title" | "order">>
): Promise<void> {
  if (!db.isOpen()) await db.open();
  const next: Partial<SavedListItem> = {
    ...(changes.order !== undefined ? { order: changes.order } : {}),
    updatedAt: now(),
    syncStatus: "pending",
  };
  if (changes.text !== undefined) {
    const cleanText = changes.text.trim();
    if (!cleanText) throw new Error("List item cannot be empty.");
    next.text = cleanText;
  }
  if (changes.title !== undefined) {
    const cleanTitle = changes.title.trim();
    next.title = cleanTitle || undefined;
  }
  await db.listItems.update(id, next);
  notifyLocalDataMutated();
}

export async function deleteSavedListItem(id: string): Promise<void> {
  if (!db.isOpen()) await db.open();
  await db.listItems.delete(id);
  notifyLocalDataMutated();
  void logActivity({ entityType: "listItem", entityId: id, action: "deleted", description: "List item deleted" });
}

export function formatSavedListForCopy(title: string, items: SavedListItem[]): string {
  const ordered = items.slice().sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  if (ordered.length === 0) return title;
  return `# ${title}\n${ordered.map((item) => `- ${item.text}`).join("\n")}`;
}

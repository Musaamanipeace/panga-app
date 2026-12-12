// Saves Wheel Typer text into Main (Global), whatever workspace is active.
// The separate window can outlive a workspace switch made elsewhere, so the shared
// `db` connection is only used when it really is Main's database.
import { addClip, CLIPBOARD_CATEGORY, clipTitle, MAX_CLIPS } from "../data/clips";
import { db, getWorkspaceDbName, notifyLocalDataMutated, PangaDB } from "../data/db";
import { createNote } from "../data/notes";
import { addThought } from "../data/thoughts";
import { newId, now } from "../data/utils";
import { DEFAULT_WORKSPACE_ID, getActiveWorkspaceId } from "../data/workspaceState";

export type SaveKind = "thought" | "note" | "clip";
export type SaveResult = "saved" | "empty" | "duplicate";

const activeIsMain = () =>
  getActiveWorkspaceId() === DEFAULT_WORKSPACE_ID &&
  db.name === getWorkspaceDbName(DEFAULT_WORKSPACE_ID);

async function writeToMain(kind: SaveKind, text: string): Promise<SaveResult> {
  const conn = new PangaDB(getWorkspaceDbName(DEFAULT_WORKSPACE_ID));
  const t = now();
  try {
    await conn.open();
    if (kind === "thought") {
      await conn.trainOfThought.add({
        id: newId(),
        text,
        projectContext: null,
        createdAt: t,
        updatedAt: t,
      });
    } else if (kind === "note") {
      await conn.notes.add({
        id: newId(),
        folderId: null,
        title: clipTitle(text),
        body: text,
        tags: [],
        createdAt: t,
        updatedAt: t,
        syncStatus: "pending",
      });
    } else {
      const clips = await conn.resources.where("category").equals(CLIPBOARD_CATEGORY).toArray();
      clips.sort((a, b) => b.createdAt - a.createdAt);
      if (clips[0]?.body === text) return "duplicate";
      await conn.resources.add({
        id: newId(),
        projectId: null,
        category: CLIPBOARD_CATEGORY,
        title: clipTitle(text),
        tags: ["clip"],
        url: null,
        provider: null,
        body: text,
        listItems: [],
        customFields: {},
        images: [],
        files: [],
        createdAt: t,
        updatedAt: t,
        syncStatus: "pending",
      });
      await conn.resources.bulkDelete(clips.slice(MAX_CLIPS - 1).map((c) => c.id));
    }
    notifyLocalDataMutated();
    return "saved";
  } finally {
    conn.close();
  }
}

/** Tells this window, and the Panga window that opened it, to reload their lists. */
function announce(kind: SaveKind): void {
  for (const target of [window, window.opener as Window | null]) {
    try {
      target?.dispatchEvent(new CustomEvent("panga-data-updated"));
      if (kind === "clip") target?.dispatchEvent(new CustomEvent("panga-clips-updated"));
    } catch {
      // The opener has gone or moved to another site.
    }
  }
}

export async function saveToMain(kind: SaveKind, raw: string): Promise<SaveResult> {
  const text = raw.trim();
  if (!text) return "empty";
  let result: SaveResult = "saved";
  if (!activeIsMain()) result = await writeToMain(kind, text);
  else if (kind === "thought") await addThought(text);
  else if (kind === "note") await createNote({ folderId: null, title: clipTitle(text), body: text });
  else result = await addClip(text);
  if (result === "saved") announce(kind);
  return result;
}

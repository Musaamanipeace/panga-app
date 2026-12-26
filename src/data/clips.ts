// Clipboard history = notes in the default "clipboard" category.
// Local-only by default: clips are NOT part of the cloud sync (people copy passwords).
import { db, notifyLocalDataMutated } from "./db";
import { emitGlobalItemPrompt } from "./workspaceMove";
import type { Resource } from "./db";
import { createResource, deleteResource, updateResource } from "./resources";
import { getUserScopedKey } from "../auth/session";
import { emitTutorialAction } from "../tutorial/tutorialState";

export const CLIPBOARD_CATEGORY = "clipboard";
export const MAX_CLIPS = 200;

export type AddClipResult = "saved" | "empty" | "duplicate";

export function clipTitle(text: string): string {
  const line = text.trim().split(/\r?\n/)[0] ?? "";
  return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}

function notify(): void {
  window.dispatchEvent(new CustomEvent("panga-clips-updated"));
}

export async function listClips(): Promise<Resource[]> {
  if (!db.isOpen()) await db.open();
  const rows = await db.resources.where("category").equals(CLIPBOARD_CATEGORY).toArray();
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export function hasCustomClipTitle(clip: Pick<Resource, "title" | "body" | "customFields">): boolean {
  const title = (clip.title ?? "").trim();
  if (!title) return false;
  if (clip.customFields?.customTitle === "1") return true;
  const fallback = clipTitle(clip.body ?? "");
  return title !== fallback;
}

export async function addClip(
  text: string,
  titleOrOptions?: string | { title?: string }
): Promise<AddClipResult> {
  const clean = text.trim();
  if (!clean) return "empty";
  const rawTitle =
    typeof titleOrOptions === "string"
      ? titleOrOptions
      : titleOrOptions?.title;
  const trimmedTitle = rawTitle?.trim() ?? "";
  const resolvedTitle = trimmedTitle || clipTitle(clean);
  const existing = await listClips();
  if (
    existing[0]?.body === clean &&
    (!trimmedTitle || existing[0]?.title === resolvedTitle)
  ) {
    return "duplicate";
  }
  const created = await createResource({
    category: CLIPBOARD_CATEGORY,
    title: resolvedTitle,
    body: clean,
    tags: ["clip"],
  });
  if (trimmedTitle) {
    await updateResource(created.id, {
      customFields: { ...(created.customFields ?? {}), customTitle: "1" },
    });
  }
  // Keep the history bounded.
  for (const old of existing.slice(MAX_CLIPS - 1)) await deleteResource(old.id);
  notifyLocalDataMutated();
  emitGlobalItemPrompt({ kind: "clip", id: created.id, title: created.title });
  emitTutorialAction("clip_saved");
  notify();
  return "saved";
}

export async function updateClip(
  id: string,
  changes: { title?: string; body?: string }
): Promise<void> {
  if (!db.isOpen()) await db.open();
  const current = await db.resources.get(id);
  if (!current) return;
  const nextBody = changes.body !== undefined ? changes.body.trim() : (current.body ?? "");
  if (!nextBody) return;
  const rawTitle = changes.title !== undefined ? changes.title.trim() : current.title;
  const hasCustom = Boolean(
    changes.title !== undefined
      ? rawTitle && rawTitle !== clipTitle(nextBody)
      : current.customFields?.customTitle === "1"
  );
  const nextTitle = rawTitle || clipTitle(nextBody);
  const nextCustomFields = { ...(current.customFields ?? {}) };
  if (hasCustom) nextCustomFields.customTitle = "1";
  else delete nextCustomFields.customTitle;

  await updateResource(id, {
    title: nextTitle,
    body: nextBody,
    customFields: nextCustomFields,
  });
  notifyLocalDataMutated();
  notify();
}

export async function removeClip(id: string): Promise<void> {
  await deleteResource(id);
  notifyLocalDataMutated();
  notify();
}

export async function clearClips(): Promise<void> {
  for (const c of await listClips()) await deleteResource(c.id);
  notifyLocalDataMutated();
  notify();
}

/**
 * One tap: read the system clipboard and save it as a clip.
 * Needs a user gesture; browsers may show a permission prompt (always on Safari/Firefox).
 * Returns null when the browser refused or does not support reading.
 */
export async function quickPaste(): Promise<AddClipResult | null> {
  try {
    if (!navigator.clipboard?.readText) return null;
    const text = await navigator.clipboard.readText();
    return await addClip(text);
  } catch {
    return null;
  }
}

/** One-time move of the old floating "Stash" items into the Clipboard category. */
export async function migrateStash(): Promise<void> {
  const flag = getUserScopedKey("panga-stash-migrated");
  try {
    if (localStorage.getItem(flag)) return;
    const key = getUserScopedKey("panga-stash");
    const raw = localStorage.getItem(key);
    if (raw) {
      const items = JSON.parse(raw) as { type: string; content: string }[];
      for (const it of items) {
        if (it.type === "text" || it.type === "link") await addClip(it.content);
      }
      localStorage.removeItem(key);
    }
    localStorage.setItem(flag, "1");
  } catch {
    /* ignore: migration is best-effort */
  }
}

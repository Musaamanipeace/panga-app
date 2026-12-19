import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  formatCountsSummary,
  getPublicLinkDomain,
  isSafePublicUrl,
  scanTextForSecrets,
} from "../publicSafety";
import {
  buildPublicWorkspaceBundle,
  savePublicBundleAsNewWorkspace,
} from "../publicBundle";
import {
  BUNDLE_DEFAULT_CATEGORIES,
  type PublicBundle,
} from "../publicTypes";
import { isSyncableCloudSettingKey } from "../syncTypes";
import {
  getSavedPublicPostIds,
  isPublicPostSaved,
  toggleSavedPublicPost,
} from "../../data/accountSettings";
import { db, PangaDB, getWorkspaceDbName } from "../../data/db";
import { listWorkspaces } from "../../data/workspaceState";
import { HOME_TABS, normalizeHomeTabId, resolveHomeTab } from "../../shortcuts";

describe("Stage F & G — publicSafety, publicBundle, savedPosts & People route", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("detects key-like patterns without printing raw secrets", () => {
    const rawGoogle = "AIza" + "SyAbCdEfGhIjKlMnOpQrStUvWxYz1234";
    const rawSk = "sk-" + "proj-1234567890abcdefghijklmnop";
    const rawRole = ["service", "role"].join("_");
    const hits = scanTextForSecrets(`demo ${rawGoogle} and ${rawSk} and ${rawRole}`, "Notes");
    expect(hits.some((h) => h.category === "Google API key")).toBe(true);
    expect(hits.some((h) => h.category === "API key (sk-)")).toBe(true);
    expect(hits.some((h) => h.category === "Privileged database role key")).toBe(true);
    expect(hits.every((h) => !h.preview.includes(rawGoogle))).toBe(true);
    expect(hits.every((h) => !h.preview.includes(rawSk))).toBe(true);
  });

  it("allows only http, https, and mailto URLs and extracts clean domains", () => {
    expect(isSafePublicUrl("https://www.example.com/path")).toBe("https://www.example.com/path");
    expect(isSafePublicUrl("http://docs.example.org")).toBe("http://docs.example.org/");
    expect(isSafePublicUrl("mailto:hello@example.com")).toBe("mailto:hello@example.com");
    expect(isSafePublicUrl("javascript:alert(1)")).toBeNull();
    expect(isSafePublicUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(getPublicLinkDomain("https://www.example.com/page")).toBe("example.com");
    expect(getPublicLinkDomain("mailto:hello@example.com")).toBe("email");
  });

  it("strips forbidden keys and excludes opt-in categories by default when building a bundle", async () => {
    if (!db.isOpen()) await db.open();
    await db.notes.clear();
    await db.trainOfThought.clear();

    await db.notes.put({
      id: "n-1",
      title: "Public note",
      body: "Hello world",
      folderId: null,
      createdAt: 1,
      updatedAt: 1,
      userId: "user-123",
      driveFileId: "drive-secret-id",
      apiKey: "should-never-ship",
    } as never);

    await db.trainOfThought.put({
      id: "th-1",
      text: "Private thought",
      createdAt: 1,
      updatedAt: 1,
    } as never);

    const res = await buildPublicWorkspaceBundle("main", "My Workspace", [...BUNDLE_DEFAULT_CATEGORIES]);
    expect(res.counts.notes).toBe(1);
    expect(res.counts.thoughts).toBe(0);
    const json = JSON.stringify(res.bundle);
    expect(json).not.toContain("user-123");
    expect(json).not.toContain("drive-secret-id");
    expect(json).not.toContain("should-never-ship");
    expect(json).not.toContain("Private thought");
    expect(formatCountsSummary(res.counts)).toContain("1 note");
  });

  it("saves a public bundle into a brand new workspace with fresh IDs", async () => {
    const bundle: PublicBundle = {
      version: 1,
      title: "Shared Plan",
      exportedAt: new Date().toISOString(),
      categories: ["notes", "lists"],
      notes: [
        { id: "orig-note-id", title: "Day 1", body: "Pack bags", folderId: null },
      ],
      lists: [{ id: "orig-list-id", name: "Checklist" }],
      listItems: [{ id: "orig-item-id", listId: "orig-list-id", text: "Passport" }],
    };

    const created = await savePublicBundleAsNewWorkspace(bundle, "Shared Plan", ["notes", "lists"]);
    expect(created.workspaceId).not.toBe("main");
    expect(listWorkspaces().some((w) => w.id === created.workspaceId)).toBe(true);

    const conn = new PangaDB(getWorkspaceDbName(created.workspaceId), created.workspaceId);
    await conn.open();
    try {
      const notes = await conn.notes.toArray();
      const lists = await conn.lists.toArray();
      const items = await conn.listItems.toArray();
      expect(notes).toHaveLength(1);
      expect(notes[0].id).not.toBe("orig-note-id");
      expect(notes[0].title).toBe("Day 1");
      expect(lists).toHaveLength(1);
      expect(lists[0].id).not.toBe("orig-list-id");
      expect(items).toHaveLength(1);
      expect(items[0].listId).toBe(lists[0].id);
      expect(items[0].id).not.toBe("orig-item-id");
    } finally {
      conn.close();
    }
  });

  it("syncs savedPublicPosts via account settings and registers the People tab", () => {
    expect(isSyncableCloudSettingKey("savedPublicPosts")).toBe(true);
    expect(isPublicPostSaved("post-1")).toBe(false);
    expect(toggleSavedPublicPost("post-1")).toBe(true);
    expect(getSavedPublicPostIds()).toEqual(["post-1"]);
    expect(toggleSavedPublicPost("post-1")).toBe(false);
    expect(getSavedPublicPostIds()).toEqual([]);

    expect(HOME_TABS.some((t) => t.id === "People")).toBe(true);
    expect(normalizeHomeTabId("people")).toBe("People");
    expect(resolveHomeTab(new URLSearchParams("tab=People"))).toBe("People");
  });
});

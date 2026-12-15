import "fake-indexeddb/auto";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setGuestMode } from "../../auth/session";
import WorkspaceSwitcher from "../../components/WorkspaceSwitcher";
import { ConfirmDialogHost, ToastContainer } from "../../components/ui";
import { accountDb, ensureAccountDbReady } from "../accountDb";
import { db } from "../db";
import { createLink } from "../links";
import { createLinkFolder } from "../linkFolders";
import { addSavedListItem, createSavedList } from "../lists";
import { createMediaFromFile, getCachedMediaBlob, uploadMediaItemToDrive } from "../media";
import { createNote } from "../notes";
import { createNoteFolder } from "../noteFolders";
import { createTask } from "../tasks";
import { createTaskList } from "../taskLists";
import { createTaskListFolder } from "../taskListFolders";
import {
  MAX_TEMPLATE_FILE_BYTES,
  MAX_TEMPLATE_TOTAL_BYTES,
  buildTemplateFilename,
  exportTemplateZip,
  importTemplateZip,
  inspectTemplateZip,
  inspectWorkspaceForTemplate,
} from "../templateBundle";
import { importWorkspaceBundle } from "../workspaceShare";
import { getActiveWorkspaceId } from "../workspaceState";
import { createWorkspace, switchWorkspace } from "../workspaces";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement | null = null;
let root: Root | null = null;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  await setGuestMode();
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
  localStorage.clear();
});

describe("workspace template bundles (.panga-template.zip)", () => {
  it("excludes secrets, thoughts, drafts, contacts, calendar events, resources, vocab, archived rows, and Drive IDs while resetting tasks and shifting reminders", async () => {
    const ws = await createWorkspace("Creator Workflow");
    await switchWorkspace(ws.id);

    // Planted forbidden items that MUST NEVER appear in the zip
    await db.settings.put({ key: "geminiApiKey", value: "PLANTED-SECRET-API-KEY" });
    await db.trainOfThought.put({
      id: "thought_secret_1",
      text: "PLANTED-PRIVATE-THOUGHT",
      projectContext: null,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.drafts.put({
      id: "draft_secret_1",
      entityType: "note",
      entityId: null,
      title: "PLANTED-PRIVATE-DRAFT",
      content: "PLANTED-DRAFT-BODY",
      updatedAt: 1,
    });
    await db.contacts.put({
      id: "contact_secret_1",
      name: "PLANTED-CONTACT-NAME",
      type: "email",
      value: "secret@example.com",
      tags: [],
      linkedProjectIds: [],
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });
    await db.calendarEvents.put({
      id: "cal_secret_1",
      projectId: null,
      title: "PLANTED-CALENDAR-EVENT",
      description: null,
      startAt: 1000,
      endAt: 2000,
      source: "local",
      hangoutLink: null,
      syncedAt: null,
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });
    await db.resources.put({
      id: "clip_secret_1",
      projectId: null,
      category: "clipboard",
      title: "PLANTED-CLIP-RESOURCE",
      tags: [],
      url: null,
      provider: null,
      body: "PLANTED-CLIP-BODY",
      listItems: [],
      customFields: {},
      images: [],
      files: [],
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });
    await db.vocabEntries.put({
      id: "vocab_secret_1",
      word: "PLANTED-VOCAB-WORD",
      normalizedWord: "planted-vocab-word",
      partOfSpeech: "noun",
      meaning: "secret",
      examples: [],
      synonyms: [],
      source: "user",
      definitionStatus: "ready",
      learnedDate: "2026-12-14",
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });

    // Included content + archived items + completed task
    const taskFolder = await createTaskListFolder({ title: "Sprints" });
    const activeList = await createTaskList({ title: "Launch Checklist", folderId: taskFolder.id });
    const archivedList = await createTaskList({ title: "Old Archived Sprint" });
    await db.taskLists.update(archivedList.id, { archivedAt: Date.now() });

    const doneTask = await createTask({ listId: activeList.id, title: "Draft outline" });
    await db.tasks.update(doneTask.id, { completed: true, status: "completed", completedAt: Date.now() });
    await createTask({ listId: archivedList.id, title: "ARCHIVED-LIST-TASK" });
    const archivedTask = await createTask({ listId: activeList.id, title: "ARCHIVED-SINGLE-TASK" });
    await db.tasks.update(archivedTask.id, { archivedAt: Date.now() });

    const savedList = await createSavedList({ title: "Packing" });
    await addSavedListItem({ listId: savedList.id, text: "Passport", title: "Docs" });

    const linkFolder = await createLinkFolder({ title: "Refs" });
    await createLink({ folderId: linkFolder.id, title: "Docs", url: "https://example.com/docs" });
    await createLink({ folderId: linkFolder.id, title: "Bad JS Link", url: "javascript:alert(1)" });

    const noteFolder = await createNoteFolder({ title: "Guides" });
    await createNote({ folderId: noteFolder.id, title: "Setup Guide", body: "Step 1: Go" });

    // Local image + Drive-only audio (with Drive ID planted) + skipped HTML/SVG
    const imgFile = new File([new Uint8Array([137, 80, 78, 71])], "cover.png", { type: "image/png" });
    const imgItem = await createMediaFromFile(imgFile, { title: "Cover" });

    const audioFile = new File([new Uint8Array([1, 2, 3, 4])], "intro.ogg", { type: "audio/ogg" });
    const audioItem = await createMediaFromFile(audioFile, { title: "Intro" });

    const txtFile = new File(["Plain checklist text"], "notes.txt", { type: "text/plain" });
    const txtItem = await createMediaFromFile(txtFile, { title: "Notes" });

    const htmlFile = new File(["<html><body>bad</body></html>"], "page.html", { type: "text/html" });
    await createMediaFromFile(htmlFile, { title: "Bad HTML" });
    const svgFile = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], "icon.svg", {
      type: "image/svg+xml",
    });
    await createMediaFromFile(svgFile, { title: "Bad SVG" });

    // Upload audio to Drive mock then clear local cache so export pulls audio via Drive without leaking Drive ID
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("files?") && (url.includes("panga") || url.includes("media"))) {
          return new Response(JSON.stringify({ files: [{ id: "drive-dir-1" }] }), { status: 200 });
        }
        if (url.includes("upload/drive/v3/files") && init?.method === "POST") {
          return new Response(
            JSON.stringify({
              id: "PLANTED-DRIVE-FILE-ID",
              name: "intro.ogg",
              webViewLink: "https://drive.google.com/file/d/PLANTED-DRIVE-FILE-ID/view",
              mimeType: "audio/ogg",
              size: "4",
            }),
            { status: 200 }
          );
        }
        if (url.includes("/files/PLANTED-DRIVE-FILE-ID?alt=media")) {
          return new Response(new Uint8Array([9, 8, 7, 6]), {
            status: 200,
            headers: { "Content-Type": "audio/ogg" },
          });
        }
        return new Response("Not found", { status: 404 });
      })
    );
    await uploadMediaItemToDrive(audioItem.id, "mock-token");
    await db.mediaBlobs.delete(audioItem.id);

    // Reminders: one active timed repeating reminder 3 days from today, with planted externalUid & until
    await ensureAccountDbReady();
    await accountDb.reminderFolders.put({
      id: "rf_tpl_1",
      title: "Launch Days",
      parentFolderId: null,
      order: 0,
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });
    const in3Days = new Date();
    in3Days.setDate(in3Days.getDate() + 3);
    in3Days.setHours(14, 30, 0, 0);
    await accountDb.reminders.put({
      id: "rem_tpl_1",
      folderId: "rf_tpl_1",
      workspaceId: ws.id,
      linkedEntityType: "task",
      linkedEntityId: doneTask.id,
      message: "Go live review",
      triggerAt: in3Days.getTime(),
      status: "pending",
      timed: true,
      recurrence: {
        freq: "weekly",
        interval: 1,
        anchorAt: in3Days.getTime(),
        byWeekday: [in3Days.getDay()],
        until: in3Days.getTime() + 90 * 86_400_000,
      },
      externalUid: "PLANTED-ICS-UID-999",
      rruleRaw: "FREQ=WEEKLY;UNTIL=20270101T000000Z",
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });
    await accountDb.reminders.put({
      id: "rem_tpl_dismissed",
      folderId: null,
      workspaceId: ws.id,
      linkedEntityType: null,
      linkedEntityId: null,
      message: "PLANTED-DISMISSED-REMINDER",
      triggerAt: in3Days.getTime(),
      status: "dismissed",
      createdAt: 1,
      updatedAt: 1,
      syncStatus: "pending",
    });

    expect(buildTemplateFilename("Creator Workflow")).toBe("creator-workflow.panga-template.zip");

    const preview = await inspectWorkspaceForTemplate(ws.id, { explicitDriveToken: "mock-token" });
    expect(preview.skippedMedia.map((s) => s.fileName)).toEqual(["icon.svg", "page.html"]);
    expect(preview.eligibleMedia.map((m) => m.fileName).sort()).toEqual(["cover.png", "intro.ogg", "notes.txt"]);

    const exported = await exportTemplateZip(ws.id, {
      selectedMediaIds: [imgItem.id, audioItem.id, txtItem.id],
      explicitDriveToken: "mock-token",
    });

    const entries = unzipSync(exported.bytes);
    const manifestJson = strFromU8(entries["manifest.json"]);

    for (const forbidden of [
      "PLANTED-SECRET-API-KEY",
      "PLANTED-PRIVATE-THOUGHT",
      "PLANTED-PRIVATE-DRAFT",
      "PLANTED-CONTACT-NAME",
      "PLANTED-CALENDAR-EVENT",
      "PLANTED-CLIP-RESOURCE",
      "PLANTED-VOCAB-WORD",
      "PLANTED-DRIVE-FILE-ID",
      "PLANTED-ICS-UID-999",
      "PLANTED-DISMISSED-REMINDER",
      "ARCHIVED-LIST-TASK",
      "ARCHIVED-SINGLE-TASK",
      "Old Archived Sprint",
      "javascript:alert",
    ]) {
      expect(manifestJson).not.toContain(forbidden);
    }

    // Round-trip import with chosen start date in a fresh workspace
    await switchWorkspace("default");
    const importedWs = await importTemplateZip(exported.bytes, {
      startDate: "2027-03-10",
    });

    expect(importedWs.id).not.toBe(ws.id);
    expect(getActiveWorkspaceId()).toBe(importedWs.id);

    const importedTasks = await db.tasks.toArray();
    expect(importedTasks).toHaveLength(1);
    expect(importedTasks[0].title).toBe("Draft outline");
    expect(importedTasks[0].completed).toBe(false);
    expect(importedTasks[0].status).toBe("active");
    expect(importedTasks[0].completedAt).toBeNull();

    expect((await db.lists.toArray()).map((l) => l.title)).toEqual(["Packing"]);
    expect((await db.listItems.toArray()).map((i) => i.text)).toEqual(["Passport"]);
    expect((await db.links.toArray()).map((l) => l.url)).toEqual(["https://example.com/docs"]);
    expect((await db.notes.toArray()).map((n) => n.title)).toEqual(["Setup Guide"]);

    // Reminder shifted by dayOffset (+3 days from 2027-03-10 -> 2027-03-13 14:30) and stripped externalUid / until
    const importedReminders = (await accountDb.reminders.toArray()).filter(
      (r) => r.workspaceId === importedWs.id
    );
    expect(importedReminders).toHaveLength(1);
    const rem = importedReminders[0];
    expect(rem.id).not.toBe("rem_tpl_1");
    expect(rem.externalUid).toBeUndefined();
    expect(rem.recurrence?.freq).toBe("weekly");
    expect(rem.recurrence?.until).toBeUndefined();
    const expectedTrigger = new Date(2027, 2, 13, 14, 30, 0, 0).getTime();
    expect(rem.triggerAt).toBe(expectedTrigger);
    expect(rem.recurrence?.anchorAt).toBe(expectedTrigger);

    // Media saved locally with uploadStatus: "pending" and no Drive IDs
    const importedMedia = await db.mediaItems.toArray();
    expect(importedMedia).toHaveLength(3);
    for (const m of importedMedia) {
      expect(m.uploadStatus).toBe("pending");
      expect(m.driveFileId).toBeNull();
      expect(m.driveUrl).toBeNull();
      expect(await getCachedMediaBlob(m.id)).not.toBeNull();
    }
  });

  it("rejects oversize archives/files, zip bombs before inflating, HTML/SVG media, and bad URL schemes", async () => {
    const baseManifest = {
      metadata: {
        format: "panga-template",
        version: "1.0",
        exportedAt: new Date().toISOString(),
        appName: "Panga",
      },
      workspace: { name: "Safety Test" },
      data: {
        taskListFolders: [],
        taskLists: [],
        tasks: [],
        lists: [],
        listItems: [],
        linkFolders: [],
        links: [],
        noteFolders: [],
        notes: [],
      },
      reminders: [],
      reminderFolders: [],
      mediaItems: [],
    };

    // 1. Disallowed URL scheme (javascript:)
    const badLinkManifest = {
      ...baseManifest,
      data: {
        ...baseManifest.data,
        links: [{ id: "l1", folderId: null, title: "Bad", url: "javascript:alert(1)", tags: [], order: 0 }],
      },
    };
    const badLinkZip = zipSync({ "manifest.json": strToU8(JSON.stringify(badLinkManifest)) });
    await expect(inspectTemplateZip(badLinkZip)).rejects.toThrow("Disallowed link URL scheme");

    // 2. HTML disguised in template media
    const htmlMediaManifest = {
      ...baseManifest,
      mediaItems: [
        {
          id: "m1",
          title: "Fake txt",
          fileName: "payload.txt",
          mimeType: "text/plain",
          kind: "text",
          size: 27,
          tags: [],
          archivePath: "media/m1",
        },
      ],
    };
    const htmlZip = zipSync({
      "manifest.json": strToU8(JSON.stringify(htmlMediaManifest)),
      "media/m1": strToU8("<!DOCTYPE html><script>1</script>"),
    });
    await expect(inspectTemplateZip(htmlZip)).rejects.toThrow("HTML and SVG");

    // 3. SVG media rejected
    const svgMediaManifest = {
      ...baseManifest,
      mediaItems: [
        {
          id: "m2",
          title: "Logo",
          fileName: "logo.svg",
          mimeType: "image/svg+xml",
          kind: "image",
          size: 12,
          tags: [],
          archivePath: "media/m2",
        },
      ],
    };
    const svgZip = zipSync({
      "manifest.json": strToU8(JSON.stringify(svgMediaManifest)),
      "media/m2": strToU8("<svg></svg>"),
    });
    await expect(inspectTemplateZip(svgZip)).rejects.toThrow("HTML and SVG");

    // 4. Oversize compressed archive (> 10 MB) rejected before unzipping
    const oversizedRaw = new Uint8Array(MAX_TEMPLATE_TOTAL_BYTES + 10);
    await expect(inspectTemplateZip(oversizedRaw)).rejects.toThrow("10 MB");

    // 5. Highly-compressible > 5 MB single media entry caught by pre-unzip header size check
    const bigZeroes = new Uint8Array(MAX_TEMPLATE_FILE_BYTES + 256);
    const bigMediaManifest = {
      ...baseManifest,
      mediaItems: [
        {
          id: "m3",
          title: "Huge",
          fileName: "huge.txt",
          mimeType: "text/plain",
          kind: "text",
          size: bigZeroes.byteLength,
          tags: [],
          archivePath: "media/m3",
        },
      ],
    };
    const bigZip = zipSync({
      "manifest.json": strToU8(JSON.stringify(bigMediaManifest)),
      "media/m3": bigZeroes,
    });
    expect(bigZip.byteLength).toBeLessThan(100_000);
    await expect(inspectTemplateZip(bigZip)).rejects.toThrow("5 MB");
  });

  it("keeps legacy .panga-workspace.json imports working alongside templates", async () => {
    const jsonBundle = {
      metadata: {
        format: "panga-workspace",
        version: "1.0",
        exportedAt: new Date().toISOString(),
        appName: "Panga",
      },
      workspace: { name: "Legacy Bundle" },
      data: {
        notes: [
          {
            id: "legacy_n1",
            folderId: null,
            title: "Legacy Note",
            body: "Still imports",
            tags: [],
            createdAt: 1,
            updatedAt: 1,
            syncStatus: "pending",
          },
        ],
      },
    };
    const created = await importWorkspaceBundle(JSON.stringify(jsonBundle));
    expect(created.name).toBe("Legacy Bundle");
    expect((await db.notes.toArray()).map((n) => n.title)).toContain("Legacy Note");
  });

  it("renders Share as template preview with media checkboxes, size total, personal details warning, and reminder start-date import dialog", async () => {
    const ws = await createWorkspace("UI Template");
    await switchWorkspace(ws.id);
    await createNote({ folderId: null, title: "Checklist Note", body: "Hello" });
    await createMediaFromFile(new File([new Uint8Array([1, 2, 3, 4, 5, 6])], "photo.png", { type: "image/png" }));

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <>
          <WorkspaceSwitcher onChanged={() => {}} />
          <ToastContainer />
          <ConfirmDialogHost />
        </>
      );
    });
    await settle();

    // Open workspace menu -> Actions for UI Template -> Share as template
    const trigger = host.querySelector("button.workspace-trigger") as HTMLButtonElement;
    await act(async () => trigger.click());
    await settle();

    const actionsBtn = host.querySelector('button[aria-label="Actions for UI Template"]') as HTMLButtonElement;
    await act(async () => actionsBtn.click());
    await settle();

    const tplBtn = host.querySelector('button[aria-label="Share UI Template as template"]') as HTMLButtonElement;
    expect(tplBtn).not.toBeNull();
    await act(async () => tplBtn.click());
    await settle(80);

    const dialog = host.querySelector('[role="dialog"][aria-label="Share UI Template as template"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Check for personal details before sharing");
    expect(dialog.textContent).toContain("Media size total: 0 B / 10 MB");

    const mediaCheck = dialog.querySelector('input[aria-label="Include media photo.png"]') as HTMLInputElement;
    expect(mediaCheck).not.toBeNull();
    expect(mediaCheck.checked).toBe(false);
    await act(async () => mediaCheck.click());
    await settle();
    expect(dialog.textContent).toContain("Media size total: 6 B / 10 MB");
  });
});

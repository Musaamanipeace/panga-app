import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetGuestSession } from "../../auth/session";
import { createLink } from "../links";
import { createNote } from "../notes";
import { createReminder } from "../reminders";
import { addClip } from "../clips";
import { saveVocabWord } from "../pangaApps";
import {
  buildHomeReferenceRoute,
  extractExplicitHypertextSegments,
  extractReferenceSegments,
  loadReferenceIndex,
  navigateToReference,
  resolveReferenceTargetFromIndex,
} from "../referenceRoutes";
import {
  extractCurrentRouteToClipboard,
  extractTargetFromDomElement,
  publishRouteReference,
  resetRouteReferenceRegistryForTests,
  resolveRouteReferenceFromLocation,
  resolveTargetFromDomElement,
} from "../routeLinkExtractor";
import { APP_TAB_ROUTES } from "../appRoutes";
import { createTaskList } from "../taskLists";
import { createTask } from "../tasks";
import { createWorkspace, getActiveWorkspaceId, switchWorkspace } from "../workspaces";
import { DEFAULT_WORKSPACE_ID } from "../workspaceState";

describe("referenceRoutes canonical deep-link resolver & mention matcher", () => {
  beforeEach(async () => {
    localStorage.clear();
    resetRouteReferenceRegistryForTests();
    await resetGuestSession();
  });

  afterEach(async () => {
    resetRouteReferenceRegistryForTests();
    vi.restoreAllMocks();
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
  });

  it("builds canonical routes for Reminders view presets, tasks, notes, links, lists, and media", () => {
    expect(buildHomeReferenceRoute({ targetTab: "Home" })).toBe("/home?tab=Home");
    expect(buildHomeReferenceRoute({ targetTab: "Reminders", view: "today" })).toBe(
      "/home?tab=TaskFlow&view=today"
    );
    expect(buildHomeReferenceRoute({ targetTab: "Reminders", view: "overdue" })).toBe(
      "/home?tab=TaskFlow&view=overdue"
    );
    expect(
      buildHomeReferenceRoute({
        targetTab: "Task lists",
        listId: "l1",
        taskId: "t1",
      })
    ).toBe("/home?tab=TaskFlow&task=t1");
    expect(
      buildHomeReferenceRoute({
        itemType: "note",
        itemId: "n1",
        folderId: "nf1",
      })
    ).toBe("/home?tab=Notes&folder=nf1&note=n1");
    expect(
      buildHomeReferenceRoute({
        itemType: "link",
        itemId: "lk1",
        folderId: "lf1",
      })
    ).toBe("/home?tab=Links&folder=lf1&link=lk1");
    expect(
      buildHomeReferenceRoute({
        itemType: "list",
        itemId: "sl1",
      })
    ).toBe("/home?tab=Lists&list=sl1");
    expect(
      buildHomeReferenceRoute({
        itemType: "media",
        itemId: "m1",
      })
    ).toBe("/home?tab=Media&media=m1");
  });

  it("indexes cross-workspace items, resolves exact IDs or phrase hints, and handles deleted items gracefully", async () => {
    const devWs = await createWorkspace("DevWork");
    const devList = await createTaskList({ title: "Sprint Board" });
    const devTask = await createTask({ listId: devList.id, title: "Deploy billing webhook" });
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    const mainNote = await createNote({ folderId: null, title: "Quarterly roadmap", body: "Key milestones" });
    const overdueRem = await createReminder({
      message: "Submit tax receipts",
      triggerAt: Date.now() - 2 * 86_400_000,
      timed: false,
      linkedEntityType: null,
      linkedEntityId: null,
    });

    const index = await loadReferenceIndex();

    // 1. Explicit ID resolution selects exact workspace, parent list, and task ID.
    const explicitTask = resolveReferenceTargetFromIndex(index, {
      itemType: "task",
      itemId: devTask.id,
      text: "Deploy billing webhook",
    });
    expect(explicitTask.workspaceId).toBe(devWs.id);
    expect(explicitTask.listId).toBe(devList.id);
    expect(explicitTask.taskId).toBe(devTask.id);

    // 2. Fallback prose resolution matches task across workspace without itemId.
    const matchedFromProse = resolveReferenceTargetFromIndex(index, {
      workspaceName: "DevWork",
      text: "Finish Deploy billing webhook today",
    });
    expect(matchedFromProse.workspaceId).toBe(devWs.id);
    expect(matchedFromProse.taskId).toBe(devTask.id);
    expect(matchedFromProse.listId).toBe(devList.id);

    // 3. Stale/deleted item ID reports missingItemLabel while preserving fallback route.
    const deleted = resolveReferenceTargetFromIndex(index, {
      workspaceId: devWs.id,
      targetTab: "Notes",
      itemType: "note",
      itemId: "deleted-note-id",
      text: "Old vanished note",
    });
    expect(deleted.missingItemLabel).toBe("Old vanished note");
    expect(deleted.targetTab).toBe("Notes");
    expect(deleted.workspaceId).toBe(devWs.id);

    // 4. Contextual reminder phrase selects Today / Overdue filter.
    const overdueHint = resolveReferenceTargetFromIndex(index, {
      text: "Handle your Overdue reminders right away",
    });
    expect(overdueHint.targetTab).toBe("TaskFlow");
    expect(overdueHint.view).toBe("overdue");

    // 5. Explicit reminder entity keeps reminderId + overdue view.
    const explicitRem = resolveReferenceTargetFromIndex(index, {
      itemType: "reminder",
      itemId: overdueRem.id,
    });
    expect(explicitRem.targetTab).toBe("TaskFlow");
    expect(explicitRem.view).toBe("overdue");
    expect(explicitRem.reminderId).toBe(overdueRem.id);

    // 6. Explicit note resolves to Notes + noteId.
    const explicitNote = resolveReferenceTargetFromIndex(index, {
      itemType: "note",
      itemId: mainNote.id,
    });
    expect(explicitNote.targetTab).toBe("Notes");
    expect(explicitNote.noteId).toBe(mainNote.id);
  });

  it("extracts [[ref:...]] tokens, tab phrases, and whole-word entity mentions while preferring the active workspace", async () => {
    const wsA = await createWorkspace("Alpha");
    const listA = await createTaskList({ title: "Ops" });
    const sharedTaskA = await createTask({ listId: listA.id, title: "Audit API keys" });

    const wsB = await createWorkspace("Beta");
    const listB = await createTaskList({ title: "Security" });
    const sharedTaskB = await createTask({ listId: listB.id, title: "Audit API keys" });
    const uniqueLink = await createLink({ folderId: null, title: "Design Tokens Guide", url: "https://example.com/tokens" });
    // Short stopword task should NOT become an accidental inline match.
    await createTask({ listId: listB.id, title: "note" });

    await switchWorkspace(wsA.id);
    const index = await loadReferenceIndex();

    const segments = extractReferenceSegments(
      `Check [[ref:task:${sharedTaskB.id}|Beta Audit]] or Audit API keys, review Design Tokens Guide and Overdue reminders, then keep a note.`,
      index,
      wsA.id
    );

    const refs = segments.filter((s): s is Extract<typeof s, { kind: "ref" }> => s.kind === "ref");
    expect(refs.map((r) => r.label)).toEqual([
      "Beta Audit",
      "Audit API keys",
      "Design Tokens Guide",
      "Overdue reminders",
    ]);

    // Explicit [[ref:...]] pointed to Beta's task, while unannotated mention preferred active Alpha workspace.
    expect(refs[0].target.taskId).toBe(sharedTaskB.id);
    expect(refs[0].target.workspaceId).toBe(wsB.id);
    expect(refs[1].target.taskId).toBe(sharedTaskA.id);
    expect(refs[1].target.workspaceId).toBe(wsA.id);
    expect(refs[2].target.linkId).toBe(uniqueLink.id);
    expect(refs[3].target).toEqual({ targetTab: "TaskFlow", view: "overdue" });
  });

  it("navigateToReference switches workspace before navigating and handles open_workspaces & open_thoughts events", async () => {
    const ws = await createWorkspace("ClientX");
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);

    const navigate = vi.fn();
    const before = vi.fn();

    await navigateToReference(
      {
        workspaceId: ws.id,
        targetTab: "TaskFlow",
        listId: "l1",
        taskId: "t1",
      },
      navigate,
      { onBeforeNavigate: before }
    );
    expect(getActiveWorkspaceId()).toBe(ws.id);
    expect(before).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("/home?tab=TaskFlow&task=t1");

    const openWsSpy = vi.fn();
    window.addEventListener("panga-open-workspaces", openWsSpy);
    const wsRes = await navigateToReference({ action: "open_workspaces" }, navigate);
    expect(wsRes).toBe("opened_workspaces");
    expect(openWsSpy).toHaveBeenCalledTimes(1);
    window.removeEventListener("panga-open-workspaces", openWsSpy);

    const openThoughtsSpy = vi.fn();
    window.addEventListener("panga-open-thoughts", openThoughtsSpy);
    const thRes = await navigateToReference(
      { action: "open_thoughts", workspaceId: DEFAULT_WORKSPACE_ID },
      navigate
    );
    expect(thRes).toBe("opened_thoughts");
    expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
    expect(openThoughtsSpy).toHaveBeenCalledTimes(1);
    window.removeEventListener("panga-open-thoughts", openThoughtsSpy);
  });

  it("indexes and resolves Vocabulary, Wheel Typer, tabs, Settings sections, Customize Orb, and Clipboard items", async () => {
    const vocab = await saveVocabWord({ word: "Ubiquitous", meaning: "Present everywhere" });
    await addClip("Reusable snippet", { title: "Snippet title" });
    const index = await loadReferenceIndex();

    expect(index.entities.some((e) => e.type === "tab" && e.id === "Vocabulary" && e.route === "/home?tab=Vocabulary")).toBe(true);
    expect(index.entities.some((e) => e.type === "tab" && e.id === "Wheel Typer" && e.route === "/home?tab=Wheel%20Typer")).toBe(true);
    expect(index.entities.some((e) => e.type === "app")).toBe(false);
    expect(index.entities.some((e) => e.type === "settings" && e.id === "orb" && e.route === "/settings?section=orb")).toBe(true);
    expect(index.entities.some((e) => e.type === "customize" && e.id === "orb" && e.route === "/customize")).toBe(true);
    expect(index.entities.some((e) => e.type === "tab" && e.id === "Calendar" && e.route === "/home?tab=TaskFlow&view=calendar")).toBe(true);
    expect(index.entities.some((e) => e.type === "tab" && e.id === "TrackRecordCompleted" && e.route === "/home?tab=Track%20record&view=completed")).toBe(true);
    expect(index.entities.some((e) => e.type === "vocab" && e.id === vocab.id && e.route === `/home?tab=Vocabulary&id=${encodeURIComponent(vocab.id)}`)).toBe(true);
    expect(index.entities.some((e) => e.type === "clip" && e.label === "Snippet title")).toBe(true);

    // Works synchronously even when ReferenceIndex is null
    const segs = extractExplicitHypertextSegments(
      `Open [[ref:tab:Wheel Typer|Wheel Typer]], [[ref:settings:orb|Orb settings]], [[ref:customize:orb|Customize Orb]], [[ref:tab:Clipboard|Clipboard]], [[ref:tab:TrackRecordCompleted|Completed]], and [[ref:vocab:${vocab.id}|Ubiquitous]]`,
      null
    );
    const refs = segs.filter((s): s is Extract<typeof s, { kind: "ref" }> => s.kind === "ref");
    expect(refs.map((r) => buildHomeReferenceRoute(r.target))).toEqual([
      "/home?tab=Wheel%20Typer",
      "/settings?section=orb",
      "/customize",
      "/home?tab=Clipboard",
      "/home?tab=Track%20record&view=completed",
      `/home?tab=Vocabulary&id=${encodeURIComponent(vocab.id)}`,
    ]);
  });

  it("resolves every app route & sub-view URL to a linkable descriptor and respects active route registry", async () => {
    expect(APP_TAB_ROUTES.some((r) => r.id === "RemindersUpcoming")).toBe(true);
    expect(APP_TAB_ROUTES.some((r) => r.id === "NotesFolders")).toBe(true);
    expect(APP_TAB_ROUTES.some((r) => r.id === "LinksAll")).toBe(true);
    expect(APP_TAB_ROUTES.some((r) => r.id === "TrackRecordCompleted")).toBe(true);
    expect(APP_TAB_ROUTES.some((r) => r.id === "Vocabulary")).toBe(true);
    expect(APP_TAB_ROUTES.some((r) => r.id === "Wheel Typer")).toBe(true);

    const vocab = await saveVocabWord({ word: "Serendipity", meaning: "Happy accident" });
    const list = await createTaskList({ title: "Ops Board" });
    const task = await createTask({ listId: list.id, title: "Ship telemetry check" });

    expect(await resolveRouteReferenceFromLocation("/customize", "")).toMatchObject({
      token: "[[ref:customize:orb|Customize Orb]]",
      route: "/customize",
    });
    expect(await resolveRouteReferenceFromLocation("/settings", "?section=orb")).toMatchObject({
      token: "[[ref:settings:orb|Orb Settings]]",
      route: "/settings?section=orb",
    });
    expect(await resolveRouteReferenceFromLocation("/settings", "", "#read-aloud")).toMatchObject({
      token: "[[ref:settings:read-aloud|Read aloud Settings]]",
      route: "/settings?section=read-aloud",
    });
    expect(await resolveRouteReferenceFromLocation("/home", "?tab=Vocabulary")).toMatchObject({
      token: "[[ref:tab:Vocabulary|Vocabulary]]",
      route: "/home?tab=Vocabulary",
    });
    expect(await resolveRouteReferenceFromLocation("/home", `?tab=Vocabulary&id=${vocab.id}`)).toMatchObject({
      token: `[[ref:vocab:${vocab.id}|Serendipity]]`,
      route: `/home?tab=Vocabulary&id=${encodeURIComponent(vocab.id)}`,
    });
    expect(await resolveRouteReferenceFromLocation("/apps", `?app=vocabulary&id=${vocab.id}`)).toMatchObject({
      token: `[[ref:vocab:${vocab.id}|Serendipity]]`,
    });
    expect(await resolveRouteReferenceFromLocation("/home", "?tab=Home")).toMatchObject({
      token: "[[ref:tab:Home|Home]]",
    });
    expect(await resolveRouteReferenceFromLocation("/home", "?tab=TaskFlow&view=upcoming")).toMatchObject({
      token: "[[ref:tab:RemindersUpcoming|Reminders · Upcoming]]",
    });
    expect(await resolveRouteReferenceFromLocation("/home", "?tab=Notes&view=folders")).toMatchObject({
      token: "[[ref:tab:NotesFolders|Notes · Folders]]",
    });
    expect(await resolveRouteReferenceFromLocation("/home", "?tab=Track%20record&view=completed")).toMatchObject({
      token: "[[ref:tab:TrackRecordCompleted|Track record · Completed]]",
    });
    expect(await resolveRouteReferenceFromLocation("/home", `?tab=TaskFlow&task=${task.id}`)).toMatchObject({
      token: `[[ref:task:${task.id}|Ship telemetry check]]`,
    });

    // Active sub-view publisher overrides URL fallback when higher priority is published
    publishRouteReference(
      "test:subview",
      {
        token: "[[ref:tab:Calendar|Calendar]]",
        label: "Calendar",
        route: "/home?tab=TaskFlow&view=calendar",
      },
      2
    );
    const extracted = await extractCurrentRouteToClipboard("/home", "?tab=TaskFlow");
    expect(extracted?.token).toBe("[[ref:tab:Calendar|Calendar]]");
  });

  it("resolves DOM targets for screen link extraction across tokens, routes, external links, and controls", async () => {
    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <div data-extract-token="[[ref:note:n99|Sprint Spec]]" data-extract-label="Sprint Spec" data-extract-route="/home?tab=Notes&note=n99">
        <span class="child">Sprint Spec</span>
      </div>
      <button type="button" data-extract-route="/settings?section=voice" data-extract-label="Voice">Voice</button>
      <a href="https://panga.app/docs" data-extract-label="Panga Docs"><span>Docs</span></a>
      <a href="/apps?app=vocabulary">Vocabulary App</a>
      <div data-extract-control="true"><button type="button">Cancel</button></div>
    `;
    document.body.appendChild(wrap);

    try {
      const tokenChild = wrap.querySelector(".child")!;
      expect(resolveTargetFromDomElement(tokenChild)).toMatchObject({
        kind: "token",
        token: "[[ref:note:n99|Sprint Spec]]",
        label: "Sprint Spec",
      });

      const routeBtn = wrap.querySelector("button[data-extract-route]")!;
      expect(resolveTargetFromDomElement(routeBtn)).toMatchObject({
        kind: "route",
        route: "/settings?section=voice",
      });

      const extSpan = wrap.querySelector('a[href^="https://"] span')!;
      expect(resolveTargetFromDomElement(extSpan)).toMatchObject({
        kind: "url",
        url: "https://panga.app/docs",
        label: "Panga Docs",
      });

      const intAnchor = wrap.querySelector('a[href="/apps?app=vocabulary"]')!;
      expect(resolveTargetFromDomElement(intAnchor)).toMatchObject({
        kind: "route",
        route: "/apps?app=vocabulary",
      });

      const controlBtn = wrap.querySelector('[data-extract-control="true"] button')!;
      expect(resolveTargetFromDomElement(controlBtn)).toBeNull();

      const extractedUrl = await extractTargetFromDomElement(extSpan);
      expect(extractedUrl).toMatchObject({
        token: "[Panga Docs](https://panga.app/docs)",
        label: "Panga Docs",
      });

      const extractedIntRoute = await extractTargetFromDomElement(intAnchor);
      expect(extractedIntRoute).toMatchObject({
        token: "[[ref:tab:Vocabulary|Vocabulary]]",
        label: "Vocabulary",
      });
    } finally {
      wrap.remove();
    }
  });
});

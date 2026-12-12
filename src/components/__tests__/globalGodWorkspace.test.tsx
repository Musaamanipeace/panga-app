import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { resetGuestSession } from "../../auth/session";
import { addClip, listClips } from "../../data/clips";
import { stopDailyInsightsScheduler } from "../../data/dailyInsights";
import { ensureSeedData, runInWorkspaceDb } from "../../data/db";
import { createLink, listAllLinks } from "../../data/links";
import { createMediaFromFile } from "../../data/media";
import { createNote, listAllNotes } from "../../data/notes";
import { createReminder } from "../../data/reminders";
import { createTaskList } from "../../data/taskLists";
import { createTask, listAllTasks } from "../../data/tasks";
import { addThought } from "../../data/thoughts";
import { moveItemToWorkspace } from "../../data/workspaceMove";
import { createSavedList } from "../../data/lists";
import { archiveWorkspace, createWorkspace, switchWorkspace } from "../../data/workspaces";
import { DEFAULT_WORKSPACE_ID, getActiveWorkspaceId } from "../../data/workspaceState";
import PangaHome from "../../pages/PangaHome";
import ThoughtTrain from "../ThoughtTrain";
import WorkspaceSwitcher from "../WorkspaceSwitcher";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
let latestLocation = "";
let testNavigate: ((to: string) => void) | null = null;

function LocationTracker() {
  const loc = useLocation();
  const nav = useNavigate();
  latestLocation = `${loc.pathname}${loc.search}`;
  testNavigate = nav;
  return null;
}

async function mountHome(initialUrl: string) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[initialUrl]}>
        <LocationTracker />
        <Routes>
          <Route path="/home" element={<PangaHome />} />
          <Route path="/settings" element={<div>Settings Page</div>} />
        </Routes>
      </MemoryRouter>
    );
  });
}

beforeEach(async () => {
  localStorage.clear();
  stopDailyInsightsScheduler();
  await resetGuestSession();
  await ensureSeedData();
  latestLocation = "";
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  stopDailyInsightsScheduler();
  vi.restoreAllMocks();
});

async function seedCrossWorkspaceWorld() {
  // Main (Global) items
  const mainList = await createTaskList({ title: "Main Ops" });
  await createTask({ listId: mainList.id, title: "Main audit task" });
  await createNote({ folderId: null, title: "Main summary note", body: "Main body" });
  await createLink({ folderId: null, url: "https://main.example.com", title: "Main Link" });
  await addClip("Main snippet");
  await createMediaFromFile(
    {
      blob: new Blob(["# Main guide"], { type: "text/markdown" }),
      name: "main-guide.md",
      type: "text/markdown",
    },
    { title: "main-guide.md" }
  );

  // Child 1: Client Alpha
  const alphaWs = await createWorkspace("Client Alpha");
  const alphaList = await createTaskList({ title: "Alpha Sprint" });
  const alphaTask = await createTask({ listId: alphaList.id, title: "Ship Alpha milestone" });
  const alphaNote = await createNote({ folderId: null, title: "Alpha kickoff note", body: "Alpha initial body" });
  const alphaLink = await createLink({ folderId: null, url: "https://alpha.example.com", title: "Alpha Portal" });
  await addClip("Alpha clipboard token");
  const alphaClip = (await listClips())[0]!;
  await createMediaFromFile(
    {
      blob: new Blob(["Alpha specification"], { type: "text/plain" }),
      name: "alpha-spec.txt",
      type: "text/plain",
    },
    { title: "alpha-spec.txt" }
  );

  // Child 2: Studio Beta
  const betaWs = await createWorkspace("Studio Beta");
  const betaList = await createTaskList({ title: "Beta Release" });
  await createTask({ listId: betaList.id, title: "Review Beta mocks" });
  await createNote({ folderId: null, title: "Beta storyboard", body: "Beta body" });

  // Archived workspace: must be excluded from Daily insights totals and God workspace views
  const archivedWs = await createWorkspace("Old Archive");
  const archivedList = await createTaskList({ title: "Archive List" });
  await createTask({ listId: archivedList.id, title: "Hidden archived task" });
  await createNote({ folderId: null, title: "Hidden archived note", body: "Should not appear" });
  await archiveWorkspace(archivedWs.id);

  // Account reminders: one from 2 days ago (overdue), one due shortly today
  const nowMs = Date.now();
  await createReminder({
    message: "Overdue renewal check",
    triggerAt: nowMs - 2 * 24 * 3600_000,
    workspaceId: alphaWs.id,
    linkedEntityType: null,
    linkedEntityId: null,
  });
  await createReminder({
    message: "Evening sync reminder",
    triggerAt: nowMs + 10 * 60_000,
    workspaceId: betaWs.id,
    linkedEntityType: null,
    linkedEntityId: null,
  });

  // Start user inside Child 1 (Client Alpha) to verify click-through switches into Main (Global)
  await switchWorkspace(alphaWs.id);

  return { alphaWs, alphaTask, alphaNote, alphaLink, alphaClip, betaWs };
}

describe("Main (Global) God Workspace & Daily Insights Navigation", () => {
  it("clicks Open tasks in Daily insights from a child workspace -> switches to Main, aggregates all active workspaces, and toggles child task", async () => {
    const { alphaWs, alphaTask } = await seedCrossWorkspaceWorld();
    expect(getActiveWorkspaceId()).toBe(alphaWs.id);

    await mountHome("/home?tab=Daily%20insights");

    await vi.waitFor(() => {
      expect(host.textContent).toContain("Open tasks3");
      expect(host.textContent).toContain("Workspaces3");
      expect(host.textContent).toContain("Notes3");
      expect(host.textContent).toContain("Links2");
      expect(host.textContent).toContain("Clipboard2");
      expect(host.textContent).toContain("Media2");
    });

    const openTasksBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Open tasks")
    );
    expect(openTasksBtn).toBeDefined();

    await act(async () => {
      openTasksBtn!.click();
    });

    await vi.waitFor(() => {
      expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
      expect(latestLocation).toContain("/home");
      expect(latestLocation).toContain("view=all");
      expect(host.querySelector(".sk-page-title")?.textContent).toBe("Tasks");
      expect(host.textContent).toContain("Main audit task");
      expect(host.textContent).toContain("Ship Alpha milestone");
      expect(host.textContent).toContain("Review Beta mocks");
    });
    expect(host.textContent).not.toContain("Hidden archived task");

    // Toggle the Client Alpha task directly from Main's God view
    const shipTaskCard = [...host.querySelectorAll(".sk-card")].find((li) =>
      li.textContent?.includes("Ship Alpha milestone")
    );
    expect(shipTaskCard).toBeDefined();
    const checkbox = shipTaskCard!.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => {
      checkbox.click();
    });

    await vi.waitFor(async () => {
      const updated = await runInWorkspaceDb(alphaWs.id, (conn) => conn.tasks.get(alphaTask.id));
      expect(updated?.completed).toBe(true);
    });
    expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
    // Main's own task list DB must remain untouched
    const mainTasks = await listAllTasks();
    expect(mainTasks.map((t) => t.title)).toEqual(["Main audit task"]);
  });

  it("clicks Notes, Links, Clipboard, Media, and Reminders metrics from Daily insights into categorized Main God views and saves edits to owning workspace", async () => {
    const { alphaWs, alphaNote, alphaLink, alphaClip } = await seedCrossWorkspaceWorld();
    expect(getActiveWorkspaceId()).toBe(alphaWs.id);

    await mountHome("/home?tab=Daily%20insights");
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Notes3");
    });

    // 1. Click Notes -> Main (Global), browse=1, categorized by workspace, edit Client Alpha note
    const notesStat = [...host.querySelectorAll("button.insights-stat-link")].find((b) =>
      b.textContent?.includes("Notes")
    ) as HTMLButtonElement;
    await act(async () => notesStat.click());

    await vi.waitFor(() => {
      expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
      expect(latestLocation).toContain("browse=1");
      expect(host.textContent).toContain("Alpha kickoff note");
      expect(host.textContent).toContain("Beta storyboard");
      expect(host.textContent).toContain("Main summary note");
    });
    expect(host.textContent).not.toContain("Hidden archived note");

    const alphaNoteCard = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((el) =>
      el.textContent?.includes("Alpha kickoff note")
    ) as HTMLButtonElement;
    await act(async () => alphaNoteCard.click());

    await vi.waitFor(() => {
      expect(host.querySelector('input[aria-label="Note title"]')).not.toBeNull();
    });
    const titleInput = host.querySelector('input[aria-label="Note title"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(titleInput, "Alpha kickoff note UPDATED");
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveBtn = host.querySelector("button.notes-save") as HTMLButtonElement;
    expect(saveBtn).not.toBeNull();
    await act(async () => saveBtn.click());

    await vi.waitFor(async () => {
      const stored = await runInWorkspaceDb(alphaWs.id, (conn) => conn.notes.get(alphaNote.id));
      expect(stored?.title).toBe("Alpha kickoff note UPDATED");
    });
    const mainNotes = await listAllNotes();
    expect(mainNotes.map((n) => n.title)).toEqual(["Main summary note"]);

    // 2. Navigate to Daily insights and click Links -> categorized Links view & mutate child link
    await switchWorkspace(alphaWs.id);
    await act(async () => testNavigate!("/home?tab=Daily%20insights"));
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Links2");
    });

    const linksStat = [...host.querySelectorAll("button.insights-stat-link")].find((b) =>
      b.textContent?.includes("Links")
    ) as HTMLButtonElement;
    await act(async () => linksStat.click());

    await vi.waitFor(() => {
      expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
      expect(host.textContent).toContain("Main Link");
      expect(host.textContent).toContain("Alpha Portal");
      expect(host.textContent).toContain("Client Alpha");
    });

    const alphaLinkCardBtn = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((c) =>
      c.textContent?.includes("Alpha Portal")
    ) as HTMLButtonElement;
    expect(alphaLinkCardBtn).toBeDefined();
    const editLinkBtn = alphaLinkCardBtn
      .closest(".sk-card")!
      .querySelector('button[title="Edit"]') as HTMLButtonElement;
    expect(editLinkBtn).toBeDefined();
    await act(async () => editLinkBtn.click());

    const linkTitleInput = document.body.querySelector("#link-title") as HTMLInputElement;
    expect(linkTitleInput).not.toBeNull();
    await act(async () => {
      setter.call(linkTitleInput, "Alpha Portal v2");
      linkTitleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveLinkBtn = [...document.body.querySelectorAll('.sk-bottom-panel button')].find(
      (b) => b.textContent?.trim() === "Save changes"
    ) as HTMLButtonElement;
    expect(saveLinkBtn).toBeDefined();
    await act(async () => saveLinkBtn.click());

    await vi.waitFor(async () => {
      const updatedLink = await runInWorkspaceDb(alphaWs.id, (conn) => conn.links.get(alphaLink.id));
      expect(updatedLink?.title).toBe("Alpha Portal v2");
    });
    const mainLinks = await listAllLinks();
    expect(mainLinks.map((l) => l.title)).toEqual(["Main Link"]);

    // 3. Daily insights -> Clipboard -> categorized by workspace & delete child clip
    await act(async () => testNavigate!("/home?tab=Daily%20insights"));
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Clipboard2");
    });
    const clipStat = [...host.querySelectorAll("button.insights-stat-link")].find((b) =>
      b.textContent?.includes("Clipboard")
    ) as HTMLButtonElement;
    await act(async () => clipStat.click());

    await vi.waitFor(() => {
      expect(host.textContent).toContain("Main snippet");
      expect(host.textContent).toContain("Alpha clipboard token");
    });
    const alphaClipBtn = [...host.querySelectorAll(".sk-card button.sk-card-body")].find((el) =>
      el.textContent?.includes("Alpha clipboard token")
    ) as HTMLButtonElement;
    expect(alphaClipBtn).toBeDefined();
    await act(async () => alphaClipBtn.click());
    const delClipBtn = [...document.body.querySelectorAll('[role="menu"] button')].find(
      (b) => b.textContent?.trim() === "Delete"
    ) as HTMLButtonElement;
    await act(async () => delClipBtn.click());

    await vi.waitFor(async () => {
      const stillThere = await runInWorkspaceDb(alphaWs.id, (conn) => conn.resources.get(alphaClip.id));
      expect(stillThere).toBeUndefined();
    });
    const mainClips = await listClips();
    expect(mainClips).toHaveLength(1);

    // 4. Daily insights -> Media -> categorized across Main & Client Alpha
    await act(async () => testNavigate!("/home?tab=Daily%20insights"));
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Media2");
    });
    const mediaStat = [...host.querySelectorAll("button.insights-stat-link")].find((b) =>
      b.textContent?.includes("Media")
    ) as HTMLButtonElement;
    await act(async () => mediaStat.click());

    await vi.waitFor(() => {
      expect(host.textContent).toContain("main-guide.md");
      expect(host.textContent).toContain("alpha-spec.txt");
    });

    // 5. Daily insights from Client Alpha -> Overdue reminders -> switches to Main + Overdue view
    await switchWorkspace(alphaWs.id);
    await act(async () => testNavigate!("/home?tab=Daily%20insights"));
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Overdue reminders1");
    });
    const overdueStat = [...host.querySelectorAll("button.insights-stat-link")].find((b) =>
      b.textContent?.includes("Overdue reminders")
    ) as HTMLButtonElement;
    await act(async () => overdueStat.click());

    await vi.waitFor(() => {
      expect(getActiveWorkspaceId()).toBe(DEFAULT_WORKSPACE_ID);
      expect(latestLocation).toContain("tab=TaskFlow");
      expect(latestLocation).toContain("view=overdue");
      expect(host.textContent).toContain("Overdue renewal check");
    });
  });

  it("blocks duplicate sibling workspace names, allows same name under different parents, and collapses parent subtrees in WorkspaceSwitcher", async () => {
    const work = await createWorkspace("Work");
    const home = await createWorkspace("Home");
    await createWorkspace("Notes", { parentWorkspaceId: work.id });
    await createWorkspace("Notes", { parentWorkspaceId: home.id });

    // Duplicate under same parent or top-level must reject
    await expect(createWorkspace("Work")).rejects.toThrow(/already exists/i);
    await expect(createWorkspace("notes", { parentWorkspaceId: work.id })).rejects.toThrow(/already exists/i);

    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<WorkspaceSwitcher onChanged={() => {}} />);
    });

    const trigger = host.querySelector<HTMLButtonElement>("button.workspace-trigger")!;
    await act(async () => trigger.click());

    expect(host.textContent).toContain("Work");
    expect(host.textContent).toContain("Notes");

    const collapseWorkBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Collapse subworkspaces of Work"]');
    expect(collapseWorkBtn).not.toBeNull();
    await act(async () => collapseWorkBtn!.click());

    // Work's child "Notes" is hidden while Work shows +1 collapsed count; Home's "Notes" stays visible
    expect(host.querySelector('button[aria-label="Expand subworkspaces of Work"]')).not.toBeNull();
    expect(host.textContent).toContain("+1");
  });

  it("aggregates all active workspaces thoughts in Main ThoughtTrain, opens Expand full editor on create, and inserts/clicks hypertext links in Notes Preview", async () => {
    await switchWorkspace(DEFAULT_WORKSPACE_ID);
    await addThought("Global main thought");
    const alphaWs = await createWorkspace("Client Alpha");
    await switchWorkspace(alphaWs.id);
    await addThought("Alpha isolated thought");
    const alphaList = await createSavedList({ title: "Release Checklist" });
    await switchWorkspace(DEFAULT_WORKSPACE_ID);

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Notes"]}>
          <LocationTracker />
          <Routes>
            <Route path="/home" element={<PangaHome />} />
          </Routes>
          <ThoughtTrain open={true} onClose={() => {}} />
        </MemoryRouter>
      );
    });

    // Main Thought train shows both Main & Client Alpha thoughts with workspace badge
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Global main thought");
      expect(host.textContent).toContain("Alpha isolated thought");
      expect(host.textContent).toContain("Client Alpha");
    });

    // Click Expand button next to Add -> opens full-screen Thought editor in create mode
    const draftBox = host.querySelector<HTMLTextAreaElement>('textarea[placeholder="What just crossed your mind?"]')!;
    const taSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      taSetter.call(draftBox, "Draft before expand");
      draftBox.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const expandBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Expand thought editor"]')!;
    expect(expandBtn).not.toBeNull();
    await act(async () => expandBtn.click());

    const fullEditor = document.body.querySelector('[aria-label="New thought"] textarea') as HTMLTextAreaElement | null;
    expect(fullEditor).not.toBeNull();
    expect(fullEditor!.value).toContain("Draft before expand");

    // Open Notes composer via + button, insert hypertext link token, and verify clickable Preview navigation
    await act(async () => document.body.querySelector<HTMLButtonElement>('button[aria-label="Add note"]')!.click());
    await act(async () => {
      Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
        .find((b) => b.textContent?.trim() === "New note")
        ?.click();
    });
    const noteBody = host.querySelector<HTMLTextAreaElement>(".notes-body-input")!;
    await act(async () => {
      taSetter.call(noteBody, `Review [[ref:list:${alphaList.id}|release checklist]] soon`);
      noteBody.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const previewTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (b) => b.textContent?.trim() === "Preview"
    )!;
    expect(previewTab).toBeDefined();
    await act(async () => previewTab.click());

    const previewLink = await vi.waitFor(() => {
      const btn = [...host.querySelectorAll<HTMLButtonElement>(".ref-inline-link")].find(
        (b) => b.textContent?.trim() === "release checklist"
      );
      expect(btn).toBeDefined();
      return btn!;
    });
    await act(async () => previewLink.click());

    await vi.waitFor(() => {
      expect(getActiveWorkspaceId()).toBe(alphaWs.id);
      expect(latestLocation).toContain("tab=Lists");
      expect(latestLocation).not.toContain("view=lists");
      expect(latestLocation).toContain(`list=${alphaList.id}`);
    });

    // Verify cross-workspace move of saved list works cleanly
    const movedBack = await moveItemToWorkspace({
      kind: "list",
      id: alphaList.id,
      targetWorkspaceId: DEFAULT_WORKSPACE_ID,
      sourceWorkspaceId: alphaWs.id,
    });
    expect(movedBack).toBe(true);
  });
});

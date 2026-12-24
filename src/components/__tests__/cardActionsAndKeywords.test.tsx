// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CardActionsBar, { parseLinesForList } from "../CardActionsBar";
import {
  dictionaryLookupRoute,
  findKeywordMatch,
  openDictionaryFromCard,
  renderTextWithKeywords,
} from "../../utils/keywordLinks";
import { db, toggleTaskCompletionInWorkspace } from "../../data/db";
import { listSavedLists, listItemsForList } from "../../data/lists";
import { listAllNotes } from "../../data/notes";
import { createTask, getTask, listRootTasks, toggleTaskCompleted, updateTask } from "../../data/tasks";
import { OFFLINE_LEXICON } from "../../data/pangaAppsLexicon";
import { setAIApiKey, setAIProvider } from "../../data/settings";
import { getActiveWorkspaceId } from "../../data/workspaceState";
import * as aiChat from "../../ai/chat";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

function mount(node: ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root?.render(node);
  });
}

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function clickButtonByText(textOrRe: string | RegExp, scope: ParentNode = document.body): HTMLElement {
  const btns = [...scope.querySelectorAll<HTMLButtonElement>("button")];
  const found = btns.find((b) => {
    const label = `${b.getAttribute("aria-label") ?? ""} ${b.textContent ?? ""}`.trim();
    return typeof textOrRe === "string" ? label.includes(textOrRe) : textOrRe.test(label);
  });
  if (!found) {
    throw new Error(`Button not found for ${String(textOrRe)}`);
  }
  act(() => {
    found.click();
  });
  return found;
}

function pickSampleLexiconWord(): string {
  const hit = OFFLINE_LEXICON.find((e) => e.word.length >= 6 && findKeywordMatch(e.word) !== null);
  return hit ? hit.word : "resilient";
}

beforeEach(async () => {
  await db.open();
  await db.tasks.clear();
  await db.lists.clear();
  await db.listItems.clear();
  await db.notes.clear();
  await setAIApiKey("gemini", "");
  await setAIApiKey("openai", "");
  await setAIApiKey("groq", "");
  await setAIApiKey("openrouter", "");
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("parseLinesForList", () => {
  it("strips markdown bullets, checkboxes, numbers, and blank lines", () => {
    const raw = `
      # Groceries
      - Milk
      * Bread
      • Eggs
      [ ] Butter
      [x] Coffee
      1. Apples
      2) Bananas
    `;
    expect(parseLinesForList(raw)).toEqual([
      "Groceries",
      "Milk",
      "Bread",
      "Eggs",
      "Butter",
      "Coffee",
      "Apples",
      "Bananas",
    ]);
  });
});

describe("keywordLinks", () => {
  it("highlights offline dictionary keywords and skips short/stop words", () => {
    const sample = pickSampleLexiconWord();
    expect(findKeywordMatch("the")).toBeNull();
    expect(findKeywordMatch("that")).toBeNull();
    expect(findKeywordMatch("to")).toBeNull();
    expect(findKeywordMatch(sample)?.word.toLowerCase()).toBe(sample.toLowerCase());

    const onOpen = vi.fn();
    mount(<div>{renderTextWithKeywords(`That idea feels ${sample} today.`, onOpen)}</div>);
    clickButtonByText(new RegExp(`Look up ${sample}`, "i"));
    expect(onOpen).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^${sample}$`, "i")));
  });

  it("stamps returnRoute onto history before navigating to Dictionary lookup", () => {
    const navigate = vi.fn();
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    openDictionaryFromCard("clarity", navigate, "/home?tab=Notes&note=n-42");
    expect(replaceSpy).toHaveBeenCalledWith(window.history.state, "", "/home?tab=Notes&note=n-42");
    expect(navigate).toHaveBeenCalledWith(dictionaryLookupRoute("clarity"));
    expect(dictionaryLookupRoute("clarity")).toBe("/home?tab=Vocabulary&lookup=clarity");
  });
});

describe("CardActionsBar", () => {
  it("renders visible Copy, Edit, and Make buttons consistently across note, clip, and thought", () => {
    for (const sourceKind of ["note", "clip", "thought"] as const) {
      const onEdit = vi.fn();
      mount(
        <MemoryRouter>
          <CardActionsBar
            text={"First line\nSecond line"}
            sourceKind={sourceKind}
            onEdit={onEdit}
          />
        </MemoryRouter>
      );
      expect(host?.querySelector(`button[aria-label="Copy ${sourceKind}"]`)).toBeTruthy();
      const editBtn = host?.querySelector<HTMLButtonElement>(`button[aria-label="Edit ${sourceKind}"]`);
      expect(editBtn).toBeTruthy();
      act(() => {
        editBtn?.click();
      });
      expect(onEdit).toHaveBeenCalledTimes(1);
      expect(host?.querySelector(`button[aria-label="Make from ${sourceKind}"]`)).toBeTruthy();
      act(() => {
        root?.unmount();
      });
      root = null;
      host?.remove();
      host = null;
    }
  });

  it("Make -> List previews lines, saves list + items, and leaves the original untouched", async () => {
    const originalText = "- Buy milk\n- Pack charger\n- Send invoice";
    mount(
      <MemoryRouter>
        <CardActionsBar
          text={originalText}
          title="Trip prep"
          sourceKind="note"
          onEdit={() => {}}
        />
      </MemoryRouter>
    );

    clickButtonByText(/Make from/i);
    await settle();
    clickButtonByText(/^List$/);
    await settle();

    expect(document.querySelector('[data-testid="make-list-dialog"]')).toBeTruthy();
    const item1 = document.querySelector<HTMLInputElement>('input[aria-label="List item 1"]');
    const item2 = document.querySelector<HTMLInputElement>('input[aria-label="List item 2"]');
    expect(item1?.value).toBe("Buy milk");
    expect(item2?.value).toBe("Pack charger");

    clickButtonByText("Create list (3)");
    await settle(120);

    const lists = await listSavedLists();
    expect(lists).toHaveLength(1);
    expect(lists[0].title).toBe("Trip prep");
    const items = await listItemsForList(lists[0].id);
    expect(items.map((i) => i.text)).toEqual(["Buy milk", "Pack charger", "Send invoice"]);
    expect(originalText).toBe("- Buy milk\n- Pack charger\n- Send invoice");
  });

  it("Make -> Insights requires a configured AI key and never returns fake insights", async () => {
    mount(
      <MemoryRouter>
        <CardActionsBar
          text="Draft thoughts about quarterly planning"
          sourceKind="thought"
          onEdit={() => {}}
        />
      </MemoryRouter>
    );

    clickButtonByText(/Make from/i);
    await settle();
    clickButtonByText(/^Insights$/);
    await settle(100);

    expect(document.querySelector('[data-testid="make-insights-no-key"]')).toBeTruthy();
    expect([...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Open AI settings"))).toBe(true);
  });

  it("Make -> Insights shows AI-labeled preview with configured key and saves as a note", async () => {
    await setAIProvider("gemini");
    await setAIApiKey("gemini", "test-user-key-123");
    vi.spyOn(aiChat, "chatCompletion").mockResolvedValue({
      text: "- Focus on milestone A\n- Confirm deadline Friday",
      provider: "gemini",
      model: "gemini-2.5-flash",
    } as aiChat.ChatResult);

    mount(
      <MemoryRouter>
        <CardActionsBar
          text="Notes about launch timing and milestone A."
          title="Launch plan"
          sourceKind="clip"
          onEdit={() => {}}
        />
      </MemoryRouter>
    );

    clickButtonByText(/Make from/i);
    await settle();
    clickButtonByText(/^Insights$/);
    await settle(120);

    const preview = document.querySelector('[data-testid="make-insights-preview"]');
    expect(preview).toBeTruthy();
    expect(document.body.textContent).toContain("AI output");
    const ta = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="AI-generated insights preview"]');
    expect(ta?.value).toContain("Focus on milestone A");

    clickButtonByText("Save as note");
    await settle(120);

    const notes = await listAllNotes();
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBe("Insights: Launch plan");
    expect(notes[0].body).toContain("AI-generated insights");
  });
});

describe("Google Tasks parity fields and recurrence", () => {
  it("persists dueTime, recurrence, starred, and listId and spawns next occurrence on completion", async () => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const created = await createTask({
      title: "Water plants",
      notes: "Balcony herbs",
      dueDate: start.getTime(),
      dueTime: "08:30",
      starred: true,
      listId: "list-home",
      recurrence: { freq: "daily", interval: 1, anchorAt: start.getTime() },
    });

    await updateTask(created.id, { listId: "list-garden" });
    const updated = await getTask(created.id);
    expect(updated?.dueTime).toBe("08:30");
    expect(updated?.starred).toBe(true);
    expect(updated?.listId).toBe("list-garden");
    expect(updated?.recurrence?.freq).toBe("daily");

    await toggleTaskCompleted(created.id);
    const rootsAfterToggle = await listRootTasks();
    const completed = rootsAfterToggle.find((t) => t.id === created.id);
    const nextOcc = rootsAfterToggle.find((t) => t.id !== created.id && t.title === "Water plants");
    expect(completed?.completed).toBe(true);
    expect(nextOcc).toBeTruthy();
    expect(nextOcc?.completed).toBe(false);
    expect(nextOcc?.dueTime).toBe("08:30");
    expect(nextOcc?.starred).toBe(true);
    expect(nextOcc?.listId).toBe("list-garden");

    // Re-checking via workspace helper should remain safe and idempotent.
    await toggleTaskCompletionInWorkspace(getActiveWorkspaceId(), created.id);
    await toggleTaskCompletionInWorkspace(getActiveWorkspaceId(), created.id);
    const afterRepeat = (await listRootTasks()).filter((t) => !t.completed && t.title === "Water plants");
    expect(afterRepeat).toHaveLength(1);
  });
});

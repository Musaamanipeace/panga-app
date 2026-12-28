import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../../data/db";
import { createNote } from "../../../data/notes";
import { isConversationalPrompt, tryCommonCommand } from "../commonCommands";
import { buildLocalSystemPrompt, selectLocalTools } from "../toolAdapters";
import { LOCAL_MODELS } from "../models";

describe("Stage 2: commonCommands (30 everyday phrases, zero model calls)", () => {
  beforeEach(async () => {
    localStorage.clear();
    await db.notes.clear().catch(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("handles 30 everyday English and Kiswahili phrases deterministically with approval cards for writes", async () => {
    await createNote({
      folderId: null,
      title: "Budget plan",
      body: "Monthly rent and groceries",
      tags: [],
    });

    const navigated: string[] = [];
    const nav = (to: string) => {
      navigated.push(to);
    };

    const cases: Array<{
      phrase: string;
      check: (res: Awaited<ReturnType<typeof tryCommonCommand>>) => void;
    }> = [
      // Tasks (5)
      {
        phrase: "add task Call mum tomorrow",
        check: (r) => {
          expect(r?.actions).toHaveLength(1);
          expect(r?.actions[0].type).toBe("create_task");
          expect(r?.actions[0].data.title).toBe("Call mum");
          expect(r?.actions[0].data.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        },
      },
      {
        phrase: "create a task to Pay electricity bill today",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({ type: "create_task", data: { title: "Pay electricity bill" } });
          expect(r?.actions[0].data.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        },
      },
      {
        phrase: "todo: Finish report on 2027-01-15",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({
            type: "create_task",
            data: { title: "Finish report", dueDate: "2027-01-15" },
          });
        },
      },
      {
        phrase: "I need to clean the kitchen",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({ type: "create_task", data: { title: "Clean the kitchen" } });
        },
      },
      {
        phrase: "ongeza kazi Nunua sukari kesho",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({ type: "create_task", data: { title: "Nunua sukari" } });
          expect(r?.actions[0].data.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        },
      },

      // Notes (4)
      {
        phrase: "add note Standup: check mobile crash logs",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({
            type: "create_note",
            data: { title: "Standup", body: "check mobile crash logs" },
          });
        },
      },
      {
        phrase: "write down ideas for weekend trip",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({
            type: "create_note",
            data: { body: "ideas for weekend trip" },
          });
        },
      },
      {
        phrase: "note: Dentist appointment on Friday",
        check: (r) => {
          expect(r?.actions[0].type).toBe("create_note");
        },
      },
      {
        phrase: "ongeza dokezo Kumbuka kupima sukari",
        check: (r) => {
          expect(r?.actions[0].type).toBe("create_note");
          expect(r?.actions[0].data.body).toBe("Kumbuka kupima sukari");
        },
      },

      // Reminders (4)
      {
        phrase: "remind me in 30 minutes to stretch",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({ type: "create_reminder", data: { message: "stretch" } });
          expect(typeof r?.actions[0].data.triggerAt).toBe("number");
        },
      },
      {
        phrase: "remind me to take medicine at 8pm",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({ type: "create_reminder", data: { message: "take medicine" } });
          expect(new Date(r?.actions[0].data.triggerAt as number).getHours()).toBe(20);
        },
      },
      {
        phrase: "set a reminder to submit tax tomorrow at 9:30am",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({ type: "create_reminder", data: { message: "submit tax" } });
          const d = new Date(r?.actions[0].data.triggerAt as number);
          expect(d.getHours()).toBe(9);
          expect(d.getMinutes()).toBe(30);
        },
      },
      {
        phrase: "nikumbushe kupiga simu kesho saa 10",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({ type: "create_reminder", data: { message: "kupiga simu" } });
          expect(new Date(r?.actions[0].data.triggerAt as number).getHours()).toBe(10);
        },
      },

      // Add to list (3)
      {
        phrase: "add milk to groceries list",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({
            type: "add_list_item",
            data: { text: "milk", listName: "groceries" },
          });
        },
      },
      {
        phrase: "put passport on my packing list",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({
            type: "add_list_item",
            data: { text: "passport", listName: "packing" },
          });
        },
      },
      {
        phrase: "ongeza mkate kwenye orodha ya sokoni",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({
            type: "add_list_item",
            data: { text: "mkate", listName: "sokoni" },
          });
        },
      },

      // Save links (3)
      {
        phrase: "save link https://example.com",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({
            type: "create_link",
            data: { url: "https://example.com" },
          });
        },
      },
      {
        phrase: "bookmark https://panga.app as Panga Home",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({
            type: "create_link",
            data: { url: "https://panga.app", title: "Panga Home" },
          });
        },
      },
      {
        phrase: "hifadhi kiungo https://swahili.org",
        check: (r) => {
          expect(r?.actions[0]).toMatchObject({
            type: "create_link",
            data: { url: "https://swahili.org" },
          });
        },
      },

      // Search (3)
      {
        phrase: "find budget",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(r?.cleanText).toContain("Budget plan");
        },
      },
      {
        phrase: "search for groceries",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(r?.cleanText).toContain("Budget plan");
        },
      },
      {
        phrase: "tafuta budget",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(r?.cleanText).toContain("Budget plan");
        },
      },

      // Open screens (4)
      {
        phrase: "open Notes",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(navigated.at(-1)).toBe("/home?tab=Notes");
        },
      },
      {
        phrase: "go to Downloads",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(navigated.at(-1)).toBe("/downloads");
        },
      },
      {
        phrase: "switch to Thoughts tab",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(navigated.at(-1)).toBe("/home?tab=Thoughts");
        },
      },
      {
        phrase: "fungua mipangilio",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(navigated.at(-1)).toBe("/settings");
        },
      },

      // Chat / greetings separated from commands (4)
      {
        phrase: "hello",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(r?.cleanText.toLowerCase()).toContain("hello");
        },
      },
      {
        phrase: "habari",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(r?.cleanText.toLowerCase()).toContain("habari");
        },
      },
      {
        phrase: "thank you",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(r?.cleanText.toLowerCase()).toContain("welcome");
        },
      },
      {
        phrase: "asante sana",
        check: (r) => {
          expect(r?.actions).toHaveLength(0);
          expect(r?.cleanText.toLowerCase()).toContain("karibu");
        },
      },
    ];

    expect(cases).toHaveLength(30);
    for (const tc of cases) {
      const res = await tryCommonCommand(tc.phrase, nav);
      expect(res, `Expected rule match for: "${tc.phrase}"`).not.toBeNull();
      tc.check(res);
    }
  });

  it("separates conversational prompts from command prompts and omits tools in chatOnly mode", () => {
    expect(isConversationalPrompt("hello")).toBe(true);
    expect(isConversationalPrompt("Tell me a short story about Nairobi")).toBe(true);
    expect(isConversationalPrompt("add task Buy tea")).toBe(false);
    expect(isConversationalPrompt("ongeza kazi Piga simu")).toBe(false);

    const chatPrompt = buildLocalSystemPrompt({
      model: LOCAL_MODELS[0],
      activeWorkspaceLabel: "Global",
      tools: [],
      chatOnly: true,
    });
    expect(chatPrompt.length).toBeLessThan(160);
    expect(chatPrompt).not.toContain("tool_call");
    expect(chatPrompt).not.toContain("ACTION:");

    const toolPrompt = buildLocalSystemPrompt({
      model: LOCAL_MODELS[0],
      activeWorkspaceLabel: "Global",
      tools: selectLocalTools("/home?tab=TaskFlow", "add task"),
    });
    expect(toolPrompt).toContain("Today is");
    expect(toolPrompt.length).toBeLessThan(1500);
  });
});

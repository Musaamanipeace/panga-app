import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import AssistantPanel, { UNDO_EXPIRY_MS, UNDO_SNACKBAR_MS } from "../AssistantPanel";
import { ConfirmDialogHost, ToastContainer } from "../ui";
import { resetGuestSession } from "../../auth/session";
import { db, switchWorkspaceDb } from "../../data/db";
import * as agent from "../../ai/agent";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mountAssistant() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter>
        <AssistantPanel />
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>
    );
  });
  await settle();
  const fab = host.querySelector<HTMLButtonElement>(".assistant-fab")!;
  await act(async () => {
    fab.click();
  });
  await settle();
  const newBtn = buttonByText("New")!;
  await act(async () => {
    newBtn.click();
  });
  await settle();
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
}

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
  await switchWorkspaceDb();
  await db.open();
  await Promise.all([db.conversations.clear(), db.messages.clear()]);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

describe("AssistantPanel Phase 1 quick fixes", () => {
  it("keeps failed user message visible, retries without duplicating, and supports Edit back to composer", async () => {
    const turnSpy = vi
      .spyOn(agent, "runAgentTurn")
      .mockRejectedValueOnce(new Error("Network down"))
      .mockResolvedValueOnce({
        cleanText: "Here is your answer.",
        uiSummaries: [],
        actions: [],
        clarify: null,
      });

    await mountAssistant();

    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
    await act(async () => {
      setInputValue(input, "Summarize my notes");
    });
    await act(async () => {
      buttonByText("Send")!.click();
    });
    await settle();

    // Failed user message stays visible with inline Failed · Retry · Edit
    const userMsgs = host.querySelectorAll(".assistant-message-user");
    expect(userMsgs).toHaveLength(1);
    expect(userMsgs[0].textContent).toContain("Summarize my notes");
    expect(userMsgs[0].textContent).toContain("Failed");
    expect(buttonByText("Retry")).toBeDefined();
    expect(buttonByText("Edit")).toBeDefined();

    // Retry re-runs without adding a duplicate user message
    await act(async () => {
      buttonByText("Retry")!.click();
    });
    await settle();

    expect(turnSpy).toHaveBeenCalledTimes(2);
    expect(host.querySelectorAll(".assistant-message-user")).toHaveLength(1);
    expect(host.querySelectorAll(".assistant-message-assistant")[0].textContent).toContain("Here is your answer.");

    // Trigger another failure and test Edit puts text back in composer
    turnSpy.mockRejectedValueOnce(new Error("Timeout"));
    const input2 = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
    await act(async () => {
      setInputValue(input2, "Second prompt");
    });
    await act(async () => {
      buttonByText("Send")!.click();
    });
    await settle();

    await act(async () => {
      buttonByText("Edit")!.click();
    });
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!.value).toBe("Second prompt");
  });

  it("adds a Copy button under every assistant message that copies plain text and shows Copied", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    vi.spyOn(agent, "runAgentTurn").mockResolvedValue({
      cleanText: "Plain assistant reply",
      uiSummaries: [],
      actions: [],
      clarify: null,
    });

    await mountAssistant();

    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
    await act(async () => {
      setInputValue(input, "Hi");
    });
    await act(async () => {
      buttonByText("Send")!.click();
    });
    await settle();

    const assistantMsg = host.querySelector(".assistant-message-assistant")!;
    const copyBtn = [...assistantMsg.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy")!;
    expect(copyBtn).toBeDefined();

    await act(async () => {
      copyBtn.click();
    });
    await settle();

    expect(writeText).toHaveBeenCalledWith("Plain assistant reply");
    expect(copyBtn.textContent?.trim()).toBe("Copied");
  });

  it("shows one Undo snackbar that auto-dismisses at 8s, avoids duplicate Undo toast, and manages Activity with 24h expiry and Clear", async () => {
    vi.spyOn(agent, "runAgentTurn").mockResolvedValue({
      cleanText: "Ready to create a task.",
      uiSummaries: [],
      actions: [
        {
          type: "create_task",
          description: "Create task 'Buy milk'",
          data: { title: "Buy milk" },
        },
        {
          type: "create_task",
          description: "Create task 'Buy bread'",
          data: { title: "Buy bread" },
        },
      ],
      clarify: null,
    });

    const undoFn = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(agent, "executeAgentAction").mockResolvedValue({
      summary: "Created task",
      undo: undoFn,
    });

    await mountAssistant();

    const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your message"]')!;
    await act(async () => {
      setInputValue(input, "Add groceries");
    });
    await act(async () => {
      buttonByText("Send")!.click();
    });
    await settle();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

    // PlanCard groups both pending actions into one card with Approve all (2) and Review
    const planCard = host.querySelector(".assistant-plan-card")!;
    expect(planCard).not.toBeNull();
    expect(planCard.textContent).toContain("Plan · 2 changes");
    expect(buttonByText("Review")).toBeDefined();

    // Expand Review and approve only the first action, leaving the second queued
    await act(async () => {
      buttonByText("Review")!.click();
    });
    const checkboxes = [...planCard.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(checkboxes).toHaveLength(2);
    await act(async () => {
      checkboxes[1].click(); // deselect second
    });
    await act(async () => {
      buttonByText("Approve selected (1)")!.click();
      for (let i = 0; i < 6; i++) {
        await new Promise<void>((r) => setImmediate(r));
      }
    });

    // One snackbar shown; no duplicate Undo toast
    const snackbar = host.querySelector(".assistant-undo-snackbar");
    expect(snackbar).not.toBeNull();
    expect(snackbar!.textContent).toContain("Created task");
    expect(host.querySelector(".toast-container")?.textContent ?? "").not.toContain("Undo");

    // Snackbar auto-dismisses after 8s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UNDO_SNACKBAR_MS + 50);
    });
    expect(host.querySelector(".assistant-undo-snackbar")).toBeNull();

    // Close review and approve remaining action so we have 2 entries in Activity
    await act(async () => {
      buttonByText("Hide review")!.click();
    });
    await act(async () => {
      buttonByText("Approve")!.click();
      for (let i = 0; i < 6; i++) {
        await new Promise<void>((r) => setImmediate(r));
      }
    });

    // Dismiss snackbar via ×
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Dismiss undo"]')!.click();
    });
    expect(host.querySelector(".assistant-undo-snackbar")).toBeNull();

    // Open History -> Activity and verify Undo works from Activity, then Clear removes remaining
    await act(async () => {
      buttonByText("History")!.click();
    });
    const activityTab = [...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent?.includes("Activity")) as HTMLButtonElement;
    expect(activityTab).toBeDefined();
    expect(activityTab.textContent).toContain("Activity (2)");

    await act(async () => {
      activityTab.click();
    });
    const undoButtons = [...host.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Undo");
    expect(undoButtons).toHaveLength(2);

    await act(async () => {
      undoButtons[0].click();
      for (let i = 0; i < 6; i++) {
        await new Promise<void>((r) => setImmediate(r));
      }
    });
    expect(undoFn).toHaveBeenCalledTimes(1);

    // Clear removes remaining entries
    await act(async () => {
      buttonByText("Clear")!.click();
    });
    expect(host.textContent).toContain("No recent undoable actions (kept for 24h).");
    expect(UNDO_EXPIRY_MS).toBe(24 * 60 * 60 * 1000);
  });
});

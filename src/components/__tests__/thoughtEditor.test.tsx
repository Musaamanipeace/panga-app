import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { resetGuestSession } from "../../auth/session";
import { db, switchWorkspaceDb } from "../../data/db";
import * as thoughtsData from "../../data/thoughts";
import { addThought, listThoughts } from "../../data/thoughts";
import ThoughtTrain from "../ThoughtTrain";
import Orb from "../orb/Orb";
import { applyComposeAction, clearComposeTarget, closeTypingAssistant } from "../orb/orbCompose";
import { ConfirmDialogHost, ToastContainer } from "../ui";
import VoiceProvider from "../../voice/VoiceProvider";
import type { VoiceEngine } from "../../voice/types";
import {
  caretOffsetAfterWord,
  countWords,
  findWordOffsetAtIndex,
  MAX_TOKENIZED_THOUGHT_WORDS,
  nextWordOffset,
  prevWordOffset,
  tokenizeWords,
  wordBoundsAt,
} from "../thoughtTokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mountThoughtTrain(onClose = vi.fn(), withOrb = false) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter>
        <ThoughtTrain open={true} onClose={onClose} />
        {withOrb && <Orb />}
        <ToastContainer />
        <ConfirmDialogHost />
      </MemoryRouter>,
    );
  });
  await settle();
  return onClose;
}

function setNativeTextareaValue(el: HTMLTextAreaElement, val: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(el, val);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Phase 1B.1: thoughtTokens pure helpers", () => {
  it("handles empty string, punctuation, emoji, newlines, Swahili & mixed-language text", () => {
    expect(tokenizeWords("")).toEqual([]);
    expect(countWords("")).toBe(0);

    const punct = tokenizeWords("Hello, world! Ready?");
    const punctWords = punct.filter((t) => t.isWord).map((t) => t.text);
    expect(punctWords).toEqual(["Hello", "world", "Ready"]);
    expect(caretOffsetAfterWord(punct[0])).toBe(5);

    const emojiText = "Ship 🚀 today\nNext line!";
    const emojiTokens = tokenizeWords(emojiText);
    const words = emojiTokens.filter((t) => t.isWord).map((t) => t.text);
    expect(words).toEqual(["Ship", "today", "Next", "line"]);
    expect(emojiTokens.map((t) => t.text).join("")).toBe(emojiText);

    const swahili = "Habari za asubuhi, rafiki! Let's check ng'ombe 12.";
    const swTokens = tokenizeWords(swahili);
    const swWords = swTokens.filter((t) => t.isWord).map((t) => t.text);
    expect(swWords).toContain("Habari");
    expect(swWords).toContain("asubuhi");
    expect(swWords).toContain("rafiki");
    expect(swWords).toContain("12");
    expect(swTokens.map((t) => t.text).join("")).toBe(swahili);
  });

  it("navigates words and word bounds accurately and handles very long text", () => {
    const sample = "First second third.";
    expect(prevWordOffset(sample, sample.length)).toBe(13); // before "third"
    expect(prevWordOffset(sample, 13)).toBe(6); // before "second"
    expect(nextWordOffset(sample, 0)).toBe(5); // after "First"
    expect(nextWordOffset(sample, 5)).toBe(12); // after "second"
    expect(wordBoundsAt(sample, 8)).toEqual({ start: 6, end: 12 });
    expect(findWordOffsetAtIndex(sample, 7)).toBe(12); // inside "second" -> after "second"
    expect(findWordOffsetAtIndex(sample, sample.length + 5)).toBe(sample.length);

    const longText = Array.from({ length: 5500 }, (_, i) => `word${i}`).join(" ");
    expect(countWords(longText)).toBe(5500);
    const tokens = tokenizeWords(longText);
    expect(tokens.filter((t) => t.isWord)).toHaveLength(5500);
  });
});

describe("Phase 1B.2–1B.8: ThoughtReadingView & ThoughtEditorSheet", () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await resetGuestSession();
    await switchWorkspaceDb();
    await db.open();
    await db.trainOfThought.clear();
  });

const origVisualViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");

  afterEach(async () => {
    closeTypingAssistant();
    clearComposeTarget();
    if (origVisualViewport) {
      Object.defineProperty(window, "visualViewport", origVisualViewport);
    } else {
      delete (window as { visualViewport?: unknown }).visualViewport;
    }
    if (root) {
      await act(async () => root!.unmount());
    }
    host?.remove();
    root = null;
    host = null;
    vi.restoreAllMocks();
  });

  it("opens full-height editor at tapped word end without word buttons, keeps clean header-only actions, and supports Orb Typing Assistant navigation", async () => {
    await addThought("Plan market trip tomorrow");
    await mountThoughtTrain(vi.fn(), true);

    const reading = host!.querySelector(".thought-reading-text")!;
    expect(reading.querySelectorAll("button")).toHaveLength(0);

    const spans = [...reading.querySelectorAll<HTMLSpanElement>('[data-word-token="1"]')];
    const marketSpan = spans.find((s) => s.textContent === "market")!;
    expect(marketSpan).toBeDefined();

    await act(async () => {
      marketSpan.click();
    });

    // Tapped word gets active highlight on reading view
    expect(marketSpan.classList.contains("thought-word-active")).toBe(true);

    // Editor has NO bottom caret toolbar and NO duplicate bottom footer row
    expect(host!.querySelector(".thought-caret-toolbar")).toBeNull();
    expect(host!.querySelector(".thought-editor-sheet .panel-foot-row")).toBeNull();

    // Only one Close and one Save button inside ThoughtEditorSheet
    const editorSheet = host!.querySelector(".thought-editor-sheet")!;
    const editorButtons = [...editorSheet.querySelectorAll("button")];
    expect(editorButtons.filter((b) => b.textContent?.trim() === "Close")).toHaveLength(1);
    expect(editorButtons.filter((b) => b.textContent?.trim() === "Save")).toHaveLength(1);

    // Editor opens with collapsed caret right after "market" ("Plan market" = 11)
    const textarea = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    expect(textarea).not.toBeNull();
    expect(textarea.selectionStart).toBe(11);
    expect(textarea.selectionEnd).toBe(11);

    // Open Typing Assistant via Orb Keyboard button, then navigate caret via Orb tools
    const kbBtn = document.body.querySelector<HTMLButtonElement>(".pg-orb-keyboard-btn")!;
    expect(kbBtn).not.toBeNull();
    await act(async () => {
      kbBtn.click();
    });
    expect(document.body.querySelector('[role="toolbar"][aria-label="Orb typing assistant"]')).not.toBeNull();

    await act(async () => {
      applyComposeAction("word_forward");
    });
    expect(textarea.selectionStart).toBe(16);

    await act(async () => {
      applyComposeAction("char_back");
    });
    expect(textarea.selectionStart).toBe(15);

    await act(async () => {
      applyComposeAction("select_word");
    });
    expect(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)).toBe("trip");

    await act(async () => {
      applyComposeAction("to_start");
    });
    expect(textarea.selectionStart).toBe(0);

    await act(async () => {
      applyComposeAction("to_end");
    });
    expect(textarea.selectionStart).toBe(textarea.value.length);

    // A+ and A- persist font size inside header
    const beforeSize = Number.parseFloat(textarea.style.fontSize);
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Increase font size"]')!.click();
    });
    expect(Number.parseFloat(textarea.style.fontSize)).toBe(beforeSize + 2);
    expect(localStorage.getItem("panga_thought_editor_font_size")).toBe(String(beforeSize + 2));
  });

  it("places caret at end when tapping past last word, preserves single Close, and keeps create-mode cursor stable", async () => {
    await addThought("Short thought");
    await mountThoughtTrain();

    const reading = host!.querySelector<HTMLElement>(".thought-reading-text")!;
    await act(async () => {
      reading.click();
    });

    const textarea = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    expect(textarea.selectionStart).toBe("Short thought".length);
    // Does not auto-focus/pop keyboard when opening thought
    expect(document.activeElement).not.toBe(textarea);
    // Dictate & redundant bottom toolbar decluttered
    expect(host!.querySelector('button[aria-label="Dictate"]')).toBeNull();
    expect(host!.querySelector(".thought-caret-toolbar")).toBeNull();

    const closeBtn = [...host!.querySelectorAll<HTMLButtonElement>(".thought-editor-sheet button")].find(
      (b) => b.textContent?.trim() === "Close",
    )!;
    expect(closeBtn).toBeDefined();
    await act(async () => {
      closeBtn.click();
    });
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Expand thought editor"]')!.click();
    });
    const createTa = host!.querySelector<HTMLTextAreaElement>(
      'section[aria-label="New thought"] textarea[aria-label="Edit thought text"]',
    )!;
    await act(async () => {
      createTa.focus();
      setNativeTextareaValue(createTa, "H");
      createTa.setSelectionRange(1, 1);
    });
    await act(async () => {
      setNativeTextareaValue(createTa, "He");
      createTa.setSelectionRange(2, 2);
    });
    expect(createTa.value).toBe("He");
    expect(createTa.selectionStart).toBe(2);
  });

  it("supports Enter for newline, Ctrl/Cmd+Enter to save, Orb Undo/Redo, Close confirm, and draft restore", async () => {
    const th = await addThought("Original text");
    const onClose = await mountThoughtTrain(vi.fn(), true);

    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]')!.click();
    });

    const textarea = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    // Enter alone does NOT save or close
    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(host!.querySelector('textarea[aria-label="Edit thought text"]')).not.toBeNull();

    // Edit text -> draft persisted in localStorage
    await act(async () => {
      setNativeTextareaValue(textarea, "Draft updated text");
    });
    expect(localStorage.getItem(`panga_thought_draft_${th.id}`)).toContain("Draft updated text");

    // Undo / Redo via Orb Typing Assistant
    await act(async () => {
      applyComposeAction("undo");
    });
    expect(textarea.value).toBe("Original text");
    await act(async () => {
      applyComposeAction("redo");
    });
    expect(textarea.value).toBe("Draft updated text");

    // Unmount and remount to simulate accidental close -> draft restores on reopen
    await act(async () => root!.unmount());
    host!.remove();
    await mountThoughtTrain(onClose);
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]')!.click();
    });
    const reopenedTextarea = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    expect(reopenedTextarea.value).toBe("Draft updated text");
    expect(host!.textContent).toContain("Draft restored");

    // Close confirms before discarding unsaved edits
    const closeBtn = [...host!.querySelectorAll<HTMLButtonElement>(".thought-editor-sheet button")].find(
      (b) => b.textContent?.trim() === "Close",
    )!;
    await act(async () => {
      closeBtn.click();
    });
    const confirmDlg = host!.querySelector('[role="dialog"][aria-label="Discard edits?"]');
    expect(confirmDlg).not.toBeNull();

    // Keep editing leaves draft open
    const keepBtn = [...confirmDlg!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Keep editing")!;
    await act(async () => {
      keepBtn.click();
    });
    expect(host!.querySelector('textarea[aria-label="Edit thought text"]')).not.toBeNull();

    // Ctrl+Enter saves and clears draft
    await act(async () => {
      reopenedTextarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    await settle();
    expect(host!.querySelector('textarea[aria-label="Edit thought text"]')).toBeNull();
    expect((await listThoughts())[0].text).toBe("Draft updated text");
    expect(localStorage.getItem(`panga_thought_draft_${th.id}`)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("preserves editor text when save fails and skips word tokens above 5000 words", async () => {
    const huge = Array.from({ length: MAX_TOKENIZED_THOUGHT_WORDS + 20 }, (_, i) => `w${i}`).join(" ");
    await addThought(huge);
    await mountThoughtTrain();

    // Word tokens skipped above 5000 words
    const plain = host!.querySelector(".thought-reading-plain");
    expect(plain).not.toBeNull();
    expect(host!.querySelectorAll('[data-word-token="1"]')).toHaveLength(0);

    vi.spyOn(thoughtsData, "updateThought").mockRejectedValueOnce(new Error("Disk full"));
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]')!.click();
    });
    const textarea = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    await act(async () => {
      setNativeTextareaValue(textarea, `${huge} extra`);
    });
    const saveBtn = [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save")!;
    await act(async () => {
      saveBtn.click();
    });
    await settle();

    // Editor stays open with text intact and friendly storage-full error visible
    expect(host!.querySelector('textarea[aria-label="Edit thought text"]')).not.toBeNull();
    expect(host!.textContent).toMatch(/storage is full|Disk full/i);
  });

  it("adapts to simulated 390px visualViewport keyboard resize and defines >=48px caret buttons in CSS", async () => {
    await addThought("Mobile viewport test");
    const listeners = new Map<string, () => void>();
    const fakeVv = {
      height: 410,
      offsetTop: 0,
      addEventListener: (ev: string, fn: () => void) => listeners.set(ev, fn),
      removeEventListener: (ev: string) => listeners.delete(ev),
    };
    Object.defineProperty(window, "visualViewport", { value: fakeVv, configurable: true });
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });

    await mountThoughtTrain();
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]')!.click();
    });

    const sheet = host!.querySelector<HTMLElement>(".thought-editor-sheet")!;
    expect(sheet.style.height).toBe("410px");

    await act(async () => {
      fakeVv.height = 360;
      listeners.get("resize")?.();
    });
    expect(sheet.style.height).toBe("360px");

    const pangaCss = fs.readFileSync(path.resolve("src/styles/panga-ui.css"), "utf8");
    expect(pangaCss).toContain("min-height: 48px;");
    expect(pangaCss).toContain("padding-block: 11px;");
  });

  it("suppresses global .voice-fab inside ThoughtEditorSheet even when ancestor VoiceProvider mounts around Orb", async () => {
    await addThought("Check phone mic deduplication");
    const mockEngine: VoiceEngine = {
      id: "browser",
      async start() {},
      async stop() {},
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter>
          <VoiceProvider testEngine={mockEngine}>
            <ThoughtTrain open={true} onClose={() => {}} />
            <Orb />
            <ToastContainer />
            <ConfirmDialogHost />
          </VoiceProvider>
        </MemoryRouter>,
      );
    });
    await settle();

    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]')!.click();
    });
    const textarea = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    await act(async () => {
      textarea.focus();
      textarea.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    await settle();

    expect(document.body.querySelectorAll(".voice-fab")).toHaveLength(0);
    expect(document.body.querySelectorAll(".pg-orb-voice-pill")).toHaveLength(1);
  });

  it("renders Grammar & Spelling in expanded ThoughtEditorSheet (create & edit), handles Escape, and applies fixes with Undo", async () => {
    await addThought("Check teh spelling");
    await mountThoughtTrain(vi.fn(), true);

    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Edit thought"]')!.click();
    });

    const headerActions = host!.querySelector(".thought-editor-header-actions")!;
    const proofreadBtn = [...headerActions.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.includes("Grammar & Spelling"),
    );
    expect(proofreadBtn).toBeDefined();
    expect(proofreadBtn!.disabled).toBe(false);

    // Open Grammar & Spelling modal and ensure Escape closes only the modal (keeping ThoughtEditorSheet open)
    await act(async () => {
      proofreadBtn!.click();
    });
    await settle(60);
    expect(document.body.querySelector('.proofread-modal-backdrop[aria-label="Grammar & Spelling"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.body.querySelector('[aria-label="Grammar & Spelling"]')).toBeNull();
    expect(host!.querySelector('textarea[aria-label="Edit thought text"]')).not.toBeNull();

    // Re-open Grammar & Spelling, run offline spelling fix, and apply back to ThoughtEditorSheet
    await act(async () => {
      proofreadBtn!.click();
    });
    await settle(60);
    const modal = document.body.querySelector('[role="dialog"][aria-label="Grammar & Spelling"]')!;
    const fixBtn = [...modal.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.includes("Fix spelling (Offline)"),
    );
    expect(fixBtn).toBeDefined();
    await act(async () => {
      fixBtn!.click();
    });
    await settle(40);
    const applyBtn = [...modal.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Use text",
    );
    expect(applyBtn).toBeDefined();
    await act(async () => {
      applyBtn!.click();
    });
    await settle(40);

    const textarea = host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    expect(textarea.value).toBe("Check the spelling");

    // Orb Typing Assistant Undo reverts the applied Grammar & Spelling edit
    await act(async () => {
      applyComposeAction("undo");
    });
    expect(textarea.value).toBe("Check teh spelling");

    // Close edit and verify expanded create mode also exposes Grammar & Spelling
    await act(async () => {
      const closeBtn = [...headerActions.querySelectorAll<HTMLButtonElement>("button")].find(
        (b) => b.textContent?.trim() === "Close",
      )!;
      closeBtn.click();
    });
    await act(async () => {
      host!.querySelector<HTMLButtonElement>('button[aria-label="Expand thought editor"]')!.click();
    });
    const createSheet = host!.querySelector('section[aria-label="New thought"]')!;
    const createProofreadBtn = [...createSheet.querySelectorAll<HTMLButtonElement>(".thought-editor-header-actions button")].find(
      (b) => b.textContent?.includes("Grammar & Spelling"),
    );
    expect(createProofreadBtn).toBeDefined();
    expect(createProofreadBtn!.disabled).toBe(true);
  });
});

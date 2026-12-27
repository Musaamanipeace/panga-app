import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enPackRaw from "../../wheel/data/en.json";
import swPackRaw from "../../wheel/data/sw.json";
import type { Pack } from "../../wheel/predict";
import * as predictMod from "../../wheel/predict";
import {
  KEYBOARD_HEIGHT_VAR,
  KEYBOARD_OPEN_ATTR,
  NATIVE_KEYBOARD_OPEN_ATTR,
  startKeyboardInputModeManager,
} from "../keyboardInputMode";
import {
  clampFloatingLayout,
  createDefaultFloatingLayout,
  FLOATING_EDGE_PAD_PX,
  FLOATING_MIN_VISIBLE_PX,
  KEYBOARD_PREFS_STORAGE_KEY,
  readKeyboardPrefs,
  resolveEffectiveKeyboardMode,
  writeKeyboardPrefs,
} from "../keyboardPrefs";
import KeyboardSettings from "../KeyboardSettings";
import PangaKeyboard from "../PangaKeyboard";
import { matchSwipeWord, syntheticSwipePath } from "../swipe";
import Orb from "../../components/orb/Orb";
import { updateOrbPrefs } from "../../components/orb/orbPrefs";
import { publishComposeTarget, clearComposeTarget } from "../../components/orb/orbCompose";
import { QWERTY_KEY_CENTERS } from "../keyboardLayout";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const enPack = enPackRaw as unknown as Pack;
const swPack = swPackRaw as unknown as Pack;

let host: HTMLElement | null = null;
let root: Root | null = null;
let origMatchMedia: typeof window.matchMedia | undefined;

function mockTouchOnly(touchOnly: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("hover: none") && query.includes("pointer: coarse") ? touchOnly : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
}

function firePointer(el: Element, type: string, clientX: number, clientY = 20, pointerId = 1) {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
  Object.defineProperty(ev, "clientX", { value: clientX });
  Object.defineProperty(ev, "clientY", { value: clientY });
  Object.defineProperty(ev, "pointerId", { value: pointerId });
  Object.defineProperty(ev, "button", { value: 0 });
  el.dispatchEvent(ev);
}

async function mountNode(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(node);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

async function unmountNode() {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
}

beforeEach(() => {
  origMatchMedia = window.matchMedia;
  localStorage.clear();
  mockTouchOnly(true);
});

afterEach(async () => {
  await unmountNode();
  document.body.innerHTML = "";
  document.documentElement.removeAttribute(KEYBOARD_OPEN_ATTR);
  document.documentElement.removeAttribute(NATIVE_KEYBOARD_OPEN_ATTR);
  document.documentElement.style.removeProperty(KEYBOARD_HEIGHT_VAR);
  localStorage.clear();
  if (origMatchMedia) {
    window.matchMedia = origMatchMedia;
  }
  vi.restoreAllMocks();
});

describe("Panga keyboard preferences & Settings toggle", () => {
  it("defaults to panga on touch-only devices and native on desktop", () => {
    mockTouchOnly(true);
    expect(resolveEffectiveKeyboardMode(readKeyboardPrefs())).toBe("panga");

    mockTouchOnly(false);
    expect(resolveEffectiveKeyboardMode(readKeyboardPrefs())).toBe("native");
  });

  it("toggles between Panga keyboard and Phone keyboard, language, and backspace swipe in KeyboardSettings", async () => {
    await mountNode(<KeyboardSettings />);
    const radios = [...host!.querySelectorAll<HTMLInputElement>('input[name="panga-keyboard-mode"]')];
    expect(radios).toHaveLength(2);
    expect(radios[0].checked).toBe(true); // Panga keyboard (touch-only default)
    expect(radios[1].checked).toBe(false);

    await act(async () => {
      radios[1].click();
    });
    expect(readKeyboardPrefs().mode).toBe("native");
    expect(radios[1].checked).toBe(true);

    await act(async () => {
      radios[0].click();
    });
    expect(readKeyboardPrefs().mode).toBe("panga");

    const swBtn = [...host!.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Kiswahili",
    )!;
    await act(async () => {
      swBtn.click();
    });
    expect(readKeyboardPrefs().language).toBe("sw");

    const bsSwipeCheckbox = host!.querySelector<HTMLInputElement>('input[data-kb-setting="backspaceSwipeDeleteWord"]')!;
    expect(bsSwipeCheckbox.checked).toBe(true); // swipe gestures ON by default (2026-12-23)
    await act(async () => {
      bsSwipeCheckbox.click();
    });
    expect(readKeyboardPrefs().backspaceSwipeDeleteWord).toBe(false);
    expect(JSON.parse(localStorage.getItem(KEYBOARD_PREFS_STORAGE_KEY)!).mode).toBe("panga");
  });
});

describe("startKeyboardInputModeManager", () => {
  it("sets inputmode='none' on eligible text fields, skips auth/native fields, and restores when disabled", () => {
    const textInput = document.createElement("input");
    textInput.type = "text";
    textInput.setAttribute("inputmode", "text");

    const searchInput = document.createElement("input");
    searchInput.type = "search";

    const textarea = document.createElement("textarea");

    const emailInput = document.createElement("input");
    emailInput.type = "email";

    const passwordInput = document.createElement("input");
    passwordInput.type = "password";

    const acInput = document.createElement("input");
    acInput.type = "text";
    acInput.setAttribute("autocomplete", "current-password");

    const nativeOptOut = document.createElement("input");
    nativeOptOut.type = "text";
    nativeOptOut.setAttribute("data-native-keyboard", "true");

    const numberInput = document.createElement("input");
    numberInput.type = "number";

    document.body.append(
      textInput,
      searchInput,
      textarea,
      emailInput,
      passwordInput,
      acInput,
      nativeOptOut,
      numberInput,
    );

    const stop = startKeyboardInputModeManager();
    try {
      expect(textInput.getAttribute("inputmode")).toBe("none");
      expect(textInput.getAttribute("autocorrect")).toBe("off");
      expect(textInput.getAttribute("autocapitalize")).toBe("none");
      expect(searchInput.getAttribute("inputmode")).toBe("none");
      expect(textarea.getAttribute("inputmode")).toBe("none");

      expect(emailInput.getAttribute("inputmode")).toBeNull();
      expect(passwordInput.getAttribute("inputmode")).toBeNull();
      expect(acInput.getAttribute("inputmode")).toBeNull();
      expect(nativeOptOut.getAttribute("inputmode")).toBeNull();
      expect(numberInput.getAttribute("inputmode")).toBeNull();

      writeKeyboardPrefs({ mode: "native" });
      expect(textInput.getAttribute("inputmode")).toBe("text");
      expect(searchInput.getAttribute("inputmode")).toBeNull();
      expect(textarea.getAttribute("inputmode")).toBeNull();
    } finally {
      stop();
    }
  });
});

describe("PangaKeyboard interactions, suggestions, and docking", () => {
  it("opens docked above content, types letters with Shift/Caps Lock, switches symbol layers, and handles Hide/Native switch", async () => {
    writeKeyboardPrefs({ mode: "panga", language: "en", backspaceSwipeDeleteWord: false });
    const stop = startKeyboardInputModeManager();
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);

    await mountNode(<PangaKeyboard />);
    try {
      await act(async () => {
        ta.focus();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      const kb = host!.querySelector<HTMLElement>('[data-testid="panga-keyboard"]');
      expect(kb).not.toBeNull();
      expect(document.documentElement.getAttribute(KEYBOARD_OPEN_ATTR)).toBe("true");
      const heightPx = parseInt(
        document.documentElement.style.getPropertyValue(KEYBOARD_HEIGHT_VAR),
        10,
      );
      expect(heightPx).toBeGreaterThan(0);

      // Single-tap Shift -> one uppercase letter then auto-unshift
      const shiftBtn = kb!.querySelector<HTMLButtonElement>('[data-testid="panga-kb-shift"]')!;
      await act(async () => {
        firePointer(shiftBtn, "pointerdown", 10);
      });
      expect(kb!.getAttribute("data-shift")).toBe("once");

      const hBtn = kb!.querySelector<HTMLButtonElement>('button[data-kb-letter="h"]')!;
      const iBtn = kb!.querySelector<HTMLButtonElement>('button[data-kb-letter="i"]')!;
      await act(async () => {
        firePointer(hBtn, "pointerdown", 20);
        firePointer(hBtn, "pointerup", 20);
      });
      expect(ta.value).toBe("H");
      expect(kb!.getAttribute("data-shift")).toBe("off");

      // Double-tap Shift -> Caps Lock
      await act(async () => {
        firePointer(shiftBtn, "pointerdown", 10);
        firePointer(shiftBtn, "pointerdown", 10);
      });
      expect(kb!.getAttribute("data-shift")).toBe("lock");
      await act(async () => {
        firePointer(iBtn, "pointerdown", 20);
        firePointer(iBtn, "pointerup", 20);
      });
      expect(ta.value).toBe("HI");
      expect(kb!.getAttribute("data-shift")).toBe("lock");

      // Enter inserts newline in textarea
      const enterBtn = kb!.querySelector<HTMLButtonElement>('[data-testid="panga-kb-enter"]')!;
      await act(async () => {
        firePointer(enterBtn, "pointerdown", 20);
      });
      expect(ta.value).toBe("HI\n");

      // Comma works from letters layer
      const commaBtn = kb!.querySelector<HTMLButtonElement>('[data-testid="panga-kb-comma"]')!;
      expect(commaBtn).not.toBeNull();
      expect(kb!.querySelector('[data-testid="panga-kb-native"]')).toBeNull();
      await act(async () => {
        firePointer(commaBtn, "pointerdown", 20);
      });
      expect(ta.value).toBe("HI\n,");

      // Switch to 123 symbols and verify comma also works there
      const layerBtn = kb!.querySelector<HTMLButtonElement>('[data-testid="panga-kb-layer"]')!;
      await act(async () => {
        firePointer(layerBtn, "pointerdown", 10);
      });
      expect(kb!.getAttribute("data-layer")).toBe("symbols");
      const oneBtn = [...kb!.querySelectorAll<HTMLButtonElement>("button")].find(
        (b) => b.textContent?.trim() === "1",
      )!;
      await act(async () => {
        firePointer(oneBtn, "pointerdown", 10);
      });
      await act(async () => {
        firePointer(commaBtn, "pointerdown", 20);
      });
      expect(ta.value).toBe("HI\n,1,");

      const moreBtn = [...kb!.querySelectorAll<HTMLButtonElement>("button")].find(
        (b) => b.textContent?.trim() === "#+=",
      )!;
      await act(async () => {
        firePointer(moreBtn, "pointerdown", 10);
      });
      expect(kb!.getAttribute("data-layer")).toBe("moreSymbols");

      // Switch back to ABC
      await act(async () => {
        firePointer(layerBtn, "pointerdown", 10);
      });
      expect(kb!.getAttribute("data-layer")).toBe("alpha");

      // Hide closes keyboard and clears root attribute/height
      const hideBtn = kb!.querySelector<HTMLButtonElement>('[data-testid="panga-kb-hide"]')!;
      await act(async () => {
        firePointer(hideBtn, "pointerdown", 10);
      });
      expect(host!.querySelector('[data-testid="panga-keyboard"]')).toBeNull();
      expect(document.documentElement.getAttribute(KEYBOARD_OPEN_ATTR)).toBeNull();
      expect(document.documentElement.style.getPropertyValue(KEYBOARD_HEIGHT_VAR)).toBe("0px");

      // Refocusing reopens Panga keyboard with comma and period on bottom row in exact order
      await act(async () => {
        ta.focus();
      });
      const kb2 = host!.querySelector<HTMLElement>('[data-testid="panga-keyboard"]');
      expect(kb2).not.toBeNull();
      const bottomLabels = [...kb2!.querySelectorAll<HTMLButtonElement>(".panga-kb-row-bottom button")].map((b) =>
        b.textContent?.trim(),
      );
      expect(bottomLabels).toEqual(["!#1", ",", "English", ".", "↵"]);
      expect(kb2!.querySelector('[data-testid="panga-kb-native"]')).toBeNull();
      expect(kb2!.querySelector('[data-testid="panga-kb-number-row"]')).not.toBeNull();
    } finally {
      stop();
    }
  });

  it("supports Space drag caret movement without autocorrect and optional Backspace swipe word delete", async () => {
    writeKeyboardPrefs({ mode: "panga", language: "en", backspaceSwipeDeleteWord: false });
    const stop = startKeyboardInputModeManager();
    const input = document.createElement("input");
    input.type = "text";
    input.value = "teh world";
    document.body.appendChild(input);

    const enterListener = vi.fn();
    input.addEventListener("keydown", enterListener);

    await mountNode(<PangaKeyboard />);
    try {
      await act(async () => {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 60));
      });

      const kb = host!.querySelector<HTMLElement>('[data-testid="panga-keyboard"]')!;
      const space = kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-space"]')!;
      const bs = kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-backspace"]')!;

      // Plain Space tap inserts space and NEVER autocorrects "teh"
      await act(async () => {
        firePointer(space, "pointerdown", 100);
        firePointer(space, "pointerup", 100);
      });
      expect(input.value).toBe("teh world ");

      // Drag Space left moves cursor without inserting a space
      const beforeDrag = input.value;
      const beforeCaret = input.selectionStart ?? beforeDrag.length;
      await act(async () => {
        firePointer(space, "pointerdown", 100);
        firePointer(space, "pointermove", 64); // -36px => -3 chars
        firePointer(space, "pointerup", 64);
      });
      expect(input.value).toBe(beforeDrag);
      expect(input.selectionStart).toBe(beforeCaret - 3);

      // Backspace swipe left does NOT delete whole word while setting is OFF
      await act(async () => {
        input.setSelectionRange(input.value.length, input.value.length);
        firePointer(bs, "pointerdown", 100);
        firePointer(bs, "pointermove", 40);
        firePointer(bs, "pointerup", 40);
      });
      expect(input.value).toBe("teh world"); // only 1 char deleted (the trailing space)

      // Turn Backspace swipe word delete ON -> swipe left deletes whole previous word
      await act(async () => {
        writeKeyboardPrefs({ backspaceSwipeDeleteWord: true });
      });
      await act(async () => {
        firePointer(bs, "pointerdown", 100);
        firePointer(bs, "pointermove", 40);
        firePointer(bs, "pointerup", 40);
      });
      expect(input.value).toBe("teh ");

      // Single-line input Enter dispatches keydown Enter fallback when no compose save handler is bound
      const enterBtn = kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-enter"]')!;
      await act(async () => {
        firePointer(enterBtn, "pointerdown", 10);
      });
      expect(enterListener).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("shows real English suggestions from en.json without auto-rewriting until tapped", async () => {
    writeKeyboardPrefs({ mode: "panga", language: "en" });
    const stop = startKeyboardInputModeManager();
    const ta = document.createElement("textarea");
    ta.value = "hel";
    document.body.appendChild(ta);

    await mountNode(<PangaKeyboard />);
    try {
      await act(async () => {
        ta.focus();
        ta.setSelectionRange(3, 3);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 80));
      });

      const slots = [0, 1, 2].map(
        (i) => host!.querySelector<HTMLButtonElement>(`[data-testid="panga-kb-suggestion-${i}"]`)!,
      );
      expect(slots.every(Boolean)).toBe(true);
      expect(host!.querySelector('[data-testid="panga-kb-tools-toggle"]')?.textContent?.trim()).toBe("Tools");
      const texts = slots.map((s) => s.textContent?.trim() ?? "");
      expect(texts.some((t) => t.startsWith("hel") && t.length > 3)).toBe(true);
      // Never rewrites automatically
      expect(ta.value).toBe("hel");

      const firstWord = texts.find((t) => t.length > 0)!;
      const firstBtn = slots.find((s) => s.textContent?.trim() === firstWord)!;
      await act(async () => {
        firstBtn.click();
      });
      expect(ta.value).toBe(`${firstWord} `);
    } finally {
      stop();
    }
  });

  it("swaps Suggestions for Tools in place with Customize Orb tools, hides floating bars/mic, and keeps focus & caret", async () => {
    writeKeyboardPrefs({ mode: "panga", language: "en" });
    updateOrbPrefs({ typingAssistantItems: ["word_back", "select_word", "undo", "redo"] });
    const stop = startKeyboardInputModeManager();
    const ta = document.createElement("textarea");
    ta.value = "hello world";
    document.body.appendChild(ta);

    await mountNode(
      <>
        <PangaKeyboard />
        <Orb />
      </>,
    );
    try {
      await act(async () => {
        ta.focus();
        ta.setSelectionRange(5, 5);
        publishComposeTarget(ta, "Reminder");
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 60));
      });

      // No floating typing strip or floating compose bar/mic while Panga keyboard is open
      expect(document.querySelector(".pg-orb-typing-strip")).toBeNull();
      expect(document.querySelector(".pg-orb-compose-bar")).toBeNull();

      // Open Tools row in place of suggestions
      const toolsBtn = host!.querySelector<HTMLButtonElement>('[data-testid="panga-kb-tools-toggle"]')!;
      await act(async () => {
        toolsBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      const toolsRow = host!.querySelector<HTMLElement>('[data-testid="panga-kb-tools-row"]')!;
      expect(toolsRow).not.toBeNull();
      expect(toolsRow.textContent).toContain("← Word");
      expect(toolsRow.textContent).toContain("Select");
      expect(toolsRow.textContent).toContain("Undo");
      expect(toolsRow.textContent).toContain("Redo");
      expect(document.activeElement).toBe(ta);
      expect(ta.selectionStart).toBe(5);

      // Still no floating typing bar or compose bar
      expect(document.querySelector(".pg-orb-typing-strip")).toBeNull();
      expect(document.querySelector(".pg-orb-compose-bar")).toBeNull();

      // Close Tools with × -> returns to suggestions with text & caret unchanged
      const closeBtn = toolsRow.querySelector<HTMLButtonElement>('[data-testid="panga-kb-tools-close"]')!;
      await act(async () => {
        closeBtn.click();
      });
      expect(host!.querySelector('[data-testid="panga-kb-tools-row"]')).toBeNull();
      expect(host!.querySelector('[data-testid="panga-kb-tools-toggle"]')).not.toBeNull();
      expect(document.activeElement).toBe(ta);
      expect(ta.value).toBe("hello world");
      expect(ta.selectionStart).toBe(5);
    } finally {
      clearComposeTarget();
      stop();
    }
  });

  it("populates and runs the Tools row even when the Orb is hidden", async () => {
    writeKeyboardPrefs({ mode: "panga", language: "en" });
    updateOrbPrefs({
      hidden: true,
      typingAssistantItems: ["word_back", "word_forward", "undo", "redo"],
    });
    const stop = startKeyboardInputModeManager();
    const ta = document.createElement("textarea");
    ta.value = "hello world";
    document.body.appendChild(ta);

    await mountNode(
      <>
        <Orb />
        <PangaKeyboard />
      </>,
    );

    try {
      await act(async () => {
        ta.focus();
        ta.setSelectionRange(11, 11);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      // Orb itself stays hidden
      expect(document.querySelector(".pg-orb")).toBeNull();

      // Open Tools row -> tools must still render and work
      const toolsBtn = host!.querySelector<HTMLButtonElement>('[data-testid="panga-kb-tools-toggle"]')!;
      await act(async () => {
        toolsBtn.click();
      });
      const toolsRow = host!.querySelector<HTMLElement>('[data-testid="panga-kb-tools-row"]')!;
      expect(toolsRow).not.toBeNull();
      expect(toolsRow.textContent).toContain("← Word");
      expect(toolsRow.textContent).toContain("Word →");
      expect(toolsRow.textContent).toContain("Undo");
      expect(toolsRow.textContent).toContain("Redo");

      const wordBackBtn = toolsRow.querySelector<HTMLButtonElement>('button[aria-label="Move cursor one word back"]')!;
      await act(async () => {
        wordBackBtn.click();
      });
      expect(document.activeElement).toBe(ta);
      expect(ta.selectionStart).toBe(6);
    } finally {
      clearComposeTarget();
      updateOrbPrefs({ hidden: false });
      stop();
    }
  });

  it("overrides global coarse-pointer 44px min-width inside #panga-keyboard without changing key height", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/panga-ui.css"), "utf8");
    expect(css).toMatch(/@media\s*\(pointer:\s*coarse\)[\s\S]*?#panga-keyboard\[data-panga-kb="true"\]\s+button[\s\S]*?min-width:\s*0/);
    expect(css).toMatch(/\.panga-kb-key\s*\{[\s\S]*?min-height:\s*44px/);
  });

  it("shows Loading words when word pack is unavailable during swipe and retries loading", async () => {
    vi.spyOn(predictMod, "loadPack").mockImplementation(() => new Promise(() => {}));
    writeKeyboardPrefs({ mode: "panga", language: "sw" });
    const stop = startKeyboardInputModeManager();
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);

    await mountNode(<PangaKeyboard />);
    try {
      await act(async () => {
        ta.focus();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });
      const grid = host!.querySelector<HTMLDivElement>(".panga-kb-alpha-wrap")!;
      grid.getBoundingClientRect = () =>
        ({ left: 0, top: 0, width: 360, height: 150, right: 360, bottom: 150, x: 0, y: 0, toJSON: () => {} }) as DOMRect;
      const hBtn = grid.querySelector<HTMLButtonElement>('button[data-kb-letter="h"]')!;
      await act(async () => {
        firePointer(hBtn, "pointerdown", 180, 75, 7);
        firePointer(grid, "pointermove", 90, 75, 7);
        firePointer(grid, "pointerup", 250, 75, 7);
      });
      expect(host!.querySelector('[data-testid="panga-kb-swipe-notice"]')?.textContent?.trim()).toBe("Loading words");
    } finally {
      stop();
    }
  });

  it("toggles Dev mode coding keys, supports Tools Save closing keyboard, and handles fast two-thumb typing", async () => {
    writeKeyboardPrefs({ mode: "panga", language: "en", numberRow: true, showSuggestions: true });
    const stop = startKeyboardInputModeManager();
    const ta = document.createElement("textarea");
    ta.value = "note";
    document.body.appendChild(ta);
    const onSave = vi.fn();

    await mountNode(<PangaKeyboard />);
    try {
      await act(async () => {
        ta.focus();
        ta.setSelectionRange(4, 4);
        publishComposeTarget(ta, "Note", { onSave });
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      let kb = host!.querySelector<HTMLElement>('[data-testid="panga-keyboard"]')!;

      // Fast two-thumb tap: second pointerdown before first pointerup emits BOTH letters
      const aBtn = kb.querySelector<HTMLButtonElement>('button[data-kb-letter="a"]')!;
      const bBtn = kb.querySelector<HTMLButtonElement>('button[data-kb-letter="b"]')!;
      await act(async () => {
        firePointer(aBtn, "pointerdown", 30, 80, 1);
        firePointer(bBtn, "pointerdown", 180, 120, 2);
        firePointer(bBtn, "pointerup", 180, 120, 2);
      });
      expect(ta.value).toBe("noteab");

      // Tools Save calls target onSave and closes the keyboard
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-tools-toggle"]')!.click();
      });
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-save"]')!.click();
      });
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(host!.querySelector('[data-testid="panga-keyboard"]')).toBeNull();
      expect(document.activeElement).not.toBe(ta);

      // Re-focus textarea and open Tools to verify Paste and Dev mode
      await act(async () => {
        ta.focus();
        await new Promise((r) => setTimeout(r, 20));
      });
      kb = host!.querySelector<HTMLElement>('[data-testid="panga-keyboard"]')!;
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-tools-toggle"]')!.click();
      });

      // Tools Paste inserts clipboard text at caret without closing the keyboard
      const readText = vi.fn().mockResolvedValue("!");
      Object.defineProperty(navigator, "clipboard", {
        value: { readText },
        configurable: true,
      });
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-paste"]')!.click();
        await new Promise((r) => setTimeout(r, 15));
      });
      expect(readText).toHaveBeenCalledTimes(1);
      expect(ta.value).toBe("noteab!");
      expect(host!.querySelector('[data-testid="panga-keyboard"]')).not.toBeNull();

      // Dev mode toggle exposes coding keys (including ~) and toggles back to Normal
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-dev-toggle"]')!.click();
      });
      expect(kb.getAttribute("data-layer")).toBe("dev");
      const openBrace = kb.querySelector<HTMLButtonElement>('button[data-kb-dev-key="{"]')!;
      const tildeBtn = kb.querySelector<HTMLButtonElement>('button[data-kb-dev-key="~"]')!;
      const tabBtn = kb.querySelector<HTMLButtonElement>('button[data-kb-dev-key="Tab"]')!;
      await act(async () => {
        firePointer(openBrace, "pointerdown", 10);
        firePointer(tildeBtn, "pointerdown", 10);
        firePointer(tabBtn, "pointerdown", 10);
      });
      expect(ta.value).toBe("noteab!{~\t");

      // Toggle Dev back to Normal typing
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-dev-toggle"]')!.click();
      });
      expect(kb.getAttribute("data-layer")).toBe("alpha");

      // Suggest toggle hides/shows suggestion bar
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-tools-close"]')!.click();
      });
      expect(kb.querySelector('[data-testid="panga-kb-suggestion-0"]')).not.toBeNull();
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-suggest-toggle"]')!.click();
      });
      expect(kb.querySelector('[data-testid="panga-kb-suggestion-0"]')).toBeNull();

      // Quick settings drawer toggles number row without closing keyboard
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-settings-toggle"]')!.click();
      });
      const qs = kb.querySelector<HTMLElement>('[data-testid="panga-kb-quick-settings"]')!;
      expect(qs).not.toBeNull();
      const numbersToggle = [...qs.querySelectorAll<HTMLButtonElement>("button")].find(
        (b) => b.textContent?.trim() === "Numbers",
      )!;
      await act(async () => {
        numbersToggle.click();
      });
      expect(kb.querySelector('[data-testid="panga-kb-number-row"]')).toBeNull();
      expect(document.activeElement).toBe(ta);

      // Floating mode: toggle on, clamp inside screen, resize floor, and dock back
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-float-toggle"]')!.click();
      });
      expect(kb.getAttribute("data-floating")).toBe("true");
      expect(document.documentElement.style.getPropertyValue(KEYBOARD_HEIGHT_VAR)).toBe("0px");
      expect(kb.querySelector('[data-testid="panga-kb-drag-handle"]')).not.toBeNull();
      expect(kb.querySelector('[data-testid="panga-kb-resize-handle"]')).not.toBeNull();

      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-dock-btn"]')!.click();
      });
      expect(kb.getAttribute("data-floating")).toBe("false");
    } finally {
      clearComposeTarget();
      stop();
    }
  });

  it("allows moving the floating keyboard partially off-screen while keeping a grabbable edge visible", async () => {
    // Initial default layout always opens centered inside the viewport
    const def = createDefaultFloatingLayout(360, 740, 48);
    expect(def.x).toBeGreaterThanOrEqual(FLOATING_EDGE_PAD_PX);
    expect(def.x + def.width).toBeLessThanOrEqual(360 - FLOATING_EDGE_PAD_PX);
    expect(def.y).toBeGreaterThanOrEqual(FLOATING_EDGE_PAD_PX);

    // Partial off-screen left, right, and bottom keep FLOATING_MIN_VISIBLE_PX reachable
    const offLeft = clampFloatingLayout({ floating: true, x: -999, y: 120, width: 344, keyHeight: 48 }, 360, 740, 330);
    expect(offLeft.x).toBe(-(344 - FLOATING_MIN_VISIBLE_PX));
    expect(offLeft.x + offLeft.width).toBe(FLOATING_MIN_VISIBLE_PX);

    const offRight = clampFloatingLayout({ floating: true, x: 999, y: 120, width: 344, keyHeight: 48 }, 360, 740, 330);
    expect(offRight.x).toBe(360 - FLOATING_MIN_VISIBLE_PX);

    const offBottom = clampFloatingLayout({ floating: true, x: 8, y: 999, width: 344, keyHeight: 48 }, 360, 740, 330);
    expect(offBottom.y).toBe(740 - FLOATING_MIN_VISIBLE_PX);

    // Top drag handle never disappears off the top edge
    const offTop = clampFloatingLayout({ floating: true, x: 8, y: -200, width: 344, keyHeight: 48 }, 360, 740, 330);
    expect(offTop.y).toBe(FLOATING_EDGE_PAD_PX);

    // Dragging floating keyboard downward past the bottom edge stays floating (does not snap back to docked)
    const origInnerW = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const origInnerH = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerWidth", { value: 360, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 740, configurable: true });

    writeKeyboardPrefs({ mode: "panga", language: "en" });
    const ta = document.createElement("textarea");
    document.body.appendChild(ta);
    const stop = startKeyboardInputModeManager();
    await mountNode(<PangaKeyboard />);
    try {
      await act(async () => {
        ta.focus();
      });
      const kb = host!.querySelector<HTMLElement>('[data-testid="panga-keyboard"]')!;
      await act(async () => {
        kb.querySelector<HTMLButtonElement>('[data-testid="panga-kb-float-toggle"]')!.click();
      });
      expect(kb.getAttribute("data-floating")).toBe("true");
      vi.spyOn(kb, "getBoundingClientRect").mockReturnValue({
        top: 380,
        bottom: 710,
        left: 8,
        right: 352,
        width: 344,
        height: 330,
        x: 8,
        y: 380,
        toJSON: () => ({}),
      });
      const handle = kb.querySelector<HTMLDivElement>('[data-testid="panga-kb-drag-handle"]')!;
      await act(async () => {
        firePointer(handle, "pointerdown", 120, 390, 7);
        firePointer(handle, "pointermove", 120, 620, 7);
        firePointer(handle, "pointerup", 120, 620, 7);
      });
      expect(kb.getAttribute("data-floating")).toBe("true");
      const saved = readKeyboardPrefs().floatingLayouts.portrait;
      expect(saved).toBeDefined();
      expect(saved!.y + 330).toBeGreaterThan(740);
      expect(saved!.y).toBeLessThanOrEqual(740 - FLOATING_MIN_VISIBLE_PX);
    } finally {
      clearComposeTarget();
      stop();
      if (origInnerW) Object.defineProperty(window, "innerWidth", origInnerW);
      if (origInnerH) Object.defineProperty(window, "innerHeight", origInnerH);
    }
  });

  it("hides tab and workspace scrollers while keyboard is open, tracks native keyboard shrink, and scrolls occluded fields above keyboard", async () => {
    const css = readFileSync(resolve("src/styles/panga-ui.css"), "utf8");
    expect(css).toContain(':root[data-panga-kb-open="true"] .sk-stacked-steppers');
    expect(css).toContain(':root[data-native-kb-open="true"] .sk-stacked-steppers');
    expect(css).toContain("scroll-padding-bottom: calc(var(--panga-kb-height, 0px) + 28px);");
    expect(css).toContain(':root[data-panga-kb-open="true"] .notes-toolbar');

    // Native keyboard detection via visualViewport shrink when Panga keyboard is disabled
    writeKeyboardPrefs({ mode: "native" });
    const origVv = Object.getOwnPropertyDescriptor(window, "visualViewport");
    const origInnerH = Object.getOwnPropertyDescriptor(window, "innerHeight");
    const listeners = new Map<string, () => void>();
    const fakeVv = {
      height: 760,
      offsetTop: 0,
      addEventListener: (ev: string, fn: () => void) => listeners.set(ev, fn),
      removeEventListener: (ev: string) => listeners.delete(ev),
    };
    Object.defineProperty(window, "visualViewport", { value: fakeVv, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 760, configurable: true });

    const input = document.createElement("input");
    input.type = "text";
    document.body.appendChild(input);

    const stop = startKeyboardInputModeManager();
    try {
      input.focus();
      expect(document.documentElement.getAttribute(NATIVE_KEYBOARD_OPEN_ATTR)).toBeNull();

      fakeVv.height = 420;
      listeners.get("resize")?.();
      expect(document.documentElement.getAttribute(NATIVE_KEYBOARD_OPEN_ATTR)).toBe("true");

      fakeVv.height = 760;
      listeners.get("resize")?.();
      expect(document.documentElement.getAttribute(NATIVE_KEYBOARD_OPEN_ATTR)).toBeNull();
    } finally {
      stop();
    }

    // Caret-aware scrolling keeps an occluded field above the docked Panga keyboard
    writeKeyboardPrefs({ mode: "panga", language: "en" });
    fakeVv.height = 760;
    const scrollBySpy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    const stop2 = startKeyboardInputModeManager();
    await mountNode(<PangaKeyboard />);
    try {
      vi.spyOn(input, "getBoundingClientRect").mockReturnValue({
        top: 620,
        bottom: 664,
        left: 16,
        right: 344,
        width: 328,
        height: 44,
        x: 16,
        y: 620,
        toJSON: () => ({}),
      });
      await act(async () => {
        input.focus();
      });
      const kb = host!.querySelector<HTMLElement>('[data-testid="panga-keyboard"]')!;
      vi.spyOn(kb, "getBoundingClientRect").mockReturnValue({
        top: 448,
        bottom: 760,
        left: 0,
        right: 360,
        width: 360,
        height: 312,
        x: 0,
        y: 448,
        toJSON: () => ({}),
      });
      await act(async () => {
        input.dispatchEvent(new Event("click", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(scrollBySpy).toHaveBeenCalled();
      const firstArg = scrollBySpy.mock.calls.at(-1)?.[0] as ScrollToOptions | undefined;
      expect(firstArg?.top).toBeGreaterThan(150);
    } finally {
      stop2();
      if (origVv) Object.defineProperty(window, "visualViewport", origVv);
      else delete (window as { visualViewport?: unknown }).visualViewport;
      if (origInnerH) Object.defineProperty(window, "innerHeight", origInnerH);
    }
  });

  it("enables scroll-past-bottom empty space while a text box is open and skips non-text inputs, tiny non-scrolling dialogs, and chat logs", async () => {
    const css = readFileSync(resolve("src/styles/panga-ui.css"), "utf8");
    expect(css).toContain("--text-overscroll-pad:");
    expect(css).toContain(':root[data-text-input-open="true"] body');
    expect(css).toContain(':root[data-text-input-open="true"] [data-text-overscroll="true"]');
    expect(css).toContain('.thought-editor-textarea');
    expect(css).toContain(':root[data-text-input-open="true"] .notes-body-input');

    const stop = startKeyboardInputModeManager();
    const wrap = document.createElement("div");
    wrap.style.overflowY = "auto";
    Object.defineProperty(wrap, "scrollHeight", { value: 900, configurable: true });
    Object.defineProperty(wrap, "clientHeight", { value: 400, configurable: true });
    const textInput = document.createElement("input");
    textInput.type = "text";
    wrap.appendChild(textInput);

    const tinyWrap = document.createElement("div");
    tinyWrap.style.overflowY = "auto";
    Object.defineProperty(tinyWrap, "scrollHeight", { value: 180, configurable: true });
    Object.defineProperty(tinyWrap, "clientHeight", { value: 180, configurable: true });
    const tinyInput = document.createElement("input");
    tinyInput.type = "text";
    tinyWrap.appendChild(tinyInput);

    const chatLog = document.createElement("div");
    chatLog.className = "assistant-log";
    chatLog.style.overflowY = "auto";
    Object.defineProperty(chatLog, "scrollHeight", { value: 900, configurable: true });
    Object.defineProperty(chatLog, "clientHeight", { value: 400, configurable: true });
    const chatInput = document.createElement("input");
    chatInput.type = "text";
    chatLog.appendChild(chatInput);

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";

    document.body.append(wrap, tinyWrap, chatLog, checkbox);
    try {
      // Focusing a checkbox does not activate scroll-past-bottom editing mode.
      checkbox.focus();
      expect(document.documentElement.hasAttribute("data-text-input-open")).toBe(false);

      // Focusing a text input inside a scrollable sheet marks both root and that sheet.
      textInput.focus();
      expect(document.documentElement.getAttribute("data-text-input-open")).toBe("true");
      expect(wrap.getAttribute("data-text-overscroll")).toBe("true");

      // Non-scrollable tiny dialog does not get stretched.
      tinyInput.focus();
      expect(document.documentElement.getAttribute("data-text-input-open")).toBe("true");
      expect(tinyWrap.hasAttribute("data-text-overscroll")).toBe(false);
      expect(wrap.hasAttribute("data-text-overscroll")).toBe(false);

      // Chat log is intentionally excluded so latest messages stay anchored to bottom.
      chatInput.focus();
      expect(document.documentElement.getAttribute("data-text-input-open")).toBe("true");
      expect(chatLog.hasAttribute("data-text-overscroll")).toBe(false);

      // Blurring clears the attribute after the brief tap-safety debounce.
      chatInput.blur();
      await act(async () => {
        await new Promise((r) => setTimeout(r, 150));
      });
      expect(document.documentElement.hasAttribute("data-text-input-open")).toBe(false);
    } finally {
      wrap.remove();
      tinyWrap.remove();
      chatLog.remove();
      checkbox.remove();
      stop();
    }
  });
});

describe("matchSwipeWord (real EN and SW packs)", () => {
  it("matches common English words in top 3", () => {
    const matchesHello = matchSwipeWord(syntheticSwipePath("hello"), enPack, {}, 3);
    expect(matchesHello).toContain("hello");

    const matchesWorld = matchSwipeWord(syntheticSwipePath("world"), enPack, {}, 3);
    expect(matchesWorld).toContain("world");
  });

  it("matches common Kiswahili words in top 3", () => {
    const matches = matchSwipeWord(syntheticSwipePath("karibu"), swPack, {}, 3);
    expect(matches).toContain("karibu");
  });

  it("accepts slightly inaccurate start and end points near neighbour keys while ranking exact matches higher", () => {
    // Slightly shift the start of "hello" toward "j" and the end toward "p"
    const shiftedHello = syntheticSwipePath("hello").map((pt, idx, arr) => {
      if (idx === 0) return { x: pt.x + 0.65, y: pt.y }; // closer to 'j'
      if (idx === arr.length - 1) return { x: pt.x + 0.65, y: pt.y }; // closer to 'p'
      return pt;
    });
    expect(matchSwipeWord(shiftedHello, enPack, {}, 3)).toContain("hello");

    // Slightly shift start/end of Kiswahili "karibu"
    const shiftedKaribu = syntheticSwipePath("karibu").map((pt, idx, arr) => {
      if (idx === 0) return { x: pt.x + 0.62, y: pt.y }; // closer to 'l'
      if (idx === arr.length - 1) return { x: pt.x + 0.62, y: pt.y }; // closer to 'i'
      return pt;
    });
    expect(matchSwipeWord(shiftedKaribu, swPack, {}, 3)).toContain("karibu");

    // Exact endpoint match ranks first
    const exactWorld = matchSwipeWord(syntheticSwipePath("world"), enPack, {}, 3);
    expect(exactWorld[0]).toBe("world");
    // Sanity check QWERTY center lookup
    expect(QWERTY_KEY_CENTERS.h).toBeDefined();
  });
});

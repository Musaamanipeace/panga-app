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
  startKeyboardInputModeManager,
} from "../keyboardInputMode";
import {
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

    const checkboxes = [...host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(checkboxes[0].checked).toBe(false); // backspace swipe-left delete word off by default
    await act(async () => {
      checkboxes[0].click();
    });
    expect(readKeyboardPrefs().backspaceSwipeDeleteWord).toBe(true);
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
      expect(bottomLabels).toEqual(["123", "EN", ",", "English", ".", "↵", "⌄"]);
      expect(kb2!.querySelector('[data-testid="panga-kb-native"]')).toBeNull();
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

      const slots = [0, 1].map(
        (i) => host!.querySelector<HTMLButtonElement>(`[data-testid="panga-kb-suggestion-${i}"]`)!,
      );
      expect(host!.querySelector('[data-testid="panga-kb-suggestion-2"]')).toBeNull();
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

import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ScrollSelector from "../ScrollSelector";
import ManageDialog from "../ManageDialog";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.restoreAllMocks();
});

describe("ScrollSelector", () => {
  const items = [
    { id: "home", label: "Home" },
    { id: "taskflow", label: "TaskFlow" },
    { id: "notes", label: "Notes" },
    { id: "lists", label: "Lists" },
  ];

  it("renders chips without arrows or captions, marks active chip, and handles inactive/active taps", async () => {
    const onSelect = vi.fn();
    const onActiveClick = vi.fn();
    const onAdd = vi.fn();

    await act(async () => {
      root.render(
        <ScrollSelector
          items={items}
          activeId="notes"
          ariaLabel="Tabs"
          testId="test-scroll"
          onSelect={onSelect}
          onActiveClick={onActiveClick}
          labelAction={{ label: "Spaces", testId: "label-chip", onClick: vi.fn() }}
          addAction={{ ariaLabel: "New workspace", testId: "add-chip", onClick: onAdd }}
        />
      );
    });

    const chips = host.querySelectorAll<HTMLButtonElement>(".sk-scroll-chip");
    expect(chips.length).toBe(4);
    expect(host.querySelector(".sk-scroll-track [data-testid='add-chip']")).toBeNull();
    expect(host.querySelector(".sk-scroll-lead [data-testid='label-chip']")?.textContent).toBe("Spaces");
    expect(host.querySelector(".sk-scroll-lead [data-testid='add-chip']")).not.toBeNull();
    expect(host.textContent).not.toContain("of 4");
    expect(host.querySelector('[aria-label="Previous tab"]')).toBeNull();
    expect(host.querySelector('[aria-label="Next tab"]')).toBeNull();

    const activeChip = host.querySelector<HTMLButtonElement>('[data-chip-id="notes"]')!;
    expect(activeChip.classList.contains("sk-scroll-chip-active")).toBe(true);
    expect(activeChip.getAttribute("aria-current")).toBe("page");
    expect(activeChip.getAttribute("aria-haspopup")).toBe("dialog");

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-chip-id="taskflow"]')!.click();
    });
    expect(onSelect).toHaveBeenCalledWith("taskflow");
    expect(onActiveClick).not.toHaveBeenCalled();

    await act(async () => {
      activeChip.click();
    });
    expect(onActiveClick).toHaveBeenCalledTimes(1);
    expect(onActiveClick).toHaveBeenCalledWith(activeChip);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="add-chip"]')!.click();
    });
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("centers the active chip smoothly normally and instantly with prefers-reduced-motion", async () => {
    const scrollToSpy = vi.fn();
    let reduceMotion = false;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query.includes("prefers-reduced-motion") ? reduceMotion : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    const { rerender } = {
      rerender: async (activeId: string) => {
        await act(async () => {
          root.render(
            <ScrollSelector
              items={items}
              activeId={activeId}
              ariaLabel="Tabs"
              testId="test-scroll"
              onSelect={() => {}}
              onActiveClick={() => {}}
            />
          );
        });
      },
    };

    await rerender("home");
    const track = host.querySelector<HTMLDivElement>(".sk-scroll-track")!;
    Object.defineProperty(track, "clientWidth", { value: 200, configurable: true });
    Object.defineProperty(track, "scrollWidth", { value: 600, configurable: true });
    track.scrollTo = scrollToSpy;

    const listsChip = host.querySelector<HTMLButtonElement>('[data-chip-id="lists"]')!;
    Object.defineProperty(listsChip, "offsetLeft", { value: 260, configurable: true });
    Object.defineProperty(listsChip, "offsetWidth", { value: 80, configurable: true });

    scrollToSpy.mockClear();
    reduceMotion = false;
    await rerender("lists");
    // center = 260 + 40 - 100 = 200
    expect(scrollToSpy).toHaveBeenCalledWith({ left: 200, behavior: "smooth" });

    scrollToSpy.mockClear();
    reduceMotion = true;
    const notesChip = host.querySelector<HTMLButtonElement>('[data-chip-id="notes"]')!;
    Object.defineProperty(notesChip, "offsetLeft", { value: 180, configurable: true });
    Object.defineProperty(notesChip, "offsetWidth", { value: 80, configurable: true });
    await rerender("notes");
    // center = 180 + 40 - 100 = 120
    expect(scrollToSpy).toHaveBeenCalledWith({ left: 120, behavior: "auto" });
  });

  it("uses track-relative bounding rects so short chips like Lists are never scrolled behind the leading label card", async () => {
    const scrollToSpy = vi.fn();
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn(() => ({
        matches: false,
        media: "",
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    await act(async () => {
      root.render(
        <ScrollSelector
          items={items}
          activeId="home"
          ariaLabel="Tabs"
          testId="test-scroll"
          labelAction={{ label: "Tabs", testId: "tab-label", onClick: vi.fn() }}
          onSelect={() => {}}
          onActiveClick={() => {}}
        />
      );
    });

    const track = host.querySelector<HTMLDivElement>(".sk-scroll-track")!;
    Object.defineProperty(track, "clientWidth", { value: 260, configurable: true });
    Object.defineProperty(track, "scrollWidth", { value: 600, configurable: true });
    Object.defineProperty(track, "scrollLeft", { value: 0, configurable: true, writable: true });
    track.scrollTo = scrollToSpy;
    track.getBoundingClientRect = () =>
      ({ left: 116, right: 376, width: 260, top: 0, bottom: 48, height: 48, x: 116, y: 0, toJSON: () => ({}) }) as DOMRect;

    const listsChip = host.querySelector<HTMLButtonElement>('[data-chip-id="lists"]')!;
    // Simulate broken offsetParent offset that includes the 116px leading label card.
    Object.defineProperty(listsChip, "offsetLeft", { value: 200, configurable: true });
    Object.defineProperty(listsChip, "offsetWidth", { value: 64, configurable: true });
    listsChip.getBoundingClientRect = () =>
      ({ left: 200, right: 264, width: 64, top: 0, bottom: 44, height: 44, x: 200, y: 0, toJSON: () => ({}) }) as DOMRect;

    scrollToSpy.mockClear();
    await act(async () => {
      root.render(
        <ScrollSelector
          items={items}
          activeId="lists"
          ariaLabel="Tabs"
          testId="test-scroll"
          labelAction={{ label: "Tabs", testId: "tab-label", onClick: vi.fn() }}
          onSelect={() => {}}
          onActiveClick={() => {}}
        />
      );
    });

    // Track-relative left is 200 - 116 = 84, width 64 inside 260px track -> targetLeft clamps to 0 (fully visible).
    expect(scrollToSpy).toHaveBeenCalledWith({ left: 0, behavior: "smooth" });
  });
});

describe("ManageDialog", () => {
  it("opens as modal dialog, focuses first control, traps Tab, closes via x/backdrop/Esc/Back, and returns focus", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const triggerRef = useRef<HTMLButtonElement>(null);
      return (
        <div>
          <button
            ref={triggerRef}
            type="button"
            data-testid="open-trigger"
            onClick={() => setOpen(true)}
          >
            Open
          </button>
          <ManageDialog
            open={open}
            title="Test dialog"
            testId="test-dlg"
            returnFocusTo={triggerRef.current}
            onClose={() => setOpen(false)}
          >
            <button type="button" data-testid="first-btn">
              First
            </button>
            <button type="button" data-testid="last-btn">
              Last
            </button>
          </ManageDialog>
        </div>
      );
    }

    await act(async () => {
      root.render(<Harness />);
    });

    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="open-trigger"]')!;
    trigger.focus();

    await act(async () => {
      trigger.click();
      await new Promise((r) => setTimeout(r, 15));
    });

    const dlg = document.body.querySelector<HTMLElement>('[data-testid="test-dlg"]')!;
    expect(dlg).not.toBeNull();
    expect(dlg.getAttribute("role")).toBe("dialog");
    expect(dlg.getAttribute("aria-modal")).toBe("true");

    const closeBtn = dlg.querySelector<HTMLButtonElement>(".sk-manage-close")!;
    const lastBtn = dlg.querySelector<HTMLButtonElement>('[data-testid="last-btn"]')!;
    expect(document.activeElement).toBe(closeBtn);

    // Tab wraps from last -> first (close button)
    lastBtn.focus();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(closeBtn);

    // Shift+Tab wraps from first -> last
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })
      );
    });
    expect(document.activeElement).toBe(lastBtn);

    // Escape closes and returns focus to trigger
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(document.body.querySelector('[data-testid="test-dlg"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Backdrop click closes
    await act(async () => {
      trigger.click();
      await new Promise((r) => setTimeout(r, 15));
    });
    const backdrop = document.body.querySelector<HTMLElement>('[data-testid="test-dlg-backdrop"]')!;
    await act(async () => {
      backdrop.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(document.body.querySelector('[data-testid="test-dlg"]')).toBeNull();

    // Phone Back (popstate) closes without leaving screen
    await act(async () => {
      trigger.click();
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(document.body.querySelector('[data-testid="test-dlg"]')).not.toBeNull();
    await act(async () => {
      window.history.replaceState({}, "");
      window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(document.body.querySelector('[data-testid="test-dlg"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

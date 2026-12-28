import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetGuestSession } from "../../auth/session";
import { collectHomeTabCounts } from "../../data/homeTabCounts";
import { addThought, listThoughts } from "../../data/thoughts";
import PangaHome from "../../pages/PangaHome";
import { getModalScrollLockCountForTests } from "../../utils/modalScrollLock";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function settle(ms = 60) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

beforeEach(async () => {
  localStorage.clear();
  await resetGuestSession();
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
});

describe("Thoughts tab", () => {
  it("renders Thoughts train header with inline Add button opening the editor (no permanent input row) and saves new thoughts", async () => {
    await addThought("Plan weekend hike");
    await addThought("Call dentist Monday");

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Thoughts"]}>
          <Routes>
            <Route path="/home" element={<PangaHome />} />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle(120);

    expect(host.querySelector(".thought-panel-overlay")).toBeNull();
    expect(host.querySelector(".thoughts-tab-surface")).not.toBeNull();
    expect(host.querySelector(".thought-input-row")).toBeNull();
    expect(host.querySelector(".thought-tab-title-row h2")?.textContent).toBe("Thoughts train");
    expect(getModalScrollLockCountForTests()).toBe(0);
    expect(host.querySelector('[data-testid="tab-selector"] .sk-scroll-chip-active')?.textContent).toBe("Thoughts");
    expect(host.textContent).toContain("Plan weekend hike");
    expect(host.textContent).toContain("Call dentist Monday");

    const counts = await collectHomeTabCounts();
    expect(counts.Thoughts).toBe(2);

    // Tapping Add next to the title immediately opens the editor sheet
    const addBtn = host.querySelector<HTMLButtonElement>('.thought-tab-title-row button[aria-label="Add thought"]')!;
    expect(addBtn).not.toBeNull();
    await act(async () => {
      addBtn.click();
    });
    await settle(40);
    const textarea = host.querySelector<HTMLTextAreaElement>('.thought-editor-sheet textarea')!;
    expect(textarea).not.toBeNull();
    const taSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      taSetter.call(textarea, "Pack trail snacks");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveBtn = [...host.querySelectorAll<HTMLButtonElement>(".thought-editor-sheet button")].find(
      (b) => b.textContent?.trim() === "Add thought" || b.textContent?.trim() === "Save" || b.textContent?.trim() === "Add"
    )!;
    await act(async () => {
      saveBtn.click();
    });
    await settle(80);
    const saved = await listThoughts();
    expect(saved.some((t) => t.text === "Pack trail snacks")).toBe(true);
  });

  it("replaces Work on this when free with a Star toggle button", async () => {
    await addThought("Learn shader math");
    await addThought("Buy milk");

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Thoughts"]}>
          <Routes>
            <Route path="/home" element={<PangaHome />} />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle(120);

    expect(host.textContent).not.toContain("Work on this when free");
    expect(host.textContent).not.toContain("Free now?");

    const rows = [...host.querySelectorAll<HTMLLIElement>(".thought-list-row")];
    const shaderRow = rows.find((r) => r.textContent?.includes("Learn shader math"))!;
    const starBtn = shaderRow.querySelector<HTMLButtonElement>('button[aria-label="Star thought"]')!;
    expect(starBtn).not.toBeNull();
    expect(starBtn.getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      starBtn.click();
    });
    await settle(80);

    const updated = await listThoughts();
    expect(updated.find((t) => t.text === "Learn shader math")?.starred).toBe(true);
    expect(updated.find((t) => t.text === "Buy milk")?.starred).toBeFalsy();

    const updatedShaderRow = [...host.querySelectorAll<HTMLLIElement>(".thought-list-row")].find((r) =>
      r.textContent?.includes("Learn shader math")
    )!;
    const unstarBtn = updatedShaderRow.querySelector<HTMLButtonElement>('button[aria-label="Unstar thought"]')!;
    expect(unstarBtn.getAttribute("aria-pressed")).toBe("true");

    // Filter to Starred thoughts -> only "Learn shader math" shows
    const starredFilterBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Starred thoughts"]')!;
    expect(starredFilterBtn.textContent).toContain("Starred (1)");
    await act(async () => {
      starredFilterBtn.click();
    });
    await settle(40);
    expect(starredFilterBtn.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelectorAll(".thought-list-row")).toHaveLength(1);
    expect(host.textContent).toContain("Learn shader math");
    expect(host.textContent).not.toContain("Buy milk");

    // Unstarring while filtered shows the empty starred message
    const activeUnstarBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Unstar thought"]')!;
    await act(async () => {
      activeUnstarBtn.click();
    });
    await settle(80);
    expect(host.querySelectorAll(".thought-list-row")).toHaveLength(0);
    expect(host.textContent).toContain("No starred thoughts yet");

    // Switching back to All shows both thoughts again
    const allFilterBtn = [...host.querySelectorAll<HTMLButtonElement>(".thought-filter-bar button")].find(
      (b) => b.textContent?.trim() === "All"
    )!;
    await act(async () => {
      allFilterBtn.click();
    });
    await settle(40);
    expect(allFilterBtn.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelectorAll(".thought-list-row")).toHaveLength(2);
    expect(host.textContent).toContain("Buy milk");
  });

  it("places caret after tapped word and reuses Notes formatting toolbar and Preview", async () => {
    await addThought("Draft pitch deck tonight");

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Thoughts"]}>
          <Routes>
            <Route path="/home" element={<PangaHome />} />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle(120);

    // Tap "pitch" word token -> caret should land right after "Draft pitch" (index 11)
    const spans = [...host.querySelectorAll<HTMLSpanElement>('[data-word-token="1"]')];
    const pitchSpan = spans.find((s) => s.textContent === "pitch")!;
    await act(async () => {
      pitchSpan.click();
    });
    await settle(40);

    const ta = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit thought text"]')!;
    expect(ta).not.toBeNull();
    expect(ta.selectionStart).toBe(11);
    expect(ta.selectionEnd).toBe(11);

    // Select "pitch" (6..11) and click Bold from reused Notes toolbar
    await act(async () => {
      ta.setSelectionRange(6, 11);
      host!.querySelector<HTMLButtonElement>('.thought-editor-sheet button[aria-label="Bold"]')!.click();
    });
    await settle(30);
    expect(ta.value).toBe("Draft **pitch** deck tonight");

    // Toggle Preview tab from reused Notes toolbar -> renders <strong>pitch</strong>
    const previewTab = [
      ...host.querySelectorAll<HTMLButtonElement>('.thought-editor-sheet [role="tablist"][aria-label="Editor view mode"] button[role="tab"]'),
    ].find((b) => b.textContent?.trim() === "Preview")!;
    await act(async () => {
      previewTab.click();
    });
    await settle(30);
    const preview = host.querySelector('.notes-preview-pane[aria-label="Thought preview"]')!;
    expect(preview).not.toBeNull();
    expect(preview.querySelector("strong")?.textContent).toBe("pitch");

    // Verify ProofreadTrigger is not duplicated inside ThoughtEditorSheet
    const proofreadBtns = [...host.querySelectorAll<HTMLButtonElement>(".thought-editor-sheet button")].filter((b) =>
      b.textContent?.includes("Grammar & Spelling")
    );
    expect(proofreadBtns).toHaveLength(1);

    // Collapsible Format toggle hides tool buttons while keeping Edit/Preview visible and persists state
    const formatToggle = host.querySelector<HTMLButtonElement>(".thought-editor-sheet .notes-toolbar-toggle")!;
    const toolsPanel = host.querySelector<HTMLElement>(".thought-editor-sheet .notes-toolbar-tools")!;
    expect(formatToggle.getAttribute("aria-expanded")).toBe("true");
    expect(toolsPanel.hidden).toBe(false);
    await act(async () => {
      formatToggle.click();
    });
    expect(formatToggle.getAttribute("aria-expanded")).toBe("false");
    expect(toolsPanel.hidden).toBe(true);
    expect(window.localStorage.getItem("panga_note_toolbar_collapsed_v1")).toBe("1");
    expect(host.querySelector('.thought-editor-sheet [role="tablist"][aria-label="Editor view mode"]')).not.toBeNull();
    await act(async () => {
      formatToggle.click();
    });
    expect(formatToggle.getAttribute("aria-expanded")).toBe("true");
    expect(toolsPanel.hidden).toBe(false);
    window.localStorage.removeItem("panga_note_toolbar_collapsed_v1");
  });

  it("presents all workspace thoughts directly on the Thoughts tab (no 25 or 80 item cutoff) and keeps the editor scrollable behind the keyboard", async () => {
    for (let i = 1; i <= 85; i += 1) {
      await addThought(`Thought entry number ${i}`);
    }

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Thoughts"]}>
          <Routes>
            <Route path="/home" element={<PangaHome />} />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle(220);

    expect(host.querySelectorAll(".thought-list-row")).toHaveLength(85);
    expect(host.textContent).not.toContain("Show more");

    const pangaCss = readFileSync(resolve(process.cwd(), "src/styles/panga-ui.css"), "utf8");
    expect(pangaCss).toMatch(/\.thought-editor-sheet\s*\{[^}]*overflow-y:\s*auto;/);
    expect(pangaCss).toMatch(/:root\[data-panga-kb-open="true"\]\s+\.thought-editor-sheet\s+\.thought-editor-body[\s\S]*?overflow:\s*visible;/);
  });

  it("keeps Thought train sections, filter bar, cards, and meta/actions clearly divided", async () => {
    await addThought("Check visual separation");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={["/home?tab=Thoughts"]}>
          <Routes>
            <Route path="/home" element={<PangaHome />} />
          </Routes>
        </MemoryRouter>
      );
    });
    await settle(160);

    const row = host.querySelector(".thought-list-row")!;
    const meta = row.querySelector(".thought-row-meta");
    const actionsBar = row.querySelector(".card-actions-bar");
    expect(meta).not.toBeNull();
    expect(actionsBar).not.toBeNull();
    expect(meta!.contains(actionsBar)).toBe(false);

    const indexCss = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");
    const pangaCss = readFileSync(resolve(process.cwd(), "src/styles/panga-ui.css"), "utf8");
    expect(indexCss).toMatch(/\.thought-panel\s*\{[^}]*gap:\s*14px;/);
    expect(indexCss).toMatch(/\.thought-input-row\s*\{[^}]*border-bottom:\s*1px solid/);
    expect(pangaCss).toMatch(/\.thoughts-tab-surface\s+\.thought-list\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*gap:\s*12px;/);
    expect(pangaCss).toMatch(/\.thought-row-actions\s*\{[^}]*border-top:\s*1px solid/);
  });
});

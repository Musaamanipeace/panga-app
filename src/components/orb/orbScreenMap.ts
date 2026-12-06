export interface MappedExpandable {
  id: string;
  label: string;
  expanded: boolean;
  toggle: () => void;
}

export interface MappedClosable {
  id: string;
  label: string;
  close: () => void;
}

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.hasAttribute("hidden")) return false;
  if (el.style?.display === "none" || el.style?.visibility === "hidden") return false;
  // Walk up ancestors to catch hidden sections/backdrops without relying strictly on layout in jsdom
  let cur: HTMLElement | null = el;
  while (cur) {
    if (cur.hasAttribute("hidden")) return false;
    if (cur.style?.display === "none") return false;
    cur = cur.parentElement;
  }
  return true;
}

function cleanText(raw: string | null | undefined): string {
  return (raw ?? "")
    .replace(/[▾▸⌄⌃▼▲▶◀+×]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function describeExpandable(el: HTMLElement, index: number): string {
  if (el.classList.contains("workspace-trigger")) return "Workspace switcher";
  if (el.classList.contains("notes-folders-trigger")) return "Notes folders panel";
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria && aria.length > 1) return aria;
  const text = cleanText(el.textContent);
  if (el.closest(".header-popover-wrap")) {
    if (/^tabs$/i.test(text)) return "Header Tabs menu";
    if (/^menu$/i.test(text)) return "Header Menu";
    if (text) return `Header ${text}`;
  }
  if (text && text.length <= 42) {
    if (/^new$/i.test(text) && el.closest('[aria-label="Task lists"]')) return "New task list form";
    if (/^new$/i.test(text) && el.closest('[aria-label="Lists"]')) return "New list form";
    return text;
  }
  const region = el.closest<HTMLElement>("[aria-label], section, aside, article");
  const regionLabel = region?.getAttribute("aria-label")?.trim();
  if (regionLabel) return `${regionLabel} toggle`;
  return `Expandable section ${index + 1}`;
}

export function scanExpandables(): MappedExpandable[] {
  if (typeof document === "undefined") return [];
  const seen = new Set<string>();
  const results: MappedExpandable[] = [];
  const nodes = [...document.querySelectorAll<HTMLElement>("[aria-expanded]")];
  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i];
    if (el.closest("[data-orb-ui]")) continue;
    if ((el as HTMLButtonElement).disabled) continue;
    if (!isElementVisible(el)) continue;
    const rawVal = el.getAttribute("aria-expanded");
    if (rawVal !== "true" && rawVal !== "false") continue;
    const expanded = rawVal === "true";
    const baseLabel = describeExpandable(el, i);
    const label = seen.has(baseLabel) ? `${baseLabel} (${results.length + 1})` : baseLabel;
    seen.add(label);
    results.push({
      id: `exp-${i}-${baseLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      label,
      expanded,
      toggle: () => {
        el.click();
      },
    });
  }
  return results;
}

function closeByButtonOrEvent(root: HTMLElement, fallbackAction?: () => void) {
  const closeBtn =
    root.querySelector<HTMLButtonElement>("button.modal-close-x") ??
    [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => {
      const lbl = (b.getAttribute("aria-label") || b.textContent || "").trim().toLowerCase();
      return lbl === "close" || lbl.startsWith("close ") || lbl === "dismiss";
    });
  if (closeBtn) {
    closeBtn.click();
    return;
  }
  fallbackAction?.();
}

export function scanClosableOverlays(): MappedClosable[] {
  if (typeof document === "undefined") return [];
  const items: MappedClosable[] = [];
  const seenLabels = new Set<string>();

  const pushUnique = (item: MappedClosable) => {
    if (seenLabels.has(item.label)) return;
    seenLabels.add(item.label);
    items.push(item);
  };

  const editor = document.querySelector<HTMLElement>(".thought-editor-sheet");
  if (editor && isElementVisible(editor)) {
    pushUnique({
      id: "close-thought-editor",
      label: "Thought editor",
      close: () => window.dispatchEvent(new CustomEvent("panga-thought-editor-command", { detail: { action: "close" } })),
    });
  }

  const thoughtTrain = document.querySelector<HTMLElement>(".thought-panel");
  if (thoughtTrain && isElementVisible(thoughtTrain)) {
    pushUnique({
      id: "close-thought-train",
      label: "Thought train",
      close: () => window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "thought_train", action: "close" } })),
    });
  }

  const assistant = document.querySelector<HTMLElement>("#assistant-panel, .assistant-sheet");
  if (assistant && isElementVisible(assistant)) {
    pushUnique({
      id: "close-assistant",
      label: "Assistant chat",
      close: () => window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "assistant", action: "close" } })),
    });
  }

  const search = document.querySelector<HTMLElement>(".search-overlay");
  if (search && isElementVisible(search)) {
    pushUnique({
      id: "close-search",
      label: "Global search",
      close: () => window.dispatchEvent(new CustomEvent("panga-context-action", { detail: { domain: "search", action: "close" } })),
    });
  }

  const wsMenu = document.querySelector<HTMLElement>(".workspace-menu");
  if (wsMenu && isElementVisible(wsMenu)) {
    pushUnique({
      id: "close-workspace-menu",
      label: "Workspace selector",
      close: () => closeByButtonOrEvent(wsMenu, () => window.dispatchEvent(new CustomEvent("panga-close-overlays"))),
    });
  }

  const notesFolders = document.querySelector<HTMLElement>('.notes-folders-panel[data-open="true"]');
  if (notesFolders && isElementVisible(notesFolders)) {
    pushUnique({
      id: "close-notes-folders",
      label: "Notes folders panel",
      close: () => {
        const trigger = document.querySelector<HTMLButtonElement>('.notes-folders-trigger[aria-expanded="true"]');
        if (trigger) trigger.click();
        else closeByButtonOrEvent(notesFolders);
      },
    });
  }

  for (const pop of document.querySelectorAll<HTMLElement>(".header-popover")) {
    if (!isElementVisible(pop)) continue;
    const lbl = pop.getAttribute("aria-label") || "Header menu";
    pushUnique({
      id: `close-${lbl.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      label: lbl,
      close: () => closeByButtonOrEvent(pop, () => window.dispatchEvent(new CustomEvent("panga-close-overlays"))),
    });
  }

  const picker = document.querySelector<HTMLElement>(".shortcuts-picker");
  if (picker && isElementVisible(picker)) {
    pushUnique({
      id: "close-shortcuts-picker",
      label: "Quick link picker",
      close: () => {
        const btn = document.querySelector<HTMLButtonElement>('.shortcuts-actions button[aria-expanded="true"]');
        btn?.click();
      },
    });
  }

  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
  for (let i = 0; i < dialogs.length; i += 1) {
    const dlg = dialogs[i];
    if (dlg.closest("[data-orb-ui]") || !isElementVisible(dlg)) continue;
    if (
      dlg.classList.contains("thought-panel") ||
      dlg.classList.contains("thought-editor-sheet") ||
      dlg.classList.contains("assistant-sheet") ||
      dlg.classList.contains("search-overlay") ||
      dlg.classList.contains("workspace-menu") ||
      dlg.classList.contains("header-popover")
    ) {
      continue;
    }
    const label = dlg.getAttribute("aria-label")?.trim() || `Dialog ${i + 1}`;
    pushUnique({
      id: `close-dialog-${i}`,
      label,
      close: () => closeByButtonOrEvent(dlg, () => window.dispatchEvent(new CustomEvent("panga-close-overlays"))),
    });
  }

  return items;
}

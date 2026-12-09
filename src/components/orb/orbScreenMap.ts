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

export type ScreenTargetKind = "button" | "input" | "toggle" | "link";

export interface TargetRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ScreenHighlightTarget {
  id: string;
  element: HTMLElement;
  kind: ScreenTargetKind;
  label: string;
  rect: TargetRect;
}

const LAYER_SELECTOR = [
  '[aria-modal="true"]',
  '[role="dialog"]',
  ".confirm-dialog",
  ".confirm-backdrop",
  ".drive-review-dialog",
  ".rem-alert-banner",
  ".global-prompt-banner",
  ".ref-picker-modal",
  ".move-workspace-modal",
  ".thought-editor-sheet",
  ".thought-panel",
  ".assistant-sheet",
  "#assistant-panel",
  ".search-overlay",
  ".workspace-menu",
  ".sk-tab-menu",
  ".header-popover",
  '.notes-folders-panel[data-open="true"]',
  ".sk-bottom-panel",
  ".sk-card-menu",
  ".shortcuts-picker",
  ".modal",
  ".drawer-panel",
].join(", ");

const INTERACTIVE_SELECTOR = [
  "button",
  "a[href]",
  'input:not([type="hidden"])',
  "textarea",
  "select",
  "summary",
  '[role="button"]',
  '[role="link"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="menuitem"]',
  '[role="radio"]',
  '[role="tab"]',
  "[aria-expanded]",
  "[aria-pressed]",
].join(", ");

function hasDocumentLayout(): boolean {
  if (typeof document === "undefined" || !document.body) return false;
  const r = document.body.getBoundingClientRect();
  return r.width > 0 || r.height > 0;
}

function getSafeComputedStyle(el: HTMLElement): CSSStyleDeclaration | null {
  try {
    return typeof window !== "undefined" ? window.getComputedStyle(el) : null;
  } catch {
    return null;
  }
}

function isElementVisible(el: HTMLElement, checkLayoutRect = false): boolean {
  if (!el.isConnected) return false;
  let cur: HTMLElement | null = el;
  while (cur) {
    if (cur.hasAttribute("hidden")) return false;
    if (cur.getAttribute("aria-hidden") === "true") return false;
    if (cur.classList.contains("sr-only")) return false;
    if (cur.style?.display === "none" || cur.style?.visibility === "hidden" || cur.style?.opacity === "0") {
      return false;
    }
    if (cur.classList.contains("notes-folders-panel") && cur.getAttribute("data-open") !== "true") {
      return false;
    }
    const cs = getSafeComputedStyle(cur);
    if (cs) {
      if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
    }
    cur = cur.parentElement;
  }
  if (checkLayoutRect && hasDocumentLayout()) {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 && r.height <= 1) return false;
  }
  return true;
}

function isElementDisabled(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement | HTMLInputElement).disabled) return true;
  if (el.getAttribute("aria-disabled") === "true") return true;
  if (el.hasAttribute("disabled")) return true;
  return false;
}

function cleanText(raw: string | null | undefined): string {
  return (raw ?? "")
    .replace(/[▾▸⌄⌃▼▲▶◀+×]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function layerSemanticPriority(el: HTMLElement): number {
  if (
    el.classList.contains("confirm-dialog") ||
    el.classList.contains("confirm-backdrop") ||
    el.classList.contains("drive-review-dialog")
  ) {
    return 500;
  }
  if (el.classList.contains("rem-alert-banner")) return 450;
  if (el.classList.contains("ref-picker-modal") || el.classList.contains("move-workspace-modal")) return 400;
  if (el.classList.contains("thought-editor-sheet")) return 350;
  if (el.classList.contains("assistant-sheet") || el.id === "assistant-panel") return 320;
  if (el.classList.contains("thought-panel")) return 300;
  if (el.classList.contains("search-overlay")) return 280;
  if (
    el.classList.contains("workspace-menu") ||
    el.classList.contains("sk-tab-menu") ||
    el.classList.contains("header-popover") ||
    el.classList.contains("notes-folders-panel") ||
    el.classList.contains("sk-card-menu") ||
    el.classList.contains("shortcuts-picker")
  ) {
    return 250;
  }
  if (el.classList.contains("global-prompt-banner")) return 220;
  if (el.getAttribute("aria-modal") === "true" || el.classList.contains("sk-bottom-panel") || el.classList.contains("modal")) return 200;
  return 150;
}

function layerEffectiveZIndex(el: HTMLElement): number {
  let maxZ = 0;
  let cur: HTMLElement | null = el;
  while (cur && cur !== document.body) {
    const cs = getSafeComputedStyle(cur);
    const rawZ = cs?.zIndex || cur.style?.zIndex;
    if (rawZ && rawZ !== "auto") {
      const parsed = Number.parseInt(rawZ, 10);
      if (Number.isFinite(parsed)) {
        maxZ = Math.max(maxZ, parsed);
      }
    }
    cur = cur.parentElement;
  }
  return maxZ;
}

/**
 * Every visible layer on screen, topmost first. The page itself (document.body) is always
 * the last entry, so the list is never empty. A dropdown open over a screen yields
 * `[dropdown, body]`; a dialog over that dropdown yields `[dialog, dropdown, body]`.
 */
export function listLayerRoots(): HTMLElement[] {
  if (typeof document === "undefined" || !document.body) return [];
  const checkBox = hasDocumentLayout();
  const rawCandidates = [...document.querySelectorAll<HTMLElement>(LAYER_SELECTOR)].filter((el) => {
    if (el.closest("[data-orb-ui]")) return false;
    return isElementVisible(el, checkBox);
  });
  if (rawCandidates.length === 0) return [document.body];

  // Prefer the innermost layer element when a backdrop wraps a dialog container.
  const leafCandidates = rawCandidates.filter(
    (el) => !rawCandidates.some((other) => other !== el && el.contains(other)),
  );
  const candidates = leafCandidates.length > 0 ? leafCandidates : rawCandidates;

  const ranked = candidates
    .map((el, domIdx) => ({ el, domIdx, z: layerEffectiveZIndex(el), prio: layerSemanticPriority(el) }))
    .sort((a, b) => b.z - a.z || b.prio - a.prio || b.domIdx - a.domIdx);
  const roots = ranked.map((r) => r.el);
  if (!roots.includes(document.body)) roots.push(document.body);
  return roots;
}

export function findTopmostLayerRoot(): HTMLElement | null {
  return listLayerRoots()[0] ?? null;
}

/** Short spoken name for a layer, used by the Orb's layer-jump button. */
export function describeLayerRoot(el: HTMLElement): string {
  if (el === document.body) return "Page";
  if (el.classList.contains("workspace-menu")) {
    return el.classList.contains("workspace-add-dialog") ? "Add workspace" : "Workspace selector";
  }
  if (el.classList.contains("sk-tab-menu")) return "Tab list";
  if (el.classList.contains("sk-card-menu")) return el.getAttribute("aria-label")?.trim() || "Item menu";
  if (el.classList.contains("header-popover")) return el.getAttribute("aria-label")?.trim() || "Header menu";
  if (el.classList.contains("sk-bottom-panel")) {
    return (
      el.querySelector(".sk-bottom-panel-title")?.textContent?.trim() ||
      el.closest("[aria-label]")?.getAttribute("aria-label")?.trim() ||
      "Edit panel"
    );
  }
  if (el.classList.contains("drive-review-dialog")) return el.getAttribute("aria-label")?.trim() || "Sync review";
  if (el.classList.contains("rem-alert-banner")) return "Reminder alert";
  if (el.classList.contains("global-prompt-banner")) return "Move from Main prompt";
  if (el.classList.contains("shortcuts-picker")) return "Add quick link";
  if (el.classList.contains("modal")) {
    return (
      el.getAttribute("aria-label")?.trim() ||
      el.querySelector(".modal-header span")?.textContent?.trim() ||
      el.closest("[aria-label]")?.getAttribute("aria-label")?.trim() ||
      "Dialog"
    );
  }
  const aria =
    el.getAttribute("aria-label")?.trim() ||
    el.closest('[role="dialog"][aria-label]')?.getAttribute("aria-label")?.trim();
  return aria || "Overlay";
}

export function classifyTargetKind(el: HTMLElement): ScreenTargetKind {
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute("role")?.toLowerCase() ?? "";
  if (tag === "textarea" || tag === "select") return "input";
  if (tag === "input") {
    const t = ((el as HTMLInputElement).type || "text").toLowerCase();
    if (t === "checkbox" || t === "radio") return "toggle";
    if (t === "button" || t === "submit" || t === "reset") return "button";
    return "input";
  }
  if (
    role === "switch" ||
    role === "checkbox" ||
    role === "tab" ||
    el.hasAttribute("aria-expanded") ||
    el.hasAttribute("aria-pressed") ||
    tag === "summary"
  ) {
    return "toggle";
  }
  if (tag === "a" || role === "link") return "link";
  return "button";
}

function getLabelTextForInput(el: HTMLElement): string {
  const id = el.getAttribute("id");
  if (id && typeof document !== "undefined") {
    const explicit = document.querySelector<HTMLLabelElement>(`label[for="${CSS?.escape ? CSS.escape(id) : id}"]`);
    if (explicit) {
      const txt = cleanText(explicit.textContent);
      if (txt) return txt;
    }
  }
  const wrapping = el.closest("label");
  if (wrapping) {
    const clone = wrapping.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("input, select, textarea, button").forEach((n) => n.remove());
    const txt = cleanText(clone.textContent);
    if (txt) return txt;
  }
  return "";
}

export function describeHighlightTarget(el: HTMLElement, kind: ScreenTargetKind, index: number): string {
  const aria = cleanText(el.getAttribute("aria-label"));
  if (aria) return aria;

  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy && typeof document !== "undefined") {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => cleanText(document.getElementById(id)?.textContent))
      .filter(Boolean);
    if (parts.length > 0) return parts.join(" ");
  }

  if (kind === "input" || kind === "toggle") {
    const lbl = getLabelTextForInput(el);
    if (lbl) return lbl;
  }

  const placeholder = cleanText(el.getAttribute("placeholder"));
  if (placeholder) return placeholder;

  const text = cleanText(el.textContent);
  if (text) return text.length > 48 ? `${text.slice(0, 47)}…` : text;

  const title = cleanText(el.getAttribute("title") || el.getAttribute("data-tip"));
  if (title) return title;

  const kindDefault =
    kind === "input" ? "Text input" : kind === "toggle" ? "Toggle" : kind === "link" ? "Link" : "Button";
  return `${kindDefault} ${index + 1}`;
}

export function readTargetRect(el: HTMLElement): TargetRect {
  const r = el.getBoundingClientRect();
  return {
    left: Math.round(r.left),
    top: Math.round(r.top),
    width: Math.round(r.width),
    height: Math.round(r.height),
  };
}

export function scanTopmostLayerTargets(pinnedRoot?: HTMLElement | null): {
  layerRoot: HTMLElement | null;
  targets: ScreenHighlightTarget[];
  /** The topmost layer, even when a lower layer is pinned. */
  topRoot: HTMLElement | null;
  layerRoots: HTMLElement[];
  layerIndex: number;
} {
  if (typeof document === "undefined") {
    return { layerRoot: null, targets: [], topRoot: null, layerRoots: [], layerIndex: 0 };
  }
  const layerRoots = listLayerRoots();
  const pinnedIdx = pinnedRoot ? layerRoots.indexOf(pinnedRoot) : -1;
  const layerIndex = pinnedIdx >= 0 ? pinnedIdx : 0;
  const layerRoot = layerRoots[layerIndex] ?? null;
  const topRoot = layerRoots[0] ?? null;
  if (!layerRoot) return { layerRoot: null, targets: [], topRoot, layerRoots, layerIndex };
  // A lower layer must not claim the controls of the layers drawn over it.
  const coveringRoots = layerRoots.slice(0, layerIndex);

  const checkBox = hasDocumentLayout();
  const seenElements = new Set<HTMLElement>();
  const rawNodes = [...layerRoot.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)];
  const candidates: Array<{ el: HTMLElement; kind: ScreenTargetKind; rect: TargetRect; domIdx: number }> = [];

  for (let i = 0; i < rawNodes.length; i += 1) {
    const el = rawNodes[i];
    if (seenElements.has(el)) continue;
    if (el.closest("[data-orb-ui]")) continue;
    if (coveringRoots.some((r) => r.contains(el))) continue;
    if (el.classList.contains("ref-inline-link") || el.classList.contains("skip-link")) continue;
    if (isElementDisabled(el)) continue;
    if (!isElementVisible(el, checkBox)) continue;
    seenElements.add(el);
    const kind = classifyTargetKind(el);
    const rect = readTargetRect(el);
    candidates.push({ el, kind, rect, domIdx: i });
  }

  if (checkBox) {
    candidates.sort((a, b) => {
      const rowA = Math.round(a.rect.top / 10);
      const rowB = Math.round(b.rect.top / 10);
      if (rowA !== rowB) return rowA - rowB;
      if (a.rect.left !== b.rect.left) return a.rect.left - b.rect.left;
      return a.domIdx - b.domIdx;
    });
  }

  const seenLabels = new Map<string, number>();
  const targets: ScreenHighlightTarget[] = candidates.map(({ el, kind, rect }, idx) => {
    const baseLabel = describeHighlightTarget(el, kind, idx);
    const count = (seenLabels.get(baseLabel) ?? 0) + 1;
    seenLabels.set(baseLabel, count);
    const label = count > 1 ? `${baseLabel} (${count})` : baseLabel;
    return {
      id: `hl-${idx}-${kind}`,
      element: el,
      kind,
      label,
      rect,
    };
  });

  return { layerRoot, targets, topRoot, layerRoots, layerIndex };
}

function getViewportSegmentBand(
  layerRoot: HTMLElement | null,
  viewportH: number,
): { visTop: number; visBottom: number } {
  let visTop = 0;
  let visBottom = viewportH;
  if (typeof document !== "undefined" && layerRoot === document.body) {
    const header = document.querySelector<HTMLElement>(".app-header");
    if (header) {
      const hr = header.getBoundingClientRect();
      if (hr.height > 0 && hr.bottom > 0 && hr.top <= 4) {
        visTop = Math.max(visTop, Math.round(hr.bottom));
      }
    }
    const nav = document.querySelector<HTMLElement>(".sk-bottom-bar, nav.pg-chips");
    if (nav) {
      const nr = nav.getBoundingClientRect();
      const cs = getSafeComputedStyle(nav);
      if (cs?.display !== "none" && nr.height > 0) {
        if (nr.top < viewportH / 2) {
          visTop = Math.max(visTop, Math.round(nr.bottom));
        } else if (nr.top > visTop && nr.top < viewportH) {
          visBottom = Math.min(visBottom, Math.round(nr.top));
        }
      }
    }
  }
  if (visBottom - visTop < 60) {
    return { visTop: 0, visBottom: viewportH };
  }
  return { visTop, visBottom };
}

function getElementVisibleBand(
  el: HTMLElement,
  baseTop: number,
  baseBottom: number,
): { top: number; bottom: number } {
  let top = baseTop;
  let bottom = baseBottom;
  let cur: HTMLElement | null = el.parentElement;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const cs = getSafeComputedStyle(cur);
    const oy = cs?.overflowY ?? "";
    if ((oy === "auto" || oy === "scroll") && cur.clientHeight > 0 && cur.scrollHeight > cur.clientHeight + 2) {
      const sr = cur.getBoundingClientRect();
      if (sr.height > 0) {
        top = Math.max(top, Math.round(sr.top));
        bottom = Math.min(bottom, Math.round(sr.bottom));
      }
    }
    cur = cur.parentElement;
  }
  return { top, bottom };
}

export function isTargetInViewportSegment(
  target: ScreenHighlightTarget,
  layerRoot: HTMLElement | null,
  viewportW: number,
  viewportH: number,
): boolean {
  const r = target.element.isConnected ? readTargetRect(target.element) : target.rect;
  if (r.width <= 0 && r.height <= 0) return false;
  const { visTop, visBottom } = getViewportSegmentBand(layerRoot, viewportH);
  const band = getElementVisibleBand(target.element, visTop, visBottom);
  if (band.bottom <= band.top) return false;
  const minHOverlap = Math.min(8, Math.max(2, Math.floor(r.height / 2)));
  const rRight = r.left + r.width;
  const rBottom = r.top + r.height;
  return (
    rBottom > band.top + minHOverlap &&
    r.top < band.bottom - minHOverlap &&
    rRight > 4 &&
    r.left < viewportW - 4
  );
}

export function findInitialViewportHighlightIndex(
  targets: ScreenHighlightTarget[],
  layerRoot: HTMLElement | null,
  viewportW: number,
  viewportH: number,
): number {
  if (targets.length === 0) return 0;
  const isButtonOrInput = (kind: ScreenTargetKind) =>
    kind === "button" || kind === "toggle" || kind === "input";
  const hasRects = targets.some((t) => {
    const r = t.element.isConnected ? readTargetRect(t.element) : t.rect;
    return r.width > 0 || r.height > 0;
  });

  if (!hasRects) {
    const firstPreferred = targets.findIndex((t) => isButtonOrInput(t.kind));
    return firstPreferred >= 0 ? firstPreferred : 0;
  }

  const visibleIndices: number[] = [];
  for (let i = 0; i < targets.length; i += 1) {
    if (isTargetInViewportSegment(targets[i], layerRoot, viewportW, viewportH)) {
      visibleIndices.push(i);
    }
  }

  if (visibleIndices.length > 0) {
    const preferredVisible = visibleIndices.find((idx) => isButtonOrInput(targets[idx].kind));
    return preferredVisible ?? visibleIndices[0];
  }

  const { visTop, visBottom } = getViewportSegmentBand(layerRoot, viewportH);
  const segCenter = (visTop + visBottom) / 2;
  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < targets.length; i += 1) {
    const r = targets[i].element.isConnected ? readTargetRect(targets[i].element) : targets[i].rect;
    if (r.width <= 0 && r.height <= 0) continue;
    const dist = Math.abs(r.top + r.height / 2 - segCenter);
    const kindBias = isButtonOrInput(targets[i].kind) ? 0 : 120;
    const score = dist + kindBias;
    if (score < bestDist) {
      bestDist = score;
      bestIdx = i;
    }
  }
  return bestIdx;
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

  for (const pop of document.querySelectorAll<HTMLElement>(".header-popover, .sk-tab-menu, .sk-card-menu")) {
    if (!isElementVisible(pop)) continue;
    const lbl =
      pop.getAttribute("aria-label") ||
      (pop.classList.contains("sk-card-menu") ? "Item menu" : pop.classList.contains("sk-tab-menu") ? "Tab list" : "Header menu");
    pushUnique({
      id: `close-${lbl.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      label: lbl,
      close: () => closeByButtonOrEvent(pop, () => window.dispatchEvent(new CustomEvent("panga-close-overlays"))),
    });
  }

  for (const sub of document.querySelectorAll<HTMLElement>(
    ".workspace-move-parent-bar, .workspace-row-actions-bar, .shortcuts-paste-row, .pa-custom-meaning-box, .global-prompt-banner, .rem-alert-banner",
  )) {
    if (!isElementVisible(sub)) continue;
    const lbl =
      sub.getAttribute("aria-label")?.trim() ||
      sub.querySelector(".panel-head-title")?.textContent?.trim() ||
      (sub.classList.contains("workspace-move-parent-bar")
        ? "Move to parent"
        : sub.classList.contains("shortcuts-paste-row")
          ? "Paste quick link"
          : sub.classList.contains("rem-alert-banner")
            ? "Reminder alert"
            : "Panel");
    pushUnique({
      id: `close-sub-${lbl.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      label: lbl,
      close: () => closeByButtonOrEvent(sub),
    });
  }

  const picker = document.querySelector<HTMLElement>(".shortcuts-picker");
  if (picker && isElementVisible(picker)) {
    pushUnique({
      id: "close-shortcuts-picker",
      label: "Quick link picker",
      close: () =>
        closeByButtonOrEvent(picker, () => {
          const btn = document.querySelector<HTMLButtonElement>('.shortcuts-actions button[aria-expanded="true"]');
          btn?.click();
        }),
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
      dlg.classList.contains("sk-tab-menu") ||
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

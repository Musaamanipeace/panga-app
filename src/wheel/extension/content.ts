// Content script for Panga Wheel Typer browser extension (Chrome & Firefox MV3).
// Renders an isolated Shadow DOM floating toggle + Wheel Typer dock on any http(s) webpage.
import { type Action, current, initialState, reduce, type State } from "../core";
import { type Language, type Learned, type Pack, predict } from "../predict";
import {
  clampWheelSpeed,
  HOLD_DELAY_MS,
  holdRepeatMs,
  MAX_WHEEL_SPEED,
  MIN_WHEEL_SPEED,
  normalizeWheelDeltaY,
  SPEED_STEP,
  wheelSpeedLabel,
  wheelSpeedParams,
} from "../speed";
import {
  DEFAULT_EXTENSION_SETTINGS,
  type ExtensionSettings,
  getWebExtensionApi,
  isHostPaused,
  learnExtensionWord,
  loadExtensionLearned,
  loadExtensionSettings,
  normalizeHost,
  saveExtensionSettings,
} from "./browserApi";
import {
  applyTargetText,
  describeTarget,
  EXTENSION_HOST_ATTR,
  isEditableTarget,
  readTargetSnapshot,
  resolveEditableTarget,
} from "./targetBridge";

const OFFSETS = [-2, -1, 0, 1, 2];
const SVG_NS = "http://www.w3.org/2000/svg";

const DOCK_STYLES = `
:host {
  all: initial;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
* {
  box-sizing: border-box;
}
.pwt-fab {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 2147483646;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid rgba(15, 23, 42, 0.16);
  background: #ffffff;
  color: #0f172a;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
  transition: transform 0.15s ease, background 0.15s ease;
}
.pwt-fab:hover {
  transform: translateY(-1px);
  background: #f8fafc;
}
.pwt-fab[hidden] {
  display: none;
}
.pwt-dock {
  position: fixed;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  z-index: 2147483647;
  width: min(520px, calc(100vw - 24px));
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 16px;
  border: 1px solid rgba(15, 23, 42, 0.14);
  background: rgba(255, 255, 255, 0.97);
  color: #0f172a;
  box-shadow: 0 18px 42px rgba(15, 23, 42, 0.22);
  backdrop-filter: blur(12px);
}
.pwt-dock.pwt-top {
  top: 14px;
  bottom: auto;
}
.pwt-dock[hidden] {
  display: none;
}
.pwt-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.pwt-title {
  flex: 1 1 auto;
  min-width: 100px;
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pwt-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid rgba(15, 23, 42, 0.16);
  background: #f8fafc;
  color: #0f172a;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.pwt-btn:hover:not(:disabled) {
  background: #eef2f6;
}
.pwt-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.pwt-btn-close {
  width: 32px;
  padding: 0;
  font-size: 18px;
  line-height: 1;
}
.pwt-select {
  min-height: 32px;
  padding: 4px 8px;
  border-radius: 8px;
  border: 1px solid rgba(15, 23, 42, 0.16);
  background: #ffffff;
  color: #0f172a;
  font-size: 12.5px;
  font-weight: 500;
}
.pwt-scratch {
  width: 100%;
  min-height: 54px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.16);
  background: #f8fafc;
  color: #0f172a;
  font: inherit;
  font-size: 13.5px;
  resize: vertical;
}
.pwt-scratch[hidden] {
  display: none;
}
.pwt-speed {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.pwt-speed-label {
  font-size: 12px;
  font-weight: 600;
  color: #475569;
}
.pwt-speed-slider {
  flex: 1 1 110px;
  min-width: 90px;
  accent-color: #0f766e;
}
.pwt-speed-value {
  font-size: 11.5px;
  color: #475569;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.pwt-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex-wrap: wrap;
}
.pwt-row[hidden] {
  display: none;
}
.pwt-word {
  min-height: 34px;
  padding: 4px 12px;
  border-radius: 8px;
  border: 1px solid rgba(15, 23, 42, 0.14);
  background: #f1f5f9;
  color: #0f172a;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.pwt-tile {
  min-width: 46px;
  min-height: 44px;
  padding: 4px 10px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.14);
  background: #f8fafc;
  color: #0f172a;
  font-size: 17px;
  font-weight: 600;
  cursor: pointer;
}
.pwt-scroll-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 44px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.16);
  background: #f1f5f9;
  color: #0f172a;
  cursor: pointer;
  touch-action: manipulation;
}
.pwt-scroll-btn:hover:not(:disabled) {
  background: #e2e8f0;
}
.pwt-scroll-btn:disabled {
  opacity: 0.42;
  cursor: default;
}
.pwt-cursor-row {
  gap: 10px;
}
.pwt-cursor-label {
  font-size: 12px;
  font-weight: 600;
  color: #475569;
  min-width: 48px;
  text-align: center;
}
.pwt-current {
  border-color: #0f766e;
  background: #0f766e;
  color: #ffffff;
  transform: scale(1.06);
}
.pwt-hint {
  margin: 0;
  text-align: center;
  font-size: 11px;
  color: #64748b;
}
@media (prefers-color-scheme: dark) {
  .pwt-fab,
  .pwt-dock {
    background: rgba(18, 22, 28, 0.96);
    color: #f1f5f9;
    border-color: rgba(148, 163, 184, 0.24);
  }
  .pwt-fab:hover {
    background: #1e293b;
  }
  .pwt-btn,
  .pwt-select,
  .pwt-scratch,
  .pwt-word,
  .pwt-tile,
  .pwt-scroll-btn {
    background: #1e293b;
    color: #f1f5f9;
    border-color: rgba(148, 163, 184, 0.24);
  }
  .pwt-btn:hover:not(:disabled),
  .pwt-scroll-btn:hover {
    background: #334155;
  }
  .pwt-current {
    border-color: #14b8a6;
    background: #0f766e;
    color: #ffffff;
  }
  .pwt-speed-label,
  .pwt-speed-value,
  .pwt-cursor-label,
  .pwt-hint {
    color: #94a3b8;
  }
}
`;

function createChevronSvg(direction: "left" | "right"): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const poly = document.createElementNS(SVG_NS, "polyline");
  poly.setAttribute("points", direction === "left" ? "15 18 9 12 15 6" : "9 18 15 12 9 6");
  svg.appendChild(poly);
  return svg;
}

function createCursorArrowSvg(direction: "left" | "right"): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(SVG_NS, "line");
  line.setAttribute("x1", direction === "left" ? "6" : "18");
  line.setAttribute("y1", "5");
  line.setAttribute("x2", direction === "left" ? "6" : "18");
  line.setAttribute("y2", "19");
  const poly = document.createElementNS(SVG_NS, "polyline");
  poly.setAttribute("points", direction === "left" ? "17 17 11 12 17 7" : "7 17 13 12 7 7");
  if (direction === "left") {
    svg.append(line, poly);
  } else {
    svg.append(poly, line);
  }
  return svg;
}

function createWheelIconSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.1");
  svg.setAttribute("aria-hidden", "true");
  const outer = document.createElementNS(SVG_NS, "circle");
  outer.setAttribute("cx", "12");
  outer.setAttribute("cy", "12");
  outer.setAttribute("r", "9");
  const inner = document.createElementNS(SVG_NS, "circle");
  inner.setAttribute("cx", "12");
  inner.setAttribute("cy", "12");
  inner.setAttribute("r", "2.5");
  svg.appendChild(outer);
  svg.appendChild(inner);
  return svg;
}

function initWheelTyperExtension() {
  const win = window as unknown as { __pangaWheelExtLoaded?: boolean };
  if (win.__pangaWheelExtLoaded) return;
  win.__pangaWheelExtLoaded = true;

  const api = getWebExtensionApi();
  const hostName = normalizeHost(window.location.hostname);

  let settings: ExtensionSettings = { ...DEFAULT_EXTENSION_SETTINGS };
  let activeTarget: HTMLElement | null = null;
  let dockOpen = false;
  let scratchMode = false;
  let state: State = initialState();
  let learnedCache: Record<Language, Learned> = { en: {}, sw: {} };
  const packCache: Partial<Record<Language, Pack>> = {};

  // Build isolated Shadow DOM host
  const host = document.createElement("div");
  host.setAttribute(EXTENSION_HOST_ATTR, "1");
  const shadow = host.attachShadow({ mode: "open" });

  const styleEl = document.createElement("style");
  styleEl.textContent = DOCK_STYLES;
  shadow.appendChild(styleEl);

  // Floating toggle button
  const fab = document.createElement("button");
  fab.type = "button";
  fab.className = "pwt-fab";
  fab.hidden = true;
  fab.setAttribute("aria-label", "Open Wheel Typer");
  fab.appendChild(createWheelIconSvg());
  const fabLabel = document.createElement("span");
  fabLabel.textContent = "Wheel";
  fab.appendChild(fabLabel);
  shadow.appendChild(fab);

  // Main Wheel Typer dock
  const dock = document.createElement("section");
  dock.className = "pwt-dock";
  dock.hidden = true;
  dock.setAttribute("role", "region");
  dock.setAttribute("aria-label", "Panga Wheel Typer");
  shadow.appendChild(dock);

  // Header row
  const head = document.createElement("div");
  head.className = "pwt-head";
  const titleEl = document.createElement("span");
  titleEl.className = "pwt-title";
  titleEl.textContent = "Wheel Typer";

  const layerBtn = document.createElement("button");
  layerBtn.type = "button";
  layerBtn.className = "pwt-btn";
  layerBtn.textContent = "abc";

  const langSelect = document.createElement("select");
  langSelect.className = "pwt-select";
  langSelect.setAttribute("aria-label", "Suggestion language");
  for (const [val, label] of [
    ["en", "English"],
    ["sw", "Kiswahili"],
  ] as const) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = label;
    langSelect.appendChild(opt);
  }

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "pwt-btn";
  copyBtn.textContent = "Copy";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "pwt-btn pwt-btn-close";
  closeBtn.setAttribute("aria-label", "Close Wheel Typer");
  closeBtn.textContent = "×";

  head.append(titleEl, layerBtn, langSelect, copyBtn, closeBtn);
  dock.appendChild(head);

  // Scratchpad textarea (shown only when opened with no standard editable field focused)
  const scratchArea = document.createElement("textarea");
  scratchArea.className = "pwt-scratch";
  scratchArea.hidden = true;
  scratchArea.rows = 2;
  scratchArea.placeholder = "Type here with the wheel, then click Copy to paste anywhere…";
  dock.appendChild(scratchArea);

  // Speed bar
  const speedRow = document.createElement("div");
  speedRow.className = "pwt-speed";
  const speedLabelEl = document.createElement("span");
  speedLabelEl.className = "pwt-speed-label";
  speedLabelEl.textContent = "Speed";
  const speedDownBtn = document.createElement("button");
  speedDownBtn.type = "button";
  speedDownBtn.className = "pwt-btn";
  speedDownBtn.setAttribute("aria-label", "Slower wheel speed");
  speedDownBtn.textContent = "−";
  const speedSlider = document.createElement("input");
  speedSlider.type = "range";
  speedSlider.className = "pwt-speed-slider";
  speedSlider.min = String(MIN_WHEEL_SPEED);
  speedSlider.max = String(MAX_WHEEL_SPEED);
  speedSlider.step = "1";
  speedSlider.setAttribute("aria-label", "Wheel speed");
  const speedUpBtn = document.createElement("button");
  speedUpBtn.type = "button";
  speedUpBtn.className = "pwt-btn";
  speedUpBtn.setAttribute("aria-label", "Faster wheel speed");
  speedUpBtn.textContent = "+";
  const speedValueEl = document.createElement("span");
  speedValueEl.className = "pwt-speed-value";
  speedRow.append(speedLabelEl, speedDownBtn, speedSlider, speedUpBtn, speedValueEl);
  dock.appendChild(speedRow);

  // Word suggestions row
  const wordsRow = document.createElement("div");
  wordsRow.className = "pwt-row";
  wordsRow.hidden = true;
  wordsRow.setAttribute("role", "group");
  wordsRow.setAttribute("aria-label", "Suggested words");
  dock.appendChild(wordsRow);

  // Character wheel row with physical left & right scroller arrows
  const charsRow = document.createElement("div");
  charsRow.className = "pwt-row";
  charsRow.setAttribute("role", "group");
  charsRow.setAttribute("aria-label", "Characters");

  const leftArrowBtn = document.createElement("button");
  leftArrowBtn.type = "button";
  leftArrowBtn.className = "pwt-scroll-btn";
  leftArrowBtn.setAttribute("aria-label", "Scroll wheel left");
  leftArrowBtn.title = "Scroll left (hold to keep scrolling)";
  leftArrowBtn.appendChild(createChevronSvg("left"));

  const tileButtons: HTMLButtonElement[] = OFFSETS.map((offset) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = offset === 0 ? "pwt-tile pwt-current" : "pwt-tile";
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => {
      dispatch(offset === 0 ? { type: "select" } : { type: "move", steps: offset });
    });
    return btn;
  });

  const rightArrowBtn = document.createElement("button");
  rightArrowBtn.type = "button";
  rightArrowBtn.className = "pwt-scroll-btn";
  rightArrowBtn.setAttribute("aria-label", "Scroll wheel right");
  rightArrowBtn.title = "Scroll right (hold to keep scrolling)";
  rightArrowBtn.appendChild(createChevronSvg("right"));

  charsRow.append(leftArrowBtn, ...tileButtons, rightArrowBtn);
  dock.appendChild(charsRow);

  // Cursor position scrollers row
  const cursorRow = document.createElement("div");
  cursorRow.className = "pwt-row pwt-cursor-row";
  cursorRow.setAttribute("role", "group");
  cursorRow.setAttribute("aria-label", "Cursor position");

  const cursorLeftBtn = document.createElement("button");
  cursorLeftBtn.type = "button";
  cursorLeftBtn.className = "pwt-scroll-btn";
  cursorLeftBtn.setAttribute("aria-label", "Scroll cursor left");
  cursorLeftBtn.title = "Move cursor left (hold to keep moving)";
  cursorLeftBtn.appendChild(createCursorArrowSvg("left"));

  const cursorLabelEl = document.createElement("span");
  cursorLabelEl.className = "pwt-cursor-label";
  cursorLabelEl.textContent = "Cursor";

  const cursorRightBtn = document.createElement("button");
  cursorRightBtn.type = "button";
  cursorRightBtn.className = "pwt-scroll-btn";
  cursorRightBtn.setAttribute("aria-label", "Scroll cursor right");
  cursorRightBtn.title = "Move cursor right (hold to keep moving)";
  cursorRightBtn.appendChild(createCursorArrowSvg("right"));

  cursorRow.append(cursorLeftBtn, cursorLabelEl, cursorRightBtn);
  dock.appendChild(cursorRow);

  // Action buttons row
  const actionsRow = document.createElement("div");
  actionsRow.className = "pwt-row";
  const spaceBtn = document.createElement("button");
  spaceBtn.type = "button";
  spaceBtn.className = "pwt-btn";
  spaceBtn.textContent = "Space";
  const newlineBtn = document.createElement("button");
  newlineBtn.type = "button";
  newlineBtn.className = "pwt-btn";
  newlineBtn.textContent = "New line";
  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "pwt-btn";
  deleteBtn.textContent = "Delete";
  actionsRow.append(spaceBtn, newlineBtn, deleteBtn);
  dock.appendChild(actionsRow);

  const hintEl = document.createElement("p");
  hintEl.className = "pwt-hint";
  hintEl.textContent = "Scroll: move · Click: type · Right-click: space · Hold left+scroll: delete · Esc: close";
  dock.appendChild(hintEl);

  const mountHost = () => {
    if (!host.isConnected && document.documentElement) {
      document.documentElement.appendChild(host);
    }
  };
  mountHost();

  const currentTarget = (): HTMLElement | null => {
    if (scratchMode) return scratchArea;
    if (activeTarget && activeTarget.isConnected && isEditableTarget(activeTarget)) {
      return activeTarget;
    }
    return null;
  };

  async function ensureLanguagePack(language: Language): Promise<void> {
    if (!learnedCache[language] || Object.keys(learnedCache[language]).length === 0) {
      learnedCache[language] = await loadExtensionLearned(language);
    }
    if (packCache[language]) return;
    const url = api?.runtime?.getURL?.(`data/${language}.json`);
    if (!url) return;
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const json = (await res.json()) as Pack;
      if (json && Array.isArray(json.words)) {
        packCache[language] = json;
        if (dockOpen) {
          refreshSuggestions();
          renderDock();
        }
      }
    } catch {
      // Keep typing without predictions if fetch fails.
    }
  }

  function refreshSuggestions() {
    if (state.layer !== "abc" && state.layer !== "ABC") {
      state = { ...state, words: [], pick: 0 };
      return;
    }
    const pack = packCache[settings.language];
    if (!pack) {
      state = { ...state, words: [], pick: 0 };
      return;
    }
    const { words, start } = predict(
      pack,
      state.text.slice(0, state.cursor),
      learnedCache[settings.language],
    );
    state = reduce(state, { type: "suggest", words, ...(start ? { start } : {}) });
  }

  function syncFromTarget(): boolean {
    const el = currentTarget();
    if (!el) return false;
    const snap = readTargetSnapshot(el);
    if (snap.text === state.text && snap.cursor === state.cursor) return false;
    state = { ...state, text: snap.text, cursor: snap.cursor };
    return true;
  }

  function updateDockPlacement() {
    const el = currentTarget();
    if (!el || scratchMode) {
      dock.classList.remove("pwt-top");
      return;
    }
    try {
      const rect = el.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > window.innerHeight * 0.62) {
        dock.classList.add("pwt-top");
      } else {
        dock.classList.remove("pwt-top");
      }
    } catch {
      dock.classList.remove("pwt-top");
    }
  }

  function updateFabVisibility() {
    const paused = isHostPaused(hostName, settings.pausedHosts);
    const hasEditable = Boolean(activeTarget && activeTarget.isConnected && isEditableTarget(activeTarget));
    fab.hidden = dockOpen || paused || !settings.floatingToggle || !hasEditable;
  }

  function renderDock() {
    dock.hidden = !dockOpen;
    updateFabVisibility();
    if (!dockOpen) return;

    const el = currentTarget();
    titleEl.textContent = scratchMode
      ? "Wheel · Scratchpad"
      : el
        ? `Wheel · ${describeTarget(el)}`
        : "Wheel Typer";
    scratchArea.hidden = !scratchMode;
    layerBtn.textContent = state.layer;
    langSelect.value = settings.language;

    speedSlider.value = String(settings.speed);
    speedDownBtn.disabled = settings.speed <= MIN_WHEEL_SPEED;
    speedUpBtn.disabled = settings.speed >= MAX_WHEEL_SPEED;
    speedValueEl.textContent = wheelSpeedLabel(settings.speed);

    // Suggestions row
    const words = state.words ?? [];
    wordsRow.replaceChildren();
    wordsRow.hidden = words.length === 0;
    words.forEach((word, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = state.pick === i + 1 ? "pwt-word pwt-current" : "pwt-word";
      btn.textContent = word;
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => dispatch({ type: "accept", pick: i + 1 }));
      wordsRow.appendChild(btn);
    });

    // Character tiles
    OFFSETS.forEach((offset, idx) => {
      const btn = tileButtons[idx]!;
      btn.textContent = current(reduce(state, { type: "move", steps: offset }));
    });

    cursorLeftBtn.disabled = state.cursor <= 0;
    cursorRightBtn.disabled = state.cursor >= state.text.length;

    const snap = el ? readTargetSnapshot(el) : { isMultiline: true };
    newlineBtn.hidden = !snap.isMultiline;
  }

  function dispatch(action: Action) {
    const el = currentTarget();
    if (!el) return;
    if (syncFromTarget()) refreshSuggestions();
    const before = state;
    const next = reduce(before, action);
    state = next;

    if (next.text !== before.text || next.cursor !== before.cursor) {
      applyTargetText(el, next.text, next.cursor);
      const done = next.text.slice(0, next.cursor).match(/([\p{L}']+)[ .,?!]+$/u)?.[1];
      if (done && next.cursor > before.cursor) {
        const lang = settings.language;
        void learnExtensionWord(lang, done.toLowerCase()).then((updated) => {
          learnedCache[lang] = updated;
        });
      }
      refreshSuggestions();
    } else if (action.type === "layer") {
      refreshSuggestions();
    }
    renderDock();
  }

  function openDock(preferTarget?: HTMLElement | null) {
    mountHost();
    const chosen = preferTarget ?? (activeTarget && activeTarget.isConnected ? activeTarget : null);
    if (chosen && isEditableTarget(chosen)) {
      activeTarget = chosen;
      scratchMode = false;
      const snap = readTargetSnapshot(chosen);
      state = initialState(snap.text, snap.cursor);
    } else {
      scratchMode = true;
      state = initialState(scratchArea.value, scratchArea.selectionStart ?? scratchArea.value.length);
    }
    dockOpen = true;
    updateDockPlacement();
    refreshSuggestions();
    renderDock();
    void ensureLanguagePack(settings.language);
  }

  function closeDock() {
    if (!dockOpen) return;
    dockOpen = false;
    stopHoldScroll();
    renderDock();
  }

  // Hold-to-scroll for physical left/right chevron buttons
  let holdDelayTimer: number | null = null;
  let holdIntervalTimer: number | null = null;
  let holdActive = false;
  let pointerStepped = false;

  const stopHoldScroll = () => {
    holdActive = false;
    if (holdDelayTimer !== null) {
      window.clearTimeout(holdDelayTimer);
      holdDelayTimer = null;
    }
    if (holdIntervalTimer !== null) {
      window.clearInterval(holdIntervalTimer);
      holdIntervalTimer = null;
    }
    window.removeEventListener("pointerup", stopHoldScroll);
    window.removeEventListener("pointercancel", stopHoldScroll);
  };

  const stepHoldAction = (action: { type: "move" | "cursor"; steps: -1 | 1 }) => {
    dispatch(action);
    if (
      action.type === "cursor" &&
      ((action.steps < 0 && state.cursor <= 0) || (action.steps > 0 && state.cursor >= state.text.length))
    ) {
      stopHoldScroll();
    }
  };

  const wireHoldActionBtn = (btn: HTMLButtonElement, action: { type: "move" | "cursor"; steps: -1 | 1 }) => {
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      stopHoldScroll();
      holdActive = true;
      pointerStepped = true;
      window.addEventListener("pointerup", stopHoldScroll);
      window.addEventListener("pointercancel", stopHoldScroll);
      stepHoldAction(action);
      if (!holdActive) return;
      holdDelayTimer = window.setTimeout(() => {
        holdDelayTimer = null;
        stepHoldAction(action);
        if (holdActive) {
          holdIntervalTimer = window.setInterval(() => {
            stepHoldAction(action);
          }, holdRepeatMs(settings.speed));
        }
      }, HOLD_DELAY_MS);
    });
    for (const evt of ["pointerup", "pointerleave", "pointercancel", "blur"] as const) {
      btn.addEventListener(evt, stopHoldScroll);
    }
    btn.addEventListener("click", () => {
      if (pointerStepped) {
        pointerStepped = false;
        return;
      }
      dispatch(action);
    });
  };

  wireHoldActionBtn(leftArrowBtn, { type: "move", steps: -1 });
  wireHoldActionBtn(rightArrowBtn, { type: "move", steps: 1 });
  wireHoldActionBtn(cursorLeftBtn, { type: "cursor", steps: -1 });
  wireHoldActionBtn(cursorRightBtn, { type: "cursor", steps: 1 });

  // Header & action button listeners
  for (const btn of [fab, layerBtn, copyBtn, closeBtn, speedDownBtn, speedUpBtn, spaceBtn, newlineBtn, deleteBtn]) {
    btn.addEventListener("mousedown", (e) => e.preventDefault());
  }

  fab.addEventListener("click", () => openDock(activeTarget));
  closeBtn.addEventListener("click", closeDock);
  layerBtn.addEventListener("click", () => dispatch({ type: "layer", steps: 1 }));
  spaceBtn.addEventListener("click", () => dispatch({ type: "space" }));
  newlineBtn.addEventListener("click", () => dispatch({ type: "newline" }));
  deleteBtn.addEventListener("click", () => dispatch({ type: "delete" }));

  copyBtn.addEventListener("click", async () => {
    const el = currentTarget();
    const text = el ? readTargetSnapshot(el).text : "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      copyBtn.textContent = "Copied";
      window.setTimeout(() => {
        copyBtn.textContent = "Copy";
      }, 1200);
    } catch {
      copyBtn.textContent = "Copy failed";
      window.setTimeout(() => {
        copyBtn.textContent = "Copy";
      }, 1400);
    }
  });

  const persistSpeed = async (next: number) => {
    settings = await saveExtensionSettings({ speed: clampWheelSpeed(next) });
    renderDock();
  };

  speedSlider.addEventListener("input", () => void persistSpeed(Number(speedSlider.value)));
  speedDownBtn.addEventListener("click", () => void persistSpeed(settings.speed - SPEED_STEP));
  speedUpBtn.addEventListener("click", () => void persistSpeed(settings.speed + SPEED_STEP));

  langSelect.addEventListener("change", async () => {
    const next: Language = langSelect.value === "sw" ? "sw" : "en";
    settings = await saveExtensionSettings({ language: next });
    await ensureLanguagePack(next);
    refreshSuggestions();
    renderDock();
  });

  scratchArea.addEventListener("input", () => {
    if (scratchMode && syncFromTarget()) {
      refreshSuggestions();
      renderDock();
    }
  });

  // Track focused editable text boxes on the webpage
  document.addEventListener(
    "focusin",
    (e) => {
      const target = resolveEditableTarget(e.target);
      if (!target) return;
      activeTarget = target;
      if (dockOpen) {
        scratchMode = false;
        const snap = readTargetSnapshot(target);
        state = initialState(snap.text, snap.cursor);
        updateDockPlacement();
        refreshSuggestions();
        renderDock();
      } else {
        updateFabVisibility();
      }
    },
    true,
  );

  // Sync external typing/caret changes in the active field
  const onExternalEdit = (e: Event) => {
    if (!dockOpen || scratchMode || e.target !== activeTarget) return;
    if (syncFromTarget()) {
      refreshSuggestions();
      renderDock();
    }
  };
  document.addEventListener("input", onExternalEdit, true);
  document.addEventListener("keyup", onExternalEdit, true);
  document.addEventListener("select", onExternalEdit, true);

  // Mouse wheel & gesture capture over the dock and active target field
  let pointerType = "mouse";
  let left = { down: false, scrolled: false };
  let right = { down: false, scrolled: false };
  let wheelAccum = 0;
  let lastWheelStepAt = 0;
  let lastWheelMode: "move" | "delete" | "layer" = "move";

  const resetWheel = () => {
    wheelAccum = 0;
    lastWheelStepAt = 0;
  };

  const inWheelScope = (e: Event): boolean => {
    const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
    const target = currentTarget();
    for (const node of path) {
      if (node === dock || node === host) return true;
      if (target && node === target) return true;
    }
    return false;
  };

  const handleWheel = (e: WheelEvent) => {
    if (!dockOpen || e.deltaY === 0 || e.ctrlKey) return;
    if (!inWheelScope(e)) return;
    e.preventDefault();

    const mode: "move" | "delete" | "layer" = left.down
      ? "delete"
      : right.down
        ? "layer"
        : "move";
    if (mode === "delete") left.scrolled = true;
    else if (mode === "layer") right.scrolled = true;

    if (mode !== lastWheelMode) {
      lastWheelMode = mode;
      resetWheel();
    }

    const { thresholdPx, cooldownMs } = wheelSpeedParams(settings.speed);
    const now = performance.now();
    if (cooldownMs > 0 && lastWheelStepAt > 0 && now - lastWheelStepAt < cooldownMs) {
      return;
    }

    const delta = normalizeWheelDeltaY(e);
    if (delta === 0) return;
    if (wheelAccum !== 0 && Math.sign(delta) !== Math.sign(wheelAccum)) {
      wheelAccum = 0;
    }
    wheelAccum += delta;
    if (Math.abs(wheelAccum) < thresholdPx) return;

    const steps = wheelAccum > 0 ? 1 : -1;
    wheelAccum = 0;
    lastWheelStepAt = now;

    if (mode === "delete") dispatch({ type: "delete" });
    else if (mode === "layer") dispatch({ type: "layer", steps });
    else dispatch({ type: "move", steps });
  };

  dock.addEventListener("wheel", handleWheel, { passive: false });
  window.addEventListener("wheel", handleWheel, { passive: false });

  document.addEventListener(
    "pointerdown",
    (e) => {
      pointerType = e.pointerType || "mouse";
    },
    true,
  );

  document.addEventListener("mousedown", (e) => {
    if (!dockOpen || pointerType === "touch" || !inWheelScope(e)) return;
    const target = currentTarget();
    if (e.button === 0) {
      if (target && e.target === target && !scratchMode) {
        e.preventDefault();
        left = { down: true, scrolled: false };
      }
      return;
    }
    if (e.button === 1) {
      e.preventDefault();
      dispatch({ type: "select" });
    } else if (e.button === 2) {
      e.preventDefault();
      right = { down: true, scrolled: false };
    }
  });

  document.addEventListener("mouseup", (e) => {
    if (!dockOpen) return;
    if (e.button === 0 && left.down) {
      left.down = false;
      if (!left.scrolled && inWheelScope(e)) dispatch({ type: "select" });
    } else if (e.button === 2 && right.down) {
      e.preventDefault();
      right.down = false;
      if (!right.scrolled && inWheelScope(e)) dispatch({ type: "space" });
    }
  });

  document.addEventListener("contextmenu", (e) => {
    if (dockOpen && pointerType !== "touch" && inWheelScope(e)) {
      e.preventDefault();
    }
  });

  document.addEventListener(
    "keydown",
    (e) => {
      if (dockOpen && e.key === "Escape") {
        e.stopPropagation();
        closeDock();
      }
    },
    true,
  );

  // Sync settings changes from popup / other tabs immediately
  api?.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    let languageChanged = false;
    if (changes.speed && typeof changes.speed.newValue === "number") {
      settings = { ...settings, speed: clampWheelSpeed(changes.speed.newValue) };
    }
    if (changes.language) {
      const nextLang: Language = changes.language.newValue === "sw" ? "sw" : "en";
      if (nextLang !== settings.language) {
        settings = { ...settings, language: nextLang };
        languageChanged = true;
      }
    }
    if (changes.floatingToggle && typeof changes.floatingToggle.newValue === "boolean") {
      settings = { ...settings, floatingToggle: changes.floatingToggle.newValue };
    }
    if (changes.pausedHosts && Array.isArray(changes.pausedHosts.newValue)) {
      settings = {
        ...settings,
        pausedHosts: changes.pausedHosts.newValue.filter((v): v is string => typeof v === "string"),
      };
    }
    if (languageChanged && dockOpen) {
      void ensureLanguagePack(settings.language).then(() => {
        refreshSuggestions();
        renderDock();
      });
    } else {
      renderDock();
    }
  });

  // Respond to popup / background messages
  api?.runtime?.onMessage?.addListener((msg, _sender, sendResponse) => {
    const type = (msg as { type?: string } | null)?.type;
    if (type === "panga-wheel-ping") {
      const el = currentTarget();
      sendResponse({
        ok: true,
        open: dockOpen,
        hasTarget: Boolean(el && !scratchMode),
        host: hostName,
        targetLabel: el ? describeTarget(el) : "",
      });
      return false;
    }
    if (type === "panga-wheel-toggle") {
      if (dockOpen) {
        closeDock();
      } else {
        const focused = resolveEditableTarget(document.activeElement);
        openDock(focused ?? activeTarget);
      }
      sendResponse({ ok: true, open: dockOpen });
      return false;
    }
    if (type === "panga-wheel-open") {
      const focused = resolveEditableTarget(document.activeElement);
      openDock(focused ?? activeTarget);
      sendResponse({ ok: true, open: dockOpen });
      return false;
    }
    if (type === "panga-wheel-close") {
      closeDock();
      sendResponse({ ok: true, open: dockOpen });
      return false;
    }
    return false;
  });

  // Initial settings load
  void loadExtensionSettings().then((loaded) => {
    settings = loaded;
    const focused = resolveEditableTarget(document.activeElement);
    if (focused) activeTarget = focused;
    updateFabVisibility();
  });
}

initWheelTyperExtension();

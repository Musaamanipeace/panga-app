import { useSyncExternalStore } from "react";
import { getUserScopedKey } from "../auth/session";
import {
  addWorkspaceEntry,
  getActiveWorkspaceId,
  isWorkspaceDeleted,
  listActiveWorkspaces,
  listAllWorkspaceEntries,
  type WorkspaceInfo,
} from "../data/workspaceState";
import { switchWorkspace } from "../data/workspaces";

export type TutorialStatus = "idle" | "active" | "skipped" | "completed";

export type TutorialStepId =
  | "capture_thought"
  | "make_task"
  | "complete_task"
  | "save_clipboard"
  | "offline_setup"
  | "visit_feed";

export type TutorialAction =
  | "thought_added"
  | "task_made"
  | "task_completed"
  | "clip_saved"
  | "offline_opened"
  | "feed_opened";

export interface TutorialStepDef {
  id: TutorialStepId;
  order: number;
  title: string;
  instruction: string;
  route: string;
  routeLabel: string;
  optional: boolean;
  action: TutorialAction;
  /** CSS selectors checked in priority order to highlight the real DOM control. */
  targetSelectors: string[];
  targetHint: string;
}

export const START_HERE_WORKSPACE_NAME = "Start here";

export const TUTORIAL_STEPS: ReadonlyArray<TutorialStepDef> = [
  {
    id: "capture_thought",
    order: 1,
    title: "Capture a thought",
    instruction: "Type a quick thought in the box and tap Add.",
    route: "/home?tab=Thoughts",
    routeLabel: "Open Thoughts",
    optional: false,
    action: "thought_added",
    targetSelectors: [
      '[data-tutorial-target="thought-add-btn"]',
      ".thought-input-row textarea",
    ],
    targetHint: "Look for the thought box and Add button on Thoughts.",
  },
  {
    id: "make_task",
    order: 2,
    title: "Make it a task",
    instruction: "On your thought card, tap Make ▾ and choose Task, then tap Add task.",
    route: "/home?tab=Thoughts",
    routeLabel: "Open Thoughts",
    optional: false,
    action: "task_made",
    targetSelectors: [
      '[data-tutorial-target="make-btn"]',
      ".card-action-make-btn",
    ],
    targetHint: "Tap Make ▾ on any thought card to turn it into a task.",
  },
  {
    id: "complete_task",
    order: 3,
    title: "Tick it off",
    instruction: "Open TaskFlow and tap the checkbox next to a task to mark it done.",
    route: "/home?tab=TaskFlow",
    routeLabel: "Open TaskFlow",
    optional: false,
    action: "task_completed",
    targetSelectors: [
      ".sk-card-checkbox-wrap input.sk-card-checkbox",
      'input.sk-card-checkbox[type="checkbox"]',
    ],
    targetHint: "Tap the circle checkbox next to your task in TaskFlow.",
  },
  {
    id: "save_clipboard",
    order: 4,
    title: "Save to Clipboard",
    instruction: "Open Clipboard, tap +, and paste or type something to keep.",
    route: "/home?tab=Clipboard",
    routeLabel: "Open Clipboard",
    optional: false,
    action: "clip_saved",
    targetSelectors: [
      '[aria-label="Paste from clipboard"]',
      ".sk-fab",
    ],
    targetHint: "Tap + on Clipboard to paste or type a clip.",
  },
  {
    id: "offline_setup",
    order: 5,
    title: "Set up offline use and reminders",
    instruction: "Optional: check your offline workspace readiness, storage choice, and reminders.",
    route: "/settings?section=install",
    routeLabel: "Open Install & Offline",
    optional: true,
    action: "offline_opened",
    targetSelectors: ['[data-settings-section="install"]'],
    targetHint: "Open Settings → Install & Offline when you are ready.",
  },
  {
    id: "visit_feed",
    order: 6,
    title: "Visit Panga Feed",
    instruction: "Optional: open the People tab (soon renamed Panga Feed) to browse shared workspaces.",
    route: "/home?tab=People",
    routeLabel: "Open People tab",
    optional: true,
    action: "feed_opened",
    targetSelectors: ['[aria-label="People"]', ".sk-tabs-row"],
    targetHint: "Open the People tab to see public workspaces and profiles.",
  },
];

export const CORE_TUTORIAL_STEPS = TUTORIAL_STEPS.filter((s) => !s.optional);
export const OPTIONAL_TUTORIAL_STEPS = TUTORIAL_STEPS.filter((s) => s.optional);

export interface TutorialState {
  status: TutorialStatus;
  currentStepIndex: number;
  completedSteps: TutorialStepId[];
  workspaceSeeded: boolean;
  workspaceId: string | null;
}

const DEFAULT_STATE: TutorialState = {
  status: "idle",
  currentStepIndex: 0,
  completedSteps: [],
  workspaceSeeded: false,
  workspaceId: null,
};

export const TUTORIAL_STATE_EVENT = "panga-tutorial-updated";
export const TUTORIAL_ACTION_EVENT = "panga-tutorial-action";

const BASE_STORAGE_KEY = "panga_tutorial_state_v1";

function storageKey(): string {
  return getUserScopedKey(BASE_STORAGE_KEY);
}

function isValidStepId(value: unknown): value is TutorialStepId {
  return typeof value === "string" && TUTORIAL_STEPS.some((s) => s.id === value);
}

function sanitizeState(raw: unknown): TutorialState {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_STATE };
  const obj = raw as Record<string, unknown>;
  const status: TutorialStatus =
    obj.status === "active" ||
    obj.status === "skipped" ||
    obj.status === "completed" ||
    obj.status === "idle"
      ? obj.status
      : "idle";
  const completedSteps = Array.isArray(obj.completedSteps)
    ? Array.from(new Set(obj.completedSteps.filter(isValidStepId)))
    : [];
  const rawIdx = typeof obj.currentStepIndex === "number" ? Math.floor(obj.currentStepIndex) : 0;
  const currentStepIndex = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, rawIdx));
  const workspaceSeeded = obj.workspaceSeeded === true;
  const workspaceId = typeof obj.workspaceId === "string" && obj.workspaceId.trim() ? obj.workspaceId : null;
  return {
    status,
    currentStepIndex,
    completedSteps,
    workspaceSeeded,
    workspaceId,
  };
}

let cachedKey = "";
let cachedSnapshot: TutorialState = { ...DEFAULT_STATE };

function readFromStorage(): TutorialState {
  if (typeof window === "undefined") return { ...DEFAULT_STATE };
  try {
    const raw = window.localStorage.getItem(storageKey());
    if (!raw) return { ...DEFAULT_STATE };
    return sanitizeState(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function loadTutorialState(): TutorialState {
  const key = typeof window !== "undefined" ? storageKey() : BASE_STORAGE_KEY;
  if (key !== cachedKey) {
    cachedKey = key;
    cachedSnapshot = readFromStorage();
  }
  return cachedSnapshot;
}

function saveTutorialState(next: TutorialState): TutorialState {
  const key = typeof window !== "undefined" ? storageKey() : BASE_STORAGE_KEY;
  cachedKey = key;
  cachedSnapshot = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Best-effort persistence when storage is full or blocked.
    }
    window.dispatchEvent(new CustomEvent(TUTORIAL_STATE_EVENT, { detail: next }));
  }
  return next;
}

export function subscribeTutorialState(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onEvent = () => {
    cachedKey = "";
    listener();
  };
  const onStorage = (ev: StorageEvent) => {
    if (!ev.key || ev.key === storageKey()) onEvent();
  };
  window.addEventListener(TUTORIAL_STATE_EVENT, onEvent);
  window.addEventListener("storage", onStorage);
  window.addEventListener("panga-auth-changed", onEvent);
  return () => {
    window.removeEventListener(TUTORIAL_STATE_EVENT, onEvent);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("panga-auth-changed", onEvent);
  };
}

export function useTutorialState(): TutorialState {
  return useSyncExternalStore(
    subscribeTutorialState,
    loadTutorialState,
    () => DEFAULT_STATE
  );
}

/** Emits a real user action event for the active interactive tutorial. */
export function emitTutorialAction(action: TutorialAction): void {
  handleTutorialAction(action);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ action: TutorialAction; handled?: boolean }>(TUTORIAL_ACTION_EVENT, {
      detail: { action, handled: true },
    })
  );
}

if (typeof window !== "undefined") {
  window.addEventListener(TUTORIAL_ACTION_EVENT, (ev: Event) => {
    const detail = (ev as CustomEvent<{ action?: TutorialAction; handled?: boolean }>).detail;
    if (detail?.action && !detail.handled) {
      handleTutorialAction(detail.action);
    }
  });
}

function findNextIncompleteIndex(completed: TutorialStepId[], fromIndex = 0): number {
  for (let i = fromIndex; i < TUTORIAL_STEPS.length; i += 1) {
    if (!completed.includes(TUTORIAL_STEPS[i].id)) return i;
  }
  for (let i = 0; i < TUTORIAL_STEPS.length; i += 1) {
    if (!completed.includes(TUTORIAL_STEPS[i].id)) return i;
  }
  return TUTORIAL_STEPS.length - 1;
}

export function getStartHereWorkspaceStatus(): {
  seeded: boolean;
  status: "not_created" | "active" | "recently_deleted" | "deleted";
  workspace: WorkspaceInfo | null;
} {
  const state = loadTutorialState();
  const all = listAllWorkspaceEntries();
  const match =
    (state.workspaceId ? all.find((w) => w.id === state.workspaceId) : undefined) ??
    all.find((w) => w.name.trim().toLowerCase() === START_HERE_WORKSPACE_NAME.toLowerCase()) ??
    null;

  if (match) {
    if (isWorkspaceDeleted(match)) {
      return { seeded: true, status: "recently_deleted", workspace: match };
    }
    return { seeded: true, status: "active", workspace: match };
  }
  if (state.workspaceSeeded) {
    return { seeded: true, status: "deleted", workspace: null };
  }
  return { seeded: false, status: "not_created", workspace: null };
}

/**
 * Creates the deletable "Start here" activity workspace at most once per user/guest.
 * If the user deletes or soft-deletes it, it is NEVER recreated automatically.
 */
export async function ensureStartHereWorkspace(options?: {
  switchTo?: boolean;
}): Promise<WorkspaceInfo | null> {
  const state = loadTutorialState();
  const active = listActiveWorkspaces();
  const existingActive =
    (state.workspaceId ? active.find((w) => w.id === state.workspaceId) : undefined) ??
    active.find((w) => w.name.trim().toLowerCase() === START_HERE_WORKSPACE_NAME.toLowerCase());

  if (existingActive) {
    if (!state.workspaceSeeded || state.workspaceId !== existingActive.id) {
      saveTutorialState({
        ...state,
        workspaceSeeded: true,
        workspaceId: existingActive.id,
      });
    }
    if (options?.switchTo && getActiveWorkspaceId() !== existingActive.id) {
      await switchWorkspace(existingActive.id);
    }
    return existingActive;
  }

  // Respect deletion: never recreate after it has been seeded once.
  if (state.workspaceSeeded) {
    return null;
  }

  const all = listAllWorkspaceEntries();
  const existingDeleted = all.find(
    (w) => w.name.trim().toLowerCase() === START_HERE_WORKSPACE_NAME.toLowerCase()
  );
  if (existingDeleted) {
    saveTutorialState({
      ...state,
      workspaceSeeded: true,
      workspaceId: existingDeleted.id,
    });
    return null;
  }

  let created: WorkspaceInfo;
  try {
    created = addWorkspaceEntry(START_HERE_WORKSPACE_NAME);
  } catch {
    saveTutorialState({ ...state, workspaceSeeded: true });
    return null;
  }

  saveTutorialState({
    ...loadTutorialState(),
    workspaceSeeded: true,
    workspaceId: created.id,
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-workspaces-updated"));
  }

  if (options?.switchTo) {
    await switchWorkspace(created.id);
  }

  return created;
}

export async function startTutorial(options?: {
  ensureWorkspace?: boolean;
}): Promise<TutorialState> {
  const shouldSeed = options?.ensureWorkspace !== false;
  if (shouldSeed) {
    await ensureStartHereWorkspace({ switchTo: true });
  }
  const current = loadTutorialState();
  const nextIndex = findNextIncompleteIndex(current.completedSteps, current.currentStepIndex);
  return saveTutorialState({
    ...current,
    status: "active",
    currentStepIndex: nextIndex,
  });
}

export function resumeTutorial(): TutorialState {
  const current = loadTutorialState();
  const nextIndex = findNextIncompleteIndex(current.completedSteps, current.currentStepIndex);
  return saveTutorialState({
    ...current,
    status: "active",
    currentStepIndex: nextIndex,
  });
}

export function skipTutorial(): TutorialState {
  const current = loadTutorialState();
  return saveTutorialState({
    ...current,
    status: "skipped",
  });
}

export async function replayTutorial(): Promise<TutorialState> {
  const current = loadTutorialState();
  // Only switch to "Start here" if it still exists and is active — never recreate a deleted one.
  const wsStatus = getStartHereWorkspaceStatus();
  if (wsStatus.status === "active" && wsStatus.workspace && getActiveWorkspaceId() !== wsStatus.workspace.id) {
    await switchWorkspace(wsStatus.workspace.id);
  } else if (!current.workspaceSeeded) {
    await ensureStartHereWorkspace({ switchTo: true });
  }
  const latest = loadTutorialState();
  return saveTutorialState({
    ...latest,
    status: "active",
    currentStepIndex: 0,
    completedSteps: [],
  });
}

export function resetTutorialProgress(): TutorialState {
  const current = loadTutorialState();
  return saveTutorialState({
    ...current,
    status: "idle",
    currentStepIndex: 0,
    completedSteps: [],
  });
}

export function goToTutorialStep(index: number): TutorialState {
  const current = loadTutorialState();
  const clamped = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, Math.floor(index)));
  return saveTutorialState({
    ...current,
    status: "active",
    currentStepIndex: clamped,
  });
}

export function completeTutorialStep(stepId: TutorialStepId): TutorialState {
  const current = loadTutorialState();
  const already = current.completedSteps.includes(stepId);
  const completedSteps = already ? current.completedSteps : [...current.completedSteps, stepId];

  const allCoreDone = CORE_TUTORIAL_STEPS.every((s) => completedSteps.includes(s.id));
  const allDone = TUTORIAL_STEPS.every((s) => completedSteps.includes(s.id));

  let status: TutorialStatus = current.status;
  let currentStepIndex = current.currentStepIndex;

  if (allDone) {
    status = "completed";
    currentStepIndex = TUTORIAL_STEPS.length - 1;
  } else if (current.status === "active") {
    const activeStep = TUTORIAL_STEPS[current.currentStepIndex];
    if (activeStep?.id === stepId) {
      if (current.currentStepIndex < TUTORIAL_STEPS.length - 1) {
        currentStepIndex = current.currentStepIndex + 1;
      } else if (allCoreDone) {
        status = "completed";
      } else {
        currentStepIndex = findNextIncompleteIndex(completedSteps, 0);
      }
    }
  }

  return saveTutorialState({
    ...current,
    status,
    currentStepIndex,
    completedSteps,
  });
}

export function skipOptionalTutorialStep(): TutorialState {
  const current = loadTutorialState();
  const step = TUTORIAL_STEPS[current.currentStepIndex];
  if (!step || !step.optional) return current;

  if (current.currentStepIndex >= TUTORIAL_STEPS.length - 1) {
    const allCoreDone = CORE_TUTORIAL_STEPS.every((s) => current.completedSteps.includes(s.id));
    return saveTutorialState({
      ...current,
      status: allCoreDone ? "completed" : "active",
      currentStepIndex: allCoreDone
        ? TUTORIAL_STEPS.length - 1
        : findNextIncompleteIndex(current.completedSteps, 0),
    });
  }

  return saveTutorialState({
    ...current,
    currentStepIndex: current.currentStepIndex + 1,
  });
}

export function finishTutorial(): TutorialState {
  const current = loadTutorialState();
  return saveTutorialState({
    ...current,
    status: "completed",
  });
}

export function handleTutorialAction(action: TutorialAction): TutorialState {
  const current = loadTutorialState();
  if (current.status !== "active") return current;
  const step = TUTORIAL_STEPS[current.currentStepIndex];
  if (!step) return current;
  if (step.action === action) {
    return completeTutorialStep(step.id);
  }
  return current;
}

export function getTutorialProgress(state: TutorialState): {
  coreDone: number;
  coreTotal: number;
  optionalDone: number;
  optionalTotal: number;
  totalDone: number;
  totalSteps: number;
} {
  const coreDone = CORE_TUTORIAL_STEPS.filter((s) => state.completedSteps.includes(s.id)).length;
  const optionalDone = OPTIONAL_TUTORIAL_STEPS.filter((s) => state.completedSteps.includes(s.id)).length;
  return {
    coreDone,
    coreTotal: CORE_TUTORIAL_STEPS.length,
    optionalDone,
    optionalTotal: OPTIONAL_TUTORIAL_STEPS.length,
    totalDone: state.completedSteps.length,
    totalSteps: TUTORIAL_STEPS.length,
  };
}

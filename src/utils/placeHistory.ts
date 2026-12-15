import { normalizeHomeTabId } from "../shortcuts";

export interface PlaceEntry {
  key: string;
  label: string;
  url: string;
}

interface StoredPlaceHistory {
  current: PlaceEntry | null;
  stack: PlaceEntry[];
}

export const PLACE_HISTORY_STORAGE_KEY = "panga_place_history_v1";
export const PLACE_HISTORY_EVENT = "panga-place-history-updated";
export const MAX_PLACE_HISTORY = 20;

let state: StoredPlaceHistory | null = null;

function readFromSession(): StoredPlaceHistory {
  if (typeof window === "undefined" || !window.sessionStorage) {
    return { current: null, stack: [] };
  }
  try {
    const raw = window.sessionStorage.getItem(PLACE_HISTORY_STORAGE_KEY);
    if (!raw) return { current: null, stack: [] };
    const parsed = JSON.parse(raw) as Partial<StoredPlaceHistory> | null;
    if (!parsed || typeof parsed !== "object") return { current: null, stack: [] };
    const isValidEntry = (e: unknown): e is PlaceEntry =>
      Boolean(
        e &&
          typeof e === "object" &&
          typeof (e as PlaceEntry).key === "string" &&
          typeof (e as PlaceEntry).label === "string" &&
          typeof (e as PlaceEntry).url === "string"
      );
    const current = isValidEntry(parsed.current) ? parsed.current : null;
    const stack = Array.isArray(parsed.stack)
      ? parsed.stack.filter(isValidEntry).slice(-MAX_PLACE_HISTORY)
      : [];
    return { current, stack };
  } catch {
    return { current: null, stack: [] };
  }
}

function writeToSession(next: StoredPlaceHistory): void {
  if (typeof window === "undefined" || !window.sessionStorage) return;
  try {
    if (!next.current && next.stack.length === 0) {
      window.sessionStorage.removeItem(PLACE_HISTORY_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(PLACE_HISTORY_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore sessionStorage failures (private mode / quota).
  }
}

function getState(): StoredPlaceHistory {
  if (state === null) {
    state = readFromSession();
  }
  return state;
}

function setState(next: StoredPlaceHistory, notify = false): void {
  state = {
    current: next.current,
    stack: next.stack.slice(-MAX_PLACE_HISTORY),
  };
  writeToSession(state);
  if (notify && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PLACE_HISTORY_EVENT));
  }
}

/** Reset only the in-memory cache so tests can simulate a page reload from sessionStorage. */
export function resetPlaceHistoryCacheForTests(): void {
  state = null;
}

/** Normalize a route into a logical Panga place (tab or top-level app page). */
export function resolvePlace(pathname: string, search = "", hash = ""): PlaceEntry | null {
  const cleanPath = (pathname || "/").replace(/\/+$/, "") || "/";
  const url = `${cleanPath}${search}${hash}`;

  if (cleanPath === "/home") {
    const params = new URLSearchParams(search);
    const rawTab = params.get("tab")?.trim() ?? "";
    if (rawTab === "Home") {
      return { key: "home:Home", label: "Home", url };
    }
    const normalized = rawTab ? normalizeHomeTabId(rawTab) : null;
    const tab = normalized ?? "TaskFlow";
    return { key: `home:${tab}`, label: tab, url };
  }
  if (cleanPath === "/settings") {
    return { key: "settings", label: "Settings", url };
  }
  if (cleanPath === "/profile") {
    return { key: "profile", label: "Profile", url };
  }
  if (cleanPath === "/customize") {
    return { key: "customize", label: "Customize Orb", url };
  }
  return null;
}

/**
 * Record navigation to a route:
 * - Same logical place: updates its latest full URL and pushes nothing.
 * - Different place: pushes the left place onto the stack (capped at 20).
 */
export function recordPlaceNavigation(pathname: string, search = "", hash = ""): PlaceEntry | null {
  const place = resolvePlace(pathname, search, hash);
  if (!place) return peekBackPlace();

  const curState = getState();
  const prev = curState.current;

  if (!prev) {
    setState({ current: place, stack: curState.stack });
    return peekBackPlace();
  }

  if (prev.key === place.key) {
    if (prev.url !== place.url || prev.label !== place.label) {
      setState({ current: place, stack: curState.stack });
    }
    return peekBackPlace();
  }

  const nextStack = [...curState.stack, prev].slice(-MAX_PLACE_HISTORY);
  setState({ current: place, stack: nextStack });
  return peekBackPlace();
}

export function peekBackPlace(): PlaceEntry | null {
  const curState = getState();
  return curState.stack.length > 0 ? curState.stack[curState.stack.length - 1] : null;
}

export function getPlaceHistoryStack(): readonly PlaceEntry[] {
  return [...getState().stack];
}

/**
 * Pop the previous place for the Back button without pushing the place being left
 * (prevents ping-ponging between two places).
 */
export function consumeBackPlace(): PlaceEntry | null {
  const curState = getState();
  if (curState.stack.length === 0) return null;
  const target = curState.stack[curState.stack.length - 1];
  const nextStack = curState.stack.slice(0, -1);
  setState({ current: target, stack: nextStack }, true);
  return target;
}

export function clearPlaceHistory(): void {
  state = { current: null, stack: [] };
  writeToSession(state);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PLACE_HISTORY_EVENT));
  }
}

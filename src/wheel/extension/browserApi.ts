// Cross-browser WebExtension API bridge for Chrome (MV3) and Firefox (MV3).
// Works without @types/chrome by typing the minimal surface we actually use.
import type { Language, Learned } from "../predict";
import { clampWheelSpeed, DEFAULT_WHEEL_SPEED } from "../speed";

export interface ExtensionSettings {
  speed: number;
  language: Language;
  floatingToggle: boolean;
  pausedHosts: string[];
}

export const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  speed: DEFAULT_WHEEL_SPEED,
  language: "en",
  floatingToggle: true,
  pausedHosts: [],
};

export interface ExtensionTab {
  id?: number;
  url?: string;
}

export interface StorageChangeMap {
  [key: string]: { oldValue?: unknown; newValue?: unknown };
}

export interface WebExtensionAPI {
  storage?: {
    local?: {
      get: (
        keys: string | string[] | Record<string, unknown>,
        callback?: (items: Record<string, unknown>) => void,
      ) => Promise<Record<string, unknown>> | void;
      set: (
        items: Record<string, unknown>,
        callback?: () => void,
      ) => Promise<void> | void;
    };
    onChanged?: {
      addListener: (fn: (changes: StorageChangeMap, areaName: string) => void) => void;
      removeListener: (fn: (changes: StorageChangeMap, areaName: string) => void) => void;
    };
  };
  runtime?: {
    getURL: (path: string) => string;
    lastError?: { message?: string };
    onMessage?: {
      addListener: (
        fn: (
          message: unknown,
          sender: unknown,
          sendResponse: (response?: unknown) => void,
        ) => boolean | void | Promise<unknown>,
      ) => void;
    };
  };
  tabs?: {
    query: (
      queryInfo: { active?: boolean; currentWindow?: boolean },
      callback?: (tabs: ExtensionTab[]) => void,
    ) => Promise<ExtensionTab[]> | void;
    sendMessage: (
      tabId: number,
      message: unknown,
      callback?: (response: unknown) => void,
    ) => Promise<unknown> | void;
  };
  commands?: {
    onCommand?: {
      addListener: (fn: (command: string) => void) => void;
    };
  };
}

export function getWebExtensionApi(): WebExtensionAPI | null {
  const g = globalThis as unknown as { browser?: WebExtensionAPI; chrome?: WebExtensionAPI };
  return g.browser ?? g.chrome ?? null;
}

export async function storageGet(keys: string | string[]): Promise<Record<string, unknown>> {
  const api = getWebExtensionApi();
  const local = api?.storage?.local;
  if (!local) return {};
  return new Promise((resolve) => {
    try {
      let settled = false;
      const done = (items: Record<string, unknown> | undefined) => {
        if (settled) return;
        settled = true;
        resolve(items ?? {});
      };
      const maybePromise = local.get(keys, done);
      if (maybePromise && typeof (maybePromise as Promise<Record<string, unknown>>).then === "function") {
        (maybePromise as Promise<Record<string, unknown>>).then(done, () => done({}));
      }
    } catch {
      resolve({});
    }
  });
}

export async function storageSet(items: Record<string, unknown>): Promise<void> {
  const api = getWebExtensionApi();
  const local = api?.storage?.local;
  if (!local) return;
  return new Promise((resolve) => {
    try {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const maybePromise = local.set(items, done);
      if (maybePromise && typeof (maybePromise as Promise<void>).then === "function") {
        (maybePromise as Promise<void>).then(done, done);
      }
    } catch {
      resolve();
    }
  });
}

export function normalizeHost(raw: string): string {
  return raw.trim().toLowerCase().replace(/^www\./, "");
}

export function isHostPaused(host: string, pausedHosts: readonly string[]): boolean {
  const clean = normalizeHost(host);
  if (!clean) return false;
  return pausedHosts.some((h) => normalizeHost(h) === clean);
}

export function toggleHostPaused(host: string, pausedHosts: readonly string[]): string[] {
  const clean = normalizeHost(host);
  if (!clean) return [...pausedHosts];
  const exists = isHostPaused(clean, pausedHosts);
  if (exists) {
    return pausedHosts.filter((h) => normalizeHost(h) !== clean);
  }
  return [...pausedHosts.filter((h) => normalizeHost(h) !== clean), clean];
}

export function sanitizeExtensionSettings(raw: Record<string, unknown>): ExtensionSettings {
  const speed = typeof raw.speed === "number" ? clampWheelSpeed(raw.speed) : DEFAULT_WHEEL_SPEED;
  const language: Language = raw.language === "sw" ? "sw" : "en";
  const floatingToggle = typeof raw.floatingToggle === "boolean" ? raw.floatingToggle : true;
  const pausedHosts = Array.isArray(raw.pausedHosts)
    ? raw.pausedHosts.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    : [];
  return { speed, language, floatingToggle, pausedHosts };
}

export async function loadExtensionSettings(): Promise<ExtensionSettings> {
  const data = await storageGet(["speed", "language", "floatingToggle", "pausedHosts"]);
  return sanitizeExtensionSettings(data);
}

export async function saveExtensionSettings(
  patch: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const current = await loadExtensionSettings();
  const next: ExtensionSettings = sanitizeExtensionSettings({ ...current, ...patch });
  await storageSet({
    speed: next.speed,
    language: next.language,
    floatingToggle: next.floatingToggle,
    pausedHosts: next.pausedHosts,
  });
  return next;
}

export async function loadExtensionLearned(language: Language): Promise<Learned> {
  const key = `learned_${language}`;
  const data = await storageGet([key]);
  const raw = data[key];
  if (!raw || typeof raw !== "object") return {};
  return raw as Learned;
}

export async function learnExtensionWord(language: Language, word: string): Promise<Learned> {
  const clean = word.trim().toLowerCase();
  const all = { ...(await loadExtensionLearned(language)) };
  if (!clean) return all;
  all[clean] = (all[clean] ?? 0) + 1;
  await storageSet({ [`learned_${language}`]: all });
  return all;
}

export async function queryActiveTab(): Promise<ExtensionTab | null> {
  const api = getWebExtensionApi();
  const tabs = api?.tabs;
  if (!tabs) return null;
  return new Promise((resolve) => {
    try {
      let settled = false;
      const done = (list: ExtensionTab[] | undefined) => {
        if (settled) return;
        settled = true;
        resolve(list?.[0] ?? null);
      };
      const maybePromise = tabs.query({ active: true, currentWindow: true }, done);
      if (maybePromise && typeof (maybePromise as Promise<ExtensionTab[]>).then === "function") {
        (maybePromise as Promise<ExtensionTab[]>).then(done, () => done([]));
      }
    } catch {
      resolve(null);
    }
  });
}

export async function sendTabMessage<T = unknown>(tabId: number, message: unknown): Promise<T | null> {
  const api = getWebExtensionApi();
  const tabs = api?.tabs;
  if (!tabs) return null;
  return new Promise((resolve) => {
    try {
      let settled = false;
      const done = (res: unknown) => {
        if (settled) return;
        settled = true;
        if (api.runtime?.lastError) {
          resolve(null);
          return;
        }
        resolve((res as T) ?? null);
      };
      const maybePromise = tabs.sendMessage(tabId, message, done);
      if (maybePromise && typeof (maybePromise as Promise<unknown>).then === "function") {
        (maybePromise as Promise<unknown>).then(done, () => done(null));
      }
    } catch {
      resolve(null);
    }
  });
}

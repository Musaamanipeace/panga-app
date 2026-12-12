// Wheel Typer's localStorage: drafts, language and learned words.
// Keys are scoped per account so one account never sees another's text.
// None of this is part of JSON snapshots or Drive sync.
import { getSessionUserId } from "../auth/sessionUserId";
import type { Language, Learned } from "./predict";
import {
  clampWheelSpeed,
  DEFAULT_WHEEL_SPEED,
  MAX_WHEEL_SPEED,
  MIN_WHEEL_SPEED,
} from "./speed";

export { clampWheelSpeed, DEFAULT_WHEEL_SPEED, MAX_WHEEL_SPEED, MIN_WHEEL_SPEED };

/** The in-app tab and the separate window keep their own drafts. */
export type DraftSlot = "tab" | "window";

const PREFIX = "panga_wheel_";
const scoped = (name: string) => `${PREFIX}${name}_${getSessionUserId() ?? "guest"}`;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked or full: keep working without it.
  }
}

export const loadDraft = (slot: DraftSlot): string => read(scoped(`draft_${slot}`)) ?? "";
export const saveDraft = (slot: DraftSlot, text: string): void =>
  write(scoped(`draft_${slot}`), text);

export const loadLanguage = (): Language => (read(scoped("language")) === "sw" ? "sw" : "en");
export const saveLanguage = (language: Language): void => write(scoped("language"), language);

export function loadWheelSpeed(): number {
  const raw = read(scoped("speed"));
  if (raw === null) return DEFAULT_WHEEL_SPEED;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampWheelSpeed(parsed) : DEFAULT_WHEEL_SPEED;
}

export const saveWheelSpeed = (speed: number): void =>
  write(scoped("speed"), String(clampWheelSpeed(speed)));

export function loadLearned(language: Language): Learned {
  try {
    const parsed: unknown = JSON.parse(read(scoped(`words_${language}`)) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Learned) : {};
  } catch {
    return {};
  }
}

export function learnWord(language: Language, word: string): void {
  const all = loadLearned(language);
  all[word] = (all[word] ?? 0) + 1;
  write(scoped(`words_${language}`), JSON.stringify(all));
}

/** Removes the current account's Wheel Typer data ("clear all data"). */
export function clearWheelStorage(): void {
  try {
    const suffix = `_${getSessionUserId() ?? "guest"}`;
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(PREFIX) && key.endsWith(suffix)) localStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: nothing to clear.
  }
}

import { useEffect, useState } from "react";

export type OrbSize = "M" | "L" | "XL";
export type OrbSide = "left" | "right";
export type OrbOrientation = "portrait" | "landscape";

export type OrbRemoteItemId =
  | "chat"
  | "search"
  | "quick_links"
  | "thought"
  | "go_to"
  | "this_screen"
  | "voice"
  | "paste"
  | "customize"
  | "settings";

export type TypingAssistantItemId =
  | "word_back"
  | "word_forward"
  | "char_back"
  | "char_forward"
  | "to_start"
  | "to_end"
  | "select_word"
  | "undo"
  | "redo"
  | "spell_fix"
  | "add_link";

export interface OrbPosition {
  side: OrbSide;
  yFraction: number;
}

export interface OrbPrefs {
  size: OrbSize;
  leftHanded: boolean;
  positions: {
    portrait: OrbPosition;
    landscape: OrbPosition;
  };
  remoteItems: OrbRemoteItemId[];
  remotePage2Items: OrbRemoteItemId[];
  typingAssistantItems: TypingAssistantItemId[];
  largeControls: boolean;
  remoteOnlyMode: boolean;
  firstRunHintDismissed: boolean;
}

export const ORB_PREFS_STORAGE_KEY = "panga_orb_prefs_v1";
export const ORB_PREFS_EVENT = "panga-orb-prefs-updated";

export const ORB_DIAMETERS: Record<OrbSize, number> = {
  M: 56,
  L: 72,
  XL: 88,
};

export const DEFAULT_REMOTE_PAGE_1: OrbRemoteItemId[] = [
  "chat",
  "search",
  "quick_links",
  "thought",
  "go_to",
  "this_screen",
];

export const DEFAULT_REMOTE_PAGE_2: OrbRemoteItemId[] = [
  "voice",
  "paste",
  "customize",
  "settings",
];

export const ALL_REMOTE_ITEM_IDS: OrbRemoteItemId[] = [
  ...DEFAULT_REMOTE_PAGE_1,
  ...DEFAULT_REMOTE_PAGE_2,
];

export const DEFAULT_TYPING_ASSISTANT_ITEMS: TypingAssistantItemId[] = [
  "word_back",
  "word_forward",
  "char_back",
  "char_forward",
  "to_start",
  "to_end",
  "select_word",
  "undo",
  "redo",
  "spell_fix",
  "add_link",
];

export const ALL_TYPING_ASSISTANT_IDS: TypingAssistantItemId[] = [
  ...DEFAULT_TYPING_ASSISTANT_ITEMS,
];

const DEFAULT_Y_FRACTION = 0.72;

function clampFraction(v: unknown, fallback = DEFAULT_Y_FRACTION): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.min(1, Math.max(0, v));
}

function normalizePosition(raw: unknown, defaultSide: OrbSide): OrbPosition {
  if (!raw || typeof raw !== "object") {
    return { side: defaultSide, yFraction: DEFAULT_Y_FRACTION };
  }
  const r = raw as Record<string, unknown>;
  const side: OrbSide = r.side === "left" || r.side === "right" ? r.side : defaultSide;
  return {
    side,
    yFraction: clampFraction(r.yFraction, DEFAULT_Y_FRACTION),
  };
}

function normalizeRemoteList(
  raw: unknown,
  fallback: OrbRemoteItemId[],
  allowEmpty = false,
): OrbRemoteItemId[] {
  if (!Array.isArray(raw)) return [...fallback];
  const valid = Array.from(
    new Set(
      raw.filter(
        (id): id is OrbRemoteItemId =>
          typeof id === "string" && (ALL_REMOTE_ITEM_IDS as string[]).includes(id),
      ),
    ),
  );
  if (allowEmpty) return valid;
  return valid.length > 0 ? valid : [...fallback];
}

function normalizeTypingList(raw: unknown): TypingAssistantItemId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_TYPING_ASSISTANT_ITEMS];
  const valid = raw.filter(
    (id): id is TypingAssistantItemId =>
      typeof id === "string" && (ALL_TYPING_ASSISTANT_IDS as string[]).includes(id),
  );
  return Array.from(new Set(valid));
}

export function defaultOrbPrefs(): OrbPrefs {
  return {
    size: "M",
    leftHanded: false,
    positions: {
      portrait: { side: "right", yFraction: DEFAULT_Y_FRACTION },
      landscape: { side: "right", yFraction: DEFAULT_Y_FRACTION },
    },
    remoteItems: [...DEFAULT_REMOTE_PAGE_1],
    remotePage2Items: [...DEFAULT_REMOTE_PAGE_2],
    typingAssistantItems: [...DEFAULT_TYPING_ASSISTANT_ITEMS],
    largeControls: false,
    remoteOnlyMode: false,
    firstRunHintDismissed: false,
  };
}

export function getOrbOrientation(
  width = typeof window !== "undefined" ? window.innerWidth : 390,
  height = typeof window !== "undefined" ? window.innerHeight : 844,
): OrbOrientation {
  return width > height ? "landscape" : "portrait";
}

export function orbDiameterPx(size: OrbSize): number {
  return ORB_DIAMETERS[size] ?? ORB_DIAMETERS.M;
}

export function getOrbPrefs(): OrbPrefs {
  const base = defaultOrbPrefs();
  if (typeof window === "undefined" || !window.localStorage) return base;
  try {
    const raw = window.localStorage.getItem(ORB_PREFS_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return base;
    const size: OrbSize =
      parsed.size === "M" || parsed.size === "L" || parsed.size === "XL" ? parsed.size : base.size;
    const leftHanded = Boolean(parsed.leftHanded);
    const defaultSide: OrbSide = leftHanded ? "left" : "right";
    const posObj =
      parsed.positions && typeof parsed.positions === "object"
        ? (parsed.positions as Record<string, unknown>)
        : {};
    return {
      size,
      leftHanded,
      positions: {
        portrait: normalizePosition(posObj.portrait, defaultSide),
        landscape: normalizePosition(posObj.landscape, defaultSide),
      },
      remoteItems: normalizeRemoteList(parsed.remoteItems, DEFAULT_REMOTE_PAGE_1, false),
      remotePage2Items: normalizeRemoteList(parsed.remotePage2Items, DEFAULT_REMOTE_PAGE_2, true),
      typingAssistantItems: normalizeTypingList(parsed.typingAssistantItems),
      largeControls: Boolean(parsed.largeControls),
      remoteOnlyMode: Boolean(parsed.remoteOnlyMode),
      firstRunHintDismissed: Boolean(parsed.firstRunHintDismissed),
    };
  } catch {
    return base;
  }
}

export function syncOrbDocumentFlags(prefs: Pick<OrbPrefs, "largeControls" | "remoteOnlyMode">): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (prefs.largeControls) {
    root.dataset.largeControls = "true";
  } else {
    delete root.dataset.largeControls;
  }
  if (prefs.remoteOnlyMode) {
    root.dataset.remoteOnly = "true";
  } else {
    delete root.dataset.remoteOnly;
  }
}

export function writeOrbPrefs(next: OrbPrefs): OrbPrefs {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.setItem(ORB_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore storage quota errors */
    }
    syncOrbDocumentFlags(next);
    window.dispatchEvent(new CustomEvent(ORB_PREFS_EVENT, { detail: next }));
  }
  return next;
}

export function updateOrbPrefs(patch: Partial<OrbPrefs>): OrbPrefs {
  const cur = getOrbPrefs();
  const next: OrbPrefs = {
    ...cur,
    ...patch,
    positions: patch.positions ?? cur.positions,
  };
  return writeOrbPrefs(next);
}

export function setOrbSize(size: OrbSize): OrbPrefs {
  return updateOrbPrefs({ size });
}

export function setOrbLeftHanded(leftHanded: boolean): OrbPrefs {
  const cur = getOrbPrefs();
  const targetDefaultSide: OrbSide = leftHanded ? "left" : "right";
  return writeOrbPrefs({
    ...cur,
    leftHanded,
    positions: {
      portrait: { side: targetDefaultSide, yFraction: cur.positions.portrait.yFraction },
      landscape: { side: targetDefaultSide, yFraction: cur.positions.landscape.yFraction },
    },
  });
}

export function setOrbPosition(orientation: OrbOrientation, pos: OrbPosition): OrbPrefs {
  const cur = getOrbPrefs();
  return writeOrbPrefs({
    ...cur,
    positions: {
      ...cur.positions,
      [orientation]: {
        side: pos.side,
        yFraction: clampFraction(pos.yFraction, DEFAULT_Y_FRACTION),
      },
    },
  });
}

export function resetOrbPosition(): OrbPrefs {
  const cur = getOrbPrefs();
  const side: OrbSide = cur.leftHanded ? "left" : "right";
  return writeOrbPrefs({
    ...cur,
    positions: {
      portrait: { side, yFraction: DEFAULT_Y_FRACTION },
      landscape: { side, yFraction: DEFAULT_Y_FRACTION },
    },
  });
}

export function clampOrbY(
  rawY: number,
  diameter: number,
  bounds: { minTop: number; maxBottom: number },
): { y: number; yFraction: number } {
  const minY = Math.max(8, bounds.minTop);
  const maxY = Math.max(minY, bounds.maxBottom - diameter);
  const y = Math.min(maxY, Math.max(minY, rawY));
  const span = maxY - minY;
  const yFraction = span > 0 ? clampFraction((y - minY) / span, DEFAULT_Y_FRACTION) : DEFAULT_Y_FRACTION;
  return { y, yFraction };
}

export function yFromFraction(
  yFraction: number,
  diameter: number,
  bounds: { minTop: number; maxBottom: number },
): number {
  const minY = Math.max(8, bounds.minTop);
  const maxY = Math.max(minY, bounds.maxBottom - diameter);
  return minY + clampFraction(yFraction, DEFAULT_Y_FRACTION) * (maxY - minY);
}

export function useOrbPrefs(): OrbPrefs {
  const [prefs, setPrefs] = useState<OrbPrefs>(() => getOrbPrefs());
  useEffect(() => {
    syncOrbDocumentFlags(prefs);
  }, [prefs]);
  useEffect(() => {
    const refresh = () => {
      const next = getOrbPrefs();
      syncOrbDocumentFlags(next);
      setPrefs(next);
    };
    window.addEventListener(ORB_PREFS_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(ORB_PREFS_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return prefs;
}

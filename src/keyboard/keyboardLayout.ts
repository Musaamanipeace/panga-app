export type KeyboardLayer = "alpha" | "symbols" | "moreSymbols";

export const ALPHA_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
  ["z", "x", "c", "v", "b", "n", "m"],
];

export const SYMBOL_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  ["@", "#", "$", "%", "&", "-", "+", "(", ")", "/"],
  ["*", '"', "'", ":", ";", "!", "?"],
];

export const NUMBER_ROW: ReadonlyArray<string> = [
  "1", "2", "3", "4", "5", "6", "7", "8", "9", "0",
];

export const MORE_SYMBOL_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  ["`", "~", "|", "\\", "{", "}", "[", "]", "<", ">"],
  ["^", "_", "=", "€", "£", "¥", "¢", "©", "®", "™"],
  ["—", "–", "«", "»", "°", "¿", "¡"],
];

/** Coding keys for Dev mode toggle (back to Normal/ABC to type words). */
export const DEV_CONTROL_ROW: ReadonlyArray<string> = [
  "Tab", "Esc", "Ctrl", "←", "↑", "↓", "→",
];

export const DEV_BRACKET_ROW: ReadonlyArray<string> = [
  "{", "}", "[", "]", "(", ")", "<", ">", ":", ";",
];

export const DEV_OPERATOR_ROW: ReadonlyArray<string> = [
  "~", "=", "/", "\\", "|", "_", "&", "'", '"',
];

export interface KeyPoint {
  x: number;
  y: number;
}

/** Normalized QWERTY letter centers in [0..10] x [0..3] space for swipe matching. */
export const QWERTY_KEY_CENTERS: Readonly<Record<string, KeyPoint>> = (() => {
  const map: Record<string, KeyPoint> = {};
  ALPHA_ROWS[0].forEach((ch, i) => {
    map[ch] = { x: i + 0.5, y: 0.5 };
  });
  ALPHA_ROWS[1].forEach((ch, i) => {
    map[ch] = { x: i + 1.0, y: 1.5 };
  });
  ALPHA_ROWS[2].forEach((ch, i) => {
    map[ch] = { x: i + 2.0, y: 2.5 };
  });
  return map;
})();

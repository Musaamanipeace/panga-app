export const LAYERS = {
  abc: [..."abcdefghijklmnopqrstuvwxyz"],
  ABC: [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"],
  "123": [..."0123456789"],
  symbols: [...".,?!'\"-:;()@#&/+=_%*"],
  emoji: ["😀", "😂", "😊", "😍", "😢", "👍", "🙏", "🔥", "🎉", "❤️"],
};
export type Layer = keyof typeof LAYERS;
const ORDER: Layer[] = ["abc", "ABC", "123", "symbols", "emoji"];

export interface State {
  text: string;
  cursor: number;
  layer: Layer;
  index: number;
  start?: number;
  pick?: number;
  words?: string[];
  autoSpaced?: number;
}
export type Action =
  | { type: "suggest"; words: string[]; start?: string }
  | { type: "accept"; pick: number }
  | { type: "move" | "layer" | "cursor"; steps: number }
  | { type: "select" | "space" | "newline" | "delete" };

export const initialState = (text = "", cursor = text.length): State => ({
  text,
  cursor: Math.max(0, Math.min(cursor, text.length)),
  layer: "abc",
  index: 0,
});

const wrap = (n: number, size: number) => ((n % size) + size) % size;
const startsSentence = (before: string) => /(^|[.!?]\s+|\n\s*)$/.test(before);

function insert(s: State, value: string): State {
  const text = s.text.slice(0, s.cursor) + value + s.text.slice(s.cursor);
  return { ...s, text, cursor: s.cursor + value.length };
}

function accept(s: State, pick: number): State {
  const word = s.words?.[pick - 1];
  if (!word) return s;
  const partial = s.text.slice(0, s.cursor).match(/[\p{L}']+$/u)?.[0] ?? "";
  const from = s.cursor - partial.length;
  const capital = partial
    ? partial[0] !== partial[0]?.toLowerCase()
    : startsSentence(s.text.slice(0, from));
  const value = `${capital ? word.charAt(0).toUpperCase() + word.slice(1) : word} `;
  const next = insert(
    {
      ...s,
      text: s.text.slice(0, from) + s.text.slice(s.cursor),
      cursor: from,
    },
    value,
  );
  return { ...next, pick: 0, words: [], autoSpaced: next.cursor };
}

export const current = (s: State): string => {
  if (s.pick) return s.words?.[s.pick - 1] ?? "";
  const char = LAYERS[s.layer][s.index]!;
  return s.layer === "abc" && startsSentence(s.text.slice(0, s.cursor))
    ? char.toUpperCase()
    : char;
};

export function reduce(s: State, a: Action): State {
  switch (a.type) {
    case "move": {
      // The ring starts at the likeliest letter; suggestions sit just behind it.
      const size = LAYERS[s.layer].length;
      const start = s.start ?? 0;
      const total = size + (s.words?.length ?? 0);
      const here = s.pick ? total - s.pick : wrap(s.index - start, size);
      const to = wrap(here + a.steps, total);
      return to < size
        ? { ...s, index: wrap(start + to, size), pick: 0 }
        : { ...s, pick: total - to };
    }
    case "suggest": {
      const found = a.start
        ? LAYERS[s.layer].findIndex((c) => c.toLowerCase() === a.start)
        : -1;
      const index = found < 0 ? s.index : found;
      return { ...s, words: a.words, index, start: index, pick: 0 };
    }
    case "accept":
      return accept(s, a.pick);
    case "layer":
      return {
        ...s,
        layer: ORDER[wrap(ORDER.indexOf(s.layer) + a.steps, ORDER.length)]!,
        index: 0,
        start: 0,
        pick: 0,
      };
    case "select": {
      if (s.pick) return accept(s, s.pick);
      const char = current(s);
      // Punctuation right after a suggestion replaces its automatic space.
      if (s.autoSpaced === s.cursor && /^[.,?!:;]$/.test(char)) {
        return insert(
          {
            ...s,
            text: s.text.slice(0, s.cursor - 1) + s.text.slice(s.cursor),
            cursor: s.cursor - 1,
          },
          `${char} `,
        );
      }
      return insert(s, char);
    }
    case "space":
      return insert(s, " ");
    case "newline":
      return insert(s, "\n");
    case "cursor": {
      const stepCount = Math.trunc(a.steps);
      if (!stepCount) return s;
      const parts = [...new Intl.Segmenter().segment(s.text)];
      if (stepCount < 0) {
        const before = parts.filter((seg) => seg.index < s.cursor);
        if (before.length === 0) return s;
        const target = before[Math.max(0, before.length + stepCount)]!;
        return { ...s, cursor: target.index, pick: 0, autoSpaced: undefined };
      }
      const after = parts.filter((seg) => seg.index + seg.segment.length > s.cursor);
      if (after.length === 0) return s;
      const target = after[Math.min(after.length - 1, stepCount - 1)]!;
      return { ...s, cursor: target.index + target.segment.length, pick: 0, autoSpaced: undefined };
    }
    case "delete": {
      const parts = [
        ...new Intl.Segmenter().segment(s.text.slice(0, s.cursor)),
      ];
      const last = parts.at(-1);
      if (!last) return s;
      return {
        ...s,
        text: s.text.slice(0, last.index) + s.text.slice(s.cursor),
        cursor: last.index,
      };
    }
  }
}

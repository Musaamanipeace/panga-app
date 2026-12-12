export interface Pack {
  words: string[];
  next: Record<string, string[]>;
}
export type Learned = Record<string, number>;

/** Up to three words for the text before the cursor, plus the likeliest next letter. */
export function predict(pack: Pack, before: string, learned: Learned = {}) {
  const partial = (before.match(/[\p{L}']+$/u)?.[0] ?? "").toLowerCase();
  const previous = before
    .slice(0, before.length - partial.length)
    .match(/([\p{L}']+) +$/u)?.[1]
    ?.toLowerCase();
  const mine = Object.keys(learned)
    .filter((w) => (learned[w] ?? 0) > 1)
    .sort((a, b) => (learned[b] ?? 0) - (learned[a] ?? 0));
  const following = (previous && pack.next[previous]) || [];
  const matches = [...new Set([...following, ...mine, ...pack.words])].filter(
    (w) => w.startsWith(partial) && w !== partial,
  );
  const weights: Record<string, number> = {};
  matches.slice(0, 200).forEach((w, rank) => {
    const letter = w.charAt(partial.length);
    weights[letter] = (weights[letter] ?? 0) + 1 / (rank + 1);
  });
  const start = Object.keys(weights).sort(
    (a, b) => (weights[b] ?? 0) - (weights[a] ?? 0),
  )[0];
  // With nothing typed, only offer words that are likely to follow the last one.
  const words = partial ? matches.slice(0, 3) : following.slice(0, 3);
  return { words, start };
}

export type Language = "en" | "sw";

/** Word data is large, so each language is a separate chunk fetched on first use. */
export async function loadPack(language: Language): Promise<Pack> {
  const data =
    language === "sw" ? await import("./data/sw.json") : await import("./data/en.json");
  return data.default as unknown as Pack;
}

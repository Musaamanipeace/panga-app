import type { Learned, Pack } from "../wheel/predict";
import { QWERTY_KEY_CENTERS, type KeyPoint } from "./keyboardLayout";

export interface SwipeSample {
  /** Normalized x in [0..10] matching QWERTY_KEY_CENTERS. */
  x: number;
  /** Normalized y in [0..3] matching QWERTY_KEY_CENTERS. */
  y: number;
}

function dist(a: KeyPoint, b: KeyPoint): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function polylineLength(pts: readonly KeyPoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i += 1) {
    len += dist(pts[i - 1], pts[i]);
  }
  return len;
}

/** Find the nearest QWERTY letter key to a normalized point. */
export function nearestLetterKey(pt: KeyPoint): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const [ch, center] of Object.entries(QWERTY_KEY_CENTERS)) {
    const d = dist(pt, center);
    if (d < bestD) {
      bestD = d;
      best = ch;
    }
  }
  return bestD <= 1.15 ? best : null;
}

/** Resample a polyline into N evenly spaced points along arc length. */
export function resamplePath(pts: readonly KeyPoint[], n: number): KeyPoint[] {
  if (pts.length === 0) return [];
  if (pts.length === 1 || n <= 1) return Array.from({ length: Math.max(1, n) }, () => pts[0]);
  const total = polylineLength(pts);
  if (total <= 1e-6) return Array.from({ length: n }, () => pts[0]);

  const out: KeyPoint[] = [pts[0]];
  const step = total / (n - 1);
  let carried = 0;
  let i = 1;
  let prev = pts[0];

  while (out.length < n && i < pts.length) {
    const curr = pts[i];
    const seg = dist(prev, curr);
    if (carried + seg >= step && seg > 1e-6) {
      const ratio = (step - carried) / seg;
      const nx = prev.x + ratio * (curr.x - prev.x);
      const ny = prev.y + ratio * (curr.y - prev.y);
      const p = { x: nx, y: ny };
      out.push(p);
      prev = p;
      carried = 0;
    } else {
      carried += seg;
      prev = curr;
      i += 1;
    }
  }
  while (out.length < n) out.push(pts[pts.length - 1]);
  return out;
}

function wordToPath(word: string): KeyPoint[] | null {
  const pts: KeyPoint[] = [];
  for (const ch of word.toLowerCase()) {
    const c = QWERTY_KEY_CENTERS[ch];
    if (!c) continue;
    const prev = pts[pts.length - 1];
    if (!prev || prev.x !== c.x || prev.y !== c.y) {
      pts.push(c);
    }
  }
  return pts.length >= 2 ? pts : null;
}

function pointToSegmentDist(p: KeyPoint, a: KeyPoint, b: KeyPoint): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-9) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq));
  return Math.hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby));
}

function wordToPathCoveragePenalty(wordPts: readonly KeyPoint[], swipePts: readonly KeyPoint[]): number {
  let sum = 0;
  for (const kp of wordPts) {
    let minD = Infinity;
    for (let i = 1; i < swipePts.length; i += 1) {
      const d = pointToSegmentDist(kp, swipePts[i - 1], swipePts[i]);
      if (d < minD) minD = d;
    }
    sum += minD;
  }
  return sum / wordPts.length;
}

function simplifySwipe(pts: readonly KeyPoint[]): KeyPoint[] {
  if (pts.length <= 2) return [...pts];
  const out: KeyPoint[] = [pts[0]];
  for (let i = 1; i < pts.length; i += 1) {
    if (dist(out[out.length - 1], pts[i]) >= 0.08) {
      out.push(pts[i]);
    }
  }
  const last = pts[pts.length - 1];
  if (dist(out[out.length - 1], last) > 0.01) out.push(last);
  return out;
}

/** Return nearby QWERTY letter keys around a normalized point (nearest first). */
export function nearbyLetterKeys(pt: KeyPoint, maxRadius = 1.45, maxCount = 6): string[] {
  const ranked: Array<{ ch: string; d: number }> = [];
  for (const [ch, center] of Object.entries(QWERTY_KEY_CENTERS)) {
    const d = dist(pt, center);
    if (d <= maxRadius) ranked.push({ ch, d });
  }
  ranked.sort((a, b) => a.d - b.d);
  if (ranked.length === 0) {
    const fallback = nearestLetterKey(pt);
    return fallback ? [fallback] : [];
  }
  return ranked.slice(0, maxCount).map((entry) => entry.ch);
}

/**
 * Matches a normalized swipe path across QWERTY keys against the active language pack.
 * Accepts neighbouring keys for the first and last letter while ranking exact matches higher.
 * Returns up to `limit` best word matches (never rewrites text automatically).
 */
export function matchSwipeWord(
  rawPoints: readonly SwipeSample[],
  pack: Pack,
  learned: Learned = {},
  limit = 3,
): string[] {
  const cleaned = simplifySwipe(rawPoints);
  if (cleaned.length < 2) return [];
  const totalLen = polylineLength(cleaned);
  if (totalLen < 0.7) return [];

  const startKeys = nearbyLetterKeys(cleaned[0]);
  const endKeys = nearbyLetterKeys(cleaned[cleaned.length - 1]);
  if (startKeys.length === 0 || endKeys.length === 0) return [];

  const primaryStart = startKeys[0];
  const primaryEnd = endKeys[0];
  const startSet = new Set(startKeys);
  const endSet = new Set(endKeys);

  const RESAMPLE_N = 16;
  const swipeSampled = resamplePath(cleaned, RESAMPLE_N);

  const freqMap = new Map<string, number>();
  const candidates: string[] = [];
  const seen = new Set<string>();

  const register = (w: string, rankScore: number) => {
    const clean = w.toLowerCase().trim();
    if (clean.length < 2 || !/^[a-z']+$/u.test(clean)) return;
    if (seen.has(clean)) return;
    const lettersOnly = clean.replace(/'/g, "");
    if (lettersOnly.length < 2) return;
    if (!startSet.has(lettersOnly[0]) || !endSet.has(lettersOnly[lettersOnly.length - 1])) return;
    // Reasonable length bounds derived from swipe path length.
    const minLen = Math.max(2, Math.floor(totalLen * 0.25));
    const maxLen = Math.min(20, Math.max(5, Math.ceil(totalLen * 1.45) + 3));
    if (lettersOnly.length < minLen || lettersOnly.length > maxLen) return;
    seen.add(clean);
    freqMap.set(clean, rankScore);
    candidates.push(clean);
  };

  for (const [word, count] of Object.entries(learned)) {
    if (count > 0) register(word, 0.25 * Math.min(count, 4));
  }
  const wordCount = pack.words.length;
  for (let i = 0; i < wordCount; i += 1) {
    // Earlier entries in pack.words are more frequent.
    const freqBonus = 0.28 * (1 - i / Math.max(1, wordCount));
    register(pack.words[i], freqBonus);
  }

  const scored: Array<{ word: string; score: number }> = [];
  for (const word of candidates) {
    const lettersOnly = word.replace(/'/g, "");
    const wordPts = wordToPath(word);
    if (!wordPts) continue;
    const wordLen = polylineLength(wordPts);
    const wordSampled = resamplePath(wordPts, RESAMPLE_N);

    let shapeDist = 0;
    for (let i = 0; i < RESAMPLE_N; i += 1) {
      shapeDist += dist(swipeSampled[i], wordSampled[i]);
    }
    shapeDist /= RESAMPLE_N;

    const coverageDist = wordToPathCoveragePenalty(wordPts, cleaned);
    const lenRatioPenalty = Math.abs(wordLen - totalLen) / Math.max(totalLen, wordLen, 1);
    const endpointDist = dist(cleaned[0], wordPts[0]) + dist(cleaned[cleaned.length - 1], wordPts[wordPts.length - 1]);
    const exactPenalty =
      (lettersOnly[0] === primaryStart ? 0 : 0.18) +
      (lettersOnly[lettersOnly.length - 1] === primaryEnd ? 0 : 0.18);
    const freqBonus = freqMap.get(word) ?? 0;

    // Lower score is better.
    const score =
      shapeDist * 1.35 +
      coverageDist * 1.15 +
      lenRatioPenalty * 0.9 +
      endpointDist * 0.35 +
      exactPenalty -
      freqBonus;

    scored.push({ word, score });
  }

  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, limit).map((x) => x.word);
}

/** Builds a synthetic normalized swipe path along a word's keys (helpful in tests). */
export function syntheticSwipePath(word: string, stepsPerEdge = 5): SwipeSample[] {
  const pts: SwipeSample[] = [];
  const letters = word.toLowerCase().replace(/[^a-z]/g, "");
  for (let i = 0; i < letters.length; i += 1) {
    const c = QWERTY_KEY_CENTERS[letters[i]];
    if (!c) continue;
    const prev = pts[pts.length - 1];
    if (!prev) {
      pts.push({ x: c.x, y: c.y });
      continue;
    }
    if (prev.x === c.x && prev.y === c.y) continue;
    for (let s = 1; s <= stepsPerEdge; s += 1) {
      const t = s / stepsPerEdge;
      pts.push({
        x: prev.x + (c.x - prev.x) * t,
        y: prev.y + (c.y - prev.y) * t,
      });
    }
  }
  return pts;
}

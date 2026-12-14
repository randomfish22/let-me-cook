import { costInternalScore } from "../ranking/cost.js";

/**
 * Weighted blend of Taste, Ease and Cost (PLAN.md 2.5). Works on global
 * scores, a friend's scores, or your own: callers pass whichever they have.
 */

export interface DimensionScores {
  /** 0-10, or null/undefined if unrated. */
  taste?: number | null;
  ease?: number | null;
  /** Average price level 1-5 (not the internal score), or null if unrated. */
  priceLevel?: number | null;
}

export interface Weights {
  taste: number;
  ease: number;
  cost: number;
}

export interface Thresholds {
  minTaste?: number;
  minEase?: number;
  /** e.g. 2 = "$$ or cheaper". */
  maxPriceLevel?: number;
}

export type PresetId = "tasty_easy" | "tasty_cheap" | "easy_cheap" | "weeknight_hero" | "dealers_choice";

export const PRESETS: Record<PresetId, { label: string; weights: Weights }> = {
  tasty_easy: { label: "Tasty + Easy", weights: { taste: 1, ease: 1, cost: 0 } },
  tasty_cheap: { label: "Tasty + Cheap", weights: { taste: 1, ease: 0, cost: 1 } },
  easy_cheap: { label: "Easy + Cheap", weights: { taste: 0, ease: 1, cost: 1 } },
  weeknight_hero: { label: "Weeknight Hero", weights: { taste: 1, ease: 1, cost: 1 } },
  // Taste-led but everything counts a little.
  dealers_choice: { label: "Dealer's choice", weights: { taste: 1, ease: 0.5, cost: 0.5 } },
};

export function validateWeights(w: Weights): void {
  for (const [k, v] of Object.entries(w)) {
    if (!(v >= 0 && v <= 1)) throw new Error(`Weight ${k} must be between 0 and 1`);
  }
  if (w.taste + w.ease + w.cost === 0) throw new Error("At least one weight must be on");
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The overall 0-10 score for a search. Returns null when the recipe is missing
 * a dimension that has a non-zero weight, or fails a threshold; such recipes
 * are excluded from blended results.
 */
export function blend(scores: DimensionScores, weights: Weights, thresholds: Thresholds = {}): number | null {
  validateWeights(weights);
  const { taste, ease, priceLevel } = scores;

  if (thresholds.minTaste !== undefined && (taste == null || taste < thresholds.minTaste)) return null;
  if (thresholds.minEase !== undefined && (ease == null || ease < thresholds.minEase)) return null;
  if (thresholds.maxPriceLevel !== undefined && (priceLevel == null || priceLevel > thresholds.maxPriceLevel)) {
    return null;
  }

  const parts: [number, number | null | undefined][] = [
    [weights.taste, taste],
    [weights.ease, ease],
    [weights.cost, priceLevel == null ? null : costInternalScore(priceLevel)],
  ];
  let num = 0;
  let den = 0;
  for (const [w, s] of parts) {
    if (w === 0) continue;
    if (s == null) return null;
    num += w * s;
    den += w;
  }
  return round1(num / den);
}

/** Sort items by blended score, best first, dropping ones that can't be blended. Stable. */
export function sortByBlend<T>(
  items: readonly T[],
  getScores: (item: T) => DimensionScores,
  weights: Weights,
  thresholds: Thresholds = {},
): { item: T; overall: number }[] {
  return items
    .map((item, i) => ({ item, i, overall: blend(getScores(item), weights, thresholds) }))
    .filter((x): x is { item: T; i: number; overall: number } => x.overall !== null)
    .sort((a, b) => b.overall - a.overall || a.i - b.i)
    .map(({ item, overall }) => ({ item, overall }));
}

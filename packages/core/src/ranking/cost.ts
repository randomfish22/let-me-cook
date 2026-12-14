/** Cost is an absolute 1-5 dollar-sign pick (PLAN.md 2.1, 2.2). */
export type PriceLevel = 1 | 2 | 3 | 4 | 5;

export const PRICE_LEVELS: readonly PriceLevel[] = [1, 2, 3, 4, 5];

export const PRICE_LABELS: Record<PriceLevel, string> = {
  1: "Pantry staples",
  2: "Budget friendly",
  3: "Moderate",
  4: "Pricey",
  5: "Splurge",
};

export const COST_HINT =
  "Consider ingredient prices, how common they are, and how much you had to buy.";

export function isPriceLevel(x: unknown): x is PriceLevel {
  return typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= 5;
}

/**
 * INTERNAL ONLY: 0-10 value where 10 = cheapest, used to blend cost with
 * Taste and Ease. Never return this from the API.
 */
export function costInternalScore(level: number): number {
  if (level < 1 || level > 5) throw new Error(`Price level out of range: ${level}`);
  return (5 - level) * 2.5;
}

/** Inverse of costInternalScore, for turning an aggregated internal score back into a level. */
export function internalScoreToLevel(score: number): number {
  return 5 - score / 2.5;
}

/** "$".."$$$$$" for a (possibly fractional, averaged) price level. */
export function dollarSigns(level: number): string {
  const n = Math.min(5, Math.max(1, Math.round(level)));
  return "$".repeat(n);
}

/** Average price level across raters, as dollar signs. Null when nobody voted. */
export function averageDollarSigns(levels: readonly number[]): string | null {
  if (levels.length === 0) return null;
  return dollarSigns(levels.reduce((a, b) => a + b, 0) / levels.length);
}

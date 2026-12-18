/**
 * Confidence-adjusted sort keys for Search (Tasty / Easy / Cheap), approved
 * by Billy on 2026-12-18. Cards still show the plain average; only the ORDER
 * uses this, so one cook's 10 ranks below a 9.0 from 1,000 cooks.
 *
 * Method: a Bayesian lower bound. Each recipe starts with PRIOR_WEIGHT
 * "virtual ratings" at the site-wide mean with spread PRIOR_SD; real ratings
 * pull it toward the recipe's own average. The sort key is the posterior mean
 * minus Z standard errors, i.e. "we're fairly sure it's at least this good".
 */

export interface ConfidenceConfig {
  /** Virtual ratings at the site mean. Higher = small samples need more ratings to climb. */
  priorWeight: number;
  /** Assumed spread of scores (0-10 scale) before a recipe has its own. */
  priorSd: number;
  /** Standard errors to subtract. 1.28 ≈ 90% one-sided. Higher = more cautious. */
  z: number;
}

export const DEFAULT_CONFIDENCE: ConfidenceConfig = { priorWeight: 5, priorSd: 2, z: 1.28 };

/** Below this many ratings a recipe is labelled "New" (it still ranks, just lower). */
export const NEW_UNTIL_RATINGS = 5;

export interface ScoreStats {
  /** Number of ratings. */
  n: number;
  /** Plain average, 0-10. */
  mean: number;
  /** Sample standard deviation of the ratings (0 or null with one rating). */
  sd?: number | null;
}

/**
 * Lower confidence bound of a recipe's true average, 0-10. Null when unrated,
 * so callers can put unrated recipes after rated ones.
 */
export function confidentScore(
  stats: ScoreStats,
  siteMean: number,
  config: ConfidenceConfig = DEFAULT_CONFIDENCE,
): number | null {
  const { n, mean } = stats;
  if (n <= 0) return null;
  const C = config.priorWeight;
  const posterior = (C * siteMean + n * mean) / (C + n);
  // Pool the recipe's own spread with the prior spread so one rating (sd 0)
  // doesn't look perfectly certain.
  const sd = stats.sd ?? 0;
  const variance = ((n - 1) * sd * sd + C * config.priorSd ** 2) / (n - 1 + C);
  const bound = posterior - (config.z * Math.sqrt(variance)) / Math.sqrt(C + n);
  return Math.max(0, Math.min(10, bound));
}

/** Flip stats for "low first" goals (e.g. least tasty): the bound then applies to 10 - score. */
export function flipStats(s: ScoreStats): ScoreStats {
  return { ...s, mean: 10 - s.mean };
}

/**
 * Compare two sort keys: higher first, unrated (null) last, ties to more ratings.
 */
export function compareConfident(
  a: { key: number | null; n: number },
  b: { key: number | null; n: number },
): number {
  if (a.key === null && b.key === null) return b.n - a.n;
  if (a.key === null) return 1;
  if (b.key === null) return -1;
  // Keys within 0.01 count as a tie.
  return Math.round(b.key * 100) - Math.round(a.key * 100) || b.n - a.n;
}

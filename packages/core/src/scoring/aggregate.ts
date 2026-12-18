/**
 * Global recipe score across users (PLAN.md 2.3).
 * Every rating counts equally; Bayesian shrinkage only protects small samples.
 */

export interface AggregateConfig {
  /** Prior strength: how many "virtual ratings" at the global mean. */
  priorWeight: number;
  /** Hide the score (show "New") below this many ratings. */
  minRatingsToShow: number;
}

export const DEFAULT_AGGREGATE_CONFIG: AggregateConfig = { priorWeight: 5, minRatingsToShow: 3 };

export interface Aggregate {
  /** Shrunk score, 0-10, one decimal. */
  score: number;
  ratingCount: number;
  /** False when ratingCount < minRatingsToShow: the UI shows "New". */
  visible: boolean;
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/** score = (C*m + sum(s_i)) / (C + n) */
export function bayesianScore(
  scores: readonly number[],
  globalMean: number,
  config: AggregateConfig = DEFAULT_AGGREGATE_CONFIG,
): Aggregate {
  const n = scores.length;
  const sum = scores.reduce((a, b) => a + b, 0);
  const C = config.priorWeight;
  const score = n + C === 0 ? globalMean : (C * globalMean + sum) / (C + n);
  return { score: round1(score), ratingCount: n, visible: n >= config.minRatingsToShow };
}

/**
 * Plain average, one decimal. Billy chose this on 2026-12-18 over Bayesian
 * shrinkage: a recipe one cook rated 10 shows 10. Null with no ratings.
 */
export function averageScore(scores: readonly number[]): number | null {
  if (!scores.length) return null;
  return round1(scores.reduce((a, b) => a + b, 0) / scores.length);
}

/** Running totals let the job update a recipe incrementally without rereading every rating. */
export interface RunningTotal {
  sum: number;
  count: number;
}

export function applyDelta(
  total: RunningTotal,
  change: { add?: number; remove?: number },
): RunningTotal {
  let { sum, count } = total;
  if (change.remove !== undefined) {
    sum -= change.remove;
    count -= 1;
  }
  if (change.add !== undefined) {
    sum += change.add;
    count += 1;
  }
  if (count < 0) throw new Error("Rating count went negative");
  return { sum: count === 0 ? 0 : sum, count };
}

export function bayesianFromTotal(
  total: RunningTotal,
  globalMean: number,
  config: AggregateConfig = DEFAULT_AGGREGATE_CONFIG,
): Aggregate {
  const C = config.priorWeight;
  const n = total.count;
  const score = n + C === 0 ? globalMean : (C * globalMean + total.sum) / (C + n);
  return { score: round1(score), ratingCount: n, visible: n >= config.minRatingsToShow };
}

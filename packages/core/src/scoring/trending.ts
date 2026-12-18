/**
 * Trending = momentum, not quality (approved by Billy on 2026-12-18).
 *
 * - Only activity in the last WINDOW_DAYS counts, each event halving in
 *   weight every HALF_LIFE_DAYS.
 * - Events: ratings (loved 2 / fine 1 / not for me 0.25), saves to a list
 *   (0.5), and imports of an existing recipe (0.75). One event of each kind
 *   per cook per recipe.
 * - Each recipe is compared with its own baseline (the BASELINE_DAYS before
 *   the window), so a steady favourite doesn't crowd out a riser.
 * - Ratings and saves from accounts younger than NEW_ACCOUNT_DAYS count
 *   NEW_ACCOUNT_WEIGHT; one cook with lots of activity in the window is
 *   spread thin (BURST_CAP events at full weight, shared out after that).
 * - Recipes rated low (average below MIN_AVERAGE once they have
 *   MIN_AVERAGE_RATINGS ratings) are left out.
 * - Recipes published in the last NEW_RECIPE_DAYS get a newness boost so
 *   they have a chance before anyone rates them.
 */

export interface TrendingConfig {
  windowDays: number;
  halfLifeDays: number;
  baselineDays: number;
  /** Event weights. */
  weights: { loved: number; fine: number; not_for_me: number; save: number; import: number };
  /** How strongly beating the recipe's own baseline lifts it (0 = ignore baseline, 1 = pure ratio). */
  liftPower: number;
  /** Smooths the lift for recipes with little activity, in event-weight units. */
  liftPrior: number;
  newAccountDays: number;
  newAccountWeight: number;
  burstCap: number;
  minAverage: number;
  minAverageRatings: number;
  newRecipeDays: number;
  newRecipeHalfLifeDays: number;
  newRecipeBoost: number;
}

export const DEFAULT_TRENDING: TrendingConfig = {
  windowDays: 14,
  halfLifeDays: 3,
  baselineDays: 28,
  weights: { loved: 2, fine: 1, not_for_me: 0.25, save: 0.5, import: 0.75 },
  liftPower: 0.5,
  liftPrior: 2,
  newAccountDays: 7,
  newAccountWeight: 0.25,
  burstCap: 15,
  minAverage: 5,
  minAverageRatings: 3,
  newRecipeDays: 14,
  newRecipeHalfLifeDays: 3,
  newRecipeBoost: 1,
};

export type TrendingEventKind = "loved" | "fine" | "not_for_me" | "save" | "import";

export interface TrendingEvent {
  recipeId: string;
  userId: string;
  kind: TrendingEventKind;
  at: Date;
  /** When the acting cook's account was created. */
  userCreatedAt: Date;
}

export interface TrendingRecipe {
  id: string;
  createdAt: Date;
  /** Plain taste average and rating count, for the low-rated cut. */
  average: number | null;
  ratingCount: number;
}

const DAY = 24 * 60 * 60 * 1000;

/** Integral of the decay curve over the window, in days: what one event per day adds up to. */
function decayedDays(c: TrendingConfig): number {
  const k = Math.LN2 / c.halfLifeDays;
  return (1 - Math.exp(-k * c.windowDays)) / k;
}

/** Score every recipe with activity or newness; returns ids, best first. */
export function trendingScores(
  events: readonly TrendingEvent[],
  recipes: readonly TrendingRecipe[],
  now: Date = new Date(),
  config: TrendingConfig = DEFAULT_TRENDING,
): { id: string; score: number }[] {
  const t = now.getTime();
  const windowStart = t - config.windowDays * DAY;
  const baselineStart = windowStart - config.baselineDays * DAY;
  const known = new Map(recipes.map((r) => [r.id, r]));

  // One event of each kind per cook per recipe: keep the newest.
  const unique = new Map<string, TrendingEvent>();
  for (const e of events) {
    const at = e.at.getTime();
    if (at < baselineStart || at > t || !known.has(e.recipeId)) continue;
    const key = `${e.recipeId}|${e.userId}|${e.kind === "save" || e.kind === "import" ? e.kind : "rating"}`;
    const prev = unique.get(key);
    if (!prev || prev.at.getTime() < at) unique.set(key, e);
  }

  // Burst control: how many window events each cook has.
  const perUser = new Map<string, number>();
  for (const e of unique.values()) if (e.at.getTime() >= windowStart) perUser.set(e.userId, (perUser.get(e.userId) ?? 0) + 1);

  const recent = new Map<string, number>();
  const baseline = new Map<string, number>();
  for (const e of unique.values()) {
    const at = e.at.getTime();
    let w = config.weights[e.kind];
    if (at - e.userCreatedAt.getTime() < config.newAccountDays * DAY) w *= config.newAccountWeight;
    if (at >= windowStart) {
      w *= Math.min(1, config.burstCap / (perUser.get(e.userId) ?? 1));
      w *= Math.pow(0.5, (t - at) / (config.halfLifeDays * DAY));
      recent.set(e.recipeId, (recent.get(e.recipeId) ?? 0) + w);
    } else {
      baseline.set(e.recipeId, (baseline.get(e.recipeId) ?? 0) + w);
    }
  }

  const span = decayedDays(config);
  const out: { id: string; score: number }[] = [];
  for (const r of recipes) {
    if (r.average !== null && r.ratingCount >= config.minAverageRatings && r.average < config.minAverage) continue;
    const now_ = recent.get(r.id) ?? 0;
    // What the window would hold at the recipe's usual pace.
    const expected = ((baseline.get(r.id) ?? 0) / config.baselineDays) * span;
    const lift = (now_ + config.liftPrior) / (expected + config.liftPrior);
    let score = now_ * Math.pow(lift, config.liftPower);
    const age = t - r.createdAt.getTime();
    if (age >= 0 && age <= config.newRecipeDays * DAY) {
      score += config.newRecipeBoost * Math.pow(0.5, age / (config.newRecipeHalfLifeDays * DAY));
    }
    if (score > 0) out.push({ id: r.id, score });
  }
  return out.sort((a, b) => b.score - a.score);
}

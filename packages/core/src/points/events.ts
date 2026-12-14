import type { PointsConfig } from "./config.js";
import { DEFAULT_POINTS_CONFIG } from "./config.js";
import type { TasteBucket } from "../ranking/types.js";

/**
 * Points as pure functions from events to ledger deltas (PLAN.md 6.2, 6.5).
 * The ledger is append-only; reversals are new negative rows, and a user's
 * total floors at zero. Nothing here touches a database.
 */

export type LedgerReason =
  | "recipe_rated"
  | "rating_changed"
  | "rating_withdrawn"
  | "new_follower"
  | "follower_withdrawn"
  | "published_recipe"
  | "completed_rating";

export interface LedgerDelta {
  userId: string;
  delta: number;
  reason: LedgerReason;
  refType: "rating" | "follow" | "recipe";
  /** Stable id of the source, so each source pays once. */
  refId: string;
}

export interface RecipeInfo {
  recipeId: string;
  authorId: string | null;
  sourceType: "original" | "imported" | "imported_verified";
  /** Flagged by the near-verbatim copy check, or fails the minimum quality check. */
  heldForReview?: boolean;
}

/** Daily usage so far, for the capped 1-point sources. */
export interface DailyUsage {
  publishOriginal: number;
  completeRating: number;
}

const earnsAuthorPoints = (r: RecipeInfo) => r.authorId !== null && r.sourceType !== "imported";

function authorPayout(bucket: TasteBucket, cfg: PointsConfig) {
  return cfg.authorRating[bucket];
}

/** A rater completes all three criteria on a recipe for the first time. */
export function onRatingCompleted(
  input: {
    raterId: string;
    recipe: RecipeInfo;
    tasteBucket: TasteBucket;
    /** Source id, e.g. the user_ratings row. One payout per rater per recipe. */
    ratingId: string;
    alreadyPaid: boolean;
    daily: DailyUsage;
  },
  cfg: PointsConfig = DEFAULT_POINTS_CONFIG,
): LedgerDelta[] {
  if (input.alreadyPaid) return [];
  const out: LedgerDelta[] = [];
  const { recipe, raterId } = input;

  // Self-rating is allowed but earns the author nothing.
  if (earnsAuthorPoints(recipe) && recipe.authorId !== raterId) {
    out.push({
      userId: recipe.authorId!,
      delta: authorPayout(input.tasteBucket, cfg),
      reason: "recipe_rated",
      refType: "rating",
      refId: input.ratingId,
    });
  }
  if (input.daily.completeRating < cfg.dailyCaps.completeRating) {
    out.push({
      userId: raterId,
      delta: cfg.completeRating,
      reason: "completed_rating",
      refType: "rating",
      refId: input.ratingId,
    });
  }
  return out;
}

/** A rater changed their Taste bucket (e.g. via re-rank). Adjusts the author's payout by the difference. */
export function onTasteBucketChanged(
  input: { raterId: string; recipe: RecipeInfo; from: TasteBucket; to: TasteBucket; ratingId: string },
  cfg: PointsConfig = DEFAULT_POINTS_CONFIG,
): LedgerDelta[] {
  const { recipe } = input;
  if (!earnsAuthorPoints(recipe) || recipe.authorId === input.raterId || input.from === input.to) return [];
  const delta = authorPayout(input.to, cfg) - authorPayout(input.from, cfg);
  if (delta === 0) return [];
  return [{ userId: recipe.authorId!, delta, reason: "rating_changed", refType: "rating", refId: input.ratingId }];
}

/** A rating was deleted: take back what it granted the author (not the rater's own 1 point). */
export function onRatingWithdrawn(
  input: { raterId: string; recipe: RecipeInfo; tasteBucket: TasteBucket; ratingId: string },
  cfg: PointsConfig = DEFAULT_POINTS_CONFIG,
): LedgerDelta[] {
  const { recipe } = input;
  if (!earnsAuthorPoints(recipe) || recipe.authorId === input.raterId) return [];
  return [
    {
      userId: recipe.authorId!,
      delta: -authorPayout(input.tasteBucket, cfg),
      reason: "rating_withdrawn",
      refType: "rating",
      refId: input.ratingId,
    },
  ];
}

/** Follow = taste vote. Flat amount, one payout per follower/followee pair, no self-follows. */
export function onFollow(
  input: { followerId: string; followeeId: string; followId: string; alreadyPaid: boolean },
  cfg: PointsConfig = DEFAULT_POINTS_CONFIG,
): LedgerDelta[] {
  if (input.followerId === input.followeeId || input.alreadyPaid) return [];
  return [{ userId: input.followeeId, delta: cfg.newFollower, reason: "new_follower", refType: "follow", refId: input.followId }];
}

export function onUnfollow(
  input: { followerId: string; followeeId: string; followId: string },
  cfg: PointsConfig = DEFAULT_POINTS_CONFIG,
): LedgerDelta[] {
  if (input.followerId === input.followeeId) return [];
  return [{ userId: input.followeeId, delta: -cfg.newFollower, reason: "follower_withdrawn", refType: "follow", refId: input.followId }];
}

/** Publishing an original recipe: token point, capped, and only once it passes the checks. */
export function onRecipePublished(
  input: { recipe: RecipeInfo; daily: DailyUsage; alreadyPaid: boolean },
  cfg: PointsConfig = DEFAULT_POINTS_CONFIG,
): LedgerDelta[] {
  const { recipe } = input;
  if (recipe.sourceType !== "original" || recipe.authorId === null) return [];
  if (recipe.heldForReview || input.alreadyPaid) return [];
  if (input.daily.publishOriginal >= cfg.dailyCaps.publishOriginal) return [];
  return [{ userId: recipe.authorId, delta: cfg.publishOriginal, reason: "published_recipe", refType: "recipe", refId: recipe.recipeId }];
}

/** A relative (comparison-ranked) rating dimension. Cost is not relative. */
export type RankedDimension = "taste" | "ease";

export type TasteBucket = "loved" | "fine" | "not_for_me";
export type EaseBucket = "easy" | "medium" | "hard";
export type Bucket = TasteBucket | EaseBucket;

/**
 * One rank slot. Recipes the user called "too tough to call" share a slot,
 * so they share a rank and a score.
 */
export interface Slot {
  bucket: Bucket;
  recipeIds: string[];
}

/**
 * A user's full ranked list for one dimension, best first.
 * Invariant: slots are grouped by bucket in band order (best bucket first),
 * no slot is empty, and each recipe appears at most once.
 */
export type RankedList = Slot[];

export interface ScoredEntry {
  recipeId: string;
  bucket: Bucket;
  /** 0-based rank across the whole list; tied recipes share a rank. */
  rank: number;
  /** 0-10, one decimal place. */
  score: number;
}

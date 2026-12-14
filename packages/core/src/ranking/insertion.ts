import { bucketRange, contains, insertSlot, joinSlot } from "./list.js";
import type { Bucket, RankedDimension, RankedList } from "./types.js";

/**
 * Binary insertion of one new recipe into its bucket (PLAN.md 2.1).
 * Pure and serializable, so the server can store it in a rating session.
 *
 * The search runs over slot indexes [lo, hi) of the full list, limited to the
 * chosen bucket. Each step compares the new recipe with one recipe of the
 * middle slot.
 */
export interface InsertionState {
  dimension: RankedDimension;
  recipeId: string;
  bucket: Bucket;
  list: RankedList;
  lo: number;
  hi: number;
  /** Recipes the user said they can't compare against. */
  skipped: string[];
  /** The slot and recipe currently being compared, or null when done. */
  pending: { slot: number; againstRecipeId: string } | null;
  /** Set when insertion is finished. */
  result: RankedList | null;
  comparisons: ComparisonRecord[];
}

/** better = the new recipe beats the shown one; worse = it loses. */
export type ComparisonAnswer = "better" | "worse" | "tie" | "skip";

export interface ComparisonRecord {
  againstRecipeId: string;
  answer: ComparisonAnswer;
}

export function startInsertion(
  dimension: RankedDimension,
  list: RankedList,
  recipeId: string,
  bucket: Bucket,
): InsertionState {
  if (contains(list, recipeId)) throw new Error(`Recipe ${recipeId} is already ranked; remove it first`);
  const { start, end } = bucketRange(dimension, list, bucket);
  return advance({
    dimension,
    recipeId,
    bucket,
    list,
    lo: start,
    hi: end,
    skipped: [],
    pending: null,
    result: null,
    comparisons: [],
  });
}

export function answerComparison(state: InsertionState, answer: ComparisonAnswer): InsertionState {
  if (state.result || !state.pending) throw new Error("Insertion is already complete");
  const { slot, againstRecipeId } = state.pending;
  const comparisons = [...state.comparisons, { againstRecipeId, answer }];
  const base = { ...state, comparisons, pending: null };
  switch (answer) {
    case "better":
      return advance({ ...base, hi: slot });
    case "worse":
      return advance({ ...base, lo: slot + 1 });
    case "tie":
      return { ...base, lo: slot, hi: slot, result: joinSlot(state.list, slot, state.recipeId) };
    case "skip":
      return advance({ ...base, skipped: [...state.skipped, againstRecipeId] });
  }
}

/** Pick the next comparison, or finish when the range is empty. */
function advance(state: InsertionState): InsertionState {
  const { lo, hi, list, skipped } = state;
  if (lo >= hi) return { ...state, pending: null, result: insertSlot(list, lo, state.bucket, state.recipeId) };

  const mid = Math.floor((lo + hi) / 2);
  // Try the middle slot first, then fan out to its neighbours inside [lo, hi).
  for (let d = 0; d < hi - lo; d++) {
    for (const s of d === 0 ? [mid] : [mid - d, mid + d]) {
      if (s < lo || s >= hi) continue;
      const candidate = list[s]!.recipeIds.find((id) => !skipped.includes(id));
      if (candidate) return { ...state, pending: { slot: s, againstRecipeId: candidate } };
    }
  }
  // Everything left in range was skipped: no more information, place in the middle.
  return { ...state, lo: mid, hi: mid, pending: null, result: insertSlot(list, mid, state.bucket, state.recipeId) };
}

/** Upper bound on comparisons for a bucket of n slots, ignoring skips. */
export function maxComparisons(slotsInBucket: number): number {
  return slotsInBucket === 0 ? 0 : Math.ceil(Math.log2(slotsInBucket + 1));
}

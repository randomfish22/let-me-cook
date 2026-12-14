import { bucketOrder } from "./buckets.js";
import type { Bucket, RankedDimension, RankedList } from "./types.js";

const clone = (list: RankedList): RankedList =>
  list.map((s) => ({ bucket: s.bucket, recipeIds: [...s.recipeIds] }));

/** [start, end) slot indexes of a bucket in the list. Empty buckets give start === end. */
export function bucketRange(
  dimension: RankedDimension,
  list: RankedList,
  bucket: Bucket,
): { start: number; end: number } {
  const want = bucketOrder(dimension, bucket);
  let start = 0;
  while (start < list.length && bucketOrder(dimension, list[start]!.bucket) < want) start++;
  let end = start;
  while (end < list.length && list[end]!.bucket === bucket) end++;
  return { start, end };
}

export function contains(list: RankedList, recipeId: string): boolean {
  return list.some((s) => s.recipeIds.includes(recipeId));
}

/** Remove a recipe; drops its slot if it was alone there. Returns a new list. */
export function removeRecipe(list: RankedList, recipeId: string): RankedList {
  return clone(list)
    .map((s) => ({ ...s, recipeIds: s.recipeIds.filter((id) => id !== recipeId) }))
    .filter((s) => s.recipeIds.length > 0);
}

/** Insert a recipe as a new slot at an absolute slot index. Returns a new list. */
export function insertSlot(list: RankedList, index: number, bucket: Bucket, recipeId: string): RankedList {
  const next = clone(list);
  next.splice(index, 0, { bucket, recipeIds: [recipeId] });
  return next;
}

/** Add a recipe to an existing slot (a tie). Returns a new list. */
export function joinSlot(list: RankedList, index: number, recipeId: string): RankedList {
  const next = clone(list);
  const slot = next[index];
  if (!slot) throw new Error(`No slot at ${index}`);
  slot.recipeIds.push(recipeId);
  return next;
}

/**
 * Drag-reorder (PLAN.md 2.4): move a recipe to a new slot position inside a bucket.
 * `indexInBucket` counts slots of the target bucket after the recipe is removed,
 * and is clamped to the bucket's size. Moving across buckets is allowed.
 */
export function moveRecipe(
  dimension: RankedDimension,
  list: RankedList,
  recipeId: string,
  bucket: Bucket,
  indexInBucket: number,
): RankedList {
  if (!contains(list, recipeId)) throw new Error(`Recipe ${recipeId} is not in the list`);
  const without = removeRecipe(list, recipeId);
  const { start, end } = bucketRange(dimension, without, bucket);
  const at = start + Math.max(0, Math.min(indexInBucket, end - start));
  return insertSlot(without, at, bucket, recipeId);
}

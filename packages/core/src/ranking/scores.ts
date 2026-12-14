import { bandFor, bucketOrder } from "./buckets.js";
import type { Bucket, RankedDimension, RankedList, ScoredEntry } from "./types.js";

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Score a slot inside its bucket's band. Slots are evenly spaced from the top
 * of the band (best) to the bottom (worst). A lone slot gets the top of the band.
 */
export function slotScore(
  dimension: RankedDimension,
  bucket: Bucket,
  indexInBucket: number,
  slotsInBucket: number,
): number {
  const { min, max } = bandFor(dimension, bucket);
  if (slotsInBucket <= 1) return max;
  return round1(max - ((max - min) * indexInBucket) / (slotsInBucket - 1));
}

/** Turn a ranked list into display-ready scores (PLAN.md 2.2). */
export function scoreList(dimension: RankedDimension, list: RankedList): ScoredEntry[] {
  assertValidList(dimension, list);
  const perBucket = new Map<Bucket, number>();
  for (const s of list) perBucket.set(s.bucket, (perBucket.get(s.bucket) ?? 0) + 1);

  const seen = new Map<Bucket, number>();
  const out: ScoredEntry[] = [];
  list.forEach((slot, rank) => {
    const idx = seen.get(slot.bucket) ?? 0;
    seen.set(slot.bucket, idx + 1);
    const score = slotScore(dimension, slot.bucket, idx, perBucket.get(slot.bucket)!);
    for (const recipeId of slot.recipeIds) out.push({ recipeId, bucket: slot.bucket, rank, score });
  });
  return out;
}

/** Throws if the list breaks the RankedList invariants. */
export function assertValidList(dimension: RankedDimension, list: RankedList): void {
  let prev = -1;
  const ids = new Set<string>();
  for (const slot of list) {
    const order = bucketOrder(dimension, slot.bucket);
    if (order < prev) throw new Error("Slots are not grouped in bucket order");
    prev = order;
    if (slot.recipeIds.length === 0) throw new Error("Empty slot");
    for (const id of slot.recipeIds) {
      if (ids.has(id)) throw new Error(`Recipe ${id} appears twice`);
      ids.add(id);
    }
  }
}

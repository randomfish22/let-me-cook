import type { Bucket, EaseBucket, RankedDimension, TasteBucket } from "./types.js";

export interface Band {
  min: number;
  max: number;
}

export const TASTE_BUCKETS: readonly TasteBucket[] = ["loved", "fine", "not_for_me"];
export const EASE_BUCKETS: readonly EaseBucket[] = ["easy", "medium", "hard"];

/** Score bands per bucket, best bucket first (PLAN.md 2.2). */
const BANDS: readonly Band[] = [
  { min: 6.7, max: 10 },
  { min: 3.4, max: 6.6 },
  { min: 0, max: 3.3 },
];

export function bucketsFor(dimension: RankedDimension): readonly Bucket[] {
  return dimension === "taste" ? TASTE_BUCKETS : EASE_BUCKETS;
}

export function isBucketFor(dimension: RankedDimension, bucket: string): bucket is Bucket {
  return (bucketsFor(dimension) as readonly string[]).includes(bucket);
}

/** 0 = best bucket. Throws for a bucket from the wrong dimension. */
export function bucketOrder(dimension: RankedDimension, bucket: Bucket): number {
  const i = bucketsFor(dimension).indexOf(bucket);
  if (i < 0) throw new Error(`Bucket "${bucket}" is not valid for ${dimension}`);
  return i;
}

export function bandFor(dimension: RankedDimension, bucket: Bucket): Band {
  return BANDS[bucketOrder(dimension, bucket)]!;
}

export const BUCKET_LABELS: Record<Bucket, string> = {
  loved: "Loved it",
  fine: "It was fine",
  not_for_me: "Not for me",
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
};

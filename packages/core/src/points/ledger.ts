import { DEFAULT_TIERS, type Tier } from "./config.js";
import type { LedgerDelta } from "./events.js";

/** Cached total from the append-only ledger. Never negative. */
export function totalPoints(deltas: readonly Pick<LedgerDelta, "delta">[]): number {
  return Math.max(0, deltas.reduce((sum, d) => sum + d.delta, 0));
}

export interface TierProgress {
  points: number;
  tier: Tier;
  nextTier: Tier | null;
  /** Points still needed for the next tier; 0 at the top. */
  pointsToNext: number;
  /** 0-1 progress through the current tier. */
  fraction: number;
}

export function tierProgress(points: number, tiers: readonly Tier[] = DEFAULT_TIERS): TierProgress {
  const sorted = [...tiers].sort((a, b) => a.minPoints - b.minPoints);
  if (sorted.length === 0) throw new Error("No tiers configured");
  const p = Math.max(0, points);
  let idx = 0;
  while (idx + 1 < sorted.length && sorted[idx + 1]!.minPoints <= p) idx++;
  const tier = sorted[idx]!;
  const nextTier = sorted[idx + 1] ?? null;
  return {
    points: p,
    tier,
    nextTier,
    pointsToNext: nextTier ? nextTier.minPoints - p : 0,
    fraction: nextTier ? (p - tier.minPoints) / (nextTier.minPoints - tier.minPoints) : 1,
  };
}

/**
 * Moderation: reverse every ledger row matching a predicate (e.g. a bot cluster).
 * Returns offsetting rows to append; the originals are never edited.
 */
export function reverseDeltas<T extends LedgerDelta>(
  rows: readonly T[],
  predicate: (row: T) => boolean,
): LedgerDelta[] {
  return rows
    .filter(predicate)
    .map((r) => ({ ...r, delta: -r.delta }));
}

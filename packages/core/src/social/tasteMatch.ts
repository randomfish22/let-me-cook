/**
 * Taste match between two users (PLAN.md 5.2, 6.3). Informational only; it gates nothing.
 * Compares overlapping recipes using each user's own 0-10 scores.
 */

export interface TasteMatch {
  /** Recipes both users rated. */
  overlap: number;
  /** Pairs of overlapping recipes ranked in the same order by both users. */
  agreeing: number;
  /** 0-100, or null when there is too little overlap to say. */
  percent: number | null;
  /** Kendall tau-b in [-1, 1], or null. */
  tau: number | null;
}

export const MIN_OVERLAP_FOR_MATCH = 3;

/** Kendall tau-b over the recipes both users rated, mapped to a 0-100 match percent. */
export function tasteMatch(
  a: ReadonlyMap<string, number>,
  b: ReadonlyMap<string, number>,
  minOverlap = MIN_OVERLAP_FOR_MATCH,
): TasteMatch {
  const ids = [...a.keys()].filter((id) => b.has(id));
  const overlap = ids.length;
  if (overlap < minOverlap) return { overlap, agreeing: 0, percent: null, tau: null };

  let concordant = 0;
  let discordant = 0;
  let tiesA = 0;
  let tiesB = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const da = Math.sign(a.get(ids[i]!)! - a.get(ids[j]!)!);
      const db = Math.sign(b.get(ids[i]!)! - b.get(ids[j]!)!);
      if (da === 0 && db === 0) continue;
      if (da === 0) tiesA++;
      else if (db === 0) tiesB++;
      else if (da === db) concordant++;
      else discordant++;
    }
  }
  const denom = Math.sqrt((concordant + discordant + tiesA) * (concordant + discordant + tiesB));
  if (denom === 0) return { overlap, agreeing: concordant, percent: null, tau: null };
  const tau = (concordant - discordant) / denom;
  return { overlap, agreeing: concordant, percent: Math.round(((tau + 1) / 2) * 100), tau };
}

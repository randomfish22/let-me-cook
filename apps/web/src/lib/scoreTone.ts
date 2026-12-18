/**
 * Score colors (Billy, 2026-12-18): green / yellow / red by where a 0-10 score
 * falls. The bands match the rating buckets (PLAN.md 2.2), so green means the
 * "Loved it" / "Easy" range, yellow "It was fine" / "Medium", red "Not for me" / "Hard".
 * Change the thresholds here; every score chip on the site uses this.
 */
export const SCORE_BANDS = { good: 6.7, mid: 3.4 } as const;

export type ScoreTone = "good" | "mid" | "low" | "none";

export function scoreTone(score: number | null | undefined): ScoreTone {
  if (score == null) return "none";
  // Scores show one decimal, so judge the rounded value the person sees.
  const s = Math.round(score * 10) / 10;
  if (s >= SCORE_BANDS.good) return "good";
  if (s >= SCORE_BANDS.mid) return "mid";
  return "low";
}

/** Class name for a score chip, e.g. "tone tone-good". */
export const toneClass = (score: number | null | undefined) => `tone tone-${scoreTone(score)}`;

const WORDS: Record<ScoreTone, string> = { good: "high", mid: "middle", low: "low", none: "not rated yet" };
/** Words for the range, so meaning doesn't rely on color alone (tooltips, screen readers). */
export const toneWords = (score: number | null | undefined) => WORDS[scoreTone(score)];

/** Tunable point weights (PLAN.md 6.2). One config file so they can be adjusted without code changes. */
export interface PointsConfig {
  /** Points an author earns when someone completes a rating, by that rater's Taste bucket. */
  authorRating: { loved: number; fine: number; not_for_me: number };
  newFollower: number;
  publishOriginal: number;
  completeRating: number;
  /** Daily caps on the 1-point sources. */
  dailyCaps: { publishOriginal: number; completeRating: number };
}

export const DEFAULT_POINTS_CONFIG: PointsConfig = {
  authorRating: { loved: 15, fine: 8, not_for_me: 3 },
  newFollower: 8,
  publishOriginal: 1,
  completeRating: 1,
  dailyCaps: { publishOriginal: 3, completeRating: 10 },
};

export interface Tier {
  id: number;
  name: string;
  minPoints: number;
}

/** Starting tiers, 12 of them, on a gentle curve. Stored in the `tiers` table; this is the seed. */
export const DEFAULT_TIERS: readonly Tier[] = [
  [1, "First-Time Chef", 0],
  [2, "Microwave Master", 20],
  [3, "Fast Food Cook", 60],
  [4, "Line Cook", 150],
  [5, "Home Cook", 300],
  [6, "Weeknight Warrior", 550],
  [7, "Short-Order Cook", 900],
  [8, "Sous Chef", 1500],
  [9, "Chef de Cuisine", 2500],
  [10, "Executive Chef", 4000],
  [11, "Head Chef", 6500],
  [12, "Michelin Star Chef", 10000],
].map(([id, name, minPoints]) => ({ id: id as number, name: name as string, minPoints: minPoints as number }));

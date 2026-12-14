import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIERS,
  onFollow,
  onRatingCompleted,
  onRatingWithdrawn,
  onRecipePublished,
  onTasteBucketChanged,
  onUnfollow,
  reverseDeltas,
  tasteMatch,
  tierProgress,
  totalPoints,
  type RecipeInfo,
} from "../src/index.js";

const orig: RecipeInfo = { recipeId: "r", authorId: "author", sourceType: "original" };
const none = { publishOriginal: 0, completeRating: 0 };

describe("points", () => {
  it("pays the author by taste bucket and the rater 1 point", () => {
    const d = onRatingCompleted({ raterId: "u", recipe: orig, tasteBucket: "loved", ratingId: "x", alreadyPaid: false, daily: none });
    expect(d.map((x) => [x.userId, x.delta])).toEqual([["author", 15], ["u", 1]]);
    expect(onRatingCompleted({ raterId: "u", recipe: orig, tasteBucket: "not_for_me", ratingId: "x", alreadyPaid: false, daily: none })[0]!.delta).toBe(3);
  });
  it("never goes negative on payout, even for the lowest bucket", () => {
    for (const b of ["loved", "fine", "not_for_me"] as const) {
      const d = onRatingCompleted({ raterId: "u", recipe: orig, tasteBucket: b, ratingId: "x", alreadyPaid: false, daily: none });
      expect(d.every((x) => x.delta > 0)).toBe(true);
    }
  });
  it("pays once per source", () => {
    expect(onRatingCompleted({ raterId: "u", recipe: orig, tasteBucket: "loved", ratingId: "x", alreadyPaid: true, daily: none })).toEqual([]);
    expect(onFollow({ followerId: "a", followeeId: "b", followId: "f", alreadyPaid: true })).toEqual([]);
  });
  it("gives imported recipes no author points but verified imports yes", () => {
    const imp: RecipeInfo = { ...orig, authorId: null, sourceType: "imported" };
    const d = onRatingCompleted({ raterId: "u", recipe: imp, tasteBucket: "loved", ratingId: "x", alreadyPaid: false, daily: none });
    expect(d.map((x) => x.userId)).toEqual(["u"]);
    const ver: RecipeInfo = { ...orig, sourceType: "imported_verified" };
    expect(onRatingCompleted({ raterId: "u", recipe: ver, tasteBucket: "fine", ratingId: "x", alreadyPaid: false, daily: none })[0]!.delta).toBe(8);
  });
  it("excludes self-rating from the author's points", () => {
    const d = onRatingCompleted({ raterId: "author", recipe: orig, tasteBucket: "loved", ratingId: "x", alreadyPaid: false, daily: none });
    expect(d.map((x) => x.userId)).toEqual(["author"]);
    expect(d[0]!.delta).toBe(1);
  });
  it("respects daily caps", () => {
    const d = onRatingCompleted({ raterId: "u", recipe: orig, tasteBucket: "loved", ratingId: "x", alreadyPaid: false, daily: { publishOriginal: 0, completeRating: 10 } });
    expect(d.map((x) => x.userId)).toEqual(["author"]);
    expect(onRecipePublished({ recipe: orig, daily: { publishOriginal: 3, completeRating: 0 }, alreadyPaid: false })).toEqual([]);
    expect(onRecipePublished({ recipe: orig, daily: none, alreadyPaid: false })[0]!.delta).toBe(1);
  });
  it("pays nothing for imports or held recipes", () => {
    expect(onRecipePublished({ recipe: { ...orig, sourceType: "imported_verified" }, daily: none, alreadyPaid: false })).toEqual([]);
    expect(onRecipePublished({ recipe: { ...orig, heldForReview: true }, daily: none, alreadyPaid: false })).toEqual([]);
  });
  it("blocks self-follow and reverses on unfollow", () => {
    expect(onFollow({ followerId: "a", followeeId: "a", followId: "f", alreadyPaid: false })).toEqual([]);
    expect(onUnfollow({ followerId: "a", followeeId: "b", followId: "f" })[0]!.delta).toBe(-8);
  });
  it("adjusts or withdraws author points when a rating changes", () => {
    expect(onTasteBucketChanged({ raterId: "u", recipe: orig, from: "loved", to: "fine", ratingId: "x" })[0]!.delta).toBe(-7);
    expect(onRatingWithdrawn({ raterId: "u", recipe: orig, tasteBucket: "fine", ratingId: "x" })[0]!.delta).toBe(-8);
  });
  it("floors totals at zero and reverses clusters", () => {
    expect(totalPoints([{ delta: 8 }, { delta: -15 }])).toBe(0);
    const rows = onFollow({ followerId: "bot", followeeId: "b", followId: "f", alreadyPaid: false });
    expect(totalPoints([...rows, ...reverseDeltas(rows, (r) => r.refId === "f")])).toBe(0);
  });
});

describe("tiers", () => {
  it("has the 12 tiers in order", () => {
    expect(DEFAULT_TIERS).toHaveLength(12);
    expect(DEFAULT_TIERS[0]!.name).toBe("First-Time Chef");
    expect(DEFAULT_TIERS[11]!.name).toBe("Michelin Star Chef");
  });
  it("finds tier and progress", () => {
    expect(tierProgress(0).tier.name).toBe("First-Time Chef");
    const p = tierProgress(25);
    expect(p.tier.name).toBe("Microwave Master");
    expect(p.pointsToNext).toBe(35);
    expect(tierProgress(999999)).toMatchObject({ nextTier: null, fraction: 1 });
  });
});

describe("taste match", () => {
  const m = (o: Record<string, number>) => new Map(Object.entries(o));
  it("is 100 for identical order and 0 for reversed", () => {
    expect(tasteMatch(m({ a: 9, b: 7, c: 5 }), m({ a: 8, b: 6, c: 2 })).percent).toBe(100);
    expect(tasteMatch(m({ a: 9, b: 7, c: 5 }), m({ a: 2, b: 6, c: 8 })).percent).toBe(0);
  });
  it("needs enough overlap", () => {
    expect(tasteMatch(m({ a: 9, b: 7 }), m({ a: 8, b: 6 })).percent).toBeNull();
  });
});

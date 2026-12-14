import { describe, expect, it } from "vitest";
import { rating, type RankedList } from "../src/index.js";

const { startRating, startRerank, answer, currentPrompt, isComplete, result, progress } = rating;

describe("rating session", () => {
  it("walks taste -> ease -> cost -> complete", () => {
    let s = startRating({ recipeId: "r1", tasteList: [], easeList: [] });
    expect(currentPrompt(s)).toMatchObject({ type: "bucket", dimension: "taste" });
    s = answer(s, { type: "bucket", bucket: "loved" });
    expect(currentPrompt(s)).toMatchObject({ type: "bucket", dimension: "ease" });
    s = answer(s, { type: "bucket", bucket: "easy" });
    expect(currentPrompt(s).type).toBe("cost");
    expect(isComplete(s)).toBe(false);
    expect(() => result(s)).toThrow();
    s = answer(s, { type: "cost", level: 2 });
    expect(isComplete(s)).toBe(true);
    const r = result(s);
    expect(r.tasteBucket).toBe("loved");
    expect(r.priceLevel).toBe(2);
    expect(r.lists.taste).toEqual([{ bucket: "loved", recipeIds: ["r1"] }]);
  });

  it("asks comparisons when the bucket has recipes", () => {
    const taste: RankedList = [{ bucket: "loved", recipeIds: ["a"] }];
    let s = startRating({ recipeId: "r1", tasteList: taste, easeList: [] });
    s = answer(s, { type: "bucket", bucket: "loved" });
    expect(currentPrompt(s)).toMatchObject({ type: "compare", dimension: "taste", againstRecipeId: "a" });
    s = answer(s, { type: "compare", answer: "worse" });
    expect(currentPrompt(s)).toMatchObject({ type: "bucket", dimension: "ease" });
    expect(progress(s)).toEqual({ done: 1, total: 3 });
  });

  it("rejects wrong answer types, bad buckets and bad prices", () => {
    const s = startRating({ recipeId: "r1", tasteList: [], easeList: [] });
    expect(() => answer(s, { type: "cost", level: 3 })).toThrow();
    expect(() => answer(s, { type: "bucket", bucket: "easy" })).toThrow();
    let c = answer(answer(s, { type: "bucket", bucket: "fine" }), { type: "bucket", bucket: "hard" });
    expect(() => answer(c, { type: "cost", level: 6 })).toThrow();
    expect(() => answer(c, { type: "cost", level: 2.5 })).toThrow();
    c = answer(c, { type: "cost", level: 5 });
    expect(() => answer(c, { type: "cost", level: 1 })).toThrow();
  });

  it("refuses to rate an already-rated recipe", () => {
    const list: RankedList = [{ bucket: "loved", recipeIds: ["r1"] }];
    expect(() => startRating({ recipeId: "r1", tasteList: list, easeList: [] })).toThrow();
  });

  it("rerank re-runs one dimension and skips cost", () => {
    const list: RankedList = [
      { bucket: "loved", recipeIds: ["r1"] },
      { bucket: "fine", recipeIds: ["a"] },
    ];
    let s = startRerank({ recipeId: "r1", dimension: "taste", list });
    s = answer(s, { type: "bucket", bucket: "fine" });
    s = answer(s, { type: "compare", answer: "better" });
    expect(isComplete(s)).toBe(true);
    const r = result(s);
    expect(r.priceLevel).toBeNull();
    expect(r.lists.taste!.map((x) => x.recipeIds[0])).toEqual(["r1", "a"]);
    expect(r.lists.ease).toBeUndefined();
  });

  it("is serializable between requests", () => {
    let s = startRating({ recipeId: "r1", tasteList: [{ bucket: "loved", recipeIds: ["a"] }], easeList: [] });
    s = answer(s, { type: "bucket", bucket: "loved" });
    const restored = JSON.parse(JSON.stringify(s)) as typeof s;
    expect(currentPrompt(restored)).toEqual(currentPrompt(s));
  });
});

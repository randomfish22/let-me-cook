import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  answerComparison,
  assertValidList,
  moveRecipe,
  removeRecipe,
  scoreList,
  startInsertion,
  type Bucket,
  type InsertionState,
  type RankedList,
} from "../src/index.js";

/** Drive an insertion with a hidden "true quality" per recipe (higher = better). */
function insertWithOracle(
  list: RankedList,
  recipeId: string,
  bucket: Bucket,
  quality: Map<string, number>,
): InsertionState {
  let s = startInsertion("taste", list, recipeId, bucket);
  let guard = 0;
  while (!s.result) {
    if (guard++ > 100) throw new Error("did not terminate");
    const against = quality.get(s.pending!.againstRecipeId)!;
    const mine = quality.get(recipeId)!;
    s = answerComparison(s, mine > against ? "better" : mine < against ? "worse" : "tie");
  }
  return s;
}

describe("binary insertion", () => {
  it("places into an empty list with no comparisons", () => {
    const s = startInsertion("taste", [], "a", "loved");
    expect(s.result).toEqual([{ bucket: "loved", recipeIds: ["a"] }]);
    expect(s.comparisons).toHaveLength(0);
  });

  it("only compares within the chosen bucket", () => {
    const list: RankedList = [
      { bucket: "loved", recipeIds: ["l1"] },
      { bucket: "fine", recipeIds: ["f1"] },
      { bucket: "not_for_me", recipeIds: ["n1"] },
    ];
    const s = startInsertion("taste", list, "x", "fine");
    expect(s.pending?.againstRecipeId).toBe("f1");
    const done = answerComparison(s, "better");
    expect(done.result!.map((x) => x.recipeIds[0])).toEqual(["l1", "x", "f1", "n1"]);
  });

  it("goes to the bucket boundary when the bucket is empty", () => {
    const list: RankedList = [
      { bucket: "loved", recipeIds: ["l1"] },
      { bucket: "not_for_me", recipeIds: ["n1"] },
    ];
    const s = startInsertion("taste", list, "x", "fine");
    expect(s.result!.map((x) => x.recipeIds[0])).toEqual(["l1", "x", "n1"]);
  });

  it("tie joins the slot and shares a score", () => {
    const list: RankedList = [{ bucket: "loved", recipeIds: ["a"] }, { bucket: "loved", recipeIds: ["b"] }];
    const start = startInsertion("taste", list, "x", "loved");
    const tiedWith = start.pending!.againstRecipeId;
    const s = answerComparison(start, "tie");
    const scored = scoreList("taste", s.result!);
    const sa = scored.find((e) => e.recipeId === tiedWith)!;
    const sx = scored.find((e) => e.recipeId === "x")!;
    expect(sx.score).toBe(sa.score);
    expect(sx.rank).toBe(sa.rank);
  });

  it("skip moves to another comparison and still finishes", () => {
    const list: RankedList = ["a", "b", "c"].map((id) => ({ bucket: "loved" as const, recipeIds: [id] }));
    let s = startInsertion("taste", list, "x", "loved");
    const first = s.pending!.againstRecipeId;
    s = answerComparison(s, "skip");
    expect(s.pending?.againstRecipeId).not.toBe(first);
    while (!s.result) s = answerComparison(s, "skip");
    assertValidList("taste", s.result);
  });

  it("rejects a recipe that is already ranked", () => {
    expect(() => startInsertion("taste", [{ bucket: "loved", recipeIds: ["a"] }], "a", "loved")).toThrow();
  });

  it("property: always yields a consistent total order matching the oracle", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 40 }),
        (qualities) => {
          const quality = new Map<string, number>();
          let list: RankedList = [];
          qualities.forEach((q, i) => {
            const id = `r${i}`;
            quality.set(id, q);
            list = insertWithOracle(list, id, "loved", quality).result!;
          });
          assertValidList("taste", list);
          const flat = list.map((s) => quality.get(s.recipeIds[0]!)!);
          for (let i = 1; i < flat.length; i++) expect(flat[i - 1]!).toBeGreaterThanOrEqual(flat[i]!);
          // ties share a slot
          for (const s of list) expect(new Set(s.recipeIds.map((r) => quality.get(r))).size).toBe(1);
        },
      ),
    );
  });

  it("property: comparison count stays logarithmic", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 64 }), fc.integer({ min: 0, max: 64 }), (n, q) => {
        const quality = new Map<string, number>();
        let list: RankedList = [];
        for (let i = 0; i < n; i++) {
          quality.set(`r${i}`, i * 2);
          list.push({ bucket: "fine", recipeIds: [`r${i}`] });
        }
        list = list.reverse();
        quality.set("new", q);
        const s = insertWithOracle(list, "new", "fine", quality);
        expect(s.comparisons.length).toBeLessThanOrEqual(Math.ceil(Math.log2(n + 1)));
      }),
    );
  });
});

describe("scores", () => {
  it("maps buckets to bands, evenly spaced by rank", () => {
    const list: RankedList = [
      { bucket: "loved", recipeIds: ["a"] },
      { bucket: "loved", recipeIds: ["b"] },
      { bucket: "loved", recipeIds: ["c"] },
      { bucket: "fine", recipeIds: ["d"] },
      { bucket: "not_for_me", recipeIds: ["e"] },
    ];
    const by = Object.fromEntries(scoreList("taste", list).map((e) => [e.recipeId, e.score]));
    expect(by.a).toBe(10);
    expect(by.c).toBe(6.7);
    expect(by.b).toBeCloseTo(8.4, 1);
    expect(by.d).toBe(6.6);
    expect(by.e).toBe(3.3);
  });

  it("property: scores are monotonic non-increasing with rank and stay within 0-10", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom<Bucket>("loved", "fine", "not_for_me"), { maxLength: 30 }), (buckets) => {
        const order: Bucket[] = ["loved", "fine", "not_for_me"];
        const sorted = [...buckets].sort((a, b) => order.indexOf(a) - order.indexOf(b));
        const list: RankedList = sorted.map((b, i) => ({ bucket: b, recipeIds: [`r${i}`] }));
        const scored = scoreList("taste", list);
        for (let i = 1; i < scored.length; i++) expect(scored[i - 1]!.score).toBeGreaterThanOrEqual(scored[i]!.score);
        for (const s of scored) {
          expect(s.score).toBeGreaterThanOrEqual(0);
          expect(s.score).toBeLessThanOrEqual(10);
        }
      }),
    );
  });

  it("uses ease buckets for the ease dimension", () => {
    const scored = scoreList("ease", [{ bucket: "easy", recipeIds: ["a"] }]);
    expect(scored[0]!.score).toBe(10);
    expect(() => scoreList("ease", [{ bucket: "loved", recipeIds: ["a"] }])).toThrow();
  });
});

describe("list edits", () => {
  const base: RankedList = [
    { bucket: "loved", recipeIds: ["a"] },
    { bucket: "loved", recipeIds: ["b"] },
    { bucket: "fine", recipeIds: ["c"] },
  ];
  it("removes a recipe and drops empty slots", () => {
    expect(removeRecipe(base, "b").map((s) => s.recipeIds[0])).toEqual(["a", "c"]);
  });
  it("drag-reorders inside a bucket", () => {
    expect(moveRecipe("taste", base, "b", "loved", 0).map((s) => s.recipeIds[0])).toEqual(["b", "a", "c"]);
  });
  it("moves across buckets and clamps the index", () => {
    const moved = moveRecipe("taste", base, "a", "fine", 99);
    expect(moved.map((s) => [s.bucket, s.recipeIds[0]])).toEqual([
      ["loved", "b"],
      ["fine", "c"],
      ["fine", "a"],
    ]);
    assertValidList("taste", moved);
  });
});

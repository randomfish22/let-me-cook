import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  PRESETS,
  applyDelta,
  averageDollarSigns,
  bayesianFromTotal,
  bayesianScore,
  blend,
  costInternalScore,
  dollarSigns,
  sortByBlend,
} from "../src/index.js";

describe("cost", () => {
  it("maps levels to the internal 0-10 scale", () => {
    expect([1, 2, 3, 4, 5].map(costInternalScore)).toEqual([10, 7.5, 5, 2.5, 0]);
    expect(() => costInternalScore(0)).toThrow();
  });
  it("shows averages as dollar signs", () => {
    expect(dollarSigns(2.4)).toBe("$$");
    expect(averageDollarSigns([1, 3])).toBe("$$");
    expect(averageDollarSigns([])).toBeNull();
  });
});

describe("bayesian aggregate", () => {
  it("one 10 does not beat many solid ratings", () => {
    const one = bayesianScore([10], 6);
    const many = bayesianScore(Array(200).fill(8.7), 6);
    expect(many.score).toBeGreaterThan(one.score);
  });
  it("hides the score under 3 ratings", () => {
    expect(bayesianScore([9, 9], 6).visible).toBe(false);
    expect(bayesianScore([9, 9, 9], 6).visible).toBe(true);
  });
  it("incremental totals match a full recompute", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 10 }), { minLength: 1, maxLength: 50 }), (xs) => {
        let t = { sum: 0, count: 0 };
        for (const x of xs) t = applyDelta(t, { add: x });
        expect(bayesianFromTotal(t, 6)).toEqual(bayesianScore(xs, 6));
        t = applyDelta(t, { remove: xs[0]!, add: 5 });
        expect(bayesianFromTotal(t, 6)).toEqual(bayesianScore([...xs.slice(1), 5], 6));
      }),
    );
  });
});

describe("blend", () => {
  const r = { taste: 8, ease: 6, priceLevel: 2 };
  it("blends equally weighted dimensions", () => {
    expect(blend(r, PRESETS.tasty_easy.weights)).toBe(7);
    expect(blend(r, PRESETS.weeknight_hero.weights)).toBe(7.2); // (8+6+7.5)/3
  });
  it("cost moves the overall number", () => {
    expect(blend({ ...r, priceLevel: 5 }, PRESETS.weeknight_hero.weights)).toBeLessThan(
      blend({ ...r, priceLevel: 1 }, PRESETS.weeknight_hero.weights)!,
    );
  });
  it("excludes recipes missing a weighted dimension", () => {
    expect(blend({ taste: 8 }, PRESETS.tasty_easy.weights)).toBeNull();
    expect(blend({ taste: 8 }, { taste: 1, ease: 0, cost: 0 })).toBe(8);
  });
  it("applies thresholds", () => {
    const w = PRESETS.tasty_easy.weights;
    expect(blend(r, w, { minTaste: 8.5 })).toBeNull();
    expect(blend(r, w, { maxPriceLevel: 1 })).toBeNull();
    expect(blend(r, w, { maxPriceLevel: 2, minEase: 6 })).toBe(7);
  });
  it("rejects bad weights", () => {
    expect(() => blend(r, { taste: 0, ease: 0, cost: 0 })).toThrow();
    expect(() => blend(r, { taste: 2, ease: 0, cost: 0 })).toThrow();
  });
  it("sorts best first and drops unblendable items", () => {
    const items = [
      { id: "a", s: { taste: 5, ease: 5 } },
      { id: "b", s: { taste: 9, ease: 9 } },
      { id: "c", s: { taste: 9 } },
    ];
    const out = sortByBlend(items, (i) => i.s, PRESETS.tasty_easy.weights);
    expect(out.map((x) => x.item.id)).toEqual(["b", "a"]);
  });
});

import { averageScore } from "../src/scoring/aggregate.js";
describe("averageScore", () => {
  it("is the plain average, so one 10 shows 10", () => {
    expect(averageScore([10])).toBe(10);
    expect(averageScore([10, 7, 8])).toBe(8.3);
    expect(averageScore([])).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { RatingAnswer, RecipeInput, RecipeQuery, RatingStep } from "../src/index.js";

describe("contract", () => {
  it("validates rating answers", () => {
    expect(RatingAnswer.safeParse({ type: "bucket", bucket: "loved" }).success).toBe(true);
    expect(RatingAnswer.safeParse({ type: "cost", level: 6 }).success).toBe(false);
    expect(RatingAnswer.safeParse({ type: "compare", answer: "maybe" }).success).toBe(false);
  });
  it("coerces query strings and applies defaults", () => {
    const q = RecipeQuery.parse({ limit: "10", maxPrice: "2", preset: "tasty_easy" });
    expect(q).toMatchObject({ limit: 10, maxPrice: 2, sort: "taste" });
    expect(RecipeQuery.safeParse({ limit: "500" }).success).toBe(false);
  });
  it("requires a real recipe", () => {
    const ing = { raw: "x", quantity: null, unit: null, name: "x", note: null };
    expect(RecipeInput.safeParse({ title: "Pasta", ingredients: [ing], steps: ["Boil it"] }).success).toBe(false);
    expect(RecipeInput.safeParse({ title: "Pasta", ingredients: [ing, ing], steps: ["Boil it", "Eat it"] }).success).toBe(true);
  });
  it("rating steps carry a complete prompt", () => {
    const ok = RatingStep.safeParse({
      sessionId: "s", progress: { done: 3, total: 3 },
      prompt: { type: "complete", taste: 8.4, ease: 7, cost: "$$", pointsEarned: 1 },
    });
    expect(ok.success).toBe(true);
  });
});

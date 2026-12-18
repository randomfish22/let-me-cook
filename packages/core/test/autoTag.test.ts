import { describe, expect, it } from "vitest";
import { autoTag, type TagInput } from "../src/index.js";

const ing = (...raws: string[]) => raws.map((raw) => ({ raw, name: raw.replace(/^[\d\s/.]+(cups?|tbsp|tsp|g|lb|oz|cloves?|cans?)?\s*/i, "") }));
const recipe = (o: Partial<TagInput>): TagInput => ({ title: "Dish", ingredients: [], steps: ["Cook."], ...o });

describe("autoTag", () => {
  it("guesses Thai curry, quick, and dietary from ingredients", () => {
    const r = autoTag(recipe({
      title: "Weeknight green curry",
      prepMin: 10, cookMin: 15,
      ingredients: ing("1 can coconut milk", "2 tbsp green curry paste", "1 lb tofu", "1 cup thai basil", "1 tbsp soy sauce"),
    }));
    expect(r.cuisine).toBe("Thai");
    expect(r.mealType).toBe("dinner");
    expect(r.dietary).toEqual(expect.arrayContaining(["vegetarian", "vegan"]));
    expect(r.tags).toEqual(expect.arrayContaining(["thai", "dinner", "quick", "vegan", "vegetarian", "tofu"]));
  });

  it("never overrides the author and never infers allergy labels", () => {
    const r = autoTag(recipe({
      title: "Pad Thai", cuisine: "Fusion", mealType: "lunch", dietary: ["nut_free"],
      ingredients: ing("8 oz rice noodles", "2 tbsp peanuts", "1 tbsp fish sauce", "8 shrimp"),
      tags: ["Date Night"],
    }));
    expect(r.cuisine).toBe("Fusion");
    expect(r.mealType).toBe("lunch");
    expect(r.dietary).toContain("nut_free");
    expect(r.dietary).toContain("pescatarian");
    expect(r.dietary).not.toContain("vegetarian");
    expect(r.dietary).not.toContain("gluten_free");
    expect(r.tags[0]).toBe("date-night");
  });

  it("treats meat, dairy, eggs and plant look-alikes correctly", () => {
    expect(autoTag(recipe({ ingredients: ing("1 lb chicken thighs", "1 onion") })).dietary).toEqual([]);
    const veg = autoTag(recipe({ ingredients: ing("2 eggs", "1 cup milk", "1 eggplant") })).dietary;
    expect(veg).toContain("vegetarian");
    expect(veg).not.toContain("vegan");
    expect(autoTag(recipe({ ingredients: ing("1 cup coconut milk", "1 butternut squash", "2 tbsp peanut butter") })).dietary).toContain("vegan");
    // "minced garlic" is not meat; "graham crackers" is not ham.
    expect(autoTag(recipe({ ingredients: ing("3 cloves minced garlic", "6 graham crackers") })).dietary).toContain("vegan");
  });

  it("doesn't guess a diet when stock could be meat", () => {
    expect(autoTag(recipe({ ingredients: ing("4 cups stock", "1 cup rice") })).dietary).toEqual([]);
    expect(autoTag(recipe({ ingredients: ing("4 cups vegetable stock", "1 cup rice") })).dietary).toContain("vegan");
  });

  it("needs real evidence for a cuisine and meal type", () => {
    const plain = autoTag(recipe({ title: "Rice", ingredients: ing("1 cup rice", "2 cups water") }));
    expect(plain.cuisine).toBeNull();
    expect(plain.mealType).toBeNull();
    expect(autoTag(recipe({ title: "Lemon cheesecake" })).mealType).toBe("dessert");
    expect(autoTag(recipe({ title: "Fluffy pancakes" })).mealType).toBe("breakfast");
    expect(autoTag(recipe({ title: "Sheet pan supper", ingredients: ing("1 tbsp garam masala", "1 tsp turmeric", "1 cup basmati rice") })).cuisine).toBe("Indian");
    expect(autoTag(recipe({ title: "Greek lemon potatoes" })).cuisine).toBe("Mediterranean");
  });

  it("skips pantry staples and adds technique tags", () => {
    const r = autoTag(recipe({
      title: "Slow cooker pulled pork",
      ingredients: ing("3 lb pork shoulder", "1 tsp salt", "2 tbsp olive oil", "1 cup bbq sauce"),
      steps: ["Put everything in the slow cooker on low for 8 hours."],
    }));
    expect(r.tags).toEqual(expect.arrayContaining(["slow-cooker", "pork-shoulder", "bbq-sauce", "american"]));
    expect(r.tags).not.toContain("salt");
    expect(r.tags).not.toContain("olive-oil");
    expect(r.tags).not.toContain("quick");
  });
});

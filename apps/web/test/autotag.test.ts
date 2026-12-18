import { RecipeDetail, RecipeSummary } from "@letmecook/contract";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ApiContext } from "../src/api/context.js";
import { recipeHandlers } from "../src/api/recipes.js";
import { backfillAutoTags } from "../src/db/autotag.js";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { makeUser, testDb } from "./helpers.js";

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = { db, getUserId: async (req) => req.headers.get("x-user") };
}, 60_000);

const send = (user: string, method: string, data: unknown) =>
  new Request("http://t/x", { method, headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify(data) });
const get = (url: string) => new Request(`http://t${url}`);
const Page = z.object({ items: z.array(RecipeSummary) });
const ids = async (url: string) => Page.parse(await (await recipeHandlers(ctx).list(get(url))).json()).items.map((i) => i.id);

const curry = {
  title: "Weeknight green curry",
  prepMin: 10,
  cookMin: 15,
  ingredients: [
    { raw: "1 can coconut milk", quantity: 1, unit: "can", name: "coconut milk", note: null },
    { raw: "2 tbsp green curry paste", quantity: 2, unit: "tbsp", name: "green curry paste", note: null },
    { raw: "1 lb tofu", quantity: 1, unit: "lb", name: "tofu", note: null },
  ],
  steps: ["Simmer the paste in coconut milk.", "Add tofu and cook 10 minutes."],
};

describe("auto-tagging new recipes", () => {
  it("fills cuisine, meal type and diet labels so the recipe shows up in Search filters", async () => {
    const cook = await makeUser(db);
    const res = await recipeHandlers(ctx).create(send(cook.id, "POST", curry));
    expect(res.status).toBe(201);
    const { id } = await res.json();
    expect(await ids("/r?cuisine=thai&sort=newest")).toContain(id);
    expect(await ids("/r?mealType=dinner&sort=newest")).toContain(id);
    expect(await ids("/r?dietary=vegan&sort=newest")).toContain(id);
    expect(await ids("/r?maxTotalMin=30&sort=newest")).toContain(id);
    expect(await ids("/r?q=tofu&sort=newest")).toContain(id);
    expect(await ids("/r?q=quick&sort=newest")).toContain(id);
    const detail = RecipeDetail.parse(await (await recipeHandlers(ctx).detail(get("/r"), id)).json());
    expect(detail.cuisine).toBe("Thai");
    expect(detail.tags).toEqual(expect.arrayContaining(["thai", "quick", "vegan"]));
  });

  it("on edit, keeps the author's choices and refreshes derived tags without saving them as the author's", async () => {
    const cook = await makeUser(db);
    const { id } = await (await recipeHandlers(ctx).create(send(cook.id, "POST", { ...curry, title: "Green curry two", steps: [...curry.steps, "Serve."] }))).json();
    const before = RecipeDetail.parse(await (await recipeHandlers(ctx).detail(get("/r"), id)).json());
    // The editor sends back every tag it was shown, plus the author unticks vegan.
    const res = await recipeHandlers(ctx).update(
      send(cook.id, "PATCH", {
        tags: before.tags,
        dietary: ["vegetarian"],
        ingredients: [...curry.ingredients, { raw: "8 shrimp", quantity: 8, unit: null, name: "shrimp", note: null }],
      }),
      id,
    );
    expect(res.status).toBe(200);
    const [row] = await db.select().from(t.recipes).where(eq(t.recipes.id, id));
    expect(row!.tags).toEqual([]);
    expect(row!.dietary).toEqual(["vegetarian"]);
    expect(row!.autoTags).toContain("shrimp");
    expect(row!.autoTags).not.toContain("vegan");
  });

  it("backfills recipes saved before auto-tagging, without overwriting author fields", async () => {
    const [r] = await db
      .insert(t.recipes)
      .values({ sourceType: "original", title: "Fluffy pancakes", mealType: null, ingredients: [{ raw: "2 eggs", quantity: 2, unit: null, name: "eggs", note: null }], steps: ["Mix", "Fry"], contentHash: "old-pancakes", dietary: [] })
      .returning();
    const [kept] = await db
      .insert(t.recipes)
      .values({ sourceType: "original", title: "Chocolate cake", mealType: "snack", ingredients: [], steps: ["Bake", "Eat"], contentHash: "old-cake" })
      .returning();
    expect(await backfillAutoTags(db)).toBeGreaterThan(0);
    const [after] = await db.select().from(t.recipes).where(eq(t.recipes.id, r!.id));
    expect(after!.mealType).toBe("breakfast");
    expect(after!.dietary).toEqual(["vegetarian"]);
    const [cake] = await db.select().from(t.recipes).where(eq(t.recipes.id, kept!.id));
    expect(cake!.mealType).toBe("snack");
    expect(await backfillAutoTags(db)).toBe(0);
  });
});

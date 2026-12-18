import { RecipeSummary } from "@letmecook/contract";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ApiContext } from "../src/api/context.js";
import { recipeHandlers } from "../src/api/recipes.js";
import { recomputeRecipeScores } from "../src/db/ratingRepo.js";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { makeRecipe, makeUser, testDb } from "./helpers.js";

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = { db, getUserId: async (req) => req.headers.get("x-user") };
}, 60_000);

const Page = z.object({ items: z.array(RecipeSummary) });
const search = async (qs: string) => Page.parse(await (await recipeHandlers(ctx).list(new Request(`http://t/r?${qs}`))).json()).items;

/** Give a recipe taste scores from fresh cooks. */
async function scores(recipeId: string, list: number[]) {
  for (const s of list) {
    const u = await makeUser(db);
    await db.insert(t.userRankings).values({ userId: u.id, recipeId, dimension: "taste", bucket: s >= 7 ? "loved" : "fine", position: "1", score: s });
  }
  await recomputeRecipeScores(db, recipeId);
}

describe("confidence-adjusted Search order", () => {
  it("ranks one 10 below many 9s, unrated last, and shows plain averages with a New tag", async () => {
    const one = await makeRecipe(db, { title: "Fairsort lucky ten" });
    const many = await makeRecipe(db, { title: "Fairsort crowd nine" });
    const none = await makeRecipe(db, { title: "Fairsort untouched" });
    await scores(one.id, [10]);
    await scores(many.id, Array.from({ length: 30 }, (_, i) => (i % 2 ? 8.8 : 9.2)));

    for (const qs of ["q=fairsort&sort=taste", "q=fairsort&sort=blend&wTaste=1"]) {
      expect((await search(qs)).map((i) => i.id)).toEqual([many.id, one.id, none.id]);
    }
    const items = await search("q=fairsort&sort=taste");
    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get(one.id)!.taste.score).toBe(10); // display stays the plain average
    expect(byId.get(one.id)!.isNew).toBe(true);
    expect(byId.get(many.id)!.isNew).toBe(false);

    // Least tasty first: the confident low is the crowd, not the single rating.
    const low = await search("q=fairsort&sort=blend&wTaste=1&low=taste");
    expect(low.map((i) => i.id).slice(0, 2)).toEqual([many.id, one.id]);
  });
});

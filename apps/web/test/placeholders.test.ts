import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { clearPlaceholders } from "../src/db/placeholders.js";
import * as t from "../src/db/schema.js";
import { seed } from "../src/db/seed.js";
import type { Db } from "../src/db/types.js";
import { makeRecipe, makeUser, testDb } from "./helpers.js";

let db: Db;
beforeAll(async () => {
  db = await testDb();
  await seed(db, { users: 5, recipes: 12, ratingsPerUser: 6, seed: 9 });
}, 120_000);

describe("clearing placeholders", () => {
  it("removes seeded cooks and recipes and keeps real ones", async () => {
    const me = await makeUser(db, "billy");
    const mine = await makeRecipe(db, { authorId: me.id, title: "My lasagna" });
    const r = await clearPlaceholders(db);
    expect(r.users).toBe(5);
    expect(r.recipes).toBe(12);
    const left = await db.select({ id: t.recipes.id }).from(t.recipes);
    expect(left.map((x) => x.id)).toEqual([mine.id]);
    expect(await db.select().from(t.users).where(eq(t.users.id, me.id))).toHaveLength(1);
  });
});

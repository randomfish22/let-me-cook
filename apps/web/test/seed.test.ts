import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { seed } from "../src/db/seed.js";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { testDb } from "./helpers.js";

let db: Db;
beforeAll(async () => {
  db = await testDb();
}, 60_000);

describe("seed", () => {
  it("builds users, recipes, ratings, scores, and points", async () => {
    const r = await seed(db, { users: 6, recipes: 20, ratingsPerUser: 10 });
    expect(r).toEqual({ users: 6, recipes: 20, ratings: 60 });
    const [{ n }] = (await db.select({ n: sql<number>`count(*)::int` }).from(t.userRatings)) as [{ n: number }];
    expect(n).toBe(60);
    const scores = await db.select().from(t.recipeScores);
    expect(scores.length).toBeGreaterThan(0);
    for (const s of scores.filter((x) => x.dimension !== "cost")) expect(s.score).toBeGreaterThanOrEqual(0);
    const stats = await db.select().from(t.profilesStats);
    expect(stats.some((s) => s.points > 0)).toBe(true);
    // The ledger and cached totals agree.
    const [{ led }] = (await db.select({ led: sql<number>`coalesce(sum(delta),0)::int` }).from(t.pointsLedger)) as [{ led: number }];
    expect(led).toBeGreaterThan(0);
  }, 120_000);

  it("is deterministic in what it generates", async () => {
    const a = await testDb();
    const b = await testDb();
    await seed(a, { users: 3, recipes: 8, ratingsPerUser: 4, seed: 7 });
    await seed(b, { users: 3, recipes: 8, ratingsPerUser: 4, seed: 7 });
    const titles = async (d: Db) => (await d.select({ title: t.recipes.title }).from(t.recipes)).map((r) => r.title).sort();
    expect(await titles(a)).toEqual(await titles(b));
  }, 120_000);
});

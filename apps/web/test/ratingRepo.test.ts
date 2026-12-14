import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { drizzleRatingRepo } from "../src/db/ratingRepo.js";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { answerRating, startRating } from "../src/services/ratings.js";
import { makeRecipe, makeUser, testDb } from "./helpers.js";

let db: Db;
beforeAll(async () => {
  db = await testDb();
}, 60_000);

async function rate(userId: string, recipeId: string, taste: "loved" | "fine" | "not_for_me", compare: "better" | "worse" = "better") {
  const repo = drizzleRatingRepo(db);
  let step = await startRating(repo, userId, recipeId);
  const id = step.sessionId;
  step = await answerRating(repo, userId, id, { type: "bucket", bucket: taste });
  while (step.prompt.type === "compare") step = await answerRating(repo, userId, id, { type: "compare", answer: compare });
  step = await answerRating(repo, userId, id, { type: "bucket", bucket: "easy" });
  while (step.prompt.type === "compare") step = await answerRating(repo, userId, id, { type: "compare", answer: compare });
  return answerRating(repo, userId, id, { type: "cost", level: 2 });
}

describe("rating repo (real Postgres via PGlite)", () => {
  it("persists rankings, pays the author, and recomputes recipe scores", async () => {
    const author = await makeUser(db);
    const rater = await makeUser(db);
    const r1 = await makeRecipe(db, { authorId: author.id });
    const r2 = await makeRecipe(db, { authorId: author.id });

    const first = await rate(rater.id, r1.id, "loved");
    expect(first.prompt.type).toBe("complete");
    await rate(rater.id, r2.id, "loved", "worse");

    const ranks = await db.select().from(t.userRankings).where(eq(t.userRankings.userId, rater.id));
    const taste = ranks.filter((r) => r.dimension === "taste").sort((a, b) => Number(a.position) - Number(b.position));
    expect(taste.map((r) => r.recipeId)).toEqual([r1.id, r2.id]);
    expect(taste.map((r) => r.score)).toEqual([10, 6.7]);

    const [stats] = await db.select().from(t.profilesStats).where(eq(t.profilesStats.userId, author.id));
    expect(stats!.points).toBe(30); // two Loved ratings, 15 each
    const [raterStats] = await db.select().from(t.profilesStats).where(eq(t.profilesStats.userId, rater.id));
    expect(raterStats!.points).toBe(2);

    const scores = await db.select().from(t.recipeScores).where(eq(t.recipeScores.recipeId, r1.id));
    expect(scores.map((s) => s.dimension).sort()).toEqual(["cost", "ease", "taste"]);
    expect(scores.find((s) => s.dimension === "cost")!.score).toBe(2);
    expect(await db.select().from(t.ratingSessions)).toHaveLength(0);
  });

  it("a second user's rating pools into the same recipe score", async () => {
    const author = await makeUser(db);
    const a = await makeUser(db);
    const b = await makeUser(db);
    const r = await makeRecipe(db, { authorId: author.id });
    await rate(a.id, r.id, "loved");
    await rate(b.id, r.id, "fine");
    const [taste] = await db.select().from(t.recipeScores).where(eq(t.recipeScores.recipeId, r.id));
    expect(taste).toBeDefined();
    const all = await db.select().from(t.recipeScores).where(eq(t.recipeScores.recipeId, r.id));
    expect(all.every((s) => s.ratingCount === 2)).toBe(true);
  });
});

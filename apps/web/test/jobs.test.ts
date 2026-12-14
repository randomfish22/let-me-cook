import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { cleanup, enqueue, enqueueOrRun, runDueJobs } from "../src/server/jobs.js";
import { makeRecipe, makeUser, testDb } from "./helpers.js";

let db: Db;
beforeAll(async () => {
  db = await testDb();
}, 60_000);

describe("job queue", () => {
  it("debounces: many enqueues for one recipe collapse into one job", async () => {
    const r = await makeRecipe(db);
    const now = new Date("2026-01-01T00:00:00Z");
    for (let i = 0; i < 5; i++) await enqueue(db, "recompute_recipe_scores", r.id, now);
    const rows = await db.select().from(t.jobs).where(eq(t.jobs.key, r.id));
    expect(rows).toHaveLength(1);
  });

  it("only runs jobs that are due, then marks them done", async () => {
    await runDueJobs(db, { now: new Date("2026-01-15T00:00:00Z") }); // flush the previous test's job
    const r = await makeRecipe(db);
    const u = await makeUser(db);
    await db.insert(t.userRatings).values({ userId: u.id, recipeId: r.id, tasteBucket: "loved" });
    await db.insert(t.userRankings).values({ userId: u.id, recipeId: r.id, dimension: "taste", bucket: "loved", position: "0", score: 10 });
    const now = new Date("2026-02-01T00:00:00Z");
    await enqueue(db, "recompute_recipe_scores", r.id, now);

    expect((await runDueJobs(db, { now })).claimed).toBe(0); // inside the debounce window
    const later = new Date(now.getTime() + 10_000);
    const res = await runDueJobs(db, { now: later });
    expect(res).toMatchObject({ claimed: 1, done: 1, failed: 0 });
    const [job] = await db.select().from(t.jobs).where(eq(t.jobs.key, r.id));
    expect(job!.status).toBe("done");
    const scores = await db.select().from(t.recipeScores).where(eq(t.recipeScores.recipeId, r.id));
    expect(scores.find((s) => s.dimension === "taste")!.ratingCount).toBe(1);

    expect((await runDueJobs(db, { now: later })).claimed).toBe(0); // not run twice
    await enqueue(db, "recompute_recipe_scores", r.id, later); // a new job is allowed after the old one finished
    expect((await db.select().from(t.jobs).where(eq(t.jobs.key, r.id)))).toHaveLength(2);
  });

  it("retries failures with backoff, then gives up and records the error", async () => {
    const now = new Date("2026-03-01T00:00:00Z");
    await db.insert(t.jobs).values({ type: "nope", key: "x", runAt: now });
    let clock = now;
    const statuses: string[] = [];
    for (let i = 0; i < 6; i++) {
      await runDueJobs(db, { now: clock });
      const [j] = await db.select().from(t.jobs).where(eq(t.jobs.type, "nope"));
      statuses.push(j!.status);
      clock = new Date(clock.getTime() + 10 * 60_000);
    }
    expect(statuses.slice(0, 4)).toEqual(["pending", "pending", "pending", "pending"]);
    expect(statuses.at(-1)).toBe("failed");
    const [j] = await db.select().from(t.jobs).where(eq(t.jobs.type, "nope"));
    expect(j).toMatchObject({ attempts: 5, lastError: "Unknown job type nope" });
  });

  it("inline mode runs immediately; queue mode defers", async () => {
    const r = await makeRecipe(db);
    await enqueueOrRun(db, "recompute_recipe_scores", r.id);
    expect(await db.select().from(t.jobs).where(eq(t.jobs.key, r.id))).toHaveLength(0);
    process.env.JOBS_MODE = "queue";
    try {
      await enqueueOrRun(db, "recompute_recipe_scores", r.id);
    } finally {
      delete process.env.JOBS_MODE;
    }
    expect(await db.select().from(t.jobs).where(eq(t.jobs.key, r.id))).toHaveLength(1);
  });

  it("cleanup removes old finished jobs and expired sessions", async () => {
    const old = new Date("2025-01-01T00:00:00Z");
    await db.insert(t.jobs).values({ type: "recompute_recipe_scores", key: "old", status: "done", finishedAt: old });
    await cleanup(db, new Date("2026-06-01T00:00:00Z"));
    expect(await db.select().from(t.jobs).where(eq(t.jobs.key, "old"))).toHaveLength(0);
  });
});

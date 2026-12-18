import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { ApiContext } from "../src/api/context.js";
import { importHandlers } from "../src/api/imports.js";
import { moderationHandlers } from "../src/api/moderation.js";
import { LIMITS, rateLimit } from "../src/api/rateLimit.js";
import { ratingHandlers } from "../src/api/ratings.js";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { makeRecipe, makeUser, testDb } from "./helpers.js";

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = {
    db,
    getUserId: async (r) => r.headers.get("x-user"),
    importer: { resolve: async () => ["93.184.216.34"], fetchImpl: (async () => new Response("<html></html>", { headers: { "content-type": "text/html" } })) as unknown as typeof fetch },
  };
}, 60_000);

const req = (user: string, data?: unknown, method = "POST") =>
  new Request("http://t/x", { method, headers: { "x-user": user, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
const points = async (id: string) => (await db.select().from(t.profilesStats).where(eq(t.profilesStats.userId, id)))[0]?.points ?? 0;

async function rateLoved(userId: string, recipeId: string) {
  const h = ratingHandlers(ctx);
  let step = await (await h.start(req(userId, { recipeId }))).json();
  for (const answer of [{ type: "bucket", bucket: "loved" }, { type: "bucket", bucket: "easy" }, { type: "cost", level: 2 }]) {
    step = await (await h.answer(req(userId, { sessionId: step.sessionId, answer }))).json();
  }
}

describe("rate limiting", () => {
  it("allows up to the limit then returns 429, per user and per window", async () => {
    const u = await makeUser(db);
    const now = new Date("2026-01-01T00:00:00Z");
    for (let i = 0; i < LIMITS.report.max; i++) await rateLimit(db, "report", u.id, now);
    await expect(rateLimit(db, "report", u.id, now)).rejects.toMatchObject({ status: 429 });
    await rateLimit(db, "report", "someone-else", now);
    await rateLimit(db, "report", u.id, new Date("2026-01-03T00:00:00Z")); // next window
  });
});

describe("moderation", () => {
  it("only moderators can see the queue or resolve", async () => {
    const u = await makeUser(db);
    expect((await moderationHandlers(ctx).queue(req(u.id, undefined, "GET"))).status).toBe(403);
    expect((await moderationHandlers(ctx).queue(new Request("http://t/x"))).status).toBe(401);
  });

  it("takedown hides the recipe, reverses its points, and blocks the domain", async () => {
    const mod = await makeUser(db);
    await db.update(t.users).set({ isModerator: true }).where(eq(t.users.id, mod.id));
    const author = await makeUser(db);
    const rater = await makeUser(db);
    const reporter = await makeUser(db);
    const recipe = await makeRecipe(db, { authorId: author.id });
    await db.update(t.recipes).set({ sourceSite: "stolen.example" }).where(eq(t.recipes.id, recipe.id));
    await rateLoved(rater.id, recipe.id);
    expect(await points(author.id)).toBe(15);

    const rep = await (await moderationHandlers(ctx).report(req(reporter.id, { targetType: "recipe", targetId: recipe.id, reason: "copyright" }))).json();
    const queue = await (await moderationHandlers(ctx).queue(req(mod.id, undefined, "GET"))).json();
    expect(queue.reports.map((r: { id: string }) => r.id)).toContain(rep.id);

    const res = await (await moderationHandlers(ctx).resolve(req(mod.id, { action: "remove_and_block_domain" }), rep.id)).json();
    expect(res.reversedPoints).toBe(1);
    expect(await points(author.id)).toBe(0);
    const [r] = await db.select().from(t.recipes).where(eq(t.recipes.id, recipe.id));
    expect(r!.status).toBe("removed");

    // A second report on the same recipe doesn't take the points again.
    const rep2 = await (await moderationHandlers(ctx).report(req(reporter.id, { targetType: "recipe", targetId: recipe.id, reason: "spam" }))).json();
    const res2 = await (await moderationHandlers(ctx).resolve(req(mod.id, { action: "remove" }), rep2.id)).json();
    expect(res2.reversedPoints).toBe(0);
    expect((await db.select().from(t.pointsLedger).where(eq(t.pointsLedger.userId, author.id))).reduce((n, x) => n + x.delta, 0)).toBe(0);

    // The removed recipe can't be rated, and the domain can't be imported.
    expect((await ratingHandlers(ctx).start(req(rater.id, { recipeId: recipe.id }))).status).toBe(404);
    const imp = await (await importHandlers(ctx).create(req(reporter.id, { url: "https://stolen.example/x" }))).json();
    expect(imp).toMatchObject({ status: "failed", error: expect.stringMatching(/asked not to be imported/) });
  });

  it("dismissing keeps the recipe, and unknown targets 404", async () => {
    const mod = await makeUser(db);
    await db.update(t.users).set({ isModerator: true }).where(eq(t.users.id, mod.id));
    const reporter = await makeUser(db);
    const recipe = await makeRecipe(db);
    const rep = await (await moderationHandlers(ctx).report(req(reporter.id, { targetType: "recipe", targetId: recipe.id, reason: "spam" }))).json();
    await moderationHandlers(ctx).resolve(req(mod.id, { action: "dismiss" }), rep.id);
    const [r] = await db.select().from(t.recipes).where(eq(t.recipes.id, recipe.id));
    expect(r!.status).toBe("published");
    const missing = await moderationHandlers(ctx).report(req(reporter.id, { targetType: "recipe", targetId: "00000000-0000-0000-0000-000000000000", reason: "spam" }));
    expect(missing.status).toBe(404);
  });
});

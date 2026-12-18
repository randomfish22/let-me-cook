import { and, eq, gte, lt } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { ApiContext } from "../src/api/context.js";
import { discoverHandlers } from "../src/api/discover.js";
import { socialHandlers } from "../src/api/social.js";
import { recipeHandlers } from "../src/api/recipes.js";
import * as t from "../src/db/schema.js";
import { seed } from "../src/db/seed.js";
import type { Db } from "../src/db/types.js";
import { makeRecipe, makeUser, testDb } from "./helpers.js";

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = { db, getUserId: async (req) => req.headers.get("x-user") };
  await seed(db, { users: 8, recipes: 30, ratingsPerUser: 15, seed: 3 });
}, 120_000);

const req = (url: string, user?: string, method = "GET", data?: unknown) =>
  new Request(`http://t${url}`, { method, headers: { ...(user ? { "x-user": user } : {}), "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });

const points = async (id: string) => (await db.select().from(t.profilesStats).where(eq(t.profilesStats.userId, id)))[0]?.points ?? 0;

describe("social", () => {
  it("follow pays once per pair, unfollow takes it back, re-follow pays again, cycles can't farm", async () => {
    const a = await makeUser(db);
    const b = await makeUser(db);
    const h = socialHandlers(ctx);
    const before = await points(b.id);
    expect((await h.follow(req("/x", a.id, "POST"), b.handle)).status).toBe(200);
    expect(await points(b.id)).toBe(before + 8);
    await h.follow(req("/x", a.id, "POST"), b.handle); // repeat is a no-op
    expect(await points(b.id)).toBe(before + 8);
    await h.unfollow(req("/x", a.id, "DELETE"), b.id);
    expect(await points(b.id)).toBe(before);
    await h.follow(req("/x", a.id, "POST"), b.id);
    // A current follower is always worth 8, however many times they left and came back.
    expect(await points(b.id)).toBe(before + 8);
    for (let i = 0; i < 3; i++) {
      await h.unfollow(req("/x", a.id, "DELETE"), b.id);
      await h.follow(req("/x", a.id, "POST"), b.id);
    }
    expect(await points(b.id)).toBe(before + 8);
  });

  it("blocks self-follow and unknown users", async () => {
    const a = await makeUser(db);
    const h = socialHandlers(ctx);
    expect((await h.follow(req("/x", a.id, "POST"), a.id)).status).toBe(400);
    expect((await h.follow(req("/x", a.id, "POST"), "nobody-here")).status).toBe(404);
  });

  it("profile shows tier, counts and viewer taste match", async () => {
    const [u1, u2] = await db.select().from(t.users).limit(2);
    const res = await socialHandlers(ctx).profile(req("/p", u1!.id), u2!.handle);
    const p = await res.json();
    expect(p.handle).toBe(u2!.handle);
    expect(p.tier.name).toBeTruthy();
    expect(p.viewer).toHaveProperty("tasteMatch");
  });

  it("me returns the signed-in profile and requires a session", async () => {
    const [u] = await db.select().from(t.users).limit(1);
    const me = await (await socialHandlers(ctx).me(req("/me", u!.id))).json();
    expect(me.handle).toBe(u!.handle);
    expect(me.listPrivacy).toBe(u!.listPrivacy);
    expect(me.viewer).toBeNull();
    expect((await socialHandlers(ctx).me(req("/me"))).status).toBe(401);
  });

  it("rankings are ordered best-first and filter by cuisine without re-ranking", async () => {
    const [u] = await db.select().from(t.users).limit(1);
    const h = socialHandlers(ctx);
    const all = await (await h.rankings(req("/r?dimension=taste", u!.id), u!.handle)).json();
    const scores = all.items.map((i: { score: number }) => i.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    const cuisine = all.items[0].recipe.cuisine.toLowerCase();
    const filtered = await (await h.rankings(req(`/r?cuisine=${cuisine}`, u!.id), u!.handle)).json();
    expect(filtered.items.every((i: { recipe: { cuisine: string } }) => i.recipe.cuisine.toLowerCase() === cuisine)).toBe(true);
    const order = (xs: { recipe: { id: string } }[]) => xs.map((x) => x.recipe.id);
    const expected = order(all.items).filter((id: string) => order(filtered.items).includes(id));
    expect(order(filtered.items)).toEqual(expected);
  });

  it("private lists are hidden from others", async () => {
    const owner = await makeUser(db);
    await db.update(t.users).set({ listPrivacy: "private" }).where(eq(t.users.id, owner.id));
    const other = await makeUser(db);
    const h = socialHandlers(ctx);
    expect((await h.rankings(req("/r", other.id), owner.handle)).status).toBe(403);
    expect((await h.rankings(req("/r", owner.id), owner.handle)).status).toBe(200);
  });

  it("feed shows followed users' rankings", async () => {
    const [viewer] = await db.select().from(t.users).limit(1);
    const feed = await (await socialHandlers(ctx).feed(req("/f", viewer!.id))).json();
    expect(feed.items.length).toBeGreaterThan(0);
    expect(feed.items[0].text).toMatch(/ranked .* #\d+ in Taste/);
  });
});

describe("search sort direction", () => {
  const scores = async (url: string) => {
    const page = await (await recipeHandlers(ctx).list(req(url))).json();
    return page.items as { taste: { score: number }; overall: number | null }[];
  };
  it("low=taste orders least tasty first and hides overall", async () => {
    const high = await scores("/r?sort=blend&wTaste=1&limit=50");
    const low = await scores("/r?sort=blend&wTaste=1&low=taste&limit=50");
    expect(high.length).toBeGreaterThan(1);
    // Order uses confidence bounds (not plain averages), so it isn't an exact
    // reverse, but the least tasty end must lead.
    const sorted = high.map((i) => i.taste.score).sort((a, b) => a - b);
    expect(low[0]!.taste.score).toBeLessThanOrEqual(sorted[Math.floor(sorted.length / 2)]!);
    expect(high[0]!.taste.score).toBeGreaterThanOrEqual(sorted[Math.floor(sorted.length / 2)]!);
    expect(low.every((i) => i.overall === null)).toBe(true);
  });
});

describe("discovery", () => {
  it("trending, friends, for-you and similar all return recipes", async () => {
    const [viewer] = await db.select().from(t.users).limit(1);
    const d = discoverHandlers(ctx);
    const trending = await (await d.trending()).json();
    expect(trending.items.length).toBeGreaterThan(0);
    const forYou = await (await d.forYou(req("/d", viewer!.id))).json();
    expect(forYou.items.length).toBeGreaterThan(0);
    const mine = new Set((await db.select({ id: t.userRatings.recipeId }).from(t.userRatings).where(eq(t.userRatings.userId, viewer!.id))).map((r) => r.id));
    expect(forYou.items.every((i: { id: string }) => !mine.has(i.id))).toBe(true);
    const friends = await (await d.friends(req("/d", viewer!.id))).json();
    expect(friends.items.every((i: { id: string }) => !mine.has(i.id))).toBe(true);
    const [r] = await db.select().from(t.recipes).limit(1);
    expect((await d.similar(req("/s"), r!.id)).status).toBe(200);
    expect((await d.similar(req("/s"), "00000000-0000-0000-0000-000000000000")).status).toBe(404);
  });

  it("trending puts a loved real recipe ahead of new ones and placeholders", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const cook = await makeUser(db, "realcook");
    // Brand-new accounts count for less in Trending; this cook is established.
    await db.update(t.users).set({ createdAt: new Date(Date.now() - 60 * DAY) }).where(eq(t.users.id, cook.id));
    const loved = await makeRecipe(db, { authorId: cook.id, title: "Loved lasagna" });
    await db.update(t.recipes).set({ createdAt: new Date(Date.now() - 10 * DAY) }).where(eq(t.recipes.id, loved.id));
    await db.insert(t.userRatings).values({ userId: cook.id, recipeId: loved.id, tasteBucket: "loved", completedAt: new Date(Date.now() - 2 * DAY) });
    const fresh = await makeRecipe(db, { authorId: cook.id, title: "Brand new soup" });
    const items: { id: string }[] = (await (await discoverHandlers(ctx).trending()).json()).items;
    expect(items.slice(0, 2).map((i) => i.id)).toEqual([loved.id, fresh.id]);
    // Placeholders still fill the rest, except low-rated ones (average under 5 with 3+ ratings).
    expect(items.length).toBeGreaterThan(10);
    const low = await db.select({ id: t.recipeScores.recipeId }).from(t.recipeScores).where(and(eq(t.recipeScores.dimension, "taste"), gte(t.recipeScores.ratingCount, 3), lt(t.recipeScores.score, 5)));
    expect(low.length).toBeGreaterThan(0);
    expect(items.some((i) => low.some((l) => l.id === i.id))).toBe(false);
  });

  it("for-you gives new users a cold-start fallback", async () => {
    const fresh = await makeUser(db);
    const res = await discoverHandlers(ctx).forYou(req("/d", fresh.id));
    expect(res.status).toBe(200);
  });
});

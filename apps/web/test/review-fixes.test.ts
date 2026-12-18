import { RecipeDetail, RecipeSummary } from "@letmecook/contract";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ApiContext } from "../src/api/context.js";
import { discoverHandlers } from "../src/api/discover.js";
import { ratingHandlers } from "../src/api/ratings.js";
import { recipeHandlers } from "../src/api/recipes.js";
import { socialHandlers } from "../src/api/social.js";
import { withdrawHandlers } from "../src/api/withdraw.js";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { makeRecipe, makeUser, testDb } from "./helpers.js";

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = { db, getUserId: async (req) => req.headers.get("x-user") };
}, 60_000);

const post = (user: string, data: unknown) =>
  new Request("http://t/x", { method: "POST", headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify(data) });
const get = (url: string, user?: string) => new Request(`http://t${url}`, { headers: user ? { "x-user": user } : {} });
const Page = z.object({ items: z.array(RecipeSummary) });

/** Rate with the given buckets, always answering "better" in comparisons. */
async function rate(user: string, recipeId: string, taste = "loved", ease = "easy") {
  const h = ratingHandlers(ctx);
  let step = await (await h.start(post(user, { recipeId }))).json();
  const send = async (answer: unknown) => {
    const res = await h.answer(post(user, { sessionId: step.sessionId, answer }));
    step = await res.json();
    return res;
  };
  await send({ type: "bucket", bucket: taste });
  while (step.prompt?.type === "compare") await send({ type: "compare", answer: "better" });
  await send({ type: "bucket", bucket: ease });
  while (step.prompt?.type === "compare") await send({ type: "compare", answer: "better" });
  return send({ type: "cost", level: 2 });
}

const tasteScore = async (recipeId: string) =>
  (await db.select().from(t.recipeScores).where(eq(t.recipeScores.recipeId, recipeId))).find((s) => s.dimension === "taste")!.score;

describe("scores with few ratings", () => {
  it("a recipe rated once shows its score and the viewer's own 10s, not New", async () => {
    const cook = await makeUser(db);
    const r = await makeRecipe(db, { title: "Solo tens" });
    await rate(cook.id, r.id);

    const asCook = RecipeDetail.parse(await (await recipeHandlers(ctx).detail(get("/r", cook.id), r.id)).json());
    expect(asCook.taste.score).not.toBeNull();
    expect(asCook.taste.label).toBe("1 rating");
    expect(asCook.taste.mine).toBe(10);
    // Plain average: one cook's 10 shows as 10.
    expect(asCook.taste.score).toBe(10);
    expect(asCook.ease.mine).toBe(10);

    const anon = RecipeDetail.parse(await (await recipeHandlers(ctx).detail(get("/r"), r.id)).json());
    expect(anon.taste.score).not.toBeNull();
    expect(anon.taste.mine).toBeNull();
  });

  it("Search sorted by Tasty or Easy includes recipes with one rating, ahead of unrated ones", async () => {
    const cook = await makeUser(db);
    const rated = await makeRecipe(db, { title: "Rated once" });
    const unrated = await makeRecipe(db, { title: "Nobody yet" });
    await rate(cook.id, rated.id);
    for (const qs of ["sort=blend&wTaste=1", "sort=blend&wEase=1", "sort=blend&wTaste=0.5&wEase=0.5", "sort=blend&wTaste=1&low=taste"]) {
      const ids = Page.parse(await (await recipeHandlers(ctx).list(get(`/r?${qs}`))).json()).items.map((i) => i.id);
      expect(ids, qs).toContain(rated.id);
      expect(ids.indexOf(rated.id), qs).toBeLessThan(ids.indexOf(unrated.id));
    }
    // A minimum-score filter still drops recipes with no score.
    const filtered = Page.parse(await (await recipeHandlers(ctx).list(get("/r?minTaste=1"))).json()).items.map((i) => i.id);
    expect(filtered).toContain(rated.id);
    expect(filtered).not.toContain(unrated.id);
  });
});

describe("community scores follow list changes", () => {
  it("rating a new favourite lowers the cook's score for the old one, and withdrawing restores it", async () => {
    const cook = await makeUser(db);
    const first = await makeRecipe(db);
    const second = await makeRecipe(db);
    await rate(cook.id, first.id);
    const before = await tasteScore(first.id);
    await rate(cook.id, second.id); // "better" than first: first drops to the bottom of Loved
    expect(await tasteScore(first.id)).toBeLessThan(before);
    expect((await withdrawHandlers(ctx).remove(post(cook.id, {}), second.id)).status).toBe(200);
    expect(await tasteScore(first.id)).toBe(before);
  });
});

describe("stale rating sessions", () => {
  it("refuses to save a session whose list changed in another tab, instead of dropping a recipe", async () => {
    const cook = await makeUser(db);
    const a = await makeRecipe(db);
    const b = await makeRecipe(db);
    const h = ratingHandlers(ctx);
    // Start rating A, then rate B fully in another tab.
    const stepA = await (await h.start(post(cook.id, { recipeId: a.id }))).json();
    await rate(cook.id, b.id);
    let step = stepA;
    let res: Response | undefined;
    for (const answer of [{ type: "bucket", bucket: "loved" }, { type: "bucket", bucket: "easy" }, { type: "cost", level: 1 }]) {
      res = await h.answer(post(cook.id, { sessionId: step.sessionId, answer }));
      if (res.status !== 200) break;
      step = await res.json();
      while (step.prompt?.type === "compare") {
        res = await h.answer(post(cook.id, { sessionId: step.sessionId, answer: { type: "compare", answer: "better" } }));
        step = await res.json();
      }
    }
    // A's session started with an empty list, so B is missing from it: saving would drop B.
    expect(res!.status).toBe(409);
    const ranked = await db.select().from(t.userRankings).where(eq(t.userRankings.userId, cook.id));
    expect(ranked.map((x) => x.recipeId)).toContain(b.id);
    expect(ranked.map((x) => x.recipeId)).not.toContain(a.id);
  });
});

describe("privacy and removed recipes", () => {
  it("private cooks stay out of followers' feed and Friends' picks", async () => {
    const me = await makeUser(db);
    const quiet = await makeUser(db);
    await db.update(t.users).set({ listPrivacy: "private" }).where(eq(t.users.id, quiet.id));
    const r = await makeRecipe(db);
    await rate(quiet.id, r.id);
    await socialHandlers(ctx).follow(post(me.id, {}), quiet.id);
    const feed = await (await socialHandlers(ctx).feed(get("/feed", me.id))).json();
    expect(feed.items).toEqual([]);
    const friends = Page.parse(await (await discoverHandlers(ctx).friends(get("/d", me.id))).json());
    expect(friends.items).toEqual([]);
  });

  it("removed recipes disappear from Search, Trending and profiles", async () => {
    const cook = await makeUser(db);
    const r = await makeRecipe(db, { title: "Taken down" });
    await rate(cook.id, r.id);
    await db.update(t.recipes).set({ status: "removed" }).where(eq(t.recipes.id, r.id));
    const search = Page.parse(await (await recipeHandlers(ctx).list(get("/r?sort=blend&wTaste=1"))).json());
    expect(search.items.map((i) => i.id)).not.toContain(r.id);
    const trending = Page.parse(await (await discoverHandlers(ctx).trending(get("/t"))).json());
    expect(trending.items.map((i) => i.id)).not.toContain(r.id);
    const ranks = await (await socialHandlers(ctx).rankings(get("/u?dimension=taste", cook.id), cook.handle)).json();
    expect(ranks.items.every((i: { recipe?: unknown }) => i.recipe)).toBe(true);
    expect(ranks.items.map((i: { recipe: { id: string } }) => i.recipe.id)).not.toContain(r.id);
  });
});

describe("search text", () => {
  it("finds recipes by ingredient and cuisine name, and treats % literally", async () => {
    const author = await makeUser(db);
    const created = await recipeHandlers(ctx).create(
      post(author.id, {
        title: "Weeknight stew",
        cuisine: "Middle Eastern",
        ingredients: [
          { raw: "2 cups chickpeas", quantity: 2, unit: "cup", name: "chickpeas", note: null },
          { raw: "1 onion", quantity: 1, unit: null, name: "onion", note: null },
        ],
        steps: ["Simmer the chickpeas", "Serve hot"],
      }),
    );
    const { id } = await created.json();
    const ids = async (qs: string) => Page.parse(await (await recipeHandlers(ctx).list(get(`/r?${qs}`))).json()).items.map((i) => i.id);
    expect(await ids("q=chickpea")).toContain(id);
    expect(await ids("q=middle%20eastern")).toContain(id);
    expect(await ids("cuisine=middle-eastern")).toContain(id);
    expect(await ids("cuisine=Middle%20Eastern")).toContain(id);
    expect(await ids("q=%25")).not.toContain(id);
  });
});

describe("built-in lists", () => {
  it("concurrent first visits create exactly one Want to cook and one Cooked", async () => {
    const { ensureBuiltInLists } = await import("../src/db/builtInLists.js");
    const u = await makeUser(db);
    const results = await Promise.all([1, 2, 3, 4].map(() => ensureBuiltInLists(db, u.id)));
    const lists = await db.select().from(t.userLists).where(eq(t.userLists.userId, u.id));
    expect(lists.filter((l) => l.kind === "want_to_cook")).toHaveLength(1);
    expect(lists.filter((l) => l.kind === "cooked")).toHaveLength(1);
    expect(new Set(results.map((r) => r.cooked)).size).toBe(1);
  });
});

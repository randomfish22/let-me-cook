import { RatingStep, RecipeDetail, RecipeSummary } from "@letmecook/contract";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ApiContext } from "../src/api/context.js";
import { discoverHandlers } from "../src/api/discover.js";
import { listHandlers } from "../src/api/lists.js";
import { progressHandlers } from "../src/api/progress.js";
import { ratingHandlers } from "../src/api/ratings.js";
import { recipeHandlers } from "../src/api/recipes.js";
import type { Db } from "../src/db/types.js";
import { makeUser, testDb } from "./helpers.js";

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = { db, getUserId: async (req) => req.headers.get("x-user") };
}, 60_000);

const post = (url: string, user: string | null, data: unknown) =>
  new Request(`http://t${url}`, { method: "POST", headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: JSON.stringify(data) });
const get = (url: string, user?: string) => new Request(`http://t${url}`, { headers: user ? { "x-user": user } : {} });

const recipeBody = (title: string, extra = "") => ({
  title,
  cuisine: "Italian",
  prepMin: 10,
  cookMin: 20,
  ingredients: [
    { raw: `2 cups ${title} flour${extra}`, quantity: 2, unit: "cup", name: "flour", note: null },
    { raw: "1 egg", quantity: 1, unit: null, name: "egg", note: null },
  ],
  steps: [`Mix ${title}${extra}`, "Bake until done"],
});

async function rate(user: string, recipeId: string, taste: string) {
  const h = ratingHandlers(ctx);
  let res = await h.start(post("/api/v1/ratings/start", user, { recipeId }));
  expect(res.status).toBe(200);
  let step = RatingStep.parse(await res.json());
  const send = async (answer: unknown) => {
    res = await h.answer(post("/api/v1/ratings/answer", user, { sessionId: step.sessionId, answer }));
    step = RatingStep.parse(await res.json());
  };
  await send({ type: "bucket", bucket: taste });
  while ((step.prompt.type as string) === "compare") await send({ type: "compare", answer: "better" });
  await send({ type: "bucket", bucket: "easy" });
  while ((step.prompt.type as string) === "compare") await send({ type: "compare", answer: "better" });
  await send({ type: "cost", level: 1 });
  return step;
}

describe("API handlers", () => {
  it("requires sign in", async () => {
    const res = await ratingHandlers(ctx).start(post("/x", null, { recipeId: "x" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "unauthorized", message: "Sign in to continue" } });
  });

  it("validates input with the contract", async () => {
    const author = await makeUser(db);
    const res = await recipeHandlers(ctx).create(post("/r", author.id, { title: "x" }));
    expect(res.status).toBe(400);
  });

  it("creates recipes, blocks exact duplicates, and awards the publish point", async () => {
    const author = await makeUser(db);
    const h = recipeHandlers(ctx);
    const res = await h.create(post("/r", author.id, recipeBody("Pasta")));
    expect(res.status).toBe(201);
    const dup = await h.create(post("/r", author.id, recipeBody("Pasta")));
    expect(dup.status).toBe(409);
    const progress = await (await progressHandlers(ctx).me(get("/me", author.id))).json();
    expect(progress.points).toBe(1);
    expect(progress.tier.name).toBe("First-Time Chef");
  });

  it("end to end: publish, rate, scores show, blend sorts", async () => {
    const author = await makeUser(db);
    const h = recipeHandlers(ctx);
    const { id: a } = await (await h.create(post("/r", author.id, recipeBody("Alpha")))).json();
    const { id: b } = await (await h.create(post("/r", author.id, recipeBody("Beta")))).json();

    const raters = await Promise.all([makeUser(db), makeUser(db), makeUser(db)]);
    let detail = RecipeDetail.parse(await (await h.detail(get(`/r/${a}`), a)).json());
    expect(detail.taste.label).toBe("New");
    expect(detail.taste.score).toBeNull();

    for (const r of raters) await rate(r.id, a, "loved");
    await rate(raters[0]!.id, b, "fine");

    detail = RecipeDetail.parse(await (await h.detail(get(`/r/${a}`, raters[0]!.id), a)).json());
    expect(detail.taste.score).not.toBeNull();
    expect(detail.taste.ratingCount).toBe(3);
    expect(detail.cost).toBe("$");
    expect(detail.myRating?.tasteBucket).toBe("loved");

    const list = z.object({ items: z.array(RecipeSummary) }).parse(await (await h.list(get("/r?preset=weeknight_hero"))).json());
    // Both are scored (one rating is enough to show), Alpha first; unrated recipes follow with no overall.
    expect(list.items.slice(0, 2).map((i) => i.id)).toEqual([a, b]);
    expect(list.items[0]!.overall).toBeGreaterThan(8);
    expect(list.items.slice(2).every((i) => i.overall === null && i.taste.score === null)).toBe(true);

    const byTaste = z.object({ items: z.array(RecipeSummary) }).parse(await (await h.list(get("/r?sort=taste&cuisine=italian"))).json());
    expect(byTaste.items[0]!.id).toBe(a);

    const authorProgress = await (await progressHandlers(ctx).me(get("/me", author.id))).json();
    expect(authorProgress.points).toBe(2 + 15 * 3 + 8); // two publishes + 3 Loved + 1 Fine
  });

  it("answers 404 for unknown recipes", async () => {
    const u = await makeUser(db);
    const h = ratingHandlers(ctx);
    const res = await h.start(post("/x", u.id, { recipeId: "00000000-0000-0000-0000-000000000000" }));
    expect(res.status).toBe(404);
  });
  it("finishing a rating adds the recipe to Cooked and takes it off Want to cook", async () => {
    const author = await makeUser(db);
    const cook = await makeUser(db);
    const { id } = await (await recipeHandlers(ctx).create(post("/r", author.id, recipeBody("Gamma")))).json();
    const l = listHandlers(ctx);
    const lists = (await (await l.index(get("/lists", cook.id))).json()).items as { id: string; kind: string }[];
    const want = lists.find((x) => x.kind === "want_to_cook")!.id;
    const cooked = lists.find((x) => x.kind === "cooked")!.id;
    await l.addItem(post(`/lists/${want}/items`, cook.id, { recipeId: id }), want);
    await rate(cook.id, id, "loved");
    const items = async (listId: string) => ((await (await l.show(get(`/lists/${listId}`, cook.id), listId)).json()).items as { id: string }[]).map((r) => r.id);
    expect(await items(cooked)).toContain(id);
    expect(await items(want)).not.toContain(id);
    expect(lists[0]!.kind).toBe("want_to_cook");
    // Rating is the only way onto or off Cooked.
    expect((await l.addItem(post(`/lists/${cooked}/items`, cook.id, { recipeId: id }), cooked)).status).toBe(400);
    expect((await l.removeItem(new Request("http://t", { method: "DELETE", headers: { "x-user": cook.id } }), cooked, id)).status).toBe(400);
    const { withdrawHandlers } = await import("../src/api/withdraw.js");
    await withdrawHandlers(ctx).remove(new Request(`http://t/ratings/${id}`, { method: "DELETE", headers: { "x-user": cook.id } }), id);
    expect(await items(cooked)).not.toContain(id);
  });

  it("trending shows a brand-new recipe before anyone rates it", async () => {
    const author = await makeUser(db);
    const { id } = await (await recipeHandlers(ctx).create(post("/r", author.id, recipeBody("Delta")))).json();
    const ids = ((await (await discoverHandlers(ctx).trending()).json()).items as { id: string }[]).map((r) => r.id);
    expect(ids).toContain(id);
  });
});

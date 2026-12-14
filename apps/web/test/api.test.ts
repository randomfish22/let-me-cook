import { RatingStep, RecipeDetail, RecipeSummary } from "@letmecook/contract";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ApiContext } from "../src/api/context.js";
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

  it("end to end: publish, rate, score shows once 3 people have rated, blend sorts", async () => {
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
    // Beta has one rating so its taste is hidden and it can't be blended; Alpha can.
    expect(list.items.map((i) => i.id)).toEqual([a]);
    expect(list.items[0]!.overall).toBeGreaterThan(8);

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
});

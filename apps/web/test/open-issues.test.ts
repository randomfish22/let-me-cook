import { RecipeSummary } from "@letmecook/contract";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ApiContext } from "../src/api/context.js";
import { listHandlers } from "../src/api/lists.js";
import { removeRecipe } from "../src/api/moderation.js";
import { ratingHandlers } from "../src/api/ratings.js";
import { recipeHandlers } from "../src/api/recipes.js";
import { socialHandlers } from "../src/api/social.js";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { makeRecipe, makeUser, testDb } from "./helpers.js";

// The five "still open" items from docs/SITE_REVIEW.md's logic review, 2026-12-18.

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = { db, getUserId: async (req) => req.headers.get("x-user") };
}, 60_000);

const req = (user: string | null, url = "/x", method = "GET", data?: unknown) =>
  new Request(`http://t${url}`, {
    method,
    headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
const Page = z.object({ items: z.array(RecipeSummary), nextCursor: z.string().nullable() });

async function rate(user: string, recipeId: string, compare: "better" | "worse" = "better") {
  const h = ratingHandlers(ctx);
  let step = await (await h.start(req(user, "/r", "POST", { recipeId }))).json();
  const send = async (answer: unknown) => {
    const res = await h.answer(req(user, "/a", "POST", { sessionId: step.sessionId, answer }));
    step = await res.json();
    return res;
  };
  await send({ type: "bucket", bucket: "loved" });
  while (step.prompt?.type === "compare") await send({ type: "compare", answer: compare });
  await send({ type: "bucket", bucket: "easy" });
  while (step.prompt?.type === "compare") await send({ type: "compare", answer: compare });
  return send({ type: "cost", level: 2 });
}

describe("Search ranks past the newest 500", () => {
  it("finds an old top-rated recipe behind 520 newer ones and pages through all of them", async () => {
    const cook = await makeUser(db);
    const old = await makeRecipe(db, { title: "Old favourite" });
    await rate(cook.id, old.id);
    // 520 newer, unrated recipes, inserted in one go.
    await db.insert(t.recipes).values(
      Array.from({ length: 520 }, (_, i) => ({
        sourceType: "original" as const, title: `Filler ${i}`, ingredients: [], steps: ["x"], contentHash: `filler-${i}`,
        createdAt: new Date(Date.now() + 60_000 + i * 1000),
      })),
    );
    const first = Page.parse(await (await recipeHandlers(ctx).list(req(null, "/r?sort=taste&limit=5"))).json());
    expect(first.items[0]!.id).toBe(old.id);
    // Newest-first pages straight from SQL and reaches the end.
    let cursor: string | null = "0";
    let seen = 0;
    while (cursor !== null) {
      const page = Page.parse(await (await recipeHandlers(ctx).list(req(null, `/r?sort=newest&limit=50&cursor=${cursor}`))).json());
      seen += page.items.length;
      cursor = page.nextCursor;
    }
    expect(seen).toBeGreaterThanOrEqual(521);
  }, 60_000);
});

describe("taste match follows ratings privacy", () => {
  it("is hidden from non-followers when ratings are followers-only, and from everyone when private", async () => {
    const me = await makeUser(db);
    const them = await makeUser(db);
    const r = await makeRecipe(db);
    await rate(me.id, r.id);
    await rate(them.id, r.id);
    await db.update(t.users).set({ listPrivacy: "followers" }).where(eq(t.users.id, them.id));
    const s = socialHandlers(ctx);
    expect((await (await s.profile(req(me.id), them.handle)).json()).viewer.tasteMatch).toBeNull();
    expect((await s.tasteMatch(req(me.id), them.handle)).status).toBe(403);
    await s.follow(req(me.id, "/f", "POST"), them.handle);
    expect((await s.tasteMatch(req(me.id), them.handle)).status).toBe(200);
    await db.update(t.users).set({ listPrivacy: "private" }).where(eq(t.users.id, them.id));
    expect((await s.tasteMatch(req(me.id), them.handle)).status).toBe(403);
    expect((await (await s.profile(req(me.id), them.handle)).json()).viewer.tasteMatch).toBeNull();
  });
});

describe("taken-down recipes leave raters' rankings", () => {
  it("stops holding a slot, so neighbours are re-spaced and rescored", async () => {
    const cook = await makeUser(db);
    const keep = await makeRecipe(db);
    const gone = await makeRecipe(db);
    await rate(cook.id, keep.id);
    await rate(cook.id, gone.id); // better: gone is #1, keep drops below it
    const scoreOf = async (id: string) =>
      (await db.select().from(t.userRankings).where(and(eq(t.userRankings.userId, cook.id), eq(t.userRankings.recipeId, id), eq(t.userRankings.dimension, "taste"))))[0]?.score;
    const before = await scoreOf(keep.id);
    await removeRecipe(ctx, gone.id);
    expect(await scoreOf(gone.id)).toBeUndefined();
    expect(await scoreOf(keep.id)).toBeGreaterThan(before!);
    const community = (await db.select().from(t.recipeScores).where(and(eq(t.recipeScores.recipeId, keep.id), eq(t.recipeScores.dimension, "taste"))))[0]!;
    expect(community.score).toBe(await scoreOf(keep.id));
  });
});

describe("Want to cook refuses recipes you've rated", () => {
  it("returns 409 already_cooked through the API", async () => {
    const cook = await makeUser(db);
    const r = await makeRecipe(db);
    await rate(cook.id, r.id);
    const lists = await (await listHandlers(ctx).index(req(cook.id))).json();
    const want = lists.items.find((l: { kind: string }) => l.kind === "want_to_cook");
    const res = await listHandlers(ctx).addItem(req(cook.id, "/l", "POST", { recipeId: r.id }), want.id);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("already_cooked");
  });
});

describe("feed shows the rank at rating time", () => {
  it("keeps '#1' after the cook ranks a newer favourite above it", async () => {
    const me = await makeUser(db);
    const cook = await makeUser(db);
    const a = await makeRecipe(db, { title: "First love" });
    const b = await makeRecipe(db, { title: "New love" });
    await socialHandlers(ctx).follow(req(me.id, "/f", "POST"), cook.handle);
    await rate(cook.id, a.id);
    await rate(cook.id, b.id); // b goes above a
    const feed = await (await socialHandlers(ctx).feed(req(me.id))).json();
    const texts = feed.items.map((i: { text: string }) => i.text);
    expect(texts).toContain(`${cook.displayName} ranked First love #1 in Taste`);
    expect(texts).toContain(`${cook.displayName} ranked New love #1 in Taste`);
  });
});

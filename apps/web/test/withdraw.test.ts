import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { ApiContext } from "../src/api/context.js";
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
  ctx = { db, getUserId: async (r) => r.headers.get("x-user") };
}, 60_000);

const req = (user: string, data?: unknown, method = "POST") =>
  new Request("http://t/x", { method, headers: { "x-user": user, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
const points = async (id: string) => (await db.select().from(t.profilesStats).where(eq(t.profilesStats.userId, id)))[0]?.points ?? 0;

async function rate(userId: string, recipeId: string, taste = "loved") {
  const h = ratingHandlers(ctx);
  let step = await (await h.start(req(userId, { recipeId }))).json();
  const send = async (answer: unknown) => (step = await (await h.answer(req(userId, { sessionId: step.sessionId, answer }))).json());
  await send({ type: "bucket", bucket: taste });
  while (step.prompt.type === "compare") await send({ type: "compare", answer: "better" });
  await send({ type: "bucket", bucket: "easy" });
  while (step.prompt.type === "compare") await send({ type: "compare", answer: "better" });
  await send({ type: "cost", level: 3 });
}

describe("withdrawing a rating", () => {
  it("removes the rating, re-spaces the list, takes back points, and can't be farmed", async () => {
    const author = await makeUser(db);
    const rater = await makeUser(db);
    const [a, b, c] = [await makeRecipe(db, { authorId: author.id }), await makeRecipe(db, { authorId: author.id }), await makeRecipe(db, { authorId: author.id })];
    await rate(rater.id, a.id);
    await rate(rater.id, b.id);
    await rate(rater.id, c.id);
    expect(await points(author.id)).toBe(45);
    expect(await points(rater.id)).toBe(3);

    expect((await withdrawHandlers(ctx).remove(req(rater.id, undefined, "DELETE"), b.id)).status).toBe(200);
    expect(await points(author.id)).toBe(30);
    expect(await points(rater.id)).toBe(2);

    const list = (await db.select().from(t.userRankings).where(eq(t.userRankings.userId, rater.id))).filter((r) => r.dimension === "taste");
    expect(list).toHaveLength(2);
    expect(list.map((r) => r.score).sort((x, y) => y - x)).toEqual([10, 6.7]); // re-spaced across the band
    expect(await db.select().from(t.userCostVotes).where(eq(t.userCostVotes.recipeId, b.id))).toHaveLength(0);

    // Redo it: points come back once, not twice.
    await rate(rater.id, b.id);
    expect(await points(author.id)).toBe(45);
    expect(await points(rater.id)).toBe(3);

    expect((await withdrawHandlers(ctx).remove(req(rater.id, undefined, "DELETE"), "00000000-0000-0000-0000-000000000000")).status).toBe(404);
  });
});

describe("recipe edits and connections", () => {
  const body = (title: string) => ({
    title,
    ingredients: [{ raw: `1 cup ${title}`, quantity: 1, unit: "cup", name: title, note: null }, { raw: "1 egg", quantity: 1, unit: null, name: "egg", note: null }],
    steps: [`Mix ${title} well`, "Bake until done"],
  });

  it("only the author can edit, and duplicates are blocked", async () => {
    const author = await makeUser(db);
    const other = await makeUser(db);
    const h = recipeHandlers(ctx);
    const { id } = await (await h.create(req(author.id, body("Edit Me")))).json();
    const { id: second } = await (await h.create(req(author.id, body("Other One")))).json();
    expect((await h.update(req(other.id, { title: "Hacked" }, "PATCH"), id)).status).toBe(403);
    expect((await h.update(req(author.id, { title: "Edited Title", tags: ["Quick"] }, "PATCH"), id)).status).toBe(200);
    const [row] = await db.select().from(t.recipes).where(eq(t.recipes.id, id));
    expect(row).toMatchObject({ title: "Edited Title", tags: ["quick"] });
    expect((await h.update(req(author.id, { steps: body("Other One").steps, ingredients: body("Other One").ingredients }, "PATCH"), id)).status).toBe(409);
    expect(second).toBeTruthy();
  });

  it("lists followers and following", async () => {
    const a = await makeUser(db);
    const b = await makeUser(db);
    const s = socialHandlers(ctx);
    await s.follow(req(a.id), b.handle);
    const followers = await (await s.connections(req(a.id, undefined, "GET"), b.handle, "followers")).json();
    expect(followers.items.map((u: { handle: string }) => u.handle)).toEqual([a.handle]);
    const following = await (await s.connections(req(a.id, undefined, "GET"), a.handle, "following")).json();
    expect(following.items.map((u: { handle: string }) => u.handle)).toEqual([b.handle]);
  });
});

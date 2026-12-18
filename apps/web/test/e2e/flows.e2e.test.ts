import { ListSummary, MeProfile, Page, RankedEntry, RatingStep, RecipeDetail, RecipeSummary, UserProfile, FeedItem } from "@letmecook/contract";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { api, created, Failure, ok } from "../../src/lib/api.js";
import * as t from "../../src/db/schema.js";
import type { Db } from "../../src/db/types.js";
import { makeUser, testDb } from "../helpers.js";
import { signIn } from "./harness.js";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../../src/db/client.js", () => ({ getDb: () => holder.db }));
// No Auth.js cookie in tests: without the dev header, a request is signed out.
vi.mock("../../src/server/auth.js", () => ({ sessionUserId: async () => null }));

let db: Db;
beforeAll(async () => {
  db = await testDb();
  holder.db = db;
}, 60_000);
afterEach(() => vi.unstubAllGlobals());

const Recipes = Page(RecipeSummary);
const Lists = Page(ListSummary);
const Rankings = Page(RankedEntry);
const Feed = Page(FeedItem);
const Follow = z.object({ following: z.boolean() });
const Match = z.object({ overlap: z.number(), percent: z.number().nullable() });

type Plan = { taste?: string; ease?: string; compare?: "better" | "worse" | "tie"; cost?: number };

/** Walk the rating wizard the way the /rate page does, answering from a plan. */
async function finish(first: z.infer<typeof RatingStep>, plan: Plan = {}) {
  let step = first;
  for (let guard = 0; step.prompt.type !== "complete" && guard < 50; guard++) {
    const p = step.prompt;
    const answer =
      p.type === "bucket"
        ? { type: "bucket", bucket: p.dimension === "taste" ? (plan.taste ?? "loved") : (plan.ease ?? "easy") }
        : p.type === "compare"
          ? { type: "compare", answer: plan.compare ?? "better" }
          : { type: "cost", level: plan.cost ?? 2 };
    step = await api("/ratings/answer", RatingStep, { sessionId: step.sessionId, answer });
  }
  expect(step.prompt.type).toBe("complete");
  return step;
}
const rate = async (recipeId: string, plan?: Plan) => finish(await api("/ratings/start", RatingStep, { recipeId }), plan);

let n = 0;
async function publish(title: string, extra: Record<string, unknown> = {}) {
  n++;
  return (
    await api("/recipes", created, {
      title,
      ingredients: [
        { raw: `1 cup rice ${n}`, quantity: 1, unit: "cup", name: "rice", note: null },
        { raw: "1 onion", quantity: 1, unit: null, name: "onion", note: null },
      ],
      steps: [`Cook ${title}.`, "Serve."],
      ...extra,
    })
  ).id;
}
const lists = async () => (await api("/lists", Lists)).items;
const listIds = async (kind: string) => {
  const l = (await lists()).find((x) => x.kind === kind)!;
  return (await api(`/lists/${l.id}`, Recipes)).items.map((i) => i.id);
};
const expectFailure = async (p: Promise<unknown>, code: string) => {
  const e = await p.then(() => null, (x) => x);
  expect(e).toBeInstanceOf(Failure);
  expect((e as Failure).code).toBe(code);
};

describe("e2e: rate, rerank, withdraw", () => {
  it("rating moves a recipe from Want to cook to Cooked, shows scores, and withdrawing undoes it", async () => {
    const chef = await makeUser(db);
    const cook = await makeUser(db);
    signIn(chef.id);
    const id = await publish("Lemon risotto");

    signIn(cook.id);
    const want = (await lists()).find((l) => l.kind === "want_to_cook")!;
    await api(`/lists/${want.id}/items`, ok, { recipeId: id });
    expect(await listIds("want_to_cook")).toContain(id);

    const done = await rate(id, { taste: "loved", ease: "easy", cost: 2 });
    expect(done.prompt.type === "complete" && done.prompt.taste).toBeGreaterThan(0);
    expect(await listIds("cooked")).toContain(id);
    expect(await listIds("want_to_cook")).not.toContain(id);

    const detail = await api(`/recipes/${id}`, RecipeDetail);
    expect(detail.taste.score).not.toBeNull();
    expect(detail.taste.ratingCount).toBe(1);
    expect(detail.taste.mine).toBe(detail.taste.score);
    expect(detail.myRating?.tasteBucket).toBe("loved");
    expect(detail.cost).toBe("$$");

    // Want to cook refuses it now; Cooked can't be edited by hand.
    await expectFailure(api(`/lists/${want.id}/items`, ok, { recipeId: id }), "already_cooked");
    const cooked = (await lists()).find((l) => l.kind === "cooked")!;
    await expectFailure(api(`/lists/${cooked.id}/items/${id}`, ok, undefined, "DELETE"), "cooked_by_rating");

    await api(`/ratings/${id}`, ok, undefined, "DELETE");
    expect(await listIds("cooked")).not.toContain(id);
    const after = await api(`/recipes/${id}`, RecipeDetail);
    expect(after.taste.score).toBeNull();
    expect(after.myRating).toBeNull();
  });

  it("one Rerank redoes taste, ease and cost together", async () => {
    const cook = await makeUser(db);
    signIn(cook.id);
    const a = await publish("Rerank A");
    const b = await publish("Rerank B");
    await rate(a, { taste: "loved", ease: "easy", cost: 1 });
    await rate(b, { taste: "loved", ease: "easy", compare: "worse", cost: 1 });
    const before = await api(`/recipes/${b}`, RecipeDetail);

    const step = await api(`/ratings/${b}/rerank`, RatingStep, {});
    await finish(step, { taste: "fine", ease: "hard", cost: 4 });
    const after = await api(`/recipes/${b}`, RecipeDetail);
    expect(after.myRating?.tasteBucket).toBe("fine");
    expect(after.myRating!.taste).toBeLessThan(before.myRating!.taste);
    expect(after.myRating!.ease).toBeLessThan(before.myRating!.ease);
    expect(after.myRating!.cost).toBe("$$$$");
    expect(after.taste.ratingCount).toBe(1);
  });
});

describe("e2e: lists", () => {
  it("custom lists: create, add, remove, delete; other cooks can't read them", async () => {
    const cook = await makeUser(db);
    const other = await makeUser(db);
    signIn(cook.id);
    const id = await publish("Date night pasta");
    const list = await api("/lists", ListSummary, { name: "Date night", privacy: "private" });
    await api(`/lists/${list.id}/items`, ok, { recipeId: id });
    expect((await api(`/lists/${list.id}`, Recipes)).items.map((i) => i.id)).toEqual([id]);
    expect((await lists()).map((l) => l.kind).slice(0, 2)).toEqual(["want_to_cook", "cooked"]);

    signIn(other.id);
    await expectFailure(api(`/lists/${list.id}`, Recipes), "not_found");

    signIn(cook.id);
    await api(`/lists/${list.id}/items/${id}`, ok, undefined, "DELETE");
    expect((await api(`/lists/${list.id}`, Recipes)).items).toEqual([]);
    await api(`/lists/${list.id}`, ok, undefined, "DELETE");
    expect((await lists()).find((l) => l.id === list.id)).toBeUndefined();
    const builtIn = (await lists()).find((l) => l.kind === "want_to_cook")!;
    await expectFailure(api(`/lists/${builtIn.id}`, ok, undefined, "DELETE"), "invalid_request");
  });

  it("signed-out visitors are asked to sign in", async () => {
    signIn(null);
    await expectFailure(api("/lists", Lists), "unauthorized");
    expect(location.assign).toHaveBeenCalled();
  });
});

describe("e2e: follow, feed, privacy", () => {
  it("follow and unfollow update counts; the feed shows followed cooks' ratings", async () => {
    const me = await makeUser(db);
    const maya = await makeUser(db);
    signIn(maya.id);
    const id = await publish("Maya's dal");
    await rate(id);

    signIn(me.id);
    expect((await api(`/users/${maya.handle}/follow`, Follow, {})).following).toBe(true);
    const profile = await api(`/users/${maya.handle}`, UserProfile);
    expect(profile.followers).toBe(1);
    expect(profile.viewer?.follows).toBe(true);
    const feed = await api("/me/feed", Feed);
    expect(feed.items[0]?.text).toBe(`${maya.displayName} ranked Maya's dal #1 in Taste`);
    expect((await api(`/users/${me.handle}/following`, z.object({ items: z.array(z.object({ handle: z.string() })) }))).items.map((u) => u.handle)).toContain(maya.handle);

    expect((await api(`/users/${maya.handle}/follow`, Follow, undefined, "DELETE")).following).toBe(false);
    expect((await api(`/users/${maya.handle}`, UserProfile)).followers).toBe(0);
    expect((await api("/me/feed", Feed)).items).toEqual([]);
  });

  it("ratings privacy: public, followers only, only me", async () => {
    const owner = await makeUser(db);
    const fan = await makeUser(db);
    const stranger = await makeUser(db);
    signIn(owner.id);
    const id = await publish("Secret stew");
    await rate(id);
    signIn(fan.id);
    await rate(id);
    await api(`/users/${owner.handle}/follow`, Follow, {});
    signIn(stranger.id);
    await rate(id);
    const ranks = (_who: string) => api(`/users/${owner.handle}/rankings?dimension=taste`, Rankings).then((r) => r.items.length, (e: Failure) => e.code);

    signIn(stranger.id);
    expect(await ranks(stranger.id)).toBe(1);

    signIn(owner.id);
    await api("/me", ok, { listPrivacy: "followers" }, "PATCH");
    expect((await api("/me", MeProfile)).listPrivacy).toBe("followers");

    signIn(stranger.id);
    expect(await ranks(stranger.id)).toBe("private");
    await expectFailure(api(`/users/${owner.handle}/taste-match`, Match), "private");
    signIn(fan.id);
    expect(await ranks(fan.id)).toBe(1);
    expect((await api(`/users/${owner.handle}/taste-match`, Match)).overlap).toBe(1);
    expect((await api("/me/feed", Feed)).items.length).toBe(1);

    signIn(owner.id);
    await api("/me", ok, { listPrivacy: "private" }, "PATCH");
    signIn(fan.id);
    expect(await ranks(fan.id)).toBe("private");
    expect((await api("/me/feed", Feed)).items).toEqual([]);
    expect((await api(`/users/${owner.handle}`, UserProfile)).viewer?.tasteMatch).toBeNull();
    signIn(owner.id);
    expect(await ranks(owner.id)).toBe(1);
  });
});

describe("e2e: Search order and Trending", () => {
  it("Tasty ranks many good ratings above one perfect one, low-first reverses, unrated go last", async () => {
    const cooks = await Promise.all(Array.from({ length: 6 }, () => makeUser(db)));
    const tag = `sortcheck${Date.now()}`;
    signIn(cooks[0]!.id);
    const crowd = await publish(`${tag} crowd favourite`);
    const solo = await publish(`${tag} solo ten`);
    const meh = await publish(`${tag} meh`);
    const fresh = await publish(`${tag} unrated`);
    // Five cooks love the crowd favourite; one cook loves solo; three find meh just fine.
    for (const c of cooks.slice(1)) {
      signIn(c.id);
      await rate(crowd, { taste: "loved" });
    }
    signIn(cooks[0]!.id);
    await rate(solo, { taste: "loved" });
    for (const c of cooks.slice(0, 3)) {
      signIn(c.id);
      await rate(meh, { taste: "not_for_me", compare: "worse" });
    }
    signIn(null);
    const order = async (qs: string) => (await api(`/recipes?q=${tag}&${qs}`, Recipes)).items.map((i) => i.id);
    const high = await order("sort=taste");
    expect(high).toEqual([crowd, solo, meh, fresh]);
    const low = await order("sort=taste&low=taste");
    expect(low.indexOf(meh)).toBeLessThan(low.indexOf(crowd));
    expect(low.at(-1)).toBe(fresh);
    // Plain average is what cards show: solo shows 10 even though it ranks second.
    const cards = (await api(`/recipes?q=${tag}&sort=taste`, Recipes)).items;
    expect(cards.find((c) => c.id === solo)!.taste.score).toBe(10);
    expect(cards.find((c) => c.id === crowd)!.taste.ratingCount).toBe(5);
    expect(cards.find((c) => c.id === solo)!.isNew).toBe(true);
    expect(cards.find((c) => c.id === crowd)!.isNew).toBe(false);
  }, 60_000);

  it("Trending puts a recipe many cooks just loved ahead of one nobody rated", async () => {
    const cooks = await Promise.all(Array.from({ length: 3 }, () => makeUser(db)));
    // Accounts older than a week count fully.
    for (const c of cooks) await db.update(t.users).set({ createdAt: new Date(Date.now() - 30 * 86400_000) }).where((await import("drizzle-orm")).eq(t.users.id, c.id));
    signIn(cooks[0]!.id);
    const hot = await publish("Trending hot");
    const cold = await publish("Trending cold");
    for (const c of cooks) {
      signIn(c.id);
      await rate(hot, { taste: "loved" });
    }
    signIn(null);
    const ids = (await api("/discover/trending", Recipes)).items.map((i) => i.id);
    expect(ids).toContain(hot);
    if (ids.includes(cold)) expect(ids.indexOf(hot)).toBeLessThan(ids.indexOf(cold));
  }, 60_000);
});

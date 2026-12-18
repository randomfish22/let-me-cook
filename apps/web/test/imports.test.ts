import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { ApiContext } from "../src/api/context.js";
import { importHandlers } from "../src/api/imports.js";
import { ratingHandlers } from "../src/api/ratings.js";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { makeUser, testDb } from "./helpers.js";

const recipeLd = (name: string, steps: string[]) =>
  `<html><script type="application/ld+json">${JSON.stringify({
    "@type": "Recipe", name, recipeCuisine: "Italian", recipeYield: "4",
    recipeIngredient: ["2 cups flour", "1 tsp salt"],
    recipeInstructions: steps.map((text) => ({ "@type": "HowToStep", text })),
  })}</script></html>`;

const pages: Record<string, string> = {
  "https://blog.example/pasta": recipeLd("Blog Pasta", ["Preheat the oven to 350 degrees and grease a nine inch pan.", "Whisk the eggs and sugar until pale, then fold in the flour gently."]),
  "https://blog.example/plain": "<html>no recipe here</html>",
  "https://blog.example/race": recipeLd("Race Soup", ["Bring the stock to a gentle simmer in a large heavy pot.", "Stir in the noodles and cook until tender, about eight minutes."]),
};

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = {
    db,
    getUserId: async (r) => r.headers.get("x-user"),
    importer: {
      resolve: async () => ["93.184.216.34"],
      fetchImpl: (async (u: URL | string) => {
        const html = pages[String(u)];
        return html ? new Response(html, { status: 200, headers: { "content-type": "text/html" } }) : new Response("nope", { status: 404 });
      }) as unknown as typeof fetch,
    },
  };
}, 60_000);

const post = (url: string, user: string, data: unknown) =>
  new Request(`http://t${url}`, { method: "POST", headers: { "x-user": user, "content-type": "application/json" }, body: JSON.stringify(data) });

describe("imports", () => {
  it("imports a recipe, never credits the importer, and pays no author points", async () => {
    const u = await makeUser(db);
    const draft = await (await importHandlers(ctx).create(post("/i", u.id, { url: "https://blog.example/pasta" }))).json();
    expect(draft).toMatchObject({ status: "ready", lowConfidence: false });
    expect(draft.draft.title).toBe("Blog Pasta");

    const res = await importHandlers(ctx).confirm(post("/c", u.id, {}), draft.id);
    expect(res.status).toBe(201);
    const { id } = await res.json();
    const [r] = await db.select().from(t.recipes).where(eq(t.recipes.id, id));
    expect(r).toMatchObject({ sourceType: "imported", authorId: null, importedBy: u.id, sourceSite: "blog.example" });

    // Rating it pays the rater but nobody else.
    const rater = await makeUser(db);
    const h = ratingHandlers(ctx);
    let step = await (await h.start(post("/s", rater.id, { recipeId: id }))).json();
    for (const answer of [{ type: "bucket", bucket: "loved" }, { type: "bucket", bucket: "easy" }, { type: "cost", level: 2 }]) {
      step = await (await h.answer(post("/a", rater.id, { sessionId: step.sessionId, answer }))).json();
    }
    const ledger = await db.select().from(t.pointsLedger);
    expect(ledger.filter((l) => l.reason === "recipe_rated")).toHaveLength(0);
    expect(ledger.filter((l) => l.userId === rater.id)).toHaveLength(1);
  });

  it("two drafts of the same page: the second confirm points to the first recipe instead of crashing", async () => {
    const [a, b] = [await makeUser(db), await makeUser(db)];
    const da = await (await importHandlers(ctx).create(post("/i", a.id, { url: "https://blog.example/race" }))).json();
    const dbb = await (await importHandlers(ctx).create(post("/i", b.id, { url: "https://blog.example/race" }))).json();
    const first = await importHandlers(ctx).confirm(post("/c", a.id, { edits: { steps: ["Simmer stock gently for a while.", "Add noodles and cook them."] } }), da.id);
    expect(first.status).toBe(201);
    const second = await importHandlers(ctx).confirm(post("/c", b.id, {}), dbb.id);
    expect(second.status).toBe(409);
    expect((await second.json()).error.existingRecipeId).toBe((await first.json()).id);
  });

  it("routes the same URL to the existing recipe", async () => {
    const u = await makeUser(db);
    const res = await (await importHandlers(ctx).create(post("/i", u.id, { url: "https://www.blog.example/pasta?utm_source=x" }))).json();
    expect(res.status).toBe("duplicate");
    expect(res.existingRecipeId).toBeTruthy();
  });

  it("reports pages without structured data and unsafe URLs", async () => {
    const u = await makeUser(db);
    const plain = await (await importHandlers(ctx).create(post("/i", u.id, { url: "https://blog.example/plain" }))).json();
    expect(plain.status).toBe("failed");
    const unsafe = await (await importHandlers(ctx).create(post("/i", u.id, { url: "http://169.254.169.254/latest" }))).json();
    expect(unsafe).toMatchObject({ status: "failed", error: expect.stringMatching(/private/i) });
  });

  it("flags near-verbatim copies but still publishes them", async () => {
    const u = await makeUser(db);
    pages["https://copycat.example/pasta"] = recipeLd("Copycat Pasta", [
      "Preheat the oven to 350 degrees and grease a nine inch pan.",
      "Whisk the eggs and sugar until pale, then fold in the flour gently.",
    ]);
    const d = await (await importHandlers(ctx).create(post("/i", u.id, { url: "https://copycat.example/pasta" }))).json();
    // Same ingredients and steps as the first import is an exact duplicate and is blocked.
    expect(d.status).toBe("duplicate");

    pages["https://copycat.example/pasta2"] = `<html><script type="application/ld+json">${JSON.stringify({
      "@type": "Recipe", name: "Copycat Two",
      recipeIngredient: ["3 cups flour", "1 tsp salt"],
      recipeInstructions: [
        "Preheat the oven to 350 degrees and grease a nine inch pan.",
        "Whisk the eggs and sugar until pale, then fold in the flour gently.",
      ],
    })}</script></html>`;
    const d2 = await (await importHandlers(ctx).create(post("/i", u.id, { url: "https://copycat.example/pasta2" }))).json();
    expect(d2.status).toBe("ready");
    const { id } = await (await importHandlers(ctx).confirm(post("/c", u.id, {}), d2.id)).json();
    const [r] = await db.select().from(t.recipes).where(eq(t.recipes.id, id));
    expect(r!.flaggedNearCopy).toBe(true);
    expect(r!.status).toBe("published");
  });

  it("requires sign in and a confirmable import", async () => {
    const res = await importHandlers(ctx).create(new Request("http://t/i", { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
    const u = await makeUser(db);
    const plain = await (await importHandlers(ctx).create(post("/i", u.id, { url: "https://blog.example/plain" }))).json();
    expect((await importHandlers(ctx).confirm(post("/c", u.id, {}), plain.id)).status).toBe(409);
  });
});

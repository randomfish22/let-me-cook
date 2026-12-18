import { RecipeDetail, RecipeSummary } from "@letmecook/contract";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ApiContext } from "../src/api/context.js";
import { photoHandlers } from "../src/api/photos.js";
import { recipeHandlers } from "../src/api/recipes.js";
import type { Db } from "../src/db/types.js";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema.js";
import { makeUser, testDb } from "./helpers.js";

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = { db, getUserId: async (req) => req.headers.get("x-user") };
}, 60_000);

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const upload = (user: string, bytes: Uint8Array = PNG, type = "image/png") =>
  photoHandlers(ctx).upload(new Request("http://t/photos", { method: "POST", headers: { "x-user": user, "content-type": type }, body: new Blob([bytes as BlobPart]) }));
const post = (url: string, user: string, data: unknown, method = "POST") =>
  new Request(`http://t${url}`, { method, headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify(data) });
const recipe = (title: string, extra: object = {}) => ({
  title,
  ingredients: [
    { raw: `1 cup ${title}`, quantity: 1, unit: "cup", name: title, note: null },
    { raw: "1 egg", quantity: 1, unit: null, name: "egg", note: null },
  ],
  steps: [`Stir the ${title}`, "Serve it warm"],
  ...extra,
});

describe("photos", () => {
  it("uploads, serves with long caching, and rejects other types", async () => {
    const u = await makeUser(db);
    const res = await upload(u.id);
    expect(res.status).toBe(201);
    const { id } = await res.json();
    const shown = await photoHandlers(ctx).show(new Request("http://t"), id);
    expect(shown.headers.get("content-type")).toBe("image/png");
    expect(shown.headers.get("cache-control")).toContain("immutable");
    expect(new Uint8Array(await shown.arrayBuffer())).toEqual(PNG);
    expect((await upload(u.id, PNG, "text/html")).status).toBe(415);
  });

  it("recipes keep cover and step photos and refuse someone else's photo", async () => {
    const [me, other] = await Promise.all([makeUser(db), makeUser(db)]);
    const a = (await (await upload(me.id)).json()).id;
    const b = (await (await upload(me.id)).json()).id;
    const theirs = (await (await upload(other.id)).json()).id;
    const h = recipeHandlers(ctx);
    const res = await h.create(post("/r", me.id, recipe("Basil", { photos: [a, b], stepPhotos: [null, a], dietary: ["vegetarian"] })));
    expect(res.status).toBe(201);
    const { id } = await res.json();
    const d = RecipeDetail.parse(await (await h.detail(new Request("http://t"), id)).json());
    expect(d.photos).toEqual([a, b]);
    expect(d.stepPhotos).toEqual([null, a]);
    expect(d.cover).toBe(a);
    expect(d.dietary).toEqual(["vegetarian"]);
    expect((await h.create(post("/r", me.id, recipe("Mint", { photos: [theirs] })))).status).toBe(400);
    // Editing keeps photos already on the recipe and can reorder them.
    expect((await h.update(post(`/r/${id}`, me.id, { photos: [b, a] }, "PATCH"), id)).status).toBe(200);
  });

  it("search filters by dietary labels", async () => {
    const me = await makeUser(db);
    const h = recipeHandlers(ctx);
    await h.create(post("/r", me.id, recipe("Tofu", { dietary: ["vegan", "vegetarian"] })));
    await h.create(post("/r", me.id, recipe("Steak")));
    const page = z.object({ items: z.array(RecipeSummary) }).parse(
      await (await h.list(new Request("http://t/r?dietary=vegan,vegetarian&sort=newest"))).json(),
    );
    expect(page.items.map((i) => i.title)).toEqual(["Tofu"]);
  });
});

describe("profile photo", () => {
  const avatar = (user: string, method = "PUT", bytes: Uint8Array = PNG) =>
    method === "PUT"
      ? photoHandlers(ctx).putAvatar(new Request("http://t/me/avatar", { method, headers: { "x-user": user, "content-type": "image/png" }, body: new Blob([bytes as BlobPart]) }))
      : photoHandlers(ctx).deleteAvatar(new Request("http://t/me/avatar", { method, headers: { "x-user": user } }));
  const photoCount = async (userId: string) => (await db.select().from(schema.photos).where(eq(schema.photos.userId, userId))).length;
  const avatarOf = async (userId: string) => (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0]!.avatarUrl;

  it("sets, replaces and removes the photo, deleting the old upload each time", async () => {
    const u = await makeUser(db);
    expect((await avatar(u.id)).status).toBe(200);
    const first = await avatarOf(u.id);
    expect(first).toMatch(/^\/api\/v1\/photos\/[0-9a-f-]{36}$/);
    expect((await photoHandlers(ctx).show(new Request("http://t"), first!.split("/").pop()!)).status).toBe(200);
    await avatar(u.id);
    expect(await avatarOf(u.id)).not.toBe(first);
    expect(await photoCount(u.id)).toBe(1);
    expect((await avatar(u.id, "DELETE")).status).toBe(200);
    expect(await avatarOf(u.id)).toBeNull();
    expect(await photoCount(u.id)).toBe(0);
  });

  it("rejects non-images and needs a signed-in user", async () => {
    const u = await makeUser(db);
    const html = await photoHandlers(ctx).putAvatar(new Request("http://t/me/avatar", { method: "PUT", headers: { "x-user": u.id, "content-type": "text/html" }, body: "<b>" }));
    expect(html.status).toBe(415);
    expect((await photoHandlers(ctx).deleteAvatar(new Request("http://t/me/avatar", { method: "DELETE" }))).status).toBe(401);
  });

  it("keeps a replaced photo that a recipe also uses", async () => {
    const u = await makeUser(db);
    await avatar(u.id);
    const id = (await avatarOf(u.id))!.split("/").pop()!;
    await db.insert(schema.recipes).values({ authorId: u.id, sourceType: "original", title: "Toast", ingredients: [], steps: ["Toast"], contentHash: "toast-" + id, photos: [id] });
    await avatar(u.id, "DELETE");
    expect(await photoCount(u.id)).toBe(1);
  });
});

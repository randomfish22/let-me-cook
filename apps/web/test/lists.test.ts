import { beforeAll, describe, expect, it } from "vitest";
import type { ApiContext } from "../src/api/context.js";
import { listHandlers } from "../src/api/lists.js";
import type { Db } from "../src/db/types.js";
import { makeRecipe, makeUser, testDb } from "./helpers.js";

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = { db, getUserId: async (r) => r.headers.get("x-user") };
}, 60_000);

const r = (user: string, method = "GET", data?: unknown) =>
  new Request("http://t/x", { method, headers: { "x-user": user, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined });

describe("lists", () => {
  it("creates built-in lists, adds and removes recipes, keeps custom lists private to the owner", async () => {
    const u = await makeUser(db);
    const other = await makeUser(db);
    const rec = await makeRecipe(db);
    const h = listHandlers(ctx);

    const index = await (await h.index(r(u.id))).json();
    expect(index.items.map((l: { kind: string }) => l.kind).sort()).toEqual(["cooked", "want_to_cook"]);
    const want = index.items.find((l: { kind: string }) => l.kind === "want_to_cook");

    expect((await h.addItem(r(u.id, "POST", { recipeId: rec.id }), want.id)).status).toBe(201);
    await h.addItem(r(u.id, "POST", { recipeId: rec.id }), want.id); // idempotent
    const shown = await (await h.show(r(u.id), want.id)).json();
    expect(shown.items).toHaveLength(1);
    expect((await h.show(r(other.id), want.id)).status).toBe(404);

    await h.removeItem(r(u.id, "DELETE"), want.id, rec.id);
    expect((await (await h.show(r(u.id), want.id)).json()).items).toHaveLength(0);

    const custom = await (await h.create(r(u.id, "POST", { name: "Weeknights" }))).json();
    expect(custom.privacy).toBe("public");
    expect((await h.remove(r(u.id, "DELETE"), custom.id)).status).toBe(200);
    expect((await h.remove(r(u.id, "DELETE"), want.id)).status).toBe(400);
  });
});

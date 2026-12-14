import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { claimHandlers } from "../src/api/claims.js";
import type { ApiContext } from "../src/api/context.js";
import { ratingHandlers } from "../src/api/ratings.js";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { makeUser, testDb } from "./helpers.js";

const ld = (name: string, ing: string) =>
  `<html><script type="application/ld+json">${JSON.stringify({
    "@type": "Recipe", name, recipeIngredient: [ing, "1 tsp salt"],
    recipeInstructions: [`Mix the ${name} well and let it rest.`, `Cook the ${name} until golden.`],
  })}</script></html>`;

let db: Db;
let ctx: ApiContext;
let web: Record<string, { body: string; type?: string }>;
let txt: Record<string, string[][]>;

beforeAll(async () => {
  db = await testDb();
  web = {};
  txt = {};
  ctx = {
    db,
    getUserId: async (r) => r.headers.get("x-user"),
    importer: {
      resolve: async () => ["93.184.216.34"],
      resolveTxt: async (d) => txt[d] ?? [],
      fetchImpl: (async (u: URL | string) => {
        const hit = web[String(u)];
        return hit ? new Response(hit.body, { status: 200, headers: { "content-type": hit.type ?? "text/html" } }) : new Response("no", { status: 404 });
      }) as unknown as typeof fetch,
    },
  };
}, 60_000);

const req = (user: string, data: unknown = {}) =>
  new Request("http://t/x", { method: "POST", headers: { "x-user": user, "content-type": "application/json" }, body: JSON.stringify(data) });
const points = async (id: string) => (await db.select().from(t.profilesStats).where(eq(t.profilesStats.userId, id)))[0]?.points ?? 0;

describe("domain claims", () => {
  it("verifies by DNS, meta tag, and well-known file", async () => {
    const h = claimHandlers(ctx);
    const u = await makeUser(db);
    const dns = await (await h.create(req(u.id, { domain: "dns-blog.example", method: "dns" }))).json();
    expect(dns.instructions).toContain(dns.token);
    expect((await h.verify(req(u.id), dns.id)).status).toBe(422);
    txt["dns-blog.example"] = [[`letmecook-verify=${dns.token}`]];
    expect((await (await h.verify(req(u.id), dns.id)).json()).status).toBe("verified");

    const meta = await (await h.create(req(u.id, { domain: "meta-blog.example", method: "meta" }))).json();
    web["https://meta-blog.example/"] = { body: `<head><meta name="letmecook-verify" content="${meta.token}"></head>` };
    expect((await (await h.verify(req(u.id), meta.id)).json()).status).toBe("verified");

    const file = await (await h.create(req(u.id, { domain: "file-blog.example", method: "file" }))).json();
    web["https://file-blog.example/.well-known/letmecook-verify.txt"] = { body: file.token + "\n", type: "text/plain" };
    expect((await (await h.verify(req(u.id), file.id)).json()).status).toBe("verified");
  });

  it("caps verified domains per user and allows one owner per domain", async () => {
    const h = claimHandlers(ctx);
    const u = await makeUser(db);
    for (const d of ["a1.example", "a2.example", "a3.example"]) {
      const c = await (await h.create(req(u.id, { domain: d, method: "dns" }))).json();
      txt[d] = [[`letmecook-verify=${c.token}`]];
      expect((await h.verify(req(u.id), c.id)).status).toBe(200);
    }
    const fourth = await (await h.create(req(u.id, { domain: "a4.example", method: "dns" }))).json();
    txt["a4.example"] = [[`letmecook-verify=${fourth.token}`]];
    expect((await h.verify(req(u.id), fourth.id)).status).toBe(409);

    const other = await makeUser(db);
    expect((await h.create(req(other.id, { domain: "www.A1.example", method: "dns" }))).status).toBe(409);
  });

  it("only the claimant can use a claim, and bad domains are rejected", async () => {
    const h = claimHandlers(ctx);
    const u = await makeUser(db);
    const other = await makeUser(db);
    const c = await (await h.create(req(u.id, { domain: "mine.example", method: "dns" }))).json();
    expect((await h.verify(req(other.id), c.id)).status).toBe(404);
    expect((await h.create(req(u.id, { domain: "localhost", method: "dns" }))).status).toBe(400);
    expect((await h.bulkImport(req(u.id), c.id)).status).toBe(403); // not verified yet
  });

  it("bulk imports credit the owner, skip off-domain URLs, and pay no publish points", async () => {
    const h = claimHandlers(ctx);
    const owner = await makeUser(db);
    const c = await (await h.create(req(owner.id, { domain: "chef.example", method: "dns" }))).json();
    txt["chef.example"] = [[`letmecook-verify=${c.token}`]];
    await h.verify(req(owner.id), c.id);

    web["https://chef.example/sitemap.xml"] = { body: `<urlset><url><loc>https://chef.example/soup</loc></url><url><loc>https://chef.example/stew</loc></url></urlset>`, type: "application/xml" };
    web["https://chef.example/soup"] = { body: ld("Soup", "4 cups broth") };
    web["https://chef.example/stew"] = { body: ld("Stew", "2 lb beef") };
    web["https://other.example/x"] = { body: ld("Other", "1 egg") };

    const res = await (await h.bulkImport(req(owner.id, {}), c.id)).json();
    expect(res.results.map((r: { status: string }) => r.status)).toEqual(["imported", "imported"]);

    const again = await (await h.bulkImport(req(owner.id, { urls: ["https://chef.example/soup", "https://other.example/x"] }), c.id)).json();
    expect(again.results.map((r: { status: string }) => r.status)).toEqual(["duplicate", "skipped"]);

    const recipes = await db.select().from(t.recipes).where(eq(t.recipes.authorId, owner.id));
    expect(recipes).toHaveLength(2);
    expect(recipes.every((r) => r.sourceType === "imported_verified" && r.sourceSite === "chef.example")).toBe(true);
    expect(await points(owner.id)).toBe(0); // imports earn no publish points

    // But when someone rates one, the verified author is credited.
    const rater = await makeUser(db);
    const rh = ratingHandlers(ctx);
    let step = await (await rh.start(req(rater.id, { recipeId: recipes[0]!.id }))).json();
    for (const answer of [{ type: "bucket", bucket: "fine" }, { type: "bucket", bucket: "easy" }, { type: "cost", level: 3 }]) {
      step = await (await rh.answer(req(rater.id, { sessionId: step.sessionId, answer }))).json();
    }
    expect(await points(owner.id)).toBe(8);
  });

  it("suspends the claim when the proof disappears", async () => {
    const h = claimHandlers(ctx);
    const u = await makeUser(db);
    const c = await (await h.create(req(u.id, { domain: "lapse.example", method: "dns" }))).json();
    txt["lapse.example"] = [[`letmecook-verify=${c.token}`]];
    await h.verify(req(u.id), c.id);
    txt["lapse.example"] = [];
    expect((await h.bulkImport(req(u.id), c.id)).status).toBe(403);
    const [row] = await db.select().from(t.domainClaims).where(eq(t.domainClaims.id, c.id));
    expect(row!.status).toBe("suspended");
  });
});

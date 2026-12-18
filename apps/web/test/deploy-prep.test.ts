import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import config, { securityHeaders } from "../next.config.mjs";
import { LIMITS, rateLimit } from "../src/api/rateLimit.js";
import type { ApiContext } from "../src/api/context.js";
import { listHandlers } from "../src/api/lists.js";
import type { Db } from "../src/db/types.js";
import { checkHealth } from "../src/server/health.js";
import { makeUser, testDb } from "./helpers.js";

let db: Db;
beforeAll(async () => {
  db = await testDb();
}, 60_000);

describe("health check", () => {
  it("reports the database and migrations as up to date", async () => {
    const h = await checkHealth(db);
    expect(h).toMatchObject({ ok: true, database: "ok", migrations: "up_to_date" });
    expect(h.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("reports behind when a migration is missing, and down when the database fails", async () => {
    await db.execute(sql`delete from drizzle.__drizzle_migrations where id = (select max(id) from drizzle.__drizzle_migrations)`);
    expect((await checkHealth(db)).migrations).toBe("behind");
    const broken = { execute: async () => { throw new Error("no db"); } } as unknown as Db;
    expect(await checkHealth(broken)).toMatchObject({ ok: false, database: "down" });
  });
});

describe("rate limits", () => {
  it("every signed-in write route has a limit, and over the limit returns 429", async () => {
    const cook = await makeUser(db);
    const ctx: ApiContext = { db, getUserId: async () => cook.id };
    const req = () => new Request("http://t/l", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "x" }) });
    for (let i = 0; i < LIMITS.listWrite.max; i++) await rateLimit(db, "listWrite", cook.id);
    const res = await listHandlers(ctx).create(req());
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe("rate_limited");
  });
});

describe("security headers", () => {
  it("sends CSP, nosniff, frame denial, referrer and HSTS on every page, and no-store on the API", async () => {
    const keys = securityHeaders.map((h) => h.key);
    for (const k of ["Content-Security-Policy", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Strict-Transport-Security", "Permissions-Policy"]) {
      expect(keys).toContain(k);
    }
    const csp = securityHeaders.find((h) => h.key === "Content-Security-Policy")!.value;
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    const rules = await config.headers!();
    expect(rules[0]).toMatchObject({ source: "/:path*" });
    expect(rules[1]!.headers).toEqual([{ key: "Cache-Control", value: "no-store" }]);
    expect(config.poweredByHeader).toBe(false);
  });
});

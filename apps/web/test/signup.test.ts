import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { ApiContext } from "../src/api/context.js";
import { authHandlers } from "../src/api/auth.js";
import * as t from "../src/db/schema.js";
import type { Db } from "../src/db/types.js";
import { consumeMagicToken, isDisposable, issueMagicToken, normalizeEmail, upsertVerifiedUser, verifyTurnstile } from "../src/server/signup.js";
import { testDb } from "./helpers.js";

let db: Db;
let ctx: ApiContext;
beforeAll(async () => {
  db = await testDb();
  ctx = { db, getUserId: async () => null };
}, 60_000);

describe("magic tokens", () => {
  it("work once, expire, and only for the right email", async () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const tok = await issueMagicToken(db, "a@example.com", now);
    expect(await consumeMagicToken(db, "b@example.com", tok, now)).toBe(false);
    expect(await consumeMagicToken(db, "a@example.com", tok, new Date(now.getTime() + 16 * 60_000))).toBe(false);
    expect(await consumeMagicToken(db, "a@example.com", tok, new Date(now.getTime() + 60_000))).toBe(true);
    expect(await consumeMagicToken(db, "a@example.com", tok, new Date(now.getTime() + 61_000))).toBe(false);
  });
  it("are stored hashed", async () => {
    const tok = await issueMagicToken(db, "h@example.com");
    const rows = await db.select().from(t.authTokens).where(eq(t.authTokens.email, "h@example.com"));
    expect(rows.some((r) => r.tokenHash === tok)).toBe(false);
  });
});

describe("users and checks", () => {
  it("creates one user per email with a unique handle and a verified email", async () => {
    const a = await upsertVerifiedUser(db, "sam@example.com");
    const again = await upsertVerifiedUser(db, "sam@example.com");
    expect(again.id).toBe(a.id);
    const other = await upsertVerifiedUser(db, "sam@other.org");
    expect(other.handle).not.toBe(a.handle);
    const [row] = await db.select().from(t.users).where(eq(t.users.id, a.id));
    expect(row!.emailVerifiedAt).not.toBeNull();
    const [stats] = await db.select().from(t.profilesStats).where(eq(t.profilesStats.userId, a.id));
    expect(stats!.points).toBe(0);
  });
  it("validates emails and flags disposable domains", () => {
    expect(normalizeEmail("  Sam@Example.COM ")).toBe("sam@example.com");
    expect(() => normalizeEmail("nope")).toThrow();
    expect(isDisposable("x@mailinator.com")).toBe(true);
    expect(isDisposable("x@gmail.com")).toBe(false);
  });
  it("turnstile is skipped without a secret and enforced with one", async () => {
    expect(await verifyTurnstile(undefined, null)).toBe(true);
    process.env.TURNSTILE_SECRET = "s";
    try {
      expect(await verifyTurnstile(undefined, null)).toBe(false);
      const ok = (async () => new Response(JSON.stringify({ success: true }))) as unknown as typeof fetch;
      const bad = (async () => new Response(JSON.stringify({ success: false }))) as unknown as typeof fetch;
      expect(await verifyTurnstile("tok", "1.2.3.4", ok)).toBe(true);
      expect(await verifyTurnstile("tok", "1.2.3.4", bad)).toBe(false);
    } finally {
      delete process.env.TURNSTILE_SECRET;
    }
  });
});

describe("magic link request", () => {
  const req = (data: unknown, ip = "9.9.9.9") =>
    new Request("http://t/x", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(data) });

  it("emails a link through Resend when configured, and the link signs the user in once", async () => {
    process.env.RESEND_API_KEY = "re_test";
    try {
      let sent: { to: string; text: string } | null = null;
      const fetchImpl = (async (_u: string, init: RequestInit) => {
        sent = JSON.parse(init.body as string);
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch;
      const res = await authHandlers(ctx, { baseUrl: "https://lmc.test", fetchImpl }).requestLink(req({ email: "Chef@Example.com" }));
      expect(res.status).toBe(200);
      expect(sent!.to).toBe("chef@example.com");
      const link = new URL(sent!.text.match(/https:\/\/lmc\.test\S+/)![0]);
      expect(link.pathname).toBe("/signin/verify");
      expect(await consumeMagicToken(db, link.searchParams.get("email")!, link.searchParams.get("token")!)).toBe(true);
    } finally {
      delete process.env.RESEND_API_KEY;
    }
  });

  it("rejects disposable and invalid emails, ignores honeypot hits, and rate limits", async () => {
    const h = authHandlers(ctx, { baseUrl: "https://lmc.test" });
    expect((await h.requestLink(req({ email: "x@mailinator.com" }, "1.1.1.1"))).status).toBe(400);
    expect((await h.requestLink(req({ email: "nope" }, "1.1.1.1"))).status).toBe(400);
    const before = (await db.select().from(t.authTokens)).length;
    expect((await h.requestLink(req({ email: "bot@example.com", website: "http://spam" }, "2.2.2.2"))).status).toBe(200);
    expect((await db.select().from(t.authTokens)).length).toBe(before);
    for (let i = 0; i < 5; i++) await h.requestLink(req({ email: "same@example.com" }, "3.3.3.3"));
    expect((await h.requestLink(req({ email: "same@example.com" }, "3.3.3.3"))).status).toBe(429);
  });
});

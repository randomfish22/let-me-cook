import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import * as t from "../db/schema.js";
import type { Db } from "../db/types.js";

/** Account creation hardening (PLAN.md 6.5): limits who can sign up, never weights anyone. */

const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com",
  "trashmail.com", "sharklasers.com", "getnada.com", "throwawaymail.com", "dispostable.com", "maildrop.cc",
]);

export function normalizeEmail(raw: string): string {
  const e = raw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) || e.length > 254) throw new Error("Enter a valid email address");
  return e;
}

export const isDisposable = (email: string) => DISPOSABLE.has(email.split("@")[1]!);

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const TOKEN_TTL_MS = 15 * 60 * 1000;

/** Create a single-use token. The raw token goes in the emailed link; only its hash is stored. */
export async function issueMagicToken(db: Db, email: string, now = new Date()): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.insert(t.authTokens).values({ email, tokenHash: hash(token), expiresAt: new Date(now.getTime() + TOKEN_TTL_MS) });
  return token;
}

/** Consume a token. Returns true once, then never again; expired tokens fail. */
export async function consumeMagicToken(db: Db, email: string, token: string, now = new Date()): Promise<boolean> {
  const rows = await db
    .update(t.authTokens)
    .set({ usedAt: now })
    .where(and(eq(t.authTokens.email, email), eq(t.authTokens.tokenHash, hash(token)), isNull(t.authTokens.usedAt), gt(t.authTokens.expiresAt, now)))
    .returning({ id: t.authTokens.id });
  return rows.length === 1;
}

function handleBase(email: string): string {
  const base = email.split("@")[0]!.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20);
  return base.length >= 3 ? base : `chef${base}`;
}

/** Find or create the user for a verified email. A verified email is required to rate, follow or publish. */
export async function upsertVerifiedUser(db: Db, email: string, name?: string | null): Promise<{ id: string; handle: string }> {
  const [existing] = await db.select({ id: t.users.id, handle: t.users.handle }).from(t.users).where(sql`lower(${t.users.email}) = ${email}`);
  if (existing) {
    await db.update(t.users).set({ emailVerifiedAt: sql`coalesce(${t.users.emailVerifiedAt}, now())` }).where(eq(t.users.id, existing.id));
    return existing;
  }
  const base = handleBase(email);
  for (let i = 0; i < 20; i++) {
    const handle = i === 0 ? base : `${base}${Math.floor(Math.random() * 9000 + 1000)}`;
    const rows = await db
      .insert(t.users)
      .values({ email, handle, displayName: name?.trim() || base, emailVerifiedAt: new Date() })
      .onConflictDoNothing()
      .returning({ id: t.users.id, handle: t.users.handle });
    if (rows[0]) {
      await db.insert(t.profilesStats).values({ userId: rows[0].id }).onConflictDoNothing();
      return rows[0];
    }
    // A conflict can also be a race on the same email: reuse that user.
    const [again] = await db.select({ id: t.users.id, handle: t.users.handle }).from(t.users).where(sql`lower(${t.users.email}) = ${email}`);
    if (again) return again;
  }
  throw new Error("Could not allocate a handle");
}

/** Cloudflare Turnstile check. Skipped when no secret is configured (local development). */
export async function verifyTurnstile(token: string | undefined, ip: string | null, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET;
  if (!secret) return true;
  if (!token) return false;
  const res = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) }),
  });
  return res.ok && ((await res.json()) as { success?: boolean }).success === true;
}

/** Send the sign-in email through Resend's HTTP API. Without a key the link is logged in development only. */
export async function sendMagicLink(email: string, link: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV !== "production") console.log(`[dev] magic link for ${email}: ${link}`);
    return;
  }
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM ?? "Let Me Cook <login@letmecook.example>",
      to: email,
      subject: "Your Let Me Cook sign-in link",
      text: `Sign in to Let Me Cook:\n\n${link}\n\nThis link works once and expires in 15 minutes. If you didn't ask for it, ignore this email.`,
    }),
  });
  if (!res.ok) throw new Error(`Email send failed with status ${res.status}`);
}

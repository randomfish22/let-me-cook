import { eq, sql } from "drizzle-orm";
import * as t from "../db/schema.js";
import type { Db } from "../db/types.js";

/** Session checks shared by Auth.js callbacks and API routes. */

export async function sessionVersionOf(db: Db, userId: string): Promise<number> {
  const [u] = await db.select({ v: t.users.sessionVersion }).from(t.users).where(eq(t.users.id, userId));
  return u?.v ?? 0;
}

export async function isBanned(db: Db, userId: string): Promise<boolean> {
  const [u] = await db.select({ b: t.users.bannedAt }).from(t.users).where(eq(t.users.id, userId));
  return !!u?.b;
}

export async function isBannedEmail(db: Db, email: string): Promise<boolean> {
  const [u] = await db.select({ b: t.users.bannedAt }).from(t.users).where(sql`lower(${t.users.email}) = ${email}`);
  return !!u?.b;
}

/** A session is good while its account exists, isn't banned, and hasn't been signed out everywhere since. */
export async function sessionStillValid(db: Db, userId: string, version: number): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return false;
  const [u] = await db.select({ b: t.users.bannedAt, v: t.users.sessionVersion }).from(t.users).where(eq(t.users.id, userId));
  return !!u && !u.b && u.v === version;
}

/** Ends every session the person has (for "sign out everywhere", a ban, or a compromised account). */
export async function revokeSessions(db: Db, userId: string): Promise<void> {
  await db.update(t.users).set({ sessionVersion: sql`${t.users.sessionVersion} + 1` }).where(eq(t.users.id, userId));
}

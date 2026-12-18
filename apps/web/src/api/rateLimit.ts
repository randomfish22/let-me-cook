import { sql } from "drizzle-orm";
import * as t from "../db/schema.js";
import type { Db } from "../db/types.js";
import { HttpError } from "./http.js";

export interface Limit {
  /** Max hits per window. */
  max: number;
  windowSec: number;
}

/** Named limits. Tune here. */
export const LIMITS = {
  ratingStart: { max: 60, windowSec: 3600 },
  ratingAnswer: { max: 600, windowSec: 3600 },
  recipeCreate: { max: 20, windowSec: 86400 },
  photoUpload: { max: 150, windowSec: 86400 },
  importCreate: { max: 20, windowSec: 86400 },
  follow: { max: 100, windowSec: 3600 },
  report: { max: 20, windowSec: 86400 },
  claimCreate: { max: 5, windowSec: 86400 },
  magicLinkIp: { max: 20, windowSec: 3600 },
  magicLinkEmail: { max: 5, windowSec: 3600 },
  // Every other signed-in write has a ceiling too, generous enough that real cooks never meet it.
  recipeUpdate: { max: 60, windowSec: 3600 },
  importConfirm: { max: 40, windowSec: 86400 },
  ratingWithdraw: { max: 60, windowSec: 3600 },
  rerank: { max: 60, windowSec: 3600 },
  listWrite: { max: 300, windowSec: 3600 },
  profileUpdate: { max: 30, windowSec: 3600 },
  claimVerify: { max: 30, windowSec: 3600 },
  claimImport: { max: 10, windowSec: 86400 },
  moderation: { max: 500, windowSec: 3600 },
} satisfies Record<string, Limit>;

/**
 * Count a hit and throw 429 over the limit. Stored in Postgres so it works across
 * serverless instances. Keys are like "ratingStart:<userId>".
 */
export async function rateLimit(db: Db, name: keyof typeof LIMITS, subject: string, now = new Date()): Promise<void> {
  const { max, windowSec } = LIMITS[name];
  const windowStart = new Date(Math.floor(now.getTime() / (windowSec * 1000)) * windowSec * 1000);
  const [row] = await db
    .insert(t.rateLimits)
    .values({ key: `${name}:${subject}`, windowStart, count: 1 })
    .onConflictDoUpdate({ target: [t.rateLimits.key, t.rateLimits.windowStart], set: { count: sql`${t.rateLimits.count} + 1` } })
    .returning({ count: t.rateLimits.count });
  if ((row?.count ?? 0) > max) {
    throw new HttpError(429, "rate_limited", "Too many requests. Please try again later.");
  }
}

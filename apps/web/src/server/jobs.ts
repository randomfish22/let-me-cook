import { photoUrl } from "@letmecook/contract";
import { and, eq, lte, sql } from "drizzle-orm";
import { recomputeRecipeScores } from "../db/ratingRepo.js";
import * as t from "../db/schema.js";
import type { Db } from "../db/types.js";
import { log, reportError } from "./observability.js";

/**
 * Background jobs on Postgres (PLAN.md 1 chose pg-boss; a plain table is used instead because
 * serverless hosts can't keep a worker process alive. A cron hits /api/internal/jobs every minute.
 * pg-boss can replace this later behind the same enqueue/run functions).
 *
 * JOBS_MODE=inline runs work immediately (default: local development and tests).
 * JOBS_MODE=queue defers it to the queue (production).
 */

export type JobType = "recompute_recipe_scores";

export const jobsMode = (): "inline" | "queue" => (process.env.JOBS_MODE === "queue" ? "queue" : "inline");

const MAX_ATTEMPTS = 5;
const DEBOUNCE_MS = 5_000;

const handlers: Record<JobType, (db: Db, key: string) => Promise<void>> = {
  recompute_recipe_scores: (db, recipeId) => recomputeRecipeScores(db, recipeId),
};

/** Queue a job, or collapse into the pending one for the same key. */
export async function enqueue(db: Db, type: JobType, key: string, now = new Date()): Promise<void> {
  await db
    .insert(t.jobs)
    .values({ type, key, runAt: new Date(now.getTime() + DEBOUNCE_MS) })
    .onConflictDoNothing();
}

/** Run now or later, depending on JOBS_MODE. */
export async function enqueueOrRun(db: Db, type: JobType, key: string): Promise<void> {
  if (jobsMode() === "inline") return handlers[type](db, key);
  return enqueue(db, type, key);
}

export interface RunResult {
  claimed: number;
  done: number;
  retried: number;
  failed: number;
}

/** Claim due jobs (safe to run from several workers at once), run them, and retry failures with backoff. */
export async function runDueJobs(db: Db, opts: { limit?: number; now?: Date } = {}): Promise<RunResult> {
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 50;
  const claimed = await db.execute<{ id: string; type: string; key: string; attempts: number }>(sql`
    update ${t.jobs} set status = 'running', attempts = attempts + 1
    where id in (
      select id from ${t.jobs}
      where status = 'pending' and run_at <= ${now}
      order by run_at
      limit ${limit}
      for update skip locked
    )
    returning id, type, key, attempts`);
  const rows = (Array.isArray(claimed) ? claimed : (claimed as unknown as { rows: typeof claimed }).rows) as { id: string; type: string; key: string; attempts: number }[];

  const result: RunResult = { claimed: rows.length, done: 0, retried: 0, failed: 0 };
  for (const job of rows) {
    try {
      const run = handlers[job.type as JobType];
      if (!run) throw new Error(`Unknown job type ${job.type}`);
      await run(db, job.key);
      await db.update(t.jobs).set({ status: "done", finishedAt: new Date() }).where(eq(t.jobs.id, job.id));
      result.done++;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (job.attempts >= MAX_ATTEMPTS) {
        await db.update(t.jobs).set({ status: "failed", lastError: message, finishedAt: new Date() }).where(eq(t.jobs.id, job.id));
        await reportError(e, { job: job.type, key: job.key, attempts: job.attempts });
        result.failed++;
      } else {
        // Back to pending with exponential backoff: 30s, 1m, 2m, 4m.
        const backoffMs = 30_000 * 2 ** (job.attempts - 1);
        await db.update(t.jobs).set({ status: "pending", lastError: message, runAt: new Date(now.getTime() + backoffMs) }).where(eq(t.jobs.id, job.id));
        result.retried++;
      }
    }
  }
  if (rows.length) log("info", "jobs run", { ...result });
  return result;
}

/** Housekeeping: drop finished jobs and expired rating sessions and magic tokens. */
export async function cleanup(db: Db, now = new Date()): Promise<void> {
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  await db.delete(t.jobs).where(and(eq(t.jobs.status, "done"), lte(t.jobs.finishedAt, weekAgo)));
  await db.delete(t.ratingSessions).where(lte(t.ratingSessions.expiresAt, now));
  await db.delete(t.authTokens).where(lte(t.authTokens.expiresAt, weekAgo));
  await db.delete(t.rateLimits).where(lte(t.rateLimits.windowStart, weekAgo));
  await deleteUnusedPhotos(db, now);
}

/** Uploads that never made it onto a recipe or an avatar within a day are deleted, so they can't pile up. */
export async function deleteUnusedPhotos(db: Db, now = new Date()): Promise<number> {
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const gone = await db
    .delete(t.photos)
    .where(
      and(
        lte(t.photos.createdAt, dayAgo),
        sql`not exists (select 1 from ${t.recipes} r where "photos"."id" = any(r.photos) or r.step_photos ? "photos"."id"::text)`,
        sql`not exists (select 1 from ${t.users} u where u.avatar_url = ${photoUrl("")} || "photos"."id"::text)`,
      ),
    )
    .returning({ id: t.photos.id });
  return gone.length;
}

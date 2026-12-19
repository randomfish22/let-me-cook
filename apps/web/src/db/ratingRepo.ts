import { and, asc, eq, gte, sql } from "drizzle-orm";
import {
  averageScore,
  removeRecipe as removeFromList,
  scoreList,
  type Bucket,
  type DailyUsage,
  type LedgerDelta,
  type RankedDimension,
  type RankedList,
  type RecipeInfo,
  type TasteBucket,
  rating,
} from "@letmecook/core";
import type { RatingRepo, RatingResultRow } from "../services/ratings.js";
import * as t from "./schema.js";
import { markCooked } from "./builtInLists.js";
import { enqueueOrRun } from "../server/jobs.js";
import type { Db } from "./types.js";

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/** Drizzle implementation of RatingRepo. */
export function drizzleRatingRepo(db: Db): RatingRepo {
  return {
    async loadList(userId, dimension) {
      const rows = await db
        .select({ recipeId: t.userRankings.recipeId, bucket: t.userRankings.bucket, position: t.userRankings.position })
        .from(t.userRankings)
        .where(and(eq(t.userRankings.userId, userId), eq(t.userRankings.dimension, dimension)))
        .orderBy(asc(t.userRankings.position));
      const list: RankedList = [];
      let last: string | null = null;
      for (const r of rows) {
        // Rows with the same position are a tie and share a slot.
        if (r.position === last) list[list.length - 1]!.recipeIds.push(r.recipeId);
        else list.push({ bucket: r.bucket as Bucket, recipeIds: [r.recipeId] });
        last = r.position;
      }
      return list;
    },

    async recipeInfo(recipeId): Promise<RecipeInfo | null> {
      const [r] = await db
        .select({ id: t.recipes.id, authorId: t.recipes.authorId, sourceType: t.recipes.sourceType, status: t.recipes.status, flagged: t.recipes.flaggedNearCopy })
        .from(t.recipes)
        .where(eq(t.recipes.id, recipeId));
      if (!r || r.status === "removed") return null;
      return { recipeId: r.id, authorId: r.authorId, sourceType: r.sourceType, heldForReview: r.status === "held_for_review" || r.flagged };
    },

    async saveSession(userId, session, sessionId) {
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
      if (sessionId) {
        await db.update(t.ratingSessions).set({ state: session, expiresAt }).where(and(eq(t.ratingSessions.id, sessionId), eq(t.ratingSessions.userId, userId)));
        return sessionId;
      }
      const [row] = await db.insert(t.ratingSessions).values({ userId, recipeId: session.recipeId, state: session, expiresAt }).returning({ id: t.ratingSessions.id });
      return row!.id;
    },

    async loadSession(userId, sessionId) {
      const [row] = await db
        .select({ state: t.ratingSessions.state, expiresAt: t.ratingSessions.expiresAt })
        .from(t.ratingSessions)
        .where(and(eq(t.ratingSessions.id, sessionId), eq(t.ratingSessions.userId, userId)));
      if (!row || row.expiresAt < new Date()) return null;
      return row.state as rating.RatingSession;
    },

    async deleteSession(sessionId) {
      await db.delete(t.ratingSessions).where(eq(t.ratingSessions.id, sessionId));
    },

    async commit(row: RatingResultRow) {
      return db.transaction(async (tx) => {
        if (row.sessionId) {
          // Claim the session first. Two simultaneous final answers (double click, two tabs, a
          // replayed request) both reach here; the second waits on this row, finds it gone and
          // stops, so points and list changes can't be applied twice.
          const claimed = await tx
            .delete(t.ratingSessions)
            .where(and(eq(t.ratingSessions.id, row.sessionId), eq(t.ratingSessions.userId, row.userId)))
            .returning({ id: t.ratingSessions.id });
          if (!claimed.length) throw new rating.RatingError("This rating was already saved. Refresh to see it.");
        }
        const [existing] = await tx
          .select({ id: t.userRatings.id, tasteBucket: t.userRatings.tasteBucket })
          .from(t.userRatings)
          .where(and(eq(t.userRatings.userId, row.userId), eq(t.userRatings.recipeId, row.recipeId)));

        const affected = new Set<string>([row.recipeId]);
        let tasteRank: number | null = null;
        for (const dim of ["taste", "ease"] as RankedDimension[]) {
          const list = row.lists[dim];
          if (!list) continue;
          const before = await tx
            .select({ recipeId: t.userRankings.recipeId, score: t.userRankings.score })
            .from(t.userRankings)
            .where(and(eq(t.userRankings.userId, row.userId), eq(t.userRankings.dimension, dim)));
          const scored = scoreList(dim, list);
          if (dim === "taste") {
            const mine = scored.find((e) => e.recipeId === row.recipeId);
            if (mine) tasteRank = scored.filter((e) => e.rank < mine.rank).length;
          }
          // The session holds a copy of the list from when it started. If another rating or a
          // withdrawal changed the list since, writing this copy would silently drop or
          // resurrect recipes, so refuse and let the cook start again.
          const was = new Set(before.map((b) => b.recipeId).filter((id) => id !== row.recipeId));
          const now = new Set(scored.map((e) => e.recipeId).filter((id) => id !== row.recipeId));
          if (was.size !== now.size || [...was].some((id) => !now.has(id))) {
            throw new rating.RatingError("Your rankings changed in another tab. Start this rating again.");
          }
          // Every recipe whose slot moved gets a new score from this cook, so its community score changes too.
          const old = new Map(before.map((b) => [b.recipeId, b.score]));
          for (const e of scored) if (old.get(e.recipeId) !== e.score) affected.add(e.recipeId);
          await tx.delete(t.userRankings).where(and(eq(t.userRankings.userId, row.userId), eq(t.userRankings.dimension, dim)));
          if (scored.length) {
            await tx.insert(t.userRankings).values(
              scored.map((e) => ({ userId: row.userId, recipeId: e.recipeId, dimension: dim, bucket: e.bucket, position: String(e.rank), score: e.score })),
            );
          }
        }

        if (row.priceLevel !== null) {
          await tx
            .insert(t.userCostVotes)
            .values({ userId: row.userId, recipeId: row.recipeId, priceLevel: row.priceLevel })
            .onConflictDoUpdate({ target: [t.userCostVotes.userId, t.userCostVotes.recipeId], set: { priceLevel: row.priceLevel } });
        }

        let ratingId: string;
        if (existing) {
          ratingId = existing.id;
          if (row.tasteBucket || tasteRank !== null) {
            await tx
              .update(t.userRatings)
              .set({ ...(row.tasteBucket ? { tasteBucket: row.tasteBucket } : {}), ...(tasteRank !== null ? { tasteRank } : {}) })
              .where(eq(t.userRatings.id, existing.id));
          }
        } else {
          if (!row.tasteBucket) throw new Error("A new rating needs a taste bucket");
          const [ins] = await tx
            .insert(t.userRatings)
            .values({ userId: row.userId, recipeId: row.recipeId, tasteBucket: row.tasteBucket, tasteRank })
            .returning({ id: t.userRatings.id });
          ratingId = ins!.id;
        }
        await markCooked(tx, row.userId, row.recipeId);
        return {
          ratingId,
          previousTasteBucket: (existing?.tasteBucket as TasteBucket | undefined) ?? null,
          firstCompletion: !existing,
          affected: [...affected],
        };
      });
    },

    async dailyUsage(userId): Promise<DailyUsage> {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const [ratings] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(t.pointsLedger)
        .where(and(eq(t.pointsLedger.userId, userId), eq(t.pointsLedger.reason, "completed_rating"), gte(t.pointsLedger.createdAt, since)));
      const [published] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(t.pointsLedger)
        .where(and(eq(t.pointsLedger.userId, userId), eq(t.pointsLedger.reason, "published_recipe"), gte(t.pointsLedger.createdAt, since)));
      return { completeRating: ratings?.n ?? 0, publishOriginal: published?.n ?? 0 };
    },

    async appendLedger(deltas: LedgerDelta[]) {
      if (!deltas.length) return;
      await db.transaction(async (tx) => {
        await tx.insert(t.pointsLedger).values(deltas.map((d) => ({ userId: d.userId, delta: d.delta, reason: d.reason, refType: d.refType, refId: d.refId })));
        for (const userId of new Set(deltas.map((d) => d.userId))) {
          await tx
            .insert(t.profilesStats)
            .values({ userId, points: 0 })
            .onConflictDoNothing();
          await tx
            .update(t.profilesStats)
            .set({
              points: sql`greatest(0, coalesce((select sum(${t.pointsLedger.delta}) from ${t.pointsLedger} where ${t.pointsLedger.userId} = ${userId}), 0))::int`,
            })
            .where(eq(t.profilesStats.userId, userId));
        }
      });
    },

    async enqueueRecompute(recipeId) {
      // Inline in development and tests; queued (debounced) in production. See src/server/jobs.ts.
      await enqueueOrRun(db, "recompute_recipe_scores", recipeId);
    },
  };
}

/**
 * Take a recipe out of one cook's Taste and Ease lists and re-space what's left.
 * Returns every recipe whose score from this cook changed (including the removed one),
 * so callers can refresh community scores. Run inside a transaction.
 */
export async function dropFromRankings(tx: Db, userId: string, recipeId: string): Promise<Set<string>> {
  const affected = new Set<string>([recipeId]);
  for (const dim of ["taste", "ease"] as RankedDimension[]) {
    const list = await drizzleRatingRepo(tx).loadList(userId, dim);
    const old = new Map(
      (await tx.select({ id: t.userRankings.recipeId, score: t.userRankings.score }).from(t.userRankings)
        .where(and(eq(t.userRankings.userId, userId), eq(t.userRankings.dimension, dim)))).map((r) => [r.id, r.score]),
    );
    if (!old.has(recipeId)) continue;
    const next = removeFromList(list, recipeId);
    await tx.delete(t.userRankings).where(and(eq(t.userRankings.userId, userId), eq(t.userRankings.dimension, dim)));
    const scored = scoreList(dim, next);
    for (const e of scored) if (old.get(e.recipeId) !== e.score) affected.add(e.recipeId);
    if (scored.length) {
      await tx.insert(t.userRankings).values(scored.map((e) => ({ userId, recipeId: e.recipeId, dimension: dim, bucket: e.bucket, position: String(e.rank), score: e.score })));
    }
  }
  return affected;
}

/**
 * Recompute recipe_scores for one recipe from the raters' own scores.
 * Taste/Ease store the plain average of the cooks' scores; cost stores the average price level (1-5).
 */
export async function recomputeRecipeScores(db: Db, recipeId: string): Promise<void> {
  for (const dim of ["taste", "ease"] as const) {
    const rows = await db
      .select({ score: t.userRankings.score })
      .from(t.userRankings)
      .where(and(eq(t.userRankings.recipeId, recipeId), eq(t.userRankings.dimension, dim)));
    const scores = rows.map((r) => r.score);
    await upsertScore(db, recipeId, dim, averageScore(scores) ?? 0, scores.reduce((a, b) => a + b, 0), scores.length);
  }
  const votes = await db.select({ level: t.userCostVotes.priceLevel }).from(t.userCostVotes).where(eq(t.userCostVotes.recipeId, recipeId));
  const sum = votes.reduce((a, v) => a + v.level, 0);
  await upsertScore(db, recipeId, "cost", votes.length ? sum / votes.length : 0, sum, votes.length);
}

async function upsertScore(db: Db, recipeId: string, dimension: "taste" | "ease" | "cost", score: number, sum: number, count: number) {
  await db
    .insert(t.recipeScores)
    .values({ recipeId, dimension, score, sum, ratingCount: count })
    .onConflictDoUpdate({
      target: [t.recipeScores.recipeId, t.recipeScores.dimension],
      set: { score, sum, ratingCount: count, updatedAt: new Date() },
    });
}

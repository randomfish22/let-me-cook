import { onRatingWithdrawn, type LedgerDelta, type TasteBucket } from "@letmecook/core";
import { and, eq } from "drizzle-orm";
import { drizzleRatingRepo, dropFromRankings, recomputeRecipeScores } from "../db/ratingRepo.js";
import { unmarkCooked } from "../db/builtInLists.js";
import { enqueueOrRun } from "../server/jobs.js";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { rateLimit } from "./rateLimit.js";
import { HttpError, handle, json } from "./http.js";

/**
 * Withdraw a rating (PLAN.md 6.2, 7): the recipe leaves both of the user's lists, the cost vote
 * goes away, and what the rating granted is taken back, including the rater's own completion point,
 * so deleting and redoing a rating can't be used to farm points.
 */
export const withdrawHandlers = (ctx: ApiContext) => ({
  remove: (req: Request, recipeId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "ratingWithdraw", userId);
      const repo = drizzleRatingRepo(ctx.db);
      const [rating] = await ctx.db.select().from(t.userRatings).where(and(eq(t.userRatings.userId, userId), eq(t.userRatings.recipeId, recipeId)));
      if (!rating) throw new HttpError(404, "not_found", "You haven't rated this recipe");
      const info = await repo.recipeInfo(recipeId);

      // Removing a recipe re-spaces the rest of the cook's list, so those recipes need new community scores too.
      let affected = new Set<string>([recipeId]);
      await ctx.db.transaction(async (tx) => {
        affected = await dropFromRankings(tx as never, userId, recipeId);
        await tx.delete(t.userCostVotes).where(and(eq(t.userCostVotes.userId, userId), eq(t.userCostVotes.recipeId, recipeId)));
        await tx.delete(t.userRatings).where(eq(t.userRatings.id, rating.id));
        await unmarkCooked(tx, userId, recipeId);
      });

      const deltas: LedgerDelta[] = [];
      if (info) {
        deltas.push(...onRatingWithdrawn({ raterId: userId, recipe: info, tasteBucket: rating.tasteBucket as TasteBucket, ratingId: rating.id }));
      }
      // Take back the rater's own completion point if it was granted.
      const [own] = await ctx.db
        .select({ delta: t.pointsLedger.delta })
        .from(t.pointsLedger)
        .where(and(eq(t.pointsLedger.userId, userId), eq(t.pointsLedger.reason, "completed_rating"), eq(t.pointsLedger.refId, rating.id)));
      if (own) deltas.push({ userId, delta: -own.delta, reason: "rating_withdrawn", refType: "rating", refId: rating.id });
      await repo.appendLedger(deltas);
      await recomputeRecipeScores(ctx.db, recipeId);
      for (const id of affected) if (id !== recipeId) await enqueueOrRun(ctx.db, "recompute_recipe_scores", id);
      return json({ ok: true });
    }),
});

import { reverseDeltas } from "@letmecook/core";
import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import { z } from "zod";
import { drizzleRatingRepo } from "../db/ratingRepo.js";
import { dropFromRankings, recomputeRecipeScores } from "../db/ratingRepo.js";
import { enqueueOrRun } from "../server/jobs.js";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { HttpError, body, handle, json } from "./http.js";
import { rateLimit } from "./rateLimit.js";

export const ReportInput = z.object({
  targetType: z.enum(["recipe", "user"]),
  targetId: z.string().uuid(),
  reason: z.enum(["copyright", "spam", "abuse", "inaccurate", "other"]),
  details: z.string().max(1000).optional(),
});

export const ResolveInput = z.object({ action: z.enum(["dismiss", "remove", "remove_and_block_domain"]) });
export const BlockDomainInput = z.object({ domain: z.string().min(3).max(253), reason: z.string().min(2).max(300) });

async function requireModerator(ctx: ApiContext, req: Request): Promise<string> {
  const id = await requireUser(ctx, req);
  const [u] = await ctx.db.select({ m: t.users.isModerator }).from(t.users).where(eq(t.users.id, id));
  if (!u?.m) throw new HttpError(403, "forbidden", "Moderators only");
  return id;
}

/**
 * Take a recipe down and reverse every point it earned, using the append-only ledger
 * (PLAN.md 6.5). The recipe is hidden, not deleted, so history stays auditable.
 */
export async function removeRecipe(ctx: ApiContext, recipeId: string): Promise<{ reversed: number }> {
  // One transaction: if anything fails, the recipe stays up and a retry starts clean, instead of
  // being hidden with its points never reversed.
  const outcome = await ctx.db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as typeof ctx.db;
    // Only the first removal reverses points; a second report on the same recipe must not take them twice.
    const changed = await tx
      .update(t.recipes)
      .set({ status: "removed" })
      .where(and(eq(t.recipes.id, recipeId), ne(t.recipes.status, "removed")))
      .returning({ id: t.recipes.id });
    if (!changed.length) return null;
    const ratings = await tx.select({ id: t.userRatings.id }).from(t.userRatings).where(eq(t.userRatings.recipeId, recipeId));
    const ratingIds = ratings.map((r) => r.id);
    const rows = await tx
      .select()
      .from(t.pointsLedger)
      .where(
        or(
          and(eq(t.pointsLedger.reason, "published_recipe"), eq(t.pointsLedger.refId, recipeId)),
          ratingIds.length
            ? and(inArray(t.pointsLedger.reason, ["recipe_rated", "rating_changed"]), inArray(t.pointsLedger.refId, ratingIds))
            : undefined,
        ),
      );
    const deltas = reverseDeltas(
      rows.map((r) => ({ userId: r.userId, delta: r.delta, reason: r.reason as never, refType: r.refType as never, refId: r.refId })),
      () => true,
    ).map((d) => ({ ...d, reason: "rating_withdrawn" as const }));
    if (deltas.length) await drizzleRatingRepo(tx).appendLedger(deltas);
    // Take the recipe out of every rater's Taste and Ease lists so it stops holding a slot and
    // the recipes around it are spaced as if it was never there. Its rating rows stay (hidden)
    // for the audit trail; the cook simply sees one fewer recipe in their rankings.
    const raters = await tx.selectDistinct({ userId: t.userRankings.userId }).from(t.userRankings).where(eq(t.userRankings.recipeId, recipeId));
    const affected = new Set<string>();
    for (const { userId } of raters) {
      for (const id of await dropFromRankings(tx as never, userId, recipeId)) affected.add(id);
    }
    return { reversed: deltas.length, affected };
  });
  if (!outcome) return { reversed: 0 };
  await recomputeRecipeScores(ctx.db, recipeId);
  for (const id of outcome.affected) if (id !== recipeId) await enqueueOrRun(ctx.db, "recompute_recipe_scores", id);
  return { reversed: outcome.reversed };
}

export const moderationHandlers = (ctx: ApiContext) => ({
  report: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "report", userId);
      const input = await body(req, ReportInput);
      const target =
        input.targetType === "recipe"
          ? await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.id, input.targetId))
          : await ctx.db.select({ id: t.users.id }).from(t.users).where(eq(t.users.id, input.targetId));
      if (!target.length) throw new HttpError(404, "not_found", "That item no longer exists");
      const [row] = await ctx.db.insert(t.reports).values({ reporterId: userId, ...input, details: input.details ?? null }).returning({ id: t.reports.id });
      return json({ id: row!.id }, 201);
    }),

  queue: (req: Request) =>
    handle(async () => {
      await requireModerator(ctx, req);
      const open = await ctx.db.select().from(t.reports).where(eq(t.reports.status, "open")).orderBy(desc(t.reports.createdAt)).limit(100);
      // Near-copy flagged recipes belong in the same queue (PLAN.md 4.3).
      const flagged = await ctx.db
        .select({ id: t.recipes.id, title: t.recipes.title })
        .from(t.recipes)
        .where(and(eq(t.recipes.flaggedNearCopy, true), eq(t.recipes.status, "published")));
      return json({ reports: open.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), resolvedAt: null })), flaggedRecipes: flagged });
    }),

  resolve: (req: Request, reportId: string) =>
    handle(async () => {
      const modId = await requireModerator(ctx, req);
      await rateLimit(ctx.db, "moderation", modId);
      const { action } = await body(req, ResolveInput);
      const [report] = await ctx.db.select().from(t.reports).where(eq(t.reports.id, reportId));
      if (!report) throw new HttpError(404, "not_found", "Report not found");
      let reversed = 0;
      if (action !== "dismiss") {
        if (report.targetType !== "recipe") throw new HttpError(400, "invalid_request", "Only recipes can be removed");
        reversed = (await removeRecipe(ctx, report.targetId)).reversed;
        if (action === "remove_and_block_domain") {
          const [r] = await ctx.db.select({ site: t.recipes.sourceSite }).from(t.recipes).where(eq(t.recipes.id, report.targetId));
          if (r?.site) await ctx.db.insert(t.blockedDomains).values({ domain: r.site, reason: `Takedown via report ${reportId} by ${modId}` }).onConflictDoNothing();
        }
      }
      await ctx.db
        .update(t.reports)
        .set({ status: action === "dismiss" ? "dismissed" : "actioned", resolvedAt: new Date() })
        .where(eq(t.reports.id, reportId));
      return json({ ok: true, reversedPoints: reversed });
    }),

  blockDomain: (req: Request) =>
    handle(async () => {
      await rateLimit(ctx.db, "moderation", await requireModerator(ctx, req));
      const { domain, reason } = await body(req, BlockDomainInput);
      await ctx.db
        .insert(t.blockedDomains)
        .values({ domain: domain.toLowerCase().replace(/^www\./, ""), reason })
        .onConflictDoNothing();
      return json({ ok: true }, 201);
    }),
});

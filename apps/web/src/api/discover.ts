import { DEFAULT_TRENDING, tasteMatch, trendingScores, type TrendingEvent } from "@letmecook/core";
import { ingredientOverlap } from "@letmecook/importer";
import { and, desc, eq, gte, inArray, isNotNull, like, ne, or, sql } from "drizzle-orm";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { HttpError, handle, json } from "./http.js";
import { PLACEHOLDER_DOMAIN } from "../db/placeholders.js";
import { summaries } from "./recipes.js";

const DAY = 24 * 60 * 60 * 1000;
const page = async (ctx: ApiContext, ids: string[], viewerId: string | null = null) =>
  json({ items: await summaries(ctx, ids, viewerId), nextCursor: null });

/** Recipes the viewer has not rated yet. */
async function unrated(ctx: ApiContext, userId: string): Promise<Set<string>> {
  const rows = await ctx.db.select({ id: t.userRatings.recipeId }).from(t.userRatings).where(eq(t.userRatings.userId, userId));
  return new Set(rows.map((r) => r.id));
}

export const discoverHandlers = (ctx: ApiContext) => ({
  /**
   * Trending (PLAN.md 5.3.2): momentum, not quality. The scoring rules and
   * tuning constants live in packages/core/src/scoring/trending.ts. This loads
   * the raw activity (window + baseline), scores it, then:
   * - if that gives fewer than 20, the newest recipes fill the rest;
   * - seeded placeholder recipes (example.test) always come after real ones.
   */
  trending: (req?: Request) =>
    handle(async () => {
      const cfg = DEFAULT_TRENDING;
      const now = new Date();
      const since = new Date(now.getTime() - (cfg.windowDays + cfg.baselineDays) * DAY);
      const published = eq(t.recipes.status, "published");
      const [ratings, saves, imports, recipes] = await Promise.all([
        ctx.db
          .select({ recipeId: t.userRatings.recipeId, userId: t.userRatings.userId, kind: t.userRatings.tasteBucket, at: t.userRatings.completedAt, userCreatedAt: t.users.createdAt })
          .from(t.userRatings)
          .innerJoin(t.users, eq(t.users.id, t.userRatings.userId))
          .where(gte(t.userRatings.completedAt, since)),
        ctx.db
          .select({ recipeId: t.listItems.recipeId, userId: t.userLists.userId, at: t.listItems.addedAt, userCreatedAt: t.users.createdAt })
          .from(t.listItems)
          .innerJoin(t.userLists, and(eq(t.userLists.id, t.listItems.listId), ne(t.userLists.kind, "cooked")))
          .innerJoin(t.users, eq(t.users.id, t.userLists.userId))
          .where(gte(t.listItems.addedAt, since)),
        // Someone importing a recipe that's already here is a sign of interest.
        ctx.db
          .select({ recipeId: t.imports.existingRecipeId, userId: t.imports.userId, at: t.imports.createdAt, userCreatedAt: t.users.createdAt })
          .from(t.imports)
          .innerJoin(t.users, eq(t.users.id, t.imports.userId))
          .where(and(gte(t.imports.createdAt, since), isNotNull(t.imports.existingRecipeId))),
        ctx.db
          .select({ id: t.recipes.id, createdAt: t.recipes.createdAt, average: t.recipeScores.score, ratingCount: t.recipeScores.ratingCount })
          .from(t.recipes)
          .leftJoin(t.recipeScores, and(eq(t.recipeScores.recipeId, t.recipes.id), eq(t.recipeScores.dimension, "taste")))
          .where(published),
      ]);
      const events: TrendingEvent[] = [
        // Taste buckets are loved / fine / not_for_me; anything else counts as fine.
        ...ratings.map((r) => ({ ...r, kind: r.kind === "loved" || r.kind === "not_for_me" ? r.kind : ("fine" as const) })),
        ...saves.map((s) => ({ ...s, kind: "save" as const })),
        ...imports.map((i) => ({ ...i, recipeId: i.recipeId!, kind: "import" as const })),
      ];
      const scored = trendingScores(
        events,
        recipes.map((r) => ({ ...r, ratingCount: r.ratingCount ?? 0, average: r.ratingCount ? r.average : null })),
        now,
      );
      const placeholders = new Set(
        (
          await ctx.db
            .select({ id: t.recipes.id })
            .from(t.recipes)
            .leftJoin(t.users, eq(t.users.id, t.recipes.authorId))
            .where(or(eq(t.recipes.sourceSite, PLACEHOLDER_DOMAIN), like(t.users.email, `%@${PLACEHOLDER_DOMAIN}`)))
        ).map((r) => r.id),
      );
      // Low-rated recipes stay out of Trending, fill included.
      const lowRated = new Set(
        recipes.filter((r) => (r.ratingCount ?? 0) >= cfg.minAverageRatings && r.average! < cfg.minAverage).map((r) => r.id),
      );
      const real = (id: string) => !placeholders.has(id);
      const ranked = scored.map((x) => x.id);
      const ids = ranked.filter(real).slice(0, 20);
      if (ids.length < 20) {
        const newest = (
          await ctx.db
            .select({ id: t.recipes.id })
            .from(t.recipes)
            .where(published)
            .orderBy(desc(t.recipes.createdAt))
            .limit(200)
        ).map((n) => n.id);
        // Real recipes first, then placeholders, each by score then newness.
        for (const id of [...newest.filter(real), ...ranked.filter((x) => !real(x)), ...newest])
          if (ids.length < 20 && !ids.includes(id) && !lowRated.has(id)) ids.push(id);
      }
      return page(ctx, ids, req ? await ctx.getUserId(req) : null);
    }),

  /** Top-ranked by people you follow (PLAN.md 5.3.3). */
  friends: (req: Request) =>
    handle(async () => {
      const me = await requireUser(ctx, req);
      // Cooks who keep their ratings private stay out, even for their followers.
      const followed = (
        await ctx.db
          .select({ id: t.follows.followeeId })
          .from(t.follows)
          .innerJoin(t.users, eq(t.users.id, t.follows.followeeId))
          .where(and(eq(t.follows.followerId, me), ne(t.users.listPrivacy, "private")))
      ).map((f) => f.id);
      if (!followed.length) return page(ctx, []);
      const rows = await ctx.db
        .select({ id: t.userRankings.recipeId, avg: sql<number>`avg(${t.userRankings.score})::float8`, n: sql<number>`count(*)::int` })
        .from(t.userRankings)
        .where(and(inArray(t.userRankings.userId, followed), eq(t.userRankings.dimension, "taste")))
        .groupBy(t.userRankings.recipeId)
        .orderBy(desc(sql`2`), desc(sql`3`))
        .limit(40);
      const mine = await unrated(ctx, me);
      return page(ctx, rows.map((r) => r.id).filter((id) => !mine.has(id)).slice(0, 20), me);
    }),

  /**
   * "For you": neighbour-based (PLAN.md 5.3.4). Predict the viewer's taste score from their
   * most similar users; fall back to global taste scores when they have too little history.
   */
  forYou: (req: Request) =>
    handle(async () => {
      const me = await requireUser(ctx, req);
      // Only cooks who share at least one ranked recipe with the viewer can be neighbours, so load
      // those (the 300 with the most overlap) instead of every ranking on the site.
      const myIds = (
        await ctx.db.select({ r: t.userRankings.recipeId }).from(t.userRankings).where(and(eq(t.userRankings.userId, me), eq(t.userRankings.dimension, "taste")))
      ).map((x) => x.r);
      const candidates = myIds.length
        ? (
            await ctx.db
              .select({ u: t.userRankings.userId })
              .from(t.userRankings)
              .where(and(eq(t.userRankings.dimension, "taste"), inArray(t.userRankings.recipeId, myIds), ne(t.userRankings.userId, me)))
              .groupBy(t.userRankings.userId)
              .orderBy(desc(sql`count(*)`))
              .limit(300)
          ).map((x) => x.u)
        : [];
      const all = await ctx.db
        .select({ u: t.userRankings.userId, r: t.userRankings.recipeId, s: t.userRankings.score })
        .from(t.userRankings)
        .where(and(eq(t.userRankings.dimension, "taste"), inArray(t.userRankings.userId, [me, ...candidates])));
      const byUser = new Map<string, Map<string, number>>();
      for (const row of all) {
        if (!byUser.has(row.u)) byUser.set(row.u, new Map());
        byUser.get(row.u)!.set(row.r, row.s);
      }
      const mine = byUser.get(me) ?? new Map<string, number>();

      const neighbours = [...byUser.entries()]
        .filter(([u]) => u !== me)
        .map(([u, scores]) => ({ u, scores, match: tasteMatch(mine, scores) }))
        .filter((n) => n.match.percent !== null && n.match.percent > 50)
        .sort((a, b) => b.match.percent! - a.match.percent!)
        .slice(0, 10);

      const predicted = new Map<string, { num: number; den: number }>();
      for (const n of neighbours) {
        const w = n.match.percent! / 100;
        for (const [recipeId, score] of n.scores) {
          if (mine.has(recipeId)) continue;
          const p = predicted.get(recipeId) ?? { num: 0, den: 0 };
          p.num += w * score;
          p.den += w;
          predicted.set(recipeId, p);
        }
      }
      let ids = [...predicted.entries()].sort((a, b) => b[1].num / b[1].den - a[1].num / a[1].den).map(([id]) => id).slice(0, 20);

      if (ids.length < 10) {
        // Cold start: global taste scores for recipes the viewer hasn't rated.
        const fallback = await ctx.db
          .select({ id: t.recipeScores.recipeId })
          .from(t.recipeScores)
          .innerJoin(t.recipes, and(eq(t.recipes.id, t.recipeScores.recipeId), eq(t.recipes.status, "published")))
          .where(and(eq(t.recipeScores.dimension, "taste"), gte(t.recipeScores.ratingCount, 1)))
          .orderBy(desc(t.recipeScores.score))
          .limit(40);
        for (const f of fallback) if (!mine.has(f.id) && !ids.includes(f.id) && ids.length < 20) ids.push(f.id);
      }
      return page(ctx, ids, me);
    }),

  /** Recipes with overlapping ingredients (PLAN.md 4.3 soft suggestion, 5.3). */
  similar: (req: Request, recipeId: string) =>
    handle(async () => {
      const [base] = await ctx.db.select().from(t.recipes).where(eq(t.recipes.id, recipeId));
      if (!base) throw new HttpError(404, "not_found", "Recipe not found");
      const others = await ctx.db
        .select({ id: t.recipes.id, ingredients: t.recipes.ingredients })
        .from(t.recipes)
        .where(and(ne(t.recipes.id, recipeId), eq(t.recipes.status, "published")))
        .limit(500);
      const ranked = others
        .map((o) => ({ id: o.id, sim: ingredientOverlap(base.ingredients, o.ingredients) }))
        .filter((o) => o.sim > 0.2)
        .sort((a, b) => b.sim - a.sim)
        .slice(0, 10);
      return page(ctx, ranked.map((r) => r.id), await ctx.getUserId(req));
    }),
});

import { tasteMatch } from "@letmecook/core";
import { ingredientOverlap } from "@letmecook/importer";
import { and, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { HttpError, handle, json } from "./http.js";
import { summaries } from "./recipes.js";

const HALF_LIFE_DAYS = 7;
const page = async (ctx: ApiContext, ids: string[]) => json({ items: await summaries(ctx, ids), nextCursor: null });

/** Recipes the viewer has not rated yet. */
async function unrated(ctx: ApiContext, userId: string): Promise<Set<string>> {
  const rows = await ctx.db.select({ id: t.userRatings.recipeId }).from(t.userRatings).where(eq(t.userRatings.userId, userId));
  return new Set(rows.map((r) => r.id));
}

export const discoverHandlers = (ctx: ApiContext) => ({
  /** Recent rating velocity, time-decayed (PLAN.md 5.3.2). */
  trending: () =>
    handle(async () => {
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const rows = await ctx.db
        .select({
          id: t.userRatings.recipeId,
          weight: sql<number>`sum(power(0.5, extract(epoch from (now() - ${t.userRatings.completedAt})) / (86400.0 * ${HALF_LIFE_DAYS})))::float8`,
        })
        .from(t.userRatings)
        .innerJoin(t.recipes, and(eq(t.recipes.id, t.userRatings.recipeId), eq(t.recipes.status, "published")))
        .where(gte(t.userRatings.completedAt, since))
        .groupBy(t.userRatings.recipeId)
        .orderBy(desc(sql`2`))
        .limit(20);
      return page(ctx, rows.map((r) => r.id));
    }),

  /** Top-ranked by people you follow (PLAN.md 5.3.3). */
  friends: (req: Request) =>
    handle(async () => {
      const me = await requireUser(ctx, req);
      const followed = (await ctx.db.select({ id: t.follows.followeeId }).from(t.follows).where(eq(t.follows.followerId, me))).map((f) => f.id);
      if (!followed.length) return page(ctx, []);
      const rows = await ctx.db
        .select({ id: t.userRankings.recipeId, avg: sql<number>`avg(${t.userRankings.score})::float8`, n: sql<number>`count(*)::int` })
        .from(t.userRankings)
        .where(and(inArray(t.userRankings.userId, followed), eq(t.userRankings.dimension, "taste")))
        .groupBy(t.userRankings.recipeId)
        .orderBy(desc(sql`2`), desc(sql`3`))
        .limit(40);
      const mine = await unrated(ctx, me);
      return page(ctx, rows.map((r) => r.id).filter((id) => !mine.has(id)).slice(0, 20));
    }),

  /**
   * "For you": neighbour-based (PLAN.md 5.3.4). Predict the viewer's taste score from their
   * most similar users; fall back to global taste scores when they have too little history.
   */
  forYou: (req: Request) =>
    handle(async () => {
      const me = await requireUser(ctx, req);
      const all = await ctx.db
        .select({ u: t.userRankings.userId, r: t.userRankings.recipeId, s: t.userRankings.score })
        .from(t.userRankings)
        .where(eq(t.userRankings.dimension, "taste"));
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
          .where(and(eq(t.recipeScores.dimension, "taste"), gte(t.recipeScores.ratingCount, 3)))
          .orderBy(desc(t.recipeScores.score))
          .limit(40);
        for (const f of fallback) if (!mine.has(f.id) && !ids.includes(f.id) && ids.length < 20) ids.push(f.id);
      }
      return page(ctx, ids);
    }),

  /** Recipes with overlapping ingredients (PLAN.md 4.3 soft suggestion, 5.3). */
  similar: (_req: Request, recipeId: string) =>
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
      return page(ctx, ranked.map((r) => r.id));
    }),
});

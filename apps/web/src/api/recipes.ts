import { RecipeInput, RecipeQuery, type RecipeSummary } from "@letmecook/contract";
import { PRESETS, blend, dollarSigns, onRecipePublished, type Weights } from "@letmecook/core";
import { exactHash } from "@letmecook/importer";
import { and, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { drizzleRatingRepo } from "../db/ratingRepo.js";
import * as t from "../db/schema.js";
import type { ApiContext } from "./context.js";
import { requireUser } from "./context.js";
import { HttpError, body, handle, json, query } from "./http.js";
import { checkPhotos } from "./photos.js";
import { rateLimit } from "./rateLimit.js";

interface ScoreRow { dimension: "taste" | "ease" | "cost"; score: number; ratingCount: number }

/**
 * A recipe shows its community score from its first rating. The stored score is already
 * Bayesian-shrunk toward the site average, so one rating can't push a recipe to the top;
 * hiding it as well made rated recipes look unrated and dropped them from Search.
 */
export const display = (s: ScoreRow | undefined, mine: number | null = null) => {
  const count = s?.ratingCount ?? 0;
  const visible = !!s && count > 0;
  return {
    score: visible ? s.score : null,
    ratingCount: count,
    label: visible ? `${count} ${count === 1 ? "rating" : "ratings"}` : "New",
    mine,
  };
};

/**
 * Load display-ready summaries for a set of recipe ids, in the given order.
 * Removed recipes are left out. Pass the viewer's id to include their own scores.
 */
export async function summaries(ctx: ApiContext, ids: string[], viewerId: string | null = null): Promise<RecipeSummary[]> {
  if (!ids.length) return [];
  const rows = await ctx.db
    .select({ r: t.recipes, cuisine: t.cuisines.name, handle: t.users.handle, displayName: t.users.displayName })
    .from(t.recipes)
    .leftJoin(t.cuisines, eq(t.cuisines.id, t.recipes.cuisineId))
    .leftJoin(t.users, eq(t.users.id, t.recipes.authorId))
    .where(and(inArray(t.recipes.id, ids), ne(t.recipes.status, "removed")));
  const scores = await ctx.db.select().from(t.recipeScores).where(inArray(t.recipeScores.recipeId, ids));
  const mine = new Map<string, number>();
  if (viewerId) {
    const own = await ctx.db
      .select({ id: t.userRankings.recipeId, dimension: t.userRankings.dimension, score: t.userRankings.score })
      .from(t.userRankings)
      .where(and(eq(t.userRankings.userId, viewerId), inArray(t.userRankings.recipeId, ids)));
    for (const o of own) mine.set(`${o.id}:${o.dimension}`, o.score);
  }
  const byRecipe = new Map<string, ScoreRow[]>();
  for (const s of scores) byRecipe.set(s.recipeId, [...(byRecipe.get(s.recipeId) ?? []), s]);
  const byId = new Map(rows.map((x) => [x.r.id, x]));

  return ids.flatMap((id) => {
    const x = byId.get(id);
    if (!x) return [];
    const sc = byRecipe.get(id) ?? [];
    const cost = sc.find((s) => s.dimension === "cost");
    return [
      {
        id,
        title: x.r.title,
        cuisine: x.cuisine ?? null,
        mealType: x.r.mealType,
        totalMin: x.r.prepMin != null || x.r.cookMin != null ? (x.r.prepMin ?? 0) + (x.r.cookMin ?? 0) : null,
        sourceType: x.r.sourceType,
        sourceSite: x.r.sourceSite,
        author: x.handle ? { handle: x.handle, displayName: x.displayName! } : null,
        taste: display(sc.find((s) => s.dimension === "taste"), mine.get(`${id}:taste`) ?? null),
        ease: display(sc.find((s) => s.dimension === "ease"), mine.get(`${id}:ease`) ?? null),
        cost: cost && cost.ratingCount > 0 ? dollarSigns(cost.score) : null,
        overall: null,
        cover: x.r.photos[0] ?? null,
        dietary: x.r.dietary as RecipeSummary["dietary"],
      },
    ];
  });
}

export const recipeHandlers = (ctx: ApiContext) => ({
  list: (req: Request) =>
    handle(async () => {
      const q = query(req, RecipeQuery);
      const conds = [ne(t.recipes.status, "removed"), eq(t.recipes.status, "published")];
      if (q.q) {
        // Search box promises "a dish, an ingredient, or a cuisine": match all three, plus tags.
        // Escape LIKE wildcards so "50%" or "_" are searched literally.
        const term = `%${q.q.trim().replace(/[\\%_]/g, (c) => "\\" + c)}%`;
        conds.push(
          or(
            ilike(t.recipes.title, term),
            sql`${t.recipes.tags} @> ARRAY[${q.q.trim().toLowerCase()}]::text[]`,
            sql`exists (select 1 from jsonb_array_elements(${t.recipes.ingredients}) i where i->>'name' ilike ${term} or i->>'raw' ilike ${term})`,
            sql`${t.recipes.cuisineId} in (select id from ${t.cuisines} where name ilike ${term})`,
          )!,
        );
      }
      // Accept a slug ("middle-eastern") or a name in any case ("Middle Eastern").
      if (q.cuisine) conds.push(sql`${t.recipes.cuisineId} in (select id from ${t.cuisines} where slug = ${q.cuisine} or lower(name) = lower(${q.cuisine}))`);
      if (q.mealType) conds.push(eq(t.recipes.mealType, q.mealType));
      if (q.dietary?.length) conds.push(sql`${t.recipes.dietary} @> ARRAY[${sql.join(q.dietary.map((d) => sql`${d}`), sql`, `)}]::text[]`);
      if (q.maxTotalMin) conds.push(sql`coalesce(${t.recipes.prepMin},0) + coalesce(${t.recipes.cookMin},0) <= ${q.maxTotalMin}`);

      const candidates = await ctx.db
        .select({ id: t.recipes.id })
        .from(t.recipes)
        .where(and(...conds))
        .orderBy(desc(t.recipes.createdAt))
        .limit(500);
      let items = await summaries(ctx, candidates.map((c) => c.id), await ctx.getUserId(req));

      const preset = q.preset ? PRESETS[q.preset].weights : null;
      const weights: Weights | null =
        q.sort === "blend" || preset || q.wTaste != null || q.wEase != null || q.wCost != null
          ? (preset ?? { taste: q.wTaste ?? 0, ease: q.wEase ?? 0, cost: q.wCost ?? 0 })
          : null;
      const wantsThresholds = q.minTaste != null || q.minEase != null || q.maxPrice != null;

      // Cost price level per recipe is needed for blending: read the stored averages directly.
      const costRows = await ctx.db.select({ id: t.recipeScores.recipeId, level: t.recipeScores.score, n: t.recipeScores.ratingCount }).from(t.recipeScores).where(and(inArray(t.recipeScores.recipeId, items.map((i) => i.id)), eq(t.recipeScores.dimension, "cost")));
      const level = new Map(costRows.filter((c) => c.n > 0).map((c) => [c.id, c.level]));

      // Recipes nobody has scored yet on a ranked goal can't be placed, so they go after the
      // scored ones (newest first) instead of vanishing. A threshold filter still drops them.
      let unscored: typeof items = [];
      if (weights || wantsThresholds) {
        const w = weights ?? { taste: 1, ease: 0, cost: 0 };
        const blended = items.map((i) => ({
          ...i,
          overall: blend({ taste: i.taste.score, ease: i.ease.score, priceLevel: level.get(i.id) ?? null }, w, {
            minTaste: q.minTaste,
            minEase: q.minEase,
            maxPriceLevel: q.maxPrice,
          }),
        }));
        if (weights && !wantsThresholds) unscored = blended.filter((i) => i.overall === null);
        items = blended.filter((i) => i.overall !== null);
      }

      const num = (x: number | null, dir: 1 | -1) => (x ?? -1) * dir;
      // Ties go to the recipe more people have rated.
      const more = (a: RecipeSummary, b: RecipeSummary) => b.taste.ratingCount - a.taste.ratingCount;
      const low = new Set(q.low ?? []);
      if (weights && low.size) {
        // Low-first dimensions count as 10 minus their score. Overall is hidden
        // because a flipped blend isn't a quality score.
        const dims = (["taste", "ease", "cost"] as const).filter((d) => weights[d] > 0);
        const total = dims.reduce((n, d) => n + weights[d], 0);
        const key = new Map(
          items.map((i) => {
            const scores = { taste: i.taste.score, ease: i.ease.score, priceLevel: level.get(i.id) ?? null };
            const sum = dims.reduce((n, d) => {
              const v = blend(scores, { taste: 0, ease: 0, cost: 0, [d]: 1 })!;
              return n + weights[d] * (low.has(d) ? 10 - v : v);
            }, 0);
            return [i.id, sum / total];
          }),
        );
        items = items.map((i) => ({ ...i, overall: null })).sort((a, b) => key.get(b.id)! - key.get(a.id)! || more(a, b));
      } else if (weights) items.sort((a, b) => b.overall! - a.overall! || more(a, b));
      else if (q.sort === "taste") items.sort((a, b) => num(b.taste.score, 1) - num(a.taste.score, 1));
      else if (q.sort === "ease") items.sort((a, b) => num(b.ease.score, 1) - num(a.ease.score, 1));
      else if (q.sort === "cost") items.sort((a, b) => (level.get(a.id) ?? 99) - (level.get(b.id) ?? 99));
      items = [...items, ...unscored];

      const start = q.cursor ? Number(q.cursor) || 0 : 0;
      const page = items.slice(start, start + q.limit);
      return json({ items: page, nextCursor: start + q.limit < items.length ? String(start + q.limit) : null });
    }),

  detail: (req: Request, id: string) =>
    handle(async () => {
      const [row] = await ctx.db.select().from(t.recipes).where(eq(t.recipes.id, id));
      if (!row || row.status === "removed") throw new HttpError(404, "not_found", "Recipe not found");
      const userId = await ctx.getUserId(req);
      const [summary] = await summaries(ctx, [id], userId);
      let myRating = null;
      if (userId) {
        const [mine] = await ctx.db.select().from(t.userRatings).where(and(eq(t.userRatings.userId, userId), eq(t.userRatings.recipeId, id)));
        if (mine) {
          const rankings = await ctx.db.select().from(t.userRankings).where(and(eq(t.userRankings.userId, userId), eq(t.userRankings.recipeId, id)));
          const [vote] = await ctx.db.select().from(t.userCostVotes).where(and(eq(t.userCostVotes.userId, userId), eq(t.userCostVotes.recipeId, id)));
          myRating = {
            tasteBucket: mine.tasteBucket,
            taste: rankings.find((r) => r.dimension === "taste")?.score ?? 0,
            ease: rankings.find((r) => r.dimension === "ease")?.score ?? 0,
            cost: vote ? dollarSigns(vote.priceLevel) : "",
          };
        }
      }
      return json({
        ...summary!,
        description: row.description,
        servings: row.servings,
        prepMin: row.prepMin,
        cookMin: row.cookMin,
        ingredients: row.ingredients,
        steps: row.steps,
        tags: row.tags,
        sourceUrl: row.sourceUrl,
        photos: row.photos,
        stepPhotos: row.stepPhotos,
        attribution: row.sourceSite ? `Original recipe at ${row.sourceSite}` : null,
        myRating,
        canEdit: !!userId && (row.authorId === userId || row.importedBy === userId),
      });
    }),

  /** Authors edit their own recipes. For imports, the person who imported it can edit (PLAN.md 9). */
  update: (req: Request, id: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      const [row] = await ctx.db.select().from(t.recipes).where(eq(t.recipes.id, id));
      if (!row || row.status === "removed") throw new HttpError(404, "not_found", "Recipe not found");
      if (row.authorId !== userId && row.importedBy !== userId) throw new HttpError(403, "forbidden", "Only the author can edit this recipe");
      const edits = await body(req, RecipeInput.partial());
      const ingredients = edits.ingredients ?? row.ingredients;
      const steps = edits.steps ?? row.steps;
      const photos = row.sourceType === "original" ? (edits.photos ?? row.photos) : [];
      const stepPhotos = row.sourceType === "original" ? (edits.stepPhotos ?? row.stepPhotos).slice(0, steps.length) : [];
      await checkPhotos(ctx, userId, [...photos, ...stepPhotos], [...row.photos, ...row.stepPhotos.filter((x): x is string => !!x)]);
      const contentHash = exactHash(ingredients.map((i) => i.raw), steps);
      if (contentHash !== row.contentHash) {
        const [dupe] = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.contentHash, contentHash));
        if (dupe) return json({ error: { code: "duplicate", message: "This exact recipe already exists", existingRecipeId: dupe.id } }, 409);
      }
      await ctx.db
        .update(t.recipes)
        .set({
          title: edits.title ?? row.title,
          description: edits.description === undefined ? row.description : edits.description,
          mealType: edits.mealType === undefined ? row.mealType : edits.mealType,
          servings: edits.servings === undefined ? row.servings : edits.servings,
          prepMin: edits.prepMin === undefined ? row.prepMin : edits.prepMin,
          cookMin: edits.cookMin === undefined ? row.cookMin : edits.cookMin,
          tags: edits.tags ? edits.tags.map((x) => x.toLowerCase()) : row.tags,
          dietary: edits.dietary ?? row.dietary,
          ingredients, steps, contentHash, photos, stepPhotos,
        })
        .where(eq(t.recipes.id, id));
      return json({ id });
    }),

  create: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "recipeCreate", userId);
      const input = await body(req, RecipeInput);
      const stepPhotos = input.stepPhotos.slice(0, input.steps.length);
      await checkPhotos(ctx, userId, [...input.photos, ...stepPhotos]);
      const contentHash = exactHash(input.ingredients.map((i) => i.raw), input.steps);
      const [dupe] = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.contentHash, contentHash));
      if (dupe) {
        return json({ error: { code: "duplicate", message: "This exact recipe already exists", existingRecipeId: dupe.id } }, 409);
      }
      let cuisineId: number | null = null;
      if (input.cuisine) {
        const slug = input.cuisine.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-");
        await ctx.db.insert(t.cuisines).values({ name: input.cuisine.trim(), slug }).onConflictDoNothing();
        const [c] = await ctx.db.select({ id: t.cuisines.id }).from(t.cuisines).where(eq(t.cuisines.slug, slug));
        cuisineId = c?.id ?? null;
      }
      const [row] = await ctx.db
        .insert(t.recipes)
        .values({
          authorId: userId,
          sourceType: "original",
          title: input.title,
          description: input.description ?? null,
          cuisineId,
          mealType: input.mealType ?? null,
          servings: input.servings ?? null,
          prepMin: input.prepMin ?? null,
          cookMin: input.cookMin ?? null,
          ingredients: input.ingredients,
          steps: input.steps,
          tags: input.tags.map((x) => x.toLowerCase()),
          photos: input.photos,
          stepPhotos,
          dietary: input.dietary,
          contentHash,
        })
        .returning({ id: t.recipes.id });
      const recipeId = row!.id;

      const repo = drizzleRatingRepo(ctx.db);
      const deltas = onRecipePublished({
        recipe: { recipeId, authorId: userId, sourceType: "original" },
        daily: await repo.dailyUsage(userId),
        alreadyPaid: false,
      });
      await repo.appendLedger(deltas);
      return json({ id: recipeId }, 201);
    }),
});

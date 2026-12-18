import { RecipeInput, RecipeQuery, type RecipeSummary } from "@letmecook/contract";
import { PRESETS, blend, compareConfident, confidentScore, costInternalScore, dollarSigns, flipStats, NEW_UNTIL_RATINGS, onRecipePublished, type ScoreStats, type Weights } from "@letmecook/core";
import { exactHash } from "@letmecook/importer";
import { and, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { drizzleRatingRepo } from "../db/ratingRepo.js";
import * as t from "../db/schema.js";
import type { ApiContext } from "./context.js";
import { requireUser } from "./context.js";
import { HttpError, body, handle, json, query } from "./http.js";
import { checkPhotos } from "./photos.js";
import { cuisineIdFor, deriveTags } from "../db/autoTags.js";
import { rateLimit } from "./rateLimit.js";

interface ScoreRow { dimension: "taste" | "ease" | "cost"; score: number; ratingCount: number }

/**
 * A recipe shows its community score (the plain average of every cook's score) from its
 * first rating. Hiding it made rated recipes look unrated and dropped them from Search.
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
        isNew: Math.max(...sc.filter((s) => s.dimension !== "cost").map((s) => s.ratingCount), 0) < NEW_UNTIL_RATINGS,
      },
    ];
  });
}

type Dim = "taste" | "ease" | "cost";

/**
 * Per-recipe rating stats (count, average, spread) for the confidence sort, plus the
 * site-wide mean of each dimension. Cost is on the internal 0-10 scale (10 = cheapest).
 */
async function scoreStats(ctx: ApiContext, ids: string[]) {
  const byRecipe = new Map<string, ScoreStats>();
  const siteMean: Record<Dim, number> = { taste: 5, ease: 5, cost: 5 };
  if (!ids.length) return { byRecipe, siteMean };
  const [ranked, cost, rankedSite, costSite] = await Promise.all([
    ctx.db
      .select({ id: t.userRankings.recipeId, d: t.userRankings.dimension, n: sql<number>`count(*)::int`, mean: sql<number>`avg(${t.userRankings.score})::float8`, sd: sql<number | null>`stddev_samp(${t.userRankings.score})::float8` })
      .from(t.userRankings)
      .where(inArray(t.userRankings.recipeId, ids))
      .groupBy(t.userRankings.recipeId, t.userRankings.dimension),
    ctx.db
      .select({ id: t.userCostVotes.recipeId, n: sql<number>`count(*)::int`, mean: sql<number>`avg(${t.userCostVotes.priceLevel})::float8`, sd: sql<number | null>`stddev_samp(${t.userCostVotes.priceLevel})::float8` })
      .from(t.userCostVotes)
      .where(inArray(t.userCostVotes.recipeId, ids))
      .groupBy(t.userCostVotes.recipeId),
    ctx.db.select({ d: t.userRankings.dimension, mean: sql<number | null>`avg(${t.userRankings.score})::float8` }).from(t.userRankings).groupBy(t.userRankings.dimension),
    ctx.db.select({ mean: sql<number | null>`avg(${t.userCostVotes.priceLevel})::float8` }).from(t.userCostVotes),
  ]);
  for (const r of ranked) byRecipe.set(`${r.id}:${r.d}`, { n: r.n, mean: r.mean, sd: r.sd });
  for (const r of cost) byRecipe.set(`${r.id}:cost`, { n: r.n, mean: costInternalScore(r.mean), sd: r.sd == null ? null : r.sd * 2.5 });
  for (const r of rankedSite) if (r.mean != null) siteMean[r.d] = r.mean;
  if (costSite[0]?.mean != null) siteMean.cost = costInternalScore(costSite[0].mean);
  return { byRecipe, siteMean };
}

/** Most matching recipes Search will rank in one request. */
export const MAX_RANKED = 5000;

/** The plain averages cards show (taste, ease) and the average price level, per recipe. */
async function displayScores(ctx: ApiContext, ids: string[]) {
  const out = new Map<string, { taste: number | null; ease: number | null; priceLevel: number | null }>();
  if (!ids.length) return out;
  const rows = await ctx.db
    .select({ id: t.recipeScores.recipeId, d: t.recipeScores.dimension, score: t.recipeScores.score, n: t.recipeScores.ratingCount })
    .from(t.recipeScores)
    .where(inArray(t.recipeScores.recipeId, ids));
  for (const r of rows) {
    if (r.n <= 0) continue;
    const cur = out.get(r.id) ?? { taste: null, ease: null, priceLevel: null };
    if (r.d === "cost") cur.priceLevel = r.score;
    else cur[r.d] = r.score;
    out.set(r.id, cur);
  }
  return out;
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
            sql`${t.recipes.autoTags} @> ARRAY[${q.q.trim().toLowerCase().replace(/\s+/g, "-")}]::text[]`,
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

      const viewerId = await ctx.getUserId(req);
      const start = q.cursor ? Math.max(0, Number(q.cursor) || 0) : 0;

      const preset = q.preset ? PRESETS[q.preset].weights : null;
      const weights: Weights | null =
        q.sort === "blend" || preset || q.wTaste != null || q.wEase != null || q.wCost != null
          ? (preset ?? { taste: q.wTaste ?? 0, ease: q.wEase ?? 0, cost: q.wCost ?? 0 })
          : null;
      const wantsThresholds = q.minTaste != null || q.minEase != null || q.maxPrice != null;
      const sortDims: Weights | null = weights ?? (q.sort === "taste" || q.sort === "ease" || q.sort === "cost" ? { taste: 0, ease: 0, cost: 0, [q.sort]: 1 } : null);

      // Newest first needs no scores: page straight from SQL, so it works at any catalog size.
      if (!sortDims && !wantsThresholds) {
        const rows = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(and(...conds)).orderBy(desc(t.recipes.createdAt), desc(t.recipes.id)).limit(q.limit + 1).offset(start);
        const page = await summaries(ctx, rows.slice(0, q.limit).map((r) => r.id), viewerId);
        return json({ items: page, nextCursor: rows.length > q.limit ? String(start + q.limit) : null });
      }

      // Ranked goals: rank every matching recipe on numbers only (ids + score stats, no card
      // data), then build cards for just the requested page. MAX_RANKED caps the work per
      // request; past that many matches, move the sort into SQL on recipe_scores.
      const candidates = await ctx.db
        .select({ id: t.recipes.id })
        .from(t.recipes)
        .where(and(...conds))
        .orderBy(desc(t.recipes.createdAt), desc(t.recipes.id))
        .limit(MAX_RANKED);
      const ids = candidates.map((c) => c.id);
      const shown = await displayScores(ctx, ids);

      // Recipes nobody has scored yet on a ranked goal can't be placed, so they go after the
      // scored ones (newest first) instead of vanishing. A threshold filter still drops them.
      let ranked: { id: string; overall: number | null }[] = ids.map((id) => ({ id, overall: null }));
      let unscored: typeof ranked = [];
      if (weights || wantsThresholds) {
        const w = weights ?? { taste: 1, ease: 0, cost: 0 };
        const blended = ids.map((id) => {
          const s = shown.get(id);
          return {
            id,
            overall: blend({ taste: s?.taste ?? null, ease: s?.ease ?? null, priceLevel: s?.priceLevel ?? null }, w, {
              minTaste: q.minTaste,
              minEase: q.minEase,
              maxPriceLevel: q.maxPrice,
            }),
          };
        });
        if (weights && !wantsThresholds) unscored = blended.filter((i) => i.overall === null);
        ranked = blended.filter((i) => i.overall !== null);
      }

      // Order by a confidence-adjusted score (packages/core/src/scoring/confidence.ts):
      // cards show the plain average, but one cook's 10 ranks below a 9.0 from
      // many cooks. Low-first goals rank by the bound on 10 minus the score.
      // Ties go to the recipe more people have rated; unrated go last.
      if (sortDims) {
        const low = new Set(q.low ?? []);
        const stats = await scoreStats(ctx, ranked.map((i) => i.id));
        const dims = (["taste", "ease", "cost"] as const).filter((d) => sortDims[d] > 0);
        const total = dims.reduce((n, d) => n + sortDims[d], 0);
        const keyed = ranked.map((i) => {
          let sum = 0;
          let n = 0;
          let key: number | null = 0;
          for (const d of dims) {
            const raw = stats.byRecipe.get(`${i.id}:${d}`) ?? { n: 0, mean: 0, sd: null };
            const st = low.has(d) ? flipStats(raw) : raw;
            const site = low.has(d) ? 10 - stats.siteMean[d] : stats.siteMean[d];
            const b = confidentScore(st, site);
            if (b === null) key = null;
            else if (key !== null) sum += sortDims[d] * b;
            n += raw.n;
          }
          return { item: i, key: key === null ? null : sum / total, n };
        });
        keyed.sort((a, b) => compareConfident(a, b));
        // A flipped blend isn't a quality score, so Overall is hidden then.
        ranked = keyed.map((k) => (weights && low.size ? { ...k.item, overall: null } : k.item));
      }
      const ordered = [...ranked, ...unscored];

      const slice = ordered.slice(start, start + q.limit);
      const overall = new Map(slice.map((i) => [i.id, i.overall]));
      const page = (await summaries(ctx, slice.map((i) => i.id), viewerId)).map((s) => ({ ...s, overall: overall.get(s.id) ?? null }));
      return json({ items: page, nextCursor: start + q.limit < ordered.length ? String(start + q.limit) : null });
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
        // Author tags first, then derived ones. The editor sends these back; update strips the derived ones.
        tags: [...row.tags, ...row.autoTags.filter((x) => !row.tags.includes(x))],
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
      await rateLimit(ctx.db, "recipeUpdate", userId);
      const [row] = await ctx.db.select().from(t.recipes).where(eq(t.recipes.id, id));
      if (!row || row.status === "removed") throw new HttpError(404, "not_found", "Recipe not found");
      if (row.authorId !== userId && row.importedBy !== userId) throw new HttpError(403, "forbidden", "Only the author can edit this recipe");
      const edits = await body(req, RecipeInput.partial());
      const ingredients = edits.ingredients ?? row.ingredients;
      const steps = edits.steps ?? row.steps;
      const photos = row.sourceType === "original" ? (edits.photos ?? row.photos) : [];
      const stepPhotos = row.sourceType === "original" ? (edits.stepPhotos ?? row.stepPhotos).slice(0, steps.length) : [];
      await checkPhotos(ctx, userId, [...photos, ...stepPhotos], [...row.photos, ...row.stepPhotos.filter((x): x is string => !!x)]);
      // Tags the editor sends back include last save's derived ones; keep only the author's own.
      const derivedBefore = new Set(row.autoTags);
      const ownTags = edits.tags ? edits.tags.map((x) => x.toLowerCase()).filter((x) => !derivedBefore.has(x) || row.tags.includes(x)) : row.tags;
      const contentHash = exactHash(ingredients.map((i) => i.raw), steps);
      if (contentHash !== row.contentHash) {
        const [dupe] = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.contentHash, contentHash));
        if (dupe) return json({ error: { code: "duplicate", message: "This exact recipe already exists", existingRecipeId: dupe.id } }, 409);
      }
      const cuisineId = edits.cuisine === undefined ? row.cuisineId : await cuisineIdFor(ctx.db, edits.cuisine);
      const [cuisineRow] = cuisineId == null ? [] : await ctx.db.select({ name: t.cuisines.name }).from(t.cuisines).where(eq(t.cuisines.id, cuisineId));
      const next = {
        title: edits.title ?? row.title,
        description: edits.description === undefined ? row.description : edits.description,
        mealType: edits.mealType === undefined ? row.mealType : edits.mealType,
        prepMin: edits.prepMin === undefined ? row.prepMin : edits.prepMin,
        cookMin: edits.cookMin === undefined ? row.cookMin : edits.cookMin,
        dietary: edits.dietary ?? row.dietary,
      };
      const derived = deriveTags({ ...next, cuisine: cuisineRow?.name ?? null, ingredients, steps, tags: ownTags });
      await ctx.db
        .update(t.recipes)
        .set({
          title: edits.title ?? row.title,
          cuisineId,
          autoTags: derived.autoTags,
          description: edits.description === undefined ? row.description : edits.description,
          mealType: edits.mealType === undefined ? row.mealType : edits.mealType,
          servings: edits.servings === undefined ? row.servings : edits.servings,
          prepMin: edits.prepMin === undefined ? row.prepMin : edits.prepMin,
          cookMin: edits.cookMin === undefined ? row.cookMin : edits.cookMin,
          tags: ownTags,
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
      // Fill blank cuisine, meal type and diet labels from the recipe itself, so it shows up in filters.
      const derived = deriveTags({ ...input, tags: input.tags });
      const cuisineId = await cuisineIdFor(ctx.db, derived.cuisine);
      const [row] = await ctx.db
        .insert(t.recipes)
        .values({
          authorId: userId,
          sourceType: "original",
          title: input.title,
          description: input.description ?? null,
          cuisineId,
          mealType: derived.mealType,
          servings: input.servings ?? null,
          prepMin: input.prepMin ?? null,
          cookMin: input.cookMin ?? null,
          ingredients: input.ingredients,
          steps: input.steps,
          tags: input.tags.map((x) => x.toLowerCase()),
          autoTags: derived.autoTags,
          photos: input.photos,
          stepPhotos,
          dietary: derived.dietary,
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

import { ImportConfirm, ImportRequest, INPUT_LIMITS } from "@letmecook/contract";
import { canonicalUrl, exactHash, htmlToText, importFromUrl, isNearVerbatim, UnsafeUrlError, type ParsedRecipe } from "@letmecook/importer";
import { and, eq, ne } from "drizzle-orm";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { HttpError, body, handle, json } from "./http.js";
import { rateLimit, withinLimit } from "./rateLimit.js";
import { cuisineIdFor, deriveTags } from "../db/autoTags.js";

const DAILY_IMPORT_LIMIT = 20;

const cut = (s: string | null | undefined, n: number) => (s == null ? s ?? null : s.slice(0, n));

/** Imported pages can be huge; trim the draft to what a person could have typed (INPUT_LIMITS). */
export function capParsed(p: ParsedRecipe): ParsedRecipe {
  const L = INPUT_LIMITS;
  return {
    ...p,
    title: cut(p.title, 140)!,
    description: cut(p.description, 2000),
    cuisine: cut(p.cuisine, 60),
    servings: p.servings != null && p.servings > 0 && p.servings <= L.servings ? p.servings : null,
    prepMin: p.prepMin != null && p.prepMin >= 0 && p.prepMin <= L.minutes ? p.prepMin : null,
    cookMin: p.cookMin != null && p.cookMin >= 0 && p.cookMin <= L.minutes ? p.cookMin : null,
    ingredients: p.ingredients.slice(0, L.ingredients).map((i) => ({
      ...i,
      raw: cut(i.raw, L.ingredientText)!,
      name: cut(i.name, L.ingredientText)!,
      unit: cut(i.unit, 40),
      note: cut(i.note, L.ingredientText),
    })),
    steps: p.steps.slice(0, L.steps).map((x) => x.slice(0, L.stepText)),
  };
}

function toDraft(raw: ParsedRecipe) {
  const p = capParsed(raw);
  // Prefill guesses so the review screen shows them and the importer can correct them.
  const guess = deriveTags({ title: p.title, description: p.description, cuisine: p.cuisine, mealType: null, prepMin: p.prepMin, cookMin: p.cookMin, ingredients: p.ingredients, steps: p.steps });
  return {
    title: p.title,
    description: p.description,
    cuisine: guess.cuisine,
    mealType: guess.mealType as string | null,
    dietary: guess.dietary,
    servings: p.servings,
    prepMin: p.prepMin,
    cookMin: p.cookMin,
    ingredients: p.ingredients,
    steps: p.steps,
    tags: [] as string[],
  };
}

const view = (row: typeof t.imports.$inferSelect) => ({
  id: row.id,
  status: row.status === "confirmed" ? ("ready" as const) : row.status,
  lowConfidence: row.lowConfidence,
  draft: row.parsed ? (row.parsed as ReturnType<typeof toDraft>) : null,
  sourceUrl: row.url,
  existingRecipeId: row.existingRecipeId,
  error: row.error,
});

export const importHandlers = (ctx: ApiContext) => ({
  /** URL -> draft. Always previewed by the user before saving (PLAN.md 4.1 step 7). */
  create: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "importCreate", userId);
      const { url } = await body(req, ImportRequest);

      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const recent = await ctx.db.select({ at: t.imports.createdAt }).from(t.imports).where(eq(t.imports.userId, userId));
      if (recent.filter((r) => r.at >= since).length >= DAILY_IMPORT_LIMIT) {
        throw new HttpError(429, "rate_limited", "Daily import limit reached");
      }

      let canonical: string;
      try {
        canonical = canonicalUrl(url);
      } catch {
        throw new HttpError(400, "invalid_request", "Not a valid URL");
      }
      const host = new URL(canonical).hostname;
      const [blocked] = await ctx.db.select({ d: t.blockedDomains.domain }).from(t.blockedDomains).where(eq(t.blockedDomains.domain, host));
      if (blocked) {
        const [row] = await ctx.db
          .insert(t.imports)
          .values({ userId, url, status: "failed", error: "That site has asked not to be imported. You can type the recipe in yourself." })
          .returning();
        return json(view(row!));
      }
      const [existing] = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.canonicalUrl, canonical));
      if (existing) {
        const [row] = await ctx.db.insert(t.imports).values({ userId, url, status: "duplicate", existingRecipeId: existing.id }).returning();
        return json(view(row!));
      }

      try {
        const out = await importFromUrl(url, { fetchImpl: ctx.importer?.fetchImpl, resolve: ctx.importer?.resolve });
        let recipe: ParsedRecipe | null = out.ok ? out.recipe : null;
        if (!out.ok && ctx.importer?.extractRecipe && (await withinLimit(ctx.db, "llmGlobal", "site"))) {
          // No structured data: ask the LLM, and flag the result so the UI asks for review.
          recipe = await ctx.importer.extractRecipe(htmlToText(out.html), out.finalUrl).catch(() => null);
        }
        if (!recipe) {
          const [row] = await ctx.db
            .insert(t.imports)
            .values({ userId, url, status: "failed", error: "We couldn't find a structured recipe on that page. You can type it in instead." })
            .returning();
          return json(view(row!));
        }
        const draft = toDraft(recipe);
        const hash = exactHash(recipe.ingredients.map((i) => i.raw), recipe.steps);
        const [dupe] = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.contentHash, hash));
        const [row] = await ctx.db
          .insert(t.imports)
          .values({
            userId, url, parsed: draft, lowConfidence: recipe.lowConfidence,
            status: dupe ? "duplicate" : "ready", existingRecipeId: dupe?.id ?? null,
          })
          .returning();
        return json(view(row!));
      } catch (e) {
        const message = e instanceof UnsafeUrlError ? e.message : "We couldn't fetch that page.";
        const [row] = await ctx.db.insert(t.imports).values({ userId, url, status: "failed", error: message }).returning();
        return json(view(row!));
      }
    }),

  confirm: (req: Request, importId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "importConfirm", userId);
      const [imp] = await ctx.db.select().from(t.imports).where(and(eq(t.imports.id, importId), eq(t.imports.userId, userId)));
      if (!imp) throw new HttpError(404, "not_found", "Import not found");
      if (imp.status !== "ready" || !imp.parsed) throw new HttpError(409, "not_ready", "This import can't be saved");

      const { edits } = await body(req, ImportConfirm);
      const merged = { ...(imp.parsed as ReturnType<typeof toDraft>), ...(edits ?? {}) };
      if (merged.ingredients.length < 2 || merged.steps.length < 2) throw new HttpError(400, "invalid_request", "A recipe needs at least 2 ingredients and 2 steps");
      const steps =
        ctx.importer?.rewriteSteps && (await withinLimit(ctx.db, "llmGlobal", "site")) ? await ctx.importer.rewriteSteps(merged.steps) : merged.steps;

      const contentHash = exactHash(merged.ingredients.map((i) => i.raw), steps);
      const [dupe] = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.contentHash, contentHash));
      if (dupe) return json({ error: { code: "duplicate", message: "This exact recipe already exists", existingRecipeId: dupe.id } }, 409);
      // Someone else may have saved the same page since this draft was made.
      const [sameUrl] = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.canonicalUrl, canonicalUrl(imp.url)));
      if (sameUrl) return json({ error: { code: "duplicate", message: "This recipe was already imported", existingRecipeId: sameUrl.id } }, 409);

      // Near-verbatim copies are published but flagged for a human, never blocked.
      const others = await ctx.db.select({ steps: t.recipes.steps }).from(t.recipes).where(ne(t.recipes.status, "removed")).limit(2000);
      const flagged = others.some((o) => isNearVerbatim(steps, o.steps));

      // The draft already carries guesses the importer saw; fill anything still blank.
      const derived = deriveTags({ ...merged, steps, tags: merged.tags ?? [] });
      const cuisineId = await cuisineIdFor(ctx.db, derived.cuisine);
      const host = new URL(imp.url).hostname.replace(/^www\./, "");
      const [row] = await ctx.db
        .insert(t.recipes)
        .values({
          // Never credit the importer (PLAN.md 4.3): authorId stays null.
          authorId: null, importedBy: userId, sourceType: "imported",
          sourceUrl: imp.url, canonicalUrl: canonicalUrl(imp.url), sourceSite: host,
          title: merged.title, description: merged.description ?? null, cuisineId,
          mealType: derived.mealType, servings: merged.servings ?? null,
          prepMin: merged.prepMin ?? null, cookMin: merged.cookMin ?? null,
          ingredients: merged.ingredients, steps, tags: merged.tags ?? [], autoTags: derived.autoTags, dietary: merged.dietary ?? derived.dietary, contentHash, flaggedNearCopy: flagged,
        })
        .returning({ id: t.recipes.id });
      await ctx.db.update(t.imports).set({ status: "confirmed", existingRecipeId: row!.id }).where(eq(t.imports.id, importId));
      return json({ id: row!.id }, 201);
    }),
});

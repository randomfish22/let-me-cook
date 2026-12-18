import { RatingAnswerRequest, RatingStartRequest, RerankRequest, type RatingPrompt } from "@letmecook/contract";
import { inArray } from "drizzle-orm";
import { drizzleRatingRepo } from "../db/ratingRepo.js";
import * as t from "../db/schema.js";
import { answerRating, startRating, startRerank, type StepOut } from "../services/ratings.js";
import { requireUser, type ApiContext } from "./context.js";
import { body, handle, json } from "./http.js";
import { rateLimit } from "./rateLimit.js";
import { dollarSigns } from "@letmecook/core";

async function titles(ctx: ApiContext, ids: string[]) {
  const rows = ids.length ? await ctx.db.select({ id: t.recipes.id, title: t.recipes.title }).from(t.recipes).where(inArray(t.recipes.id, ids)) : [];
  return new Map(rows.map((r) => [r.id, r.title]));
}

/** Turn the core prompt into the contract's display-ready RatingStep. */
async function toStep(ctx: ApiContext, step: StepOut) {
  const p = step.prompt;
  let prompt: RatingPrompt;
  if (p.type === "compare") {
    const names = await titles(ctx, [p.recipeId, p.againstRecipeId]);
    prompt = {
      type: "compare",
      dimension: p.dimension,
      recipe: { id: p.recipeId, title: names.get(p.recipeId) ?? "" },
      against: { id: p.againstRecipeId, title: names.get(p.againstRecipeId) ?? "" },
      hint: p.hint,
      allowTie: true,
      allowSkip: true,
    };
  } else if (p.type === "complete") {
    prompt = {
      type: "complete",
      taste: step.summary?.taste ?? 0,
      ease: step.summary?.ease ?? null,
      cost: step.summary?.priceLevel != null ? dollarSigns(step.summary.priceLevel) : null,
      pointsEarned: step.summary?.pointsEarned ?? 0,
    };
  } else {
    prompt = p;
  }
  return { sessionId: step.sessionId, progress: step.progress, prompt };
}

export const ratingHandlers = (ctx: ApiContext) => ({
  start: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "ratingStart", userId);
      const { recipeId } = await body(req, RatingStartRequest);
      return json(await toStep(ctx, await startRating(drizzleRatingRepo(ctx.db), userId, recipeId)));
    }),

  answer: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "ratingAnswer", userId);
      const { sessionId, answer } = await body(req, RatingAnswerRequest);
      return json(await toStep(ctx, await answerRating(drizzleRatingRepo(ctx.db), userId, sessionId, answer)));
    }),

  rerank: (req: Request, recipeId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "rerank", userId);
      const { dimension } = await body(req, RerankRequest);
      return json(await toStep(ctx, await startRerank(drizzleRatingRepo(ctx.db), userId, recipeId, dimension)));
    }),
});


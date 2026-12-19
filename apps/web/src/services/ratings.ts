import {
  DEFAULT_POINTS_CONFIG,
  onRatingCompleted,
  onTasteBucketChanged,
  rating,
  scoreList,
  type DailyUsage,
  type LedgerDelta,
  type RankedDimension,
  type RankedList,
  type RecipeInfo,
  type TasteBucket,
} from "@letmecook/core";

/**
 * Rating service: glue between the pure core state machine and storage.
 * Storage is behind a Repo interface so the logic is tested without a database;
 * the Drizzle implementation lives next to the route handlers.
 */

export interface RatingResultRow {
  userId: string;
  recipeId: string;
  tasteBucket: TasteBucket | null;
  lists: Partial<Record<RankedDimension, RankedList>>;
  priceLevel: number | null;
  mode: "rate" | "rerank";
  /** The session being finished. Commit consumes it in the same transaction, so it can only finish once. */
  sessionId?: string;
}

export interface RatingRepo {
  loadList(userId: string, dimension: RankedDimension): Promise<RankedList>;
  recipeInfo(recipeId: string): Promise<RecipeInfo | null>;
  saveSession(userId: string, session: rating.RatingSession, sessionId?: string): Promise<string>;
  loadSession(userId: string, sessionId: string): Promise<rating.RatingSession | null>;
  deleteSession(sessionId: string): Promise<void>;
  /** Persists lists, cost vote, and the user_ratings row in one transaction. Returns previous taste bucket if any. */
  /** `affected` lists every recipe whose score from this cook changed (the rated one plus any that shifted). */
  commit(row: RatingResultRow): Promise<{ ratingId: string; previousTasteBucket: TasteBucket | null; firstCompletion: boolean; affected?: string[] }>;
  dailyUsage(userId: string): Promise<DailyUsage>;
  appendLedger(deltas: LedgerDelta[]): Promise<void>;
  /** Enqueue recompute of recipe_scores (debounced background job). */
  enqueueRecompute(recipeId: string): Promise<void>;
}

export class NotFoundError extends Error {}

export interface StepOut {
  sessionId: string;
  prompt: rating.Prompt;
  progress: { done: number; total: number };
  /** Only on completion. */
  summary?: { taste: number | null; ease: number | null; priceLevel: number | null; pointsEarned: number };
}

export async function startRating(repo: RatingRepo, userId: string, recipeId: string): Promise<StepOut> {
  if (!(await repo.recipeInfo(recipeId))) throw new NotFoundError("Recipe not found");
  const [tasteList, easeList] = await Promise.all([repo.loadList(userId, "taste"), repo.loadList(userId, "ease")]);
  const session = rating.startRating({ recipeId, tasteList, easeList });
  const sessionId = await repo.saveSession(userId, session);
  return view(sessionId, session);
}

export async function startRerank(repo: RatingRepo, userId: string, recipeId: string, dimension?: RankedDimension): Promise<StepOut> {
  let session: rating.RatingSession;
  if (dimension) {
    session = rating.startRerank({ recipeId, dimension, list: await repo.loadList(userId, dimension) });
  } else {
    const [tasteList, easeList] = await Promise.all([repo.loadList(userId, "taste"), repo.loadList(userId, "ease")]);
    session = rating.startFullRerank({ recipeId, tasteList, easeList });
  }
  return view(await repo.saveSession(userId, session), session);
}

export async function answerRating(repo: RatingRepo, userId: string, sessionId: string, ans: rating.Answer): Promise<StepOut> {
  const session = await repo.loadSession(userId, sessionId);
  if (!session) throw new NotFoundError("Rating session not found or expired");
  const next = rating.answer(session, ans);
  if (!rating.isComplete(next)) {
    await repo.saveSession(userId, next, sessionId);
    return view(sessionId, next);
  }
  const done = rating.result(next);
  const recipe = (await repo.recipeInfo(done.recipeId))!;
  const committed = await repo.commit({
    userId,
    recipeId: done.recipeId,
    tasteBucket: done.tasteBucket,
    lists: done.lists,
    priceLevel: done.priceLevel,
    mode: next.mode,
    sessionId,
  });

  let deltas: LedgerDelta[] = [];
  if (next.mode === "rate" && done.tasteBucket) {
    deltas = onRatingCompleted(
      {
        raterId: userId,
        recipe,
        tasteBucket: done.tasteBucket,
        ratingId: committed.ratingId,
        alreadyPaid: !committed.firstCompletion,
        daily: await repo.dailyUsage(userId),
      },
      DEFAULT_POINTS_CONFIG,
    );
  } else if (next.mode === "rerank" && done.tasteBucket && committed.previousTasteBucket) {
    deltas = onTasteBucketChanged({
      raterId: userId,
      recipe,
      from: committed.previousTasteBucket,
      to: done.tasteBucket,
      ratingId: committed.ratingId,
    });
  }
  if (deltas.length) await repo.appendLedger(deltas);
  for (const id of new Set([done.recipeId, ...(committed.affected ?? [])])) await repo.enqueueRecompute(id);
  await repo.deleteSession(sessionId);

  const out = view(sessionId, next);
  const scoreOf = (d: RankedDimension) => {
    const list = done.lists[d];
    return list ? (scoreList(d, list).find((e) => e.recipeId === done.recipeId)?.score ?? null) : null;
  };
  out.summary = {
    taste: scoreOf("taste"),
    ease: scoreOf("ease"),
    priceLevel: done.priceLevel,
    pointsEarned: deltas.filter((d) => d.userId === userId).reduce((s, d) => s + d.delta, 0),
  };
  return out;
}

function view(sessionId: string, session: rating.RatingSession): StepOut {
  return { sessionId, prompt: rating.currentPrompt(session), progress: rating.progress(session) };
}

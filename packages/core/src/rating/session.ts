import { BUCKET_LABELS, bucketsFor, isBucketFor } from "../ranking/buckets.js";
import { COST_HINT, PRICE_LABELS, PRICE_LEVELS, isPriceLevel, type PriceLevel } from "../ranking/cost.js";
import {
  answerComparison,
  startInsertion,
  type ComparisonAnswer,
  type ComparisonRecord,
  type InsertionState,
} from "../ranking/insertion.js";
import { contains, removeRecipe } from "../ranking/list.js";
import type { Bucket, RankedDimension, RankedList, TasteBucket } from "../ranking/types.js";

/**
 * The full rating flow as a pure, serializable state machine (PLAN.md 2.1, 7).
 * The server stores RatingSession between requests; the UI only renders the
 * Prompt and sends back an Answer.
 *
 * Order: taste bucket -> taste comparisons -> ease bucket -> ease comparisons -> cost -> complete.
 * A rerank session runs only one dimension.
 */

export const COMPARE_HINTS: Record<RankedDimension, string> = {
  taste: "Purely which tasted better.",
  ease: "Which was easier? Consider technique, special tools, total time, and hands-on attention.",
};

export const BUCKET_QUESTIONS: Record<RankedDimension, string> = {
  taste: "How did it taste?",
  ease: "How easy was it to make?",
};

type Phase =
  | { kind: "bucket"; dimension: RankedDimension }
  | { kind: "compare"; dimension: RankedDimension; insertion: InsertionState }
  | { kind: "cost" }
  | { kind: "complete" };

export interface RatingSession {
  mode: "rate" | "rerank";
  recipeId: string;
  /** Dimensions still to run, in order. */
  queue: RankedDimension[];
  phase: Phase;
  lists: Partial<Record<RankedDimension, RankedList>>;
  buckets: Partial<Record<RankedDimension, Bucket>>;
  comparisons: Partial<Record<RankedDimension, ComparisonRecord[]>>;
  priceLevel: PriceLevel | null;
  /** Rerank sessions skip the cost step. */
  askCost: boolean;
}

export type Prompt =
  | {
      type: "bucket";
      dimension: RankedDimension;
      question: string;
      options: { value: Bucket; label: string }[];
    }
  | {
      type: "compare";
      dimension: RankedDimension;
      recipeId: string;
      againstRecipeId: string;
      hint: string;
      allowTie: true;
      allowSkip: true;
    }
  | {
      type: "cost";
      hint: string;
      options: { value: PriceLevel; label: string; display: string }[];
    }
  | { type: "complete" };

export type Answer =
  | { type: "bucket"; bucket: string }
  | { type: "compare"; answer: ComparisonAnswer }
  | { type: "cost"; level: number };

export interface RatingResult {
  recipeId: string;
  /** New lists for every dimension this session touched. */
  lists: Partial<Record<RankedDimension, RankedList>>;
  buckets: Partial<Record<RankedDimension, Bucket>>;
  comparisons: Partial<Record<RankedDimension, ComparisonRecord[]>>;
  /** Null for rerank sessions. */
  priceLevel: PriceLevel | null;
  /** Taste bucket, used for author points (PLAN.md 6.2). Null if taste was not part of the session. */
  tasteBucket: TasteBucket | null;
}

export class RatingError extends Error {}

export function startRating(input: {
  recipeId: string;
  tasteList: RankedList;
  easeList: RankedList;
}): RatingSession {
  const { recipeId, tasteList, easeList } = input;
  if (contains(tasteList, recipeId) || contains(easeList, recipeId)) {
    throw new RatingError("Recipe is already rated; use rerank instead");
  }
  return {
    mode: "rate",
    recipeId,
    queue: ["ease"],
    phase: { kind: "bucket", dimension: "taste" },
    lists: { taste: tasteList, ease: easeList },
    buckets: {},
    comparisons: {},
    priceLevel: null,
    askCost: true,
  };
}

/** "Re-rank this recipe": remove it from one list and run that dimension again (PLAN.md 2.4). */
export function startRerank(input: {
  recipeId: string;
  dimension: RankedDimension;
  list: RankedList;
}): RatingSession {
  const { recipeId, dimension, list } = input;
  if (!contains(list, recipeId)) throw new RatingError("Recipe is not in this list yet; rate it first");
  return {
    mode: "rerank",
    recipeId,
    queue: [],
    phase: { kind: "bucket", dimension },
    lists: { [dimension]: removeRecipe(list, recipeId) },
    buckets: {},
    comparisons: {},
    priceLevel: null,
    askCost: false,
  };
}

/**
 * Re-rank the whole rating: remove the recipe from both lists and run taste,
 * ease and cost again. Earns no new points (mode "rerank").
 */
export function startFullRerank(input: {
  recipeId: string;
  tasteList: RankedList;
  easeList: RankedList;
}): RatingSession {
  const { recipeId, tasteList, easeList } = input;
  if (!contains(tasteList, recipeId) && !contains(easeList, recipeId)) {
    throw new RatingError("Recipe is not rated yet; rate it first");
  }
  return {
    mode: "rerank",
    recipeId,
    queue: ["ease"],
    phase: { kind: "bucket", dimension: "taste" },
    lists: { taste: removeRecipe(tasteList, recipeId), ease: removeRecipe(easeList, recipeId) },
    buckets: {},
    comparisons: {},
    priceLevel: null,
    askCost: true,
  };
}

export function currentPrompt(session: RatingSession): Prompt {
  const { phase } = session;
  switch (phase.kind) {
    case "bucket":
      return {
        type: "bucket",
        dimension: phase.dimension,
        question: BUCKET_QUESTIONS[phase.dimension],
        options: bucketsFor(phase.dimension).map((b) => ({ value: b, label: BUCKET_LABELS[b] })),
      };
    case "compare":
      return {
        type: "compare",
        dimension: phase.dimension,
        recipeId: session.recipeId,
        againstRecipeId: phase.insertion.pending!.againstRecipeId,
        hint: COMPARE_HINTS[phase.dimension],
        allowTie: true,
        allowSkip: true,
      };
    case "cost":
      return {
        type: "cost",
        hint: COST_HINT,
        options: PRICE_LEVELS.map((l) => ({ value: l, label: PRICE_LABELS[l], display: "$".repeat(l) })),
      };
    case "complete":
      return { type: "complete" };
  }
}

export function answer(session: RatingSession, ans: Answer): RatingSession {
  const { phase } = session;
  switch (phase.kind) {
    case "bucket": {
      if (ans.type !== "bucket") throw new RatingError(`Expected a bucket answer, got ${ans.type}`);
      if (!isBucketFor(phase.dimension, ans.bucket)) {
        throw new RatingError(`"${ans.bucket}" is not a ${phase.dimension} bucket`);
      }
      const insertion = startInsertion(phase.dimension, session.lists[phase.dimension]!, session.recipeId, ans.bucket);
      const next = { ...session, buckets: { ...session.buckets, [phase.dimension]: ans.bucket } };
      return settle(next, phase.dimension, insertion);
    }
    case "compare": {
      if (ans.type !== "compare") throw new RatingError(`Expected a compare answer, got ${ans.type}`);
      return settle(session, phase.dimension, answerComparison(phase.insertion, ans.answer));
    }
    case "cost": {
      if (ans.type !== "cost") throw new RatingError(`Expected a cost answer, got ${ans.type}`);
      if (!isPriceLevel(ans.level)) throw new RatingError("Price level must be a whole number from 1 to 5");
      return { ...session, priceLevel: ans.level, phase: { kind: "complete" } };
    }
    case "complete":
      throw new RatingError("Rating is already complete");
  }
}

/** Either keep comparing, or store the finished list and move to the next phase. */
function settle(session: RatingSession, dimension: RankedDimension, insertion: InsertionState): RatingSession {
  if (!insertion.result) return { ...session, phase: { kind: "compare", dimension, insertion } };
  const done: RatingSession = {
    ...session,
    lists: { ...session.lists, [dimension]: insertion.result },
    comparisons: { ...session.comparisons, [dimension]: insertion.comparisons },
  };
  const [nextDim, ...rest] = done.queue;
  if (nextDim) return { ...done, queue: rest, phase: { kind: "bucket", dimension: nextDim } };
  return { ...done, phase: done.askCost ? { kind: "cost" } : { kind: "complete" } };
}

export function isComplete(session: RatingSession): boolean {
  return session.phase.kind === "complete";
}

/**
 * The completed result. Throws if the session is not complete: a rating only
 * counts once all its answers are in (PLAN.md 2.1 completion rule).
 */
export function result(session: RatingSession): RatingResult {
  if (!isComplete(session)) throw new RatingError("Rating is not complete");
  const taste = session.buckets.taste;
  return {
    recipeId: session.recipeId,
    lists: session.lists,
    buckets: session.buckets,
    comparisons: session.comparisons,
    priceLevel: session.priceLevel,
    tasteBucket: taste ? (taste as TasteBucket) : null,
  };
}

/** Progress for a UI progress bar: which of the three criteria are done. */
export function progress(session: RatingSession): { done: number; total: number } {
  const total = session.askCost ? 3 : 1;
  const ranked = Object.keys(session.comparisons).length;
  return { done: ranked + (session.priceLevel !== null ? 1 : 0), total };
}

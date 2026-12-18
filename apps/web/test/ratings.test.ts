import { describe, expect, it } from "vitest";
import type { LedgerDelta, RankedDimension, RankedList, RecipeInfo, rating } from "@letmecook/core";
import { answerRating, startRating, startRerank, NotFoundError, type RatingRepo } from "../src/services/ratings.js";

function memoryRepo(recipes: Record<string, RecipeInfo>) {
  const lists = new Map<string, RankedList>();
  const sessions = new Map<string, rating.RatingSession>();
  const rated = new Set<string>();
  const ledger: LedgerDelta[] = [];
  let n = 0;
  const repo: RatingRepo = {
    loadList: async (u, d) => lists.get(`${u}:${d}`) ?? [],
    recipeInfo: async (id) => recipes[id] ?? null,
    saveSession: async (_u, s, id) => {
      const key = id ?? `s${++n}`;
      sessions.set(key, JSON.parse(JSON.stringify(s)));
      return key;
    },
    loadSession: async (_u, id) => sessions.get(id) ?? null,
    deleteSession: async (id) => void sessions.delete(id),
    commit: async (row) => {
      for (const [d, l] of Object.entries(row.lists)) lists.set(`${row.userId}:${d as RankedDimension}`, l!);
      const key = `${row.userId}:${row.recipeId}`;
      const first = !rated.has(key);
      rated.add(key);
      return { ratingId: `rt-${key}`, previousTasteBucket: null, firstCompletion: first };
    },
    dailyUsage: async () => ({ publishOriginal: 0, completeRating: 0 }),
    appendLedger: async (d) => void ledger.push(...d),
    enqueueRecompute: async () => {},
  };
  return { repo, ledger, lists };
}

const recipes: Record<string, RecipeInfo> = {
  r1: { recipeId: "r1", authorId: "author", sourceType: "original" },
};

describe("rating service", () => {
  it("runs a full rating, saves lists and pays points", async () => {
    const { repo, ledger, lists } = memoryRepo(recipes);
    let step = await startRating(repo, "u1", "r1");
    step = await answerRating(repo, "u1", step.sessionId, { type: "bucket", bucket: "loved" });
    step = await answerRating(repo, "u1", step.sessionId, { type: "bucket", bucket: "easy" });
    expect(step.prompt.type).toBe("cost");
    expect(ledger).toHaveLength(0); // nothing is paid before completion
    step = await answerRating(repo, "u1", step.sessionId, { type: "cost", level: 2 });
    expect(step.prompt.type).toBe("complete");
    expect(step.summary).toEqual({ taste: 10, ease: 10, priceLevel: 2, pointsEarned: 1 });
    expect(ledger.map((d) => [d.userId, d.delta])).toEqual([["author", 15], ["u1", 1]]);
    expect(lists.get("u1:taste")).toHaveLength(1);
  });

  it("is not paid twice and sessions are single-use", async () => {
    const { repo, ledger } = memoryRepo(recipes);
    let s = await startRating(repo, "u1", "r1");
    const id = s.sessionId;
    s = await answerRating(repo, "u1", id, { type: "bucket", bucket: "fine" });
    s = await answerRating(repo, "u1", id, { type: "bucket", bucket: "hard" });
    await answerRating(repo, "u1", id, { type: "cost", level: 1 });
    await expect(answerRating(repo, "u1", id, { type: "cost", level: 1 })).rejects.toBeInstanceOf(NotFoundError);
    expect(ledger).toHaveLength(2);
  });

  it("full rerank runs taste, ease and cost again without paying new points", async () => {
    const { repo, ledger, lists } = memoryRepo(recipes);
    let s = await startRating(repo, "u1", "r1");
    s = await answerRating(repo, "u1", s.sessionId, { type: "bucket", bucket: "loved" });
    s = await answerRating(repo, "u1", s.sessionId, { type: "bucket", bucket: "easy" });
    await answerRating(repo, "u1", s.sessionId, { type: "cost", level: 2 });
    const paid = ledger.length;
    s = await startRerank(repo, "u1", "r1");
    expect(s.prompt.type).toBe("bucket");
    s = await answerRating(repo, "u1", s.sessionId, { type: "bucket", bucket: "fine" });
    s = await answerRating(repo, "u1", s.sessionId, { type: "bucket", bucket: "hard" });
    expect(s.prompt.type).toBe("cost");
    s = await answerRating(repo, "u1", s.sessionId, { type: "cost", level: 4 });
    expect(s.prompt.type).toBe("complete");
    expect(ledger).toHaveLength(paid);
    expect(lists.get("u1:taste")).toEqual([{ bucket: "fine", recipeIds: ["r1"] }]);
    expect(lists.get("u1:ease")).toEqual([{ bucket: "hard", recipeIds: ["r1"] }]);
  });

  it("404s for unknown recipes", async () => {
    const { repo } = memoryRepo(recipes);
    await expect(startRating(repo, "u1", "nope")).rejects.toBeInstanceOf(NotFoundError);
  });
});

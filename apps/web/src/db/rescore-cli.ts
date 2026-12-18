import { getDb } from "./client.js";
import { recomputeRecipeScores } from "./ratingRepo.js";
import * as t from "./schema.js";

/**
 * Recompute every recipe's community scores from the cooks' current rankings.
 * Run once after 2026-12-18: before then, rating or withdrawing only rescored the
 * recipe being rated, so recipes whose place in a cook's list shifted kept old scores.
 */
const db = getDb();
db.select({ id: t.recipes.id })
  .from(t.recipes)
  .then(async (rows) => {
    for (const r of rows) await recomputeRecipeScores(db, r.id);
    console.log(`Rescored ${rows.length} recipes.`);
    process.exit(0);
  });

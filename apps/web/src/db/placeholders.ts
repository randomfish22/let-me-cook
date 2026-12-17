import { eq, inArray, like, or, sql } from "drizzle-orm";
import { recomputeRecipeScores } from "./ratingRepo.js";
import * as t from "./schema.js";
import type { Db } from "./types.js";

/**
 * Seed data is marked by the example.test domain: placeholder cooks have
 * @example.test emails, and placeholder imports come from example.test.
 */
export const PLACEHOLDER_DOMAIN = "example.test";

/**
 * Removes the seeded placeholder cooks and recipes, and everything they left
 * behind (ratings, follows, list items). Real recipes and real people stay,
 * and scores on real recipes are recomputed without the placeholder ratings.
 * Local data tool only: the app itself never deletes recipes.
 */
export async function clearPlaceholders(db: Db) {
  const fakeUsers = await db.select({ id: t.users.id }).from(t.users).where(like(t.users.email, `%@${PLACEHOLDER_DOMAIN}`));
  const userIds = fakeUsers.map((u) => u.id);
  const fakeRecipes = await db
    .select({ id: t.recipes.id })
    .from(t.recipes)
    .where(
      or(
        eq(t.recipes.sourceSite, PLACEHOLDER_DOMAIN),
        userIds.length ? inArray(t.recipes.authorId, userIds) : sql`false`,
      ),
    );
  const recipeIds = fakeRecipes.map((r) => r.id);

  // Real recipes that placeholder cooks rated need fresh scores afterwards.
  const touched = userIds.length
    ? await db.selectDistinct({ id: t.userRatings.recipeId }).from(t.userRatings).where(inArray(t.userRatings.userId, userIds))
    : [];

  if (recipeIds.length) {
    await db.update(t.imports).set({ existingRecipeId: null }).where(inArray(t.imports.existingRecipeId, recipeIds));
    await db.delete(t.recipes).where(inArray(t.recipes.id, recipeIds));
  }
  if (userIds.length) await db.delete(t.users).where(inArray(t.users.id, userIds));

  const gone = new Set(recipeIds);
  const rescored = touched.map((r) => r.id).filter((id) => !gone.has(id));
  for (const id of rescored) await recomputeRecipeScores(db, id);
  return { users: userIds.length, recipes: recipeIds.length, rescored: rescored.length };
}

import { eq } from "drizzle-orm";
import { cuisineIdFor, deriveTags } from "./autoTags.js";
import * as t from "./schema.js";
import type { Db } from "./types.js";

/**
 * Backfill auto-tags for recipes saved before auto-tagging existed. Always refreshes the derived
 * search tags; fills cuisine and meal type only when blank, and diet labels only when the recipe
 * has none. Never overwrites what an author chose. Returns how many recipes changed.
 */
export async function backfillAutoTags(db: Db): Promise<number> {
  const rows = await db
    .select({ r: t.recipes, cuisine: t.cuisines.name })
    .from(t.recipes)
    .leftJoin(t.cuisines, eq(t.cuisines.id, t.recipes.cuisineId));
  let changed = 0;
  for (const { r, cuisine } of rows) {
    const d = deriveTags({ ...r, cuisine, tags: r.tags });
    const patch: Partial<typeof t.recipes.$inferInsert> = {};
    if (d.autoTags.join() !== r.autoTags.join()) patch.autoTags = d.autoTags;
    if (!r.cuisineId && d.cuisine) patch.cuisineId = await cuisineIdFor(db, d.cuisine);
    if (!r.mealType && d.mealType) patch.mealType = d.mealType;
    if (!r.dietary.length && d.dietary.length) patch.dietary = d.dietary;
    if (Object.keys(patch).length) {
      await db.update(t.recipes).set(patch).where(eq(t.recipes.id, r.id));
      changed++;
    }
  }
  return changed;
}

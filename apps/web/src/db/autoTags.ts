import { Dietary } from "@letmecook/contract";
import { autoTag, type TagInput } from "@letmecook/core";
import { eq } from "drizzle-orm";
import * as t from "./schema.js";
import type { Db } from "./types.js";

type DietaryLabel = ReturnType<typeof Dietary.parse>;

/**
 * Auto-tagging for a recipe being saved.
 * - autoTags: search tags derived from the content, minus the author's own tags. Recomputed on every save.
 * - cuisine / mealType / dietary: the author's values, with blanks filled by confident guesses.
 *   Callers use these only when a recipe is first created or imported; on edit the author's
 *   choices stand, so unticking a wrong guess sticks.
 */
export function deriveTags(input: TagInput) {
  const out = autoTag(input);
  const own = new Set((input.tags ?? []).map((x) => x.toLowerCase()));
  return {
    autoTags: out.tags.filter((x) => !own.has(x)),
    cuisine: out.cuisine,
    mealType: out.mealType,
    dietary: out.dietary.filter((d): d is DietaryLabel => Dietary.safeParse(d).success),
  };
}

/** Find or create a cuisine by name; null for a blank name. */
export async function cuisineIdFor(db: Db, name: string | null | undefined): Promise<number | null> {
  const clean = name?.trim();
  if (!clean) return null;
  const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!slug) return null;
  await db.insert(t.cuisines).values({ name: clean, slug }).onConflictDoNothing();
  const [c] = await db.select({ id: t.cuisines.id }).from(t.cuisines).where(eq(t.cuisines.slug, slug));
  return c?.id ?? null;
}

import { and, eq } from "drizzle-orm";
import * as t from "./schema.js";
import type { Db } from "./types.js";

type Tx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

export const BUILT_IN_LISTS = [
  { kind: "want_to_cook" as const, name: "Want to cook" },
  { kind: "cooked" as const, name: "Cooked" },
];

/** Every user gets the two built-in lists on first use (PLAN.md 5.1). Returns their ids by kind. */
export async function ensureBuiltInLists(db: Tx, userId: string): Promise<Record<"want_to_cook" | "cooked", string>> {
  const have = await db.select({ id: t.userLists.id, kind: t.userLists.kind }).from(t.userLists).where(eq(t.userLists.userId, userId));
  const ids: Partial<Record<string, string>> = {};
  for (const h of have) if (h.kind !== "custom") ids[h.kind] ??= h.id;
  for (const d of BUILT_IN_LISTS) {
    if (!ids[d.kind]) {
      const [row] = await db.insert(t.userLists).values({ userId, name: d.name, kind: d.kind }).returning({ id: t.userLists.id });
      ids[d.kind] = row!.id;
    }
  }
  return ids as Record<"want_to_cook" | "cooked", string>;
}

/** A finished rating means you cooked it: add it to Cooked and take it off Want to cook. */
export async function markCooked(db: Tx, userId: string, recipeId: string) {
  const ids = await ensureBuiltInLists(db, userId);
  await db.insert(t.listItems).values({ listId: ids.cooked, recipeId }).onConflictDoNothing();
  await db.delete(t.listItems).where(and(eq(t.listItems.listId, ids.want_to_cook), eq(t.listItems.recipeId, recipeId)));
}

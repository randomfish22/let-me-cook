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
  let privacy: "public" | "followers" | "private" | undefined;
  for (const h of have) if (h.kind !== "custom") ids[h.kind] ??= h.id;
  for (const d of BUILT_IN_LISTS) {
    if (!ids[d.kind]) {
      // Cooked is the same list your public profile shows, so it follows your list privacy.
      if (d.kind === "cooked" && !privacy) {
        const [u] = await db.select({ p: t.users.listPrivacy }).from(t.users).where(eq(t.users.id, userId));
        privacy = u?.p ?? "public";
      }
      const [row] = await db
        .insert(t.userLists)
        .values({ userId, name: d.name, kind: d.kind, ...(d.kind === "cooked" ? { privacy } : {}) })
        .onConflictDoNothing()
        .returning({ id: t.userLists.id });
      if (row) ids[d.kind] = row.id;
      else {
        // Another request created it first: use that one.
        const [other] = await db.select({ id: t.userLists.id }).from(t.userLists).where(and(eq(t.userLists.userId, userId), eq(t.userLists.kind, d.kind)));
        ids[d.kind] = other!.id;
      }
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

/** Withdrawing a rating takes the recipe back off Cooked. */
export async function unmarkCooked(db: Tx, userId: string, recipeId: string) {
  const lists = await db.select({ id: t.userLists.id }).from(t.userLists).where(and(eq(t.userLists.userId, userId), eq(t.userLists.kind, "cooked")));
  for (const l of lists) await db.delete(t.listItems).where(and(eq(t.listItems.listId, l.id), eq(t.listItems.recipeId, recipeId)));
}

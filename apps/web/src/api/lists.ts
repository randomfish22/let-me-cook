import { ListCreate } from "@letmecook/contract";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { HttpError, body, handle, json } from "./http.js";
import { summaries } from "./recipes.js";

const ItemBody = z.object({ recipeId: z.string().uuid() });
const KINDS = [
  { kind: "want_to_cook" as const, name: "Want to cook" },
  { kind: "cooked" as const, name: "Cooked" },
];

/** Every user gets the two built-in lists on first use (PLAN.md 5.1). */
async function ensureDefaults(ctx: ApiContext, userId: string) {
  const have = await ctx.db.select({ kind: t.userLists.kind }).from(t.userLists).where(eq(t.userLists.userId, userId));
  for (const d of KINDS) {
    if (!have.some((h) => h.kind === d.kind)) await ctx.db.insert(t.userLists).values({ userId, name: d.name, kind: d.kind });
  }
}

async function ownList(ctx: ApiContext, userId: string, listId: string) {
  const [l] = await ctx.db.select().from(t.userLists).where(and(eq(t.userLists.id, listId), eq(t.userLists.userId, userId)));
  if (!l) throw new HttpError(404, "not_found", "List not found");
  return l;
}

export const listHandlers = (ctx: ApiContext) => ({
  index: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await ensureDefaults(ctx, userId);
      const rows = await ctx.db
        .select({ id: t.userLists.id, name: t.userLists.name, kind: t.userLists.kind, privacy: t.userLists.privacy, count: sql<number>`(select count(*)::int from ${t.listItems} where ${t.listItems.listId} = ${t.userLists.id})` })
        .from(t.userLists)
        .where(eq(t.userLists.userId, userId))
        .orderBy(t.userLists.createdAt);
      return json({ items: rows, nextCursor: null });
    }),

  create: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      const input = await body(req, ListCreate);
      const [row] = await ctx.db.insert(t.userLists).values({ userId, name: input.name, privacy: input.privacy, kind: "custom" }).returning();
      return json({ id: row!.id, name: row!.name, kind: row!.kind, privacy: row!.privacy, count: 0 }, 201);
    }),

  show: (req: Request, listId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await ownList(ctx, userId, listId);
      const items = await ctx.db.select({ id: t.listItems.recipeId }).from(t.listItems).where(eq(t.listItems.listId, listId)).orderBy(sql`${t.listItems.addedAt} desc`);
      return json({ items: await summaries(ctx, items.map((i) => i.id)), nextCursor: null });
    }),

  addItem: (req: Request, listId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await ownList(ctx, userId, listId);
      const { recipeId } = await body(req, ItemBody);
      const [r] = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.id, recipeId));
      if (!r) throw new HttpError(404, "not_found", "Recipe not found");
      await ctx.db.insert(t.listItems).values({ listId, recipeId }).onConflictDoNothing();
      return json({ ok: true }, 201);
    }),

  removeItem: (req: Request, listId: string, recipeId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await ownList(ctx, userId, listId);
      await ctx.db.delete(t.listItems).where(and(eq(t.listItems.listId, listId), eq(t.listItems.recipeId, recipeId)));
      return json({ ok: true });
    }),

  remove: (req: Request, listId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      const list = await ownList(ctx, userId, listId);
      if (list.kind !== "custom") throw new HttpError(400, "invalid_request", "Built-in lists can't be deleted");
      await ctx.db.delete(t.userLists).where(eq(t.userLists.id, listId));
      return json({ ok: true });
    }),
});

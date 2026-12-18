import { ListCreate } from "@letmecook/contract";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { ensureBuiltInLists } from "../db/builtInLists.js";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { rateLimit } from "./rateLimit.js";
import { HttpError, body, handle, json } from "./http.js";
import { summaries } from "./recipes.js";

const ItemBody = z.object({ recipeId: z.string().uuid() });
async function ownList(ctx: ApiContext, userId: string, listId: string) {
  const [l] = await ctx.db.select().from(t.userLists).where(and(eq(t.userLists.id, listId), eq(t.userLists.userId, userId)));
  if (!l) throw new HttpError(404, "not_found", "List not found");
  return l;
}

export const listHandlers = (ctx: ApiContext) => ({
  index: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await ensureBuiltInLists(ctx.db, userId);
      const rows = await ctx.db
        .select({ id: t.userLists.id, name: t.userLists.name, kind: t.userLists.kind, privacy: t.userLists.privacy, count: sql<number>`(select count(*)::int from ${t.listItems} where ${t.listItems.listId} = ${t.userLists.id})` })
        .from(t.userLists)
        .where(eq(t.userLists.userId, userId))
        // Want to cook always comes first, then Cooked, then your own lists oldest first.
        .orderBy(sql`case ${t.userLists.kind} when 'want_to_cook' then 0 when 'cooked' then 1 else 2 end`, t.userLists.createdAt);
      return json({ items: rows, nextCursor: null });
    }),

  create: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "listWrite", userId);
      const input = await body(req, ListCreate);
      const [row] = await ctx.db.insert(t.userLists).values({ userId, name: input.name, privacy: input.privacy, kind: "custom" }).returning();
      return json({ id: row!.id, name: row!.name, kind: row!.kind, privacy: row!.privacy, count: 0 }, 201);
    }),

  show: (req: Request, listId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await ownList(ctx, userId, listId);
      const items = await ctx.db.select({ id: t.listItems.recipeId }).from(t.listItems).where(eq(t.listItems.listId, listId)).orderBy(sql`${t.listItems.addedAt} desc`);
      return json({ items: await summaries(ctx, items.map((i) => i.id), userId), nextCursor: null });
    }),

  addItem: (req: Request, listId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "listWrite", userId);
      const list = await ownList(ctx, userId, listId);
      if (list.kind === "cooked") throw new HttpError(400, "cooked_by_rating", "Rate a recipe to mark it cooked");
      const { recipeId } = await body(req, ItemBody);
      const [r] = await ctx.db.select({ id: t.recipes.id, status: t.recipes.status }).from(t.recipes).where(eq(t.recipes.id, recipeId));
      if (!r || r.status === "removed") throw new HttpError(404, "not_found", "Recipe not found");
      if (list.kind === "want_to_cook") {
        const [rated] = await ctx.db.select({ id: t.userRatings.id }).from(t.userRatings).where(and(eq(t.userRatings.userId, userId), eq(t.userRatings.recipeId, recipeId)));
        if (rated) throw new HttpError(409, "already_cooked", "You've already cooked and rated this one");
      }
      await ctx.db.insert(t.listItems).values({ listId, recipeId }).onConflictDoNothing();
      return json({ ok: true }, 201);
    }),

  removeItem: (req: Request, listId: string, recipeId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "listWrite", userId);
      const list = await ownList(ctx, userId, listId);
      if (list.kind === "cooked") throw new HttpError(400, "cooked_by_rating", "Withdraw your rating to take a recipe off Cooked");
      await ctx.db.delete(t.listItems).where(and(eq(t.listItems.listId, listId), eq(t.listItems.recipeId, recipeId)));
      return json({ ok: true });
    }),

  remove: (req: Request, listId: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "listWrite", userId);
      const list = await ownList(ctx, userId, listId);
      if (list.kind !== "custom") throw new HttpError(400, "invalid_request", "Built-in lists can't be deleted");
      await ctx.db.delete(t.userLists).where(eq(t.userLists.id, listId));
      return json({ ok: true });
    }),
});

import { DEFAULT_TIERS, tierProgress } from "@letmecook/core";
import { desc, eq, sql } from "drizzle-orm";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { handle, json } from "./http.js";

export const progressHandlers = (ctx: ApiContext) => ({
  me: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      const [{ total }] = (await ctx.db
        .select({ total: sql<number>`coalesce(sum(${t.pointsLedger.delta}), 0)::int` })
        .from(t.pointsLedger)
        .where(eq(t.pointsLedger.userId, userId))) as [{ total: number }];
      const p = tierProgress(Math.max(0, total), DEFAULT_TIERS);
      const recent = await ctx.db
        .select({ delta: t.pointsLedger.delta, reason: t.pointsLedger.reason, at: t.pointsLedger.createdAt })
        .from(t.pointsLedger)
        .where(eq(t.pointsLedger.userId, userId))
        .orderBy(desc(t.pointsLedger.createdAt))
        .limit(20);
      return json({
        points: p.points,
        tier: { id: p.tier.id, name: p.tier.name },
        nextTier: p.nextTier ? { name: p.nextTier.name, pointsNeeded: p.pointsToNext } : null,
        fraction: p.fraction,
        recent: recent.map((r) => ({ ...r, at: r.at.toISOString() })),
      });
    }),
});

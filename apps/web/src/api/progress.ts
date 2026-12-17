import { DEFAULT_POINTS_CONFIG as P, DEFAULT_TIERS, tierProgress } from "@letmecook/core";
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
        ladder: DEFAULT_TIERS.map((x) => ({ id: x.id, name: x.name, minPoints: x.minPoints })),
        earn: [
          { label: "Rate a recipe you cooked", points: P.completeRating, note: `up to ${P.dailyCaps.completeRating} a day` },
          { label: "Publish a recipe you wrote", points: P.publishOriginal, note: `up to ${P.dailyCaps.publishOriginal} a day` },
          { label: "Someone loves your recipe", points: P.authorRating.loved, note: null },
          { label: "Someone rates your recipe fine", points: P.authorRating.fine, note: null },
          { label: "A new Regular follows you", points: P.newFollower, note: null },
        ],
      });
    }),
});

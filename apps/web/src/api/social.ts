import { ProfilePatch } from "@letmecook/contract";
import { DEFAULT_TIERS, onFollow, onUnfollow, tasteMatch, tierProgress } from "@letmecook/core";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { drizzleRatingRepo } from "../db/ratingRepo.js";
import * as t from "../db/schema.js";
import { requireUser, type ApiContext } from "./context.js";
import { HttpError, body, handle, json } from "./http.js";
import { checkPhotos, setAvatar } from "./photos.js";
import { rateLimit } from "./rateLimit.js";
import { summaries } from "./recipes.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accepts a user id or a handle, so the same URL shape works for profiles and follow actions. */
async function resolveUserId(ctx: ApiContext, ref: string): Promise<string> {
  if (UUID.test(ref)) return ref;
  return (await userByHandle(ctx, ref)).id;
}

async function userByHandle(ctx: ApiContext, handleName: string) {
  const [u] = await ctx.db.select().from(t.users).where(sql`lower(${t.users.handle}) = lower(${handleName})`);
  if (!u) throw new HttpError(404, "not_found", "User not found");
  return u;
}

async function scoreMap(ctx: ApiContext, userId: string): Promise<Map<string, number>> {
  const rows = await ctx.db
    .select({ id: t.userRankings.recipeId, score: t.userRankings.score })
    .from(t.userRankings)
    .where(and(eq(t.userRankings.userId, userId), eq(t.userRankings.dimension, "taste")));
  return new Map(rows.map((r) => [r.id, r.score]));
}

/** The avatar URL if it points at one of our own uploads; anything else (older external links) shows as no avatar. */
const ownPhotoUrl = (url: string | null | undefined) => (url && /^\/api\/v1\/photos\/[0-9a-f-]{36}$/i.test(url) ? url : null);

/** Whether the viewer may see this cook's ratings, per their "Who can see what you've cooked" setting. */
async function canSeeRatings(ctx: ApiContext, viewerId: string | null, u: { id: string; listPrivacy: string }): Promise<boolean> {
  if (viewerId === u.id || u.listPrivacy === "public") return true;
  if (u.listPrivacy === "private" || !viewerId) return false;
  const [f] = await ctx.db.select({ id: t.follows.id }).from(t.follows).where(and(eq(t.follows.followerId, viewerId), eq(t.follows.followeeId, u.id)));
  return !!f;
}

export const socialHandlers = (ctx: ApiContext) => ({
  profile: (req: Request, handleName: string) =>
    handle(async () => {
      const u = await userByHandle(ctx, handleName);
      const viewerId = await ctx.getUserId(req);
      const [statsRows, followerRows, followingRows] = await Promise.all([
        ctx.db.select().from(t.profilesStats).where(eq(t.profilesStats.userId, u.id)),
        ctx.db.select({ n: sql<number>`count(*)::int` }).from(t.follows).where(eq(t.follows.followeeId, u.id)),
        ctx.db.select({ n: sql<number>`count(*)::int` }).from(t.follows).where(eq(t.follows.followerId, u.id)),
      ]);
      const stats = statsRows[0];
      const followers = followerRows[0]?.n ?? 0;
      const following = followingRows[0]?.n ?? 0;
      const tier = tierProgress(stats?.points ?? 0, DEFAULT_TIERS).tier;

      let viewer = null;
      if (viewerId && viewerId !== u.id) {
        const [f] = await ctx.db.select({ id: t.follows.id }).from(t.follows).where(and(eq(t.follows.followerId, viewerId), eq(t.follows.followeeId, u.id)));
        // Taste match is computed from the cook's ratings, so it follows their ratings privacy.
        const visible = await canSeeRatings(ctx, viewerId, u);
        viewer = { follows: !!f, tasteMatch: visible ? tasteMatch(await scoreMap(ctx, viewerId), await scoreMap(ctx, u.id)).percent : null };
      }
      return json({
        id: u.id, handle: u.handle, displayName: u.displayName, bio: u.bio, avatarUrl: ownPhotoUrl(u.avatarUrl),
        points: stats?.points ?? 0, tier: { id: tier.id, name: tier.name }, followers, following, viewer,
      });
    }),

  /** The signed-in user's own profile, plus their list privacy setting. */
  me: (req: Request) =>
    handle(async () => {
      const id = await requireUser(ctx, req);
      const [u] = await ctx.db.select({ handle: t.users.handle, listPrivacy: t.users.listPrivacy }).from(t.users).where(eq(t.users.id, id));
      if (!u) throw new HttpError(404, "not_found", "User not found");
      const profile = await (await socialHandlers(ctx).profile(req, u.handle)).json();
      return json({ ...profile, listPrivacy: u.listPrivacy });
    }),

  rankings: (req: Request, handleName: string) =>
    handle(async () => {
      const u = await userByHandle(ctx, handleName);
      const url = new URL(req.url);
      const dimension = url.searchParams.get("dimension") ?? "taste";
      const cuisine = url.searchParams.get("cuisine");
      if (dimension !== "taste" && dimension !== "ease") throw new HttpError(400, "invalid_request", "dimension must be taste or ease");
      const viewerId = await ctx.getUserId(req);
      if (!(await canSeeRatings(ctx, viewerId, u))) {
        throw new HttpError(403, "private", u.listPrivacy === "private" ? "This list is private" : "Only followers can see this list");
      }
      // A cuisine view is the overall ranking filtered by cuisine; users never re-rank per cuisine.
      const conds = [eq(t.userRankings.userId, u.id), eq(t.userRankings.dimension, dimension)];
      const rows = await ctx.db
        .select({ id: t.userRankings.recipeId, score: t.userRankings.score })
        .from(t.userRankings)
        .innerJoin(t.recipes, eq(t.recipes.id, t.userRankings.recipeId))
        .leftJoin(t.cuisines, eq(t.cuisines.id, t.recipes.cuisineId))
        .where(and(...conds, cuisine ? eq(t.cuisines.slug, cuisine) : undefined))
        .orderBy(t.userRankings.position);
      const sums = await summaries(ctx, rows.map((r) => r.id), viewerId);
      const byId = new Map(sums.map((s) => [s.id, s]));
      // Removed recipes have no summary; skip them and keep ranks contiguous.
      const shown = rows.filter((r) => byId.has(r.id));
      return json({ items: shown.map((r, i) => ({ rank: i, score: r.score, recipe: byId.get(r.id)! })), nextCursor: null });
    }),

  follow: (req: Request, ref: string) =>
    handle(async () => {
      const me = await requireUser(ctx, req);
      await rateLimit(ctx.db, "follow", me);
      const targetId = await resolveUserId(ctx, ref);
      if (me === targetId) throw new HttpError(400, "invalid_request", "You can't follow yourself");
      const [target] = await ctx.db.select({ id: t.users.id }).from(t.users).where(eq(t.users.id, targetId));
      if (!target) throw new HttpError(404, "not_found", "User not found");
      const [inserted] = await ctx.db.insert(t.follows).values({ followerId: me, followeeId: targetId }).onConflictDoNothing().returning({ id: t.follows.id });
      if (inserted) {
        // One standing payout per pair. Unfollowing takes the points back, so a re-follow pays
        // again; follow/unfollow cycles net to zero and can't be farmed.
        const [net] = await ctx.db
          .select({ n: sql<number>`coalesce(sum(${t.pointsLedger.delta}), 0)::int` })
          .from(t.pointsLedger)
          .where(
            and(
              eq(t.pointsLedger.userId, targetId),
              inArray(t.pointsLedger.reason, ["new_follower", "follower_withdrawn"]),
              eq(t.pointsLedger.refId, pairKey(me, targetId)),
            ),
          );
        const deltas = onFollow({ followerId: me, followeeId: targetId, followId: pairKey(me, targetId), alreadyPaid: (net?.n ?? 0) > 0 });
        await drizzleRatingRepo(ctx.db).appendLedger(deltas);
      }
      return json({ following: true });
    }),

  unfollow: (req: Request, ref: string) =>
    handle(async () => {
      const me = await requireUser(ctx, req);
      await rateLimit(ctx.db, "follow", me);
      const targetId = await resolveUserId(ctx, ref);
      const removed = await ctx.db.delete(t.follows).where(and(eq(t.follows.followerId, me), eq(t.follows.followeeId, targetId))).returning({ id: t.follows.id });
      if (removed.length) {
        await drizzleRatingRepo(ctx.db).appendLedger(onUnfollow({ followerId: me, followeeId: targetId, followId: pairKey(me, targetId) }));
      }
      return json({ following: false });
    }),

  /** kind "followers" lists people who follow the user; "following" lists who they follow. */
  connections: (_req: Request, ref: string, kind: "followers" | "following") =>
    handle(async () => {
      const userId = await resolveUserId(ctx, ref);
      const [near, far] = kind === "followers" ? [t.follows.followeeId, t.follows.followerId] : [t.follows.followerId, t.follows.followeeId];
      const rows = await ctx.db
        .select({ id: t.users.id, handle: t.users.handle, displayName: t.users.displayName, avatarUrl: t.users.avatarUrl })
        .from(t.follows)
        .innerJoin(t.users, eq(t.users.id, far))
        .where(eq(near, userId))
        .orderBy(desc(t.follows.createdAt))
        .limit(100);
      return json({ items: rows.map((r) => ({ ...r, avatarUrl: ownPhotoUrl(r.avatarUrl) })), nextCursor: null });
    }),

  tasteMatch: (req: Request, ref: string) =>
    handle(async () => {
      const me = await requireUser(ctx, req);
      const targetId = await resolveUserId(ctx, ref);
      const [target] = await ctx.db.select({ id: t.users.id, listPrivacy: t.users.listPrivacy }).from(t.users).where(eq(t.users.id, targetId));
      if (!target) throw new HttpError(404, "not_found", "User not found");
      if (!(await canSeeRatings(ctx, me, target))) throw new HttpError(403, "private", "This cook's ratings are private");
      const m = tasteMatch(await scoreMap(ctx, me), await scoreMap(ctx, targetId));
      return json({ overlap: m.overlap, percent: m.percent });
    }),

  updateMe: (req: Request) =>
    handle(async () => {
      const me = await requireUser(ctx, req);
      await rateLimit(ctx.db, "profileUpdate", me);
      const { avatarUrl, ...patch } = await body(req, ProfilePatch);
      if (Object.keys(patch).length) await ctx.db.update(t.users).set(patch).where(eq(t.users.id, me));
      if (avatarUrl !== undefined) {
        // An avatar is one of your own uploads (or none). Outside image URLs would let anyone log
        // every viewer's IP address.
        if (avatarUrl !== null) {
          const id = ownPhotoUrl(avatarUrl)?.split("/").pop();
          if (!id) throw new HttpError(400, "invalid_request", "Upload a photo to use as your avatar");
          await checkPhotos(ctx, me, [id]);
        }
        await setAvatar(ctx, me, avatarUrl);
      }
      // Your Cooked list and your public ratings are one thing with one privacy setting.
      if (patch.listPrivacy)
        await ctx.db.update(t.userLists).set({ privacy: patch.listPrivacy }).where(and(eq(t.userLists.userId, me), eq(t.userLists.kind, "cooked")));
      return json({ ok: true });
    }),

  /** Fan-out-on-read feed: followed users' recent rankings (PLAN.md 5.2). */
  feed: (req: Request) =>
    handle(async () => {
      const me = await requireUser(ctx, req);
      // Cooks with private ratings stay out of the feed, even for their followers.
      const followed = await ctx.db
        .select({ id: t.follows.followeeId })
        .from(t.follows)
        .innerJoin(t.users, eq(t.users.id, t.follows.followeeId))
        .where(and(eq(t.follows.followerId, me), ne(t.users.listPrivacy, "private")));
      const ids = followed.map((f) => f.id);
      if (!ids.length) return json({ items: [], nextCursor: null });
      const rows = await ctx.db
        .select({
          id: t.userRatings.id, at: t.userRatings.completedAt, handle: t.users.handle, displayName: t.users.displayName,
          recipeId: t.recipes.id, title: t.recipes.title, savedRank: t.userRatings.tasteRank, rank: sql<number>`(select count(*)::int from ${t.userRankings} r where r.user_id = ${t.userRatings.userId} and r.dimension = 'taste' and r.position < (select position from ${t.userRankings} where user_id = ${t.userRatings.userId} and recipe_id = ${t.userRatings.recipeId} and dimension = 'taste'))`,
        })
        .from(t.userRatings)
        .innerJoin(t.users, eq(t.users.id, t.userRatings.userId))
        .innerJoin(t.recipes, and(eq(t.recipes.id, t.userRatings.recipeId), ne(t.recipes.status, "removed")))
        .where(inArray(t.userRatings.userId, ids))
        .orderBy(desc(t.userRatings.completedAt))
        .limit(30);
      return json({
        items: rows.map((r) => ({
          id: r.id, kind: "ranked" as const, at: r.at.toISOString(),
          user: { handle: r.handle, displayName: r.displayName },
          recipe: { id: r.recipeId, title: r.title },
          // The rank when they rated it; a later rating elsewhere doesn't rewrite history.
          text: `${r.displayName} ranked ${r.title} #${(r.savedRank ?? r.rank) + 1} in Taste`,
        })),
        nextCursor: null,
      });
    }),
});

const pairKey = (a: string, b: string) => `${a}>${b}`;

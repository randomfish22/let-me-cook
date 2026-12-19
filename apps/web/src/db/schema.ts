import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Ingredient } from "@letmecook/importer";

/** Data model from PLAN.md section 3. */

export const sourceType = pgEnum("source_type", ["original", "imported", "imported_verified"]);
export const dimension = pgEnum("dimension", ["taste", "ease", "cost"]);
export const rankedDimension = pgEnum("ranked_dimension", ["taste", "ease"]);
export const bucket = pgEnum("bucket", ["loved", "fine", "not_for_me", "easy", "medium", "hard"]);
export const privacy = pgEnum("privacy", ["public", "followers", "private"]);
export const listKind = pgEnum("list_kind", ["want_to_cook", "cooked", "custom"]);
export const recipeStatus = pgEnum("recipe_status", ["published", "held_for_review", "removed"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    handle: text("handle").notNull(),
    displayName: text("display_name").notNull(),
    bio: text("bio"),
    avatarUrl: text("avatar_url"),
    listPrivacy: privacy("list_privacy").notNull().default("public"),
    isModerator: boolean("is_moderator").notNull().default(false),
    /** Set to block sign-in and end every session at once. */
    bannedAt: timestamp("banned_at", { withTimezone: true }),
    /** Bump to sign the person out everywhere: sessions carry the version they started with. */
    sessionVersion: integer("session_version").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_handle_idx").on(sql`lower(${t.handle})`), uniqueIndex("users_email_idx").on(sql`lower(${t.email})`)],
);

export const tiers = pgTable("tiers", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  minPoints: integer("min_points").notNull(),
});

export const profilesStats = pgTable("profiles_stats", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  points: integer("points").notNull().default(0),
  tierId: integer("tier_id").references(() => tiers.id),
  followersCount: integer("followers_count").notNull().default(0),
  followingCount: integer("following_count").notNull().default(0),
});

export const cuisines = pgTable("cuisines", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
});

export const recipes = pgTable(
  "recipes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    /** Who imported it, never credited. */
    importedBy: uuid("imported_by").references(() => users.id, { onDelete: "set null" }),
    sourceType: sourceType("source_type").notNull(),
    sourceUrl: text("source_url"),
    canonicalUrl: text("canonical_url"),
    sourceSite: text("source_site"),
    title: text("title").notNull(),
    description: text("description"),
    cuisineId: integer("cuisine_id").references(() => cuisines.id),
    mealType: text("meal_type"),
    servings: integer("servings"),
    prepMin: integer("prep_min"),
    cookMin: integer("cook_min"),
    ingredients: jsonb("ingredients").$type<Ingredient[]>().notNull(),
    steps: jsonb("steps").$type<string[]>().notNull(),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    /** Search tags derived from the recipe on every save (packages/core/src/tagging/autoTag.ts). Never shown as the author's own. */
    autoTags: text("auto_tags").array().notNull().default(sql`'{}'::text[]`),
    /** Cover photo ids, in order. Only original recipes carry photos (PLAN.md 4.3). */
    photos: uuid("photos").array().notNull().default(sql`'{}'::uuid[]`),
    /** One optional photo id per step, same order as steps. */
    stepPhotos: jsonb("step_photos").$type<(string | null)[]>().notNull().default([]),
    /** Dietary labels such as vegetarian or gluten_free. */
    dietary: text("dietary").array().notNull().default(sql`'{}'::text[]`),
    contentHash: text("content_hash").notNull(),
    status: recipeStatus("status").notNull().default("published"),
    /** Near-verbatim copy of another recipe's steps: published, but queued for a human to glance at (PLAN.md 4.3). */
    flaggedNearCopy: boolean("flagged_near_copy").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("recipes_content_hash_idx").on(t.contentHash),
    uniqueIndex("recipes_canonical_url_idx").on(t.canonicalUrl),
    index("recipes_cuisine_idx").on(t.cuisineId),
    index("recipes_author_idx").on(t.authorId),
  ],
);

/** One row per recipe and dimension. Cost stores the average price level (1-5) as `score`. */
export const recipeScores = pgTable(
  "recipe_scores",
  {
    recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
    dimension: dimension("dimension").notNull(),
    score: real("score").notNull(),
    /** Running totals allow incremental updates. */
    sum: real("sum").notNull().default(0),
    ratingCount: integer("rating_count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.recipeId, t.dimension] })],
);

/** Taste/Ease ranking. `position` is a fractional index so inserts don't rewrite the list; ties share a position. */
export const userRankings = pgTable(
  "user_rankings",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
    dimension: rankedDimension("dimension").notNull(),
    bucket: bucket("bucket").notNull(),
    position: numeric("position", { precision: 30, scale: 12 }).notNull(),
    score: real("score").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.recipeId, t.dimension] }),
    index("user_rankings_list_idx").on(t.userId, t.dimension, t.position),
  ],
);

export const userCostVotes = pgTable(
  "user_cost_votes",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
    priceLevel: smallint("price_level").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.recipeId] })],
);

/** Exists only once all three criteria are answered. */
export const userRatings = pgTable(
  "user_ratings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
    tasteBucket: bucket("taste_bucket").notNull(),
    /** Where the cook put it in Taste when they last rated it (0 = top). The feed shows this, not today's rank. */
    tasteRank: integer("taste_rank"),
    completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("user_ratings_user_recipe_idx").on(t.userId, t.recipeId)],
);

/** In-progress rating sessions: a serialized core RatingSession with an expiry. */
export const ratingSessions = pgTable("rating_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
  state: jsonb("state").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const rankingEvents = pgTable("ranking_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
  dimension: rankedDimension("dimension").notNull(),
  comparisons: jsonb("comparisons").notNull(),
  createdAt: createdAt(),
});

export const userLists = pgTable(
  "user_lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: listKind("kind").notNull().default("custom"),
    privacy: privacy("privacy").notNull().default("public"),
    createdAt: createdAt(),
  },
  // One Want to cook and one Cooked per user, even when two first visits race.
  (t) => [uniqueIndex("user_lists_builtin_idx").on(t.userId, t.kind).where(sql`${t.kind} <> 'custom'`)],
);

export const listItems = pgTable(
  "list_items",
  {
    listId: uuid("list_id").notNull().references(() => userLists.id, { onDelete: "cascade" }),
    recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.listId, t.recipeId] })],
);

export const follows = pgTable(
  "follows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    followerId: uuid("follower_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    followeeId: uuid("followee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("follows_pair_idx").on(t.followerId, t.followeeId), index("follows_followee_idx").on(t.followeeId)],
);

export const domainClaims = pgTable(
  "domain_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    method: text("method", { enum: ["dns", "meta", "file"] }).notNull(),
    token: text("token").notNull(),
    status: text("status", { enum: ["pending", "verified", "suspended"] }).notNull().default("pending"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("domain_claims_verified_idx").on(t.domain).where(sql`${t.status} = 'verified'`)],
);

/** Append-only. profiles_stats.points is a cached sum of this. */
export const pointsLedger = pgTable(
  "points_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    reason: text("reason").notNull(),
    refType: text("ref_type").notNull(),
    refId: text("ref_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("points_ledger_user_idx").on(t.userId, t.createdAt), index("points_ledger_ref_idx").on(t.refType, t.refId)],
);

export const imports = pgTable("imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  status: text("status", { enum: ["pending", "ready", "failed", "duplicate", "confirmed"] }).notNull().default("pending"),
  parsed: jsonb("parsed"),
  lowConfidence: boolean("low_confidence").notNull().default(false),
  existingRecipeId: uuid("existing_recipe_id").references(() => recipes.id),
  error: text("error"),
  createdAt: createdAt(),
});

/** Reports on recipes and users, for the moderation queue (PLAN.md 6.5). */
export const reports = pgTable("reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  reporterId: uuid("reporter_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  targetType: text("target_type", { enum: ["recipe", "user"] }).notNull(),
  targetId: uuid("target_id").notNull(),
  reason: text("reason", { enum: ["copyright", "spam", "abuse", "inaccurate", "other"] }).notNull(),
  details: text("details"),
  status: text("status", { enum: ["open", "actioned", "dismissed"] }).notNull().default("open"),
  createdAt: createdAt(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
});

/** Domains that opted out or were taken down: the importer refuses them (PLAN.md 4.2). */
export const blockedDomains = pgTable("blocked_domains", {
  domain: text("domain").primaryKey(),
  reason: text("reason").notNull(),
  createdAt: createdAt(),
});

/** Fixed-window counters, shared across serverless instances. */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

/** One-time magic-link tokens. Only a hash of the token is stored. */
export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("auth_tokens_hash_idx").on(t.tokenHash), index("auth_tokens_email_idx").on(t.email)],
);

/** Postgres-backed job queue, drained by a cron-triggered endpoint (works on serverless hosts). */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(),
    /** Jobs of the same type and key collapse while pending, which debounces bursts. */
    key: text("key").notNull(),
    payload: jsonb("payload").notNull().default({}),
    status: text("status", { enum: ["pending", "running", "done", "failed"] }).notNull().default("pending"),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("jobs_pending_key_idx").on(t.type, t.key).where(sql`${t.status} = 'pending'`),
    index("jobs_due_idx").on(t.status, t.runAt),
  ],
);

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (v) => Buffer.from(v),
});

/**
 * Uploaded recipe photos, stored in Postgres so they work with no extra service.
 * The browser shrinks each photo before upload; GET /photos/:id serves it with long caching.
 */
export const photos = pgTable(
  "photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    mime: text("mime").notNull(),
    bytes: bytea("bytes").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("photos_user_idx").on(t.userId)],
);

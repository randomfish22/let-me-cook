import { z } from "zod";

/**
 * The UI's source of truth (PLAN.md 1, 7). Every endpoint returns display-ready
 * data, so the UI never computes scores. Cost is only ever shown as dollar signs.
 */

export const API_VERSION = "v1";

// ---- shared ----
export const Dimension = z.enum(["taste", "ease", "cost"]);
export const RankedDimension = z.enum(["taste", "ease"]);
export const Bucket = z.enum(["loved", "fine", "not_for_me", "easy", "medium", "hard"]);
export const PriceLevel = z.number().int().min(1).max(5);
export const Privacy = z.enum(["public", "followers", "private"]);

export const ApiError = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
export type ApiError = z.infer<typeof ApiError>;

export const Page = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

// ---- recipes ----
export const ScoreDisplay = z.object({
  /** Community score 0-10, one decimal; null only when nobody has rated it ("New"). */
  score: z.number().min(0).max(10).nullable(),
  ratingCount: z.number().int().nonnegative(),
  label: z.string(),
  /** The signed-in viewer's own score for this recipe, or null if they haven't rated it. */
  mine: z.number().min(0).max(10).nullable().default(null),
});

export const IngredientSchema = z.object({
  raw: z.string(),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  name: z.string(),
  note: z.string().nullable(),
});

/** Dietary labels a recipe can carry. */
export const Dietary = z.enum(["vegetarian", "vegan", "pescatarian", "gluten_free", "dairy_free", "nut_free"]);
export const DIETARY_LABELS: Record<z.infer<typeof Dietary>, string> = {
  vegetarian: "Vegetarian",
  vegan: "Vegan",
  pescatarian: "Pescatarian",
  gluten_free: "Gluten-free",
  dairy_free: "Dairy-free",
  nut_free: "Nut-free",
};
/** GET /photos/:id serves this; POST /photos returns { id }. */
export const photoUrl = (id: string) => `/api/${API_VERSION}/photos/${id}`;
export const MAX_COVER_PHOTOS = 8;
export const MAX_PHOTO_BYTES = 1_500_000;

export const RecipeSummary = z.object({
  id: z.string(),
  title: z.string(),
  cuisine: z.string().nullable(),
  mealType: z.string().nullable(),
  totalMin: z.number().int().nullable(),
  sourceType: z.enum(["original", "imported", "imported_verified"]),
  sourceSite: z.string().nullable(),
  author: z.object({ handle: z.string(), displayName: z.string() }).nullable(),
  taste: ScoreDisplay,
  ease: ScoreDisplay,
  /** Average price level as dollar signs, e.g. "$$"; null with no votes. */
  cost: z.string().nullable(),
  /** Blended 0-10 for the current search, when weights were supplied. */
  overall: z.number().min(0).max(10).nullable(),
  /** First cover photo id, for cards. */
  cover: z.string().nullable().default(null),
  dietary: z.array(Dietary).default([]),
  /** Fewer than 5 ratings: cards show a "New" tag. It still ranks, just lower. */
  isNew: z.boolean().default(false),
});
export type RecipeSummary = z.infer<typeof RecipeSummary>;

export const RecipeDetail = RecipeSummary.extend({
  description: z.string().nullable(),
  servings: z.number().int().nullable(),
  prepMin: z.number().int().nullable(),
  cookMin: z.number().int().nullable(),
  ingredients: z.array(IngredientSchema),
  steps: z.array(z.string()),
  tags: z.array(z.string()),
  sourceUrl: z.string().url().nullable(),
  photos: z.array(z.string()).default([]),
  stepPhotos: z.array(z.string().nullable()).default([]),
  /** "Original recipe at example.com" */
  attribution: z.string().nullable(),
  myRating: z
    .object({ tasteBucket: Bucket, taste: z.number(), ease: z.number(), cost: z.string() })
    .nullable(),
  /** True when the viewer wrote or imported this recipe and may edit it. */
  canEdit: z.boolean().default(false),
});

/** Size limits on what people can send. Shared with the importer so drafts fit too. */
export const INPUT_LIMITS = {
  ingredients: 80,
  ingredientText: 300,
  steps: 60,
  stepText: 3000,
  tag: 40,
  minutes: 10_080, // a week
  servings: 1000,
  url: 2048,
  query: 100,
} as const;

/** An ingredient as sent by a person (responses use the looser IngredientSchema). */
export const IngredientInput = z.object({
  raw: z.string().max(INPUT_LIMITS.ingredientText),
  quantity: z.number().min(0).max(1_000_000).nullable(),
  unit: z.string().max(40).nullable(),
  name: z.string().max(INPUT_LIMITS.ingredientText),
  note: z.string().max(INPUT_LIMITS.ingredientText).nullable(),
});

export const RecipeInput = z.object({
  title: z.string().min(2).max(140),
  description: z.string().max(2000).nullish(),
  cuisine: z.string().max(60).nullish(),
  mealType: z.string().max(40).nullish(),
  servings: z.number().int().positive().max(INPUT_LIMITS.servings).nullish(),
  prepMin: z.number().int().nonnegative().max(INPUT_LIMITS.minutes).nullish(),
  cookMin: z.number().int().nonnegative().max(INPUT_LIMITS.minutes).nullish(),
  ingredients: z.array(IngredientInput).min(2).max(INPUT_LIMITS.ingredients),
  steps: z.array(z.string().min(3).max(INPUT_LIMITS.stepText)).min(2).max(INPUT_LIMITS.steps),
  tags: z.array(z.string().max(INPUT_LIMITS.tag)).max(20).default([]),
  photos: z.array(z.string().uuid()).max(8).default([]),
  stepPhotos: z.array(z.string().uuid().nullable()).max(INPUT_LIMITS.steps).default([]),
  dietary: z.array(Dietary).max(6).default([]),
});

export const Weights = z.object({
  taste: z.number().min(0).max(1),
  ease: z.number().min(0).max(1),
  cost: z.number().min(0).max(1),
});

export const RecipeQuery = z.object({
  q: z.string().max(INPUT_LIMITS.query).optional(),
  cuisine: z.string().max(60).optional(),
  mealType: z.string().max(40).optional(),
  maxTotalMin: z.coerce.number().int().positive().optional(),
  sort: z.enum(["taste", "ease", "cost", "blend", "newest", "trending"]).default("taste"),
  preset: z.enum(["tasty_easy", "tasty_cheap", "easy_cheap", "weeknight_hero", "dealers_choice"]).optional(),
  wTaste: z.coerce.number().min(0).max(1).optional(),
  wEase: z.coerce.number().min(0).max(1).optional(),
  wCost: z.coerce.number().min(0).max(1).optional(),
  /** Comma list of weighted dimensions to sort low-first, e.g. "taste,cost". */
  low: z
    .string()
    .transform((v) => v.split(",").filter(Boolean))
    .pipe(z.array(z.enum(["taste", "ease", "cost"])))
    .optional(),
  minTaste: z.coerce.number().min(0).max(10).optional(),
  minEase: z.coerce.number().min(0).max(10).optional(),
  maxPrice: z.coerce.number().int().min(1).max(5).optional(),
  /** Comma list; a recipe must carry every label. */
  dietary: z
    .string()
    .transform((v) => v.split(",").filter(Boolean))
    .pipe(z.array(Dietary))
    .optional(),
  cursor: z.string().max(12).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

// ---- rating session (PLAN.md 7: start -> answer -> answer -> done) ----
export const RatingPrompt = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("bucket"),
    dimension: RankedDimension,
    question: z.string(),
    options: z.array(z.object({ value: Bucket, label: z.string() })),
  }),
  z.object({
    type: z.literal("compare"),
    dimension: RankedDimension,
    recipe: RecipeSummary.pick({ id: true, title: true }),
    against: RecipeSummary.pick({ id: true, title: true }),
    hint: z.string(),
    allowTie: z.literal(true),
    allowSkip: z.literal(true),
  }),
  z.object({
    type: z.literal("cost"),
    hint: z.string(),
    options: z.array(z.object({ value: PriceLevel, label: z.string(), display: z.string() })),
  }),
  z.object({
    type: z.literal("complete"),
    taste: z.number(),
    ease: z.number().nullable(),
    cost: z.string().nullable(),
    pointsEarned: z.number().int().nonnegative(),
  }),
]);
export type RatingPrompt = z.infer<typeof RatingPrompt>;

export const RatingStartRequest = z.object({ recipeId: z.string().uuid() });
export const RatingAnswer = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bucket"), bucket: Bucket }),
  z.object({ type: z.literal("compare"), answer: z.enum(["better", "worse", "tie", "skip"]) }),
  z.object({ type: z.literal("cost"), level: PriceLevel }),
]);
export const RatingAnswerRequest = z.object({ sessionId: z.string().uuid(), answer: RatingAnswer });
export const RatingStep = z.object({
  sessionId: z.string(),
  progress: z.object({ done: z.number().int(), total: z.number().int() }),
  prompt: RatingPrompt,
});
/** Leave out dimension to re-rank the whole rating (taste, ease and cost). */
export const RerankRequest = z.object({ dimension: RankedDimension.optional() });

// ---- profiles, follows, lists ----
export const RankedEntry = z.object({
  rank: z.number().int().nonnegative(),
  score: z.number(),
  recipe: RecipeSummary,
});

export const UserProfile = z.object({
  id: z.string(),
  handle: z.string(),
  displayName: z.string(),
  bio: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  points: z.number().int(),
  tier: z.object({ id: z.number().int(), name: z.string() }),
  followers: z.number().int(),
  following: z.number().int(),
  viewer: z.object({ follows: z.boolean(), tasteMatch: z.number().min(0).max(100).nullable() }).nullable(),
});

/** GET /me: your own profile plus who can see your lists. */
export const MeProfile = UserProfile.extend({ listPrivacy: Privacy });

export const ProfilePatch = z.object({
  displayName: z.string().min(1).max(60).optional(),
  bio: z.string().max(300).nullable().optional(),
  avatarUrl: z.string().url().nullable().optional(),
  listPrivacy: Privacy.optional(),
});

export const ListKind = z.enum(["want_to_cook", "cooked", "custom"]);
export const ListSummary = z.object({ id: z.string(), name: z.string(), kind: ListKind, privacy: Privacy, count: z.number().int() });
export const ListCreate = z.object({ name: z.string().min(1).max(60), privacy: Privacy.default("public") });

export const Progress = z.object({
  points: z.number().int(),
  tier: z.object({ id: z.number().int(), name: z.string() }),
  nextTier: z.object({ name: z.string(), pointsNeeded: z.number().int() }).nullable(),
  fraction: z.number().min(0).max(1),
  recent: z.array(z.object({ delta: z.number().int(), reason: z.string(), at: z.string() })),
  /** Every tier, lowest first, for the Training ladder. */
  ladder: z.array(z.object({ id: z.number().int(), name: z.string(), minPoints: z.number().int() })).default([]),
  /** Ways to earn points. */
  earn: z.array(z.object({ label: z.string(), points: z.number().int(), note: z.string().nullable() })).default([]),
});

export const FeedItem = z.object({
  id: z.string(),
  kind: z.enum(["ranked", "published"]),
  at: z.string(),
  user: z.object({ handle: z.string(), displayName: z.string() }),
  recipe: RecipeSummary.pick({ id: true, title: true }),
  /** e.g. "Maya ranked Chicken Tikka #3 in Taste" */
  text: z.string(),
});

// ---- imports ----
export const ImportRequest = z.object({ url: z.string().max(INPUT_LIMITS.url).url() });
export const ImportDraft = z.object({
  id: z.string(),
  status: z.enum(["pending", "ready", "failed", "duplicate"]),
  lowConfidence: z.boolean(),
  draft: RecipeInput.nullable(),
  sourceUrl: z.string(),
  existingRecipeId: z.string().nullable(),
  error: z.string().nullable(),
});
export const ImportConfirm = z.object({ edits: RecipeInput.partial().optional() });

export const DomainClaim = z.object({
  id: z.string(),
  domain: z.string(),
  method: z.enum(["dns", "meta", "file"]),
  token: z.string(),
  status: z.enum(["pending", "verified", "suspended"]),
  instructions: z.string(),
});
export const DomainClaimCreate = z.object({ domain: z.string().min(3).max(253), method: z.enum(["dns", "meta", "file"]) });

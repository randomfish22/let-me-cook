import { DEFAULT_TIERS } from "@letmecook/core";
import { exactHash } from "@letmecook/importer";
import { drizzleRatingRepo } from "./ratingRepo.js";
import * as t from "./schema.js";
import type { Db } from "./types.js";
import { answerRating, startRating } from "../services/ratings.js";
import { follows, profilesStats } from "./schema.js";

/** Deterministic PRNG so seeds are reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const CUISINES = ["Italian", "Mexican", "Indian", "Japanese", "American", "Thai", "French", "Mediterranean", "Chinese", "Sandwich"];
const MEALS = ["breakfast", "lunch", "dinner", "snack", "dessert"];
const PROTEINS = ["chicken", "beef", "tofu", "shrimp", "salmon", "pork", "chickpea", "egg", "lentil", "turkey"];
const STYLES = ["skillet", "sheet-pan", "slow-cooker", "crispy", "creamy", "spicy", "lemon-herb", "garlic butter", "smoky", "one-pot"];
const DISHES = ["pasta", "tacos", "curry", "stir-fry", "soup", "bowl", "wrap", "salad", "casserole", "sandwich"];
const FIRST = ["Maya", "Sam", "Jordan", "Priya", "Alex", "Noor", "Lena", "Diego", "Kai", "Rosa", "Theo", "Ana", "Ben", "Isla", "Omar", "Zoe", "Finn", "Mina", "Luca", "June"];

export interface SeedOptions {
  users?: number;
  recipes?: number;
  /** Ratings each user attempts. */
  ratingsPerUser?: number;
  seed?: number;
}

export async function seedTiers(db: Db) {
  await db.insert(t.tiers).values(DEFAULT_TIERS.map((x) => ({ id: x.id, name: x.name, minPoints: x.minPoints }))).onConflictDoNothing();
}

/** Fake users and ~100 recipes with realistic ratings, produced through the real rating service. */
export async function seed(db: Db, opts: SeedOptions = {}) {
  const { users: nUsers = 20, recipes: nRecipes = 100, ratingsPerUser = 25, seed: s = 42 } = opts;
  const rnd = mulberry32(s);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;

  await seedTiers(db);
  const cuisineIds = new Map<string, number>();
  for (const name of CUISINES) {
    const slug = name.toLowerCase();
    await db.insert(t.cuisines).values({ name, slug }).onConflictDoNothing();
    const [c] = await db.select({ id: t.cuisines.id }).from(t.cuisines).where(sqlSlug(slug));
    cuisineIds.set(name, c!.id);
  }

  const users = [];
  for (let i = 0; i < nUsers; i++) {
    const handle = `${FIRST[i % FIRST.length]!.toLowerCase()}${i >= FIRST.length ? i : ""}`;
    const [u] = await db
      .insert(t.users)
      .values({ email: `${handle}@example.test`, emailVerifiedAt: new Date(), handle, displayName: FIRST[i % FIRST.length]!, bio: "Home cook. Opinions on everything." })
      .returning();
    await db.insert(profilesStats).values({ userId: u!.id, tierId: 1 }).onConflictDoNothing();
    users.push(u!);
  }

  const recipes: { id: string; quality: number; ease: number }[] = [];
  for (let i = 0; i < nRecipes; i++) {
    const title = `${pick(STYLES)} ${pick(PROTEINS)} ${pick(DISHES)}`.replace(/^./, (c) => c.toUpperCase());
    const cuisine = pick(CUISINES);
    const ingredients = [
      { raw: `1 lb ${pick(PROTEINS)}`, quantity: 1, unit: "lb", name: "protein", note: null },
      { raw: `2 cloves garlic, minced`, quantity: 2, unit: "clove", name: "garlic", note: "minced" },
      { raw: `${1 + Math.floor(rnd() * 3)} cups ${pick(["rice", "pasta", "greens", "broth"])}`, quantity: 1, unit: "cup", name: "base", note: null },
    ];
    const steps = [`Prep the ${title.toLowerCase()} ingredients (#${i}).`, `Cook everything together until done.`, "Season and serve."];
    const author = rnd() < 0.7 ? pick(users) : null;
    const [r] = await db
      .insert(t.recipes)
      .values({
        authorId: author?.id ?? null,
        sourceType: author ? "original" : "imported",
        sourceUrl: author ? null : `https://example.test/recipes/${i}`,
        sourceSite: author ? null : "example.test",
        title: `${title} ${i}`,
        description: `A ${cuisine} take on ${title.toLowerCase()}.`,
        cuisineId: cuisineIds.get(cuisine)!,
        mealType: pick(MEALS),
        servings: 2 + Math.floor(rnd() * 5),
        prepMin: 5 + Math.floor(rnd() * 20),
        cookMin: 10 + Math.floor(rnd() * 80),
        ingredients,
        steps,
        tags: [cuisine.toLowerCase(), pick(PROTEINS)],
        contentHash: exactHash(ingredients.map((x) => x.raw), steps),
      })
      .returning({ id: t.recipes.id });
    recipes.push({ id: r!.id, quality: rnd(), ease: rnd() });
  }

  // Each user rates a subset through the real service, comparing by hidden quality plus personal noise.
  const repo = drizzleRatingRepo(db);
  let completed = 0;
  for (const u of users) {
    const taste = new Map(recipes.map((r) => [r.id, r.quality + (rnd() - 0.5) * 0.4]));
    const ease = new Map(recipes.map((r) => [r.id, r.ease + (rnd() - 0.5) * 0.2]));
    const chosen = [...recipes].sort(() => rnd() - 0.5).slice(0, ratingsPerUser);
    for (const r of chosen) {
      const q = taste.get(r.id)!;
      const bucketOf = (x: number, names: [string, string, string]) => (x > 0.66 ? names[0] : x > 0.33 ? names[1] : names[2]);
      let step = await startRating(repo, u.id, r.id);
      const id = step.sessionId;
      const compare = async () => {
        while (step.prompt.type === "compare") {
          const p = step.prompt;
          const map = p.dimension === "taste" ? taste : ease;
          step = await answerRating(repo, u.id, id, {
            type: "compare",
            answer: map.get(p.recipeId)! > map.get(p.againstRecipeId)! ? "better" : "worse",
          });
        }
      };
      step = await answerRating(repo, u.id, id, { type: "bucket", bucket: bucketOf(q, ["loved", "fine", "not_for_me"]) });
      await compare();
      step = await answerRating(repo, u.id, id, { type: "bucket", bucket: bucketOf(ease.get(r.id)!, ["easy", "medium", "hard"]) });
      await compare();
      step = await answerRating(repo, u.id, id, { type: "cost", level: 1 + Math.floor(rnd() * 5) });
      completed++;
    }
  }

  // A few follows, so the social features have data. Points for follows go through the ledger.
  const { onFollow } = await import("@letmecook/core");
  for (const u of users) {
    for (const v of [...users].sort(() => rnd() - 0.5).slice(0, 4)) {
      if (v.id === u.id) continue;
      const [f] = await db.insert(follows).values({ followerId: u.id, followeeId: v.id }).onConflictDoNothing().returning({ id: follows.id });
      if (f) await repo.appendLedger(onFollow({ followerId: u.id, followeeId: v.id, followId: f.id, alreadyPaid: false }));
    }
  }
  return { users: users.length, recipes: recipes.length, ratings: completed };
}

import { eq } from "drizzle-orm";
function sqlSlug(slug: string) {
  return eq(t.cuisines.slug, slug);
}

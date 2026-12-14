import { createHash } from "node:crypto";
import type { ParsedRecipe } from "./types.js";

/** Cheap duplicate checks, no LLM (PLAN.md 4.3). */

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

/** Same hash = same recipe. Ingredients are sorted so order doesn't matter. */
export function exactHash(ingredients: readonly string[], steps: readonly string[]): string {
  const ing = ingredients.map(norm).sort().join("|");
  const st = steps.map(norm).join("|");
  return createHash("sha256").update(`${ing}\n${st}`).digest("hex");
}

export function recipeHash(r: Pick<ParsedRecipe, "ingredients" | "steps">): string {
  return exactHash(r.ingredients.map((i) => i.raw), r.steps);
}

/** Canonical URL: lowercase host, no www, no fragment, no tracking params, no trailing slash. */
export function canonicalUrl(input: string): string {
  const u = new URL(input);
  u.hash = "";
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  for (const k of [...u.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|ref$|mc_)/i.test(k)) u.searchParams.delete(k);
  }
  u.pathname = u.pathname.replace(/\/+$/, "") || "/";
  return u.toString();
}

function shingles(text: string, k = 4): Set<string> {
  const words = norm(text).split(" ").filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + k <= words.length; i++) out.add(words.slice(i, i + k).join(" "));
  return out;
}

/** Jaccard similarity of 4-word shingles of the steps text, 0-1. */
export function stepSimilarity(a: readonly string[], b: readonly string[]): number {
  const sa = shingles(a.join(" "));
  const sb = shingles(b.join(" "));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const s of sa) if (sb.has(s)) inter++;
  return inter / (sa.size + sb.size - inter);
}

/** Near-verbatim copies are flagged for human review, never blocked. */
export const NEAR_COPY_THRESHOLD = 0.9;
export const isNearVerbatim = (a: readonly string[], b: readonly string[]) => stepSimilarity(a, b) > NEAR_COPY_THRESHOLD;

/** Soft "similar recipes" hint: Jaccard overlap of normalized ingredient names. */
export function ingredientOverlap(a: ParsedRecipe["ingredients"], b: ParsedRecipe["ingredients"]): number {
  const sa = new Set(a.map((i) => norm(i.name)));
  const sb = new Set(b.map((i) => norm(i.name)));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const s of sa) if (sb.has(s)) inter++;
  return inter / (sa.size + sb.size - inter);
}

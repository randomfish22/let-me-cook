import { parseIngredient } from "./ingredients.js";
import type { ParsedRecipe } from "./types.js";

/** Extract a schema.org/Recipe from page HTML (PLAN.md 4.1 step 2). Returns null if none found. */
export function extractJsonLdRecipe(html: string, sourceUrl: string): ParsedRecipe | null {
  const blocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of blocks) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]!.trim());
    } catch {
      continue;
    }
    const node = findRecipe(data);
    if (node) return toParsed(node, sourceUrl);
  }
  return null;
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

function isRecipeType(t: unknown): boolean {
  return Array.isArray(t) ? t.includes("Recipe") : t === "Recipe";
}

function findRecipe(data: unknown): Obj | null {
  if (Array.isArray(data)) {
    for (const d of data) {
      const r = findRecipe(d);
      if (r) return r;
    }
    return null;
  }
  if (!isObj(data)) return null;
  if (isRecipeType(data["@type"])) return data;
  if (data["@graph"]) return findRecipe(data["@graph"]);
  return null;
}

const text = (v: unknown): string | null => {
  if (typeof v === "string") return decode(v.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() || null;
  return null;
};

function decode(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

/** ISO-8601 duration (PT1H30M) to minutes. */
export function durationToMinutes(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = v.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/);
  if (!m) return null;
  const mins = Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return mins > 0 ? mins : null;
}

function steps(v: unknown): string[] {
  if (typeof v === "string") return v.split(/\n+/).map((s) => text(s)).filter((s): s is string => !!s);
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === "string") {
      const t = text(item);
      if (t) out.push(t);
    } else if (isObj(item)) {
      if (item["@type"] === "HowToSection") out.push(...steps(item["itemListElement"]));
      else {
        const t = text(item["text"]) ?? text(item["name"]);
        if (t) out.push(t);
      }
    }
  }
  return out;
}

function yieldToServings(v: unknown): number | null {
  const first = Array.isArray(v) ? v[0] : v;
  if (typeof first === "number") return first;
  if (typeof first === "string") {
    const m = first.match(/\d+/);
    return m ? Number(m[0]) : null;
  }
  return null;
}

function toParsed(n: Obj, sourceUrl: string): ParsedRecipe | null {
  const title = text(n["name"]);
  const rawIngredients = Array.isArray(n["recipeIngredient"]) ? n["recipeIngredient"] : [];
  const ingredients = rawIngredients.map((x) => text(x)).filter((x): x is string => !!x).map(parseIngredient);
  const st = steps(n["recipeInstructions"]);
  if (!title || ingredients.length === 0 || st.length === 0) return null;

  const cuisine = n["recipeCuisine"];
  return {
    title,
    description: text(n["description"]),
    servings: yieldToServings(n["recipeYield"]),
    prepMin: durationToMinutes(n["prepTime"]),
    cookMin: durationToMinutes(n["cookTime"]),
    cuisine: text(Array.isArray(cuisine) ? cuisine[0] : cuisine),
    ingredients,
    steps: st,
    sourceUrl,
    sourceSite: new URL(sourceUrl).hostname.replace(/^www\./, ""),
    hasImages: false,
    method: "json-ld",
    lowConfidence: false,
  };
}

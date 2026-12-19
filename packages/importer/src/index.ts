import { extractJsonLdRecipe } from "./jsonld.js";
import { fetchPage, type FetchOptions } from "./fetch.js";
import type { ParsedRecipe } from "./types.js";

export * from "./types.js";
export * from "./ssrf.js";
export * from "./ingredients.js";
export * from "./jsonld.js";
export * from "./dedupe.js";
export * from "./fetch.js";
export * from "./safeFetch.js";

export type ImportOutcome =
  | { ok: true; recipe: ParsedRecipe }
  /** No structured data: the app can run the LLM fallback (flagged low_confidence) on `html`. */
  | { ok: false; reason: "no_structured_data"; html: string; finalUrl: string };

/** URL -> structured recipe via JSON-LD. The LLM fallback and step rewrite live in the app layer. */
export async function importFromUrl(url: string, opts?: FetchOptions): Promise<ImportOutcome> {
  const { html, finalUrl } = await fetchPage(url, opts);
  const recipe = extractJsonLdRecipe(html, finalUrl);
  return recipe ? { ok: true, recipe } : { ok: false, reason: "no_structured_data", html, finalUrl };
}
export * from "./claims.js";
export * from "./text.js";

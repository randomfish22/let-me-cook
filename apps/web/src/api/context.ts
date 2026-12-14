import type { Db } from "../db/types.js";
import { HttpError } from "./http.js";

export interface ApiContext {
  /** Importer overrides, used by tests and to plug in an LLM step rewriter. */
  importer?: {
    fetchImpl?: typeof fetch;
    resolve?: (host: string) => Promise<string[]>;
    /** DNS TXT lookup for domain claims. Defaults to node:dns. */
    resolveTxt?: (domain: string) => Promise<string[][]>;
    /** Rewrite steps in our own words (PLAN.md 4.1 step 5). Not provided: steps are stored as parsed. */
    rewriteSteps?: (steps: string[]) => Promise<string[]>;
    /** LLM fallback when a page has no structured data. Results are flagged low confidence. */
    extractRecipe?: (pageText: string, url: string) => Promise<import("@letmecook/importer").ParsedRecipe | null>;
  };
  db: Db;
  /** Returns the signed-in user's id, or null. Wired to Auth.js in the app, to a stub in tests. */
  getUserId(req: Request): Promise<string | null>;
}

export async function requireUser(ctx: ApiContext, req: Request): Promise<string> {
  const id = await ctx.getUserId(req);
  if (!id) throw new HttpError(401, "unauthorized", "Sign in to continue");
  return id;
}

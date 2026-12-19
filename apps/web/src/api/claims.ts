import { DomainClaimCreate } from "@letmecook/contract";
import {
  assertPublicHost, canonicalUrl, checkDnsRecords, checkFile, checkMeta, exactHash, fetchPage, generateToken, homepageUrl,
  importFromUrl, instructionsFor, readCapped, safeFetch, normalizeDomain, parseSafeUrl, parseSitemap, sameSite, wellKnownUrl, type ClaimMethod,
} from "@letmecook/importer";
import { lookup, resolveTxt } from "node:dns/promises";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import * as t from "../db/schema.js";
import { cuisineIdFor, deriveTags } from "../db/autoTags.js";
import { requireUser, type ApiContext } from "./context.js";
import { HttpError, body, handle, json } from "./http.js";
import { rateLimit } from "./rateLimit.js";
import { capParsed } from "./imports.js";

const MAX_VERIFIED_DOMAINS_PER_USER = 3;
const MAX_BULK_URLS = 50;
const BulkInput = z.object({ urls: z.array(z.string().max(2048).url()).max(MAX_BULK_URLS).optional() });

const view = (c: typeof t.domainClaims.$inferSelect) => ({
  id: c.id, domain: c.domain, method: c.method, token: c.token, status: c.status,
  instructions: instructionsFor(c.method as ClaimMethod, c.domain, c.token),
});

async function ownClaim(ctx: ApiContext, userId: string, id: string) {
  const [c] = await ctx.db.select().from(t.domainClaims).where(and(eq(t.domainClaims.id, id), eq(t.domainClaims.userId, userId)));
  if (!c) throw new HttpError(404, "not_found", "Claim not found");
  return c;
}

async function proofHolds(ctx: ApiContext, claim: typeof t.domainClaims.$inferSelect): Promise<boolean> {
  const opts = { fetchImpl: ctx.importer?.fetchImpl, resolve: ctx.importer?.resolve };
  try {
    if (claim.method === "dns") {
      const lookup = ctx.importer?.resolveTxt ?? ((d: string) => resolveTxt(d));
      return checkDnsRecords(await lookup(claim.domain), claim.token);
    }
    if (claim.method === "meta") return checkMeta((await fetchPage(homepageUrl(claim.domain), opts)).html, claim.token);
    return checkFile(await fetchText(wellKnownUrl(claim.domain), opts), claim.token);
  } catch {
    return false;
  }
}

/**
 * The well-known file and sitemaps aren't HTML, so they can't go through the HTML-only page fetcher.
 * Same protections: public addresses checked at connect time, no redirects, a time and size cap.
 */
async function fetchText(
  url: string,
  opts: { fetchImpl?: typeof fetch; resolve?: (h: string) => Promise<string[]> },
  maxBytes = 10_000,
): Promise<string> {
  const u = parseSafeUrl(url);
  await assertPublicHost(u.hostname.replace(/^\[|\]$/g, ""), opts.resolve ?? (async (h) => (await lookup(h, { all: true })).map((a) => a.address)));
  const res = await (opts.fetchImpl ?? safeFetch)(u, { redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error("not found");
  return readCapped(res, maxBytes);
}

export const claimHandlers = (ctx: ApiContext) => ({
  create: (req: Request) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "claimCreate", userId);
      const input = await body(req, DomainClaimCreate);
      let domain: string;
      try {
        domain = normalizeDomain(input.domain);
      } catch {
        throw new HttpError(400, "invalid_request", "That doesn't look like a domain");
      }
      const [taken] = await ctx.db.select({ id: t.domainClaims.id }).from(t.domainClaims).where(and(eq(t.domainClaims.domain, domain), eq(t.domainClaims.status, "verified")));
      if (taken) throw new HttpError(409, "domain_claimed", "This domain already has a verified owner. Contact us if that's a mistake.");
      const [row] = await ctx.db.insert(t.domainClaims).values({ userId, domain, method: input.method, token: generateToken() }).returning();
      return json(view(row!), 201);
    }),

  verify: (req: Request, id: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "claimVerify", userId);
      const claim = await ownClaim(ctx, userId, id);
      if (claim.status === "verified") return json(view(claim));
      const [{ n }] = (await ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(t.domainClaims)
        .where(and(eq(t.domainClaims.userId, userId), eq(t.domainClaims.status, "verified")))) as [{ n: number }];
      if (n >= MAX_VERIFIED_DOMAINS_PER_USER) throw new HttpError(409, "claim_limit", `You can verify up to ${MAX_VERIFIED_DOMAINS_PER_USER} domains.`);
      if (!(await proofHolds(ctx, claim))) throw new HttpError(422, "not_verified", "We couldn't find the proof yet. DNS changes can take a while to spread.");
      try {
        const [row] = await ctx.db.update(t.domainClaims).set({ status: "verified", verifiedAt: new Date() }).where(eq(t.domainClaims.id, id)).returning();
        return json(view(row!));
      } catch {
        // The partial unique index means someone else verified this domain first.
        throw new HttpError(409, "domain_claimed", "This domain already has a verified owner.");
      }
    }),

  /** Bulk import for a verified owner: the given URLs, or everything in the sitemap. Credited, no publish points. */
  bulkImport: (req: Request, id: string) =>
    handle(async () => {
      const userId = await requireUser(ctx, req);
      await rateLimit(ctx.db, "claimImport", userId);
      const claim = await ownClaim(ctx, userId, id);
      if (claim.status !== "verified") throw new HttpError(403, "not_verified", "Verify the domain first");
      // Re-check: if the proof lapsed, credit is suspended (PLAN.md 4.4).
      if (!(await proofHolds(ctx, claim))) {
        await ctx.db.update(t.domainClaims).set({ status: "suspended" }).where(eq(t.domainClaims.id, id));
        throw new HttpError(403, "suspended", "We can no longer see your verification, so imports are paused.");
      }
      const { urls: given } = await body(req, BulkInput);
      const urls = (given ?? (await sitemapUrls(ctx, claim.domain))).slice(0, MAX_BULK_URLS);
      const results: { url: string; status: "imported" | "duplicate" | "skipped" | "failed"; recipeId?: string; reason?: string }[] = [];

      for (const url of urls) {
        if (!sameSite(url, claim.domain)) { results.push({ url, status: "skipped", reason: "Not on your domain" }); continue; }
        const [existing] = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.canonicalUrl, canonicalUrl(url)));
        if (existing) { results.push({ url, status: "duplicate", recipeId: existing.id }); continue; }
        try {
          const out = await importFromUrl(url, { fetchImpl: ctx.importer?.fetchImpl, resolve: ctx.importer?.resolve });
          if (!out.ok) { results.push({ url, status: "failed", reason: "No structured recipe on the page" }); continue; }
          const r = capParsed(out.recipe);
          const hash = exactHash(r.ingredients.map((i) => i.raw), r.steps);
          const [dupe] = await ctx.db.select({ id: t.recipes.id }).from(t.recipes).where(eq(t.recipes.contentHash, hash));
          if (dupe) { results.push({ url, status: "duplicate", recipeId: dupe.id }); continue; }
          const derived = deriveTags({ ...r, mealType: null });
          const [row] = await ctx.db
            .insert(t.recipes)
            .values({
              authorId: userId, importedBy: userId, sourceType: "imported_verified",
              sourceUrl: url, canonicalUrl: canonicalUrl(url), sourceSite: claim.domain,
              title: r.title, description: r.description, mealType: derived.mealType,
              cuisineId: await cuisineIdFor(ctx.db, derived.cuisine), dietary: derived.dietary, autoTags: derived.autoTags,
              servings: r.servings, prepMin: r.prepMin, cookMin: r.cookMin,
              ingredients: r.ingredients, steps: r.steps, tags: [], contentHash: hash,
            })
            .returning({ id: t.recipes.id });
          results.push({ url, status: "imported", recipeId: row!.id });
        } catch (e) {
          results.push({ url, status: "failed", reason: e instanceof Error ? e.message : "Import failed" });
        }
      }
      return json({ results });
    }),
});

async function sitemapUrls(ctx: ApiContext, domain: string): Promise<string[]> {
  const opts = { fetchImpl: ctx.importer?.fetchImpl, resolve: ctx.importer?.resolve };
  const found: string[] = [];
  const queue = [`https://${domain}/sitemap.xml`];
  const seen = new Set<string>();
  while (queue.length && found.length < MAX_BULK_URLS && seen.size < 5) {
    const next = queue.shift()!;
    if (seen.has(next)) continue;
    seen.add(next);
    try {
      const xml = await fetchText(next, opts, 2_000_000);
      const parsed = parseSitemap(xml, domain);
      found.push(...parsed.urls);
      queue.push(...parsed.sitemaps);
    } catch {
      /* a missing sitemap just means nothing to import */
    }
  }
  return found;
}

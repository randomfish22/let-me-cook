# Let Me Cook: Development Plan

Beli-style relative ranking, applied to recipes. Three independent scores (Taste, Ease, Cost), recipe import from links, profiles, follows, discovery, and a chef progression system.

This plan covers **logic and backend**. The UI is built separately (by GPT), so the plan is built around a stable API contract and a headless core.

---

## 1. Guiding decisions

| Decision | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere | One language for core logic, API, and UI; GPT is strong at it |
| Framework | Next.js (App Router) | API routes and React UI in one repo. The UI can be swapped or rebuilt without touching logic |
| DB | PostgreSQL + Drizzle ORM | Relational fits follows, rankings, and ledgers. Full-text search and `pg_trgm` are built in |
| Auth | Auth.js (email magic link + Google) | Cheap, standard |
| Validation / contract | Zod schemas, with OpenAPI generated from them | Single source of truth for the UI builder |
| Tests | Vitest | Core logic is pure and heavily unit tested |
| Jobs | Postgres-backed queue (pg-boss) | Recompute scores, import recipes, award points, with no extra infra |
| Hosting | Neon Postgres (free) + Vercel Hobby for dev/beta; Vercel Pro (~$20/mo) at public launch | Near-zero cost until real traffic. See cost notes below |

### How this stays UI-agnostic
```
let-me-cook/
  packages/
    core/        # PURE logic: ranking, scoring, sorting, points, tiers. No DB, no HTTP.
    importer/    # URL -> structured recipe. No DB.
    contract/    # Zod schemas + TS types + generated OpenAPI. The UI's source of truth.
  apps/
    web/         # Next.js: route handlers (API), DB access, auth. Thin; calls core.
  docs/
    API.md       # Human-readable endpoint guide for the UI builder
    UI-HANDOFF.md# Screens, states, and which endpoint feeds each
```
Rules for GPT's UI work: it only imports from `packages/contract`, only talks to `/api/*`, and never re-implements scoring. Every endpoint returns display-ready data (score values, labels, tier names), so the UI never computes anything.

---

## 2. The rating system (the heart of the product)

### 2.1 Mechanism: a complete rating = three answers
A **complete rating** answers all three criteria. Taste and Ease are relative (ranked against the user's other recipes). Cost is a simple dollar-sign pick, because people can't reliably remember what old recipes cost.

| Criterion | Input | Relative? |
|---|---|---|
| **Taste** | Bucket (loved / fine / not for me), then comparisons | Yes, ranked list |
| **Ease** | Bucket (easy / medium / hard), then comparisons | Yes, ranked list |
| **Cost** | **$ to $$$$$** (1-5 dollar signs) | No, absolute pick |

**Taste and Ease flow (same mechanism, one ranked list each per user):**
1. **Bucket first** (1 tap). This narrows where the recipe lands and cuts comparisons.
2. **Binary insertion** inside that bucket: compare the new recipe against the median recipe in the bucket, then halve the range each time. About log2(n) comparisons, so about 4-6 for a 30-recipe bucket.
3. Allow **"too tough to call"** (treated as a tie, same rank slot) and **"skip"** (can't compare this one, move to a different comparison).
4. Insert, then recompute that user's scores for the list.

**Cost flow:** one tap on $-$$$$$. No comparisons. Hint: "Consider ingredient prices, how common they are, and how much you had to buy." Suggested labels: $ = pantry staples, $$$$$ = splurge.

**Completion rule:** a rating only "counts" (shows up in scores, earns points) once all three answers are in. The UI can let someone leave midway, and the server keeps the unfinished session as a draft for a limited time, but nothing is published or paid until it's complete. This also stops partial-rating point farming.

**Comparison prompts are criterion-specific, with hint text:**
- Taste: "Purely which tasted better."
- Ease: "Which was easier? Consider technique, special tools, total time, and hands-on attention." One tap, no sub-scores.

### 2.2 Turning answers into scores
**Taste and Ease:** for a user's list with `n` items, the item at position `i` (0 = best) in bucket `b` gets a 0-10 score. Each bucket owns a band, for example Loved 6.7-10, Fine 3.4-6.6, Not for me 0-3.3. Within the band, items are spaced evenly by rank. This is how Beli does it.

**Cost:** each dollar level also maps to a 0-10 scale, but only **internally**, so cost can be blended with Taste and Ease: $ = 10, $$ = 7.5, $$$ = 5, $$$$ = 2.5, $$$$$ = 0. This number is never shown to users and never returned by the API.

Conventions so "higher = better" on every axis:
- Taste: 10 = tastiest
- Ease: 10 = easiest
- Cost: 10 = cheapest (internal only). **Externally, cost is always shown as dollar signs**: the average level across raters, e.g. "$$" or "$$$".

This keeps sorting and combining trivial.

### 2.3 Global recipe score (aggregated across users)
A user's score is only meaningful relative to that user's own list, so naive averaging is shaky. Approach:
1. Use each rater's **percentile-based score** (above), which is already normalized to their own taste.
2. **Every rating counts equally.** One member, one rating per recipe, and nobody's rating weighs more than anyone else's. No weighting by followers, tier, activity or account age.
3. **Bayesian shrinkage** toward the global mean: `score = (C*m + sum(s_i)) / (C + n)`, which only protects against tiny sample sizes and does not weight any person, so a recipe with one 10 doesn't beat one with 200 solid 8.7s. Show "N ratings" and hide the score until at least 3 ratings (otherwise show "New").
4. Stored per recipe per dimension: `score`, `rating_count`, `updated_at`. Recomputed by a background job on rating change (debounced), with incremental updates when cheap.

### 2.4 Re-ranking
Users can change their mind: "re-rank this recipe" removes and re-inserts it. Users can also drag-reorder their own list, which changes the position directly. Both emit events so global scores recompute.

### 2.5 Combined criteria (the sort/filter feature)
Generic **weighted blend** instead of hardcoded combos:

```
blend = (wT*Taste + wE*Ease + wC*Cost) / (wT + wE + wC)
```
- Weights are 0-1 (or off). Taste+Ease with Cost off = `wT=1, wE=1, wC=0`.
- Presets for the UI as one-tap chips: "Tasty + Easy", "Tasty + Cheap", "Easy + Cheap", "Weeknight Hero" (all three), "Dealer's choice".
- Optional **"must be at least X"** thresholds per dimension (Taste and Ease as a minimum score; Cost as a maximum dollar level, e.g. "$$ or cheaper").
- Recipes missing a requested dimension are excluded or down-ranked. Use the Bayesian prior so sparse recipes don't dominate.
- The blend output is the **overall 1-10 score** shown to the user for that search. It uses Cost's internal 0-10 value, so cost genuinely moves the overall number even though cost itself is displayed as $ signs.
- The same blend function works on global scores, a friend's scores, or your own. One function in `core`.

---

## 3. Data model (core tables)

```
users            id, handle, display_name, bio, avatar_url, created_at
profiles_stats   user_id, points, tier_id, followers_count, following_count (denormalized)
recipes          id, author_id?, source_type (original|imported|imported_verified), source_url?, source_site?,
                 title, description, cuisine_id, meal_type, servings, prep_min, cook_min,
                 ingredients jsonb, steps jsonb, tags[], status, created_at
                 -- no image columns for imported recipes
recipe_scores    recipe_id, dimension (taste|ease|cost), score, rating_count, updated_at
cuisines         id, name, slug   (Mexican, Italian, Sandwich...)  -- also a "type" tag
user_rankings    user_id, recipe_id, dimension (taste|ease), bucket, position, score, created_at, updated_at
user_cost_votes  user_id, recipe_id, price_level (1-5), created_at
user_ratings     user_id, recipe_id, completed_at   -- row exists only once all 3 criteria are answered
                 (unique user+recipe+dimension; position kept dense via fractional index or reindex)
ranking_events   id, user_id, recipe_id, dimension, comparisons jsonb, created_at   -- audit and anti-gaming
user_lists       id, user_id, name, kind (want_to_cook|cooked|custom), ...  + list_items
follows          follower_id, followee_id, created_at
domain_claims    id, user_id, domain, method (dns|meta|file), token, verified_at, status
points_ledger    id, user_id, delta, reason, ref_type, ref_id, created_at   -- append-only
tiers            id, name, min_points, order
imports          id, url, user_id, status, parsed jsonb, error, created_at
```
Notes:
- `position` uses a **fractional index** (or a gap-based int) so inserts don't rewrite the whole list.
- Points live in an **append-only ledger**. `profiles_stats.points` is a cached sum. Anything can be audited or re-derived.
- Cuisine/meal-type views come from `recipes.cuisine_id` plus the user's rankings. The profile can show per-cuisine ranked lists, with each list's order derived from the user's overall Taste ranking filtered by cuisine. The user doesn't re-rank per cuisine.

---

## 4. Recipe import from links

### 4.1 Pipeline (`packages/importer`)
1. **Fetch** the URL server-side with a polite user agent, timeout, size cap, redirect limit, and SSRF protection (block private IP ranges and non-http(s)). Respect `robots.txt` and rate-limit per domain.
2. **Extract structured data first**: most recipe sites publish `schema.org/Recipe` as JSON-LD (also microdata). This gives name, `recipeIngredient`, `recipeInstructions`, times, yield, and cuisine, with high accuracy at no AI cost.
3. **Fallback**: if no structured data, strip the page to readable text (Readability-style) and run an LLM extraction with a strict JSON schema. Flag it as `low_confidence` so the UI can ask the user to review.
4. **Normalize ingredients**: parse into `{quantity, unit, name, note}` (e.g., "2 cups flour, sifted"). Keep the raw line too.
5. **Simplify instructions**: condense to short numbered steps **in our own words** (LLM rewrite). See legal note.
6. **Dedupe**: canonical URL plus a title/ingredient fingerprint. If the recipe already exists, route the user to the existing recipe so ratings pool.
7. **User review screen**: always show a preview with editable fields before saving. This fixes parser errors and is also good legal hygiene.

### 4.2 Legal and policy (not legal advice; get a lawyer to confirm before launch)
- Ingredient lists and bare facts (times, yields) are generally not protected by copyright. Descriptive text, stories, photos, and the *expressive wording* of steps can be. Hence: **no images, no blog prose, rewrite steps in our own words**.
- Always store and display **source attribution + a link back** ("Original recipe at example.com"). This is also good for the site's goodwill.
- Don't hotlink or cache images. Honor `robots.txt` and site ToS where they forbid scraping. Add a **takedown path** and an opt-out list of domains.
- Keep a `source_url` and don't present the imported recipe as the user's authored work. Points are never awarded for importing someone else's recipe, only for rating it (see anti-abuse).

### 4.3 Authorship rule
- **Typed-in recipes are "original"** (`source_type = original`) and the author is credited. Only these earn author points.
- **Imported recipes are never credited to the importer** (`source_type = imported`). Importers can still rate them, list them and cook them.
- **Different method = different recipe.** Baked vs. fried, a swapped ingredient, a different technique: all legitimately distinct, and all allowed.

#### Duplicate handling (cheap, no LLM)
| Check | How | Action | Cost |
|---|---|---|---|
| **Exact duplicate** | Normalize (lowercase, strip punctuation/whitespace, sort ingredients), then hash ingredients + steps. Same hash = same recipe | **Block**, and link the user to the existing recipe | Free (a hash lookup) |
| **Near-verbatim copy** | Compare step *wording* against existing imported/known recipes with text shingling (MinHash or Postgres `pg_trgm`). Only fires at a very high threshold (e.g. >90% identical wording), which means copy-paste with tiny tweaks | **Don't block.** Publish it, but flag it for a human to glance at it. Also lets the original owner or others report it | Free (database math) |
| **Same dish, different recipe** | Not checked at all | Allowed. Optional soft "similar recipes" suggestion at create time, using ingredient overlap | Free |

No LLM involvement, so no meaningful cost. The incentive to cheat is also low: publishing earns only 1 capped point, and the real points only come from other real members rating the recipe. Reporting and takedown (section 4.2) handles the rare plagiarist.

### 4.4 Claiming your own website (verified import)
For bloggers who want to bring their whole site, copy the Google Search Console model, which is the proven pattern:
1. User enters their domain and gets a unique token.
2. They prove control with **any one of**: a DNS TXT record (strongest), a `<meta name="letmecook-verify">` tag on the homepage, or a file at `/.well-known/letmecook-verify.txt`.
3. We check it. A verified claim is stored in `domain_claims` (one active owner per domain).
4. Verified owners can **bulk import** their site (via sitemap or JSON-LD crawl). Those recipes are marked `source_type = imported_verified`, the author is credited, and they get a "verified author" badge with the link back kept.
5. Anti-abuse: a user can claim only a few domains. Claim disputes go through a manual review. Verification is re-checked periodically, and if it lapses the credit is suspended. Verified-import recipes earn points when rated, like original recipes. Since imports earn no publish points, bulk imports cannot farm points.

### 4.5 Endpoint behavior
`POST /api/imports {url}` returns a draft recipe (or `202 + job id` if slow). `POST /api/imports/:id/confirm {edits}` creates the recipe.

---

## 5. Social, profiles, and discovery

### 5.1 Profiles
- Overall ranked lists for **Taste / Ease / Cost** with scores.
- **By cuisine / meal type** views (Mexican, Italian, Sandwich, ...).
- "Want to cook" list, "Cooked" list, custom lists.
- Authored recipes, tier badge, points, follower and following counts.
- Public by default, with a per-list privacy toggle (public / followers / private) from day one. Retrofitting privacy is painful.

### 5.2 Follows and feed
- `follow` / `unfollow`. Activity feed = fan-out-on-read at first (query follows' recent `user_rankings` and new recipes), moving to fan-out-on-write only if needed.
- Feed items: "Maya ranked Chicken Tikka #3 in Taste", "Sam published a recipe".
- Optional **taste-match %** with a friend: compare overlapping rated recipes (Spearman or Kendall rank correlation in `core`). Great for "see friends' ratings" and discovery.

### 5.3 Discovery
Layered, simplest first:
1. **Browse and sort**: filter by cuisine, meal type, time, tags, and dietary flags; sort by any single dimension or a blend (section 2.5). Full-text search via Postgres.
2. **Trending**: recent rating velocity, time-decayed.
3. **Friends' picks**: top-ranked by people you follow.
4. **"For you"**: collaborative filtering light. Weight other users' ratings by taste-match with you, and predict your score for unrated recipes. Start with a neighbor-based approach (top-K most similar users), which is simple and explainable ("Because you and Maya both ranked X high"). Cold start falls back to global scores plus cuisine preferences.

---

## 6. Progression and points

### 6.1 Chef tiers (editable data in the `tiers` table, not hardcoded)
1. First-Time Chef
2. Microwave Master
3. Fast Food Cook
4. Line Cook
5. Home Cook
6. Weeknight Warrior
7. Short-Order Cook
8. Sous Chef
9. Chef de Cuisine
10. Executive Chef
11. Head Chef
12. Michelin Star Chef

Thresholds are on a gentle curve, early tiers in days and later ones in months. Tune with data. Tier names and art are cosmetic, so GPT can restyle them freely.

### 6.2 Points hierarchy (most to least valuable)
1. **Your recipe gets rated (biggest).** Each time another member rates a recipe you wrote, you earn points. The amount depends on which **Taste bucket** they put it in. Rating = they cooked it, so a rating is the "kudos".
2. **Taste followers (second).** Following someone *is* the good-taste vote (section 6.3).
3. **Publishing a recipe, and completing ratings yourself (lowest): 1 point each, capped.**

Points that matter arrive when other people respond to your recipe. Publishing is only a token amount.

**Nothing is ever negative.** No dislikes, downvotes or penalties. Even the lowest bucket earns the author something, since being cooked at all is engagement. A giver can *withdraw* a contribution (unfollow, delete or change a rating), which removes or adjusts what it granted, and totals floor at zero.

Rough starting weights, to be tuned (one config file):

| Action | Points to the recipient |
|---|---|
| Someone rates your recipe **Loved** | 15 |
| Someone rates your recipe **Fine** | 8 |
| Someone rates your recipe **Not for me** | 3 |
| New follower | 8 (flat) |
| You publish an original recipe | 1 (cap ~3/day; see below) |
| You complete a rating (all three criteria, once per recipe) | 1 (cap ~10/day) |

Payouts to an author use only the **Taste bucket** of a *completed* rating. Ease and Cost answers are required to complete a rating but do not change the author payout.

**Publishing is worth a token 1 point**, enough to encourage people to add recipes from day one, but too small and too capped (around 3 a day) to reward copy-and-tweak plagiarism. It is paid only once the recipe passes the basic quality check (minimum ingredients and steps) and is not flagged by the near-verbatim copy check (4.3). Imported recipes and verified-site bulk imports earn no publish points.

**One payout per source, and nothing else.** Each source pays once: one rating per user per recipe, one follow per pair. Re-rating or re-following doesn't pay again. There are no per-person caps, no weighting by activity or account age, and no discounting. Every member's rating and follow is worth exactly the same.

Because tiers are driven by the top two rows, a user who only rates a lot stalls at the low tiers. That is intended.

### 6.3 Taste = follow
One button, **Follow**. It does double duty: their ratings show up in your feed, and it counts as vouching for their taste.

How the loop works: view a profile, see their ratings, cook the recipes, and if you agree, follow. If your experience changes, unfollow, and the points go away.

**Rules:**
- No eligibility gate. Anyone can follow after seeing a single rating.
- Every follow is worth the same flat amount, from anyone. Re-following doesn't pay again.
- Follower count is also a discovery signal (a user with more followers is surfaced as someone with well-liked taste), but it does **not** change how much their ratings count in scores.
- **Taste match %** ("you and Maya agree on 4 of 5 recipes") is shown on profiles as an informational hint to help people decide who to follow. It gates nothing.

### 6.4 Cooking is assumed, not verified
Rating means you cooked it; that's the premise of the site. There is no proof or checkbox, and any member can rate any recipe. All ratings weigh the same in global scores.

### 6.5 Anti-abuse
- **Account creation hardening** (limits creation only; never weights anyone): a verified email is required to rate, follow or publish; disposable-email domains are blocked; signups are rate limited per IP and per device; Cloudflare Turnstile (free) bot check at signup; honeypot form field.
- **Flag, do not punish:** burst detection (e.g. many new accounts all following or rating the same user) sends clusters to a review queue. Because every award is in the ledger, a moderator can reverse a whole cluster at once.
- Phone verification is deferred and only added if abuse shows up.
- Daily caps on the 1-point sources (publishing and completing ratings), and an append-only **ledger** with reasons, so moderation can reverse awards.
- Self-follows are blocked. Self-rating your own recipe is allowed but excluded from your own points.
- Report/flag on recipes and users, with a moderation queue.

All points logic lives in `packages/core/points`, as pure functions from events to ledger deltas, so it can be tuned and unit tested without touching the DB.

## 7. API surface (contract for the UI)

REST + JSON, versioned `/api/v1`. Documented in `docs/API.md`, with a typed client generated from `packages/contract`.

```
Auth       POST /auth/*  (Auth.js)
Users      GET  /users/:handle            GET /users/:handle/rankings?dimension&cuisine
           PATCH /me                      GET /me/feed
Follows    POST/DELETE /users/:id/follow  GET /users/:id/followers|following
Recipes    GET /recipes?q&cuisine&sort&weights&min     GET /recipes/:id
           POST /recipes                  PATCH /recipes/:id
Imports    POST /imports                  POST /imports/:id/confirm
Rating     POST /ratings/start     {recipeId}                      -> first prompt (taste bucket)
           POST /ratings/answer    {sessionId, answer}             -> next prompt | cost prompt | complete
           (taste/ease: bucket then comparisons; cost: price 1-5)
           DELETE /ratings/:recipeId       POST /ratings/:recipeId/rerank   (redo taste or ease)
Lists      CRUD /lists, /lists/:id/items
Taste      GET /users/:id/taste-match   (follow/unfollow = taste vote)
Domains    POST /domain-claims   POST /domain-claims/:id/verify   POST /domain-claims/:id/import
Discovery  GET /discover/trending | friends | for-you | similar/:recipeId
Progress   GET /me/progress  (points, tier, next tier, recent ledger)
```
The **rating flow is a stateful session** (start, answer, answer, done). The server holds the insertion cursor, so the UI is just "show two recipes, send which won". That keeps the algorithm out of the UI.

---

## 8. Build phases

**Phase 0: Foundation (days)**
Monorepo, TypeScript, Drizzle + Postgres, Auth.js, CI, Vitest, seed script with fake users and ~100 recipes.

**Phase 1: Core ranking engine (the riskiest, most important piece)**
`core/ranking`: bucket + binary insertion for Taste and Ease, ties, skips, re-rank, score mapping; Cost $-$$$$$ mapping; rating completion rule. `core/scoring`: Bayesian aggregation, blend function. Heavy unit and property tests (e.g., insertion always yields a consistent total order; scores are monotonic with rank). Rating session endpoints.

**Phase 2: Recipes + Import**
Recipe CRUD, ingredient parser, JSON-LD importer, LLM fallback, preview/confirm flow, dedupe, attribution.

**Phase 3: Profiles, lists, cuisines**
Rankings views per criterion and cuisine, want-to-cook / custom lists, privacy settings.

**Phase 4: Social**
Follows, feed, taste-match, friends' ratings on recipe pages.

**Phase 5: Discovery**
Search and filters, blend sort + presets, trending, friends' picks, "For you".

**Phase 6: Progression**
Points ledger, tiers, rating-based author points, anti-abuse, progress endpoint.

**Phase 7: Hardening and launch**
Rate limiting, moderation/reporting, takedown flow, observability, performance (indexes, caching of recipe_scores), privacy/ToS pages, load test.

**UI handoff checkpoints:** after Phase 1 (rating flow), Phase 2 (import), and Phase 5 (browse), publish `docs/UI-HANDOFF.md` updates so GPT can build screens in parallel with backend work. Mock data and a seeded dev environment make this possible.

---

## 9. Decisions log and remaining questions

**Decided**
- Rating uses **buckets first**, then binary insertion.
- Authorship credit only for recipes typed in, or imported from a **verified owned domain** (4.4). Plain imports are never credited to the importer.
- Anyone can rate any recipe; cooking is assumed, with no proof or flag.
- Duplicates: block only exact matches; near-verbatim copies are flagged, not blocked; different methods are always allowed. No LLM involved (4.3).
- Taste vote = follow. Revocable, no eligibility gate, flat points, every follow equal.
- Points hierarchy: others rating your recipe (by Taste bucket) >> followers >> 1 pt each for publishing (capped) and completing a rating. Nothing is ever negative (6.2).
- Cost is a 1-5 dollar-sign pick, shown externally only as $ signs (internal 0-10 value used only for blended overall scores). No per-person weighting anywhere: every rating and follow counts equally; only one payout per source.
- Cost is a 1-5 dollar-sign pick, not a comparison. Taste and Ease use buckets plus comparisons. A rating needs all three to count.

**Still open (defaults assumed)**
1. **Dietary tags:** tag field now, filters later.
2. **Edits to imported recipes:** importer can edit, others can suggest.
3. **Tier thresholds:** set after seeing real point flow in beta.

## 10. Cost-effective hosting and running costs

Approximate and worth re-checking at launch, since vendor pricing changes.

| Stage | Setup | Est. monthly |
|---|---|---|
| Build / private beta | Neon free Postgres, Vercel Hobby (non-commercial), Resend free email tier, Auth.js | ~$0 |
| Public launch | Vercel Pro, Neon paid tier (usage-based), Resend | ~$25-50 |
| Growth | Same, or move to a single VPS (e.g. Hetzner) with Postgres, if the bill climbs | scale as needed |

Why this over alternatives: serverless with a free tier means you pay nothing while building and the only fixed cost arrives with real users. A VPS is cheapest at steady load but adds server maintenance, so it makes sense later, not now. Because the logic lives in `packages/core` and Postgres is standard, moving hosts later is cheap.

**Keeping LLM cost near zero:** most imports are handled by free JSON-LD parsing with no LLM. Only the fallback extraction and the "rewrite steps in our words" step call a small, cheap model, and results are cached by URL so each recipe is processed once. Expect fractions of a cent per import. Add per-user daily import limits.

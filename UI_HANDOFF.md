# Let Me Cook: UI build handoff

You are building the web UI for Let Me Cook, a recipe rating site with Beli-style relative ranking. The backend is done: a pure logic core, a recipe importer, a typed contract and a versioned JSON API, with 134 passing tests. Your job is the screens. Read this whole file before writing code.

Read these too, in this order:
1. `PLAN.md` (the product spec; sections 2, 5, 6 and 7 matter most for the UI)
2. `packages/contract/src/index.ts` (every request and response type)
3. `docs/API.md` (endpoint guide)

---

## 1. Rules

1. **Branch.** Work on a new branch `feat/web-ui`, created from `feat/core-ranking-engine`. Never commit to `main` or `feat/core-ranking-engine`.
2. **Where UI code lives.** Everything goes in `apps/web`: pages and layouts under `apps/web/src/app/` (App Router), components under `apps/web/src/components/`, a small API client under `apps/web/src/lib/`. Do not move or rename existing files.
3. **Do not modify** `packages/core`, `packages/importer` or `packages/contract`, and do not change the existing route handlers in `apps/web/src/app/api/**`, `apps/web/src/api/**`, `apps/web/src/server/**`, `apps/web/src/services/**` or `apps/web/src/db/**` (schema, migrations).
4. **Need an API change? Flag it, don't build it.** If a screen needs data or an endpoint that doesn't exist, write it down in `UI_API_REQUESTS.md` at the repo root (endpoint, method, request, response, why), work around it in the UI if you reasonably can, and keep going. Known gaps are listed in section 6.
5. **Types come from the contract.** Import schemas and types from `@letmecook/contract`. Do not hand-write duplicate response types. Use `z.infer<typeof X>` where a type isn't exported.
6. **The UI never computes scores.** No ranking, scoring, blending, Bayesian math or point math in the UI. Show what the API returns. Do not import from `@letmecook/core` in UI code.
7. **Cost is always dollar signs** (`"$"` to `"$$$$$"`), never a number. Scores are 0-10 with one decimal, and `null` means show the `label` (for example "New").
8. **The rating flow is server-driven.** Render whatever `prompt` the server sends and post back one answer. Never decide the next comparison yourself.
9. **No recipe images for imported recipes.** Show the attribution line and a link to `sourceUrl` instead.
10. **Dependencies.** You may add UI dependencies to `apps/web/package.json` only (styling, icons, data fetching). Keep them modest. Commit the updated `pnpm-lock.yaml`.
11. **Before handing back**, all of these must pass from the repo root:
    ```
    pnpm install --frozen-lockfile
    pnpm typecheck
    pnpm test
    pnpm --filter @letmecook/web build
    ```
    This is exactly what CI runs (`.github/workflows/ci.yml`). Don't skip, delete or weaken any existing test.

---

## 2. Setup

Requirements: **Node 22** and **pnpm 10** (`corepack enable` picks up `pnpm@10.28.0` from `package.json`).

```
git fetch origin
git checkout -b feat/web-ui origin/feat/core-ranking-engine
pnpm install
pnpm test        # 134 tests; the web tests use an in-memory Postgres (PGlite), no database needed
pnpm typecheck
```

### Running the app locally
You need a Postgres database for `pnpm dev`. Either a free Neon project or a local one:
```
docker run -d --name lmc-pg -e POSTGRES_PASSWORD=pass -p 5432:5432 postgres:16
```
Then:
```
cd apps/web
cp .env.example .env.local      # then edit it (see below)
export DATABASE_URL=postgres://postgres:pass@localhost:5432/postgres   # migrate and seed don't read .env.local
pnpm db:migrate
pnpm db:seed                    # 20 demo users (handles maya, sam, jordan, priya, ...) and ~100 recipes
pnpm dev                        # http://localhost:3000
```
`pnpm dev` reads `.env.local` (Next.js does that); the db scripts only see the shell's environment.

### Environment variables (`apps/web/.env.local`)
| Variable | Needed for | For UI work |
|---|---|---|
| `DATABASE_URL` | everything | required |
| `AUTH_SECRET` | sessions | required; any random string locally (`openssl rand -base64 32`) |
| `APP_URL` | links in sign-in emails | `http://localhost:3000` |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Google sign-in | optional; the button should hide gracefully without it |
| `RESEND_API_KEY`, `EMAIL_FROM` | magic-link emails | optional; without a key the link is printed in the server log |
| `TURNSTILE_SECRET` | bot check at sign-up | leave empty |
| `ANTHROPIC_API_KEY`, `LLM_MODEL` | import fallback | leave empty |

### Acting as a user without signing in
Outside production, any API request with the header `x-dev-user: <user uuid>` runs as that user. Get seeded ids with:
```
psql "$DATABASE_URL" -c "select id, handle from users order by handle"
```
Use this for prototyping, but the real UI must work with the Auth.js session cookie (section 4).

---

## 3. API surface

Base path `/api/v1`, JSON in and out. Errors are always `{ "error": { "code": string, "message": string } }`. Show `message` to the user. Status codes you will see: 400 `invalid_request` or `bad_json`, 401 `unauthorized` (send to sign-in), 403 `forbidden`, 404 `not_found`, 409 `duplicate` (body also has `existingRecipeId`) or `rating_conflict`, 422 `not_verified`, 429 `rate_limited`, 500 `internal` (message includes a reference id).

Lists come back as `{ items: [...], nextCursor: string | null }`. Pass `cursor` back to get the next page.

| Area | Endpoint | Request | Response (contract type) |
|---|---|---|---|
| Recipes | `GET /recipes` | query `RecipeQuery`: `q, cuisine, mealType, maxTotalMin, sort (taste/ease/cost/blend/newest/trending), preset (tasty_easy/tasty_cheap/easy_cheap/weeknight_hero/dealers_choice), wTaste, wEase, wCost, minTaste, minEase, maxPrice, cursor, limit` | page of `RecipeSummary`; `overall` is filled when blending |
| | `GET /recipes/:id` | | `RecipeDetail` (includes `myRating`) |
| | `POST /recipes` | `RecipeInput` | `{ id }` 201, or 409 duplicate |
| | `PATCH /recipes/:id` | partial `RecipeInput` | `{ id }` |
| Rating | `POST /ratings/start` | `RatingStartRequest` `{ recipeId }` | `RatingStep` |
| | `POST /ratings/answer` | `RatingAnswerRequest` `{ sessionId, answer }` | `RatingStep` |
| | `POST /ratings/:recipeId/rerank` | `RerankRequest` `{ dimension: taste/ease }` | `RatingStep` |
| | `DELETE /ratings/:recipeId` | | `{ ok: true }` (withdraws rating and its points) |
| Imports | `POST /imports` | `ImportRequest` `{ url }` | `ImportDraft` (status ready, duplicate or failed; `lowConfidence` means ask for review) |
| | `POST /imports/:id/confirm` | `ImportConfirm` `{ edits? }` | `{ id }` 201, or 409 duplicate |
| Users | `GET /users/:handle` | | `UserProfile` (`viewer` is null when signed out) |
| | `GET /users/:handle/rankings` | query `dimension` (taste or ease only), `cuisine` | page of `RankedEntry` |
| | `GET /users/:handle/followers`, `/following` | | page of `{ id, handle, displayName, avatarUrl }` |
| | `POST` / `DELETE /users/:handle/follow` | | `{ following: boolean }` |
| | `GET /users/:handle/taste-match` | | `{ overlap, percent }` |
| Me | `PATCH /me` | `ProfilePatch` | `{ ok: true }` |
| | `GET /me/feed` | | page of `FeedItem` |
| | `GET /me/progress` | | `Progress` |
| Lists | `GET /lists` | | page of `ListSummary` (the signed-in user's lists; Want to cook and Cooked always exist) |
| | `POST /lists` | `ListCreate` | `ListSummary` 201 |
| | `GET /lists/:id` | | page of `RecipeSummary` (owner only) |
| | `DELETE /lists/:id` | | `{ ok: true }` |
| | `POST /lists/:id/items` | `{ recipeId }` | `{ ok: true }` 201 |
| | `DELETE /lists/:id/items/:recipeId` | | `{ ok: true }` |
| Discover | `GET /discover/trending`, `/friends`, `/for-you`, `/similar/:recipeId` | | page of `RecipeSummary` |
| Reports | `POST /reports` | `{ targetType: recipe/user, targetId, reason, details? }` | `{ id }` 201 |
| Domains | `POST /domain-claims` | `DomainClaimCreate` `{ domain, method: dns/meta/file }` | `DomainClaim` (show `instructions` as-is) |
| | `POST /domain-claims/:id/verify` | | `DomainClaim`, or 422 `not_verified` |
| | `POST /domain-claims/:id/import` | `{ urls? }` | `{ results: [{ url, status, recipeId?, reason? }] }` |
| Admin | `GET /admin/reports`, `POST /admin/reports/:id/resolve`, `POST /admin/blocked-domains` | see `docs/API.md` | moderators only |
| Auth | `POST /auth/magic` | `{ email, turnstileToken?, website? }` | `{ ok: true }` |

Build one small typed client in `apps/web/src/lib/api.ts` that calls these with `fetch`, parses responses with the contract schemas where practical, and turns error bodies into a thrown error with `code` and `message`.

### The rating flow in detail
1. `POST /ratings/start` returns `{ sessionId, progress: { done, total }, prompt }`.
2. Switch on `prompt.type`:
   - `bucket`: show `question` and one button per `options[]` (`value`, `label`). Answer `{ type: "bucket", bucket: value }`.
   - `compare`: show the two recipes `recipe` and `against` (titles), with `hint`. Four answers: this one is better (`"better"`), the other is better (`"worse"`), too tough to call (`"tie"`), skip (`"skip"`). Answer `{ type: "compare", answer }`.
   - `cost`: show `hint` and one button per `options[]` with `display` (dollar signs) and `label`. Answer `{ type: "cost", level: value }`.
   - `complete`: show the result (`taste`, `ease`, `cost`) and `pointsEarned`. Done.
3. Post each answer to `POST /ratings/answer` with the same `sessionId` and render the next step. Use `progress` for a progress bar, knowing `total` can change as comparisons narrow.
4. The order is taste bucket, taste comparisons, ease bucket, ease comparisons, cost, complete. Nothing counts until complete; a person can leave midway.

---

## 4. Auth

Auth.js v5 with JWT cookie sessions, mounted at `/api/auth/*`. The config (`apps/web/src/server/auth.ts`) sets the sign-in page to `/signin`, which you build.

- **Magic link.** On `/signin`, the email form posts to `POST /api/v1/auth/magic`. Include a hidden, empty `website` field (honeypot). Then show "Check your email". The emailed link opens `/signin/verify?email=...&token=...`, which you also build: it calls `signIn("magic", { email, token, redirectTo: "/" })` from `next-auth/react` (or a server action using the exported `signIn` from `src/server/auth.ts`). Links work once and expire in 15 minutes.
- **Google.** Show the button only when the provider is configured. `GET /api/auth/providers` lists the active providers.
- **Session.** `GET /api/auth/session` (or `auth()` on the server) gives `session.user.id`. The API gives no `GET /me`, so see section 6 for the signed-in user's handle.
- A 401 from any endpoint means send the person to `/signin`.

---

## 5. Screens to build

The current `src/app/page.tsx` is a placeholder; replace it. Keep `/privacy` and `/terms` and link them from the footer. Mobile first: most people will rate from their phone after cooking.

| Route | Screen | Data | States and notes |
|---|---|---|---|
| `/` | Home / discover | `GET /discover/trending`, `/friends`, `/for-you` | Signed out: trending only plus a sign-in prompt. Empty friends row: suggest following people |
| `/recipes` | Browse and search | `GET /recipes` | Search box, filters (cuisine, meal type, max time, max price), sort selector, one-tap blend preset chips (Tasty + Easy, Tasty + Cheap, Easy + Cheap, Weeknight Hero, Dealer's choice), optional min Taste and Ease sliders, infinite scroll by cursor, empty state. When blending, show `overall` prominently |
| `/recipes/[id]` | Recipe page | `GET /recipes/:id`, `GET /discover/similar/:id` | Taste and Ease scores (or "New" with the count), cost as $ signs, ingredients, steps, times, attribution and source link for imports, verified author badge for `imported_verified`, your rating if `myRating` is set. Actions: Rate it / Re-rank Taste or Ease / Remove my rating, add to list, report |
| `/recipes/[id]/rate` | Rating wizard | `/ratings/*` | One prompt per screen, big tap targets, progress bar, Tie and Skip always visible, criterion hint text, a completion screen with points earned. Leaving keeps a draft |
| `/recipes/new` | Write a recipe | `POST /recipes` | Title, description, cuisine, meal type, servings, prep and cook minutes, ingredient rows, step rows, tags. Minimum 2 ingredients and 2 steps. On 409 link to `existingRecipeId` |
| `/recipes/[id]/edit` | Edit a recipe | `PATCH /recipes/:id` | Same form, prefilled |
| `/import` | Import from a link | `POST /imports`, `POST /imports/:id/confirm` | Paste URL, then an editable review of `draft` (always shown before saving). Banner when `lowConfidence`. `duplicate`: link to the existing recipe. `failed`: show `error` and offer "type it in" |
| `/u/[handle]` | Profile | `GET /users/:handle`, `/rankings`, `/taste-match` | Header with name, bio, tier badge, points, follower and following counts, Follow button, taste match % ("you agree on ..."). Tabs for Taste and Ease rankings, a cuisine filter (there is no Cost ranking; see section 6). Private or followers-only lists may come back empty |
| `/u/[handle]/followers`, `/following` | Connections | `GET /users/:handle/followers` / `following` | |
| `/feed` | Activity feed | `GET /me/feed` | Show `text` per item, linking the user and recipe. Empty state |
| `/me/progress` | Chef progress | `GET /me/progress` | Tier name, progress bar from `fraction`, points to next tier, recent ledger (`delta`, `reason`, `at`). Tier names and art are cosmetic: style freely |
| `/lists`, `/lists/[id]` | My lists | `/lists*` | Want to cook, Cooked and custom lists, create and delete, remove items, privacy shown |
| `/settings` | Profile settings | `PATCH /me` | Display name, bio, avatar URL, default list privacy |
| `/claim` | Claim your website | `/domain-claims*` | Enter domain and method, show `instructions` and token, Verify button (422 means not found yet), then bulk import with per-URL results |
| `/signin`, `/signin/verify` | Sign in | section 4 | Email form with honeypot, Google button when enabled, "check your email", verify page with expired or used link error |
| `/admin` | Moderation queue | `/admin/*` | Moderators only; a 401 or 403 means hide it. Low priority |

Shared pieces worth building once: a recipe card (`RecipeSummary`), a score pill (score or label), a dollar-sign display, a tier badge, an error banner, and a signed-in header with links to Feed, Browse, Import, Progress and your profile.

---

## 6. Known API gaps (flag in `UI_API_REQUESTS.md`, don't fix)

- **No `GET /me`.** The session only has the user id, so the header can't link to "my profile" by handle. Workaround: none clean; request `GET /api/v1/me` returning `UserProfile`.
- **Lists of other people.** `GET /lists/:id` and `GET /lists` are owner-only, so public lists can't appear on someone else's profile yet.
- **Drag-to-reorder** your own ranking (PLAN.md 2.4) has no endpoint. Use Re-rank instead for now.
- **Cuisine and meal-type options** have no endpoint. Hardcode a short list or derive from results for now.
- **Cost on profiles.** PLAN.md 5.1 mentions a Cost list on profiles, but `/users/:handle/rankings` only takes taste or ease.
- **Report reasons** are free text. Use a short fixed list in the UI.

Add anything else you hit to the same file.

---

## 7. Handing back

1. All four commands in rule 11 pass.
2. Push `feat/web-ui` and open a pull request into `feat/core-ranking-engine` (not `main`).
3. In the PR description: screens built, anything not built, and a pointer to `UI_API_REQUESTS.md`.

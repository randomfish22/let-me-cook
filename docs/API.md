# Let Me Cook API (v1)

Base path: `/api/v1`. JSON in, JSON out. Types and validators live in `packages/contract`; the UI imports only from there and never computes scores.

Errors always look like `{ "error": { "code": "not_found", "message": "..." } }`.

## Rating flow (stateful session)

The server holds the insertion cursor. The UI shows the prompt it is given and sends back one answer.

| Endpoint | Body | Returns |
|---|---|---|
| `POST /ratings/start` | `{ recipeId }` | `RatingStep` (first prompt: taste bucket) |
| `POST /ratings/answer` | `{ sessionId, answer }` | next `RatingStep`; last one has `prompt.type = "complete"` |
| `POST /ratings/:recipeId/rerank` | `{ dimension }` | `RatingStep` (taste or ease only) |
| `DELETE /ratings/:recipeId` | | 204, withdraws the rating and its points |

Prompt order: taste bucket, taste comparisons, ease bucket, ease comparisons, cost ($ to $$$$$), complete. A rating only counts (scores, points) once complete. Leaving midway keeps a draft session for a limited time.

Answers: `{type:"bucket", bucket}`, `{type:"compare", answer:"better"|"worse"|"tie"|"skip"}` ("better" means the recipe being rated beat `against`), `{type:"cost", level:1-5}`.

## Recipes
- `GET /recipes` query: `q, cuisine, mealType, maxTotalMin, sort (taste|ease|cost|blend|newest|trending), preset, wTaste, wEase, wCost, minTaste, minEase, maxPrice, cursor, limit`. Returns a page of `RecipeSummary`. With `sort=blend`, `overall` is filled in and results are ordered by it.
- `GET /recipes/:id` returns `RecipeDetail` (includes the viewer's own rating).
- `POST /recipes` creates an original recipe (`RecipeInput`).
- `PATCH /recipes/:id` edits it.

Scores show `null` and the label "New" until a recipe has 3 ratings. Cost is always dollar signs.

## Imports
- `POST /imports {url}` returns `ImportDraft` (`status: ready | pending | duplicate | failed`). `lowConfidence: true` means the LLM fallback was used and the UI should ask for review.
- `POST /imports/:id/confirm {edits?}` creates the recipe. Imports never credit the importer.

## Users, follows, lists, progress
- `GET /users/:handle`, `GET /users/:handle/rankings?dimension&cuisine`, `PATCH /me`, `GET /me/feed`
- `POST|DELETE /users/:handleOrId/follow`, `GET /users/:handleOrId/taste-match` (a handle or a user id both work)
- `GET|POST /lists`, `GET|DELETE /lists/:id`, `POST /lists/:id/items {recipeId}`, `DELETE /lists/:id/items/:recipeId` (Want to cook and Cooked exist for every user)
- `GET /me/progress` returns points, tier, next tier and the recent ledger.

## Discovery
`GET /discover/trending | friends | for-you | similar/:recipeId`

## Domain claims
`POST /domain-claims`, `POST /domain-claims/:id/verify`, `POST /domain-claims/:id/import`

## Auth
Auth.js lives at `/api/auth/*` (JWT cookie sessions). Google sign-in turns on when `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` are set.

Email sign-in is a magic link:
1. `POST /api/v1/auth/magic {email, turnstileToken?, website?}` always answers `{ok:true}` for valid emails. Leave `website` empty (hidden honeypot field). Disposable email domains get 400.
2. The user opens `/signin/verify?email=...&token=...` (a UI page you build). It calls Auth.js `signIn("magic", {email, token})`. Each link works once and expires in 15 minutes.

## Moderation
- `POST /reports {targetType: "recipe"|"user", targetId, reason, details?}`
- Moderators only: `GET /admin/reports`, `POST /admin/reports/:id/resolve {action: "dismiss"|"remove"|"remove_and_block_domain"}`, `POST /admin/blocked-domains {domain, reason}`. Removing a recipe hides it and reverses the points it earned.

## Domain claims
`POST /domain-claims {domain, method}` returns a token and plain-language `instructions`. `POST /domain-claims/:id/verify` checks the DNS TXT record, meta tag or well-known file (422 `not_verified` until it is found). `POST /domain-claims/:id/import {urls?}` bulk imports up to 50 recipes (the sitemap if no URLs are given). Those recipes credit the verified owner as author.

## Limits
Over a limit returns 429 `rate_limited`. Current limits are in `apps/web/src/api/rateLimit.ts`.

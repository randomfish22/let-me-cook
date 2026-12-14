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

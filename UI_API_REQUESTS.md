# Web UI requests

All paths below use `/api/v1`. These are proposals only.

| Method and path | Request | Proposed response | Reason and current UI |
| --- | --- | --- | --- |
| GET /users/:handle/lists and GET /users/:handle/lists/:id | Optional cursor | Page(ListSummary) and Page(RecipeSummary) with viewer visibility enforced | Show other cooks’ visible lists. Only owner lists are supported today. |
| PATCH /me/rankings | { dimension, recipeId, beforeRecipeId: string or null } | Page(RankedEntry) | Allow drag reordering with server scores. The recipe page offers Re-rank. |
| GET /recipes/options | None | { cuisines: [{name, slug}], mealTypes: string[] } | Replace the short seeded filter choices and include newly published cuisines. |
| GET /users/:handle/rankings | dimension=cost and optional cuisine | Page({ recipe: RecipeSummary, cost: dollar signs }) | Support the planned profile cost view without exposing a numeric cost. Currently only Taste and Ease appear. |
| GET /reports/reasons | None | { items: [{value, label}] } | The handler enforces five values despite the handoff describing free text. UI offers those five plus optional details. |
| GET /recipes/:id | Session cookie | RecipeDetail plus canEdit | Restrict the Edit link to authors and importers. Currently signed-in users can open the editor and PATCH enforces ownership. |
| PATCH /recipes/:id | Partial RecipeInput including cuisine | { id } with cuisine persisted | The handler ignores cuisine. It is read-only in the edit form. |
| GET /recipes | sort=trending with existing filters and cursor | Page(RecipeSummary) in trending order | Browse falls through to newest order. Unfiltered trending uses /discover/trending. Filtered searches disclose the fallback. |
| GET /ratings/draft | recipeId and optional rerank dimension | RatingStep or null | Resume a session across tabs or devices. The UI caches the latest server step in session storage scoped by user, recipe and mode. |
| GET /imports/:id | Session cookie | ImportDraft | Poll a pending draft without posting a second import. The current synchronous handler returns finished results. |
| GET /domain-claims | Session cookie | Page(DomainClaim) | Return to verification or bulk import after leaving the page. The wizard currently holds the claim in page state. |
| GET /lists | Session cookie, including concurrent first visits | Page(ListSummary) with exactly one list per built-in kind | Concurrent reads created duplicate built-in lists during mobile testing. The UI avoids the development double request, but the API should enforce uniqueness across tabs. |
| GET /users | q (name or handle prefix), optional cursor | Page(UserProfile subset: id, handle, displayName, avatarUrl, tier, followers) | Search for cooks by name. Search > Cooks only finds an exact handle today, through GET /users/:handle. |
| GET /recipes | Existing filters plus total in the response | Page(RecipeSummary) plus total: number | Show "1,240 Thai recipes" and how much each filter narrows them. Search shows results without a count today. |
| GET /recipes | q plus repeatable within=term | Page(RecipeSummary) matching every term | Let people search inside results, for example Thai, then "curry", then "coconut". Search turns a typed cuisine into a cuisine filter so one text term stays free, but only one text term is possible. |
| GET /me/ratings | Session cookie, optional cursor | Page({ recipe: RecipeSummary, taste, ease, cost, ratedAt }) | Show cooked history with your taste, ease and cost and the date you cooked it. Profile joins the Cooked list with your taste and ease rankings, so cost and dates are missing. |
| GET /lists/:id | Session cookie | Page(RecipeSummary plus mine: { cooked: boolean, taste, ease } or null) | Filter a list by cooked before or not cooked yet. Profile works this out by loading the Cooked list and your rankings alongside each list. |
| POST /recipes, PATCH /recipes/:id, POST /imports/:id/confirm | RecipeInput without tags | Recipe saved with tags derived on the server | Billy removed the tags field from the Write your own builder. Derive tags from the recipe instead: main ingredients, cuisine, meal type, quick (total under 30 min), and dietary words such as vegetarian when no meat or fish appears. Search matches q against tags, so new recipes are only found by title until this exists. The builder keeps any tags a recipe already has. |

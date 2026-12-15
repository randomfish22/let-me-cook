# Web UI requests

All paths below use `/api/v1`. These are proposals only.

| Method and path | Request | Proposed response | Reason and current UI |
| --- | --- | --- | --- |
| GET /me | Session cookie | UserProfile plus listPrivacy | Link the header to the signed-in profile and prefill settings. Currently the header links to settings and blank fields leave values unchanged. |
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

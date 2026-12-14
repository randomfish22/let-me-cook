# UI handoff

Rules: import only from `packages/contract`, talk only to `/api/v1/*`, never re-implement scoring or ranking.

| Screen | States | Endpoint |
|---|---|---|
| Rate a recipe (wizard) | bucket, compare (with Tie and Skip), cost, done | `/ratings/*` |
| Recipe page | loading, New (hidden score), rated, my rating | `GET /recipes/:id` |
| Browse / search | filters, blend preset chips, empty | `GET /recipes` |
| Import | paste URL, review draft (low confidence banner), duplicate | `/imports` |
| Profile | ranked lists per dimension and cuisine, privacy | `/users/:handle*` |
| Feed | empty, items | `/me/feed` |
| Progress | tier bar, ledger | `/me/progress` |

Tier names and art are cosmetic. Show cost as dollar signs only.

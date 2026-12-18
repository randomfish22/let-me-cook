# Let Me Cook site review

Written 2026-12-17, against branch `feat/four-section-nav`. I reviewed the code page by page, without clicking through a running copy, so anything visual still needs a look on the local site.

Priorities: **P1** blocks launch or breaks a core flow. **P2** is a clear improvement worth doing soon. **P3** is polish.

## How the pages connect today

```
Top bar:  Discover ── Search ── Cook ── Profile           (Sign in / Sign out)

Discover ─ Trending, Friends' picks (→ Feed), For you ─────┐
Search ─ Recipes (rank by Tasty / Easy / Cheap, filters)   ├─→ Recipe page
       └ Cooks (exact @handle) → Public profile            │     ├ Rate it → rating wizard → See it in Cooked
Cook ─ Import from a link → review → publish ──────────────┤     ├ ☆ Want to cook
     └ Write your own (photos, dietary) → publish ─────────┘     ├ + Add to list (pick one or make one)
                                                                 ├ Edit (author)
Profile ─ Cooked (your scores) │ Lists (Want to cook first,      ├ Similar recipes
          then yours)          │ Training (rank ladder, points)  └ Report
        └ My Regulars / Go-tos counts → follower pages
        └ Edit profile → Settings
Public profile /u/handle ─ Cooked (Tastiest / Easiest), follow button, taste match
```

Old addresses (/recipes, /import, /recipes/new, /lists, /me/progress) now redirect to their new homes.

## What I fixed tonight

- **Discover errors.** The cause: the newest database changes (the photo and dietary columns) weren't applied locally, so every recipe lookup failed. Now:
  - local dev applies new migrations when the server starts (turn off with `AUTO_MIGRATE=0`);
  - a missing-column error comes back as "the database needs an update" instead of "Something went wrong";
  - Discover sections show a soft note instead of a red error.
- **Feed** had lost its only link when the Go-tos tab was removed. Friends' picks now links to it.
- **After rating,** the finish screen links to your Cooked list.

## P1: before real users

1. **Recipe pages can't be shared well.** Every page renders in the browser (`"use client"`), so link previews, search engines and social shares see an empty shell. Make the recipe page and the public profile server-rendered, with a title, description, cover photo (Open Graph) and recipe structured data (JSON-LD `Recipe`). This is the biggest growth lever for a recipe site.
2. **Edit shows for everyone who's signed in.** The server refuses non-authors, but the button misleads. Add `canEdit` to the recipe response (already in UI_API_REQUESTS.md) and hide the button otherwise.
3. **Sign-in drops you on the home page.** Both the magic link and Google send you to `/`, and a 401 sends you to `/signin` without remembering where you were. Pass a `callbackUrl`, so tapping ☆ Want to cook or Rate it while signed out brings you back to that recipe afterwards.
4. **Photo storage before launch.** Photos live in Postgres, which is fine for local and early testing. Before real traffic, move the bytes to object storage (Vercel Blob or Cloudflare R2) behind the same `/photos/:id` address, and serve resized variants for cards.
5. ~~**No auto-tagging yet.**~~ Done 2026-12-18 (`packages/core/src/tagging/autoTag.ts`). New, imported and edited recipes get search tags from their main ingredients, cuisine, meal type, "quick" (30 min or less), diet labels and techniques (one-pot, slow-cooker, grilled…). Blank cuisine and meal type are filled with a confident guess, and vegetarian / vegan / pescatarian are inferred from the ingredients, when a recipe is created or imported; the author can change them afterwards. Allergy labels (gluten-, dairy-, nut-free) are never guessed. Existing recipes: `pnpm db:autotag` (local dev does it on start).
6. **No 404 or error pages.** Add `app/not-found.tsx` and `app/error.tsx` in the site's style, with links back to Discover and Search.

## P2: soon

7. **New-user onboarding.** A first visit to Profile shows empty tabs. Add a "Rate 3 recipes you've cooked" starter on Discover that unlocks For you, and explain Want to cook and Training in one line each.
8. **Settings should prefill.** GET /me exists now, so Settings can show your current name, bio and privacy instead of blank boxes.
9. **Cook search by name.** Search > Cooks only finds an exact @handle. Needs GET /users?q= (logged).
10. **Result counts in Search.** "312 Thai recipes" and a live count while narrowing make the filters feel useful (logged).
11. **Recipe page tools.** A servings scaler (the ingredients are already parsed into quantity and unit), a cook mode that keeps the screen awake and shows one step at a time, and a printable view.
12. **Discover repeats.** The same recipe can show in Trending, Friends' picks and For you. Skip recipes already shown higher on the page, and skip ones you've already rated.
13. **Show why a recipe is suggested.** "Because you loved Pad Thai" or "Maya ranked this #2". It builds trust in the algorithm and makes For you feel personal.
14. **Lists you can share.** Public custom lists have no page for other people yet (GET /users/:handle/lists is logged). "Billy's Date Night" is a natural thing to share.
15. **Avatars.** Settings takes an avatar URL but nothing shows it. Use photo upload for avatars, and show them on profiles, cards and the feed.
16. **Rating entry point.** "Rate it" is easy to miss. On Want to cook items and after a recipe has been open for a while, ask "Made this? Rate it" more prominently.

## P3: polish

17. **Tabs accessibility.** Tabs have `role="tab"` but no `aria-controls` or arrow-key movement. A small shared Tabs component would cover Search, Cook and Profile.
18. **Loading states.** "Loading…" text everywhere. Card-shaped skeletons would feel faster.
19. **Images.** Use `next/image` or `srcset` for card covers, so phones don't download 1600px photos.
20. **Footer.** Add About, How ranking works, and Contact links next to Privacy and Terms.
21. **Training copy.** Tier names are fun. Add a short line on what each rank unlocks, even if it's only a badge for now.
22. **Report flow.** It sits open-ended on every recipe. Move it into a "…" menu.
23. **Empty Friends' picks.** Suggest a few cooks to follow (by taste match) instead of only text.

## Logic review, 2026-12-18

Fixed on `feat/four-section-nav`, each with a test:

- **Taste/Ease showed "New" on rated recipes.** Scores were hidden until 3 people rated. They now show from the first rating. Billy chose a plain average (no pull toward the site average), so one cook's 10 shows 10; every card and recipe page shows the total number of ratings beside the scores. Cards and the recipe page also show your own score ("you 10.0"), and cards show Cooked instead of Want to cook once you've rated.
- **Rated recipes missing from Search by Tasty/Easy.** Same cause: a hidden score couldn't be ranked, so the recipe was dropped. Recipes with no ratings now come after the scored ones instead of vanishing. Ties go to the recipe with more ratings.
- **Stale community scores.** Rating a new recipe re-spaces your whole list (e.g. a new #1 pushes the old #1 down), but only the new recipe was rescored. Every recipe whose score moved is now rescored, on rating and on withdrawing. Migration 0009 refreshes existing scores automatically (`pnpm db:rescore` in apps/web does the same by hand).
- **Two tabs could lose a rating.** A rating started before another one finished saved its old copy of your list, dropping the other recipe from your rankings. It now asks you to start again.
- **Privacy.** Cooks with "Only me" ratings showed up in their followers' feed and Friends' picks. Now they don't.
- **Removed recipes** still appeared in lists, profile rankings, the feed and For you. Now they don't. A second takedown of the same recipe no longer reverses its points twice, and takedowns also reverse rating-change adjustments.
- **Re-follow paid nothing.** Unfollow takes the 8 points back, so a re-follow left the cook with a follower worth 0. Now a current follower is always worth 8; follow/unfollow cycles can't farm.
- **Search text** only matched titles, though the box promises dishes, ingredients and cuisines. It now matches ingredients and cuisine names too, and `%` or `_` are searched literally. The cuisine filter accepts names like "Middle Eastern" as well as slugs.
- **Duplicate Want to cook/Cooked lists** on racing first visits: a unique index prevents it, and the migration merges existing duplicates.
- **Import race:** two drafts of the same page crashed on the second save; it now points to the first recipe.
- **Edit recipe** shows only to the author or importer (P1 item 2 above).
- **Sign-in returns you to where you were** (P1 item 3 above), for Google, email links and expired sessions. Only same-site paths are accepted.

Fixed 2026-12-18 overnight (branch `feat/overnight-hardening`, tests in `apps/web/test/open-issues.test.ts`):

- **Search no longer stops at the newest 500.** Newest-first pages straight from SQL. Ranked goals (Tasty/Easy/Cheap) sort every match on score numbers only and build cards for just the page shown, up to 5,000 matches per search (`MAX_RANKED` in `apps/web/src/api/recipes.ts`). Past that, move the sort into SQL on `recipe_scores`.
- **Taste match follows ratings privacy.** A followers-only cook shows it only to followers; "Only me" hides it from everyone.
- **Taken-down recipes leave raters' rankings.** They stop holding a slot, the recipes around them are re-spaced and rescored. The rating rows stay (hidden) for the audit trail.
- **Want to cook refuses recipes you've already rated** (409 `already_cooked`).
- **Feed rank text** uses the rank when the cook rated it (new `user_ratings.taste_rank`, migration 0010 backfills older ratings with today's rank).

## Data and algorithm notes

- **Placeholders.** Seeded cooks use `@example.test` emails, and seeded imports come from `example.test`. Run `pnpm db:clear-placeholders` once you have enough real recipes. It removes the placeholder cooks and recipes and rescores your real recipes without the placeholder ratings. The app itself never deletes recipes.
- **Trending** = ratings (1 each) + saves (0.5 each), both halving every 7 days, plus a newness boost of 3 that halves every 3 days. The newest recipes fill the list when it's short.
- **For you** = taste-match neighbours (more than 50% agreement, top 10), falling back to the best-rated recipes. Next steps: use Want to cook saves and favourite cuisines as signals, add variety across cuisines, and record recipe views as a signal.
- **Cooked** is one list: rating adds a recipe, withdrawing the rating removes it, and the list API refuses manual changes. Its privacy follows "Who can see what you've cooked" in Settings.

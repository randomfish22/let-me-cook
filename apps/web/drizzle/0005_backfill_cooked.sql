-- Rated recipes count as cooked: give raters a Cooked list and fill it from past ratings.
INSERT INTO "user_lists" ("user_id", "name", "kind")
SELECT DISTINCT r."user_id", 'Cooked', 'cooked'::"list_kind"
FROM "user_ratings" r
WHERE NOT EXISTS (
  SELECT 1 FROM "user_lists" l WHERE l."user_id" = r."user_id" AND l."kind" = 'cooked'
);
--> statement-breakpoint
INSERT INTO "list_items" ("list_id", "recipe_id", "added_at")
SELECT DISTINCT ON (l."user_id", r."recipe_id") l."id", r."recipe_id", r."completed_at"
FROM "user_ratings" r
JOIN "user_lists" l ON l."user_id" = r."user_id" AND l."kind" = 'cooked'
ORDER BY l."user_id", r."recipe_id", l."created_at"
ON CONFLICT DO NOTHING;

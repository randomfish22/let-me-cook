ALTER TABLE "user_ratings" ADD COLUMN "taste_rank" integer;--> statement-breakpoint
-- Best guess for ratings made before this column existed: their rank today.
UPDATE "user_ratings" ur SET "taste_rank" = (
  SELECT count(*)::int FROM "user_rankings" r
  WHERE r.user_id = ur.user_id AND r.dimension = 'taste'
    AND r.position < (SELECT position FROM "user_rankings" WHERE user_id = ur.user_id AND recipe_id = ur.recipe_id AND dimension = 'taste')
) WHERE EXISTS (SELECT 1 FROM "user_rankings" WHERE user_id = ur.user_id AND recipe_id = ur.recipe_id AND dimension = 'taste');

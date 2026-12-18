-- Taste and Ease are now the plain average of every cook's current score (2026-12-18),
-- replacing Bayesian shrinkage. This also refreshes scores that went stale when a cook's
-- list was re-spaced but only the newly rated recipe was rescored.
UPDATE "recipe_scores" rs SET
  "score" = coalesce(a.avg_score, 0),
  "sum" = coalesce(a.total, 0),
  "rating_count" = coalesce(a.n, 0),
  "updated_at" = now()
FROM (
  SELECT s."recipe_id", s."dimension",
    round(avg(ur."score")::numeric, 1)::float8 AS avg_score,
    sum(ur."score")::float8 AS total,
    count(ur."score")::int AS n
  FROM "recipe_scores" s
  LEFT JOIN "user_rankings" ur ON ur."recipe_id" = s."recipe_id" AND ur."dimension"::text = s."dimension"::text
  WHERE s."dimension"::text IN ('taste', 'ease')
  GROUP BY s."recipe_id", s."dimension"
) a
WHERE rs."recipe_id" = a."recipe_id" AND rs."dimension" = a."dimension";

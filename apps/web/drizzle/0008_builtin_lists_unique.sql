-- Merge duplicate built-in lists (created when two first visits raced) into the oldest one.
INSERT INTO "list_items" ("list_id", "recipe_id", "added_at")
SELECT keep."id", li."recipe_id", li."added_at"
FROM "list_items" li
JOIN "user_lists" dup ON dup."id" = li."list_id" AND dup."kind" <> 'custom'
JOIN LATERAL (
  SELECT k."id" FROM "user_lists" k
  WHERE k."user_id" = dup."user_id" AND k."kind" = dup."kind"
  ORDER BY k."created_at", k."id" LIMIT 1
) keep ON keep."id" <> dup."id"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
DELETE FROM "user_lists" dup
WHERE dup."kind" <> 'custom' AND dup."id" <> (
  SELECT k."id" FROM "user_lists" k
  WHERE k."user_id" = dup."user_id" AND k."kind" = dup."kind"
  ORDER BY k."created_at", k."id" LIMIT 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX "user_lists_builtin_idx" ON "user_lists" USING btree ("user_id","kind") WHERE "user_lists"."kind" <> 'custom';

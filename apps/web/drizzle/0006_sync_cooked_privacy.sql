-- Cooked is the list your public profile shows: match it to the user's list privacy.
UPDATE "user_lists" l SET "privacy" = u."list_privacy"
FROM "users" u
WHERE l."user_id" = u."id" AND l."kind" = 'cooked';

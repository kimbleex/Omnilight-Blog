ALTER TABLE "auth_sessions" ADD COLUMN "display_name" text;
UPDATE "auth_sessions" AS sessions
SET "display_name" = users."display_name"
FROM "auth_users" AS users
WHERE sessions."user_id" = users."id";
ALTER TABLE "auth_sessions" ALTER COLUMN "display_name" SET NOT NULL;

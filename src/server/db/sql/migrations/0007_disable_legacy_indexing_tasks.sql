UPDATE "indexing_outbox"
SET
	"status" = 'completed',
	"completed_at" = COALESCE("completed_at", now()),
	"available_at" = now(),
	"last_error" = NULL
WHERE "status" <> 'completed'
	AND NOT EXISTS (
		SELECT 1
		FROM "content_chunks"
		WHERE "content_chunks"."post_id" = "indexing_outbox"."post_id"
	);

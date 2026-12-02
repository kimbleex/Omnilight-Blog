ALTER TABLE "content_chunks" ADD COLUMN "heading_path" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "content_chunks" ADD COLUMN "block_start" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_chunks" ADD COLUMN "block_end" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_chunks" ADD COLUMN "source_start_line" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_chunks" ADD COLUMN "source_end_line" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_chunks" ADD COLUMN "part_index" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_chunks" ADD COLUMN "part_count" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_chunks" ADD CONSTRAINT "content_chunks_block_range_valid" CHECK ("content_chunks"."block_start" > 0 AND "content_chunks"."block_end" >= "content_chunks"."block_start");--> statement-breakpoint
ALTER TABLE "content_chunks" ADD CONSTRAINT "content_chunks_source_line_range_valid" CHECK ("content_chunks"."source_start_line" > 0 AND "content_chunks"."source_end_line" >= "content_chunks"."source_start_line");--> statement-breakpoint
ALTER TABLE "content_chunks" ADD CONSTRAINT "content_chunks_part_range_valid" CHECK ("content_chunks"."part_index" >= 0 AND "content_chunks"."part_count" > 0 AND "content_chunks"."part_index" < "content_chunks"."part_count");--> statement-breakpoint
ALTER TABLE "content_chunks" ALTER COLUMN "block_start" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "content_chunks" ALTER COLUMN "block_end" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "content_chunks" ALTER COLUMN "source_start_line" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "content_chunks" ALTER COLUMN "source_end_line" DROP DEFAULT;

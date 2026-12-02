CREATE TABLE "post_publication_tags" (
	"post_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_publication_tags_pkey" PRIMARY KEY("post_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "post_publications" (
	"post_id" uuid PRIMARY KEY NOT NULL,
	"post_version" integer NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"excerpt" text,
	"category_id" uuid,
	"content_md" text NOT NULL,
	"content_html" text NOT NULL,
	"toc" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_publications_version_positive" CHECK ("post_publications"."post_version" > 0),
	CONSTRAINT "post_publications_slug_not_blank" CHECK (btrim("post_publications"."slug") <> ''),
	CONSTRAINT "post_publications_title_not_blank" CHECK (btrim("post_publications"."title") <> '')
);
--> statement-breakpoint
DROP TABLE "indexing_outbox" CASCADE;--> statement-breakpoint
ALTER TABLE "post_publication_tags" ADD CONSTRAINT "post_publication_tags_post_id_post_publications_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."post_publications"("post_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_publication_tags" ADD CONSTRAINT "post_publication_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_publications" ADD CONSTRAINT "post_publications_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_publications" ADD CONSTRAINT "post_publications_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
INSERT INTO "post_publications" (
	"post_id",
	"post_version",
	"slug",
	"title",
	"excerpt",
	"category_id",
	"content_md",
	"content_html",
	"toc",
	"published_at",
	"updated_at"
)
SELECT
	"id",
	"content_version",
	"slug",
	"title",
	"excerpt",
	"category_id",
	"content_md",
	"content_html",
	"toc",
	"published_at",
	"updated_at"
FROM "posts"
WHERE "status" = 'published'
	AND "deleted_at" IS NULL;--> statement-breakpoint
INSERT INTO "post_publication_tags" ("post_id", "tag_id", "created_at")
SELECT "post_tags"."post_id", "post_tags"."tag_id", "post_tags"."created_at"
FROM "post_tags"
INNER JOIN "post_publications"
	ON "post_publications"."post_id" = "post_tags"."post_id";--> statement-breakpoint
CREATE INDEX "post_publication_tags_tag_id_idx" ON "post_publication_tags" USING btree ("tag_id");--> statement-breakpoint
CREATE UNIQUE INDEX "post_publications_slug_key" ON "post_publications" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "post_publications_published_at_idx" ON "post_publications" USING btree ("published_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "post_publications_category_published_at_idx" ON "post_publications" USING btree ("category_id","published_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "post_publications_title_trgm_idx" ON "post_publications" USING gin ("title" gin_trgm_ops);--> statement-breakpoint
DROP TYPE "public"."outbox_status";

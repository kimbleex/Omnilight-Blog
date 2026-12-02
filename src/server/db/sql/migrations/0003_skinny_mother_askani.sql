CREATE TABLE "site_pages" (
	"page_key" varchar(80) PRIMARY KEY NOT NULL,
	"content_md" text DEFAULT '' NOT NULL,
	"content_html" text DEFAULT '' NOT NULL,
	"toc" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_pages_page_key_not_blank" CHECK (btrim("site_pages"."page_key") <> ''),
	CONSTRAINT "site_pages_content_version_positive" CHECK ("site_pages"."content_version" > 0)
);
